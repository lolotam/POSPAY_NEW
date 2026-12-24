/** @jest-environment node */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { applyJournaledMigration, createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'
import { entries } from '../../../../drizzle/meta/_journal.json'

const tag = '0171_offline_pos_devices'
const previous = '0170_salon_qr_attendance'
const record = (name:string) => [
  createHash('sha256').update(readFileSync('drizzle/'+name+'.sql')).digest('hex'),
  entries.find(e=>e.tag===name)!.when,
]
const insert = 'insert into drizzle.__drizzle_migrations(hash,created_at) values ($1,$2)'
const history = 'select * from drizzle.__drizzle_migrations order by id'

it('refuses duplicates and rolls back schema, policies and migration bookkeeping together',async()=>{
  const pg=await createMigratedPglite({until:previous})
  try {
    await pg.exec('create schema drizzle; create table drizzle.__drizzle_migrations(id serial primary key, hash text, created_at bigint)')
    await pg.query(insert,record(previous))
    const before=(await pg.query(history)).rows
    await pg.exec("insert into tenants(name,email,slug) values ('A','a@example.test','a')")
    await pg.exec("insert into settings(tenant_id,key) select id,'pos_offline_idle_minutes' from tenants cross join generate_series(1,2)")
    async function migrate(fail:boolean){
      await pg.transaction(async tx=>{
        await applyJournaledMigration(tx,tag)
        await tx.query(insert,record(tag))
        expect((await tx.query(history)).rows).toEqual([...before,expect.objectContaining({hash:record(tag)[0],created_at:record(tag)[1]})])
        if(fail) throw Error('interrupted')
      })
    }
    await expect(migrate(false)).rejects.toThrow(/duplicate offline/i)
    await pg.exec("update settings set key='ordinary'")
    await expect(migrate(true)).rejects.toThrow('interrupted')
    expect((await pg.query(history)).rows).toEqual(before)
    expect((await pg.query("select column_name from information_schema.columns where column_name in ('offline_receipt_no','pending_offline_action_id')")).rows).toEqual([])
    expect((await pg.query("select coalesce(to_regclass('pos_offline_devices'),to_regclass('pos_offline_actions'),to_regclass('pos_offline_reviews'),to_regclass('pos_offline_action_events')) as t")).rows).toEqual([{t:null}])
    expect((await pg.query("select column_name from information_schema.columns where table_name='kitchen_orders' and column_name='offline_handoff'")).rows).toEqual([])
    await migrate(false)
    expect((await pg.query("select column_name from information_schema.columns where table_name='kitchen_orders' and column_name like 'offline_%'")).rows).toHaveLength(7)
    expect((await pg.query("select column_default from information_schema.columns where table_name='kitchen_orders' and column_name='offline_delivery_required'")).rows).toEqual([{column_default:'false'}])
    expect((await pg.query("select indexname from pg_indexes where tablename='kitchen_orders' and indexname='ko_offline_delivery'")).rows).toHaveLength(1)
    expect((await pg.query("select conname from pg_constraint where conname in ('ko_offline_actor','offline_action_batch') and condeferrable")).rows).toHaveLength(2)
    expect((await pg.query('select pos_offline_settings_revision as r from tenants')).rows).toEqual([{r:0}])
    for(const key of ['idle_minutes','customer_cap','device_cap']){
      const add=()=>pg.query('insert into settings(tenant_id,key) select id,$1 from tenants',['pos_offline_'+key])
      await add()
      await expect(add()).rejects.toMatchObject({code:'23505'})
    }
  } finally {await pg.close()}
},60000)

it('replays from empty and isolates branch and tenant references under app_user',async()=>{
  const pg=await createMigratedPglite()
  try{
    const f=await seedRestaurantFixture(pg)
    await (await f.b.branch('B2',false)).open(f.foreign,'B2')
    await pg.exec(`insert into pos_offline_devices(tenant_id,activity_id,branch_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
      select o.tenant_id,b.activity_id,b.id,o.pos_profile_id,o.entry_number,upper(left(md5(o.id::text),8)),'{}',repeat(md5(o.id::text),2),o.user_id
      from pos_opening_entries o join branches b on b.id=o.branch_id`)
    await pg.transaction(async tx=>{
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[f.a.tenantId,f.a1.branchId])
      expect((await tx.query('select distinct branch_id,last_received_sequence,last_receipt_sequence from pos_offline_devices')).rows)
        .toEqual([{branch_id:f.a1.branchId,last_received_sequence:0,last_receipt_sequence:0}])
      expect((await tx.query('update pos_offline_devices set label=$1 where tenant_id=$2 returning id',['other',f.b.tenantId])).rows).toEqual([])
    })
    await expect(pg.query('update pos_offline_devices set revoked_by=$1,revoked_at=now(),revocation_reason=$2 where tenant_id=$3',[f.foreign,'retired',f.a.tenantId])).rejects.toMatchObject({code:'23503'})
    for(const sql of [
      "update pos_offline_devices set last_received_sequence=-1",
      "insert into pos_offline_credentials(tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin) select tenant_id,branch_id,id,enrolled_by,'x','x',-8,'h','test','https://test' from pos_offline_devices limit 1",
      "insert into pos_offline_challenges(tenant_id,branch_id,user_id,purpose,challenge_digest,binding,expires_at) select tenant_id,branch_id,enrolled_by,'prepare',repeat('b',64),'{}',now() from pos_offline_devices limit 1",
    ]) await expect(pg.exec(sql)).rejects.toMatchObject({code:'23514'})
    await pg.exec(`insert into pos_offline_credentials(tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
      select tenant_id,branch_id,id,enrolled_by,id::text,'x',-7,'h','test','https://test' from pos_offline_devices`)
    await expect(pg.exec(`insert into pos_offline_grants(tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
      select tenant_id,branch_id,device_id,user_id,id,1,1,'key',repeat('a',64),'[]',5,now()+interval '25 hours' from pos_offline_credentials`)).rejects.toMatchObject({code:'23514'})
    expect((await pg.query("select relname from pg_class where relname like 'pos_offline_%' and relrowsecurity and relforcerowsecurity")).rows).toHaveLength(10)
    expect((await pg.query("select id from restaurant_orders where client_order_id is not null or origin_device_id is not null")).rows).toEqual([])
    for(const name of ['offline_client_order','offline_create_once','offline_decision_once']){
      expect((await pg.query("select indexname from pg_indexes where indexname=$1 and indexdef like '%UNIQUE%'",[name])).rows).toHaveLength(1)
    }
    for(const table of ['pos_offline_actions','pos_offline_reviews','pos_offline_action_events']){
      expect((await pg.query("select 1 from pg_policies where tablename=$1 and permissive='RESTRICTIVE'",[table])).rows).toHaveLength(1)
    }
  }finally{await pg.close()}
},60000)

