/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { depositRouteError } from '../deposits/route-error'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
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
 * (drizzle/0181_service_deposits.sql, the trigger of the projection of the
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
 * A client whose COMMIT waits for the test: the call that wins the race keeps
 * the advisory key of the deposit until the test opens the gate.
 */
function gatedClient(client: PoolClient, atCommit: () => void, gate: Promise<void>): PoolClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === 'query') {
        return async (text: unknown, ...rest: unknown[]) => {
          const statement = typeof text === 'string' ? text : (text as { text?: string } | null)?.text ?? ''
          if (/^\s*commit/i.test(statement)) { atCommit(); await gate }
          const query = target.query.bind(target) as unknown as (...args: unknown[]) => unknown
          return query(text, ...rest)
        }
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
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
        reason: 'The customer asks for 0.500 of the deposit back' }),
    }),
    { params: Promise.resolve({ id: appointmentId }) })
}

const url = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = url === undefined ? describe.skip : describe

run('the cap of the money of a deposit', () => {
  it('refuses the write that promises the money of the customer twice', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501')
      const writer = await pool.connect()
      try {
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
      } finally {
        await writer.query('ROLLBACK').catch(() => {})
        writer.release()
      }
    })
  }, 120_000)

  it('answers the API call that asks for 0.500 more with the mapped conflict', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501', { status: 'arrived' })
      const winner = await pool.connect()
      const loser = await pool.connect()
      const observer = await pool.connect()
      let open!: () => void
      let committed!: () => void
      const gate = new Promise<void>(resolve => { open = resolve })
      const atCommit = new Promise<void>(resolve => { committed = resolve })
      const { rows: [pid] } = await winner.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      mockClients.push(gatedClient(winner, committed, gate), loser)
      mockSession = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
      try {
        // The salon takes the money of its request of 1.501 through the route of
        // the selection. The call keeps the advisory key of the deposit until
        // the test opens the gate.
        const salon = selectCall(f.appointmentId, f.refundId)
        await atCommit
        // The competing write of 0.500: another terminal asks for 0.500 more
        // while the first call still holds the key of the deposit.
        let competitor: Promise<Response> | undefined
        await observeDepositAdvisoryWait(pid.pid, loser, observer, () => {
          competitor = adjustCall(f.appointmentId)
          return competitor
        }, async () => { open() })
        // The salon won the money of the deposit: its request of 1.501 fits.
        const answer = await salon
        expect(answer.status).toBe(200)
        // The write that lost is refused with the mapped conflict: never a 500,
        // and never a 200 for the write that lost.
        const lost = await competitor!
        expect(lost.status).toBe(409)
        expect(await lost.json()).toEqual({ code: 'DEPOSIT_CHANGED' })
        // The row of the deposit never carries more than the money it collected.
        const { rows: [row] } = await observer.query<DepositTotals>(
          'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1', [f.depositId])
        expect(Number(row.collected)).toBe(2)
        expect(Number(row.applied) + Number(row.refunded) + Number(row.credited) + Number(row.refund_reserved))
          .toBeLessThanOrEqual(Number(row.collected))
        expect(Number(row.refund_reserved)).toBe(1.501)
      } finally {
        mockClients = []
        mockSession = null
        await Promise.all([winner, loser, observer].map(async client => {
          await client.query('ROLLBACK').catch(() => {})
          client.release()
        }))
      }
    })
  }, 120_000)

  it('answers the second selection of the same request with the mapped conflict', async () => {
    await withDepositPgDatabase(url!, async pool => {
      const f = await seedPgRefund(pool, '1.501')
      const winner = await pool.connect()
      const loser = await pool.connect()
      const observer = await pool.connect()
      let open!: () => void
      let committed!: () => void
      const gate = new Promise<void>(resolve => { open = resolve })
      const atCommit = new Promise<void>(resolve => { committed = resolve })
      const { rows: [pid] } = await winner.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      mockClients.push(gatedClient(winner, committed, gate), loser)
      mockSession = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
      try {
        const salon = selectCall(f.appointmentId, f.refundId)
        await atCommit
        // The other terminal of the salon asks for the same money of the
        // deposit while the first call still holds the key of the deposit.
        let competitor: Promise<Response> | undefined
        await observeDepositAdvisoryWait(pid.pid, loser, observer, () => {
          competitor = selectCall(f.appointmentId, f.refundId)
          return competitor
        }, async () => { open() })
        const answer = await salon
        expect(answer.status).toBe(200)
        // The write that lost is refused with the mapped conflict of the
        // selection: the money of the deposit is promised once.
        const lost = await competitor!
        expect(lost.status).toBe(409)
        expect(await lost.json()).toEqual({ code: 'DEPOSIT_REFUND_CHANGED' })
        // The row of the deposit never carries more than the money it collected.
        const { rows: [row] } = await observer.query<DepositTotals>(
          'SELECT collected, applied, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1', [f.depositId])
        expect(Number(row.applied) + Number(row.refunded) + Number(row.credited) + Number(row.refund_reserved))
          .toBeLessThanOrEqual(Number(row.collected))
        expect(Number(row.refund_reserved)).toBe(1.501)
      } finally {
        mockClients = []
        mockSession = null
        await Promise.all([winner, loser, observer].map(async client => {
          await client.query('ROLLBACK').catch(() => {})
          client.release()
        }))
      }
    })
  }, 120_000)
})
