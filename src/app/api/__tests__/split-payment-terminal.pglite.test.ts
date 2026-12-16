/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'
import {authWithCompany} from '@/lib/auth'

it('split payment terminal',async()=>{
  const {rows,split,confirm}=splitScenario()
  const {saved,body}=await confirm()
  const attemptKey=crypto.randomUUID()
  const leg={terminalId:'TERM01',businessDate:'2026-12-16'}
  const terms={action:'protect_payment',attemptKey,operation:'pos_settlement',expectedUpdatedAt:saved.updatedAt,
    restaurantBillPartId:body.restaurantBillPartId,allocationDigest:body.allocationDigest,allocatedTotal:body.total,
    currency:'KWD',total:body.total,payments:[{method:'knet',amount:body.total,...leg}]}
  expect((await split(terms,attemptKey)).status).toBe(400)
  const key=crypto.randomUUID()
  const prepare=await split(terms,key)
  expect(prepare.status).toBe(200)
  const protectedBill=await prepare.json()
  expect(await (await split(terms,key)).json()).toEqual(protectedBill)
  expect((await split({...terms,total:'1.000'},key)).status).toBe(422)
  expect((await split({action:'undo',expectedUpdatedAt:protectedBill.updatedAt})).status).toBe(409)
  const evidence={action:'record_terminal_evidence',attemptKey,legIndex:0,...leg,expectedAttemptRevision:1,reference:'000042',
    capturedAt:'2026-12-16T15:10:30+03:00',actualAmount:'1.500',currency:'KWD',outcome:'approved'}
  for(const invalid of [{expectedAttemptRevision:2},{legIndex:4},{terminalId:'T2'}]){
    const rejected=await split({...evidence,...invalid})
    const stale='expectedAttemptRevision' in invalid
    expect(rejected.status).toBe(stale?409:400)
    expect(await rejected.json()).toMatchObject({error:stale?'SPLIT_REVISION':'SPLIT_LEG'})
  }
  expect(await (await split(evidence)).json()).toMatchObject({state:'review',attemptRevision:2})
  expect((await split(evidence)).status).toBe(409)
  expect(await rows('select id from payments')).toHaveLength(0)
  const resolution={action:'resolve_terminal_payment',decision:'verified_compensated',attemptKey,
    expectedAttemptRevision:2,decisionId:crypto.randomUUID(),evidenceReference:'report 42',reason:'Partial terminal approval reversed',
    cashReceived:'0.000',cashReturned:'0.000',terminalResults:[{legIndex:0,...leg,method:'knet',currency:'KWD',
      reference:'000042',amount:'1.500',result:'approved',compensation:{kind:'reversal',amount:'1.500',
        currency:'KWD',originalReference:'000042',reference:'000043',status:'confirmed',completedAt:'2026-12-16T15:30:00+03:00'}}]}
  expect((await split({...resolution,cashReceived:'1.000'})).status).toBe(400)
  expect(await (await split(resolution)).json()).toMatchObject({state:'compensated'})
  expect(await (await split(resolution)).json()).toMatchObject({state:'compensated'})
  expect(await (await split({...resolution,decisionId:crypto.randomUUID()})).json()).toMatchObject({state:'compensated'})
  expect((await split({...terms,expectedUpdatedAt:protectedBill.updatedAt})).status).toBe(409)
  expect(await rows("select id from activity_logs where metadata->>'attemptKey'=$1 and metadata ? 'closed'",[attemptKey])).toHaveLength(1)
  expect(await rows('select id from restaurant_bill_parts where pending_attempt_key is not null')).toHaveLength(0)
  expect(await rows('select id from payments')).toHaveLength(0)
},120000)

