/** @jest-environment node */
import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { setTenantContextOnClient } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { depositBalance } from '../deposits/balance'
import { finishDepositCheckout, prepareDepositCheckout } from '../deposits/checkout'
import type { ExcessMethod } from '../deposits/checkout-plan'
import * as liabilityModule from '../deposits/liability'
import { depositRouteError } from '../deposits/route-error'
import { observeDepositAdvisoryWait, preservingFailure, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
import { seedDepositTenants } from '../test-support/service-deposit'
import { seedPgRefund } from '../test-support/service-deposit-refund-postgres'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import {
  DEPOSIT_CAP_DEDUCTIONS,
  DEPOSIT_CAP_MUTATION_MANIFEST,
  evaluateDepositCapMutation,
  getActiveDepositCapMutation,
  mutateDepositLiabilityView,
  resetDepositCapControls,
  withDepositCapMutation,
  type DepositCapDeduction,
} from '../test-support/deposit-cap-controls'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as approveDeposit } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjustDeposit } from '@/app/api/service-appointments/[id]/deposit/adjust/route'

/**
 * The cap of the money of a deposit, seen from the route.
 *
 * The deposit collected 2.000 and the salon holds a request of 1.501. A second
 * promise of 0.500 does not fit beside it: 1.501 + 0.500 is 2.001, and the
 * money of the customer may not be promised twice.
 *
 * The money of a deposit is reserved when the REQUEST is created, not when it
 * is selected: the row of the deposit carries the sum of the open requests
 * (drizzle/0182_service_deposits.sql, the trigger of the projection of the
 * parent), and the database refuses at the COMMIT every write that promises
 * the money twice (P4012, or the constraint service_deposits_liability_cap).
 * The selection of a request writes the instruction alone and never changes
 * that sum, so the write that loses the money of the deposit is the write that
 * promises it, and its answer is the mapped conflict DEPOSIT_CHANGED (409):
 * never a 500, and never a 200 for the write that lost.
 *
 * The interleave is deterministic: the call that wins holds the advisory key
 * of the deposit until the test opens the gate, the call that loses is seen
 * waiting for that key through pg_blocking_pids, and no sleep is used.
 */

type DepositTotals = {
  collected: string; applied: string; refunded: string; credited: string; refund_reserved: string
}
type RefundFixture = Awaited<ReturnType<typeof seedPgRefund>>

let mockSession: { user: { id: string; tenantId: string } } | null = null
let mockClients: PoolClient[] = []

jest.mock('server-only', () => ({}), { virtual: true })

// Every request of a route takes a client of the test: the race needs two
// independent sessions, one for the call that wins and one for the call that
// loses.
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => ({ connect: async () => { throw new Error('The deposit routes never open the shared pool') } }),
  getTenantPool: () => ({
    connect: async () => {
      const client = mockClients.shift()
      if (!client) throw new Error('The test has no database client for this request')
      return client
    },
  }),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(async () => mockSession),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

/**
 * A client of the test that a route may use.
 *
 * The COMMIT of the call that wins the race waits for the gate, so the call
 * keeps the advisory key of the deposit until the test opens it. The release
 * of the route is a no-op: the route gives the client back when its request
 * is done, and the test owns the real release, so every client goes back to
 * the pool exactly once.
 */
function testClient(client: PoolClient, atCommit?: () => void, gate?: Promise<void>): PoolClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === 'query') {
        return async (text: unknown, ...rest: unknown[]) => {
          const statement = typeof text === 'string' ? text : (text as { text?: string } | null)?.text ?? ''
          if (atCommit && /^\s*(commit|rollback)/i.test(statement)) {
            // A rollback means the call is done as well: the test never waits
            // for a gate that will not open.
            atCommit()
            if (gate && /^\s*commit/i.test(statement)) await gate
          }
          const query = target.query.bind(target) as unknown as (...args: unknown[]) => unknown
          return query(text, ...rest)
        }
      }
      if (property === 'release') return () => {}
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * The clients of the test go back to the pool exactly once. A release that
 * fails never fails the test: the pool destroys the clients it still holds.
 */
