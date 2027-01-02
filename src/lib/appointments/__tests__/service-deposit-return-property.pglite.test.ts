/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Station 4.11 (Carbon round 4, property test): the money of the return of a
 * deposit is a PROPERTY, not a handful of examples.
 *
 * The property holds for EVERY way the money can be split:
 *   - the money the returns take back never exceeds what the deposit applied,
 *   - a return never claims more than what it returned,
 *   - the last return of the sale takes the EXACT money that is left, so the
 *     deposit never keeps a fil of money that the sale does not hold any more,
 *   - the ledger of every receipt balances, and the balance of the Customer
 *     Advances account is the liability of the deposit,
 *   - no store credit is issued on the way: the money of the customer waits in
 *     the deposit and the staff decides how it is paid out.
 *
 * Station 4.11 (Carbon round 5): the generator covers the four ways the money
 * of a deposit meets the money of a sale:
 *   - the part of the sale the customer does not pay at the till goes on the
 *     ACCOUNT of the customer (the returns take the receivable down),
 *   - the deposit holds MORE than the bill of the sale: the excess leaves the
 *     salon and the receipts the bill did not touch pay for it,
 *   - an open request of the staff CLAIMS a part of the deposit while the
 *     sale and the returns happen: the money it claims is not spendable, and
 *     it is paid out at the end of the case,
 *   - the lines of the sale do NOT cost the same, so the share of a return is
 *     a real division and never a number that divides itself.
 *
 * The test runs in TWO layers over the SAME random cases:
 *
 *   1. the PURE layer (520 cases): the helpers of the production code
 *      (depositReturnShareMinor, depositAppliedOnSale,
 *      allocateDepositReturnShare, depositLiability) over a model of the
 *      receipts and the returns. It is fast and it covers every corner of the
 *      rounding.
 *   2. the REAL layer (44 cases): the same cases through the real code of the
 *      application: the deposit is collected through the real posting path,
 *      the sale is funded by the deposit through the real checkout
 *      (prepareDepositCheckout / finishDepositCheckout) and the returns go
 *      through the real route POST /api/sales (the route reads the returns
 *      that were already posted, computes the share, posts the voucher of the
 *      return and gives the money back to the deposit).
 *
 * Every case carries the seed it was built from: a failure names the seed and
 * the case, and the same seed always builds the same case.
 */

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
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
  // The route hides the cause of a refused write behind a short answer: the
  // logger is the only place the cause is written, so the test reads it there.
  logError: jest.fn((...args: unknown[]) => {
    const texts = args.map(arg => {
      if (arg instanceof Error) return arg.message + ' | ' + String((arg as { cause?: unknown }).cause)
      if (arg && typeof arg === 'object') {
        const value = arg as { message?: unknown; constraint?: unknown; code?: unknown; cause?: unknown }
        return [value.message, value.constraint ? 'constraint=' + value.constraint : '',
          value.code ? 'code=' + value.code : '', value.cause ? 'cause=' + String(value.cause) : '']
          .filter(Boolean).join(' ')
      }
      return String(arg)
    })
    console.error('[property-test] the route refused the write:', texts.join(' | '))
  }),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { depositAppliedOnSale } from '@/lib/appointments/deposits/return'
import {
  allocateDepositSources, depositLeftovers, depositLiability, type DepositFact,
} from '@/lib/appointments/deposits/liability'
import { allocateDepositReturnShare, depositReturnShareMinor } from '@/lib/appointments/deposits/return-share'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { fromMinor, toMinor } from '@/lib/money/money'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const CURRENCY = 'KWD'
/** One dinar is a thousand fils: the money of the tests is whole tenths. */
const STEP = BigInt(100)


/** The number of cases of the pure layer. */
const PURE_CASES = 520
/** The number of cases of the real layer. */
const REAL_CASES = Number(process.env.PROPERTY_REAL_CASES ?? 44)

// ---------------------------------------------------------------------------
// the random source: mulberry32, seeded, without a new dependency
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rng = {
  next: () => number
  /** A whole number between min and max, both included. */
  int: (min: number, max: number) => number
}

function makeRng(seed: number): Rng {
  const next = mulberry32(seed)
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
  }
}

// ---------------------------------------------------------------------------
// the cases
// ---------------------------------------------------------------------------

/** One receipt of the deposit: the money that came in, and whether it was booked. */
type Receipt = { amount: bigint; posted: boolean }

/** One random case of the return of a deposit. */
type ReturnCase = {
  /** The seed the case was built from. */
  seed: number
  /** The number of the case. */
  index: number
  /** The lines of the sale: one to eight. */
  lines: number
  /** The price of every line of the sale, at the minor unit. The prices are NOT the same. */
  linePrices: bigint[]
  /** The total of the sale, at the minor unit. */
  saleTotal: bigint
  /** The money the deposit holds, at the minor unit: the receipts. */
  depositTotal: bigint
  /** The money an open request of the staff has claimed, at the minor unit. */
  reserved: bigint
  /** The money of the deposit that the sale took, at the minor unit. */
  applied: bigint
  /** The money that is left of the deposit after the bill of the sale. */
  excess: bigint
  /** The receipts of the deposit. */
  receipts: Receipt[]
  /** The partial returns, in order, at the minor unit. The last one is the rest of the sale. */
  returns: bigint[]
  /** The quantity of the FIRST line every return takes, in thousandths. */
  quantities: number[]
  /** The part of the sale the customer does not pay at the till: it goes on the account of the customer. */
  onAccount: boolean
  /**
   * The number of returns that are posted before the open request of the staff
   * is paid out. null when the case carries no open request.
   */
  adjustmentAfter: number | null
}

/**
 * Builds a case: the total of the sale, the money the deposit funded (0% to
 * 100% of it), the receipts of the deposit (one to three, some booked and some
 * not) and the partial returns (one to five, the last one takes the rest of
 * the sale).
 *
 * The money of the case is always a whole tenth of a dinar, so the rounding
 * of the share never hides a fil of the deposit.
 */
