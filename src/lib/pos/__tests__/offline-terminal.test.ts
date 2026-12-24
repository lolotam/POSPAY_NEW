/** @jest-environment node */
import 'fake-indexeddb/auto'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { prepareTerminal, confirmTerminal, interruptCash, restore, receipts } from '../offline/queue'
import { record } from '../offline/sync'
import { quoteBill } from '../offline/cash'
import { terminalBody } from '@/lib/validation/schemas/offline-pos'
import { terminalAcknowledgement } from '../offline/documents'

const facts = {method:'knet' as const, terminalId:'T01', businessDate:'2026-12-12', amount:'4.750',currency:'KWD' as const}
it('blocks manual zero before terminal preparation',async()=>{
 const {db,q,bill}=await localRegister()
 await expect(prepareTerminal(db,q,{...bill,orderType:'delivery',deliveryFee:'0.000'},facts))
   .rejects.toThrow('DELIVERY_REQUIRES_ONLINE')
 expect((await restore(db,q)).actions).toEqual([])
 db.close()
})

it.each([
  ['card','fixed','0.250','4.500'],
  ['knet','percentage','0.475','4.275'],
  ['card',undefined,'0.000','4.750'],
] as const)('prepares and restores a real %s checkout with %s discount',async(method,discountType,discount,amount)=>{
  const {db,q,bill}=await localRegister()
  try {
    const input={...bill,discountType,discountReason:discountType?'Lunch offer':undefined,
      discountValue:discountType==='percentage'?'10':discount,discountAmount:discount}
    const {request}=quoteBill(input,{currency:'KWD',menu:[{id:bill.items[0].itemId,price:'4.750'}],links:[],taxes:[]})
    const context={...q,terminalMethods:[method],allowedActions:[...q.allowedActions,'payment.verify']}
    await prepareTerminal(db,context,input,{...facts,method,amount},request)
    const [action]=(await restore(db,context)).actions
    const saved=terminalBody.parse(action.body).request!
    expect(saved).toMatchObject({discount,total:amount,payments:[]})
    expect(saved.discountType).toBe(discountType)
    expect(saved.discountReason).toBe(input.discountReason)
    for(const extra of [{discountType:'unsupported'},{discountReason:'x'.repeat(501)},{extra:true}]){
      expect(terminalBody.safeParse({...action.body,request:{...saved,...extra}}).success).toBe(false)
    }
  } finally {db.close()}
})

it('protects a reference-free attempt across reload and never issues a paid document', async()=>{
  const {db,q:base,bill}=await localRegister()
  const q={...base,terminalMethods:['knet']}
  q.allowedActions.push('payment.verify')
  try {
    await expect(prepareTerminal(db,q,bill,facts,{total:'1.000'} as never)).rejects.toThrow()
    const pending=await prepareTerminal(db,q,bill,facts)
    const restored=await restore(db,q)
    expect(restored.bills[0].protectedAttempt).toBe(true)
    expect(restored.actions[0]).toMatchObject({state:'prepared_uncertain',body:facts})
    expect(restored.actions[0].body).not.toHaveProperty('reference')
    await expect(prepareTerminal(db,q,bill,facts)).rejects.toThrow()
    await expect(confirmTerminal(db,{...q},pending.tail!,{...facts,reference:'00042',approvalShown:false})).rejects.toThrow()
    expect(await receipts(db,q)).toEqual([])
  } finally {db.close()}
})
it.each(['card','knet'] as const)('commits the reserved automatic kitchen batch only on %s capture',async method=>{
  const {db,q:base,bill}=await localRegister()
  const q={...base,terminalMethods:[method],allowedActions:[...base.allowedActions,'payment.verify']}
  try {
    const pending=await prepareTerminal(db,q,bill,{...facts,method})
    const prepared=await restore(db,q)
    const reserved=terminalBody.parse(prepared.actions[0].body).automatic
    expect(reserved).toMatchObject({batchId:expect.any(String),items:[{quantity:1}]})
    expect(prepared.bills[0].batches??[]).toEqual([])
    expect(prepared.bills[0].items[0].sentQuantity??0).toBe(0)
    await confirmTerminal(db,q,pending.tail!,{...facts,method,reference:'00042',approvalShown:true,approvalCode:'0123'})
    const saved=await restore(db,q)
    expect(saved.bills[0].batches).toEqual([reserved])
    expect(saved.bills[0].items[0].sentQuantity).toBe(1)
    expect(saved.actions[0].frozen?.batchId).toBe(reserved!.batchId)
  } finally {db.close()}
})

