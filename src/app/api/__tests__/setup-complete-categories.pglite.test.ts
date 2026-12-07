/** @jest-environment node */

/**
 * Security P1: the setup wizard sends the categories of the new company.
 *
 * The route must refuse a list that is too long and a name that does not fit
 * the categories.name column, and it must refuse them before it writes
 * anything.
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

  /** The queries the route sent to the database. */
  get queries(): number {
    return this.counter.queries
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
        // Drizzle reads the rows of a query that has fields as arrays, so the
        // row mode of the request has to be answered.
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

const ACCOUNT_ID = '88888888-8888-4888-8888-888888888888'
const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'

let companySeq = 0

/** A company that is ready for its setup: an owner, a default activity and a
 * default branch. */
async function seedCompany() {
  companySeq += 1
  const suffix = String(companySeq).padStart(12, '0')
  const tenantId = '11111111-0000-4000-8000-' + suffix
  const userId = '22222222-0000-4000-8000-' + suffix
  const slug = 'setup-categories-' + companySeq

  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: 'Setup Categories ' + companySeq,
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
    name: 'Setup Categories ' + companySeq,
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
  const response = await completeSetup(makeRequest(slug, body), {
    params: Promise.resolve({ slug }),
  })
  return { response, body: await response.json() }
}

async function readCategories(tenantId: string) {
  return testDb
    .select()
    .from(schema.categories)
    .where(eq(schema.categories.tenantId, tenantId))
}

async function readTenant(tenantId: string) {
  const [tenant] = await testDb
    .select()
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId))
  return tenant
}

describe('setup complete: the categories of the new company (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    mockPool = new FakePool(pglite)

    // The reads of the test run on their own client, so the pool only counts
    // the queries of the route.
    const testClient = await pgliteAsPool(pglite).connect()
    testDb = drizzle(testClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'setup-owner@example.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Setup Owner',
      phone: '+96550000001',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('refuses more than fifty categories and writes nothing', async () => {
    const company = await seedCompany()
    const selectedCategories = Array.from({ length: 51 }, (_, index) => 'Category ' + index)

    const { response, body } = await postSetup(company.slug, { selectedCategories })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details).toEqual([
      {
        field: 'selectedCategories',
        message: 'A company can start with at most 50 categories',
      },
    ])

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await readCategories(company.tenantId)).toHaveLength(0)
    expect((await readTenant(company.tenantId)).setupCompletedAt).toBeNull()
  })

  it('refuses a category name that does not fit the column and writes nothing', async () => {
    const company = await seedCompany()

    const { response, body } = await postSetup(company.slug, {
      selectedCategories: ['a'.repeat(256)],
    })

    expect(response.status).toBe(400)
    expect(body.error).toBe('Validation failed')
    expect(body.details).toEqual([
      {
        field: 'selectedCategories.0',
        message: 'Category name must be 255 characters or less',
      },
    ])

    // The request is refused before the route touches the database.
    expect(mockPool.queries).toBe(0)

    expect(await readCategories(company.tenantId)).toHaveLength(0)
    expect((await readTenant(company.tenantId)).setupCompletedAt).toBeNull()
  })

  it('accepts fifty categories and a name of 255 characters', async () => {
    const company = await seedCompany()
    const longName = 'b'.repeat(255)
    const selectedCategories = [
      ...Array.from({ length: 49 }, (_, index) => 'Category ' + index),
      longName,
    ]

    const { response, body } = await postSetup(company.slug, { selectedCategories })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    // The counter of the pool works: the accepted request did reach the
    // database.
    expect(mockPool.queries).toBeGreaterThan(0)

    const rows = await readCategories(company.tenantId)
    expect(rows).toHaveLength(50)
    expect(rows.map((row) => row.name)).toContain(longName)
  })
})
