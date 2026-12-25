/** @jest-environment node */
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { lockKitchenRouting } from '@/lib/pos/kitchen-stations'
import { lockReferences, ReferenceUnavailableError } from '@/lib/validation/tenant-references'
import { f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { seedRoutedBranch } from '@/lib/db/test-support/restaurant-fixture'
import { STATION_WRITES } from '@/lib/db/test-support/app-user-grant-expectations'

type StationSet = Awaited<ReturnType<typeof seedRoutedBranch>>
let a: StationSet, other: StationSet, b: StationSet
const portion = (station: string, batch: string, order = f.a1.order.id) =>
  pg.query(`insert into kitchen_station_portions
    (tenant_id,branch_id,restaurant_order_id,kitchen_order_id,station_id,station_name,station_name_ar,routing_revision)
    values ($1,$2,$3,$4,$5,'Grill','مشويات',1)`, [f.a.tenantId, f.a1.branchId, order, batch, station])

beforeAll(async () => {
  a = await seedRoutedBranch(pg, f.a1)
  other = await seedRoutedBranch(pg, f.a2)
  b = await seedRoutedBranch(pg, f.b1)
  await seedRoutedBranch(pg, await f.b.branch('B2', false))
})

it('forces tenant and restrictive branch policies on all station tables', async () => {
  for (const [table, grants] of Object.entries(STATION_WRITES)) {
    expect((await pg.query(`select relrowsecurity, relforcerowsecurity from pg_class
      where oid=$1::regclass`, [table])).rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect((await pg.query('select has_table_privilege($1,$2,$3) as ok', ['app_user', table, privilege])).rows)
        .toEqual([{ ok: grants.includes(privilege) }])
    }
    await pg.transaction(async tx => {
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",
        [f.a.tenantId, f.a1.branchId])
      const visible = await tx.query(`select distinct tenant_id,branch_id from ${table}`)
      expect(visible.rows).toEqual([{ tenant_id: f.a.tenantId, branch_id: f.a1.branchId }])
      expect((await tx.query(`update ${table} set updated_at=now() where tenant_id<>$1 or branch_id<>$2 returning id`,
        [f.a.tenantId, f.a1.branchId])).rows).toEqual([])
      await tx.query("select set_config('app.branch_ids','*',true)")
      expect((await tx.query(`select distinct tenant_id from ${table}`)).rows).toEqual([{ tenant_id: f.a.tenantId }])
      expect((await tx.query(`select distinct branch_id from ${table}`)).rows).toHaveLength(2)
    })
  }
})

it('requires one active General and unique normalized names and subjects', async () => {
  const insert = (name: string, ar: string, general = false) =>
    pg.query('insert into kitchen_stations(tenant_id,branch_id,name,name_ar,is_general) values ($1,$2,$3,$4,$5)',
      [f.a.tenantId, f.a1.branchId, name, ar, general])
  await expect(insert('Backup', 'بديل', true)).rejects.toMatchObject({ code: '23505' })
  await expect(insert('gRILL', 'بديل')).rejects.toMatchObject({ code: '23505' })
  await expect(insert('Backup', 'مشويات')).rejects.toMatchObject({ code: '23505' })
  await expect(insert('  ', 'بديل')).rejects.toMatchObject({ code: '23514' })
  await expect(pg.query('update kitchen_stations set is_active=false where id=$1', [a.general]))
    .rejects.toMatchObject({ code: '23514' })
  await expect(pg.query('delete from kitchen_stations where id=$1', [a.general]))
    .rejects.toMatchObject({ code: '23514' })
  const assign = (station: string, item: string | null, category: string | null) =>
    pg.query(`insert into kitchen_station_assignments(tenant_id,branch_id,station_id,item_id,category_id)
      values ($1,$2,$3,$4,$5)`, [f.a.tenantId, f.a1.branchId, station, item, category])
  await expect(assign(a.general, null, null)).rejects.toMatchObject({ code: '23514' })
  await expect(assign(a.general, f.a1.line.itemId, a.category)).rejects.toMatchObject({ code: '23514' })
  await expect(assign(a.general, f.a1.line.itemId, null)).rejects.toMatchObject({ code: '23505' })
  await expect(assign(a.general, null, a.category)).rejects.toMatchObject({ code: '23505' })
  await expect(assign(other.general, f.a2.line.itemId, null)).rejects.toMatchObject({ code: '23503' })
  await expect(assign(b.general, f.a2.line.itemId, null)).rejects.toMatchObject({ code: '23503' })
  await expect(assign(a.general, f.b1.line.itemId, null)).rejects.toMatchObject({ code: '23503' })
  await expect(assign(a.general, null, b.category)).rejects.toMatchObject({ code: '23503' })
})

