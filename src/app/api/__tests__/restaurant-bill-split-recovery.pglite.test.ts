/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split recovery',async()=>{
  const {f,rows,sale,confirm}=splitScenario()
  const {body}=await confirm()
  const key=crypto.randomUUID()
  const first=await sale(body,key)
  expect(first.status).toBe(200)
  const original=await first.json()
  expect((await sale({...body,allocationDigest:'0'.repeat(64)},key)).status).toBe(422)
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  await rows('update items set selling_price=99 where id=$1',[f.t7.sources[0].itemId])
  await rows('update warehouse_stock set current_stock=0 where item_id=$1',[f.t7.sources[0].itemId])
  const payments=await rows('select * from payments where sale_id=$1',[original.id])
  expect(await (await sale(body,key)).json()).toMatchObject({id:original.id})
  expect(await rows('select id from sales')).toHaveLength(1)
  expect(await rows('select * from payments where sale_id=$1',[original.id])).toEqual(payments)
  await rows("update pos_opening_entries set status='open' where id=$1",[f.openings[0].id])
  await rows('update items set selling_price=3 where id=$1',[f.t7.sources[0].itemId])
  await rows('update warehouse_stock set current_stock=100 where item_id=$1',[f.t7.sources[0].itemId])
},120000)


it('posts verified late terminal money to its captured opening once without revising the submitted figures',async()=>{
  const {f,rows,split,confirm}=await freshSplitScenario()
  await rows('update accounting_settings set auto_post_sales=false where tenant_id=$1',[f.a.tenantId])
  const {body}=await confirm()
  const attemptKey=crypto.randomUUID()
  const leg={method:'knet',amount:body.total,terminalId:'LATE',businessDate:'2026-12-16'}
  const prepared=await (await split({action:'protect_payment',operation:'pos_settlement',attemptKey,
    restaurantBillPartId:body.restaurantBillPartId,expectedUpdatedAt:body.expectedUpdatedAt,
    posOpeningEntryId:f.openings[0].id,allocationDigest:body.allocationDigest,allocatedTotal:body.total,
    currency:'KWD',total:body.total,payments:[leg]})).json()
  expect(prepared.attemptRevision).toBe(1)
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  const review={action:'resolve_terminal_payment',attemptKey,decisionId:crypto.randomUUID(),decision:'verified_approved',
    expectedAttemptRevision:1,evidenceReference:'Report 123',reason:'Acquirer confirmed the original charge',
    terminalResults:[{...leg,legIndex:0,currency:'KWD',reference:'000123',result:'approved'}]}
  expect((await split(review)).status).toBe(409)
  const [closure]=await rows(`insert into pos_closing_entries(tenant_id,entry_number,opening_entry_id,pos_profile_id,user_id,branch_id,
    opening_time,status,submitted_at,submitted_by) select tenant_id,'Late',id,pos_profile_id,user_id,branch_id,opening_time,
    'submitted',now(),user_id from pos_opening_entries where id=$1 returning *`,[f.openings[0].id])
  expect((await split(review)).status).toBe(200)
  await rows('delete from idempotency_keys where tenant_id=$1',[f.a.tenantId])
  expect(await (await split(review)).json()).toMatchObject({state:'applied',attemptKey})
  expect(await rows("select pos_opening_entry_id from payments where reference='000123'")).toEqual([{pos_opening_entry_id:f.openings[0].id}])
  expect(await rows('select * from pos_closing_entries where id=$1',[closure.id])).toEqual([closure])
  expect(await rows("select metadata->'late'->>'closingEntryId' closing from activity_logs where metadata->>'attemptKey'=$1 and metadata ? 'late'",[attemptKey]))
    .toEqual([{closing:closure.id}])
},120000)
