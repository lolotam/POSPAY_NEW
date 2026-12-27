/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { applyJournaledMigration, applyPendingMigrations, createMigratedPglite } from '../test-support/replay-migrations'
import { seedDisplayFixture, cover, type Site } from '../test-support/customer-display-fixture'
import { commercialSnapshot, kitchenSnapshot, collectionSnapshot, activityCount } from '../test-support/customer-display-assertions'

jest.setTimeout(120000)
const predecessor = '0189_lock_tenant_usage_for_gl'
const migration = '0190_restaurant_customer_display'
let pg: PGlite
let a: Site, other: Site, b: Site
beforeAll(async () => {
  pg = await createMigratedPglite({ until: predecessor })
  const { sites } = await seedDisplayFixture(pg)
  ;[a, other, b] = sites
  const capture = async () => Promise.all([a, b].map(async site => [
    await commercialSnapshot(pg, site.tenantId), await kitchenSnapshot(pg, site),
    await activityCount(pg, site.tenantId),
  ]))
  const before = await capture()
  // Only the customer display migration: later migrations may legitimately add columns to restaurant_orders or sales.
  await applyPendingMigrations(pg, predecessor,
    (tx, tag) => tag === migration ? applyJournaledMigration(tx, tag) : Promise.resolve())
  expect(await capture()).toEqual(before)
})
afterAll(async () => { await pg?.close() })

it('preserves existing bills and creates no historical claims', async () => {
  for (const site of [a, b]) {
    expect(await collectionSnapshot(pg, site)).toEqual([])
    for (const table of ['display_readiness', 'display_policies', 'displays', 'collections']) {
      expect((await pg.query('select * from restaurant_customer_' + table + ' where tenant_id=$1', [site.tenantId])).rows).toEqual([])
    }
  }
})

it('defaults to disabled takeaway and fences policy revisions', async () => {
  for (const site of [a, b]) {
    const args = [site.tenantId, site.branchId, site.userId]
    const result = await pg.query(`insert into restaurant_customer_display_policies(tenant_id,branch_id,updated_by)
      values($1,$2,$3) returning enabled,order_types,revision::text,authorization_generation::text`, args)
    expect(result.rows).toEqual([{ enabled: false, order_types: ['takeaway'], revision: '1', authorization_generation: '1' }])
    const change = (set: string) => pg.query('update restaurant_customer_display_policies set ' + set +
      ' where tenant_id=$1 and branch_id=$2', args.slice(0, 2))
    for (const types of ["'{}'", "'{delivery,delivery}'", "'{retail}'", "'{NULL}'", "'{{takeaway}}'"]) {
      await expect(change('enabled=true, revision=2, order_types=' + types)).rejects.toMatchObject({ code: '23514' })
    }
    await expect(change('enabled=true')).rejects.toMatchObject({ code: '23514' })
    await change('enabled=true, revision=2')
    await expect(change('enabled=false, revision=3')).rejects.toMatchObject({ code: '23514' })
    await change('enabled=false, revision=3, authorization_generation=2')
    await change('enabled=true, revision=4')
  }
})

it('requires atomic pairing consumption and permanent revocation', async () => {
  const args = [a.tenantId, other.branchId, a.userId]
  await pg.query('insert into restaurant_customer_display_policies(tenant_id,branch_id,enabled,updated_by) values($1,$2,true,$3)', args)
  const start = (expiry: string) => pg.query(`insert into restaurant_customer_displays
    (tenant_id,branch_id,label,created_by,authorization_generation,pairing_digest,pairing_expires_at)
    values($1,$2,'Lobby',$3,1,repeat('a',64),${expiry})`, args)
  await expect(start('null')).rejects.toMatchObject({ code: '23514' })
  await start("now()+interval '5 minutes'")
  await expect(start("now()+interval '5 minutes'")).rejects.toMatchObject({ code: '23505' })
  const update = (set: string) => pg.query('update restaurant_customer_displays set device_revision=device_revision+1,' +
    set + ' where tenant_id=$1 and branch_id=$2', args.slice(0, 2))
  const active = "credential_digest=repeat('b',64),paired_at=now(),expires_at=now()+interval '1 day'"
  await expect(update(active)).rejects.toMatchObject({ code: '23514' })
  const consume = 'pairing_digest=null,pairing_expires_at=null,'
  await expect(update(consume + active.replace("now()+interval '1 day'", 'now()'))).rejects.toMatchObject({ code: '23514' })
  await update(consume + active)
  await expect(update('revoked_at=now()')).rejects.toMatchObject({ code: '23514' })
  await update('credential_digest=null,paired_at=null,expires_at=null,revoked_at=now(),revoked_by=created_by')
  await expect(update('revoked_at=null,revoked_by=null,' + active)).rejects.toMatchObject({ code: '23514' })
})

it('advances coverage and Ready transitions independently', async () => {
  const keys = [a.tenantId, a.branchId, a.orderId]
  const insert = (values: string[]) => pg.query(`insert into restaurant_customer_display_readiness
    (tenant_id,branch_id,order_id,coverage_digest) values($1,$2,$3,repeat('a',64))`, values)
  await expect(insert([a.tenantId, other.branchId, a.orderId])).rejects.toMatchObject({ code: '23503' })
  await insert(keys)
  const change = (set: string) => pg.query('update restaurant_customer_display_readiness set ' + set +
    ' where tenant_id=$1 and branch_id=$2 and order_id=$3', keys)
  await expect(change('ready_since=now()')).rejects.toMatchObject({ code: '23514' })
  await change('ready_since=now(),ready_cycle=1')
  await expect(change('ready_cycle=2')).rejects.toMatchObject({ code: '23514' })
  await expect(change("coverage_digest=repeat('b',64)")).rejects.toMatchObject({ code: '23514' })
  await change("coverage_digest=repeat('b',64),preparation_revision=2,ready_since=null")
  await change('ready_since=now(),ready_cycle=2')
})

it('binds immutable coverage to the exact batch, source and actor', async () => {
  for (const malformed of [{ userId: b.userId }, { lineId: other.lineId }, { batchId: other.batchId },
    { allocationId: b.allocationId }, { orderId: other.orderId }]) {
    await expect(cover(pg, { ...a, ...malformed })).rejects.toMatchObject({ code: '23503' })
  }
  await expect(cover(pg, a, false)).rejects.toMatchObject({ code: '23514' })
  await expect(cover(pg, a, true, 0)).rejects.toMatchObject({ code: '23514' })
  await cover(pg, a)
  await expect(cover(pg, a)).rejects.toMatchObject({ code: '23505' })
  await expect(cover(pg, a, true, 1, 'b')).rejects.toMatchObject({ code: '23505' })
  expect(await collectionSnapshot(pg, a)).toMatchObject([{ handed_by: a.userId, covered_quantity: 1 }])
  expect(await collectionSnapshot(pg, b)).toEqual([])
  await expect(pg.query(`insert into restaurant_customer_collection_items
    select * from restaurant_customer_collection_items where tenant_id=$1 and branch_id=$2 and order_id=$3`,
  [a.tenantId, a.branchId, a.orderId])).rejects.toMatchObject({ code: '23514' })
})
