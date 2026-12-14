/** @jest-environment node */
import { admitAttendance } from '../rate-limit'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })
import { withTenantTransaction } from '@/lib/db/tenant-context'
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
beforeAll(() => { process.env.DATABASE_APP_ROLE = 'app_user' })

test.each([
  ['attendance-issue',20],['attendance-scan',12],['attendance-settings',10],['attendance-correction',10],
] as const)('%s independent fixed period and retained refusals', async (category,max) => {
  const { pg,a,b,setTime } = f
  await setTime('2026-12-12T20:00:00Z')
  const attempt = () => admitAttendance(a.session(a.manager),category)
  for (let i=0;i<max;i++) expect((await attempt()).ok).toBe(true)
  expect(await attempt()).toMatchObject({ ok:false, code:'RATE_LIMITED', status:429, headers:{ 'Retry-After':'60' } })
  await setTime('2026-12-12T20:00:59.999Z')
  expect(await attempt()).toMatchObject({ headers:{ 'Retry-After':'1' } })
  expect((await admitAttendance(a.session(a.activityManager),category)).ok).toBe(true)
  expect((await admitAttendance(b.session(b.manager),category)).ok).toBe(true)
  await expect(withTenantTransaction(a.session(),async () => { throw new Error('rollback') })).rejects.toThrow('rollback')
  expect((await pg.query('select attempts from attendance_rate_limits where tenant_id=$1 and user_id=$2 and category=$3',
    [a.tenantId,a.manager,category])).rows).toEqual([{ attempts:max+2 }])
  await setTime('2026-12-12T20:01:00Z')
  expect((await attempt()).ok).toBe(true)
})

test('counter errors never admit and inactive actors cannot be charged', async () => {
  const { a,pg } = f
  expect((await admitAttendance(a.session(a.inactive),'attendance-scan')).ok).toBe(false)
  await pg.exec('revoke insert on attendance_rate_limits from app_user')
  expect(await admitAttendance(a.session(),'attendance-scan')).toMatchObject({ ok:false,status:503,code:'SERVICE_UNAVAILABLE' })
})