async function releaseAll(clients: PoolClient[]) {
  await Promise.all(clients.map(async client => {
    await client.query('ROLLBACK').catch(() => {})
    try { client.release() } catch {
      // The client is already back in the pool.
    }
  }))
}

/**
 * The call that wins reaches its COMMIT: the test never waits forever for a
 * call that never opens a transaction.
 */
async function waitForCommit(atCommit: Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([atCommit, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The call that wins never reached its COMMIT')), 30_000)
    })])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function selectCall(appointmentId: string, refundId: string) {
  return selectRefund(
    new Request(`http://salon.test/api/service-appointments/${appointmentId}/deposit/refunds/${refundId}/select`, {
      method: 'POST',
      headers: { 'Idempotency-Key': randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, method: 'cash', amount: '1.501' }),
    }),
    { params: Promise.resolve({ id: appointmentId, refundId }) })
}

function adjustCall(appointmentId: string, amount = '0.500', approvalId: string = randomUUID(), reason = 'The customer asks for 0.500 of the deposit back') {
  return adjustDeposit(
    new Request(`http://salon.test/api/service-appointments/${appointmentId}/deposit/adjust`, {
      method: 'POST',
      headers: { 'Idempotency-Key': randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'decrease', expectedVersion: 1, amount, reason, approvalId }),
    }),
    { params: Promise.resolve({ id: appointmentId }) })
}

function approveCall(appointmentId: string, amount: string, reason = 'Decrease cap check') {
  return approveDeposit(
    new Request(`http://salon.test/api/service-appointments/${appointmentId}/deposit/approval`, {
      method: 'POST',
      headers: { 'Idempotency-Key': randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'decrease', expectedVersion: 1, amount, reason }),
    }),
    { params: Promise.resolve({ id: appointmentId }) })
}

/**
 * The race of the deposit: the call that wins holds the advisory key of the
 * deposit until the test opens the gate, and the call that loses is seen
 * waiting for that key through pg_blocking_pids.
 */
async function raceDeposit(pool: Pool, f: RefundFixture, compete: () => Promise<Response>,
  clients: PoolClient[]) {
  const winner = await pool.connect()
  const loser = await pool.connect()
  const observer = await pool.connect()
  clients.push(winner, loser, observer)
  let open!: () => void
  let committed!: () => void
  const gate = new Promise<void>(resolve => { open = resolve })
  const atCommit = new Promise<void>(resolve => { committed = resolve })
  const { rows: [pid] } = await winner.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
  mockClients.push(testClient(winner, committed, gate), testClient(loser))
  mockSession = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
  try {
    // The salon takes the money of its request of 1.501 through the route of
    // the selection. The call keeps the advisory key of the deposit until the
    // test opens the gate.
    const salon = selectCall(f.appointmentId, f.refundId)
    await waitForCommit(atCommit)
    // The call that loses starts while the winner still holds the key.
    let competitor: Promise<Response> | undefined
    try {
      await observeDepositAdvisoryWait(pid.pid, loser, observer, () => {
        competitor = compete()
        return competitor
      }, async () => { open() })
    } finally {
      // The winner never waits for a gate that will not open.
      open()
    }
    const answer = await salon
    const lost = await competitor!
    // The row of the deposit, read on the session of the observer: the money
    // it collected and the money it promised.
    const { rows: [row] } = await observer.query<DepositTotals>(
      'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1', [f.depositId])
    return { answer, lost, row }
  } finally {
    mockClients = []
    mockSession = null
  }
}

function depositLockPair(tenantId: string, appointmentId: string): [number, number] {
  const key = createHash('sha256')
    .update(`pospay:service-deposit:${tenantId.toLowerCase()}:${appointmentId.toLowerCase()}`)
    .digest()
  return [key.readInt32BE(0), key.readInt32BE(4)]
}

type HeldFixture = {
  a: RefundFixture['a']
  appointmentId: string
  depositId: string
  collectId: string
}

function extractPgCode(error: unknown): string | undefined {
  let current: unknown = error
  const seen = new Set<object>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = current as { code?: unknown; cause?: unknown }
    if (typeof candidate.code === 'string') return candidate.code
    current = candidate.cause
  }
  return undefined
}

