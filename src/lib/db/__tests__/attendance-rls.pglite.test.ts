/** @jest-environment node */
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })

const tables = ['attendance_records','attendance_window_consumptions','attendance_qr_settings','attendance_rate_limits']

test('force standard policies and keep platform counter grants closed', async () => {
  const result = await f.pg.query(`select c.relname, c.relrowsecurity, c.relforcerowsecurity, p.policyname,
    p.qual, p.with_check, p.permissive from pg_class c join pg_policies p on c.relname=p.tablename
    where c.relname=any($1)`, [tables])
  expect(result.rows).toHaveLength(4)
  for (const row of result.rows) expect(row).toMatchObject({
    relrowsecurity: true, relforcerowsecurity: true, policyname: 'tenant_isolation_policy',
    permissive: 'PERMISSIVE', qual: expect.stringContaining('app.tenant_id'), with_check: expect.stringContaining('app.tenant_id'),
  })
  for (const table of [...tables,'rate_limit_attempts']) {
    const denied = table === 'rate_limit_attempts' ? 'INSERT, UPDATE, DELETE' : 'DELETE, TRUNCATE, REFERENCES, TRIGGER'
    expect((await f.pg.query("select has_table_privilege('app_user',$1,$2) as allowed", [table,denied])).rows).toEqual([{ allowed: false }])
  }
})

test('missing context and two tenant reads/writes under app_user', async () => {
  const { pg, a, b } = f
  await pg.exec('SET ROLE app_user')
  try {
    for (const table of tables) expect((await pg.query('select * from ' + table)).rows).toHaveLength(0)
    await expect(interval(pg,a)).rejects.toMatchObject({ code: '42501' })
    for (const [c, other] of [[a,b],[b,a]]) {
      await pg.query("select set_config('app.tenant_id',$1,false)", [c.tenantId])
      const id = await interval(pg,c,true)
      await evidence(pg,c,id,false)
      await pg.query('insert into attendance_qr_settings (tenant_id,rotation_seconds) values ($1,30)',[c.tenantId])
      await pg.query("insert into attendance_rate_limits values ($1,$2,'attendance-scan',now(),1)",[c.tenantId,c.employee])
      for (const table of tables) {
        expect((await pg.query('select tenant_id from ' + table)).rows).toEqual([{ tenant_id: c.tenantId }])
        await expect(pg.query('delete from ' + table + ' where tenant_id=$1',[c.tenantId])).rejects.toMatchObject({ code: '42501' })
      }
      await expect(interval(pg,other)).rejects.toMatchObject({ code: '42501' })
      await expect(pg.query('update attendance_records set clock_in_at=now() where tenant_id=$1',[c.tenantId])).rejects.toMatchObject({ code: '42501' })
      await expect(pg.query('update attendance_window_consumptions set reason=null where tenant_id=$1',[c.tenantId])).rejects.toMatchObject({ code: '42501' })
      for (const change of [{ recorded_by: other.manager },{ user_id: c.colleague },{ branch_id: c.second },{ recorded_by: other.employee }]) {
        await expect(evidence(pg,c,id,true,change)).rejects.toMatchObject({ code: '23503' })
      }
      await evidence(pg,c,id,true)
    }
  } finally { await pg.exec('RESET ROLE') }
})
