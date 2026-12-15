/** @jest-environment node */
import 'fake-indexeddb/auto'
import {checkoutRecovery} from '../offline/queue'
const attempt={key:'original',kind:'sale' as const,tenantId:'A',userId:'cashier',state:'unknown' as const,checkoutId:'checkout',
 billId:'order',method:'POST' as const,endpoint:'/api/sales',body:{restaurantOrderId:'order',total:'4.750'},startedAt:1}
const sale={id:crypto.randomUUID(),restaurantOrderId:'order',restaurantOrderUpdatedAt:new Date().toISOString()}
it('requires a linked authoritative sale before creating the single completion',()=>{
 for(const reply of [null,{},'unreadable',{...sale,id:undefined},{...sale,restaurantOrderId:'other'}]){
   expect(checkoutRecovery(attempt,reply)).toEqual({state:'review',attempt})
 }
 expect(checkoutRecovery(attempt,sale)).toMatchObject({state:'complete',attempt,completion:{method:'PUT',
   endpoint:'/api/restaurant-orders/order',body:{saleId:sale.id,expectedUpdatedAt:sale.restaurantOrderUpdatedAt,skipSaleCreation:true}}})
 expect(checkoutRecovery({...attempt,method:'DELETE'},sale).state).toBe('review')
})

import {localRegister} from '@/lib/db/test-support/offline-local'
import {prepareCash,confirmCash,restore} from '../offline/queue'
import {record} from '../offline/sync'
it('persists the confirmed parent and one protected linked completion even on repeat delivery',async()=>{
 const {db,q,bill,id}=await localRegister()
 const restaurantOrderId=id()
 const context={...q,receiptPrefix:'A1223344',cashEnabled:true}
 const parent=await prepareCash(db,context,{...bill,restaurantOrderId},{request:{cartItems:[],payments:[{method:'cash',amount:'5.000'}],total:'4.750'},
   amount:'4.750',cashRetained:'4.750',change:'0.250',cashTendered:'5.000',currency:'KWD'})
 await confirmCash(db,context,parent.tail!)
 const result={actionId:parent.tail!,outcome:'confirmed',restaurantOrderId,saleId:id(),updatedAt:new Date().toISOString()}
 const abort=jest.spyOn(IDBObjectStore.prototype,'add').mockImplementationOnce(()=>{throw Error('quota')})
 try{await expect(record(db,q,[result])).rejects.toThrow()}finally{abort.mockRestore()}
 expect((await restore(db,q)).actions[0].state).toBe('queued')
 await record(db,q,[result])
 await record(db,q,[result])
 const saved=await restore(db,q)
 expect(saved.actions).toHaveLength(2)
 expect(saved.actions[0].state).toBe('confirmed')
 expect(saved.actions[1]).toMatchObject({operation:'order.complete',dependsOn:[parent.tail],restaurantOrderId,
   body:{skipSaleCreation:true,status:'completed',expectedUpdatedAt:result.updatedAt,saleId:result.saleId}})
 expect(saved.bills[0].protectedAttempt).toBe(true)
 db.close()
})