async function seedHeldDeposit(pool: Pool): Promise<HeldFixture> {
  const { eligible: a } = await seedDepositTenants(pool.query.bind(pool))
  const appointmentId = await reserveFixture(pool.query.bind(pool), a, { day: '2099-01-02' })
  await seedBookingEvidence(pool.query.bind(pool), a, appointmentId)
  await pool.query("UPDATE service_appointments SET status = 'arrived' WHERE id = $1", [appointmentId])
  const depositId = randomUUID()
  const collectId = randomUUID()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, created_by, quote_lines,
        quoted_total, agreed_amount, currency, state)
       VALUES ($1,$2,$3,$4,$5,'[]',8,2,'KWD','awaiting')`,
      [depositId, a.tenantId, appointmentId, a.customer, a.actor],
    )
    await client.query(
      `INSERT INTO service_deposit_events (id, tenant_id, deposit_id, sequence, operation_id, kind,
        amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id,
        posting_state, occurred_at)
       VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',2,'KWD',$4,$5,'staff','cash',$6,'disabled',now())`,
      [collectId, a.tenantId, depositId, a.east, a.actor, a.register.openingId],
    )
    await client.query(
      "UPDATE service_deposits SET collected=2, collecting_branch_id=$2, state='held' WHERE id=$1",
      [depositId, a.east],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
  return { a, appointmentId, depositId, collectId }
}

async function issueDecreaseApproval(pool: Pool, f: HeldFixture, amount: string, reason: string): Promise<string> {
  const approver = await pool.connect()
  mockClients.push(testClient(approver))
  mockSession = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
  try {
    const res = await approveCall(f.appointmentId, amount, reason)
    expect(res.status).toBe(201)
    const body = await res.json() as { approvalId: string }
    return body.approvalId
  } finally {
    mockClients = []
    mockSession = null
    await approver.query('ROLLBACK').catch(() => {})
    approver.release()
  }
}

async function writeDeductionOnClient(
  client: PoolClient,
  f: HeldFixture,
  deduction: DepositCapDeduction,
  amount = '0.500',
) {
  const { rows: [seqRow] } = await client.query<{ next_seq: number }>(
    'SELECT COALESCE(MAX(sequence), 0)::int + 1 AS next_seq FROM service_deposit_events WHERE deposit_id = $1',
    [f.depositId],
  )
  const seq = seqRow.next_seq
  if (deduction === 'reserved') {
    await client.query(
      `INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount,
        currency, branch_id, requested_by, state)
       VALUES ($1,$2,$3,gen_random_uuid(),'cancel',$4,'KWD',$5,$6,'due')`,
      [randomUUID(), f.a.tenantId, f.depositId, amount, f.a.east, f.a.actor],
    )
    await client.query(
      "UPDATE service_deposits SET state='refund_due' WHERE id=$1",
      [f.depositId],
    )
    return
  }
  if (deduction === 'applied') {
    const saleId = randomUUID()
    await client.query(
      `INSERT INTO sales (id, tenant_id, branch_id, customer_id, invoice_no, subtotal, total, paid_amount, status)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$6,'completed')`,
      [saleId, f.a.tenantId, f.a.east, f.a.customer, 'S-cap-' + saleId.slice(0, 8), amount],
    )
    await client.query(
      `INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
        amount, currency, branch_id, actor_id, actor_kind, posting_state, occurred_at, sale_id, source_event_id)
       VALUES ($1,$2,$3,gen_random_uuid(),'apply',$4,'KWD',$5,$6,'staff','not_applicable',now(),$7,$8)`,
      [f.a.tenantId, f.depositId, seq, amount, f.a.east, f.a.actor, saleId, f.collectId],
    )
    await client.query(
      "UPDATE service_deposits SET applied=$2, sale_id=$3, earned_branch_id=$4, state='held' WHERE id=$1",
      [f.depositId, amount, saleId, f.a.east],
    )
    return
  }
  if (deduction === 'credited') {
    const creditTxId = randomUUID()
    await client.query(
      `INSERT INTO customer_credit_transactions (id, tenant_id, customer_id, type, amount, balance_after,
        reference_type, reference_id, notes, created_by)
       VALUES ($1,$2,$3,'add',$4,$4,'service_deposit',$5,'Cap control fixture',$6)`,
      [creditTxId, f.a.tenantId, f.a.customer, amount, f.depositId, f.a.actor],
    )
    await client.query(
      `INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
        amount, currency, branch_id, actor_id, actor_kind, posting_state, occurred_at, credit_transaction_id, source_event_id)
       VALUES ($1,$2,$3,gen_random_uuid(),'credit',$4,'KWD',$5,$6,'staff','not_applicable',now(),$7,$8)`,
      [f.a.tenantId, f.depositId, seq, amount, f.a.east, f.a.actor, creditTxId, f.collectId],
    )
    await client.query(
      "UPDATE service_deposits SET credited=$2, state='held' WHERE id=$1",
      [f.depositId, amount],
    )
    return
  }
  const refundId = randomUUID()
  await client.query(
    `INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount,
      currency, branch_id, requested_by, state)
     VALUES ($1,$2,$3,gen_random_uuid(),'cancel',$4,'KWD',$5,$6,'due')`,
    [refundId, f.a.tenantId, f.depositId, amount, f.a.east, f.a.actor],
  )
  await client.query(
    `INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
      amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, reference,
      posting_state, occurred_at, refund_id, source_event_id)
     VALUES ($1,$2,$3,gen_random_uuid(),'refund',$4,'KWD',$5,$6,'staff','cash',$7,$8,'not_applicable',now(),$9,$10)`,
    [f.a.tenantId, f.depositId, seq, amount, f.a.east, f.a.actor, f.a.register.openingId,
      'cap-refund-' + refundId.slice(0, 8), refundId, f.collectId],
  )
  await client.query(
    "UPDATE service_deposits SET refunded=$2, state='held' WHERE id=$1",
    [f.depositId, amount],
  )
}

