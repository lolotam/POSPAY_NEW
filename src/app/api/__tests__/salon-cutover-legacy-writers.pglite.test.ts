/** @jest-environment node */

/**
 * The writers of the legacy engine and the cutover of the company to the
 * salon (P1 of the review).
 *
 * EVERY writer of the legacy engine takes the advisory lock of the cutover
 * FIRST, inside its own transaction, and reads the business type of the
 * company from the DATABASE after the lock. The value of the session is
 * never the authority: a session that was opened before the cutover still
 * carries the business type the company had before it, and a writer that
 * trusts it writes a row of the legacy engine in a company that has already
 * become a salon.
 *
 * The interleave of the cutover and a writer is played from the STATEMENT of
 * the lock, never from a hook of the production code: the PGlite of the
 * repository has no second connection (PGlite 0.5 exposes no `connect`), so
 * the physical wait of two backends cannot be reproduced in this harness.
 * The suite watches the statements of the backend, and the moment the
 * backend takes the lock of the cutover it plays the part of the cutover
 * that wins the race, IN THE TRANSACTION of the writer: the suite observes
 * that the lock of the cutover is HELD at that moment, and the writer
 * refuses the company that became a salon.
 *
 * The suite drives the REAL handlers, so the safeguards are exercised where
 * they run: inside the transaction that performs the write.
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

/** The statement of a request, with its parameters. */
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
import { PUT as updateCommission } from '@/app/api/commissions/[id]/route'
import { POST as createCommissionPayout } from '@/app/api/commission-payouts/route'
import { PUT as updatePayout } from '@/app/api/commission-payouts/[id]/route'
import { LEGACY_CUTOVER_LOCK_PREFIX } from '@/lib/commissions/legacy-cutover'
import { PAYOUT_STATUS_CHANGED } from '@/lib/commissions/payout-lifecycle'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111141'
const USER_A = '33333333-3333-4333-8333-333333333341'

const ACT_RETAIL = 'aaaa1111-1111-4111-8111-111111111141'
const ACT_SALON = 'aaaa2222-2222-4222-8222-222222222242'

const COMMISSION_PENDING = 'dddd1111-1111-4111-8111-111111111141'
const COMMISSION_APPROVED = 'dddd2222-2222-4222-8222-222222222242'
const PAYOUT_DRAFT = 'cccc1111-1111-4111-8111-111111111141'
const PAYOUT_PAID = 'cccc2222-2222-4222-8222-222222222242'

