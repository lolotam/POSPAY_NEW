/** @jest-environment node */
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { interval, signingFixture } from '@/lib/attendance/test-support/fixtures'
import { signToken } from '@/lib/attendance/token'
import { validatePunch } from '@/lib/attendance/punch-policy'
import { reading } from '@/lib/attendance/test-support/attendance-controls'
import { authWithCompany } from '@/lib/auth'
jest.mock('server-only', () => ({}), { virtual: true })

jest.mock('@/lib/auth', () => ({ authWithCompany:jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
jest.mock('@/lib/attendance/punch-policy', () => ({
  ...jest.requireActual('@/lib/attendance/punch-policy'),validatePunch:jest.fn(),
}))
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  Object.assign(process.env,signingFixture())
  for (const c of [f.a,f.b]) await f.pg.query(`insert into attendance_qr_settings
    (tenant_id,branch_id,rotation_seconds,current_window_start,current_window_seconds)
    values ($1,$2,null,clock_timestamp(),30),($1,null,30,null,null)`,
  [c.tenantId,c.branchId])
})

test.each([
  ['qr', 'clock_in'], ['qr', 'clock_out'],
  ['manual', 'clock_in'], ['manual', 'clock_out'],
] as const)('refused %s %s leaves both tenants unchanged', async (source, action) => {
  const manual = source === 'manual'
  const path = manual ? 'manager-correction':'clock'
  const { POST } = await import('../attendance/' + path + '/route')
  const snapshot = async () => {
    const data = []
    for (const c of [f.a,f.b]) for (const table of ['attendance_records','attendance_window_consumptions','activity_logs']) {
      data.push((await f.pg.query('select * from ' + table + ' where tenant_id=$1 order by id',[c.tenantId])).rows)
    }
    return data
  }
  for (const c of [f.a,f.b]) {
    const actorId = manual ? c.manager:c.employee
    const subjectId = c.employee
    const branchId = c.branchId
    jest.mocked(authWithCompany).mockResolvedValue(c.session(actorId) as Awaited<ReturnType<typeof authWithCompany>>)
    const expectedAttendanceId = action === 'clock_out' ? await interval(f.pg,c):undefined
    const start = Date.parse('2026-12-12T20:05:00Z') / 1000
    const payload = manual ? { employeeUserId:subjectId,reason:'Forgot to scan' } : {
      reading: reading(),
      token:signToken({ tenantId:c.tenantId,branchId,windowStart:start,windowEnd:start+30,windowSeconds:30 }),
    }
    const before = await snapshot()
    const refusal = { ok:false as const,code:'BRANCH_FORBIDDEN',status:403 }
    jest.mocked(validatePunch).mockReset().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: true })
      .mockResolvedValue(refusal)
    const response = await POST(new NextRequest('https://example.test/api/attendance/' + path,{
      method:'POST',headers:{ 'Content-Type':'application/json','Idempotency-Key':randomUUID() },
      body:JSON.stringify({ action,branchId,expectedAttendanceId,...payload }),
    }))
    expect(validatePunch).toHaveBeenCalledWith(expect.objectContaining({ actorId,subjectId,branchId,action,source }))
    const calls = jest.mocked(validatePunch).mock.calls.map(([ctx]) => ctx)
    expect(calls.map(ctx => ctx.stage)).toEqual(['admit', 'authorize', 'write'])
    expect(calls.filter(ctx => 'reading' in ctx)).toEqual(manual ? [] : [
      expect.objectContaining({ source, action, stage: 'write', reading: reading() }),
    ])
    expect(response.status).toBe(refusal.status)
    expect(await response.json()).toMatchObject({ code:refusal.code })
    expect(await snapshot()).toEqual(before)
    if (expectedAttendanceId) await f.pg.query('delete from attendance_records where tenant_id=$1 and id=$2',[c.tenantId,expectedAttendanceId])
  }
})
