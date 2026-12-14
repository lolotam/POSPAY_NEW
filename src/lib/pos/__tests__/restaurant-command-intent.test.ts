import {beginIntent,persistAttempt,getPendingAttempt,submitCheckout,restaurantCommandSucceeded} from '../checkout-intent'
it.each(['PUT','DELETE','POST'] as const)('recovers exact %s',async method=>{
 const scope={tenantId:'a',userId:'u',kind:'sale' as const}
 const intent=beginIntent(scope)
 const request={method,endpoint:'/api/restaurant-orders/bill',body:{quantity:1}}
 expect(persistAttempt(intent,request)).toBe(true)
 const attempt=getPendingAttempt(scope)!
 const fetchImpl=jest.fn().mockResolvedValue({status:200,json:async()=>({})})
 await submitCheckout({attempt,fetchImpl})
 expect(fetchImpl).toHaveBeenCalledWith(request.endpoint,expect.objectContaining({method,body:JSON.stringify(request.body),
  headers:expect.objectContaining({'Idempotency-Key':intent.key})}))
})
it('checks a real empty send',()=>{
 const order={id:'o',updatedAt:new Date().toISOString(),items:[]}
 expect(restaurantCommandSucceeded('send',{order,batch:null,sentQuantity:0})).toBe(true)
 expect(restaurantCommandSucceeded('send',{order,batch:null,sentQuantity:1})).toBe(false)
})

import { kitchenOutcome } from '../checkout-intent'
it('requires consistent confirmed work for partial results',()=>{
 const data={id:'a',outcome:'partial',items:[{id:'x',quantity:2,status:'ready'},{id:'y',quantity:1,status:'pending'}],
 results:[{itemId:'x',quantity:2,status:'ready',outcome:'updated'},{itemId:'y',quantity:1,status:'pending',outcome:'failed',code:'KITCHEN_LINE_UPDATE_FAILED'}]}
 expect(kitchenOutcome(data,'a','all_ready')).toBe('partial')
 expect(kitchenOutcome({...data,outcome:'complete'},'a','all_ready')).toBe('unknown')
 expect(kitchenOutcome(data,'a','mark_served')).toBe('unknown')
 expect(kitchenOutcome(null,'a','all_ready')).toBe('unknown')
})

it('logs only the age and route of a transaction beyond ten minutes',async()=>{
 const {checkKitchenDuration}=await import('../kitchen-duration')
 const report=jest.fn()
 checkKitchenDuration('kitchen.prepare',0,()=>600000,report)
 expect(report).not.toHaveBeenCalled()
 checkKitchenDuration('kitchen.prepare',0,()=>600001,report)
 expect(report).toHaveBeenCalledWith({route:'kitchen.prepare',ageMs:600001})
})

it('recovers one interrupted creation by actor and reuses the accepted identity for the next line',async()=>{
 const {createRestaurantQueue}=await import('../restaurant-queue')
 const owner=()=>({tenantId:'qt',userId:'qu'})
 const order={id:'q',updatedAt:new Date().toISOString(),items:[{id:'x',quantity:1,unsentQuantity:1}]}
 const request=jest.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValue({ok:true,json:async()=>order})
 const first=createRestaurantQueue(request,owner)
 await expect(first.add({orderType:'takeaway'},{itemId:'x'})).rejects.toThrow()
 const reopened=createRestaurantQueue(request,owner)
 expect(await reopened.resume()).toMatchObject({id:'q'})
 expect(request.mock.calls[1]).toEqual(request.mock.calls[0])
 await reopened.add({}, {itemId:'y'})
 expect(request.mock.calls[2][0]).toBe('/api/restaurant-orders/q/items')
 expect(request.mock.calls[2][1].headers['Idempotency-Key']).not.toEqual(request.mock.calls[1][1].headers['Idempotency-Key'])
})

it('requires confirmed inactive departure and a dated acknowledgement',()=>{
 const at=new Date().toISOString()
 expect(restaurantCommandSucceeded('bump',{id:'a',active:true,leftScreenAt:at})).toBe(false)
 expect(restaurantCommandSucceeded('bump',{id:'a',active:false,leftScreenAt:at})).toBe(true)
 expect(restaurantCommandSucceeded('acknowledge',{id:'n',acknowledgedAt:'bad'})).toBe(false)
 expect(restaurantCommandSucceeded('acknowledge',{id:'n',acknowledgedAt:at,acknowledged:true})).toBe(true)
})
it('refuses repeated identities and invalid skipped states even when totals match',()=>{
 const line={id:'x',quantity:1,status:'ready'}
 const result={itemId:'x',quantity:1,status:'ready',outcome:'updated'}
 expect(kitchenOutcome({id:'a',items:[line,line],results:[result],outcome:'complete'},'a','all_ready')).toBe('unknown')
 expect(kitchenOutcome({id:'a',items:[{...line,status:'bogus'}],results:[{...result,status:'bogus',outcome:'skipped'}],outcome:'skipped'},'a','all_ready')).toBe('unknown')
})
