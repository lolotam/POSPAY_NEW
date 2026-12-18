/** @jest-environment node */

/**
 * Station 3.4 (ordinary terminal attempts): the crash window of a verified
 * approval.
 *
 * The sale of an attempt the manager verified is created AFTER the transaction
 * of the attempt is committed, so a crash between the two leaves an approved
 * attempt whose sale does not exist yet, or a committed sale whose answer was
 * lost. Whatever happens in that window, the end state is one sale:
 *
 * - a crash before the sale is written: the same decision creates the sale;
 * - a crash before the sale is written: the cashier may also finish the
 *   attempt from the POS path, with the key of the attempt;
 * - two retries of the same decision at once: one sale;
 * - the sale is committed and its answer is lost: no second sale.
 *
 * PGlite is one embedded session, so the pool of this suite hands out ONE
 * client at a time (the pattern of the other concurrency suites): the requests
 * of a Promise.all run one transaction after another instead of interleaving
 * two transactions on one connection. The suite proves the idempotency of the
 * key of the attempt and the settling of the attempt; it cannot reproduce a
 * physical lock wait of two backends.
 */

import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import { errorContractHeaders } from '@/lib/errors/contract'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
let f: Awaited<ReturnType<typeof seedSplitFixture>>
let poolLocked = false
const poolWaiters: Array<() => void> = []

/** How the sale route fails: a crash before the write, or a lost answer. */
const mockSale = { crash: 0, loseAnswer: 0 }

function acquirePoolSlot(): Promise<void> {
  if (!poolLocked) {
    poolLocked = true
    return Promise.resolve()
  }
  return new Promise(resolve => { poolWaiters.push(resolve) })
}

function releasePoolSlot() {
  const next = poolWaiters.shift()
  if (next) next()
  else poolLocked = false
}

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const base = pgliteAsPool(pg)
    return {
      connect: async () => {
        await acquirePoolSlot()
        const client = await base.connect()
        let released = false
        return {
          query: (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
            client.query(q, v),
          release: () => {
            client.release()
            if (!released) {
              released = true
              releasePoolSlot()
            }
          },
        }
      },
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) => {
        await acquirePoolSlot()
        try {
          return await (await base.connect()).query(q, v)
        } finally {
          releasePoolSlot()
        }
      },
    }
  }
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})

jest.mock('@/lib/auth', () => {
  const loadResolvers = () =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    get resolveUserId() { return loadResolvers().resolveUserId },
    get resolveUserIdRequired() { return loadResolvers().resolveUserIdRequired },
  }
})

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

// The sale route of the attempt: the crash of the window is injected here, the
// real route does everything else.
jest.mock('@/app/api/sales/route', () => {
  const actual = jest.requireActual<typeof import('@/app/api/sales/route')>('@/app/api/sales/route')
  return {
    ...actual,
    POST: async (...args: Parameters<typeof actual.POST>) => {
      if (mockSale.crash > 0) {
        mockSale.crash -= 1
        throw new Error('crash before the sale was written')
      }
      const response = await actual.POST(...args)
      if (mockSale.loseAnswer > 0) {
        mockSale.loseAnswer -= 1
        throw new Error('the answer of the committed sale was lost')
      }
      return response
    },
  }
})

import { POST } from '@/app/api/pos/payment-attempts/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'

const endpoint = 'http://localhost/api/pos/payment-attempts'
const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const command = (body: object) => POST(new NextRequest(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))
const rows = async (sql: string, args: unknown[] = []) =>
  (await pg.query<Record<string, unknown>>(sql, args)).rows
const saleIds = async () =>
  (await rows('select id from sales where tenant_id=$1 and is_return=false', [f.a.tenantId]))
    .map(row => row.id as string)
const close = (shiftId: string) => closeShift(new NextRequest('http://localhost/api/pos-opening-entries/x/close', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }] }),
}), { params: Promise.resolve({ id: shiftId }) })

const oldRole = process.env.DATABASE_APP_ROLE
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedSplitFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 240_000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  mockSale.crash = 0
  mockSale.loseAnswer = 0
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', isOwner: true, businessType: 'retail' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  await rows(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,10) on conflict do nothing`,
  [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId])
})

