import { controls, controlTables } from './attendance-controls'
import { evidence, interval, type Fixture } from './fixtures'

export async function verifyDeletion(f: Fixture, remove: () => Promise<boolean>, rollback: boolean) {
  const {pg,a,b} = f
  for (const c of [a,b]) {
    await controls(pg,c)
    const id = await interval(pg,c,true)
    await evidence(pg,c,id,false)
    await evidence(pg,c,id,true)
    await pg.query('INSERT INTO attendance_qr_settings(tenant_id,branch_id,updated_by) VALUES ($1,$2,$3)',
      [c.tenantId,c.branchId,c.manager])
    await pg.query("INSERT INTO attendance_rate_limits VALUES ($1,$2,'attendance-correction',now(),1)",
      [c.tenantId,c.manager])
    await pg.query(`insert into attendance_past_corrections(tenant_id,user_id,branch_id,attendance_id,kind,
      recorded_at,recorded_by,reason,before_results,after_results)
      values ($1,$2,$3,$4,'clock_out',now(),$5,'Missed scan','[]','[]')`,[c.tenantId,c.employee,c.branchId,id,c.manager])
    for (const name of ['clock','manager-correction','area','policy','past-grant','shift','roster','past']) {
      await pg.query(`insert into idempotency_keys(tenant_id,scope,key,user_id,request_hash,status,response_status,response_body)
        values ($1,$2,gen_random_uuid(),$3,repeat('a',64),'done',200,'{}')`,[c.tenantId,'attendance.'+name+'.v1',c.owner])
    }
    await pg.query("insert into activity_logs(tenant_id,user_id,action,entity_type) values ($1,$2,'update','attendance_policy')",[c.tenantId,c.owner])
  }
  const attendance = [...controlTables, 'attendance_qr_settings', 'attendance_rate_limits',
    'attendance_window_consumptions', 'attendance_records']
  // Sequence increments survive rollback and prove that both probes actually ran.
  await pg.exec(`create sequence feature_deletes;
    create sequence late_failures;
    create function check_control_order() returns trigger language plpgsql as $$
    begin
      if exists(select 1 from idempotency_keys where tenant_id=old.tenant_id and scope like 'attendance.%')
        or exists(select 1 from activity_logs where tenant_id=old.tenant_id and entity_type='attendance_policy')
        then raise exception 'dependencies remain'; end if;
      if current_setting('app.tenant_id', true) is distinct from old.tenant_id::text
        then raise exception 'wrong tenant context'; end if;
      perform nextval('feature_deletes');
      return old;
    end $$;
    create trigger check_order before delete on attendance_past_corrections for each row execute function check_control_order()`)
  const snapshot = async (tenantId: string) => {
    const data = [(await pg.query('SELECT * FROM tenants WHERE id=$1', [tenantId])).rows]
    for (const table of [...attendance, 'activity_logs', 'idempotency_keys', 'users', 'employee_profiles',
      'account_tenants', 'activities', 'branches', 'user_scopes']) {
      data.push((await pg.query('SELECT * FROM ' + table + ' t WHERE tenant_id=$1 ORDER BY to_jsonb(t)::text',
        [tenantId])).rows)
    }
    return data
  }
  const before = await snapshot(a.tenantId), survivor = await snapshot(b.tenantId)
  for (const rows of [...before, ...survivor]) expect(rows.length).toBeGreaterThan(0)
  if (rollback) {
    // The last tenant delete runs in replica mode on the account route. This
    // test-only trigger must also fire there, after every attendance delete.
    const remaining = attendance.map(table =>
      'exists(select 1 from ' + table + ' where tenant_id=old.id)').join(' or ')
    await pg.exec(`create function fail_after_cleanup() returns trigger language plpgsql as $$
      begin
        if ${remaining} then raise exception 'attendance remains'; end if;
        perform nextval('late_failures');
        raise exception 'forced failure at tenant deletion';
      end $$;
      create trigger late_failure before delete on tenants for each row execute function fail_after_cleanup();
      alter table tenants enable always trigger late_failure`)
    expect(await remove()).toBe(false)
    expect((await pg.query('SELECT is_called FROM late_failures')).rows).toEqual([{ is_called: true }])
    expect(await snapshot(a.tenantId)).toEqual(before)
  } else {
    expect(await remove()).toBe(true)
    expect(await snapshot(a.tenantId)).toEqual(before.map(() => []))
  }
  expect((await pg.query('SELECT last_value::int AS n FROM feature_deletes')).rows).toEqual([{ n: 2 }])
  expect(await snapshot(b.tenantId)).toEqual(survivor)
}
