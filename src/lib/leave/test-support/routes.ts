import { randomUUID } from 'node:crypto'
import { authWithCompany } from '@/lib/auth'
import { POST as preview } from '@/app/api/my/leave/preview/route'
import { POST as submit } from '@/app/api/my/leave/route'
import type { LeaveFixture } from './leave-overtime'

export const range = '?from=2025-01-01&to=2028-12-31'
export function request(body?: unknown, key: string = randomUUID(), query = '') {
  return new Request('http://localhost/' + query, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
  })
}
export const path = (id: string) => ({ params: Promise.resolve({ id }) })
export function login(f: LeaveFixture, id = f.a.employee, c = f.a) {
  jest.mocked(authWithCompany).mockResolvedValue(c.session(id) as Awaited<ReturnType<typeof authWithCompany>>)
}
export async function opening(f: LeaveFixture, user = f.a.employee, year = 2026, days = 5, typeId: string = randomUUID(), paid = true) {
  const { a, pg } = f
  await pg.query('insert into leave_types(tenant_id,id,name,paid,created_by) values ($1,$2,$3,$4,$5) on conflict do nothing',
    [a.tenantId, typeId, typeId, paid, a.owner])
  await pg.query(`insert into leave_allowances(tenant_id,user_id,type_id,calendar_year,opening_days,created_by)
    values ($1,$2,$3,$4,$5,$6)`, [a.tenantId, user, typeId, year, days, a.owner])
  return typeId
}
export function intent(f: LeaveFixture, typeId: string, startDate = '2026-12-26', endDate = startDate, branchId = f.a.branchId) {
  return { typeId, branchId, startDate, endDate, reason: ' private ' }
}
export async function reviewed(input: ReturnType<typeof intent>) {
  const result = await preview(request(input))
  expect(result.status).toBe(200)
  return { ...input, previewRevision: (await result.json()).previewRevision }
}
export async function pending(f: LeaveFixture, input: ReturnType<typeof intent>, user = f.a.employee) {
  login(f, user)
  const result = await submit(request(await reviewed(input)))
  expect(result.status).toBe(200)
  return (await result.json()).id as string
}
export async function protect(f: LeaveFixture, month = 12, year = 2026, users = [f.a.employee]) {
  const { pg, a } = f
  const run = randomUUID()
  await pg.query(`insert into payroll_runs(tenant_id,id,run_no,payroll_year,payroll_month,status,departments,processed_at)
    values ($1,$2,$3,$4,$5,'processing','["selected"]','2026-12-25')`, [a.tenantId, run, randomUUID(), year, month])
  for (const user of users) {
    const result = await pg.query(`insert into salary_slips(tenant_id,user_id,employee_profile_id,slip_no,employee_name,
      payroll_run_id,payroll_year,payroll_month,start_date,end_date,base_salary)
      select tenant_id,user_id,id,$3,'Test',$4,$5,$6,make_date($5,$6,1),make_date($5,$6,25),0
      from employee_profiles where tenant_id=$1 and user_id=$2 returning user_id`,
    [a.tenantId, user, randomUUID(), run, year, month])
    expect(result.rows).toEqual([{ user_id: user }])
  }
  return run
}
export async function transfer(f: LeaveFixture, user: string, branch: string) {
  await f.pg.query('update user_scopes set branch_id=$3 where tenant_id=$1 and user_id=$2', [f.a.tenantId, user, branch])
}
export async function refused(result: Response, status: number, code?: string) {
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  expect(result.status).toBe(status)
  if (code) expect(await result.json()).toMatchObject({ code })
}
