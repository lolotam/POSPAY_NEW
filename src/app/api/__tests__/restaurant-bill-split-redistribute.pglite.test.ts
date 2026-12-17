/** @jest-environment node */
import * as roles from '@/lib/auth/roles'
import {NextResponse} from 'next/server'
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split redistribute',async()=>{
  const {rows,sale,split,confirm}=splitScenario()
  const {saved,body}=await confirm(undefined,3)
  const invoice=await (await sale(body)).json()
  const expectedUpdatedAt=invoice.updatedAt
  const {previewDigest}=await (await split({action:'preview',operation:'merge_unpaid',expectedUpdatedAt})).json()
  for(const permission of ['manageRestaurantOrders','createSales','manageSales']){
    const guard=jest.spyOn(roles,'requirePermission').mockImplementation((_,key)=>
      permission===key?NextResponse.json({error:'Denied'},{status:403}):null)
    try{
      for(const data of [{action:'preview',operation:'merge_unpaid'},{action:'merge_unpaid',previewDigest}]){
        expect((await split({...data,expectedUpdatedAt})).status).toBe(403)
      }
    }finally{guard.mockRestore()}
  }
  const original=()=>rows('select * from restaurant_bill_part_lines where part_id=$1 order by id',[body.restaurantBillPartId])
  const history=await original()
  const merged=await split({action:'merge_unpaid',expectedUpdatedAt,previewDigest})
  expect(merged.status).toBe(200)
  expect(await rows('select total,mode from restaurant_bill_parts where id<>$1',[saved.split.parts[0].id]))
    .toEqual([{total:'3.500',mode:'remaining'}])
  const remaining=await merged.json()
  const proposal={expectedUpdatedAt:remaining.updatedAt,mode:'equal',partCount:2}
  const preview=await (await split({...proposal,action:'preview',operation:'resplit_unpaid'})).json()
  const next=await split({...proposal,action:'resplit_unpaid',previewDigest:preview.previewDigest})
  expect(next.status).toBe(200)
  const current=await rows('select id,part_no,total from restaurant_bill_parts where order_id=$1 order by part_no',[body.restaurantOrderId])
  expect(current.map(row=>row.part_no)).toEqual([1,2,3])
  expect(current.map(row=>row.total)).toEqual(['1.750','1.750','1.750'])
  expect(current[0].id).toBe(body.restaurantBillPartId)
  expect(current.map(row=>row.id)).not.toContain(remaining.split.parts[0].id)
  expect(await original()).toEqual(history)
  expect((await split({...proposal,action:'resplit_unpaid',previewDigest:preview.previewDigest})).status).toBe(409)
},120000)

it('redivides a single remaining 6.666 with sparse numbers and fresh identities',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,split}=await freshSplitScenario()
  await singleProduct(f.shared)
  const {body}=await confirm(undefined,3)
  const first=await (await sale(body)).json()
  const merge={expectedUpdatedAt:first.updatedAt}
  const proposal=await (await split({...merge,action:'preview',operation:'merge_unpaid'})).json()
  const merged=await (await split({...merge,action:'merge_unpaid',previewDigest:proposal.previewDigest})).json()
  expect(merged.split.parts[0].total).toBe('6.666')
  const draft={expectedUpdatedAt:merged.updatedAt,mode:'equal',partCount:2}
  const {previewDigest}=await (await split({...draft,action:'preview',operation:'resplit_unpaid'})).json()
  const final=await (await split({...draft,action:'resplit_unpaid',previewDigest})).json()
  expect(final.split.allocationDigest).not.toBe(merged.split.allocationDigest)
  expect(final.split.parts.map((p:{total:string})=>p.total)).toEqual(['3.333','3.333'])
  expect(await rows(`select metadata->>'operation' operation from activity_logs where entity_id=$1
    and metadata->>'operation' in ('merge_unpaid','resplit_unpaid') order by operation`,[t7.order.id]))
    .toEqual([{operation:'merge_unpaid'},{operation:'resplit_unpaid'}])
},120000)
