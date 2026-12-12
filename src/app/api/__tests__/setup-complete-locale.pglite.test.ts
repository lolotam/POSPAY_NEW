/** @jest-environment node */

/**
 * The language of the setup screen decides the language of the initial
 * values of the new company (the letter head, the print templates and the
 * footer).
 *
 * A screen that sends a supported language gets the copy of that language.
 * A screen that sends none, or one that sends a language the product does
 * not offer, falls back to the language of the account that runs the setup,
 * and then to the default of the product.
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

const ENGLISH_ACCOUNT_ID = '88888888-8888-4888-8888-888888888888'
const ARABIC_ACCOUNT_ID = '77777777-7777-4777-8777-777777777777'
const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'

let companySeq = 0

/**
 * A company that is ready for its setup: an owner, a default activity and a
 * default branch. The owner belongs to the given account, so the language of
 * that account is the language the route falls back to.
 */
async function seedCompany(accountId: string) {
  companySeq += 1
  const suffix = String(companySeq).padStart(12, '0')
  const tenantId = '11111111-0000-4000-8000-' + suffix
  const userId = '22222222-0000-4000-8000-' + suffix
  const slug = 'setup-locale-' + companySeq

  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: 'Setup Locale ' + companySeq,
    slug,
    email: 'owner-' + companySeq + '@example.com',
    primaryOwnerId: accountId,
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
    name: 'Setup Locale ' + companySeq,
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.users).values({
    id: userId,
    tenantId,
    accountId,
    email: 'owner-' + companySeq + '@example.com',
    passwordHash: PASSWORD_HASH,
    fullName: 'Setup Owner ' + companySeq,
    role: 'owner',
    isActive: true,
  })

  mockAuth.mockResolvedValue({
    user: { id: userId, accountId, name: 'Setup Owner' },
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

async function readLetterHead(tenantId: string) {
  const [letterHead] = await testDb
    .select()
    .from(schema.letterHeads)
    .where(eq(schema.letterHeads.tenantId, tenantId))
  return letterHead
}

async function readTemplateNames(tenantId: string) {
  const rows = await testDb
    .select({ name: schema.printTemplates.name })
    .from(schema.printTemplates)
    .where(eq(schema.printTemplates.tenantId, tenantId))
  return rows.map((row) => row.name)
}

describe('setup complete: the language of the initial values (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    mockPool = new FakePool(pglite)

    const testClient = await pgliteAsPool(pglite).connect()
    testDb = drizzle(testClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ENGLISH_ACCOUNT_ID,
      email: 'english-owner@example.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'English Owner',
      phone: '+96550000002',
      language: 'en',
    })

    await testDb.insert(schema.accounts).values({
      id: ARABIC_ACCOUNT_ID,
      email: 'arabic-owner@example.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Arabic Owner',
      phone: '+96550000003',
      language: 'ar',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('an English setup seeds the English letter head, templates and footer', async () => {
    const company = await seedCompany(ENGLISH_ACCOUNT_ID)

    const { response, body } = await postSetup(company.slug, { locale: 'en' })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    const letterHead = await readLetterHead(company.tenantId)
    expect(letterHead.name).toBe('Default')
    expect(letterHead.footerHtml).toContain('Thank you for your business')

    const names = await readTemplateNames(company.tenantId)
    expect(names).toContain('Default Sales Invoice')
    expect(names).toContain('Default Receipt / POS')
  }, 120_000)

  it('a language the product does not offer falls back to the language of the account', async () => {
    const company = await seedCompany(ENGLISH_ACCOUNT_ID)

    const { response, body } = await postSetup(company.slug, { locale: 'fr' })

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    const letterHead = await readLetterHead(company.tenantId)
    expect(letterHead.name).toBe('Default')
    expect(letterHead.footerHtml).toContain('Thank you for your business')
  }, 120_000)

  it('a setup without a language falls back to the language of the account', async () => {
    const company = await seedCompany(ARABIC_ACCOUNT_ID)

    const { response, body } = await postSetup(company.slug, {})

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)

    const letterHead = await readLetterHead(company.tenantId)
    expect(letterHead.name).toBe('افتراضي')
    expect(letterHead.footerHtml).toContain('شكرًا لتعاملكم معنا')

    const names = await readTemplateNames(company.tenantId)
    expect(names).toContain('افتراضي فاتورة بيع')
  }, 120_000)
})