function buildCase(seed: number, index: number): ReturnCase {
  const rng = makeRng(seed)
  const lines = rng.int(1, 8)
  // The price of every line: the lines do NOT cost the same, and no two of
  // them cost the same, so the share of a return is a real division and
  // never a number that divides itself.
  const pool: bigint[] = []
  for (let price = 2; price <= 30; price += 1) pool.push(BigInt(price) * STEP)
  const linePrices: bigint[] = []
  while (linePrices.length < lines) {
    const candidate = pool[rng.int(0, pool.length - 1)]
    if (!linePrices.includes(candidate)) linePrices.push(candidate)
  }
  const saleTotal = linePrices.reduce((total, price) => total + price, BigInt(0))
  // The part of the sale the customer does not pay at the till goes on the
  // account of the customer: the returns of such a sale take the receivable
  // down, and the money of the deposit is never paid out of the drawer.
  const onAccount = rng.next() < 0.5
  // The deposit holds more than the bill of the sale: the excess leaves the
  // salon, and the receipts that fund it are the receipts the bill did not
  // touch.
  const wantsExcess = rng.next() < 0.4
  // An open request of the staff claims a part of the deposit: the money it
  // claims is not spendable, and it is paid out after the sale and the
  // returns.
  const wantsAdjustment = rng.next() < 0.4
  const depositTotal = wantsExcess
    ? BigInt(rng.int(1, 80)) * STEP
    : BigInt(rng.int(0, Number(saleTotal / STEP))) * STEP
  const reserved = wantsAdjustment && depositTotal > STEP
    ? BigInt(rng.int(1, Math.max(1, Number(depositTotal / STEP)))) * STEP
    : BigInt(0)
  const free = depositTotal - reserved
  const applied = free < saleTotal ? free : saleTotal
  const excess = free - applied
  // The receipts of the deposit: the money is split over one to three of them,
  // and some of them were booked and some never were.
  const receipts: Receipt[] = []
  const receiptCount = depositTotal >= STEP * BigInt(3) ? rng.int(1, 3) : depositTotal >= STEP ? rng.int(1, 2) : 1
  let left = depositTotal
  for (let index = 0; index < receiptCount; index += 1) {
    const parts = receiptCount - index
    const steps = parts === 1 ? Number(left / STEP) : rng.int(1, Math.max(1, Number(left / STEP) - (parts - 1)))
    const amount = BigInt(steps) * STEP
    receipts.push({ amount, posted: rng.next() < 0.6 })
    left -= amount
  }
  // The returns: the first ones take a part of the first line of the sale, the
  // last one takes everything that is left of the sale. There are always AT
  // LEAST TWO of them: the second return reads what the first one left, and
  // the money of the deposit must never be counted twice.
  const returnCount = rng.int(2, 5)
  const quantities: number[] = []
  const returns: bigint[] = []
  let taken = 0
  for (let index = 0; index < returnCount - 1; index += 1) {
    // The last return always takes something: the partial returns never take
    // the whole of the first line.
    const room = 900 - taken
    if (room < 100) break
    const mills = rng.int(1, Math.floor(room / 100)) * 100
    quantities.push(mills)
    taken += mills
    // The money of a part of the first line: the line does not cost one dinar,
    // and the part of it that comes back is worth its own price.
    returns.push(linePrices[0] * BigInt(mills) / BigInt(1000))
  }
  // The last return takes the rest of the sale: what is left of the first line
  // and the whole of the other lines.
  quantities.push(1000 - taken)
  returns.push(saleTotal - returns.reduce((total, amount) => total + amount, BigInt(0)))
  // The open request of the staff is paid out while the returns happen: after
  // 0 to returns.length - 1 of them, so the returns that follow read a deposit
  // that was already paid back; sometimes it is paid out after all of them.
  const adjustmentAfter = reserved > BigInt(0)
    ? (rng.next() < 0.2 ? returns.length : rng.int(0, returns.length - 1))
    : null
  return { seed, index, lines, linePrices, saleTotal, depositTotal, reserved, applied, excess,
    receipts, returns, quantities, onAccount, adjustmentAfter }
}

/** The features a set of cases covers, printed with the seed so a failure is reproducible. */
function caseFeatures(cases: ReturnCase[]) {
  return {
    cases: cases.length,
    onAccount: cases.filter(c => c.onAccount).length,
    excess: cases.filter(c => c.excess > BigInt(0)).length,
    adjustment: cases.filter(c => c.reserved > BigInt(0)).length,
    interleavedAdjustment: cases.filter(c => c.adjustmentAfter !== null && c.adjustmentAfter < c.returns.length).length,
    nonUniformLines: cases.filter(c => c.lines >= 2 && new Set(c.linePrices).size === c.lines).length,
    mixedReceipts: cases.filter(c => {
      const posted = c.receipts.filter(receipt => receipt.posted).length
      return posted > 0 && posted < c.receipts.length
    }).length,
  }
}

/** The failure of a case: it names the seed and the case, so it can be rebuilt. */
function caseFailure(c: ReturnCase, message: string, actual: unknown, expected: unknown): Error {
  return new Error(`[seed=${c.seed} case=${c.index}] ${message}: expected ${String(expected)}, got ${String(actual)}`)
}

function check(c: ReturnCase, message: string, actual: unknown, expected: unknown) {
  if (actual !== expected) throw caseFailure(c, message, actual, expected)
}

function checkTrue(c: ReturnCase, message: string, condition: boolean, detail: string) {
  if (!condition) throw caseFailure(c, message, detail, 'true')
}

/** The message of a failure, with the refusal of the database under it. */
function describeError(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  let guard = 0
  while (current && guard < 6) {
    guard += 1
    const value = current as { message?: unknown; constraint?: unknown; code?: unknown; cause?: unknown }
    if (typeof value.message === 'string') parts.push(value.message)
    if (typeof value.constraint === 'string') parts.push(`constraint=${value.constraint}`)
    if (typeof value.code === 'string') parts.push(`code=${value.code}`)
    current = value.cause
  }
  return parts.join(' | ')
}

// ---------------------------------------------------------------------------
// layer 1: the pure helpers of the production code
// ---------------------------------------------------------------------------

function fact(fields: Partial<DepositFact> & { id: string; kind: string; amount: string; sequence: number }): DepositFact {
  return { currency: CURRENCY, postingState: 'disabled', ...fields } as unknown as DepositFact
}

