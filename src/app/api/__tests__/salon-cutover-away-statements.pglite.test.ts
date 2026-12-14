/** @jest-environment node */

/**
 * The switch AWAY from the salon (P1 of the review).
 *
 * A company that leaves the salon leaves the engine of the salon behind. A
 * statement of the salon that is approved and was never paid is money the
 * company still owes to its staff, and the engine of the legacy engine never
 * pays it: the switch is therefore refused while such a statement exists, and
 * it goes through once the company settles it.
 *
 * The test drives the REAL makeDefault handler of PATCH /api/activities/[id],
 * so the check is exercised where it runs: inside the transaction that
 * performs the switch, under the advisory lock of the cutover.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

/**
 * The statements of the request, with their parameters.
 *
 * The suite watches the ORDER of the statements of the switch: the advisory
 * lock of the cutover has to be taken BEFORE the count of the statements the
 * company still owes.
 */
interface LoggedStatement {
  readonly text: string
  readonly values: unknown[]
}

const sqlLog: LoggedStatement[] = []

/** The index of the statement that takes the advisory lock of the cutover. */
function cutoverLockIndex(): number {
  return sqlLog.findIndex(
    (entry) =>
      entry.text.includes('pg_advisory_xact_lock') &&
      entry.values.some(
        (value) =>
          typeof value === 'string' && value.startsWith(LEGACY_CUTOVER_LOCK_PREFIX),
      ),
  )
}

/**
 * The index of the statement that counts the statements the company still
 * owes: the count of the salon, never the count of the legacy engine.
 */
function unpaidSalonCountIndex(): number {
  return sqlLog.findIndex(
    (entry) =>
      /count\(\*\)/i.test(entry.text) &&
      entry.text.includes('commission_payouts') &&
      entry.values.some((value) => value === 'salon'),
  )
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PATCH as updateActivity } from '@/app/api/activities/[id]/route'
import { LEGACY_CUTOVER_LOCK_PREFIX } from '@/lib/commissions/legacy-cutover'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111151'
const USER_A = '33333333-3333-4333-8333-333333333351'

const ACT_SALON = 'aaaa1111-1111-4111-8111-111111111151'
const ACT_RETAIL = 'aaaa2222-2222-4222-8222-222222222252'

const STATEMENT_APPROVED = 'cccc1111-1111-4111-8111-111111111151'

function buildSession(businessType: string) {
  return {
    user: {
      id: USER_A,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_A,
      tenantSlug: 'cutover-away',
      tenantName: 'Cutover Away',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

async function readTenant() {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A)),
  )
  return row
}

async function readActivity(id: string) {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.activities).where(eq(schema.activities.id, id)),
  )
  return row
}

/**
 * One statement of the salon, in the state the suite needs.
 *
 * The row is written the way the DATABASE writes it: a statement of the salon
 * is CREATED as a draft, and it reaches the approved state and then the paid
 * state through the transitions of its lifecycle (drizzle/0160, the guard
 * "pospay_salon_payout_guard"). A statement that is created as an approved row
 * is refused by the database, and so is one that is created as a paid row.
 */
async function insertSalonStatement(state: 'draft' | 'approved' | 'paid'): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.commissionPayouts).values({
      id: STATEMENT_APPROVED,
      tenantId: TENANT_A,
      payoutNo: 'PAY-SALON-1',
      userId: USER_A,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      totalAmount: '18.000',
      commissionsCount: 1,
      status: 'draft',
      origin: 'salon',
      employeeName: 'Stylist One',
      currency: 'KWD',
      edition: 1,
      createdBy: USER_A,
    })
  })

  if (state === 'draft') return

  await withoutTenant(async (tx) => {
    await tx
      .update(schema.commissionPayouts)
      .set({
        status: 'approved',
        approvedBy: USER_A,
        approvedAt: new Date('2026-12-01T09:00:00.000Z'),
        disposition: 'payable',
      })
      .where(eq(schema.commissionPayouts.id, STATEMENT_APPROVED))
  })

  if (state === 'approved') return

  await withoutTenant(async (tx) => {
    await tx
      .update(schema.commissionPayouts)
      .set({
        status: 'paid',
        paidBy: USER_A,
        paidAt: new Date('2026-12-02T09:00:00.000Z'),
        paymentMethod: 'bank_transfer',
        paymentReference: 'BANK-TRANSFER-1',
        settledAmount: '18.000',
        autoPosted: false,
        postingNote: 'posting skipped: auto-post off',
      })
      .where(eq(schema.commissionPayouts.id, STATEMENT_APPROVED))
  })
}

