/** @jest-environment node */
import { fixture, request } from '@/lib/attendance/test-support/routes'
import { authWithCompany } from '@/lib/auth'
import { POST as create } from '../payroll-runs/route'
import { POST as processRun } from '../payroll-runs/[id]/process/route'
import { POST as cancel } from '../payroll-runs/[id]/cancel/route'
import { POST as createSlip } from '../salary-slips/route'
import { PUT as editSlip } from '../salary-slips/[id]/route'
import { POST as submitSlip } from '../salary-slips/[id]/submit/route'
import { POST as cancelSlip } from '../salary-slips/[id]/cancel/route'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const target = (id: string) => ({ params: Promise.resolve({ id }) })
const reversal = () => request('POST', { cancellationReason: 'Approved payroll reversal' })
const period = (payrollMonth: number) => ({ payrollYear: 2026, payrollMonth })
let employeeProfileId: string

beforeAll(async () => {
  const { pg, a } = fixture
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...a.session(a.owner).user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const { rows } = await pg.query<{ id: string; user_id: string }>(`UPDATE employee_profiles
    SET department='Support' WHERE tenant_id=$1 AND user_id IN ($2,$3) RETURNING id,user_id`,
  [a.tenantId, a.employee, a.colleague])
  employeeProfileId = rows.find(row => row.user_id === a.employee)!.id
})

async function ok(response: Response | undefined) {
  expect(response?.status).toBe(200)
  return response!.json()
}

async function run(month: number, name: string, status = 'draft') {
  const { pg, a } = fixture
  const { rows: [row] } = await pg.query<{ id: string }>(`INSERT INTO payroll_runs
    (tenant_id,run_no,payroll_year,payroll_month,status) VALUES ($1,$2,2026,$3,$4) RETURNING id`,
  [a.tenantId, name, month, status])
  return row.id
}

async function statuses(month: number) {
  const { pg, a } = fixture
  return (await pg.query('SELECT id,status FROM payroll_runs WHERE tenant_id=$1 AND payroll_month=$2 ORDER BY run_no',
    [a.tenantId, month])).rows
}

const createRun = (month: number) => create(request('POST', { ...period(month), departments: ['Support'] }))
const individual = (month: number) => createSlip(request('POST', { ...period(month), employeeProfileId }))

test('two completed runs in one month can each be cancelled', async () => {
  const first = await run(12, 'A', 'completed')
  const second = await run(12, 'B', 'completed')
  await ok(await cancel(reversal(), target(first)))
  expect(await statuses(12)).toEqual([{ id: first, status: 'cancelled' }, { id: second, status: 'completed' }])
  await ok(await cancel(reversal(), target(second)))
  expect(await statuses(12)).toEqual([{ id: first, status: 'cancelled' }, { id: second, status: 'cancelled' }])
})

test('a draft alongside a completed run can be processed and cancelled or cancelled directly', async () => {
  const closed = await run(11, 'C', 'completed')
  const draft = await run(11, 'D')
  const other = await run(11, 'E')
  await ok(await cancel(reversal(), target(other)))
  expect(await ok(await processRun(request('POST'), target(draft)))).toMatchObject({ status: 'completed' })
  await ok(await cancel(reversal(), target(draft)))
  expect(await statuses(11)).toEqual([
    { id: closed, status: 'completed' }, { id: draft, status: 'cancelled' }, { id: other, status: 'cancelled' },
  ])
})

test('processing a run submits only drafts and preserves an individually submitted slip', async () => {
  const { pg, a } = fixture
  const { id } = await ok(await createRun(10))
  const slips = () => pg.query<{ id: string; status: string; submitted_at: Date }>(
    'SELECT id,status,submitted_at FROM salary_slips WHERE tenant_id=$1 AND payroll_run_id=$2 ORDER BY id', [a.tenantId, id])
  const { rows: [first] } = await slips()
  await ok(await submitSlip(request('POST'), target(first.id)))
  const { rows: [submitted] } = await slips()
  expect(await ok(await processRun(request('POST'), target(id)))).toMatchObject({ status: 'completed', submittedSlips: 1 })
  expect((await slips()).rows).toEqual([submitted, expect.objectContaining({ status: 'submitted' })])
})

test('run creation skips employees with existing slips and includes the remaining employees', async () => {
  const { pg, a } = fixture
  const existing = await ok(await individual(9))
  await ok(await submitSlip(request('POST'), target(existing.id)))
  const created = await ok(await createRun(9))
  expect(created).toMatchObject({ status: 'draft', totalEmployees: 1 })
  expect((await pg.query(`SELECT id,user_id,payroll_run_id,status FROM salary_slips
    WHERE tenant_id=$1 AND payroll_month=9 ORDER BY payroll_run_id NULLS FIRST`, [a.tenantId])).rows).toEqual([
    { id: existing.id, user_id: a.employee, payroll_run_id: null, status: 'submitted' },
    { id: expect.any(String), user_id: a.colleague, payroll_run_id: created.id, status: 'draft' },
  ])
})

// The tenant wrapper finishes setup with SET LOCAL ROLE. Inspect the live transaction
// immediately after the handler's first statement, before any subsequent query.
async function barrierFirst(send: () => Promise<Response | undefined>) {
  const { pg, pool, a } = fixture
  const client = await pool.connect()
  const query = client.query.bind(client)
  let first = false
  const observations: unknown[] = []
  const observer = jest.spyOn(client, 'query').mockImplementation(async (statement, values) => {
    const result = await query(statement, values)
    // A scope-only preflight commits without executing a handler statement.
    const text = typeof statement === 'string' ? statement : statement.text
    if (first && text.toLowerCase() !== 'commit') {
      const locks = await pg.query(`SELECT mode FROM pg_locks, (SELECT hashtextextended($1, 0) AS key) k
        WHERE locktype='advisory' AND granted AND pid=pg_backend_pid() AND objsubid=1
          AND classid::bigint = (k.key >> 32 & 4294967295) AND objid::bigint = (k.key & 4294967295)`,
      ['attendance-payroll:' + a.tenantId])
      observations.push(locks.rows)
    }
    first = statement === 'SET LOCAL ROLE app_user'
    return result
  })
  try {
    const response = await send()
    expect(observations).toEqual([[{ mode: 'ExclusiveLock' }]])
    return await ok(response)
  } finally {
    observer.mockRestore()
  }
}

test('payroll run create, process and cancel each take the exclusive tenant barrier first', async () => {
  const { id } = await barrierFirst(() => createRun(8))
  await barrierFirst(() => processRun(request('POST'), target(id)))
  await barrierFirst(() => cancel(reversal(), target(id)))
})

test('salary slip create, edit, submit and cancel each take the exclusive tenant barrier first', async () => {
  const { id } = await barrierFirst(() => individual(7))
  await barrierFirst(() => editSlip(request('PUT', { paymentDays: 28 }), target(id)))
  await barrierFirst(() => submitSlip(request('POST'), target(id)))
  await barrierFirst(() => cancelSlip(reversal(), target(id)))
})