it('binds one immutable destination to each routed allocation in its own batch', async () => {
  await expect(portion(a.grill, a.batch)).rejects.toMatchObject({ code: '23505' })
  await expect(portion(other.general, a.batch)).rejects.toMatchObject({ code: '23503' })
  await expect(portion(a.general, a.batch, f.a2.order.id)).rejects.toMatchObject({ code: '23503' })
  const allocate = (id: string | null) => pg.query(`insert into kitchen_order_items
    (tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity,station_portion_id)
    values ($1,$2,$3,1,$4)`, [f.a.tenantId, a.batch, f.a1.line.id, id])
  await expect(allocate(null)).rejects.toMatchObject({ code: '23514' })
  await expect(allocate(other.portion)).rejects.toMatchObject({ code: '23503' })
  await allocate(a.portion)
  await expect(allocate(a.portion)).rejects.toMatchObject({ code: '23505' })
  await expect(pg.query('update kitchen_order_items set station_portion_id=null where kitchen_order_id=$1', [a.batch]))
    .rejects.toMatchObject({ code: '23514' })
})

it('separates one original from monotone delivery evidence', async () => {
  const change = (set: string) => pg.query(`update kitchen_station_portions set ${set} where id=$1`, [a.portion])
  await expect(change("handoff_state='handed'")).rejects.toMatchObject({ code: '23514' })
  await change(`handoff_state='uncertain', handoff_revision=2, handoff_at=now(), delivery_required=true,
    handoff_digest=repeat('a',64), handoff_by='${f.cashier}', printed_by='${f.cashier}', printed_at=now(), print_origin='offline'`)
  await expect(change('handoff_revision=1')).rejects.toMatchObject({ code: '23514' })
  await expect(change('printed_at=null,printed_by=null,print_origin=null')).rejects.toMatchObject({ code: '23514' })
  await expect(change("handoff_state='resolved',handoff_revision=3,delivery_required=false")).rejects.toMatchObject({ code: '23514' })
  await change("handoff_state='handed',handoff_revision=3,delivery_required=false")
  await expect(change("dispatched_at=now(),dispatch_source='recovery'")).rejects.toMatchObject({ code: '23514' })
})

it('locks one revision per branch and rejects a station under the wrong parent', async () => {
  const session = (await authWithCompany())!
  await withTenant(session, async db => {
    const ids = [f.a2.branchId, f.a1.branchId, f.a1.branchId]
    const locked = await lockKitchenRouting(db, f.a.tenantId, scopeOf(session), ids, 'shared')
    expect([...locked.keys()]).toEqual([...new Set(ids)].sort())
    expect(locked.get(f.a1.branchId)).toEqual({ enabled: true, revision: 1 })
    await lockReferences(db, session, [
      { kind: 'kitchenStation', id: a.grill, branchId: f.a1.branchId },
      { kind: 'category', id: a.category },
    ])
    await expect(lockReferences(db, session, [{ kind: 'kitchenStation', id: a.grill, branchId: f.a2.branchId }]))
      .rejects.toBeInstanceOf(ReferenceUnavailableError)
  })
})
