/** @jest-environment node */

/**
 * Security: the setup wizard sends a chart of accounts template and a fiscal
 * year, and both are refused before the route touches the database when they
 * are not what the seed can write: a template that is not the numbered one
 * writes a NULL account number into a NOT NULL column, and a fiscal year
 * that is not a real period (2026-02-30) is a failed setup.
 *
 * The refused requests do not reach the database at all, so the counter of
 * the pool stays at zero.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' | 'object' }

let pglite: PGliteType
let mockPool: FakePool
let testDb: ReturnType<typeof drizzle<typeof schema>>

/**
 * The route talks to the database through the shared pool, so the pool is
 * faked here. Drizzle reads the name of the constructor to know that the
 * client is a pool, so the class is named after one.
 */
class FakePool {
  private readonly counter = { queries: 0 }

  /** The queries the route sent to the database since the last reset. */
  get queries(): number {
    return this.counter.queries
  }

  /** The counter is reset before every request that is checked. */
  resetQueries(): void {
    this.counter.queries = 0
  }

  private readonly client: {
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }

  constructor(database: PGliteType) {
    // The counter belongs to the pool: the query of the client is an arrow
    // function, so it counts the queries of the route and not the reads of
    // the test, which run on their own client.
    const counter = this.counter
    this.client = {
      query: async (queryOrText: QueryConfig, values?: unknown[]) => {
        counter.queries += 1
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await database.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }
  }

  async connect() {
    return this.client
  }

  async query(queryOrText: QueryConfig, values?: unknown[]) {
    return this.client.query(queryOrText, values)
  }

  async end() {}
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(async () => undefined),
}))

import { auth } from '@/lib/auth'
import { POST as completeSetup } from '@/app/api/c/[slug]/setup/complete/route'

const mockAuth = auth as jest.Mock

const ACCOUNT_ID = '99999999-9999-4999-8999-999999999998'
const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'

let companySeq = 0

/** A company that is ready for its setup: an owner, a default activity and a
 * default branch. */
async function seedCompany() {
  companySeq += 1
  const suffix = String(companySeq).padStart(12, '0')
  const tenantId = '55555555-0000-4000-8000-' + suffix
  const userId = '66666666-0000-4000-8000-' + suffix
  const slug = 'setup-fiscal-year-' + companySeq

  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: 'Setup Fiscal Year ' + companySeq,
    slug,
    email: 'owner-' + companySeq + '@example.com',
    primaryOwnerId: ACCOUNT_ID,
    businessType: 'retail',
  })

  const [activity] = await testDb
    .insert(schema.activities)
    .values({
      tenantId,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    .returning()

  await testDb.insert(schema.branches).values({
    tenantId,
    activityId: activity.id,
    name: 'Setup Fiscal Year ' + companySeq,
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.users).values({
    id: userId,
    tenantId,
    accountId: ACCOUNT_ID,
    email: 'owner-' + companySeq + '@example.com',
    passwordHash: PASSWORD_HASH,
    fullName: 'Setup Owner ' + companySeq,
    role: 'owner',
    isActive: true,
  })

  mockAuth.mockResolvedValue({
    user: { id: userId, accountId: ACCOUNT_ID, name: 'Setup Owner' },
  })

  return { tenantId, userId, slug }
}

function makeRequest(slug: string, body: unknown): NextRequest {
  return new NextRequest('https://' + slug + '.example.com/api/c/' + slug + '/setup/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function postSetup(slug: string, body: unknown) {
  mockPool.resetQueries()
  const response = await completeSetup(makeRequest(slug, body), {
    params: Promise.resolve({ slug }),
  })
  return { response, body: await response.json() }
}

async function fiscalYearsOfCompany(tenantId: string) {
  return testDb.select().from(schema.fiscalYears).where(eq(schema.fiscalYears.tenantId, tenantId))
}

async function accountsOfCompany(tenantId: string) {
  return testDb
    .select()
    .from(schema.chartOfAccounts)
    .where(eq(schema.chartOfAccounts.tenantId, tenantId))
}

describe('setup complete: the chart of accounts template and the fiscal year (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    mockPool = new FakePool(pglite)

    // The reads of the test run on their own client, so the pool only counts
    // the queries of the route.
    const testClient = await pgliteAsPool(pglite).connect()
    testDb = drizzle(testClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'setup-fiscal-year-owner@example.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Setup Owner',
      phone: '+96550000003',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('refuses the unnumbered chart of accounts template and writes nothing', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      coaTemplate: 'unnumbered',
    })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details.map((detail: { field: string }) => detail.field)).toContain('coaTemplate')

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await accountsOfCompany(company.tenantId)).toHaveLength(0)
    expect(await fiscalYearsOfCompany(company.tenantId)).toHaveLength(0)
  })

  it('refuses a fiscal year start that is not a real date and writes nothing', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      fiscalYearStart: '2026-02-30',
      fiscalYearEnd: '2026-12-31',
    })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details.map((detail: { field: string }) => detail.field)).toContain('fiscalYearStart')

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await fiscalYearsOfCompany(company.tenantId)).toHaveLength(0)
  })

  it('refuses a fiscal year that is not a date at all and writes nothing', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      fiscalYearStart: 'garbage',
      fiscalYearEnd: 'also garbage',
    })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details.map((detail: { field: string }) => detail.field)).toContain('fiscalYearStart')

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await fiscalYearsOfCompany(company.tenantId)).toHaveLength(0)
  })

  it('refuses half a fiscal year and writes nothing', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      fiscalYearStart: '2026-01-01',
    })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details.map((detail: { field: string }) => detail.field)).toContain('fiscalYearEnd')

    expect(mockPool.queries).toBe(0)

    expect(await fiscalYearsOfCompany(company.tenantId)).toHaveLength(0)
  })

  it('writes one fiscal year with the dates of the request', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      coaTemplate: 'numbered',
      fiscalYearStart: '2026-04-01',
      fiscalYearEnd: '2027-03-31',
      fiscalYearName: 'FY 2026-2027',
    })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    // The request reached the database.
    expect(mockPool.queries).toBeGreaterThan(0)

    const fiscalYears = await fiscalYearsOfCompany(company.tenantId)
    expect(fiscalYears).toHaveLength(1)
    expect(fiscalYears[0].name).toBe('FY 2026-2027')
    expect(fiscalYears[0].startDate).toBe('2026-04-01')
    expect(fiscalYears[0].endDate).toBe('2027-03-31')

    // Every account of the chart of accounts keeps its number: the
    // account_number column does not accept a NULL.
    const accounts = await accountsOfCompany(company.tenantId)
    expect(accounts.length).toBeGreaterThan(0)
    expect(accounts.every((account) => account.accountNumber !== null)).toBe(true)
  })
})
