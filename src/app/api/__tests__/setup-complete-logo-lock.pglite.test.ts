/** @jest-environment node */

/**
 * The logo of the setup names an object of the bucket, and the setup locks the
 * row of the company FOR NO KEY UPDATE (round-2 review of fix/body-url-lock).
 *
 * A view created from the same key takes the lock of the key and then the row
 * of the company through its foreign key, so the two requests would wait for
 * each other when the setup locked the row first. The lock of the key is
 * therefore taken before the row of the company.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' | 'object' }
type Recorded = { text: string; values: unknown[] }
const recorded: Recorded[] = []

let pglite: PGliteType
let mockPool: FakePool
let testDb: ReturnType<typeof drizzle<typeof schema>>

/**
 * The route talks to the database through the shared pool, so the pool is
 * faked here. Drizzle reads the name of the constructor to know that the
 * client is a pool, so the class is named after one.
 */
class FakePool {
  private readonly client: {
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }

  constructor(database: PGliteType) {
    this.client = {
      query: async (queryOrText: QueryConfig, values?: unknown[]) => {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        recorded.push({ text, values: params })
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
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { auth } from '@/lib/auth'
import { POST as completeSetup } from '@/app/api/c/[slug]/setup/complete/route'

const mockAuth = auth as jest.Mock

const ACCOUNT_ID = '88888888-8888-4888-8888-888888888888'
const TENANT_ID = '99999999-0000-4000-8000-0000000000a1'
const USER_ID = '99999999-0000-4000-8000-0000000000a2'
const FILE_ID = '99999999-0000-4000-8000-0000000000a3'
const SLUG = 'logo-lock'
const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'
const LOGO_URL = `https://cdn.example.com/${SLUG}/ab/logo.png`

/** The index of the first statement matching the pattern, from a start. */
function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

async function logoOf(tenantId: string) {
  const [row] = await testDb.select({ logoUrl: schema.tenants.logoUrl }).from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId))
  return row.logoUrl
}

describe('the logo of the setup complete (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    mockPool = new FakePool(pglite)
    // The reads of the test run on their own client, so the pool only records
    // the statements of the route.
    const testClient = await pgliteAsPool(pglite).connect()
    testDb = drizzle(testClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID, email: 'owner@logo-lock.test', passwordHash: PASSWORD_HASH,
      fullName: 'Logo Lock Owner', phone: '+96550000009',
    })
    await testDb.insert(schema.tenants).values({
      id: TENANT_ID, name: 'Logo Lock', slug: SLUG, email: 'owner@logo-lock.test',
      primaryOwnerId: ACCOUNT_ID, businessType: 'retail',
    })
    const [activity] = await testDb.insert(schema.activities).values({
      tenantId: TENANT_ID, name: 'retail', businessType: 'retail', isDefault: true, isActive: true,
    }).returning()
    await testDb.insert(schema.branches).values({
      tenantId: TENANT_ID, activityId: activity.id, name: 'Logo Lock', code: 'MAIN',
      isDefault: true, isActive: true,
    })
    await testDb.insert(schema.users).values({
      id: USER_ID, tenantId: TENANT_ID, accountId: ACCOUNT_ID, email: 'owner@logo-lock.test',
      passwordHash: PASSWORD_HASH, fullName: 'Logo Lock Owner', role: 'owner', isActive: true,
    })
    // The trusted upload record of the company that names the logo.
    await testDb.insert(schema.files).values({
      id: FILE_ID, tenantId: TENANT_ID, fileName: 'logo.png', fileType: 'image/png', fileSize: 10,
      isPrivate: false, isFolder: false, fileUrl: LOGO_URL, contentHash: 'logo-hash',
      uploadedBy: USER_ID,
    })

    mockAuth.mockResolvedValue({ user: { id: USER_ID, accountId: ACCOUNT_ID, name: 'Logo Lock Owner' } })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('takes the lock of the logo key before it locks the row of the company', async () => {
    recorded.length = 0

    const response = await completeSetup(
      new NextRequest(`https://${SLUG}.example.com/api/c/${SLUG}/setup/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ logoUrl: LOGO_URL, locale: 'en' }),
      }),
      { params: Promise.resolve({ slug: SLUG }) },
    )

    expect(response.status).toBe(200)
    expect(await logoOf(TENANT_ID)).toBe(LOGO_URL)
    // The lock of the key is the one of the storage keys, not the hierarchy lock.
    const advisory = indexOf(/pg_advisory_xact_lock\(hashtextextended/i)
    const tenantRow = indexOf(/from "tenants"[\s\S]*for no key update/i)
    expect(advisory).toBeGreaterThanOrEqual(0)
    expect(tenantRow).toBeGreaterThan(advisory)
  }, 120_000)
})