async function runConcurrentDecrease(
  pool: Pool,
  f: HeldFixture,
  deduction: DepositCapDeduction,
  requestAmount: string,
  approvalId: string,
  reason: string,
) {
  const clients: PoolClient[] = []
  return preservingFailure(async () => {
    const winner = await pool.connect()
    const competitor = await pool.connect()
    const observer = await pool.connect()
    clients.push(winner, competitor, observer)
    const [lockA, lockB] = depositLockPair(f.a.tenantId, f.appointmentId)
    const { rows: [pid] } = await winner.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')

    await winner.query('BEGIN')
    await winner.query('SELECT pg_advisory_xact_lock($1::int, $2::int) /* service-deposit */', [lockA, lockB])
    await writeDeductionOnClient(winner, f, deduction, '0.500')

    mockClients.push(testClient(competitor))
    mockSession = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
    let responsePromise: Promise<Response> | undefined
    try {
      await observeDepositAdvisoryWait(
        pid.pid,
        competitor,
        observer,
        () => {
          responsePromise = adjustCall(f.appointmentId, requestAmount, approvalId, reason)
          return responsePromise
        },
        async () => {
          await winner.query('COMMIT')
        },
      )
    } finally {
      await winner.query('COMMIT').catch(() => {})
      mockClients = []
      mockSession = null
    }

    const response = await responsePromise!
    const { rows: [row] } = await observer.query<DepositTotals>(
      'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1',
      [f.depositId],
    )
    const { rows: [stateRow] } = await observer.query<{ state: string }>(
      'SELECT state FROM service_deposits WHERE id=$1',
      [f.depositId],
    )
    return { response, row, state: stateRow.state }
  }, async () => { await releaseAll(clients) })
}