it('keeps unsent portions on interruption or a failed terminal bill write',async()=>{
  const {db,q:base,bill}=await localRegister()
  const q={...base,terminalMethods:['knet'],allowedActions:[...base.allowedActions,'payment.verify']}
  try {
    const pending=await prepareTerminal(db,q,bill,facts)
    const capture=()=>confirmTerminal(db,q,pending.tail!,{...facts,reference:'00042',approvalShown:false})
    const put=IDBObjectStore.prototype.put
    const failure=jest.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,value,key){
      if(this.name==='bills')throw Error('QuotaExceeded')
      return put.call(this,value,key)
    })
    try {await expect(capture()).rejects.toThrow()} finally {failure.mockRestore()}
    interruptCash(q,pending.tail!)
    await expect(capture()).rejects.toThrow('Unavailable')
    const saved=await restore(db,q)
    expect(saved.actions[0].state).toBe('prepared_uncertain')
    expect(saved.actions[0].capture).toBeUndefined()
    expect(saved.bills[0]).toEqual(pending)
  } finally {db.close()}
})

it('releases only the reserved portions on a resolved terminal decline and keeps prior sends',async()=>{
  const {db,q:base,bill}=await localRegister()
  const q={...base,terminalMethods:['knet'],allowedActions:[...base.allowedActions,'payment.verify']}
  try {
    const input={...bill,items:[{...bill.items[0],quantity:3,sentQuantity:1}]}
    const pending=await prepareTerminal(db,q,input,facts)
    const actionId=pending.tail!
    await confirmTerminal(db,q,actionId,{...facts,reference:'00042',approvalShown:false})
    const captured=(await restore(db,q)).bills[0]
    expect(captured.items[0].sentQuantity).toBe(3)
    expect(captured.batches?.[0].items[0].quantity).toBe(2)
    await record(db,q,[{actionId,outcome:'resolved'}])
    await record(db,q,[{actionId,outcome:'resolved'}])
    const saved=await restore(db,q)
    expect(saved.bills[0].items[0].sentQuantity).toBe(1)
    expect(saved.bills[0].batches??[]).toEqual([])
    expect(saved.actions[0].frozen?.batchId).toBe(captured.batches![0].batchId)
  } finally {db.close()}
})

it('does not undo a server-confirmed terminal ticket on a stale resolution',async()=>{
  const {db,q:base,bill,id}=await localRegister()
  const q={...base,terminalMethods:['card'],allowedActions:[...base.allowedActions,'payment.verify']}
  try {
    const restaurantOrderId=id()
    const card={...facts,method:'card' as const}
    const pending=await prepareTerminal(db,q,{...bill,restaurantOrderId},card)
    const actionId=pending.tail!
    const confirmed=await confirmTerminal(db,q,actionId,{...card,reference:'00043',approvalShown:true,approvalCode:'0124'})
    await record(db,q,[{actionId,outcome:'confirmed',saleId:id(),restaurantOrderId,updatedAt:new Date().toISOString()}])
    await record(db,q,[{actionId,outcome:'resolved'}])
    const saved=await restore(db,q)
    expect(saved.actions[0].state).toBe('confirmed')
    expect(saved.bills[0].items[0].sentQuantity).toBe(1)
    expect(saved.bills[0].batches?.map(batch=>batch.batchId)).toEqual([confirmed.frozen!.batchId])
  } finally {db.close()}
})

it('signs capture separately, preserves the kitchen batch and prints only an unverified acknowledgement',async()=>{
  const {db,q:base,bill}=await localRegister()
  const q={...base,terminalMethods:['knet']}
  q.allowedActions.push('payment.verify')
  try {
    const pending=await prepareTerminal(db,q,bill,facts)
    const [before]=(await restore(db,q)).actions
    const evidence={...facts,reference:'00042',approvalShown:true}
    await expect(confirmTerminal(db,q,pending.tail!,evidence)).rejects.toThrow()
    const capture={...evidence,approvalCode:'0123'}
    await expect(confirmTerminal(db,q,pending.tail!,{...capture,pan:'123'} as typeof capture)).rejects.toThrow()
    await confirmTerminal(db,q,pending.tail!,capture)
    const [after]=(await restore(db,q)).actions
    expect(after).toMatchObject({state:'queued',commandDigest:before.commandDigest,body:before.body,
      frozen:before.frozen,capture:{...capture,signature:expect.any(String)}})
    expect(after.frozen?.batchId).toBeDefined()
    expect((after.body as {automatic?:object}).automatic).toMatchObject({batchId:after.frozen?.batchId,items:[{quantity:1}]})
    expect(terminalAcknowledgement(after,'en')).toContain('Unverified')
    expect(terminalAcknowledgement(after,'ar')).toContain('00042')
    expect(await receipts(db,q)).toEqual([])
    await expect(confirmTerminal(db,q,pending.tail!,capture)).rejects.toThrow()
  } finally {db.close()}
})

it('requires a signed buyer before terminal preparation',async()=>{
  const {db,q,bill}=await localRegister()
  try{
    const buyer={...bill,customerId:crypto.randomUUID()}
    const context={...q,terminalMethods:['knet'],allowedActions:[...q.allowedActions,'payment.verify']}
    await expect(prepareTerminal(db,context,buyer,facts)).rejects.toThrow('Unavailable')
    expect((await restore(db,context)).actions).toHaveLength(0)
    await prepareTerminal(db,{...context,customerIds:[buyer.customerId]},buyer,facts)
  }finally{db.close()}
})
