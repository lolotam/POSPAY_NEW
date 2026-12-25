/** @jest-environment node */
import { actor, f, pg, read, refused, save, saved } from '@/lib/db/test-support/kitchen-station-api'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'

const createGriddle = { expectedRevision: 0, stations: [{ op: 'create', name: 'Griddle', nameAr: 'صاج' }] }

it('replays normalized requests, rejects key reuse and protects the winning revision', async () => {
  const id = f.a1.branchId
  await refused(save(id, { expectedRevision: 0, enabled: true }), 409, 'KITCHEN_STATION_ACTIVATION_DISABLED')
  expect((await pg.query('select kitchen_station_revision from branches where id=$1', [id])).rows)
    .toEqual([{ kitchen_station_revision: 0 }])
  const key = crypto.randomUUID()
  const result = await saved(save(id, {
    expectedRevision: 0,
    stations: [{ op: 'create', name: ' Griddle ', nameAr: ' صاج ' }],
  }, key))
  expect(await saved(save(id, createGriddle, key))).toEqual(result)
  expect((await save(id, {
    expectedRevision: 0,
    stations: [{ op: 'create', name: 'Other', nameAr: 'آخر' }],
  }, key)).status).toBe(422)
  await refused(save(id, createGriddle), 409, 'KITCHEN_STATION_CHANGED')
  expect(await saved(read(id))).toEqual(result)
})

it('rolls back the revision, General and reservation on audit failure', async () => {
  const id = f.a2.branchId
  const key = crypto.randomUUID()
  await pg.query('revoke insert on activity_logs from app_user')
  try {
    expect((await save(id, createGriddle, key)).status).toBe(500)
    expect(await saved(read(id))).toMatchObject({ revision: 0, stations: [] })
  } finally {
    await pg.query('grant insert on activity_logs to app_user')
  }
  expect(await saved(save(id, createGriddle, key))).toMatchObject({ revision: 1 })
})

it('denies operational roles without a configuration grant', async () => {
  const branch = await f.a.branch('READ', false)
  const id = await f.a.actor('runner')
  const roles: Array<'chef' | 'waiter' | 'cashier'> = ['chef', 'waiter', 'cashier']
  for (const role of roles) {
    await pg.query('update users set role=$1 where id=$2', [role, id])
    await actor(id, role)
    await refused(save(branch.branchId, createGriddle), 403, 'KITCHEN_STATION_FORBIDDEN')
  }
})

it('rechecks custom grants for reads, writes and replays and preserves 503', async () => {
  const id = (await f.a.branch('GRANT', false)).branchId
  const custom = crypto.randomUUID()
  await pg.query(`insert into custom_roles(id,tenant_id,name,slug,base_role)
    values ($1,$2,'Runner','runner','chef')`, [custom, f.a.tenantId])
  await pg.query("update users set role='chef', custom_role_id=$1 where id=$2", [custom, f.colleague])
  await pg.query(`insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted)
    values ($1,$2,'manageKitchenStations',true)`, [f.a.tenantId, custom])
  invalidatePermissionCache(f.a.tenantId)
  await actor(f.colleague, 'chef', custom)
  const key = crypto.randomUUID()
  await saved(save(id, createGriddle, key))
  await pg.query('update role_permission_overrides set is_granted=false where custom_role_id=$1', [custom])
  await refused(read(id), 403, 'KITCHEN_STATION_FORBIDDEN')
  await refused(save(id, createGriddle, key), 403, 'KITCHEN_STATION_FORBIDDEN')
  await refused(save(id, { expectedRevision: 1, enabled: false }), 403, 'KITCHEN_STATION_FORBIDDEN')
  invalidatePermissionCache(f.a.tenantId)
  expect((await save(id, createGriddle)).status).toBe(503)
  expect((await pg.query('select kitchen_station_revision from branches where id=$1', [id])).rows)
    .toEqual([{ kitchen_station_revision: 1 }])
})
