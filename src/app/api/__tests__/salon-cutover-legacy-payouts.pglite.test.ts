/** @jest-environment node */

/**
 * The cutover of a company to the salon (P1 of the review).
 *
 * A company that switches its default business type to the salon leaves the
 * legacy commission engine behind. The rows of that engine that are still
 * open (a payout that is neither paid nor voided, a commission that was
 * approved and never paid) are money the company still owes, and the salon
 * engine never pays them. The switch is therefore refused while they are
 * open, and it goes through once the company settles or voids them.
 *
 * The test drives the REAL makeDefault handler of PATCH /api/activities/[id],
 * so the check is exercised where it runs: inside the transaction that
 * performs the switch.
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
 * The suite watches the ORDER of the statements of the cutover and of the
 * writers of the legacy engine: the advisory lock of the cutover has to be
 * taken BEFORE the count of the open rows, and the writers of the legacy
 * engine have to take the SAME lock BEFORE they write their row.
 */
interface LoggedStatement {
  readonly text: string
  readonly values: unknown[]
}

const sqlLog: LoggedStatement[] = []

/** One advisory lock of pg_locks. */
interface AdvisoryLock {
  classid: number
  objid: number
  objsubid: number
  granted: boolean
}

/**
 * The advisory locks that the backend held right after each statement.
 *
 * The index of a statement and the index of its locks are the same, so the
 * suite can ask what the backend held AT the moment of a statement: the lock
 * of the cutover is held while the count of the open rows runs, and the lock
 * of the writers of the legacy engine is held while they write their row.
 */
const advisoryLocksByStatement: AdvisoryLock[][] = []

/** The count of the open payouts of the legacy engine, as the route writes it. */
const CUTOVER_COUNT = /count\(\*\).*commission_payouts/i

function isCutoverCount(text: string): boolean {
  return CUTOVER_COUNT.test(text)
}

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

/** The index of the statement that counts the open payouts of the legacy engine. */
function cutoverCountIndex(): number {
  return sqlLog.findIndex(
    (entry) => isCutoverCount(entry.text) && !entry.text.includes('pg_advisory'),
  )
}

/** The index of the statement that writes the given table. */
function writeIndex(table: string): number {
  return sqlLog.findIndex(
    (entry) =>
      entry.text.toLowerCase().includes(`insert into "${table}"`) ||
      entry.text.toLowerCase().includes(`update "${table}"`),
  )
}

/**
 * The advisory locks that the backend of the request holds right now.
 *
 * The lock of the transaction is visible in pg_locks, so the suite reads it
 * from the same backend that runs the request: the lock of the cutover is
 * HELD while the count of the open rows runs, and not only after it.
 */
async function readAdvisoryLocks(): Promise<AdvisoryLock[]> {
  const result = await pglite.query<{
    classid: number
    objid: number
    objsubid: number
    granted: boolean
  }>('SELECT classid, objid, objsubid, granted FROM pg_locks WHERE locktype = $1', [
    'advisory',
  ])
  return result.rows
}

/**
 * The key of the advisory lock of the cutover of a company, as the database
 * computes it.
 *
 * The suite computes the key on its own, so the assertion does not trust the
 * text of the statement the route sends: it checks the lock the backend
 * really holds.
 */