it('names each offline SQL check and records it in the schema and snapshot',()=>{
 const migration=readFileSync('drizzle/'+tag+'.sql','utf8').split('\n').filter(line=>!line.includes('WITH CHECK')).join('\n')
 const checks=[...migration.matchAll(/CONSTRAINT (\w+) CHECK \(/g)].map(match=>match[1])
 expect(checks.length).toBe(migration.match(/\bCHECK \(/g)?.length)
 const snapshot=JSON.parse(readFileSync('drizzle/meta/0171_snapshot.json','utf8'))
 const names=Object.values(snapshot.tables as Record<string,{checkConstraints:object}>).flatMap(table=>Object.keys(table.checkConstraints))
 const schema=readFileSync('src/lib/db/schema.ts','utf8')
 for(const name of checks){
   expect(names).toContain(name)
   expect(schema).toContain("check('"+name+"'")
 }
})

it('adds nullable cash evidence, scoped receipt uniqueness and deferred money ownership without backfill',async()=>{
 const pg=await createMigratedPglite({until:previous})
 try{
   const {a1,b1,a,b}=await seedRestaurantFixture(pg)
   const sale=(tenant:string,branch:string,invoice:string)=>pg.query('insert into sales(tenant_id,branch_id,invoice_no) values ($1,$2,$3)',[tenant,branch,invoice])
   await sale(a.tenantId,a1.branchId,'old')
   await pg.transaction(async tx=>{await applyJournaledMigration(tx,tag)})
   expect((await pg.query("select offline_receipt_no from sales where invoice_no='old'")).rows).toEqual([{offline_receipt_no:null}])
   expect((await pg.query("select id from restaurant_orders where pending_offline_action_id is not null")).rows).toEqual([])
   await sale(b.tenantId,b1.branchId,'old')
   await pg.exec("update sales set offline_receipt_no='OFF-1234ABCD-00000001' where invoice_no='old'")
   await sale(a.tenantId,a1.branchId,'new')
   await expect(pg.query("update sales set offline_receipt_no='OFF-1234ABCD-00000001' where tenant_id=$1 and invoice_no='new'",[a.tenantId])).rejects.toMatchObject({code:'23505'})
   await expect(pg.query("update restaurant_orders set pending_offline_action_id=gen_random_uuid() where tenant_id=$1 and id=$2",[a.tenantId,a1.order.id])).rejects.toMatchObject({code:'23503'})
   const keys=await pg.query("select conname from pg_constraint where conname like 'offline_cash_%' and contype='f' and (not condeferrable or confdeltype='c')")
   expect(keys.rows).toEqual([])
   const columns=await pg.query("select column_name from information_schema.columns where table_name in ('pos_offline_actions','pos_offline_reviews','pos_offline_action_events') and numeric_precision=14 and numeric_scale=3")
   expect(columns.rows).toHaveLength(8)
 }finally{await pg.close()}
},120000)
it('rolls back 0172 and enforces scoped generation and report constraints',async()=>{
  const pg=await createMigratedPglite({until:tag})
  try {
    const f=await seedRestaurantFixture(pg)
    await pg.exec(`insert into pos_offline_devices(tenant_id,activity_id,branch_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
      select o.tenant_id,b.activity_id,b.id,o.pos_profile_id,o.entry_number,upper(left(md5(o.id::text),8)),'{}',repeat(md5(o.id::text),2),o.user_id
      from pos_opening_entries o join branches b on b.id=o.branch_id and b.tenant_id=o.tenant_id`)
    const seedGrants=`with creds as (
      insert into pos_offline_credentials(tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
        select tenant_id,branch_id,id,enrolled_by,id::text,'x',-7,'h','test','https://test' from pos_offline_devices returning *)
      insert into pos_offline_grants(tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
        select tenant_id,branch_id,device_id,user_id,id,1,1,'key',repeat('a',64),'[]',5,now()+interval '24 hours' from creds`
    const creditTag='0172_offline_pos_credit'
    await pg.exec('create schema drizzle; create table drizzle.__drizzle_migrations(id serial primary key, hash text, created_at bigint)')
    await pg.query(insert,record(tag))
    const before=(await pg.query(history)).rows
    const migrate=()=>pg.transaction(async tx=>{
      await applyJournaledMigration(tx,creditTag)
      await tx.query(insert,record(creditTag))
    })
    await expect(pg.transaction(async tx=>{
      // A 0171 grant has no revoker column. Never assign historical actions
      // to the cashier when there is no recorded actor.
      await tx.exec(seedGrants)
      await tx.query("update pos_offline_grants set revoked_at=now(),revocation_reason='old' where tenant_id=$1",[f.a.tenantId])
      // Flush deferred 0171 seed FKs as a prior commit would, while keeping
      // the seed inside the rollback probe.
      await tx.exec('set constraints all immediate; set constraints all deferred')
      await applyJournaledMigration(tx,'0172_offline_pos_credit')
      expect((await tx.query('select distinct revoked_by from pos_offline_grants where tenant_id=$1 and revoked_at is not null',[f.a.tenantId])).rows)
        .toEqual([{revoked_by:null}])
      expect((await tx.query("select convalidated from pg_constraint where conname='offline_grant_revocation_pair'")).rows)
        .toEqual([{convalidated:false}])
      await tx.query(insert,record(creditTag))
      throw new Error('abort')
    })).rejects.toThrow('abort')
    expect((await pg.query(history)).rows).toEqual(before)
    expect((await pg.query("select 1 from information_schema.columns where table_name='pos_offline_actions' and column_name='terminal_method'")).rows).toEqual([])
    expect((await pg.query("select to_regclass('pos_offline_credit_allocations') as t")).rows).toEqual([{t:null}])
    await migrate()
    expect((await pg.query("select convalidated from pg_constraint where conname='offline_grant_revocation_pair'")).rows)
      .toEqual([{convalidated:true}])
    expect((await pg.query(history)).rows).toHaveLength(before.length+1)
    expect((await pg.query(`select column_name from information_schema.columns where table_name='pos_offline_action_events'
      and is_nullable='YES' and column_name in ('action_id','review_id','report_reference','report_digest','coverage_from','coverage_to')`)).rows).toHaveLength(6)
    expect((await pg.query("select 1 from pg_indexes where indexname='offline_approved_once' and indexdef like '%UNIQUE%matched_approved%'")).rows).toHaveLength(1)
    expect((await pg.query("select 1 from pg_constraint where conname in ('offline_match_report_fk','offline_match_user_fk','offline_allocation_fk') and condeferrable and condeferred")).rows).toHaveLength(3)
    expect((await pg.query("select conname from pg_constraint where conname in ('offline_credit_tenant_fk','offline_credit_customer_fk','offline_credit_grant_fk','offline_credit_device_fk','offline_credit_user_fk','offline_credit_archiver_fk','offline_allocation_fk') and confdeltype='r'")).rows).toHaveLength(7)
    const report=`insert into pos_offline_action_events(tenant_id,branch_id,event_type,actor_user_id,decision_id,decision_hash,decision_result,details,
      report_reference,report_terminal_id,report_business_date,coverage_from,coverage_to,report_digest)
      select tenant_id,branch_id,'terminal_report',enrolled_by,gen_random_uuid(),repeat('a',64),'{}','{}',
      'R1',receipt_prefix,current_date,now(),now()+$1::interval,repeat('a',64) from pos_offline_devices`
    await expect(pg.query(report,['-1 hour'])).rejects.toMatchObject({code:'23514'})
    await pg.query(report,['1 hour'])
    await expect(pg.query(report,['1 hour'])).rejects.toMatchObject({code:'23505'})
    expect((await pg.query('select id from pos_offline_devices where active_generation_id is not null or active_device_cap is not null')).rows).toEqual([])
    await expect(pg.exec('update pos_offline_devices set active_device_cap=8')).rejects.toMatchObject({code:'23514'})
    await pg.exec(`insert into customers(tenant_id,name) select distinct tenant_id,'Test credit' from pos_offline_devices`)
    await pg.exec(seedGrants)
    const assign=`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
      select d.tenant_id,d.branch_id,d.id,d.active_generation_id,g.id,c.id,1,'KWD',5,8,5,d.enrolled_by from pos_offline_devices d join pos_offline_grants g on g.tenant_id=d.tenant_id and g.device_id=d.id join customers c on c.tenant_id=d.tenant_id and c.name='Test credit'`
    await pg.transaction(async tx=>{
      await tx.exec('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8')
      await tx.exec(assign)
    })
    await applyJournaledMigration(pg,'0173_offline_pos_credit_decisions')
    const decide=`insert into pos_offline_credit_decisions(tenant_id,branch_id,device_id,allocation_id,decision_id,outcome,actor_id,reason,amount)
      select tenant_id,branch_id,device_id,id,'assign:'||id::text,'assigned',assigned_by,'Dinner',assigned_amount from pos_offline_credit_allocations`
    await pg.exec(decide)
    await expect(pg.exec(decide)).rejects.toMatchObject({code:'23505',constraint:'offline_credit_decision_identity'})
    await pg.transaction(async tx=>{
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[f.a.tenantId,f.a1.branchId])
      expect((await tx.query("select distinct branch_id,tenant_id from pos_offline_credit_decisions")).rows)
        .toEqual([{branch_id:f.a1.branchId,tenant_id:f.a.tenantId}])
      expect((await tx.query("select has_table_privilege('pos_offline_credit_decisions','DELETE') as allowed")).rows).toEqual([{allowed:false}])
    })
    await expect(pg.transaction(async tx=>{
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[f.a.tenantId,f.a1.branchId])
      expect((await tx.query("select current_user as actor,row_security_active('pos_offline_credit_allocations') as active")).rows)
        .toEqual([{actor:'app_user',active:true}])
      await tx.query("insert into customers(tenant_id,name) values ($1,'Extra buyer')",[f.a.tenantId])
      await tx.exec(assign.replace('Test credit','Extra buyer'))
      expect((await tx.query('select sum(assigned_amount) as total from pos_offline_credit_allocations group by device_id')).rows)
        .toEqual([{total:'10.000'},{total:'10.000'}])
    })).rejects.toMatchObject({code:'23514'})
    await expect(pg.exec(assign)).rejects.toMatchObject({code:'23505'})
    await expect(pg.exec(assign.replace('d.active_generation_id','gen_random_uuid()'))).rejects.toMatchObject({code:'23514'})
    await expect(pg.exec(assign.replace('c.id,1','c.id,2'))).rejects.toMatchObject({code:'23514'})
    await expect(pg.exec('update pos_offline_devices set active_generation_id=null,active_device_cap=null')).rejects.toMatchObject({code:'23514'})
    for(const change of ['consumed_amount=6','released_amount=-1','settings_revision=2','generation_id=gen_random_uuid()','device_cap=9']){
      await expect(pg.exec('update pos_offline_credit_allocations set '+change)).rejects.toMatchObject({code:'23514'})
    }
    await pg.transaction(async tx=>{
      await tx.exec('set local role app_user')
      await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[f.a.tenantId,f.a1.branchId])
      expect((await tx.query('select distinct branch_id from pos_offline_credit_allocations')).rows).toEqual([{branch_id:f.a1.branchId}])
      expect((await tx.query("select has_table_privilege('pos_offline_credit_allocations','DELETE') as allowed")).rows).toEqual([{allowed:false}])
    })
  }finally{await pg.close()}
},90000)

it('documents every journaled offline table and credit decision migration',()=>{
  const model=readFileSync('specs/006-offline-pos/data-model.md','utf8')
  for(const {tag} of entries.filter(row=>row.tag.includes('_offline_pos_'))){
    expect(model).toContain('drizzle/'+tag+'.sql')
    const ddl=readFileSync('drizzle/'+tag+'.sql','utf8')
    for(const match of ddl.matchAll(/CREATE TABLE "?([a-z_]+)"? /gi)){
      if(match[1].startsWith('pos_offline_'))expect(model).toContain('`'+match[1]+'`')
    }
  }
})