/**
 * Runs one case over the pure helpers of the production code and holds the
 * property after EVERY step.
 */
function runPureCase(c: ReturnCase) {
  const saleId = `sale-${c.index}`
  const facts: DepositFact[] = []
  let sequence = 0
  const appliedByReceipt = new Map<string, bigint>()
  const givenBack = new Map<string, bigint>()
  let taken = BigInt(0)
  let returnsDone = 0
  let adjustmentOpen = false

  /**
   * Holds every invariant of the money of the deposit after one step:
   *   - the ledger of every receipt balances and never gives more than it took,
   *   - the money that is left is the money the salon owes, and the open
   *     requests (the staff request and the requests of the returns) claim the
   *     money that is owed and never more,
   *   - the returns never take more than what the deposit applied, and the
   *     last return of the sale takes the exact money that is left,
   *   - no store credit is ever issued on the way.
   */
  const checkStep = (stage: string) => {
    const reservedOpen = (adjustmentOpen ? c.reserved : BigInt(0)) + taken
    const liability = depositLiability(facts, CURRENCY, reservedOpen)
    checkTrue(c, `${stage}: the money that is left is never negative`,
      liability.remaining >= BigInt(0), `remaining=${liability.remaining}`)
    check(c, `${stage}: the free money is the remaining money less the open claims`,
      liability.free, liability.remaining - reservedOpen)
    checkTrue(c, `${stage}: the open claims never exceed the remaining money`,
      reservedOpen <= liability.remaining, `reserved=${reservedOpen} remaining=${liability.remaining}`)
    let freeTotal = BigInt(0)
    let reservedTotal = BigInt(0)
    liability.sources.forEach(source => {
      checkTrue(c, `${stage}: no receipt of the deposit gives more than it took`,
        source.used >= BigInt(0) && source.free >= BigInt(0) && source.reserved >= BigInt(0)
        && source.spendable >= BigInt(0),
        `used=${source.used} free=${source.free} reserved=${source.reserved}`)
      check(c, `${stage}: the free part of a receipt is what it took less what it gave back`,
        source.free + source.used, source.collected)
      checkTrue(c, `${stage}: a receipt reserves at most what it still has free`,
        source.reserved <= source.free, `reserved=${source.reserved} free=${source.free}`)
      freeTotal += source.free
      reservedTotal += source.reserved
    })
    check(c, `${stage}: the money that is left is the money the salon owes`,
      freeTotal, liability.remaining)
    check(c, `${stage}: the claims of the open requests are the money they claim`,
      reservedTotal, reservedOpen)
    check(c, `${stage}: the return of a deposit never issues a store credit`,
      facts.filter(event => event.kind === 'credit').length, 0)

    const applied = depositAppliedOnSale(facts, saleId, CURRENCY)
    checkTrue(c, `${stage}: the money applied on the sale is never negative`,
      applied.netApplied >= BigInt(0), `net=${applied.netApplied}`)
    checkTrue(c, `${stage}: the money applied on the sale never exceeds what the sale took`,
      applied.netApplied <= applied.grossApplied, `net=${applied.netApplied} gross=${applied.grossApplied}`)
    checkTrue(c, `${stage}: the sale never takes more than the deposit applied`,
      applied.grossApplied <= c.applied, `gross=${applied.grossApplied} applied=${c.applied}`)
    let appliedTotal = BigInt(0)
    appliedByReceipt.forEach(amount => { appliedTotal += amount })
    check(c, `${stage}: the money taken from the receipts is the money applied on the sale`,
      appliedTotal, applied.grossApplied)
    givenBack.forEach((amount, receiptId) => {
      checkTrue(c, `${stage}: a receipt never gives back more than it took`,
        amount <= (appliedByReceipt.get(receiptId) ?? BigInt(0)),
        `receipt=${receiptId} given=${amount} applied=${appliedByReceipt.get(receiptId) ?? BigInt(0)}`)
    })
    const unapplied = facts.filter(event => event.kind === 'unapply')
      .reduce((total, event) => total + toMinor(event.amount, CURRENCY), BigInt(0))
    check(c, `${stage}: the returns give back exactly what they took from the sale`,
      unapplied, taken)
    checkTrue(c, `${stage}: the returns never take more than the deposit applied`,
      taken <= c.applied, `taken=${taken} applied=${c.applied}`)
    if (returnsDone === c.returns.length) {
      // The last return of the sale takes the EXACT money that was left of the
      // deposit: the rounding of the shares never leaves a fil behind.
      check(c, `${stage}: the last return leaves nothing applied on the sale`, applied.netApplied, BigInt(0))
      check(c, `${stage}: the returns take exactly what the deposit applied`, taken, c.applied)
    }
  }

  // The receipts of the deposit.
  c.receipts.forEach((receipt, index) => {
    facts.push(fact({
      id: `receipt-${index}`, kind: 'collect', amount: fromMinor(receipt.amount, CURRENCY),
      sequence: ++sequence, postingState: receipt.posted ? 'posted' : 'disabled',
      advanceAccountId: receipt.posted ? 'advance' : null,
    }))
    checkStep(`after the receipt ${index}`)
  })
  // The request of the staff is opened once the receipts are in: the money it
  // claims is not spendable.
  adjustmentOpen = c.reserved > BigInt(0)
  checkStep('after the receipts')

  // The money the sale took from the receipts, in the order the receipts were
  // written (the way the checkout takes it): the money that an open request
  // of the staff has claimed is not spendable.
  const beforeSale = depositLiability(facts, CURRENCY, c.reserved)
  const applyParts = allocateDepositSources(beforeSale.sources, c.applied)
  check(c, 'the applied money is spread over the receipts without a loss',
    applyParts.reduce((total, part) => total + part.amount, BigInt(0)), c.applied)
  for (const part of applyParts) {
    const receiptId = part.event.id
    appliedByReceipt.set(receiptId, (appliedByReceipt.get(receiptId) ?? BigInt(0)) + part.amount)
    facts.push(fact({
      id: `apply-${receiptId}`, kind: 'apply', amount: fromMinor(part.amount, CURRENCY), sequence: ++sequence,
      saleId, sourceEventId: receiptId, postingState: 'not_applicable',
    }))
    checkStep(`after the application on the receipt ${receiptId}`)
  }

  // The excess of the deposit leaves the salon at the sale: the receipts that
  // the bill did not touch pay for it, one refund event per receipt.
  const excessParts = depositLeftovers(beforeSale.sources, c.applied)
  check(c, 'the excess of the deposit is spread over the receipts without a loss',
    excessParts.reduce((total, part) => total + part.amount, BigInt(0)), c.excess)
  excessParts.forEach((part, index) => {
    facts.push(fact({
      id: `excess-${index}`, kind: 'refund', amount: fromMinor(part.amount, CURRENCY), sequence: ++sequence,
      sourceEventId: part.source.event.id, postingState: 'disabled',
    }))
    checkStep(`after the excess refund ${index}`)
  })

  /**
   * The open request of the staff is paid out: every other open request (the
   * requests of the returns that were already posted) keeps its claim, and the
   * payout is spread over the receipts that can pay it, one refund event per
   * receipt.
   */
  const payAdjustment = (stage: string) => {
    const others = depositLiability(facts, CURRENCY, taken)
    const parts = allocateDepositSources(others.sources, c.reserved)
    check(c, `${stage}: the payout of the open request is spread over the receipts without a loss`,
      parts.reduce((total, part) => total + part.amount, BigInt(0)), c.reserved)
    adjustmentOpen = false
    parts.forEach((part, index) => {
      facts.push(fact({
        id: `adjustment-refund-${index}`, kind: 'refund', amount: fromMinor(part.amount, CURRENCY),
        sequence: ++sequence, sourceEventId: part.event.id, postingState: 'disabled',
      }))
      checkStep(`${stage} after the payout part ${index}`)
    })
  }

  if (c.adjustmentAfter === 0) payAdjustment('after the sale')

  let priorReturnedTotal = BigInt(0)
  c.returns.forEach((returnTotal, index) => {
    const last = index === c.returns.length - 1
    const { applications, netApplied, grossApplied } = depositAppliedOnSale(facts, saleId, CURRENCY)
    const share = depositReturnShareMinor({
      returnTotal,
      saleTotal: c.saleTotal,
      grossApplied,
      netApplied,
      priorUnapplied: grossApplied - netApplied,
      priorReturnedTotal,
      allOriginalLinesReturned: last,
    })
    // A return never claims more than what it returned, and never less than
    // nothing.
    checkTrue(c, 'the share of a return is never negative', share >= BigInt(0), String(share))
    checkTrue(c, 'the share of a return never exceeds the return itself',
      share <= returnTotal, `share=${share} return=${returnTotal}`)

    // The money comes back to the receipts that funded the sale, in the order
    // the sale took it from them.
    const parts = allocateDepositReturnShare(share, applications)
    check(c, 'the share is spread over the applications without a loss',
      parts.reduce((total, part) => total + part.amount, BigInt(0)), share)
    for (const part of parts) {
      const application = applications.find(item => item.id === part.id)!
      const receiptId = facts.find(event => event.id === application.id)?.sourceEventId ?? ''
      givenBack.set(receiptId, (givenBack.get(receiptId) ?? BigInt(0)) + part.amount)
      taken += part.amount
      facts.push(fact({
        id: `unapply-${index}-${part.id}`, kind: 'unapply', amount: fromMinor(part.amount, CURRENCY),
        sequence: ++sequence, sourceEventId: part.id, postingState: 'not_applicable',
      }))
      checkStep(`after the return ${index} part ${part.id}`)
    }
    returnsDone += 1
    priorReturnedTotal += returnTotal
    checkStep(`after the return ${index}`)
    if (c.adjustmentAfter === returnsDone) payAdjustment(`after the return ${index}`)
  })
}

