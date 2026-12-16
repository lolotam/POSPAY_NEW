/** @jest-environment node */
import * as gl from '@/lib/accounting/gl'
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split accounting',async()=>{
  const {f,rows,sale,confirm}=splitScenario()
  await rows("update restaurant_orders set status='closed' where id=$1",[f.t7.order.id])
  const {body}=await confirm()
  const key=crypto.randomUUID()
  await rows(`create function reject_split_post() returns trigger language plpgsql as $$
    begin raise exception 'posting failure'; end $$`)
  await rows('create trigger reject_post before insert on gl_entries for each row execute function reject_split_post()')
  try{
    expect((await sale(body,key)).status).toBeGreaterThanOrEqual(400)
    for(const table of ['sales','payments','kitchen_orders','gl_entries']){
      expect(await rows('select id from '+table+' where tenant_id=$1',[f.a.tenantId])).toEqual([])
    }
  }finally{await rows('drop trigger reject_post on gl_entries')}
  const result=await sale(body,key)
  expect(result.status).toBe(200)
  const {id,updatedAt}=await result.json()
  const gl=()=>rows('select sum(debit) debit,sum(credit) credit from gl_entries where voucher_id=$1',[id])
  const [posted]=await gl()
  expect(posted.debit).not.toBeNull()
  expect(posted.debit).toBe(posted.credit)
  expect((await sale(body,key)).status).toBe(200)
  expect(await gl()).toEqual([posted])
  await rows('update accounting_settings set auto_post_sales=false where tenant_id=$1',[f.a.tenantId])
  const [other]=await rows('select id from restaurant_bill_parts where order_id=$1 and part_no=2',[f.t7.order.id])
  const invoice=await splitScenario().order({status:'completed',restaurantBillPartId:other.id,allocationDigest:body.allocationDigest,
    expectedUpdatedAt:updatedAt,posOpeningEntryId:f.openings[0].id,
    total:'2.000',payments:[{method:'cash',amount:'2.000'}]})
  expect(invoice.status).toBe(200)
  expect(await rows('select id from gl_entries where voucher_id=$1',[(await invoice.json()).id])).toHaveLength(0)
},120000)


it('rolls back missing gift liability before settling a mixed voucher once',async()=>{
  const {f,confirm,sale,rows}=await freshSplitScenario()
  const {body}=await confirm(f.member.id)
  const [gift]=await rows(`insert into gift_cards(tenant_id,card_number,status,initial_balance,current_balance)
    values($1,'TEST-GIFT','active',5,5) returning id`,[f.a.tenantId])
  const mixed={...body,paymentMethod:undefined,amountPaid:undefined,creditAmount:'0.250',
    payments:[{method:'gift_card',amount:'1.000',giftCardId:gift.id},{method:'cash',amount:'2.000'}]}
  await rows('update accounting_settings set auto_post_sales=true,default_gift_card_liability_account_id=null where tenant_id=$1',[f.a.tenantId])
  const key=crypto.randomUUID()
  const stock=()=>rows('select current_stock,reserved_stock from warehouse_stock where item_id=$1',[f.t7.sources[0].itemId])
  const before=await stock()
  expect((await sale(mixed,key)).status).toBeGreaterThanOrEqual(400)
  expect(await stock()).toEqual(before)
  expect(await rows('select current_balance from gift_cards where id=$1',[gift.id])).toEqual([{current_balance:'5.000'}])
  await rows('update accounting_settings set default_gift_card_liability_account_id=$2 where tenant_id=$1',[f.a.tenantId,f.accounts.accounts.giftCard])
  const issued=await sale(mixed,key)
  expect(issued.status).toBe(200)
  const invoice=await issued.json()
  expect((await sale(mixed,key)).status).toBe(200)
  expect(await rows('select current_balance from gift_cards where id=$1',[gift.id])).toEqual([{current_balance:'4.000'}])
  expect(await rows('select sum(debit)=sum(credit) balanced from gl_entries where voucher_id=$1',[invoice.id])).toEqual([{balanced:true}])
},120000)


it('refuses a null posting result and preserves the key for the successful retry',async()=>{
  const {f,rows,confirm,sale}=await freshSplitScenario()
  await rows('update accounting_settings set auto_post_sales=true where tenant_id=$1',[f.a.tenantId])
  const {body}=await confirm()
  const key=crypto.randomUUID()
  const post=jest.spyOn(gl,'createGLEntries').mockResolvedValueOnce(null as never)
  try{
    const result=await sale(body,key)
    expect(post).toHaveBeenCalled()
    expect(result.status).toBeGreaterThanOrEqual(400)
    expect(await rows('select id from sales where restaurant_bill_part_id=$1',[body.restaurantBillPartId])).toEqual([])
  }finally{post.mockRestore()}
  expect((await sale(body,key)).status).toBe(200)
},120000)