describe('the switch away from the salon refuses the statements it still owes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      // Every statement of the request is logged, so the suite can watch the
      // order of the lock of the cutover and of the count.
      connect: async () => {
        const client = await basePool.connect()
        return {
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            sqlLog.push({ text, values: values ?? [] })
            return client.query(queryOrText, values)
          },
          release: () => client.release(),
        }
      },
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_A,
        name: 'Cutover Away Co',
        slug: 'cutover-away',
        email: 'owner@example.com',
        businessType: 'salon',
        currency: 'KWD',
      })

      await tx.insert(schema.users).values({
        id: USER_A,
        tenantId: TENANT_A,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession('salon'))
    mockResolveUserIdRequired.mockResolvedValue(USER_A)
    sqlLog.length = 0

    await withoutTenant(async (tx) => {
      await tx.delete(schema.commissionPayouts)
      await tx.delete(schema.activities)

      await tx
        .update(schema.tenants)
        .set({ businessType: 'salon' })
        .where(eq(schema.tenants.id, TENANT_A))

      await tx.insert(schema.activities).values([
        {
          id: ACT_SALON,
          tenantId: TENANT_A,
          name: 'Salon Ops',
          businessType: 'salon',
          isDefault: true,
          isActive: true,
        },
        {
          id: ACT_RETAIL,
          tenantId: TENANT_A,
          name: 'Retail Ops',
          businessType: 'retail',
          isDefault: false,
          isActive: true,
        },
      ])
    })
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('refuses the switch away from the salon with 409 SALON_STATEMENTS_UNPAID while a statement is approved and unpaid, and nothing is switched', async () => {
    await insertSalonStatement('approved')

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RETAIL, 'PATCH', {
        makeDefault: true,
      }),
      idParams(ACT_RETAIL),
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as {
      code: string
      unpaidStatements: number
      message: { en: string; ar: string }
    }
    expect(body.code).toBe('SALON_STATEMENTS_UNPAID')
    expect(body.unpaidStatements).toBe(1)
    expect(body.message.en).toMatch(/not paid/i)
    expect(body.message.ar.length).toBeGreaterThan(0)

    // Nothing moved: the company keeps its business type and its default.
    expect((await readTenant()).businessType).toBe('salon')
    expect((await readActivity(ACT_SALON)).isDefault).toBe(true)
    expect((await readActivity(ACT_RETAIL)).isDefault).toBe(false)
  })

  it('switches away from the salon once the statement is paid', async () => {
    await insertSalonStatement('paid')

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RETAIL, 'PATCH', {
        makeDefault: true,
      }),
      idParams(ACT_RETAIL),
    )

    expect(res.status).toBe(200)
    expect((await readTenant()).businessType).toBe('retail')
    expect((await readActivity(ACT_RETAIL)).isDefault).toBe(true)
    expect((await readActivity(ACT_SALON)).isDefault).toBe(false)
  })

  it('a draft statement of the salon does not block the switch: a draft is not money the company owes', async () => {
    await insertSalonStatement('draft')

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RETAIL, 'PATCH', {
        makeDefault: true,
      }),
      idParams(ACT_RETAIL),
    )

    expect(res.status).toBe(200)
    expect((await readTenant()).businessType).toBe('retail')
  })

  it('takes the advisory lock of the cutover BEFORE the count of the statements the company still owes', async () => {
    await insertSalonStatement('approved')

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RETAIL, 'PATCH', {
        makeDefault: true,
      }),
      idParams(ACT_RETAIL),
    )
    expect(res.status).toBe(409)

    const lockIndex = cutoverLockIndex()
    const countIndex = unpaidSalonCountIndex()
    expect(lockIndex).toBeGreaterThanOrEqual(0)
    expect(countIndex).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeLessThan(countIndex)
  })
})