function buildSession(businessType: string) {
  return {
    user: {
      id: USER_A,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_A,
      tenantSlug: 'writers-a',
      tenantName: 'Writers A',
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

/** The advisory locks that the backend of the request holds right now. */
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
 * The advisory locks that the backend held right after each statement.
 *
 * The index of a statement and the index of its locks are the same, so the
 * suite can ask what the backend held AT the moment of a statement.
 */
const advisoryLocksByStatement: AdvisoryLock[][] = []

/**
 * The interleave of the cutover and a writer, armed by a test.
 *
 * `armed` is turned off as soon as the interleave runs, so it runs ONCE.
 * `runs` counts the interleave, and `lockHeld` records whether the lock of
 * the cutover was HELD by the backend of the writer at that moment.
 */
interface Interleave {
  armed: boolean
  runs: number
  lockHeld: boolean
}

let interleave: Interleave | null = null

/** The client of the pool of the test: it runs the statements of the request. */
interface TestClient {
  query: (queryOrText: string, values?: unknown[]) => Promise<unknown>
}

/** True when the statement takes the advisory lock of the cutover. */
function isCutoverLockStatement(text: string, values: unknown[]): boolean {
  return (
    text.includes('pg_advisory_xact_lock') &&
    values.some(
      value =>
        typeof value === 'string' && value.startsWith(LEGACY_CUTOVER_LOCK_PREFIX),
    )
  )
}

/**
 * Play the cutover that wins the race, in the transaction of the writer.
 *
 * The suite has no second connection (the PGlite of the repository hands
 * out ONE client at a time), so the physical wait of two backends cannot be
 * reproduced here. The interleave therefore runs right after the statement
 * that takes the lock, ON THE CLIENT OF THE WRITER: the writes of the
 * cutover are part of the transaction of the writer, exactly like the writes
 * of the writer itself, and the writer reads the company after them.
 */
async function playInterleave(client: TestClient): Promise<void> {
  if (!interleave || !interleave.armed) return
  interleave.armed = false
  interleave.runs += 1

  // The lock of the cutover is HELD by the backend of the writer at this
  // moment: a cutover that runs now waits for the writer, and the writer is
  // never separated from the cutover.
  const key = await cutoverLockKey(TENANT_A)
  const held = await readAdvisoryLocks()
  interleave.lockHeld = held.some(
    lock =>
      lock.classid === key.classid &&
      lock.objid === key.objid &&
      lock.granted,
  )

  // The cutover wins the race: the company becomes a salon, exactly as the
  // cutover of the company writes it.
  await client.query('UPDATE activities SET is_default = false WHERE id = $1', [ACT_RETAIL])
  await client.query(
    'UPDATE activities SET business_type = $1, is_default = true WHERE id = $2',
    ['salon', ACT_SALON],
  )
  await client.query('UPDATE tenants SET business_type = $1 WHERE id = $2', ['salon', TENANT_A])
}

/** The key of the advisory lock of the cutover, as the database computes it. */
async function cutoverLockKey(tenantId: string): Promise<{ classid: number; objid: number }> {
  const result = await pglite.query<{ classid: number; objid: number }>(
    'SELECT ((hashtext($1::text)::bigint >> 32) & 4294967295)::oid AS classid,' +
      ' (hashtext($1::text)::bigint & 4294967295)::oid AS objid',
    [LEGACY_CUTOVER_LOCK_PREFIX + tenantId],
  )
  return result.rows[0]
}

/** The index of the statement that takes the advisory lock of the cutover. */
function lockIndex(): number {
  return sqlLog.findIndex(
    entry =>
      entry.text.includes('pg_advisory_xact_lock') &&
      entry.values.some(
        value =>
          typeof value === 'string' && value.startsWith(LEGACY_CUTOVER_LOCK_PREFIX),
      ),
  )
}

/** The index of the statement that writes the given table. */
function writeIndex(table: string): number {
  return sqlLog.findIndex(
    entry =>
      entry.text.toLowerCase().includes(`insert into "${table}"`) ||
      entry.text.toLowerCase().includes(`update "${table}"`),
  )
}

async function readTenant() {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_A))
  )
  return row
}

async function readCommission(id: string) {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.commissions).where(eq(schema.commissions.id, id))
  )
  return row
}

async function readPayout(id: string) {
  const [row] = await withoutTenant((tx) =>
    tx.select().from(schema.commissionPayouts).where(eq(schema.commissionPayouts.id, id))
  )
  return row
}

async function countPayouts(): Promise<number> {
  const rows = await withoutTenant((tx) =>
    tx.select({ id: schema.commissionPayouts.id }).from(schema.commissionPayouts)
  )
  return rows.length
}

/**
 * The cutover of the company to the salon, exactly as the cutover of the
 * company writes it: the default activity becomes the salon activity and the
 * row of the company follows it.
 */
async function cutCompanyToSalon(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.update(schema.activities)
      .set({ isDefault: false })
      .where(eq(schema.activities.id, ACT_RETAIL))
    await tx.update(schema.activities)
      .set({ businessType: 'salon', isDefault: true })
      .where(eq(schema.activities.id, ACT_SALON))
    await tx.update(schema.tenants)
      .set({ businessType: 'salon' })
      .where(eq(schema.tenants.id, TENANT_A))
  })
}