async function cutoverLockKey(tenantId: string): Promise<{ classid: number; objid: number }> {
  const result = await pglite.query<{ classid: number; objid: number }>(
    'SELECT ((hashtext($1::text)::bigint >> 32) & 4294967295)::oid AS classid,' +
      ' (hashtext($1::text)::bigint & 4294967295)::oid AS objid',
    [LEGACY_CUTOVER_LOCK_PREFIX + tenantId],
  )
  return result.rows[0]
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
import { POST as createCommissionPayout } from '@/app/api/commission-payouts/route'
import { PUT as updateCommission } from '@/app/api/commissions/[id]/route'
import { LEGACY_CUTOVER_LOCK_PREFIX } from '@/lib/commissions/legacy-cutover'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111141'
const USER_A = '33333333-3333-4333-8333-333333333341'

const ACT_RETAIL = 'aaaa1111-1111-4111-8111-111111111141'
const ACT_SALON = 'aaaa2222-2222-4222-8222-222222222242'
const ACT_RESTAURANT = 'aaaa3333-3333-4333-8333-333333333343'

const PAYOUT_OPEN = 'cccc1111-1111-4111-8111-111111111141'
const COMMISSION_OPEN = 'dddd1111-1111-4111-8111-111111111141'

function buildSession(businessType: string) {
  return {
    user: {
      id: USER_A,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_A,
      tenantSlug: 'cutover-a',
      tenantName: 'Cutover A',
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
    tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A))
  )
  return row
}

async function readActivity(id: string) {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.activities).where(eq(schema.activities.id, id))
  )
  return row
}

