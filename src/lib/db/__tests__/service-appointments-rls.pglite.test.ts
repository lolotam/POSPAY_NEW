/** @jest-environment node */
import { createMigratedPglite, applyJournaledMigration, applyPendingMigrations } from '../test-support/replay-migrations'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'

const predecessor = '0177_sales_delivery_fee_charged'
const tables = ['service_appointments', 'service_appointment_lines', 'service_appointment_events', 'service_booking_buffers']

it('preserves existing ACLs and forces tenant RLS with least-privilege column grants', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    const acl = `SELECT n.nspname, c.relname, a.attname, c.relacl::text, a.attacl::text
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','S','p') AND NOT (c.relname = ANY($1::text[]))
      ORDER BY n.nspname, c.relname, a.attname`
    const before = await db.query(acl, [tables])
    // Only the appointments migration: later migrations may legitimately add columns elsewhere.
    await applyPendingMigrations(db, predecessor,
      (tx, tag) => tag === '0178_service_appointments' ? applyJournaledMigration(tx, tag) : Promise.resolve())
    expect((await db.query(acl, [tables])).rows).toEqual(before.rows)
    const { rows } = await db.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        has_table_privilege('app_user', c.oid, 'INSERT') AS can_insert,
        has_table_privilege('app_user', c.oid, 'SELECT') AS can_select,
        has_table_privilege('app_user', c.oid, 'DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER') AS excess,
        p.qual = p.with_check AND p.qual LIKE '%app.tenant_id%' AND p.cmd = 'ALL' AND p.roles = ARRAY['app_user'::name] AS tenant_policy,
        ARRAY(SELECT attname FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0
          AND has_column_privilege('app_user', c.oid, a.attnum, 'UPDATE') ORDER BY attname) AS updates
      FROM pg_class c JOIN pg_policies p ON p.tablename = c.relname AND p.schemaname = 'public'
      WHERE c.relname = ANY($1::text[]) ORDER BY c.relname
    `, [tables])
    expect(rows).toHaveLength(4)
    for (const row of rows) expect(row).toMatchObject({
      relrowsecurity: true, relforcerowsecurity: true, can_insert: true, can_select: true, excess: false, tenant_policy: true,
    })
    expect(rows.map(row => (row as { updates: string[] }).updates)).toEqual([
      [], [], ['blocked_until','branch_id','offset_minutes','scheduled_date','scheduled_time','staff_user_id',
        'starts_at','status','time_zone','updated_at','version'], ['buffer_minutes','updated_at','updated_by','version'],
    ])
  } finally {
    await db.close()
  }
}, 60_000)

it('enforces tenant scope, tenant references, finite bounds and overlap under app_user', async () => {
  const db = await createMigratedPglite()
  try {
    const query = db.query.bind(db)
    const a = await seedBookingCompany(query)
    const b = await seedBookingCompany(query)
    const first = await reserveFixture(query, a)
    const neighbour = await reserveFixture(query, b)
    await seedBookingEvidence(query, a, first)
    await seedBookingEvidence(query, b, neighbour)
    await db.exec('SET ROLE app_user')
    expect((await query('SELECT current_user AS role')).rows).toEqual([{ role: 'app_user' }])
    expect((await query('SELECT id FROM service_appointments')).rows).toEqual([])
    await query("SELECT set_config('app.tenant_id', $1, false)", [a.tenantId])
    for (const table of tables) {
      expect((await query(`SELECT tenant_id FROM ${table}`)).rows).toEqual([{ tenant_id: a.tenantId }])
    }
    await expect(reserveFixture(query, b, { time: '10:00' })).rejects.toMatchObject({ code: '42501' })
    for (const foreign of [{ branch: b.east }, { staff: b.staff }, { customer: b.customer }, { actor: b.actor }]) {
      await expect(reserveFixture(query, a, { ...foreign, time: '10:00' })).rejects.toMatchObject({ code: '23503' })
    }
    await expect(reserveFixture(query, a, { branch: a.west, time: '09:39' }))
      .rejects.toMatchObject({ code: '23P01', constraint: 'service_appointments_staff_excl' })
    await reserveFixture(query, a, { branch: a.west, time: '09:40' })
    const released = await reserveFixture(query, a, { time: '09:35', status: 'no_show' })
    await expect(query("UPDATE service_appointments SET status='confirmed' WHERE id=$1", [released]))
      .rejects.toMatchObject({ code: '23P01' })
    expect((await query('SELECT status FROM service_appointments WHERE id=$1', [released])).rows).toEqual([{ status: 'no_show' }])
    for (const column of ['scheduled_date', 'starts_at', 'blocked_until']) {
      for (const infinity of ['infinity', '-infinity']) {
        await expect(query(`UPDATE service_appointments SET ${column}=$2 WHERE id=$1`, [first, infinity]))
          .rejects.toMatchObject({ code: '23514' })
      }
    }
    for (const offset of [-721, -720, 840, 841]) {
      const edit = query(`UPDATE service_appointments SET offset_minutes=$2,
        starts_at = ('2026-12-20 09:00Z'::timestamptz - $2::integer * interval '1 minute'),
        blocked_until = ('2026-12-20 09:40Z'::timestamptz - $2::integer * interval '1 minute')
        WHERE id=$1`, [first, String(offset)])
      if (offset === -720 || offset === 840) await edit
      else await expect(edit).rejects.toMatchObject({ code: '23514' })
    }
    await expect(query('UPDATE service_appointments SET blocked_until=starts_at WHERE id=$1', [first]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(query('UPDATE service_appointments SET buffer_minutes=0 WHERE id=$1', [first]))
      .rejects.toMatchObject({ code: '42501' })
    await expect(query('UPDATE service_appointment_lines SET position=2 WHERE appointment_id=$1', [first]))
      .rejects.toMatchObject({ code: '42501' })
    const wrongTenantBuffer = await query('UPDATE service_booking_buffers SET buffer_minutes=0 WHERE item_id=$1', [b.item])
    expect(wrongTenantBuffer.affectedRows).toBe(0)
    await expect(query(`INSERT INTO service_appointment_lines
      (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
      VALUES ($1,$2,$3,2,'Service',30,0)`, [a.tenantId, first, b.item])).rejects.toMatchObject({ code: '23503' })
    await expect(query(`INSERT INTO service_appointment_lines
      (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
      VALUES ($1,$2,$3,0,'Service',30,0)`, [a.tenantId, first, a.item])).rejects.toMatchObject({ code: '23514' })
    for (const reason of [null, '', ' leading', 'trailing　', '💈'.repeat(501)]) {
      await expect(query(`INSERT INTO service_appointment_events
        (tenant_id, appointment_id, version, actor_id, branch_id, staff_user_id, status, starts_at, blocked_until, kind, reason)
        SELECT tenant_id,id,2,created_by,branch_id,staff_user_id,'cancelled',starts_at,blocked_until,'cancelled',$2
        FROM service_appointments WHERE id=$1`, [first, reason])).rejects.toMatchObject({ code: '23514' })
    }
    await expect(query('UPDATE service_appointment_events SET reason=NULL WHERE appointment_id=$1', [first]))
      .rejects.toMatchObject({ code: '42501' })
  } finally {
    await db.close()
  }
}, 60_000)