describe('the writers of the legacy engine and the cutover to the salon (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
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
            // The interleave of the cutover and the writer is played right
            // after the statement that takes the lock of the cutover.
            if (isCutoverLockStatement(text, values ?? [])) {
              await playInterleave(client as unknown as TestClient)
            }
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
        name: 'Writers Co',
        slug: 'writers-a',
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
      ])
    })
  })

  afterEach(() => {
    interleave = null
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('refuses the approval of a commission of a company that became a salon, whatever the session says, and writes no row', async () => {
    // The session is STALE: it still carries the business type the company
    // had before the cutover.
    mockAuthWithCompany.mockResolvedValue(buildSession('retail'))

    // The company became a salon: the cutover wrote its row and its activity.
    await cutCompanyToSalon()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_PENDING,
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

    const approved = await updateCommission(
      makeRequest('http://localhost/api/commissions/' + COMMISSION_PENDING, 'PUT', {
        status: 'approved',
      }),
      idParams(COMMISSION_PENDING)
    )

    expect(approved.status).toBe(404)
    expect(await approved.json()).toEqual({ error: 'Not found' })

    // No row was written: the commission is still pending.
    const commission = await readCommission(COMMISSION_PENDING)
    expect(commission?.status).toBe('pending')
    expect(commission?.approvedAt).toBeNull()
  })

  it('refuses the creation of a legacy payout of a company that became a salon, whatever the session says, and writes no row', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('retail'))

    // The company became a salon: the cutover wrote its row and its activity.
    await cutCompanyToSalon()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_APPROVED,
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

    const created = await createCommissionPayout(
      makeRequest('http://localhost/api/commission-payouts', 'POST', {
        userId: USER_A,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
      })
    )

    expect(created.status).toBe(404)
    expect(await created.json()).toEqual({ error: 'Not found' })
    expect(await countPayouts()).toBe(0)

    // The commission is still free: no payout took it.
    const commission = await readCommission(COMMISSION_APPROVED)
    expect(commission?.payoutId).toBeNull()
  })

  it('interleaves the cutover and the writer: the writer holds the lock of the cutover, and refuses the company that the cutover turned into a salon', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissions).values({
        id: COMMISSION_APPROVED,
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

    // The interleave is armed: the suite plays the part of the cutover that
    // wins the race, in the transaction of the writer, right after the
    // statement that takes the lock of the cutover.
    interleave = { armed: true, runs: 0, lockHeld: false }

    try {
      const created = await createCommissionPayout(
        makeRequest('http://localhost/api/commission-payouts', 'POST', {
          userId: USER_A,
          periodStart: '2026-10-01',
          periodEnd: '2026-10-31',
        })
      )

      // The writer refuses: the company is a salon in the database.
      expect(created.status).toBe(404)
      expect(await created.json()).toEqual({ error: 'Not found' })

      // The interleave ran, and the lock of the cutover was held while the
      // writer decided.
      expect(interleave?.runs).toBe(1)
      expect(interleave?.lockHeld).toBe(true)

      // Nothing was written: the refusal rolled the transaction back, so
      // neither the payout nor the switch of the company survived it.
      expect(await countPayouts()).toBe(0)
      const commission = await readCommission(COMMISSION_APPROVED)
      expect(commission?.payoutId).toBeNull()
      expect(commission?.status).toBe('approved')
      expect((await readTenant()).businessType).toBe('retail')
    } finally {
      interleave = null
    }
  })

  it('takes the lock of the cutover before the void of a legacy payout writes it', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_DRAFT,
        tenantId: TENANT_A,
        payoutNo: 'PAY-DRAFT-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'draft',
        origin: 'legacy',
      })
      await tx.insert(schema.commissions).values({
        id: COMMISSION_APPROVED,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
        payoutId: PAYOUT_DRAFT,
      })
    })

    // Only the statements of the request are watched.
    sqlLog.length = 0
    advisoryLocksByStatement.length = 0

    try {
      const cancelled = await updatePayout(
        makeRequest('http://localhost/api/commission-payouts/' + PAYOUT_DRAFT, 'PUT', {
          status: 'cancelled',
        }),
        idParams(PAYOUT_DRAFT)
      )

      expect(cancelled.status).toBe(200)
      expect(((await cancelled.json()) as { status: string }).status).toBe('cancelled')

      // The void of a legacy payout takes the lock of the cutover, and the
      // lock is taken BEFORE the row is written.
      const lock = lockIndex()
      const write = writeIndex('commission_payouts')
      expect(lock).toBeGreaterThanOrEqual(0)
      expect(write).toBeGreaterThanOrEqual(0)
      expect(lock).toBeLessThan(write)

      // And the lock it holds IS the lock of the cutover, the same key: a
      // cutover that runs now waits for the void of the payout.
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

      // The commission is free again: it is an open row of the legacy engine.
      const commission = await readCommission(COMMISSION_APPROVED)
      expect(commission?.payoutId).toBeNull()
      expect(commission?.status).toBe('approved')
    } finally {
      interleave = null
    }
  })

  it('refuses the void of a legacy payout of a company that became a salon and changes nothing', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession('retail'))

    // The company became a salon: the cutover wrote its row and its activity.
    await cutCompanyToSalon()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_DRAFT,
        tenantId: TENANT_A,
        payoutNo: 'PAY-DRAFT-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'draft',
        origin: 'legacy',
      })
      await tx.insert(schema.commissions).values({
        id: COMMISSION_APPROVED,
        tenantId: TENANT_A,
        userId: USER_A,
        itemName: 'Service',
        amount: '100.000',
        rate: '25',
        rateType: 'percentage',
        commissionAmount: '25.000',
        status: 'approved',
        payoutId: PAYOUT_DRAFT,
      })
    })

    const cancelled = await updatePayout(
      makeRequest('http://localhost/api/commission-payouts/' + PAYOUT_DRAFT, 'PUT', {
        status: 'cancelled',
      }),
      idParams(PAYOUT_DRAFT)
    )

    expect(cancelled.status).toBe(404)
    expect(await cancelled.json()).toEqual({ error: 'Not found' })

    // Nothing moved: the payout is still a draft and the commission is
    // still its own.
    expect((await readPayout(PAYOUT_DRAFT))?.status).toBe('draft')
    expect((await readCommission(COMMISSION_APPROVED))?.payoutId).toBe(PAYOUT_DRAFT)
  })

  it('never re-opens a payout that is paid, and answers the conflict with a stable code', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_PAID,
        tenantId: TENANT_A,
        payoutNo: 'PAY-PAID-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'paid',
        origin: 'legacy',
      })
    })

    const approved = await updatePayout(
      makeRequest('http://localhost/api/commission-payouts/' + PAYOUT_PAID, 'PUT', {
        status: 'approved',
      }),
      idParams(PAYOUT_PAID)
    )

    expect(approved.status).toBe(409)
    const body = (await approved.json()) as { code: string; error: string }
    expect(body.code).toBe(PAYOUT_STATUS_CHANGED)
    expect(body.error.length).toBeGreaterThan(0)

    // The payout is still paid: a paid payout is never re-opened.
    expect((await readPayout(PAYOUT_PAID))?.status).toBe('paid')
  })

  it('writes a payout only when the row is in the state the write expects', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_DRAFT,
        tenantId: TENANT_A,
        payoutNo: 'PAY-DRAFT-1',
        userId: USER_A,
        totalAmount: '25.000',
        commissionsCount: 1,
        status: 'draft',
        origin: 'legacy',
      })
    })

    const approved = await updatePayout(
      makeRequest('http://localhost/api/commission-payouts/' + PAYOUT_DRAFT, 'PUT', {
        status: 'approved',
      }),
      idParams(PAYOUT_DRAFT)
    )

    expect(approved.status).toBe(200)

    // The write of the approval carries the state the row must be in: the
    // approval of a payout is a COMPARE AND SET, so a payout that changed in
    // the meantime is never written.
    const update = sqlLog.find(
      entry =>
        entry.text.toLowerCase().includes('update "commission_payouts"') &&
        entry.values.includes('approved'),
    )
    expect(update).toBeDefined()
    expect(update?.values).toContain('draft')
  })
})
