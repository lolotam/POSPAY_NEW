/** @jest-environment node */
import { fixture, request } from '@/lib/attendance/test-support/routes'
import { authWithCompany } from '@/lib/auth'
import { POST as create } from '../payroll-runs/route'
import { POST as processRun } from '../payroll-runs/[id]/process/route'
import { POST as cancel } from '../payroll-runs/[id]/cancel/route'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

beforeAll(async () => {
  const { pg, a, b } = fixture
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...a.session(a.owner).user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  await pg.query(`INSERT INTO payroll_runs(tenant_id,run_no,payroll_year,payroll_month,status)
    VALUES ($1,'Closed',2026,12,'completed'), ($2,'Elsewhere',2026,11,'processing')`, [a.tenantId, b.tenantId])
})

async function run(month: number, name: string) {
  const { pg, a } = fixture
  const { rows: [row] } = await pg.query<{ id: string }>(`INSERT INTO payroll_runs
    (tenant_id,run_no,payroll_year,payroll_month,status) VALUES ($1,$2,2026,$3,'draft') RETURNING id`,
  [a.tenantId, name, month])
  return { params: Promise.resolve({ id: row.id }) }
}

async function snapshot(month: number) {
  const { pg, a } = fixture
  return (await pg.query('SELECT * FROM payroll_runs WHERE tenant_id=$1 AND payroll_month=$2 ORDER BY id',
    [a.tenantId, month])).rows
}

async function protectedResponse(response: Response | undefined) {
  if (!response) throw new Error('Payroll handler returned no response')
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: 'PERIOD_PROTECTED' })
}

test('create refuses a closed month and permits the same operation in a month closed only elsewhere', async () => {
  const save = (payrollMonth: number) => create(request('POST', {
    payrollMonth, payrollYear: 2026, departments: ['Support'],
  }))
  const before = await snapshot(12)
  await protectedResponse(await save(12))
  expect(await snapshot(12)).toEqual(before)
  expect((await save(11)).status).toBe(200)
  expect(await snapshot(11)).toContainEqual(expect.objectContaining({ status: 'draft' }))
})

test.each(['process', 'cancel'] as const)('%s refuses a closed month, without changing the draft, and permits an open month', async action => {
  const send = action === 'process' ? processRun : cancel
  const body = { cancellationReason: 'Approved payroll reversal' }
  const closed = await run(12, action + '-blocked')
  const before = await snapshot(12)
  await protectedResponse(await send(request('POST', body), closed))
  expect(await snapshot(12)).toEqual(before)
  const month = action === 'process' ? 10 : 9
  const open = await run(month, action + '-open')
  expect((await send(request('POST', body), open))?.status).toBe(200)
  expect(await snapshot(month)).toEqual([expect.objectContaining({
    status: action === 'process' ? 'completed' : 'cancelled',
  })])
})

test('a paid slip prevents reversal even for its own run', async () => {
  const { pg, a } = fixture
  const target = await run(8, 'paid')
  const { id } = await target.params
  await pg.query(`INSERT INTO salary_slips(tenant_id,user_id,employee_profile_id,payroll_run_id,slip_no,
    employee_name,payroll_year,payroll_month,start_date,end_date,base_salary,paid_at)
    SELECT tenant_id,user_id,id,$3,'Paid','Employee',2026,8,'2026-08-01','2026-08-31',0,now()
    FROM employee_profiles WHERE tenant_id=$1 AND user_id=$2`, [a.tenantId, a.employee, id])
  await protectedResponse(await cancel(request('POST', { cancellationReason: 'Not reversed yet' }), target))
  expect(await snapshot(8)).toEqual([expect.objectContaining({ status: 'draft' })])
})
