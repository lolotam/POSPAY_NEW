/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant } from '../delete-tenant'
import { UnsettledOnlinePaymentsError } from '@/lib/payments/gateways/tenant-online-payments'

let pg: PGlite
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => {

    return {
      connect: () => pgliteAsPool(pg).connect(),
      query: async (q: string, values?: unknown[]) => (await pgliteAsPool(pg).connect()).query(q, values),
    }
  },
  getTenantPool: () => ({connect: () => pgliteAsPool(pg).connect()}),
  closeSharedPool: jest.fn(),
}))

async function snapshot(tenantId:string) {
  const result: Record<string, unknown[]> = {}
  for(const table of ['pos_profiles','pos_profile_users','pos_profile_payment_methods','pos_profile_item_groups',
    'pos_opening_entries','pos_opening_balances','pos_closing_entries','pos_closing_reconciliation',
    'restaurant_orders','restaurant_order_items','users','branches','account_tenants', ...offline]){
    result[table]=(await pg.query('select * from '+table+' where tenant_id=$1 '+(table==='sales'?'and offline_receipt_no is not null ':'')+'order by id',[tenantId])).rows
  }
  return result
}

let offline: string[]=[]
it.each(['0168_branch_kitchen_output','0169_offline_pos_devices'])('deletes only A with populated POS parents at %s',async until=>{
  pg=await createMigratedPglite({until})
  try{
    const {a,b,foreign,cashier}=await seedRestaurantFixture(pg)
    await (await b.branch('B2',false)).open(foreign,'B2')
    await pg.exec(`
      insert into accounts(email,full_name,password_hash) select email,name,'fixture' from tenants where slug in ('kitchen-a','kitchen-b');
      insert into account_tenants(account_id,tenant_id) select a.id,t.id from accounts a join tenants t on t.email=a.email;
      insert into categories(tenant_id,name) select distinct tenant_id,'Meals' from pos_profiles;
      insert into pos_profile_item_groups(tenant_id,pos_profile_id,category_id)
        select p.tenant_id,p.id,c.id from pos_profiles p join categories c on c.tenant_id=p.tenant_id;
      update pos_opening_entries set status='closed';
      insert into pos_closing_entries(tenant_id,branch_id,entry_number,opening_entry_id,pos_profile_id,user_id,opening_time,status)
        select tenant_id,branch_id,entry_number,id,pos_profile_id,user_id,opening_time,'submitted' from pos_opening_entries;
      insert into pos_closing_reconciliation(tenant_id,closing_entry_id,payment_method)
        select tenant_id,id,'cash' from pos_closing_entries;
    `)
    offline=[]
    if(until==='0169_offline_pos_devices'){
      offline=['pos_offline_devices','pos_offline_credentials','pos_offline_grants','pos_offline_challenges','pos_offline_actions','pos_offline_reviews','pos_offline_action_events']
      await pg.exec(`
        insert into pos_offline_devices(tenant_id,branch_id,pos_profile_id,activity_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
          select o.tenant_id,o.branch_id,o.pos_profile_id,b.activity_id,o.entry_number,upper(left(md5(o.entry_number),8)),'{}',repeat(md5(o.id::text),2),o.user_id
          from pos_opening_entries o join branches b on b.id=o.branch_id and b.tenant_id=o.tenant_id;
        insert into pos_offline_credentials(tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
          select tenant_id,branch_id,id,enrolled_by,id::text,'x',-7,'h','test','https://test' from pos_offline_devices;
        insert into pos_offline_grants(tenant_id,branch_id,device_id,user_id,membership_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
          select c.tenant_id,c.branch_id,c.device_id,c.user_id,m.id,c.id,1,1,'key',repeat('a',64),'[]',5,now()+interval '24 hours'
          from pos_offline_credentials c join account_tenants m on c.tenant_id=m.tenant_id;
        insert into pos_offline_challenges(tenant_id,branch_id,user_id,device_id,purpose,challenge_digest,session_digest,binding,expires_at)
          select tenant_id,branch_id,enrolled_by,id,'prepare',repeat('b',64),repeat('a',64),'{}',now()+interval '1 minute' from pos_offline_devices;
        insert into pos_offline_actions(id,tenant_id,branch_id,device_id,grant_id,user_id,membership_id,pos_profile_id,pos_opening_entry_id,warehouse_id,
          client_order_id,restaurant_order_id,device_sequence,idempotency_key,operation,origin,command_digest,request_body,depends_on,snapshot_id,captured_at,state)
        select gen_random_uuid(),g.tenant_id,g.branch_id,g.device_id,g.id,g.user_id,g.membership_id,o.pos_profile_id,o.id,o.warehouse_id,
          r.id,r.id,n,gen_random_uuid(),'order.update','offline',repeat('c',64),'{"note":"sealed"}','[]',gen_random_uuid(),now(),st
        from pos_offline_grants g join pos_offline_devices d on d.tenant_id=g.tenant_id and d.id=g.device_id
          join pos_opening_entries o on o.tenant_id=g.tenant_id and o.pos_profile_id=d.pos_profile_id and o.user_id=g.user_id
          join lateral (select id from restaurant_orders where tenant_id=g.tenant_id and branch_id=g.branch_id limit 1) r on true
          cross join (values(1,'conflict'),(2,'quarantined'),(3,'resolved')) v(n,st);
        insert into pos_offline_reviews(tenant_id,branch_id,action_id,category,reason_code,state,revision,resolved_by,resolved_at,resolution,resolution_reason)
          select tenant_id,branch_id,id,case when state='quarantined' then 'quarantine' else 'conflict' end,'CHANGED',
            case when state='resolved' then 'resolved' else 'open' end,case when state='resolved' then 2 else 1 end,
            case when state='resolved' then user_id end,case when state='resolved' then now() end,
            case when state='resolved' then 'reject' end,case when state='resolved' then 'Duplicate' end from pos_offline_actions;
        insert into pos_offline_action_events(tenant_id,branch_id,action_id,review_id,event_type,actor_user_id,decision_id,decision_hash,decision_result,review_revision,details)
          select tenant_id,branch_id,action_id,id,'decision',resolved_by,gen_random_uuid(),repeat('b',64),'{}',revision,'{}'
          from pos_offline_reviews where state='resolved';
      `)
      offline.push('kitchen_orders','kitchen_order_items','restaurant_order_item_voids')
      await pg.exec(`
        insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no,offline_submitted_at,offline_handoff,offline_handoff_revision,
          offline_handoff_digest,offline_handoff_at,offline_handoff_by,offline_delivery_required)
        select id,tenant_id,restaurant_order_id,100+row_number() over(partition by tenant_id,restaurant_order_id),now(),'not_handed',1,
          command_digest,now(),user_id,true from pos_offline_actions where state='conflict';
        update pos_offline_actions set kitchen_order_id=id where state='conflict';
        insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
        select k.tenant_id,k.id,i.id,1 from kitchen_orders k join restaurant_order_items i on i.tenant_id=k.tenant_id and i.order_id=k.restaurant_order_id;
        insert into restaurant_order_item_voids(tenant_id,branch_id,correction_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,quantity,unit_price,value,reason,voided_by,voided_at)
        select a.tenant_id,a.branch_id,gen_random_uuid(),a.restaurant_order_id,i.restaurant_order_item_id,i.id,1,1.25,1.25,'withdrawn',a.user_id,now()
        from pos_offline_actions a join kitchen_order_items i on i.tenant_id=a.tenant_id and i.kitchen_order_id=a.kitchen_order_id;
        insert into pos_offline_action_events(tenant_id,branch_id,action_id,event_type,actor_user_id,details)
        select tenant_id,branch_id,id,'handoff',user_id,'{"revision":1}' from pos_offline_actions where kitchen_order_id is not null;
      `)
      offline.push('sales','payments','chart_of_accounts','gl_entries')
      await pg.exec(`
        insert into pos_offline_actions(id,tenant_id,branch_id,device_id,grant_id,user_id,membership_id,pos_profile_id,pos_opening_entry_id,warehouse_id,
          client_order_id,restaurant_order_id,device_sequence,idempotency_key,operation,origin,command_digest,request_body,depends_on,snapshot_id,captured_at,state,
          offline_receipt_no,currency,amount,cash_retained)
        select distinct on (a.tenant_id,a.restaurant_order_id) gen_random_uuid(),a.tenant_id,a.branch_id,a.device_id,a.grant_id,a.user_id,a.membership_id,a.pos_profile_id,a.pos_opening_entry_id,a.warehouse_id,
          a.client_order_id,a.restaurant_order_id,4,gen_random_uuid(),'sale.create','offline',repeat('d',64),'{}','[]',a.snapshot_id,now(),'conflict',
          'OFF-'||d.receipt_prefix||'-00000001','KWD',1.250,1.250
          from pos_offline_actions a join pos_offline_devices d on d.tenant_id=a.tenant_id and d.id=a.device_id order by a.tenant_id,a.restaurant_order_id,a.device_id;
        update restaurant_orders r set pending_offline_action_id=a.id from pos_offline_actions a
          where a.tenant_id=r.tenant_id and a.restaurant_order_id=r.id and a.operation='sale.create';
        insert into sales(tenant_id,branch_id,invoice_no,total,paid_amount,restaurant_order_id,pos_opening_entry_id,offline_receipt_no)
          select tenant_id,branch_id,'INV-'||offline_receipt_no,amount,amount,restaurant_order_id,pos_opening_entry_id,offline_receipt_no from pos_offline_actions where operation='sale.create';
        insert into payments(tenant_id,branch_id,sale_id,pos_opening_entry_id,method,amount)
          select tenant_id,branch_id,id,pos_opening_entry_id,'cash',total from sales where offline_receipt_no is not null;
        insert into chart_of_accounts(tenant_id,account_number,name,root_type,account_type)
          select distinct tenant_id,'QA-CASH','Cash','asset'::account_root_type,'cash'::account_type from sales where offline_receipt_no is not null;
        insert into gl_entries(tenant_id,posting_date,account_id,voucher_type,voucher_id,debit,credit)
          select s.tenant_id,current_date,c.id,'sale',s.id,1.25,0 from sales s join chart_of_accounts c on c.tenant_id=s.tenant_id and c.account_number='QA-CASH' where s.offline_receipt_no is not null;
        update pos_offline_actions a set sale_id=s.id,state='confirmed',confirmed_at=now() from sales s where a.tenant_id=s.tenant_id and a.offline_receipt_no=s.offline_receipt_no;
        insert into pos_offline_reviews(tenant_id,branch_id,action_id,category,reason_code,state,revision,resolved_by,resolved_at,resolution,resolution_reason,
          original_amount,unresolved_amount,currency,result_sale_id,reconciliation_reference)
          select tenant_id,branch_id,id,'late_sale','CLOSED','resolved',2,user_id,now(),'approve','Cash verified',amount,0,currency,sale_id,offline_receipt_no
          from pos_offline_actions where operation='sale.create';
      `)
      const late=`insert into pos_offline_action_events(tenant_id,branch_id,action_id,review_id,event_type,actor_user_id,decision_id,decision_hash,decision_result,review_revision,details,
        opening_entry_id,closing_entry_id,sale_id,currency,sale_amount,cash_retained,cash_already_counted,cash_received_separately,auto_post_sales,adjustment_voucher_id)
        select a.tenant_id,a.branch_id,a.id,r.id,'late_sale_reconciled',a.user_id,gen_random_uuid(),repeat('b',64),'{}',r.revision,'{}',
         a.pos_opening_entry_id,c.id,a.sale_id,a.currency,a.amount,a.cash_retained,$1,$2,$3,$4
        from pos_offline_actions a join pos_offline_reviews r on r.tenant_id=a.tenant_id and r.action_id=a.id
        join pos_closing_entries c on c.tenant_id=a.tenant_id and c.opening_entry_id=a.pos_opening_entry_id where a.operation='sale.create'`
      await expect(pg.query(late,[1,1,false,null])).rejects.toMatchObject({code:'23514'})
      await expect(pg.query(late,[1,.25,true,null])).rejects.toMatchObject({code:'23514'})
      await expect(pg.query(late,[1,.25,false,crypto.randomUUID()])).rejects.toMatchObject({code:'23514'})
      await pg.query(late,[0,'1.250',true,null])
      await expect(pg.query(late,[0,'1.250',true,null])).rejects.toMatchObject({code:'23505'})
      await expect(pg.query('update restaurant_orders set pending_offline_action_id=(select id from pos_offline_actions where tenant_id=$1 limit 1) where tenant_id=$2',[b.tenantId,a.tenantId])).rejects.toMatchObject({code:'23503'})
      await pg.query('update restaurant_orders set pending_offline_action_id=null where tenant_id=$1',[a.tenantId])
      await expect(pg.query('update kitchen_orders set offline_handoff_by=$1 where tenant_id=$2',[foreign,a.tenantId])).rejects.toMatchObject({code:'23503'})
      await expect(pg.exec("update kitchen_orders set offline_handoff_revision=0")).rejects.toMatchObject({code:'23514'})
      await expect(pg.exec("update kitchen_orders set offline_handoff='unknown'")).rejects.toMatchObject({code:'23514'})
      await pg.query("update kitchen_orders set offline_delivery_required=false,offline_handoff='resolved',offline_handoff_revision=2 where tenant_id=$1",[a.tenantId])
      for(const [query,code] of [
        ["update pos_offline_actions set command_digest=repeat('d',64)",'23514'],
        ["update pos_offline_reviews set revision=0",'23514'],
        ["update pos_offline_action_events set details='{}'",'23514'],
        ["update pos_offline_action_events set review_id=gen_random_uuid()",'23514'],
        ["delete from restaurant_orders where id in (select restaurant_order_id from pos_offline_actions)",'23503']
      ])await expect(pg.exec(query)).rejects.toMatchObject({code})
      await expect(pg.exec("insert into pos_offline_action_events(tenant_id,branch_id,action_id,review_id,event_type,details) select tenant_id,branch_id,action_id,gen_random_uuid(),'conflict','{}' from pos_offline_reviews")).rejects.toMatchObject({code:'23503'})
      await expect(pg.query('update pos_offline_grants set membership_id=(select id from account_tenants where tenant_id=$1) where tenant_id=$2',
        [b.tenantId,a.tenantId])).rejects.toMatchObject({code:'23503'})
    }
    const accounts=async()=> (await pg.query('select * from accounts order by id')).rows
    const globalBefore=await accounts()
    const control=await snapshot(b.tenantId)
    const initial=await snapshot(a.tenantId)
    for(const rows of [...Object.values(initial),...Object.values(control)]) expect(rows.length).toBeGreaterThan(0)
    await pg.query(`with invoice as (insert into sales(tenant_id,branch_id,invoice_no,total) select $1,id,'S-offline',1.250 from branches where tenant_id=$1 limit 1 returning id) insert into gateway_transactions(provider,owner_scope,tenant_id,connection_id,sale_id,created_by,order_ref,amount,currency,status)
      select 'myfatoorah','tenant',$1,'tenant:fixture:sandbox',id,$2,'S-offline',1.250,'KWD','needs_review' from invoice`,[a.tenantId,cashier])
    await expect(cascadeDeleteTenant(a.tenantId)).rejects.toBeInstanceOf(UnsettledOnlinePaymentsError)
    expect(await snapshot(a.tenantId)).toEqual(initial)
    await pg.query("update gateway_transactions set status='failed' where tenant_id=$1",[a.tenantId])
    try{
      await cascadeDeleteTenant(a.tenantId)
    }catch(error){
      expect(await snapshot(a.tenantId)).toEqual(initial)
      expect(await snapshot(b.tenantId)).toEqual(control)
      expect(await accounts()).toEqual(globalBefore)
      throw error
    }
    for(const rows of Object.values(await snapshot(a.tenantId)))expect(rows).toHaveLength(0)
    expect(await snapshot(b.tenantId)).toEqual(control)
    expect(await accounts()).toEqual(globalBefore)
  }finally{await pg.close()}
},120000)