describe('the cutover to the salon refuses the open rows of the legacy engine (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      // Every statement of the request is logged, and the advisory locks that
      // the backend holds are read at the moment of the count of the open
      // rows.
      connect: async () => {
        const client = await basePool.connect()
        return {
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            sqlLog.push({ text, values: values ?? [] })
            const result = await client.query(queryOrText, values)
            advisoryLocksByStatement.push(await readAdvisoryLocks())
            return result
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
        name: 'Cutover Co',
        slug: 'cutover-a',
        email: 'owner@example.com',
        businessType: 'retail',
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
    mockAuthWithCompany.mockResolvedValue(buildSession('retail'))
    mockResolveUserIdRequired.mockResolvedValue(USER_A)
    sqlLog.length = 0
    advisoryLocksByStatement.length = 0

    await withoutTenant(async (tx) => {
      await tx.delete(schema.commissions)
      await tx.delete(schema.commissionPayouts)
      await tx.delete(schema.branches)
      await tx.delete(schema.activities)

      await tx.update(schema.tenants).set({ businessType: 'retail' }).where(eq(schema.tenants.id, TENANT_A))

      await tx.insert(schema.activities).values([
        {
          id: ACT_RETAIL,
          tenantId: TENANT_A,
          name: 'Retail Ops',
          businessType: 'retail',
          isDefault: true,
          isActive: true,
        },
        {
          id: ACT_SALON,
          tenantId: TENANT_A,
          name: 'Salon Ops',
          businessType: 'salon',
          isDefault: false,
          isActive: true,
        },
        {
          id: ACT_RESTAURANT,
          tenantId: TENANT_A,
          name: 'Restaurant Ops',
          businessType: 'restaurant',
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

  it('refuses the switch to the salon with 409 LEGACY_COMMISSIONS_OPEN while a legacy payout is open, and nothing is switched', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_OPEN,
        tenantId: TENANT_A,
        payoutNo: 'PAY-OPEN-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'approved',
        origin: 'legacy',
      })
      await tx.insert(schema.commissions).values({
        id: COMMISSION_OPEN,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
        payoutId: PAYOUT_OPEN,
      })
    })

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_SALON, 'PATCH', { makeDefault: true }),
      idParams(ACT_SALON)
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as {
      code: string
      openPayouts: number
      message: { en: string; ar: string }
    }
    expect(body.code).toBe('LEGACY_COMMISSIONS_OPEN')
    expect(body.openPayouts).toBe(1)
    expect(body.message.en).toMatch(/settle or void/i)
    expect(body.message.ar.length).toBeGreaterThan(0)

    // Nothing moved: the company keeps its business type and its default.
    const tenant = await readTenant()
    expect(tenant.businessType).toBe('retail')
    expect((await readActivity(ACT_SALON)).isDefault).toBe(false)
    expect((await readActivity(ACT_RETAIL)).isDefault).toBe(true)
  })

  it('switches to the salon once the legacy payout is paid', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_OPEN,
        tenantId: TENANT_A,
        payoutNo: 'PAY-OPEN-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'paid',
        origin: 'legacy',
      })
    })

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_SALON, 'PATCH', { makeDefault: true }),
      idParams(ACT_SALON)
    )

    expect(res.status).toBe(200)
    expect((await readTenant()).businessType).toBe('salon')
    expect((await readActivity(ACT_SALON)).isDefault).toBe(true)
    expect((await readActivity(ACT_RETAIL)).isDefault).toBe(false)
  })

  it('switches to a non-salon business type while a legacy payout is still open', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_OPEN,
        tenantId: TENANT_A,
        payoutNo: 'PAY-OPEN-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'approved',
        origin: 'legacy',
      })
    })

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RESTAURANT, 'PATCH', { makeDefault: true }),
      idParams(ACT_RESTAURANT)
    )

    expect(res.status).toBe(200)
    expect((await readTenant()).businessType).toBe('restaurant')
    expect((await readActivity(ACT_RESTAURANT)).isDefault).toBe(true)
  })

  it('takes the advisory lock of the cutover before a switch AWAY from the salon writes the business type of the company', async () => {
    // The company is a salon: the switch away from it writes the business
    // type of the company, and EVERY write of that row takes the lock of
    // the cutover, exactly like the switch to the salon.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.tenants)
        .set({ businessType: 'salon' })
        .where(eq(schema.tenants.id, TENANT_A))
    })

    sqlLog.length = 0
    advisoryLocksByStatement.length = 0

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_RESTAURANT, 'PATCH', { makeDefault: true }),
      idParams(ACT_RESTAURANT)
    )

    expect(res.status).toBe(200)
    expect((await readTenant()).businessType).toBe('restaurant')

    // The lock of the cutover is taken BEFORE the row of the company is
    // written, and it is HELD while the row is written: a writer of the
    // legacy engine that takes the same lock is never separated from the
    // switch of the business type of the company.
    const lockIndex = cutoverLockIndex()
    const write = writeIndex('tenants')
    expect(lockIndex).toBeGreaterThanOrEqual(0)
    expect(write).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeLessThan(write)

    const key = await cutoverLockKey(TENANT_A)
    const held = advisoryLocksByStatement[write] ?? []
    expect(
      held.some(
        lock =>
          lock.classid === key.classid &&
          lock.objid === key.objid &&
          lock.granted,
      ),
    ).toBe(true)
  })

  it('refuses the switch to the salon with 409 LEGACY_COMMISSIONS_OPEN while an approved commission is unpaid and no payout took it', async () => {
    // An approved commission that belongs to no payout is money the company
    // still owes, exactly like an open payout: the salon engine never pays
    // it, so the switch is refused.
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_OPEN,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
      })
    })

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_SALON, 'PATCH', { makeDefault: true }),
      idParams(ACT_SALON)
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as {
      code: string
      openPayouts: number
      openCommissions: number
      message: { en: string; ar: string }
    }
    expect(body.code).toBe('LEGACY_COMMISSIONS_OPEN')
    expect(body.openPayouts).toBe(0)
    expect(body.openCommissions).toBe(1)
    expect(body.message.en).toMatch(/settle or void/i)
    expect(body.message.ar.length).toBeGreaterThan(0)

    // Nothing moved: the company keeps its business type and its default.
    expect((await readTenant()).businessType).toBe('retail')
    expect((await readActivity(ACT_SALON)).isDefault).toBe(false)
    expect((await readActivity(ACT_RETAIL)).isDefault).toBe(true)
  })

  it('takes the advisory lock of the cutover BEFORE the count of the open rows, and holds it while it counts', async () => {
    const key = await cutoverLockKey(TENANT_A)

    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_SALON, 'PATCH', { makeDefault: true }),
      idParams(ACT_SALON)
    )
    expect(res.status).toBe(200)

    // The lock is taken before the count, never after it.
    const lockIndex = cutoverLockIndex()
    const countIndex = cutoverCountIndex()
    expect(lockIndex).toBeGreaterThanOrEqual(0)
    expect(countIndex).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeLessThan(countIndex)

    // The lock is HELD while the count runs: the backend that counts already
    // holds the lock of the cutover, so a writer of the legacy engine that
    // takes the same lock waits for the end of this transaction.
    const held = advisoryLocksByStatement[countIndex] ?? []
    expect(
      held.some(
        (lock) =>
          lock.classid === key.classid &&
          lock.objid === key.objid &&
          lock.granted,
      ),
    ).toBe(true)
  })

  it('the creation of a legacy payout takes the SAME advisory lock before it writes the payout', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_OPEN,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
        createdAt: new Date('2026-10-15T10:00:00.000Z'),
      })
    })

    sqlLog.length = 0
    advisoryLocksByStatement.length = 0

    const created = await createCommissionPayout(
      makeRequest('http://localhost/api/commission-payouts', 'POST', {
        userId: USER_A,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
      })
    )
    expect(created.status).toBe(200)

    // The lock of the writer is taken before the row of the payout is
    // written, so the writer and the cutover exclude each other.
    const lockIndex = cutoverLockIndex()
    const insertIndex = writeIndex('commission_payouts')
    expect(lockIndex).toBeGreaterThanOrEqual(0)
    expect(insertIndex).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeLessThan(insertIndex)

    // And the lock it holds is the lock of the cutover, the same key.
    const key = await cutoverLockKey(TENANT_A)
    const held = advisoryLocksByStatement[insertIndex] ?? []
    expect(
      held.some(
        (lock) =>
          lock.classid === key.classid &&
          lock.objid === key.objid &&
          lock.granted,
      ),
    ).toBe(true)
  })

  it('the approval of a commission takes the SAME advisory lock before it writes the commission', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_OPEN,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'pending',
      })
    })

    sqlLog.length = 0
    advisoryLocksByStatement.length = 0

    const approved = await updateCommission(
      makeRequest('http://localhost/api/commissions/' + COMMISSION_OPEN, 'PUT', {
        status: 'approved',
      }),
      idParams(COMMISSION_OPEN)
    )
    expect(approved.status).toBe(200)

    const lockIndex = cutoverLockIndex()
    const updateIndex = writeIndex('commissions')
    expect(lockIndex).toBeGreaterThanOrEqual(0)
    expect(updateIndex).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeLessThan(updateIndex)

    const key = await cutoverLockKey(TENANT_A)
    const held = advisoryLocksByStatement[updateIndex] ?? []
    expect(
      held.some(
        (lock) =>
          lock.classid === key.classid &&
          lock.objid === key.objid &&
          lock.granted,
      ),
    ).toBe(true)
  })

  it('a legacy payout written by the payout route blocks the cutover (the ordered interleave)', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_OPEN,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
        createdAt: new Date('2026-10-15T10:00:00.000Z'),
      })
    })

    // The writer of the legacy engine runs first and takes its commission.
    const created = await createCommissionPayout(
      makeRequest('http://localhost/api/commission-payouts', 'POST', {
        userId: USER_A,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
      })
    )
    expect(created.status).toBe(200)

    // The cutover runs afterwards and finds the payout the writer left open:
    // it refuses, and the money of the staff is not stranded by the switch.
    const res = await updateActivity(
      makeRequest('http://localhost/api/activities/' + ACT_SALON, 'PATCH', { makeDefault: true }),
      idParams(ACT_SALON)
    )

    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string; openPayouts: number }
    expect(body.code).toBe('LEGACY_COMMISSIONS_OPEN')
    expect(body.openPayouts).toBe(1)
    expect((await readTenant()).businessType).toBe('retail')
    expect((await readActivity(ACT_SALON)).isDefault).toBe(false)
  })
})
