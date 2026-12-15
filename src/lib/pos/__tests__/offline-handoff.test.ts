/** @jest-environment node */
import {submitPortions,disposition,freezeBatch,canPresent,type LocalBill} from '../offline/queue'
import {installationKey} from '../offline/crypto'
it('keeps submitted snapshots independent of later changes and never repeats an uncertain original',async()=>{
 const id=()=>crypto.randomUUID()
 const input:LocalBill={clientOrderId:id(),orderType:'takeaway',localRevision:1,items:[{id:id(),itemId:id(),itemName:'Tea',quantity:2,unitPrice:'1.000',notes:'Hot'}]}
 const sent=submitPortions(input)
 expect(sent.batch.items[0]).toMatchObject({quantity:2,notes:'Hot'})
 expect(input.items[0].sentQuantity).toBeUndefined()
 expect(sent.bill.items[0].sentQuantity).toBe(2)
 expect(()=>submitPortions(sent.bill)).toThrow()
 const more=submitPortions({...sent.bill,items:[{...sent.bill.items[0],quantity:3}]})
 expect(more.batch.batchId).not.toEqual(sent.batch.batchId)
 expect(more.batch.items[0].quantity).toBe(1)
 const first=disposition(sent.batch,'uncertain')
 expect(canPresent(first,false)).toBe(false)
 const second=disposition(first,'handed')
 expect(second.history.map(h=>h.revision)).toEqual([1,2,3])
 expect(canPresent(sent.batch,true)).toBe(false)
 const key=(await installationKey()).privateKey
 const proof=await freezeBatch(second,key)
 expect(proof.frozenRevision).toBe(3)
 expect((await freezeBatch(first,key)).historyDigest).not.toBe(proof.historyDigest)
 expect(sent.batch.history).toHaveLength(1)
 await expect(freezeBatch({...second,history:second.history.slice(1)},key)).rejects.toThrow()
})

it('allows no automatic allocation on a bill whose portions are all sent',async()=>{
 const {automaticBatch}=await import('../offline/queue')
 expect(automaticBatch({orderType:'takeaway',clientOrderId:'o',localRevision:0,
   items:[{id:'line',itemId:'i',unitPrice:'2.000',quantity:1,sentQuantity:1}]})).toBeUndefined()
})