function scenario() {
  const attemptKey = crypto.randomUUID()
  const shift = f.openings[0]
  const reference = crypto.randomUUID()
  const protection = { action: 'protect_payment', operation: 'pos_sale', attemptKey,
    posOpeningEntryId: shift.id, currency: 'KWD', total: '1.250',
    payments: [{ method: 'card', amount: '1.250', ...identity }] }
  const evidence = { action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: 1,
    ...identity, legIndex: 0, currency: 'KWD', actualAmount: '1.250', reference, outcome: 'approved',
    capturedAt: '2026-12-18T12:00:00+03:00' }
  const checkout = {
    attemptKey, posOpeningEntryId: shift.id, warehouseId: f.a1.warehouseId,
    subtotal: '1.250', total: '1.250', amountPaid: '1.250', paymentMethod: 'card',
    cartItems: [{ itemId: f.a1.line.itemId, name: f.a1.line.itemName, quantity: 1, unitPrice: '1.250', total: '1.250' }],
  }
  const decision = {
    action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: 2,
    decisionId: crypto.randomUUID(), decision: 'verified_approved',
    evidenceReference: 'Terminal report', reason: 'Checked the terminal',
    terminalResults: [{ ...identity, legIndex: 0, method: 'card', amount: '1.250', currency: 'KWD',
      reference, result: 'approved' }],
  }
  const state = async () =>
    (await rows('select state,sale_id from pos_payment_attempts where attempt_key=$1', [attemptKey]))[0]
  const posPath = () => createSale(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': attemptKey },
    body: JSON.stringify(checkout),
  }))

  return { attemptKey, shift, reference, protection, evidence, checkout, decision, state, posPath }
}

/** Protects the attempt with the snapshot and records the approved evidence. */
async function protectAndApprove(s: ReturnType<typeof scenario>) {
  expect((await command({ ...s.protection, sale: s.checkout })).status).toBe(200)
  expect((await command(s.evidence)).status).toBe(200)
}

it('creates the sale when the same decision is sent again after a crash', async () => {
  const s = scenario()
  const before = new Set(await saleIds())
  await protectAndApprove(s)

  mockSale.crash = 1
  const crashed = await command(s.decision)
  expect({ status: crashed.status, body: await crashed.json() }).toMatchObject({
    status: 502, body: { code: 'POS_ATTEMPT_SALE_PENDING' },
  })
  // The attempt is committed as approved and no sale exists yet.
  expect(await s.state()).toEqual({ state: 'approved', sale_id: null })
  expect((await saleIds()).filter(id => !before.has(id))).toEqual([])

  const retried = await command(s.decision)
  expect({ status: retried.status, body: await retried.json() })
    .toMatchObject({ status: 200, body: { state: 'settled' } })
  const created = (await saleIds()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(await s.state()).toEqual({ state: 'settled', sale_id: created[0] })

  const closed = await close(s.shift.id)
  expect(((await closed.json()).paymentAttempts ?? []).map((row: { attemptKey: string }) => row.attemptKey))
    .not.toContain(s.attemptKey)
})

it('finishes the attempt from the POS path after the crash', async () => {
  const s = scenario()
  const before = new Set(await saleIds())
  await protectAndApprove(s)

  mockSale.crash = 1
  expect((await command(s.decision)).status).toBe(502)
  expect(await s.state()).toEqual({ state: 'approved', sale_id: null })

  // The cashier finishes the checkout he started: the key of the attempt is the
  // Idempotency-Key of the sale.
  const response = await s.posPath()
  expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 200 })
  const created = (await saleIds()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(await s.state()).toEqual({ state: 'settled', sale_id: created[0] })

  const closed = await close(s.shift.id)
  expect(((await closed.json()).paymentAttempts ?? []).map((row: { attemptKey: string }) => row.attemptKey))
    .not.toContain(s.attemptKey)
})

it('creates one sale when the same decision is retried twice at once', async () => {
  const s = scenario()
  const before = new Set(await saleIds())
  await protectAndApprove(s)

  mockSale.crash = 1
  expect((await command(s.decision)).status).toBe(502)

  const responses = await Promise.all([command(s.decision), command(s.decision)])
  const created = (await saleIds()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(await s.state()).toEqual({ state: 'settled', sale_id: created[0] })
  // Whatever the two answers were, the attempt they answer is the settled one.
  for (const response of responses) {
    if (response.status === 200) expect(await response.json()).toMatchObject({ state: 'settled' })
    else expect(response.status).toBe(502)
  }

  const closed = await close(s.shift.id)
  expect(((await closed.json()).paymentAttempts ?? []).map((row: { attemptKey: string }) => row.attemptKey))
    .not.toContain(s.attemptKey)
})

it('creates no second sale when the answer of the committed sale was lost', async () => {
  const s = scenario()
  const before = new Set(await saleIds())
  await protectAndApprove(s)

  mockSale.loseAnswer = 1
  const lost = await command(s.decision)
  // The sale was committed and the attempt is settled: the lost answer is read
  // again from the attempt instead of being reported as a pending sale.
  expect({ status: lost.status, body: await lost.json() })
    .toMatchObject({ status: 200, body: { state: 'settled' } })
  const created = (await saleIds()).filter(id => !before.has(id))
  expect(created).toHaveLength(1)
  expect(await s.state()).toEqual({ state: 'settled', sale_id: created[0] })

  const retried = await command(s.decision)
  expect({ status: retried.status, body: await retried.json() })
    .toMatchObject({ status: 200, body: { state: 'settled' } })
  expect((await saleIds()).filter(id => !before.has(id))).toHaveLength(1)
})