async function runConcurrentCheckout(
  pool: Pool,
  f: HeldFixture,
  options: {
    bill: string
    excess?: { method: ExcessMethod; amount: string }
    commit: boolean
  },
) {
  const clients: PoolClient[] = []
  return preservingFailure(async () => {
    const winner = await pool.connect()
    const competitor = await pool.connect()
    const observer = await pool.connect()
    clients.push(winner, competitor, observer)
    const [lockA, lockB] = depositLockPair(f.a.tenantId, f.appointmentId)
    const { rows: [pid] } = await winner.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')

    await winner.query('BEGIN')
    await winner.query('SELECT pg_advisory_xact_lock($1::int, $2::int) /* service-deposit */', [lockA, lockB])
    await writeDeductionOnClient(winner, f, 'reserved', '0.500')

    const session = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
    const saleId = randomUUID()
    const input = {
      appointment: {
        id: f.appointmentId,
        version: 1,
        depositVersion: 1,
        ...(options.excess ? { excess: options.excess } : {}),
      },
      saleId,
      actorId: f.a.actor,
      branchId: f.a.east,
      customerId: f.a.customer,
      currency: 'KWD',
      bill: options.bill,
      lines: [{ itemId: f.a.item, quantity: 1, performers: [{ userId: f.a.staff, shareBps: 10000 }] }],
    }

    const outcome: {
      context: Awaited<ReturnType<typeof prepareDepositCheckout>> | null
      refusal: unknown
      failedStage: 'prepare' | 'finish' | 'commit' | null
    } = { context: null, refusal: null, failedStage: null }
    const tx = drizzle(competitor, { schema })
    try {
      await observeDepositAdvisoryWait(
        pid.pid,
        competitor,
        observer,
        async () => {
          await competitor.query('BEGIN')
          await setTenantContextOnClient(competitor, f.a.tenantId)
          let stage: 'prepare' | 'finish' | 'commit' = 'prepare'
          try {
            outcome.context = await prepareDepositCheckout(tx, session, COMPANY_SCOPE, input)
            if (options.commit) {
              stage = 'finish'
              await competitor.query(
                `INSERT INTO sales (id, tenant_id, branch_id, customer_id, invoice_no, subtotal, total, paid_amount, status)
                 VALUES ($1,$2,$3,$4,$5,$6,$6,$6,'completed')`,
                [saleId, f.a.tenantId, f.a.east, f.a.customer, 'S-cap-chk-' + saleId.slice(0, 8), options.bill],
              )
              await finishDepositCheckout(tx, outcome.context, session, COMPANY_SCOPE, {
                saleId,
                actorId: f.a.actor,
                openingId: null,
                method: options.excess?.method,
                usedStoreCredit: false,
              })
              stage = 'commit'
              await competitor.query('COMMIT')
            } else {
              await competitor.query('ROLLBACK')
            }
          } catch (error) {
            outcome.refusal = error
            outcome.failedStage = stage
            await competitor.query('ROLLBACK').catch(() => {})
          }
        },
        async () => {
          await winner.query('COMMIT')
        },
      )
    } finally {
      await winner.query('COMMIT').catch(() => {})
    }

    const { rows: [row] } = await observer.query<DepositTotals>(
      'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1',
      [f.depositId],
    )
    const { rows: [stateRow] } = await observer.query<{ state: string }>(
      'SELECT state FROM service_deposits WHERE id=$1',
      [f.depositId],
    )
    return {
      context: outcome.context,
      refusal: outcome.refusal,
      failedStage: outcome.failedStage,
      row,
      state: stateRow.state,
    }
  }, async () => { await releaseAll(clients) })
}

const url = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = url === undefined ? describe.skip : describe

afterEach(() => {
  resetDepositCapControls()
})

