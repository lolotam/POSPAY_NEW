/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { depositRouteError } from '../deposits/route-error'
import { observeDepositAdvisoryWait, preservingFailure, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
import { seedPgRefund } from '../test-support/service-deposit-refund-postgres'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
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

function adjustCall(appointmentId: string) {
  return adjustDeposit(
    new Request(`http://salon.test/api/service-appointments/${appointmentId}/deposit/adjust`, {
      method: 'POST',
      headers: { 'Idempotency-Key': randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'decrease', expectedVersion: 1, amount: '0.500',
        reason: 'The customer asks for 0.500 of the deposit back', approvalId: randomUUID() }),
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

const url = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = url === undefined ? describe.skip : describe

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
})
