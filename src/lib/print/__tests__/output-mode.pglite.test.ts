/** @jest-environment node */
import { createMigratedPglite, applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'

test('upgrades existing and new branches with restricted mode values and tenant visibility', async () => {
  const pg = await createMigratedPglite({ until: '0167_users_session_version' })
  try {
    expect((await pg.query("select column_name from information_schema.columns where table_name='users' and column_name='session_version'")).rows)
      .toEqual([{column_name:'session_version'}])
    await pg.exec(`insert into tenants(name,slug,email,business_type) values ('Old','old','old@example.org','restaurant');
      insert into activities(tenant_id,name,business_type) select id,'Old','restaurant' from tenants where slug='old';
      insert into branches(tenant_id,activity_id,name,code) select tenant_id,id,'Old','OLD' from activities where name='Old'`)
    await applyJournaledMigration(pg, '0168_branch_kitchen_output')
    const f = await seedRestaurantFixture(pg)
    await f.b.branch('B2', false)
    expect((await pg.query('select kitchen_output from branches')).rows).toEqual(Array(5).fill({kitchen_output:'kds'}))
    for (const mode of ['kds','cashier','cashier_kds','kitchen_pc']) {
      await pg.query('update branches set kitchen_output=$1 where id=$2',[mode,f.a1.branchId])
    }
    await applyJournaledMigration(pg, '0168_branch_kitchen_output')
    expect((await pg.query('select kitchen_output from branches where id=$1',[f.a1.branchId])).rows)
      .toEqual([{kitchen_output:'kitchen_pc'}])
    for (const invalid of [null,'bridge']) {
      await expect(pg.query('update branches set kitchen_output=$1',[invalid])).rejects.toThrow()
    }
    await pg.transaction(async tx => {
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true)",[f.b.tenantId])
      expect((await tx.query('select kitchen_output from branches')).rows).toEqual(Array(2).fill({kitchen_output:'kds'}))
    })
  } finally { await pg.close() }
},120000)
