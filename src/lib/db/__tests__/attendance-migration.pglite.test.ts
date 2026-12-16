/** @jest-environment node */
import { applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture('0170_salon_qr_attendance') }, 120000)
afterAll(async () => { await f?.pg.close() })

test('0170 applies in the startup transaction after the baseline', async () => {
  const pg = await createMigratedPglite({ until: '0168_branch_kitchen_output' })
  try {
    await applyPendingMigrations(pg, '0168_branch_kitchen_output')
    expect((await pg.query("SELECT to_regclass('attendance_records') AS name")).rows).toEqual([{ name: 'attendance_records' }])
  } finally { await pg.close() }
}, 120000)

test('existing timezone definitions remain intact', async () => {
  expect((await f.pg.query(`select table_name,data_type,is_nullable,character_maximum_length,column_default
    from information_schema.columns where column_name='timezone' and table_name in ('branches','tenants')
    order by table_name`)).rows).toEqual([
    { table_name: 'branches', data_type: 'text', is_nullable: 'YES', character_maximum_length: null, column_default: null },
    { table_name: 'tenants', data_type: 'character varying', is_nullable: 'NO', character_maximum_length: 50,
      column_default: expect.stringContaining('Asia/Kuwait') },
  ])
})

test.each([
  ['attendance_records', 14, 3, 'clock_out_at clock_out_local_date clock_out_local_time clock_out_offset_minutes clock_out_timezone',
    'attendance_records_one_open attendance_records_person_history attendance_records_branch'],
  ['attendance_window_consumptions', 16, 5, 'reason signing_key_id token_version',
    'attendance_consumptions_once attendance_consumptions_endpoint attendance_consumptions_latest attendance_consumptions_branch attendance_consumptions_recorder'],
  ['attendance_qr_settings', 8, 3, 'branch_id current_window_seconds current_window_start rotation_seconds updated_by',
    'attendance_qr_settings_tenant attendance_qr_settings_branch attendance_qr_settings_actor'],
  ['attendance_rate_limits', 5, 2, '', 'attendance_rate_limits_pkey'],
] as const)('%s catalog', async (table, count, fk, nullable, indexes) => {
  const { rows } = await f.pg.query<{ column_name: string; is_nullable: string; column_default: string }>(
    'select * from information_schema.columns where table_name=$1 order by column_name', [table])
  expect(rows).toHaveLength(count)
  expect(rows.filter(r => r.is_nullable === 'YES').map(r => r.column_name).join(' ')).toBe(nullable)
  for (const r of rows) {
    if (r.column_name === 'id') expect(r.column_default).toContain('gen_random_uuid')
    if (r.column_name === 'attempts') expect(r.column_default).toBe('1')
    if (r.column_name === 'updated_at') expect(r.column_default).toContain('now()')
  }
  const keys = await f.pg.query("select pg_get_constraintdef(oid) as def from pg_constraint where conrelid=$1::regclass and contype='f'", [table])
  expect(keys.rows).toHaveLength(fk)
  for (const key of keys.rows) expect(key).toMatchObject({ def: expect.stringContaining('FOREIGN KEY (tenant_id') })
  const names = await f.pg.query<{ indexname: string }>('select indexname from pg_indexes where tablename=$1', [table])
  expect(names.rows.map(r => r.indexname)).toEqual(expect.arrayContaining(indexes.split(' ')))
})

test('one open per employee, coherent closure, valid chronology and offsets', async () => {
  const { pg, a } = f
  const id = await interval(pg, a)
  await expect(interval(pg, a)).rejects.toMatchObject({ code: '23505' })
  for (const change of ["clock_out_at=now()", "clock_in_timezone=' '", 'clock_in_offset_minutes=841',
    "clock_out_at=clock_in_at-interval '1 day',clock_out_local_date=current_date,clock_out_local_time=localtime,clock_out_timezone='UTC',clock_out_offset_minutes=0"]) {
    await expect(pg.query('update attendance_records set ' + change + ' where tenant_id=$1 and id=$2',
      [a.tenantId, id])).rejects.toMatchObject({ code: '23514' })
  }
})

test('settings pairs, tenant defaults and counter checks', async () => {
  const { pg, a } = f
  for (const pair of [[null,null,null,null], [a.branchId,15,null,null], [null,30,'2026-01-01 00:00Z',30],
    [a.branchId,30,null,30], [a.branchId,null,'2026-01-01 00:00:00.1Z',30]]) {
    await expect(pg.query(`insert into attendance_qr_settings
      (tenant_id,branch_id,rotation_seconds,current_window_start,current_window_seconds) values ($1,$2,$3,$4,$5)`,
    [a.tenantId,...pair])).rejects.toMatchObject({ code: '23514' })
  }
  for (const args of [['other',1],['attendance-issue',0]]) {
    await expect(pg.query('insert into attendance_rate_limits values ($1,$2,$3,now(),$4)',
      [a.tenantId,a.employee,...args])).rejects.toMatchObject({ code: '23514' })
  }
})

test('source evidence is null-safe, trimmed and measured in Unicode code points', async () => {
  const { pg, b } = f
  const id = await interval(pg, b, true)
  for (const bad of [{ signing_key_id: null }, { token_version: null }, { signing_key_id: ' ' }, { token_version: 2 },
    { source: 'unknown' }, { action: 'other' }, { reason: 'manual' }, { recorded_by: b.manager },
    { window_seconds: 20 }, { window_seconds: 60 }, { occurred_at: '2026-12-11 22:00Z' },
    { recorded_at: '2026-12-11 23:00:30Z', occurred_at: '2026-12-11 23:00:30Z' }]) {
    await expect(evidence(pg,b,id,false,bad)).rejects.toMatchObject({ code: '23514' })
  }
  for (const bad of [{ recorded_by: b.employee }, { token_version: 1 }, { signing_key_id: 'first' },
    { occurred_at: '2026-12-12 00:06Z' }, { recorded_at: '2026-12-12 00:05:30Z' },
    ...[null,'',' ','\u00a0x','x\ufeff','\r\nx','x\u3000','😀'.repeat(501)].map(reason => ({ reason }))]) {
    await expect(evidence(pg,b,id,true,bad)).rejects.toMatchObject({ code: '23514' })
  }
  await evidence(pg,b,id,false)
  await expect(evidence(pg,b,id,true,{ window_start: '2026-12-11 23:00Z', window_end: '2026-12-11 23:00:30Z',
    recorded_at: '2026-12-11 23:00Z', occurred_at: '2026-12-11 23:00Z' }))
    .rejects.toMatchObject({ code: '23505', constraint: 'attendance_consumptions_once' })
  await evidence(pg,b,id,true,{ reason: '😀'.repeat(500) })
  await expect(evidence(pg,b,id,true,{ window_start: '2026-12-12 00:06Z', window_end: '2026-12-12 00:06:30Z',
    recorded_at: '2026-12-12 00:06Z' })).rejects.toMatchObject({ constraint: 'attendance_consumptions_endpoint' })
})