// ---------------------------------------------------------------------------
// the harness of the real layer
// ---------------------------------------------------------------------------

/**
 * A request of the sale route. The sale of an appointment carries an
 * idempotency key: the route refuses a sale that funds a deposit without one
 * (the money of the customer must never be written twice).
 */
function saleRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body),
  })
}

/**
 * A request of the routes of the deposit: the money of the customer is paid
 * out with a key of its own, so the money is never paid out twice.
 */
function depositRequest(body: unknown, key = randomUUID()) {
  return new NextRequest('http://localhost/api/service-appointments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  pglite = await createMigratedPglite()
  testPool = {
    ...pgliteAsPool(pglite),
    async query(queryOrText, values) {
      const client = await pgliteAsPool(pglite).connect()
      try {
        return await client.query(queryOrText as never, values as never)
      } finally {
        client.release()
      }
    },
  }
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
}, 240000)

afterAll(async () => {
  await pglite?.close()
})

/** A query of the test database: the rows it answers are read by name. */
function query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
  return pglite.query(text, values as never[]) as unknown as Promise<{ rows: Record<string, unknown>[] }>
}

// ---------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------

it('holds the property of the return of a deposit over 520 random cases (pure)', () => {
  const failures: string[] = []
  console.log('[property-test] the pure layer: ' + PURE_CASES + ' cases, the seed of the case index is'
    + ' 1000 + index * 7919, from 1000 to ' + (1000 + (PURE_CASES - 1) * 7919))
  const cases: ReturnCase[] = []
  for (let index = 0; index < PURE_CASES; index += 1) {
    const seed = 1000 + index * 7919
    const c = buildCase(seed, index)
    cases.push(c)
    try {
      runPureCase(c)
    } catch (error) {
      failures.push((error as Error).message)
    }
  }
  console.log('[property-test] the pure layer features: ' + JSON.stringify(caseFeatures(cases)))
  expect(failures).toEqual([])
}, 300000)

it('holds the property of the return of a deposit over 44 random cases (the real route)', async () => {
  const failures: string[] = []
  console.log('[property-test] the real layer: ' + REAL_CASES + ' cases, the seed of the case index is'
    + ' 500000 + index * 104729, from 500000 to ' + (500000 + (REAL_CASES - 1) * 104729))
  const cases: ReturnCase[] = []
  for (let index = 0; index < REAL_CASES; index += 1) {
    const seed = 500000 + index * 104729
    const c = buildCase(seed, index)
    cases.push(c)
    try {
      await runRealCase(c)
    } catch (error) {
      failures.push(`[seed=${c.seed} case=${c.index}] ${describeError(error)}`)
    }
  }
  console.log('[property-test] the real layer features: ' + JSON.stringify(caseFeatures(cases)))
  expect(failures).toEqual([])
}, 1800000)

