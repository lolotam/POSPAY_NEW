/** @jest-environment node */
import 'fake-indexeddb/auto'
import {localRegister} from '@/lib/db/test-support/offline-local'
import {prepareCash,confirmCash,restore,accept,receipts} from '../offline/queue'
import {pendingBatch} from '../offline/sync'
export async function registerCash(){
 const {q,bill,db}=await localRegister()
 const quote={request:{cartItems:[],payments:[{method:'cash',amount:'5.000'}],total:'4.750'},
   currency:'KWD',cashTendered:'5.000',change:'0.250',cashRetained:'4.750',amount:'4.750'}
 const context={...q,receiptPrefix:'ABCDE123',cashEnabled:true}
 return {db,q:context,bill,quote,start:()=>prepareCash(db,context,bill,quote)}
}
it('protects provisional zero and stale accepted cash',async()=>{
 const {db,q,bill,quote}=await registerCash()
 const draft={...bill,orderType:'delivery' as const,deliveryFee:'0.000'}
 await expect(prepareCash(db,q,draft,quote)).rejects.toThrow('DELIVERY_REQUIRES_ONLINE')
 await expect(prepareCash(db,q,{...draft,restaurantOrderId:'o',confirmedVersion:'2',
   deliveryEvidence:{version:'1',fee:'0.000'}},quote)).rejects.toThrow('DELIVERY_SETTLEMENT_REQUIRES_ONLINE')
 expect(await receipts(db,q)).toEqual([])
 db.close()
})

it('allows one prompt after commit, one original receipt, and no duplicate collection across tabs',async()=>{
 const {db,q,start}=await registerCash()
 const starts=await Promise.allSettled([start(),start()])
 expect(starts.filter(r=>r.status==='fulfilled')).toHaveLength(1)
 const pending=await restore(db,q)
 expect(pending.actions[0]).toMatchObject({state:'prepared_uncertain',operation:'sale.create',body:{offlineReceiptNo:'OFF-ABCDE123-00000001'}})
 expect(pending.bills[0]).toMatchObject({protectedAttempt:true})
 expect(pendingBatch(pending.actions)).toHaveLength(0)
 expect(await receipts(db,q)).toHaveLength(0)
 await expect(accept(db,q,pending.bills[0],'line.update',{})).rejects.toThrow()
 const finish=()=>confirmCash(db,q,pending.actions[0].actionId)
 const results=await Promise.allSettled([finish(),finish()])
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
 expect((await restore(db,q)).actions).toHaveLength(1)
 expect(await receipts(db,q)).toMatchObject([{receiptReference:'OFF-ABCDE123-00000001',change:'0.250'}])
 await expect(start()).rejects.toThrow()
 db.close()
})
it.each(['actions','bills','installation','receipts'])('retains uncertain evidence when the final %s write fails',async store=>{
 const {db,q,start}=await registerCash()
 const bill=await start()
 const put=IDBObjectStore.prototype.put
 const mock=jest.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,v,k){
   if(this.name===store)throw Error('QuotaExceeded')
   return put.call(this,v,k)
 })
 try{await expect(confirmCash(db,q,bill.tail!)).rejects.toThrow()}finally{mock.mockRestore()}
 expect((await restore(db,q)).actions[0].state).toBe('prepared_uncertain')
 expect(await receipts(db,q)).toHaveLength(0)
 await expect(start()).rejects.toThrow()
 db.close()
})
it('does not prompt on denied authority or failed encryption',async()=>{
 const {q,start,db}=await registerCash()
 await expect(prepareCash(db,{...q,check:async()=>0},(await localRegister()).bill,{} as never)).rejects.toThrow()
 const encryption=jest.spyOn(crypto.subtle,'encrypt').mockRejectedValueOnce(Error('encrypt'))
 try{await expect(start()).rejects.toThrow()}finally{encryption.mockRestore()}
 expect((await restore(db,q)).actions).toHaveLength(0)
 db.close()
})

it('claims an original once before printing and persists copy ownership across reloads',async()=>{
 const {start,q,db}=await registerCash()
 const {claimReceipt}=await import('../offline/queue')
 await confirmCash(db,q,(await start()).tail!)
 const [receipt]=await receipts(db,q)
 const result=await Promise.all([claimReceipt(db,q,receipt.receiptReference),claimReceipt(db,q,receipt.receiptReference)])
 expect(result.sort()).toEqual(['copy','original'])
 expect((await receipts(db,q))[0].printOwnership).toBe('copy')
 await expect(claimReceipt(db,{...q,scope:{...q.scope,userId:crypto.randomUUID()}},receipt.receiptReference)).rejects.toThrow()
 db.close()
})

it('reserves outstanding kitchen work but only submits the reserved UUID when cash commits',async()=>{
 const {start,q,db}=await registerCash()
 const initial=await start()
 const pending=await restore(db,q)
 const reserved=(pending.actions[0].body as {automatic:{batchId:string}}).automatic
 expect(reserved).toMatchObject({batchId:expect.any(String)})
 expect(initial.batches??[]).toEqual([])
 expect(initial.items[0].sentQuantity??0).toBe(0)
 const paid=await confirmCash(db,q,initial.tail!)
 expect(paid.batches?.[0]).toEqual(reserved)
 expect(paid.items[0].sentQuantity).toBe(1)
 expect((await restore(db,q)).actions[0].frozen?.batchId).toBe(reserved.batchId)
 db.close()
})

it('reads the protected flag from persisted bill evidence even when a caller supplies a stale editable projection',async()=>{
 const {db,q,start}=await registerCash()
 const protectedBill=await start()
 await expect(accept(db,q,{...protectedBill,protectedAttempt:false},'line.update',{})).rejects.toThrow('Unavailable')
 expect((await restore(db,q)).actions).toHaveLength(1)
 db.close()
})

it('refuses a customer bill before reservation while customer loyalty is unavailable',async()=>{
 const {db,q,bill,quote}=await registerCash()
 await expect(prepareCash(db,q,{...bill,customerId:crypto.randomUUID()},quote)).rejects.toThrow('Unavailable')
 expect((await restore(db,q)).actions).toEqual([])
 db.close()
})

it('prepares cash for a buyer included in this signed snapshot',async()=>{
 const {db,q,bill,quote}=await registerCash()
 try{
   const customerId=crypto.randomUUID()
   const authorized={...q,customerIds:[customerId]}
   await prepareCash(db,authorized,{...bill,customerId},quote)
   expect((await restore(db,authorized)).actions[0]).toMatchObject({body:{request:{customerId}}})
 }finally{db.close()}
})
