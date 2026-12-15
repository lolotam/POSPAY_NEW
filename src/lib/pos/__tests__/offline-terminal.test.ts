/** @jest-environment node */
import 'fake-indexeddb/auto'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { prepareTerminal, confirmTerminal, restore, receipts } from '../offline/queue'
import { terminalAcknowledgement } from '../offline/documents'

const facts = {method:'knet' as const, terminalId:'T01', businessDate:'2026-12-12', amount:'4.750',currency:'KWD' as const}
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
