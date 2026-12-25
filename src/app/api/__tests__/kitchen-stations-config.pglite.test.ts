/** @jest-environment node */
import { actor, f, pg, read, refused, save, saved } from '@/lib/db/test-support/kitchen-station-api'
import { seedRoutedBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as discover } from '../kitchen-orders/stations/route'
import { GET as options } from '../branches/kitchen-stations/route'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache } from '@/lib/auth/permission-cache'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { AbortWrite } from '@/lib/idempotency'
import { checkStationAccess, stationBranch } from '@/lib/pos/kitchen-station-access'
import { saveStationConfig } from '@/lib/pos/kitchen-stations'

const grill = { op: 'create', name: ' Grill ', nameAr: ' مشويات ' }
const drinks = { op: 'create', name: 'Drinks', nameAr: 'مشروبات' }
const stations = (id: string) => discover(new Request('http://localhost/api/kitchen-orders/stations?branchId=' + id))

it('enables one branch, protects General and audits bilingual changes', async () => {
  const id = f.a1.branchId
  await refused(save(id, { expectedRevision: 0, enabled: true }), 409, 'KITCHEN_STATION_ACTIVATION_DISABLED')
  expect(await saved(read(id))).toMatchObject({ enabled: false, revision: 0, stations: [] })
  expect((await pg.query('select kitchen_station_revision from branches where id=$1', [id])).rows)
    .toEqual([{ kitchen_station_revision: 0 }])
  expect((await pg.query('select count(*)::int as count from activity_logs where tenant_id=$1 and entity_id=$2', [f.a.tenantId, id])).rows)
    .toEqual([{ count: 0 }])
  expect((await pg.query('select count(*)::int as count from idempotency_keys where tenant_id=$1', [f.a.tenantId])).rows)
    .toEqual([{ count: 0 }])
  const created = await saved(save(id, { expectedRevision: 0, stations: [grill, drinks] }))
  expect(created).toMatchObject({ enabled: false, revision: 1, generalId: expect.any(String) })
  expect(created.stations).toHaveLength(3)
  const station = created.stations.find((s: { name: string }) => s.name === 'Grill')
  expect(station.nameAr).toBe('مشويات')
  expect(await saved(read(f.a2.branchId))).toMatchObject({ enabled: false, revision: 0, stations: [] })
  await actor(f.waiter, 'manager')
  for (const op of ['remove', 'deactivate']) {
    await refused(save(id, { expectedRevision: 1, stations: [{ op, id: created.generalId }] }),
      409, 'KITCHEN_DEFAULT_STATION_REQUIRED')
  }
  for (const invalid of [{ ...grill, name: ' ' }, { ...grill, nameAr: '' }, { ...drinks, name: 'x'.repeat(101) }]) {
    await refused(save(id, { expectedRevision: 1, stations: [invalid] }), 400, 'KITCHEN_STATION_NAME_INVALID')
  }
  for (const duplicate of [{ ...grill, name: ' grill ', nameAr: 'شواء' }, { ...grill, name: 'BBQ' }]) {
    await refused(save(id, { expectedRevision: 1, stations: [duplicate] }), 409, 'KITCHEN_STATION_NAME_EXISTS')
  }
  const rename = { op: 'rename', id: station.id, name: 'Hot', nameAr: 'ساخن' }
  await saved(save(id, { expectedRevision: 1, stations: [rename] }))
  const audit = await pg.query(`select user_id, metadata, created_at from activity_logs
    where tenant_id=$1 and entity_id=$2 and entity_type='kitchen_stations'`, [f.a.tenantId, id])
  expect(audit.rows).toHaveLength(2)
  expect(audit.rows).toContainEqual(expect.objectContaining({
    user_id: f.waiter, created_at: expect.anything(),
    metadata: expect.objectContaining({
      before: expect.objectContaining({ stations: expect.arrayContaining([expect.objectContaining({ id: station.id, name: 'Grill' })]) }),
      after: expect.objectContaining({ revision: 2, stations: expect.arrayContaining([expect.objectContaining({ id: station.id, nameAr: 'ساخن' })]) }),
    }),
  }))
  await refused(save(id, { expectedRevision: 2, enabled: true }), 409, 'KITCHEN_STATION_ACTIVATION_DISABLED')
  expect(await saved(read(id))).toMatchObject({ enabled: false, revision: 2 })
  expect((await pg.query(`select user_id, metadata, created_at from activity_logs
    where tenant_id=$1 and entity_id=$2 and entity_type='kitchen_stations'`, [f.a.tenantId, id])).rows).toHaveLength(2)
  expect(await saved(save(id, { expectedRevision: 2, enabled: false })))
    .toMatchObject({ enabled: false, revision: 3, generalId: created.generalId })
})