run('the cap of the money of a deposit', () => {
  it('refuses the write that promises the money of the customer twice', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501')
      const clients: PoolClient[] = []
      await preservingFailure(async () => {
        const writer = await pool.connect()
        clients.push(writer)
        let refusal: unknown = null
        try {
          await writer.query('BEGIN')
          // The write that promises the money of the customer twice: a second
          // request of 0.500 beside the request of 1.501 that is already open.
          await writer.query(`INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose, amount,
            currency, branch_id, requested_by, state)
            VALUES ($1,$2,$3,gen_random_uuid(),'cancel',0.5,'KWD',$4,$5,'due')`,
          [randomUUID(), f.a.tenantId, f.depositId, f.a.east, f.a.actor])
          await writer.query('COMMIT')
        } catch (error) {
          refusal = error
          await writer.query('ROLLBACK').catch(() => {})
        }
        expect(refusal).not.toBeNull()
        // The refusal is the cap of the money of the deposit: the constraint of
        // the row, or the guard of the deposit at the COMMIT.
        expect(['23514', 'P4012']).toContain((refusal as { code?: string }).code)
        // The answer of the route for that refusal is the mapped conflict: the
        // caller reloads the deposit, it never sees a fault of the server.
        const answer = depositRouteError(refusal)
        expect(answer.status).toBe(409)
        expect(await answer.json()).toEqual({ code: 'DEPOSIT_CHANGED' })
        // The row of the deposit never carries more than the money it collected.
        const { rows: [row] } = await writer.query<DepositTotals>(
          'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1', [f.depositId])
        expect(Number(row.collected)).toBe(2)
        expect(Number(row.applied) + Number(row.refunded) + Number(row.credited) + Number(row.refund_reserved))
          .toBeLessThanOrEqual(Number(row.collected))
        expect(Number(row.refund_reserved)).toBe(1.501)
      }, async () => { await releaseAll(clients) })
    })
  }, 120_000)

  it('answers the API call that asks for 0.500 more with the mapped conflict', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501', { status: 'arrived' })
      const clients: PoolClient[] = []
      await preservingFailure(async () => {
        const race = await raceDeposit(pool, f, () => adjustCall(f.appointmentId), clients)
        // The salon won the money of the deposit: its request of 1.501 fits.
        expect(race.answer.status).toBe(200)
        // The write that lost is refused with the mapped conflict: never a 500,
        // and never a 200 for the write that lost.
        expect({ status: race.lost.status, body: await race.lost.json() })
          .toEqual({ status: 409, body: { code: 'DEPOSIT_CHANGED' } })
        // The row of the deposit never carries more than the money it collected.
        expect(Number(race.row.collected)).toBe(2)
        expect(Number(race.row.applied) + Number(race.row.refunded) + Number(race.row.credited)
          + Number(race.row.refund_reserved)).toBeLessThanOrEqual(Number(race.row.collected))
        expect(Number(race.row.refund_reserved)).toBe(1.501)
      }, async () => { await releaseAll(clients) })
    })
  }, 120_000)

  it('answers the second selection of the same request with the mapped conflict', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501')
      const clients: PoolClient[] = []
      await preservingFailure(async () => {
        const race = await raceDeposit(pool, f, () => selectCall(f.appointmentId, f.refundId), clients)
        expect(race.answer.status).toBe(200)
        // The write that lost is refused with the mapped conflict of the
        // selection: the money of the deposit is promised once.
        expect({ status: race.lost.status, body: await race.lost.json() })
          .toEqual({ status: 409, body: { code: 'DEPOSIT_REFUND_CHANGED' } })
        // The row of the deposit never carries more than the money it collected.
        expect(Number(race.row.applied) + Number(race.row.refunded) + Number(race.row.credited)
          + Number(race.row.refund_reserved)).toBeLessThanOrEqual(Number(race.row.collected))
        expect(Number(race.row.refund_reserved)).toBe(1.501)
      }, async () => { await releaseAll(clients) })
    })
  }, 120_000)

  it('exposes all four independent NEG-REMAINING-CAP mutations in the typed manifest', () => {
    expect(DEPOSIT_CAP_MUTATION_MANIFEST.map(entry => entry.deduction)).toEqual([...DEPOSIT_CAP_DEDUCTIONS])
    expect(getActiveDepositCapMutation()).toBeNull()
  })

  it.each(DEPOSIT_CAP_DEDUCTIONS)(
    'NEG-REMAINING-CAP (%s): rejects concurrent 1.501 over-claim after wait and accepts 1.500 once reset',
    async deduction => {
      const totals = {
        collected: BigInt(2000),
        applied: deduction === 'applied' ? BigInt(500) : BigInt(0),
        credited: deduction === 'credited' ? BigInt(500) : BigInt(0),
        refunded: deduction === 'refunded' ? BigInt(500) : BigInt(0),
        refundReserved: deduction === 'reserved' ? BigInt(500) : BigInt(0),
      }
      await withDepositCapMutation(deduction, async manifestEntry => {
        const evaluation = evaluateDepositCapMutation(totals, BigInt(1501))
        expect(evaluation.realFree).toBe(BigInt(1500))
        expect(evaluation.mutatedFree).toBe(BigInt(2000))
        expect(evaluation.overClaimMinor).toBe(BigInt(1))
        expect(evaluation.realRejected).toBe(true)
        expect(evaluation.mutatedAllowed).toBe(true)

        await withDepositPgDatabase(url!, async pool => {
          const f = await seedHeldDeposit(pool)
          const realReadDepositLiability = liabilityModule.readDepositLiability
          const spy = jest.spyOn(liabilityModule, 'readDepositLiability').mockImplementation(async (tx, deposit) => {
            const real = await realReadDepositLiability(tx, deposit)
            return mutateDepositLiabilityView(real, deduction)
          })
          try {
            if (deduction === 'reserved') {
              // Phase A: mutated liability view omits reserved (free=2.000, sources[0].spendable=2.000),
              // so real prepareDepositCheckout plans 1.501 applied + 0.499 credit excess and the DB guard
              // (guard_service_deposit_state BEFORE UPDATE P4012/23514) rejects during finishDepositCheckout
              // (stage = 'finish'), not at COMMIT.
              const mutatedCheckout = await runConcurrentCheckout(pool, f, {
                bill: '1.501',
                excess: { method: 'credit', amount: '0.499' },
                commit: true,
              })
              expect(spy).toHaveBeenCalled()
              expect(mutatedCheckout.context?.plan.applied).toBe(BigInt(1501))
              expect(mutatedCheckout.failedStage).toBe('finish')
              expect(mutatedCheckout.refusal).not.toBeNull()
              expect(['23514', 'P4012']).toContain(extractPgCode(mutatedCheckout.refusal))
              const mapped = depositRouteError(mutatedCheckout.refusal)
              expect(mapped.status).toBe(409)
              expect(await mapped.json()).toEqual({ code: 'DEPOSIT_CHANGED' })
              expect(mutatedCheckout.row).toEqual({
                collected: '2.000', applied: '0.000', refunded: '0.000', credited: '0.000', refund_reserved: '0.500',
              })
              expect(mutatedCheckout.state).toBe('refund_due')
            } else {
              const reason = `Cap decrease ${deduction} mutated`
              const approvalId = await issueDecreaseApproval(pool, f, '1.501', reason)
              spy.mockClear()
              const { response, row } = await runConcurrentDecrease(pool, f, deduction, '1.501', approvalId, reason)
              expect(spy).toHaveBeenCalled()
              // Mutated app check sees free=2.000 so 1.501 slips past delta > free;
              // DB trigger (P4012/23514) or state guard rejects it with 409 DEPOSIT_CHANGED
              // and leaves zero corrupt financial state committed.
              expect({ status: response.status, body: await response.json() })
                .toEqual({ status: 409, body: { code: 'DEPOSIT_CHANGED' } })
              expect(Number(row.collected)).toBe(2)
              expect(Number(row[manifestEntry.columnName])).toBe(0.5)
              expect(Number(row.refund_reserved)).toBe(0)
              expect(Number(row.applied) + Number(row.refunded) + Number(row.credited) + Number(row.refund_reserved))
                .toBeLessThanOrEqual(Number(row.collected))
            }
          } finally {
            spy.mockRestore()
          }

          // Phase B: after controls reset and spy restored, real un-mutated writer
          // rereads post-wait committed state (free=1.500), rejects 1.501, and accepts 1.500.
          resetDepositCapControls()
          expect(getActiveDepositCapMutation()).toBeNull()
          if (deduction === 'reserved') {
            const overClaim = await runConcurrentCheckout(pool, await seedHeldDeposit(pool), {
              bill: '0.000',
              excess: { method: 'cash', amount: '1.501' },
              commit: false,
            })
            expect(overClaim.refusal).toBeInstanceOf(Error)
            expect((overClaim.refusal as Error).message).toBe('DEPOSIT_EXCESS_CHANGED')
            expect(overClaim.row).toEqual({
              collected: '2.000', applied: '0.000', refunded: '0.000', credited: '0.000', refund_reserved: '0.500',
            })
            expect(overClaim.state).toBe('refund_due')

            const clamped = await runConcurrentCheckout(pool, await seedHeldDeposit(pool), {
              bill: '1.501',
              commit: false,
            })
            expect(clamped.refusal).toBeNull()
            expect(clamped.context?.plan.applied).toBe(BigInt(1500))
            expect(clamped.context?.plan.due).toBe(BigInt(1))
            expect(clamped.row).toEqual({
              collected: '2.000', applied: '0.000', refunded: '0.000', credited: '0.000', refund_reserved: '0.500',
            })
            expect(clamped.state).toBe('refund_due')

            const accepted = await runConcurrentCheckout(pool, await seedHeldDeposit(pool), {
              bill: '1.500',
              commit: true,
            })
            expect(accepted.refusal).toBeNull()
            expect(accepted.context?.plan.applied).toBe(BigInt(1500))
            expect(accepted.context?.plan.due).toBe(BigInt(0))
            expect(accepted.row).toEqual({
              collected: '2.000', applied: '1.500', refunded: '0.000', credited: '0.000', refund_reserved: '0.500',
            })
            expect(accepted.state).toBe('refund_due')
            expect(depositBalance({
              collected: BigInt(2000),
              applied: BigInt(1500),
              refunded: BigInt(0),
              credited: BigInt(0),
              refundReserved: BigInt(500),
            }).free).toBe(BigInt(0))
          } else {
            const rejectReason = `Cap decrease ${deduction} reject`
            const rejectFixture = await seedHeldDeposit(pool)
            const rejectApproval = await issueDecreaseApproval(pool, rejectFixture, '1.501', rejectReason)
            const rejected = await runConcurrentDecrease(pool, rejectFixture, deduction, '1.501', rejectApproval, rejectReason)
            expect({ status: rejected.response.status, body: await rejected.response.json() })
              .toEqual({ status: 422, body: { code: 'DEPOSIT_REMAINING_CAP' } })
            expect(Number(rejected.row.refund_reserved)).toBe(0)
            expect(Number(rejected.row[manifestEntry.columnName])).toBe(0.5)
            expect(Number(rejected.row.applied) + Number(rejected.row.refunded) + Number(rejected.row.credited)
              + Number(rejected.row.refund_reserved)).toBeLessThanOrEqual(Number(rejected.row.collected))

            const acceptFixture = await seedHeldDeposit(pool)
            const acceptReason = `Cap decrease ${deduction} accept`
            const acceptApproval = await issueDecreaseApproval(pool, acceptFixture, '1.500', acceptReason)
            const accepted = await runConcurrentDecrease(pool, acceptFixture, deduction, '1.500', acceptApproval, acceptReason)
            expect(accepted.response.status).toBe(200)
            expect(accepted.state).toBe('refund_due')
            expect(Number(accepted.row.collected)).toBe(2)
            expect(Number(accepted.row[manifestEntry.columnName])).toBe(0.5)
            expect(Number(accepted.row.refund_reserved)).toBe(1.5)
            expect(Number(accepted.row.applied) + Number(accepted.row.refunded) + Number(accepted.row.credited)
              + Number(accepted.row.refund_reserved)).toBe(2)
            const excess = depositBalance({
              collected: BigInt(Math.round(Number(accepted.row.collected) * 1000)),
              applied: BigInt(Math.round(Number(accepted.row.applied) * 1000)),
              refunded: BigInt(Math.round(Number(accepted.row.refunded) * 1000)),
              credited: BigInt(Math.round(Number(accepted.row.credited) * 1000)),
              refundReserved: BigInt(Math.round(Number(accepted.row.refund_reserved) * 1000)),
            })
            expect(excess.free).toBe(BigInt(0))
          }
        })
      })
      expect(getActiveDepositCapMutation()).toBeNull()
    },
    120_000,
  )
})
