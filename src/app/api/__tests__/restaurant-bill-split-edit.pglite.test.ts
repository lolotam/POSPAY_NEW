/** @jest-environment node */
import {splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split edit',async()=>{
  const {rows,f,split,confirm}=splitScenario()
  const {saved}=await confirm()
  const draft={mode:'equal',partCount:3,expectedUpdatedAt:saved.updatedAt}
  const preview=await (await split({...draft,action:'preview',operation:'replace'})).json()
  const result=await split({...draft,action:'replace',previewDigest:preview.previewDigest})
  expect(result.status).toBe(200)
  const replaced=await result.json()
  await rows(`create function fail_split_audit() returns trigger language plpgsql as $$
    begin raise exception 'audit rollback'; end $$`)
  await rows(`create trigger reject_split_audit before insert on activity_logs for each row
    when (new.entity_type='restaurant_order') execute function fail_split_audit()`)
  try{
    const attempt=await split({action:'undo',expectedUpdatedAt:replaced.updatedAt}).catch(()=>null)
    expect(attempt?.ok??false).toBe(false)
    expect(await rows('select split_allocation_digest from restaurant_orders where id=$1',[f.t7.order.id]))
      .toEqual([{split_allocation_digest:replaced.split.allocationDigest}])
  }finally{await rows('drop trigger reject_split_audit on activity_logs')}
  expect(replaced.split.parts[0].id).toBe(saved.split.parts[0].id)
  expect(replaced.split.allocationDigest).not.toEqual(saved.split.allocationDigest)
  let current=replaced
  for(let n=0;n<20;n++){
    const draft={mode:'equal',partCount:n%2===0?2:3,expectedUpdatedAt:current.updatedAt}
    const {previewDigest}=await (await split({...draft,action:'preview',operation:'replace'})).json()
    const next=await split({...draft,action:'replace',previewDigest})
    expect(next.status).toBe(200)
    const saved=await next.json()
    if(draft.partCount===2){
      expect(await rows('select id from restaurant_bill_parts where id=$1',[current.split.parts[2].id])).toEqual([])
    }
    expect(Date.parse(saved.updatedAt)).toBeGreaterThan(Date.parse(current.updatedAt))
    expect(saved.split.parts[0].id).toBe(current.split.parts[0].id)
    expect(saved.split.allocationDigest).not.toBe(current.split.allocationDigest)
    expect((await split({action:'undo',expectedUpdatedAt:current.updatedAt})).status).toBe(409)
    expect(await rows('select count(*)::int n from restaurant_bill_parts where order_id=$1',[f.t7.order.id]))
      .toEqual([{n:draft.partCount}])
    expect(await rows('select id from sales where restaurant_order_id=$1',[f.t7.order.id])).toEqual([])
    current=saved
  }
  expect((await split({action:'undo',expectedUpdatedAt:current.updatedAt})).status).toBe(200)
  expect(await rows('select id from restaurant_bill_part_lines where order_id=$1',[f.t7.order.id])).toEqual([])
  expect(await rows('select split_mode,split_allocation_digest from restaurant_orders where id=$1',[f.t7.order.id]))
    .toEqual([{split_mode:null,split_allocation_digest:null}])
},120000)
