/** @jest-environment node */
import { commands } from '@/lib/db/test-support/offline-commands'
import { call, login } from '@/lib/db/test-support/offline-fixture'
import { POST } from '../pos/offline/terminal-reports/route'

it('requires original branch and a complete current review set, matches once and retains uncovered exposure', async () => {
  const f = await commands()
  const { pg, a, a1, cashier } = f
  try {
    const report = {
      decisionId: crypto.randomUUID(), branchId: a1.branchId, terminalId: 'TERM01', businessDate: '2026-12-12',
      reportReference: 'CLOSE-1', coverageFrom: '2026-12-12T05:00:00.000Z', coverageTo: '2026-12-12T21:00:00.000Z',
      completeCoverageConfirmed: true, reason: 'Reviewed closing report', reviews: [],
      entries: [{ reference: '000042', method: 'knet', amount: '4.750', currency: 'KWD', outcome: 'approved' }],
    }
    const send = (patch = {}) => call(POST, { ...report, ...patch })
    login(f.otherBranch, a.tenantId, 'manager')
    expect((await send()).status).toBe(403)
    login(cashier, a.tenantId, 'cashier')
    expect((await send()).status).toBe(403)
    login(cashier, a.tenantId)
    expect((await send({ completeCoverageConfirmed: false })).ok).toBe(false)
    const { rows } = await pg.query<{id:string}>(`with attempts as (
      insert into pos_offline_actions(id,tenant_id,branch_id,device_id,grant_id,user_id,pos_profile_id,pos_opening_entry_id,warehouse_id,
        client_order_id,device_sequence,idempotency_key,operation,origin,command_digest,request_body,depends_on,snapshot_id,captured_at,received_at,state,
        currency,amount,cash_retained,terminal_id,terminal_business_date,terminal_reference,terminal_reference_normalized,terminal_method,terminal_match_state)
      select gen_random_uuid(),d.tenant_id,d.branch_id,d.id,$3,d.enrolled_by,d.pos_profile_id,o.id,o.warehouse_id,
        gen_random_uuid(),n,gen_random_uuid(),'payment.verify','offline',repeat('d',64),'{"dependsOn":[],"body":{},"capture":{"amount":"4.750","reference":"000042","businessDate":"2026-12-12","terminalId":"TERM01","currency":"KWD","method":"knet"}}','[]',gen_random_uuid(),now(),
        case when n=1 then $4::timestamptz else $5::timestamptz end,'conflict',
        'KWD',4.750,0,'TERM01','2026-12-12','000042','000042','knet','awaiting_report'
      from pos_offline_devices d join pos_opening_entries o on o.tenant_id=d.tenant_id and o.pos_profile_id=d.pos_profile_id
      cross join generate_series(1,2) n where d.tenant_id=$1 and d.id=$2 returning *
    ) insert into pos_offline_reviews(tenant_id,branch_id,action_id,category,reason_code,state,revision,original_amount,unresolved_amount,currency)
      select tenant_id,branch_id,id,'terminal','PENDING','open',1,amount,amount,currency from attempts returning id`,
    [a.tenantId, f.deviceId, f.grantId, report.coverageFrom, report.coverageTo])
    expect(rows).toHaveLength(2)
    const reviews = rows.map(row => ({reviewId:row.id, expectedReviewVersion:'1'}))
    expect((await send()).status).toBe(409)
    expect((await send({reviews:reviews.map(r=>({...r,expectedReviewVersion:'2'}))})).status).toBe(409)
    const res = await send({reviews})
    expect(res.status).toBe(200)
    const result = await res.json()
    expect(result).toMatchObject({matchedApproved:1, inconsistent:1, reviewed:2})
    expect(await (await send({reviews})).json()).toEqual(result)
    expect((await send({reviews,decisionId:crypto.randomUUID()})).status).toBe(409)
    expect((await pg.query('select terminal_match_state,sale_id from pos_offline_actions where tenant_id=$1 order by device_sequence',[a.tenantId])).rows)
      .toEqual([{terminal_match_state:'matched_approved',sale_id:null},{terminal_match_state:'inconsistent',sale_id:null}])
    const disputed=result.outcomes.find((o:{state:string})=>o.state==='inconsistent')
    const second=await send({decisionId:crypto.randomUUID(),reportReference:'SUPPLEMENT',
      coverageFrom:report.coverageTo,coverageTo:'2026-12-12T23:00:00Z',
      reviews:[{reviewId:disputed.reviewId,expectedReviewVersion:'2'}]})
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({inconsistent:1,matchedApproved:0,reviewed:1})
    await pg.query(`update pos_offline_reviews set resolved_at=now(),resolved_by=$3,resolution='declined',
      resolution_reason='Reviewed',unresolved_amount=0,revision=revision+1 where tenant_id=$1 and id=$2`,[a.tenantId,disputed.reviewId,cashier])
    const closed=await send({decisionId:crypto.randomUUID(),reportReference:'CLOSED',
      coverageFrom:report.coverageTo,coverageTo:'2026-12-12T23:00:00Z',reviews:[]})
    expect(closed.status).toBe(200)
    expect(await closed.json()).toMatchObject({reviewed:0})
    expect((await pg.query('select id from pos_offline_reviews where tenant_id=$1 and flagged_at is not null',[a.tenantId])).rows).toHaveLength(1)
  } finally { await pg.close() }
}, 90000)

import { classifyAttempt } from '@/lib/pos/offline/terminal'

it('uses receipt instants, rejects missing capture or ambiguous references and never widens either margin',()=>{
  const report={businessDate:'2026-12-12',coverageFrom:'2026-12-12T23:00:00+03:00',coverageTo:'2026-12-13T01:00:00+03:00',
    entries:[{reference:'000042',method:'knet' as const,currency:'KWD' as const,amount:'4.750',outcome:'approved' as const}]}
  const capture={...report.entries[0],terminalId:'TERM01',businessDate:report.businessDate}
  const action={terminalId:'TERM01',terminalBusinessDate:report.businessDate,terminalReferenceNormalized:'000042',
    terminalMethod:'knet',currency:'KWD',amount:'4.750',capturedAt:new Date(0),requestBody:{capture}}
  const check=(time:string,patch={},source=report)=>classifyAttempt({...action,receivedAt:new Date(time),...patch} as Parameters<typeof classifyAttempt>[0],source)
  const start=report.coverageFrom
  expect(check(start)).toBe('matched_approved')
  expect(check('2026-12-12T21:59:59.999Z')).toBe('matched_approved')
  expect(check(report.coverageTo)).toBe('inconsistent')
  expect(check('2026-12-12T19:55:00Z')).toBe('inconsistent')
  expect(check('2026-12-12T22:04:59.999Z')).toBe('inconsistent')
  expect(check('2026-12-12T22:05:00Z')).toBe('unmatched')
  expect(check(start,{terminalBusinessDate:'2026-12-13'})).toBe('inconsistent')
  expect(check(start,{terminalReferenceNormalized:null})).toBe('inconsistent')
  expect(check(start,{}, {...report,entries:[]})).toBe('unmatched')
  expect(check(start,{}, {...report,entries:[...report.entries,...report.entries]})).toBe('inconsistent')
  for(const field of ['method','amount','terminalId','currency','businessDate','reference']){
    expect(check(start,{requestBody:{capture:{...capture,[field]:field==='amount'?'4.751':'OTHER'}}})).toBe('inconsistent')
  }
  expect(check(start,{requestBody:{}})).toBe('inconsistent')
})
