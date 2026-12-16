/** @jest-environment node */
import {authWithCompany} from '@/lib/auth'
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split sale detail',async()=>{
  const {f,rows,sale,detail,confirm}=splitScenario()
  const {body}=await confirm()
  const invoice=await (await sale(body)).json()
  await rows("update restaurant_tables set name='REUSED' where id=$1",[f.t7.order.tableId])
  const response=await detail(invoice.id)
  expect(response.status).toBe(200)
  const snapshot=await response.json()
  for(const item of snapshot.items)expect(item).not.toHaveProperty('restaurantAllocatedCost')
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce(null)
  expect([401,403]).toContain((await detail(invoice.id)).status)
  expect((await detail(crypto.randomUUID())).status).toBe(404)
  expect(snapshot.restaurantReceiptEvidence.lines).toHaveLength(2)
  expect(JSON.stringify(snapshot.restaurantReceiptEvidence)).not.toContain('allocatedCost')
  expect(snapshot).toMatchObject({restaurantPartNo:1,restaurantPartCount:2,restaurantTableName:'T7',
    restaurantAllocatedTotal:'3.250',restaurantReceiptEvidence:{lines:expect.any(Array)}})
},120000)

it('retains thirty separate receipts across both entry directions and table changes',async()=>{
  const seen=new Set<string>()
  for(let i=0;i<15;i++){
    const {f,t7,confirm,order,sale,detail,partBody,rows}=await freshSplitScenario(true)
    const {saved,body}=await confirm(undefined,2)
    let expectedUpdatedAt=saved.updatedAt
    for(const index of [1,0]){
      const part=saved.split.parts[index]
      const response=(i+index)%2===0?
        await order({status:'completed',restaurantBillPartId:part.id,allocationDigest:body.allocationDigest,
          expectedUpdatedAt,total:part.total,posOpeningEntryId:f.openings[0].id,payments:[{method:'cash',amount:part.total}]}):
        await sale(partBody(part,expectedUpdatedAt,body.allocationDigest))
      expect(response.status).toBe(200)
      const invoice=await response.json()
      expectedUpdatedAt=invoice.updatedAt
      seen.add(invoice.invoiceNo)
      expect(invoice.unsettledPartCount).toBe(index)
      const read=async()=>await (await detail(invoice.id)).json()
      const original=await read()
      expect(original).toMatchObject({restaurantPartNo:index+1,restaurantPartCount:2,
        restaurantAllocatedTotal:'2.625',restaurantLoyaltyReduction:'0.000'})
      await rows('update restaurant_tables set name=$1 where id=$2',[crypto.randomUUID(),t7.order.tableId])
      const copy=await read()
      expect(copy.restaurantTableName).toBe(original.restaurantTableName)
      expect(copy.restaurantReceiptEvidence).toEqual(original.restaurantReceiptEvidence)
      expect(copy.receipt.payments).toEqual(original.receipt.payments)
    }
    expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
      .toEqual([{current_order_id:null}])
  }
  expect(seen.size).toBe(30)
},360000)
