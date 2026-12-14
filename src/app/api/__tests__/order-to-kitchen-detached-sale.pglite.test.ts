/** @jest-environment node */
import {bill,pay,unchanged} from '@/lib/db/test-support/kitchen-settlement'
it.each(['absent','type','wrong','hold'])('refuses detached sale %s',async scenario=>{
 const body=await bill()
 const request={...body,restaurantOrderId:['absent','hold'].includes(scenario)?undefined:body.restaurantOrderId,
 orderType:scenario==='type'?undefined:scenario==='wrong'?'delivery':body.orderType,
 heldSaleId:scenario==='hold'?crypto.randomUUID():undefined}
 expect([400,409]).toContain((await pay(request)).status)
 await unchanged(body.restaurantOrderId)
})