/**
 * One case through the real code of the application.
 *
 * The deposit is collected through the real posting path, the sale is funded
 * by the deposit through the real checkout and the returns go through the real
 * route POST /api/sales.
 */
async function runRealCase(c: ReturnCase) {
  const company = await seedDepositCompany(query as never, { country: 'KW', currency: CURRENCY, autoPost: true })
  // The accounts the route needs to book its sales.
  const income = randomUUID()
  const receivable = randomUUID()
  await query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Sales','income','income_account',$4),($3,$2,'1100','Receivable','asset','receivable',$4)`,
  [income, company.tenantId, receivable, CURRENCY])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3
    WHERE tenant_id=$1`, [company.tenantId, income, receivable])
  // The price of the line of the sale: one dinar.
  await query('UPDATE items SET selling_price=\'1.000\' WHERE id=$1', [company.item])
  // The company posts its salon invoices: the activation record of its pool
  // calendar is what the route asks for.
  await query(`INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
    VALUES ($1, 1, now(), 'salon-4-5/1', 'UTC')`, [company.tenantId])
  // The staff member of the sale earns nothing on this service: the override
  // is what lets the company post a salon invoice with an assigned line.
  await query(`INSERT INTO commission_service_overrides (id,tenant_id,user_id,service_id,rule_kind,effective_from,created_by)
    VALUES ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$5)`,
  [randomUUID(), company.tenantId, company.staff, company.item, company.actor])
  // The fiscal year the vouchers of the year are written in.
  const postingYear = String(new Date().getUTCFullYear())
  const fiscalYear = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,$3,$4::date,$5::date,false)`,
  [fiscalYear, company.tenantId, postingYear, `${postingYear}-01-01`, `${postingYear}-12-31`])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1',
    [company.tenantId, fiscalYear])
  // The shift of the cashier: the cash of the drawer belongs to it.
  await seedBookingShift(query as never, company, { staffUserId: company.actor, day: '2099-06-01' })
  // The appointment of the deposit, with one line for every line of the sale.
  const appointmentId = await reserveFixture(query as never, company, { day: '2099-05-01' })
  for (let index = 0; index < c.lines; index += 1) {
    await query(`INSERT INTO service_appointment_lines
      (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
      VALUES ($1,$2,$3,$4,'Fixture service',30,10)`,
    [company.tenantId, appointmentId, company.item, index + 1])
  }
  await query(`INSERT INTO service_appointment_events
    (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
    SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
    FROM service_appointments WHERE tenant_id = $1 AND id = $2`, [company.tenantId, appointmentId])
  await query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [appointmentId])

  const session = { user: { id: company.actor, tenantId: company.tenantId } }
  mockAuthWithCompany.mockResolvedValue({
    user: { id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'manager' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  mockResolveUserIdRequired.mockResolvedValue(company.actor)

  // The deposit and its receipts: the booked ones go through the real posting
  // path, the ones that were never booked carry no voucher.
  const depositId = randomUUID()
  await query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,$5,'awaiting',$6)`,
  [depositId, company.tenantId, appointmentId, company.customer, CURRENCY, company.actor])
  let collected = BigInt(0)
  let returnsPosted = 0

  /**
   * Holds every invariant of the money of the deposit after one step, directly
   * against the rows of the database:
   *   - every receipt carries its voucher or no voucher at all, the voucher
   *     balances, and the Customer Advances account is the liability of the
   *     booked receipts as the events name it,
   *   - the liability of the deposit from the events is the row of the deposit,
   *     and the open requests claim the money that is owed and never more,
   *   - the returns never take more than what the deposit applied, and the last
   *     return of the sale takes the exact money that is left,
   *   - the outstanding of the sale on account is the money the customer still
   *     owes, and the share of the deposit never stays in the receivable,
   *   - no store credit is ever issued, with or without a sale on account.
   */
  const verify = async (stage: string, activeSaleId: string | null) => {
    const [deposit] = (await query(`SELECT applied, collected, refunded, credited, state
      FROM service_deposits WHERE id=$1`, [depositId])).rows as
      { applied: string; collected: string; refunded: string; credited: string; state: string }[]
    check(c, `${stage}: the receipts collected are all the receipts of the case`,
      toMinor(deposit.collected, CURRENCY), c.depositTotal)
    check(c, `${stage}: the deposit never credits the money of the customer`,
      toMinor(deposit.credited, CURRENCY), BigInt(0))
    const events = (await query(`SELECT id, sequence, kind, amount, source_event_id, posting_state, sale_id
      FROM service_deposit_events WHERE deposit_id=$1 ORDER BY sequence`, [depositId])).rows as
      { id: string; sequence: number; kind: string; amount: string; source_event_id: string | null;
        posting_state: string; sale_id: string | null }[]
    const factsDb = events.map(event => fact({
      id: event.id, kind: event.kind, amount: event.amount, sequence: Number(event.sequence),
      sourceEventId: event.source_event_id, postingState: event.posting_state, saleId: event.sale_id,
    }))
    const meta = (await query(`SELECT
      (SELECT COALESCE(SUM(r.amount),0) FROM service_deposit_refunds r
        WHERE r.tenant_id=$1 AND r.deposit_id=$2 AND r.state='due'
          AND NOT EXISTS (SELECT 1 FROM service_deposit_events e
            WHERE e.tenant_id=r.tenant_id AND e.refund_id=r.id AND e.kind='refund')) AS reserved,
      (SELECT count(*)::int FROM service_deposit_events e
        WHERE e.deposit_id=$2 AND e.kind='credit') AS credit_events,
      (SELECT count(*)::int FROM customer_credit_transactions t
        WHERE t.tenant_id=$1 AND t.customer_id=$3) AS credit_rows`,
    [company.tenantId, depositId, company.customer])).rows[0] as
      { reserved: string; credit_events: number; credit_rows: number }
    check(c, `${stage}: the return of a deposit never issues a credit event`, meta.credit_events, 0)
    check(c, `${stage}: the sale on account never issues a store credit`, meta.credit_rows, 0)

    const reserved = toMinor(meta.reserved, CURRENCY)
    const liability = depositLiability(factsDb, CURRENCY, reserved)
    checkTrue(c, `${stage}: the money that is left is never negative`,
      liability.remaining >= BigInt(0), `remaining=${liability.remaining}`)
    check(c, `${stage}: the free money is the remaining money less the open claims`,
      liability.free, liability.remaining - reserved)
    checkTrue(c, `${stage}: the open claims never exceed the remaining money`,
      reserved <= liability.remaining, `reserved=${reserved} remaining=${liability.remaining}`)
    let freeTotal = BigInt(0)
    let reservedTotal = BigInt(0)
    liability.sources.forEach(source => {
      checkTrue(c, `${stage}: no receipt of the deposit gives more than it took`,
        source.used >= BigInt(0) && source.free >= BigInt(0) && source.reserved >= BigInt(0)
        && source.spendable >= BigInt(0),
        `used=${source.used} free=${source.free} reserved=${source.reserved}`)
      check(c, `${stage}: the free part of a receipt is what it took less what it gave back`,
        source.free + source.used, source.collected)
      checkTrue(c, `${stage}: a receipt reserves at most what it still has free`,
        source.reserved <= source.free, `reserved=${source.reserved} free=${source.free}`)
      freeTotal += source.free
      reservedTotal += source.reserved
    })
    check(c, `${stage}: the money that is left is the money the salon owes`,
      freeTotal, liability.remaining)
    check(c, `${stage}: the claims of the open requests are the money they claim`,
      reservedTotal, reserved)

    if (activeSaleId) {
      const applied = depositAppliedOnSale(factsDb, activeSaleId, CURRENCY)
      check(c, `${stage}: the sale took the exact money the deposit applied`,
        applied.grossApplied, c.applied)
      checkTrue(c, `${stage}: the money applied on the sale is never negative`,
        applied.netApplied >= BigInt(0), `net=${applied.netApplied}`)
      checkTrue(c, `${stage}: the money applied on the sale never exceeds what the sale took`,
        applied.netApplied <= applied.grossApplied, `net=${applied.netApplied} gross=${applied.grossApplied}`)
      check(c, `${stage}: the row of the deposit carries the money the sale still holds`,
        toMinor(deposit.applied, CURRENCY), applied.netApplied)
      const unapplied = applied.grossApplied - applied.netApplied
      checkTrue(c, `${stage}: the returns never take more than the deposit applied`,
        unapplied <= c.applied, `unapplied=${unapplied} applied=${c.applied}`)
      if (returnsPosted === c.returns.length) {
        check(c, `${stage}: the last return leaves nothing applied on the sale`,
          applied.netApplied, BigInt(0))
        check(c, `${stage}: the returns take exactly what the deposit applied`,
          unapplied, c.applied)
      }

      // The money of the sale on the account of the customer (the receivable).
      const allocations = await withTenant(session, tx => readSalePaymentAllocations(
        { elevated: true }, COMPANY_SCOPE, tx, company.tenantId, activeSaleId, CURRENCY))
      const returnedRows = (await query(`SELECT COALESCE(SUM(total),0) AS total FROM sales
        WHERE tenant_id=$1 AND return_against=$2 AND is_return=true AND status <> 'void'`,
      [company.tenantId, activeSaleId])).rows[0] as { total: string }
      const returnedTotal = toMinor(returnedRows.total, CURRENCY)
      const outstanding = saleOutstanding(
        fromMinor(c.saleTotal, CURRENCY), allocations, CURRENCY).outstanding
      if (c.onAccount) {
        // The share of the return that the deposit funded goes back to the
        // deposit: it is NOT what the return took down of the receivable.
        const expectedReduced = returnedTotal - unapplied
        check(c, `${stage}: the return takes the receivable down by the part no deposit funded`,
          toMinor(allocations.returnReceivableReduced, CURRENCY), expectedReduced)
        const remainingDue = c.saleTotal - c.applied - expectedReduced
        const expectedOutstanding = remainingDue > BigInt(0) ? remainingDue : BigInt(0)
        check(c, `${stage}: the outstanding of the sale on account is the money the customer still owes`,
          toMinor(outstanding, CURRENCY), expectedOutstanding)
      } else {
        check(c, `${stage}: the paid sale has no outstanding left`,
          toMinor(outstanding, CURRENCY), BigInt(0))
      }
    }

    // The ledger of the deposit: every receipt carries its voucher or none,
    // the voucher balances, and the balance of Customer Advances is the
    // liability of the receipts that were booked.
    const receiptEvents = events.filter(event => event.kind === 'collect' || event.kind === 'adjust_in')
    const booked = new Set(receiptEvents.filter(event => event.posting_state === 'posted').map(event => event.id))
    if (receiptEvents.length) {
      const placeholders = receiptEvents.map((_event, index) => `$${index + 1}`).join(',')
      const voucherRows = (await query(`SELECT voucher_id, COALESCE(SUM(debit),0) AS debit,
        COALESCE(SUM(credit),0) AS credit, count(*)::int AS count
        FROM gl_entries WHERE voucher_id IN (${placeholders}) GROUP BY voucher_id`,
      receiptEvents.map(event => event.id))).rows as
        { voucher_id: string; debit: string; credit: string; count: number }[]
      const byVoucher = new Map(voucherRows.map(row => [row.voucher_id, row]))
      for (const receipt of receiptEvents) {
        const entries = byVoucher.get(receipt.id)
        if (booked.has(receipt.id)) {
          checkTrue(c, `${stage}: the voucher of a booked receipt writes its legs`,
            !!entries && entries.count > 0, `legs=${entries?.count ?? 0}`)
          check(c, `${stage}: the voucher of a booked receipt balances`,
            toMinor(entries?.debit ?? '0', CURRENCY), toMinor(entries?.credit ?? '0', CURRENCY))
        } else {
          check(c, `${stage}: a receipt that was never booked carries no voucher`,
            entries?.count ?? 0, 0)
        }
      }
    }
    const byId = new Map(events.map(event => [event.id, event]))
    const bookedCollected = receiptEvents.filter(event => booked.has(event.id))
      .reduce((total, event) => total + toMinor(event.amount, CURRENCY), BigInt(0))
    const appliedFromBooked = events.filter(event => event.kind === 'apply'
      && booked.has(event.source_event_id ?? ''))
      .reduce((total, event) => total + toMinor(event.amount, CURRENCY), BigInt(0))
    const returnedToBooked = events.filter(event => event.kind === 'unapply'
      && booked.has(byId.get(event.source_event_id ?? '')?.source_event_id ?? ''))
      .reduce((total, event) => total + toMinor(event.amount, CURRENCY), BigInt(0))
    const refundedFromBooked = events.filter(event => event.kind === 'refund'
      && booked.has(event.source_event_id ?? ''))
      .reduce((total, event) => total + toMinor(event.amount, CURRENCY), BigInt(0))
    const expectedAdvance = bookedCollected - appliedFromBooked + returnedToBooked - refundedFromBooked
    const advance = (await query(`SELECT COALESCE(SUM(credit),0) AS credit,
      COALESCE(SUM(debit),0) AS debit FROM gl_entries WHERE account_id=$1`,
    [company.advance])).rows[0] as { credit: string; debit: string }
    check(c, `${stage}: the balance of the Customer Advances account is the liability of the deposit`,
      toMinor(advance.credit, CURRENCY) - toMinor(advance.debit, CURRENCY), expectedAdvance)
  }
  let sequence = 0
  for (const [index, receipt] of c.receipts.entries()) {
    if (receipt.amount <= BigInt(0)) continue
    collected += receipt.amount
    // The deposit carries ONE collection: the money that comes after it is an
    // increase the manager approved, and the approval is the event the
    // increase names.
    const kind = index === 0 ? 'collect' : 'adjust_in'
    let approveId: string | null = null
    if (index > 0) {
      approveId = randomUUID()
      sequence += 1
      await withTenant(session, async tx => {
        await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
          kind,amount,currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,
          occurred_at) VALUES (${approveId},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
          'approve','0.000',${CURRENCY},${company.east},${company.actor},'staff',${company.actor},
          'Approved increase','{}','not_applicable',now())`)
      })
    }
    const reference = 'receipt-' + index
    sequence += 1
    if (receipt.posted) {
      // The receipt that was booked: the real posting path writes its voucher.
      await withTenant(session, async tx => {
        await appendDepositEvent(tx, {
          id: randomUUID(), tenantId: company.tenantId, depositId, sequence,
          operationId: randomUUID(), kind, amount: fromMinor(receipt.amount, CURRENCY),
          currency: CURRENCY, branchId: company.east, actorId: company.actor, actorKind: 'staff',
          method: 'bank_transfer', tenderAccountId: company.bank, transferReference: reference,
          postingState: 'posted', advanceAccountId: company.advance, occurredAt: new Date(),
          ...(approveId ? { sourceEventId: approveId, approverId: company.actor, reason: 'Approved increase' } : {}),
        }, {
          appointmentId, customerId: company.customer, collectingBranchId: company.east,
          currentBookingBranchId: company.east, initiatorId: company.actor, purpose: 'collection',
          status: 'collected', beforeLiability: '0.000', afterLiability: fromMinor(collected, CURRENCY),
        }, { date: '2026-12-20', tenderAccountId: company.bank, originalAdvanceAccountId: company.advance })
        await tx.execute(sql`UPDATE service_deposits SET collected=${fromMinor(collected, CURRENCY)},
          state='held', collecting_branch_id=${company.east} WHERE id=${depositId}`)
      })
    } else {
      // The receipt that was never booked: it carries no voucher at all.
      await withTenant(session, async tx => {
        if (approveId) {
          await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
            kind,amount,currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,
            posting_state,occurred_at,source_event_id,approver_id,reason)
            VALUES (${randomUUID()},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
            ${kind},${fromMinor(receipt.amount, CURRENCY)},${CURRENCY},${company.east},
            ${company.actor},'staff','bank_transfer',${company.bank},${reference},'disabled',now(),
            ${approveId},${company.actor},'Approved increase')`)
        } else {
          await tx.execute(sql`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,
            kind,amount,currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,
            posting_state,occurred_at)
            VALUES (${randomUUID()},${company.tenantId},${depositId},${sequence},gen_random_uuid(),
            ${kind},${fromMinor(receipt.amount, CURRENCY)},${CURRENCY},${company.east},
            ${company.actor},'staff','bank_transfer',${company.bank},${reference},'disabled',now())`)
        }
        await tx.execute(sql`UPDATE service_deposits SET collected=${fromMinor(collected, CURRENCY)},
          state='held', collecting_branch_id=${company.east} WHERE id=${depositId}`)
      })
    }
  }

  await verify('after the receipts', null)

  // An open request of the staff: the money it claims is not spendable, and
  // it is paid out while the sale and the returns happen.
  let depositVersion = 1
  let adjustmentId: string | null = null
  if (c.reserved > BigInt(0)) {
    adjustmentId = randomUUID()
    await withTenant(session, async tx => {
      await tx.execute(sql`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,
        currency,branch_id,requested_by,approved_by,reason,state)
        VALUES (${adjustmentId},${company.tenantId},${depositId},gen_random_uuid(),'adjustment',
        ${fromMinor(c.reserved, CURRENCY)},${CURRENCY},${company.east},${company.actor},${company.actor},
        'Approved partial refund','due')`)
      await tx.execute(sql`UPDATE service_deposits SET state='refund_due', version=version+1 WHERE id=${depositId}`)
    })
    const [current] = (await query('SELECT version FROM service_deposits WHERE id=$1', [depositId])).rows as
      { version: number }[]
    depositVersion = current.version
  }
  await verify('after the open adjustment', null)

  // The sale: the deposit funds it through the real checkout of the route.
  const warehouse = (await query('SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2',
    [company.tenantId, company.east])).rows[0].id as string
  const due = c.saleTotal - c.applied
  const saleTotalText = Number(fromMinor(c.saleTotal, CURRENCY))
  const saleResponse = await createSale(saleRequest({
    appointment: {
      id: appointmentId, version: 1, depositVersion,
      // The excess of the deposit leaves the salon with the money of the till:
      // the receipts the bill did not touch pay for it.
      ...(c.excess > BigInt(0)
        ? { excess: { method: 'cash', amount: fromMinor(c.excess, CURRENCY) } } : {}),
    },
    customerId: company.customer,
    warehouseId: warehouse,
    posOpeningEntryId: company.register.openingId,
    // The lines of the sale do NOT cost the same.
    cartItems: c.linePrices.map(price => ({
      itemId: company.item, name: 'Service', quantity: 1, unitPrice: Number(fromMinor(price, CURRENCY)),
      performers: [{ userId: company.staff, shareBps: 10000 }],
    })),
    subtotal: saleTotalText, discount: 0, tax: 0, total: saleTotalText,
    // The part of the bill the deposit does not cover: on the account of the
    // customer, or paid at the till.
    paymentMethod: c.onAccount ? 'credit' : 'cash',
    ...(c.onAccount ? {} : { amountPaid: Number(fromMinor(due, CURRENCY)) }),
  }))
  const saleBody = await saleResponse.json() as { id?: string; error?: string }
  if (saleResponse.status !== 200 || !saleBody.id) {
    throw caseFailure(c, 'the sale of the deposit was refused',
      JSON.stringify(saleBody) + ' lines=' + c.lines + ' applied=' + c.applied.toString()
      + ' receipts=' + c.receipts.length + ' returns=' + c.returns.length, 200)
  }
  const saleId = saleBody.id
  const lines = (await query('SELECT id, unit_price FROM sale_items WHERE sale_id=$1 ORDER BY id',
    [saleId])).rows as { id: string; unit_price: string }[]
  // The first line of the sale: the partial returns take a part of it, and it
  // is the line the prices of the case name.
  const firstPrice = c.linePrices[0]
  const firstLine = lines.find(line => toMinor(line.unit_price, CURRENCY) === firstPrice)!

  // The open request of the staff is paid out: the money of the customer
  // leaves the salon, and the receipts that pay for it are the ones the
  // ledger of the deposit names.
  const payAdjustment = async (stage: string) => {
    if (!adjustmentId) return
    const payout = Promise.resolve({ id: appointmentId, refundId: adjustmentId })
    const selected = await selectRefund(depositRequest(
      { method: 'cash', amount: fromMinor(c.reserved, CURRENCY), version: 1 }),
      { params: payout })
    if (selected.status !== 200) {
      throw caseFailure(c, 'the request of the money of the customer was refused',
        JSON.stringify(await selected.json()), 200)
    }
    const confirmed = await confirmRefund(depositRequest({ version: 2, reference: 'property-payout', confirmed: true,
      openingId: company.register.openingId, profileId: company.register.profileId }),
      { params: payout })
    if (confirmed.status !== 200) {
      throw caseFailure(c, 'the payout of the money of the customer was refused',
        JSON.stringify(await confirmed.json()), 200)
    }
    await verify(stage, saleId)
  }

  await verify('after the sale', saleId)
  if (adjustmentId && c.adjustmentAfter === 0) await payAdjustment('after the sale')

  // The returns: the real route, one after the other.
  // The money the deposit applied on the sale, before the returns took it back.
  const grossApplied = toMinor((await query('SELECT applied FROM service_deposits WHERE id=$1',
    [depositId])).rows[0].applied as string, CURRENCY)
  // The route reads the returns that were already posted: the test never keeps a total of its own.
  for (const [index, returnTotal] of c.returns.entries()) {
    const last = index === c.returns.length - 1
    // The quantity of a return is a part of the line, in thousandths of a
    // unit: the last return takes what is left of the first line and the
    // whole of the other lines, so the sale is returned in full.
    const quantityText = (mills: number) => `-${(mills / 1000).toFixed(3)}`
    const cartItems = last
      ? lines.map((line) => ({
        itemId: company.item, name: 'Service', unitPrice: Number(line.unit_price), originalSaleItemId: line.id,
        quantity: quantityText(line.id === firstLine.id ? c.quantities[index] : 1000),
      })).filter(line => Number(line.quantity) < 0)
      : [{
        itemId: company.item, name: 'Service', unitPrice: Number(fromMinor(firstPrice, CURRENCY)),
        originalSaleItemId: firstLine.id,
        quantity: quantityText(c.quantities[index]),
      }]
    const response = await createSale(saleRequest({
      customerId: company.customer,
      warehouseId: warehouse,
      posOpeningEntryId: company.register.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: 'cash',
      refundAmount: Number(fromMinor(returnTotal, CURRENCY)),
      subtotal: -Number(fromMinor(returnTotal, CURRENCY)),
      discount: 0, tax: 0, total: -Number(fromMinor(returnTotal, CURRENCY)),
      cartItems,
    }))
    const body = await response.json() as { id?: string; error?: string; code?: string }
    if (response.status !== 200 || !body.id) {
      throw caseFailure(c, 'the return was refused', JSON.stringify(body), 200)
    }
    const returnedSale = (await query('SELECT total FROM sales WHERE id=$1', [body.id])).rows[0].total as string
    const returned = toMinor(returnedSale, CURRENCY)
    const share = (await query(`SELECT COALESCE(SUM(amount),0) AS amount FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='unapply' AND operation_id=$2`,
    [depositId, body.id])).rows[0].amount as string
    const taken = toMinor(share, CURRENCY)
    // A return never claims more than what it returned.
    checkTrue(c, 'the share of the return never exceeds the return itself',
      taken <= returned, `share=${taken} return=${returned}`)
    // The money the returns took never exceeds the money the deposit applied.
    checkTrue(c, 'the returns never take more than the deposit applied',
      taken <= grossApplied, `taken=${taken} applied=${grossApplied}`)

    returnsPosted += 1
    await verify(`after the return ${index}`, saleId)
    if (adjustmentId && c.adjustmentAfter === returnsPosted) {
      await payAdjustment(`after the return ${index}`)
    }
  }

  // The last step of the case: every invariant still holds after everything.
  await verify('after the last step', saleId)
}