it('holds a mixed plan until every approved terminal leg and cash have been returned',async()=>{
  const {f,confirm,split,sale,rows}=await freshSplitScenario()
  const {body}=await confirm()
  const attemptKey=crypto.randomUUID()
  const payments=[{method:'cash',amount:'0.250'},
    ...['knet','card'].map((method,i)=>({method,amount:'1.500',terminalId:'T'+i,businessDate:'2026-12-16'}))]
  const terms={action:'protect_payment',operation:'pos_settlement',attemptKey,payments,
    posOpeningEntryId:f.openings[0].id,restaurantBillPartId:body.restaurantBillPartId,allocatedTotal:body.total,
    total:body.total,currency:'KWD',allocationDigest:body.allocationDigest,expectedUpdatedAt:body.expectedUpdatedAt}
  const prepared=await (await split(terms)).json()
  expect(prepared).toMatchObject({attemptRevision:1,state:'pending'})
  const terminalResults=payments.slice(1).map((leg,i)=>({...leg,legIndex:i+1,currency:'KWD',reference:'0000'+i,
    result:'approved',compensation:{kind:'refund',reference:'0001'+i,originalReference:'0000'+i,
      amount:leg.amount,currency:'KWD',status:'confirmed',completedAt:'2026-12-16T17:00:00Z'}}))
  const evidence={action:'record_terminal_evidence',attemptKey,legIndex:1,terminalId:'T0',businessDate:'2026-12-16',
    reference:'00000',actualAmount:'1.500',currency:'KWD',capturedAt:'2026-12-16T15:00:00Z',
    outcome:'approved',expectedAttemptRevision:1}
  expect(await (await split(evidence)).json()).toMatchObject({state:'pending',attemptRevision:2})
  expect(await (await split({...evidence,legIndex:2,terminalId:'T1',reference:'00001',outcome:'unknown',
    expectedAttemptRevision:2})).json()).toMatchObject({state:'review',attemptRevision:3})
  const resolve={action:'resolve_terminal_payment',attemptKey,decisionId:crypto.randomUUID(),decision:'verified_compensated',
    expectedAttemptRevision:3,evidenceReference:'T7',reason:'Both receipts refunded',cashReceived:'0.250',cashReturned:'0.250',terminalResults}
  for(const mutation of [{cashReturned:'0.249'},{terminalResults:terminalResults.slice(1)},
    {terminalResults:terminalResults.map(r=>({...r,compensation:{...r.compensation,reference:'DUP'}}))}]){
    expect((await split({...resolve,...mutation})).status).toBe(400)
  }
  expect((await sale(body)).status).toBe(409)
  expect(await (await split(resolve)).json()).toMatchObject({state:'compensated'})
  expect(await rows('select id from sales where restaurant_bill_part_id=$1',[body.restaurantBillPartId])).toEqual([])
},120000)

it('keeps the attempt with its originating cashier across manager approval and key cleanup',async()=>{
  const {f,rows,split,sale,confirm}=await freshSplitScenario()
  const {body}=await confirm()
  const attemptKey=crypto.randomUUID()
  const leg={method:'knet',amount:body.total,terminalId:'ACTORS',businessDate:'2026-12-16'}
  const terms={action:'protect_payment',operation:'pos_settlement',attemptKey,restaurantBillPartId:body.restaurantBillPartId,
    expectedUpdatedAt:body.expectedUpdatedAt,allocationDigest:body.allocationDigest,allocatedTotal:body.total,
    posOpeningEntryId:f.openings[0].id,total:body.total,currency:'KWD',payments:[leg]}
  const prepared=await (await split(terms)).json()
  const review={action:'resolve_terminal_payment',decision:'verified_approved',decisionId:crypto.randomUUID(),
    attemptKey,expectedAttemptRevision:1,reason:'Verified by manager',evidenceReference:'Z report',
    terminalResults:[{...leg,legIndex:0,currency:'KWD',reference:'000089',result:'approved'}]}
  const manager={user:{id:f.colleague,tenantId:f.a.tenantId,role:'owner',isOwner:true,mode:'company',businessType:'restaurant',tenantSlug:'kitchen-a'}}
  await rows('update accounting_settings set auto_post_sales=false where tenant_id=$1',[f.a.tenantId])
  const cashier=await authWithCompany()
  const auth=authWithCompany as jest.Mock
  auth.mockResolvedValue(manager)
  const result=await split(review)
  expect(result.status).toBe(200)
  const invoice=await result.json()
  const retry=()=>sale({...body,paymentMethod:undefined,amountPaid:undefined,expectedUpdatedAt:prepared.updatedAt,
    attemptKey,intentDigest:prepared.intentDigest,payments:[{method:'knet',amount:body.total,reference:'000089'}]},attemptKey)
  expect((await retry()).status).toBe(403)
  await rows('delete from idempotency_keys where tenant_id=$1',[f.a.tenantId])
  expect(await (await split(review)).json()).toMatchObject({state:'applied',saleId:invoice.id})
  auth.mockResolvedValue({...cashier,user:{...cashier!.user,accountId:crypto.randomUUID()}})
  expect([401,403]).toContain((await retry()).status)
  auth.mockResolvedValue(cashier)
  expect(await (await retry()).json()).toMatchObject({id:invoice.id})
  expect(await rows('select received_by,reference from payments where sale_id=$1',[invoice.id]))
    .toEqual([{received_by:f.cashier,reference:'000089'}])
  expect(await rows("select user_id from activity_logs where metadata->>'attemptKey'=$1 and metadata ? 'closed'",[attemptKey]))
    .toEqual([{user_id:f.colleague}])
},120000)