it('conceals other branches and exposes only active operational labels', async () => {
  const branch = await f.a.branch('OPS', false)
  const id = branch.branchId
  const { grill: station, general } = await seedRoutedBranch(pg, branch)
  const change = { expectedRevision: 1, stations: [{ op: 'deactivate', id: station }] }
  await refused(save(id, change), 409, 'KITCHEN_STATION_BUSY')
  await refused(save(id, { expectedRevision: 1, enabled: false }), 409, 'KITCHEN_STATION_BUSY')
  await pg.query("update kitchen_station_portions set left_screen_at=now(), departure_reason='served' where branch_id=$1", [id])
  await saved(save(id, change))
  await actor(f.waiter, 'manager')
  expect(await saved(options())).toEqual([expect.objectContaining({ id: f.a1.branchId })])
  await refused(save(id, { expectedRevision: 2, enabled: false }), 404, 'KITCHEN_STATION_NOT_FOUND')
  await refused(read(id), 404, 'KITCHEN_STATION_NOT_FOUND')
  await refused(stations(id), 404, 'KITCHEN_STATION_NOT_FOUND')
  await pg.query("update users set role='cashier' where id=$1", [f.colleague])
  await actor(f.colleague, 'cashier')
  expect(await saved(stations(f.a2.branchId))).toEqual({ enabled: false, revision: 0, stations: [] })
  expect((await stations(id + '&branchId=' + id)).status).toBe(400)
  const response = await stations(id)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const data = await response.json()
  expect(data).toEqual({ enabled: true, revision: 2, stations: expect.any(Array) })
  expect(data.stations).toHaveLength(2)
  expect(data.stations).toContainEqual({ id: general, name: 'General', nameAr: 'عام' })
  expect(data.stations).not.toContainEqual(expect.objectContaining({ id: station }))
  await refused(read(id), 403, 'KITCHEN_STATION_FORBIDDEN')
})

it('rejects non-restaurant companies and inactive branches', async () => {
  const { branchId } = await f.a.branch('INEL', false)
  const attempts = () => [
    () => save(branchId, { expectedRevision: 0, stations: [grill] }),
    () => save(branchId, { expectedRevision: 0, enabled: true }),
  ]
  try {
    for (const type of ['salon', 'retail']) {
      await pg.query('update tenants set business_type=$1 where id=$2', [type, f.a.tenantId])
      for (const attempt of attempts()) await refused(attempt(), 400, 'KITCHEN_STATION_INELIGIBLE')
    }
  } finally {
    await pg.query("update tenants set business_type='restaurant' where id=$1", [f.a.tenantId])
  }
  await pg.query('update branches set is_active=false where id=$1', [branchId])
  for (const attempt of attempts()) await refused(attempt(), 400, 'KITCHEN_STATION_INELIGIBLE')
  expect((await pg.query('select id from kitchen_stations where branch_id=$1', [branchId])).rows).toEqual([])
})

it('refuses activation directly at the service layer with AbortWrite and writes nothing', async () => {
  const branch = await f.a.branch('GUA', false)
  const id = branch.branchId
  const session = await authWithCompany()
  if (!session) throw new Error('Missing test session')
  const serviceActor = { session, userId: session.user.id, admin: true }
  let caught: unknown
  try {
    await withTenant(session, async db => {
      const state = await stationBranch(db, serviceActor, scopeOf(session), id, true)
      await saveStationConfig(db, session, serviceActor.userId, state, {
        expectedRevision: state.revision,
        enabled: true,
        stations: [],
        assignments: [],
      }, 0, () => checkStationAccess(db, serviceActor))
    })
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AbortWrite)
  const response = (caught as AbortWrite).response
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: 'KITCHEN_STATION_ACTIVATION_DISABLED' })
  expect(await saved(read(id))).toMatchObject({ enabled: false, revision: 0, stations: [] })
  expect((await pg.query('select kitchen_station_revision from branches where id=$1', [id])).rows)
    .toEqual([{ kitchen_station_revision: 0 }])
  expect((await pg.query('select count(*)::int as count from activity_logs where tenant_id=$1 and entity_id=$2', [f.a.tenantId, id])).rows)
    .toEqual([{ count: 0 }])
})

it('returns 403 before branch lookup when a granted custom permission is revoked', async () => {
  const customRoleId = crypto.randomUUID()
  const original = (await pg.query<{ role: string }>('select role::text as role from users where id=$1', [f.waiter]))
    .rows[0]
  await pg.query(
    `insert into custom_roles (id, tenant_id, name, slug, base_role)
     values ($1, $2, 'Station reader', $3, 'waiter')`,
    [customRoleId, f.a.tenantId, 'station-reader-' + customRoleId.slice(0, 8)],
  )
  await pg.query(
    `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
     values ($1, $2, 'manageKitchenStations', true)`,
    [f.a.tenantId, customRoleId],
  )
  try {
    await pg.query('update users set custom_role_id=$1 where id=$2', [customRoleId, f.waiter])
    invalidatePermissionCache(f.a.tenantId)
    await actor(f.waiter, 'waiter', customRoleId)
    await pg.query(
      `update role_permission_overrides set is_granted=false
       where tenant_id=$1 and custom_role_id=$2 and permission_key='manageKitchenStations'`,
      [f.a.tenantId, customRoleId],
    )
    await refused(read(crypto.randomUUID()), 403, 'KITCHEN_STATION_FORBIDDEN')
    await refused(read(f.a2.branchId), 403, 'KITCHEN_STATION_FORBIDDEN')
  } finally {
    await pg.query('update users set role=$1, custom_role_id=null where id=$2',
      [original?.role ?? 'manager', f.waiter])
    await pg.query('delete from role_permission_overrides where tenant_id=$1 and custom_role_id=$2',
      [f.a.tenantId, customRoleId])
    await pg.query('delete from custom_roles where id=$1', [customRoleId])
    invalidatePermissionCache(f.a.tenantId)
  }
})
