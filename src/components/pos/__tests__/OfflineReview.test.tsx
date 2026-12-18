import userEvent from '@testing-library/user-event'
import {screen,fireEvent,within} from '@testing-library/react'
import {OfflineReview} from '../OfflineReview'
import {renderWithIntl} from '@/test-utils/intl'
import {offlineLabels} from '@/lib/pos/offline/labels'
import enSales from '../../../../messages/en/sales.json'
import arSales from '../../../../messages/ar/sales.json'
const enReview=enSales.offlineReview,arReview=arSales.offlineReview
import enR from '../../../../messages/en/restaurant.json'
import enCheckout from '../../../../messages/en/posCheckout.json'
import arCheckout from '../../../../messages/ar/posCheckout.json'
import arR from '../../../../messages/ar/restaurant.json'
const enKitchen=enR.offlineKitchen,arKitchen=arR.offlineKitchen

it.each(['en','ar'] as const)('shows the held kitchen handoff disposition and report time in %s',async locale=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'h',revision:1,decisions:['reject'],operation:'kitchen.handoff',outcome:'conflict',
   original:{batchId:'b',disposition:'not_handed',reportedAt:'2026-12-12T10:00:00Z'}}]})})
 try{
   renderWithIntl(<OfflineReview branchId="b" locale={locale} timeZone="UTC"/>,{locale})
   fireEvent.click(screen.getByText(locale==='ar'?'مراجعة الطلبات':'Review orders'))
   expect(await screen.findByText(locale==='ar'?arKitchen.not_handed:enKitchen.not_handed)).toBeVisible()
   expect(screen.queryByText(/2026-12-12T10/)).toBeNull()
   expect(document.body.textContent).toMatch(/10:00/)
 }finally{global.fetch=prior}
})

it.each(['en','ar'] as const)('renders server names, recovery evidence and cash posting in %s',async locale=>{
 const prior=global.fetch
 const labels=offlineLabels(locale)
 const types=['terminal_approved','terminal_declined','reauthorized','intake']
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{
   id:'cash',operation:'sale.create',outcome:'resolved',original:{items:[{itemId:'tea',modifiers:[{id:'mint'}]}]},
   catalog:{menu:[{id:'tea',name:'Server tea'}],links:[{id:'mint',name:'Fresh mint'}]},
   events:[{eventType:'late_sale_reconciled',autoPostSales:true,saleId:'12345678-sale',details:{tender:'cash'}}]
 },{
   id:'terminal',operation:'payment.verify',outcome:'conflict',terminalId:'K01',terminalBusinessDate:'2026-12-12',
   events:[...types.map(eventType=>({eventType})),{eventType:'terminal_match',details:{state:'unmatched'}},{eventType:'terminal_recovery',details:{
     source:'merchant_copy',capture:{reference:'000045',proof:'private'},knownTerminalFacts:{amount:'3.125'}}}]
 }]})})
 try{
   const {container}=renderWithIntl(<OfflineReview branchId="b" locale={locale} timeZone="America/New_York"
     catalog={{menu:[{id:'tea',name:'Stale'}]}}/>,{locale})
   fireEvent.click(screen.getByText(locale==='ar'?'سجل العمليات':'Action history'))
   expect(await screen.findByText('Server tea')).toBeVisible()
   for(const text of ['Fresh mint','000045','3.125',locale==='ar'?'نسخة التاجر':'Merchant copy',(locale==='ar'?arReview:enReview).states.unmatched,...types.map(labels.event)])
     expect(screen.getByText(text)).toBeVisible()
   expect(screen.getByTitle('12345678-sale')).toHaveTextContent('12345678')
   expect(container.textContent).not.toContain(labels.t('unknown'))
   expect(container.textContent).not.toMatch(/Stale|private|merchant_copy|2026-12-12/)
   expect(screen.getByText(new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeZone:'UTC'}).format(new Date('2026-12-12')))).toBeVisible()
 }finally{global.fetch=prior}
})

it('shows sale and audit facts in the business zone with catalog names and labeled references',async()=>{
 const prior=global.fetch
 const submittedAt='2026-12-11T00:00:00Z'
 const timeZone='America/New_York'
 const catalog={menu:[{id:'tea',name:'Tea'}],tables:[{id:'t',name:'Garden'}],
   customers:[{id:'c',name:'Mona'}],links:[{id:'m',name:'Mint'}]}
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{
   id:'case',operation:'sale.create',reasonCode:'CHANGED',decisions:[],
   original:{method:'POST',endpoint:'/api/sales',status:'prepared_uncertain',request:{
     submittedAt,tableId:'t',customerId:'c',cartItems:[{itemId:'tea',name:'tea',modifiers:[{id:'m'},{id:'unknown1-long'}]},{itemId:'missing1-long',name:'missing1-long'}],
     payments:[{method:'cash',amount:'2.750'},{method:'credit',amount:'1.250'}]}},
   confirmed:{status:'closed',items:[{status:'completed'}]},
   events:['decision','financial_decision','late_sale_pending','terminal_recovery','terminal_report','retry','recovered','late_dependency','late_sale_reconciled']
     .map(eventType=>({eventType,details:eventType==='decision'?{choice:'transfer',evidence:'Slip 19',historicalCashier:'cashier1-long',targetOpeningId:'opening1-long'}:{}}))
 },{id:'other',terminalId:'COUNTER NORTH 012345',reasonCode:'CHANGED',decisions:[]}]})})
 try{
   const {container}=renderWithIntl(<OfflineReview branchId="branch" locale="en" catalog={catalog} timeZone={timeZone}/>)
   fireEvent.click(screen.getByText('Action history'))
   expect(await screen.findByText('COUNTER NORTH 012345')).toBeVisible()
   for(const value of ['Tea','Garden','Mona','Mint','Cash','On account','2.750','1.250','Closed','Completed',
     'Transfer','Slip 19','Late sale reconciled','Financial decision','Terminal report','Retry attempt'])
     expect(screen.getByText(value)).toBeVisible()
   for(const id of ['missing1-long','unknown1-long','cashier1-long','opening1-long'])
     expect(screen.getByTitle(id)).toHaveTextContent(id.slice(0,8))
   expect(container.textContent).not.toMatch(/missing1-long|POST|api\/sales|Other activity|Payment awaiting verification|prepared_uncertain/)
   const formatted=new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short',timeZone}).format(new Date(submittedAt))
   expect(screen.getByText(formatted.replace(/\s+/g,' '))).toBeVisible()
 }finally{global.fetch=prior}
})

for(const locale of ['ar','en'] as const){
 it('translates offline history and nested fields in '+locale,async()=>{
   const prior=global.fetch
   global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{
     id:'case',operation:'order.create',reasonCode:'TABLE_UNAVAILABLE',decisions:[],
     original:{submittedAt:'2026-12-11T00:00:00Z',orderType:'dine_in',items:[{itemId:'12345678-long-item',quantity:3}]},
     events:[{eventType:'future_event',details:{operation:'future_operation'}}]
   }]})})
   try{
     const {container}=renderWithIntl(<OfflineReview branchId="branch" locale={locale}/>,{locale})
     fireEvent.click(screen.getByText(locale==='ar'?'سجل العمليات':'Action history'))
     expect(await screen.findByText(locale==='ar'?'الطاولة غير متاحة':'Table unavailable')).toBeVisible()
     for(const label of locale==='ar'?['إنشاء طلب','محلي','الكمية','3']:['Create order','Dine in','Quantity','3'])
       expect(screen.getByText(label)).toBeVisible()
     const timestamp='2026-12-11T00:00:00Z'
     const formatted=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuwait'}).format(new Date(timestamp))
     expect(container.textContent).not.toContain(timestamp)
     expect(screen.getByText(formatted.replace(/\s+/g,' '))).toBeVisible()
     expect(container.textContent).not.toMatch(/[{}]|"quantity"|order\.create|dine_in|TABLE_UNAVAILABLE|future_|long-item/)
   }finally{global.fetch=prior}
 })
}
it('shows separate confirmed and captured quantities, requires a reason and conceals unavailable choices',async()=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'case',revision:1,reasonCode:'CHANGED',decisions:['reject'],
   original:{items:[{quantity:3}]},confirmed:{items:[{quantity:1}]}}]})})
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Review orders'))
   expect(within(await screen.findByText('Captured')).getByText('3')).toBeVisible()
   expect(within(screen.getByText('Confirmed')).getByText('1')).toBeVisible()
   expect(screen.getByText('Reject').closest('button')).toBeDisabled()
   expect(screen.queryByText('Accept')).toBeNull()
 }finally{global.fetch=prior}
})

it.each(['ar','en'] as const)('shows an unpaid disposition and price evidence in %s',async locale=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'id',revision:2,reasonCode:'Shift closed',
  decisions:['keep'],events:[{eventType:'price',details:{captured:'2.500',current:'2.750',quantity:3}}]}]})})
 try{
   renderWithIntl(<OfflineReview locale={locale} branchId="branch"/>,{locale})
   fireEvent.click(screen.getByText(locale==='ar'?'مراجعة الطلبات':'Review orders'))
   expect(await screen.findByText(locale==='ar'?'الوردية الأصلية مغلقة':'Original shift closed')).toBeVisible()
   expect(screen.getByText(locale==='ar'?'إبقاء الفاتورة دون دفع':'Keep unpaid')).toBeVisible()
   expect(screen.getByText('2.500')).toBeVisible()
   expect(screen.getByText('2.750')).toBeVisible()
 }finally{global.fetch=prior}
})

it('separates outstanding cash and requires physical evidence for a reviewed release',async()=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'money',revision:2,reasonCode:'PAYMENT_VERIFICATION_PENDING',
  actionId:'cash',offlineReceiptNo:'OFF-CASH-01',decisions:['no_cash','still_uncertain','cash_received'],originalAmount:'4.750',unresolvedAmount:'3.000',currency:'KWD',
  original:{amount:'4.750'},confirmed:{total:'2.500'}}]})})
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Review orders'))
   expect(await screen.findByText(/3.000 KWD/)).toBeVisible()
   expect(screen.getAllByText('OFF-CASH-01')).toHaveLength(1)
   expect(screen.getByText('Verified no cash').closest('button')).toBeDisabled()
   expect(screen.getByRole('textbox',{name:'Physical evidence'})).toBeVisible()
 }finally{global.fetch=prior}
})

it('isolates late evidence by review and submits both retained cash portions',async()=>{
 const prior=global.fetch
 const user=userEvent.setup()
 const cases=['first','second'].map(id=>({id,actionId:id,revision:1,chainDigest:'digest',openingId:'shift',closingEntryId:'closing',originalAmount:'4.750',currency:'KWD',decisions:['reconcile_late_sale']}))
 const request=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:cases})})
 global.fetch=request
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   await user.click(screen.getByText('Review orders'))
   const buttons=await screen.findAllByRole('button',{name:'Reconcile late sale'})
   await user.type(screen.getAllByLabelText('Reason')[0],'reviewed')
   await user.type(screen.getAllByLabelText('Cash already counted')[0],'3.000')
   await user.type(screen.getAllByLabelText('Cash received separately')[0],'1.750')
   expect(buttons[0]).toBeDisabled()
   await user.type(screen.getAllByLabelText('Evidence reference')[0],'drawer record')
   expect(buttons[1]).toBeDisabled()
   await user.click(buttons[0])
   expect(request.mock.calls[1][0]).toBe('/api/pos/offline/reviews/first/reconcile-late-sale')
   expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({decisionId:expect.any(String),expectedReviewVersion:'1',chainDigest:'digest',
     openingEntryId:'shift',closingEntryId:'closing',currency:'KWD',reason:'reviewed',cashAlreadyCounted:'3.000',
     cashReceivedSeparately:'1.750',evidenceReference:'drawer record'})
 }finally{global.fetch=prior}
})

it.each(['ar','en'] as const)('separates posted and outstanding audit totals by currency and shows both receipt numbers in %s',async locale=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({totals:[
   {currency:'KWD',confirmedAmount:'6.750',unresolvedAmount:'1.500'},
   {currency:'USD',confirmedAmount:'4.00',unresolvedAmount:'0.00'}
 ],results:[{actionId:'sale',outcome:'confirmed',offlineReceiptNo:'LOCAL-10',invoiceNo:'INV-101',currency:'KWD',confirmedAmount:'4.750'}]})})
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale={locale}/>,{locale})
   fireEvent.click(screen.getByText(locale==='ar'?'سجل العمليات':'Action history'))
   expect(await screen.findByText('LOCAL-10')).toBeVisible()
   expect(screen.getByText('INV-101')).toBeVisible()
   expect(screen.getByText('6.750 KWD').parentElement).toHaveTextContent(locale==='ar'?'مبيعات مؤكدة':'Confirmed sales')
   expect(screen.getByText('1.500 KWD').parentElement).toHaveTextContent(locale==='ar'?'مبلغ قيد المراجعة':'Unresolved amount')
   expect(screen.getByText('4.00 USD')).toBeVisible()
   expect(screen.getByText('4.750 KWD')).toBeVisible()
 }finally{global.fetch=prior}
})

it('keeps read-only cases visible without offering a reason form',async()=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'blocked',reasonCode:'Shift closed',decisions:[]}]})})
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Review orders'))
   expect(await screen.findByText('Original shift closed')).toBeVisible()
   expect(screen.queryByLabelText('Reason')).toBeNull()
 }finally{global.fetch=prior}
})

it('keeps terminal references as text and exposes only a report-backed decline',async()=>{
 const prior=global.fetch
 const user=userEvent.setup()
 const fetcher=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'case',actionId:'a',revision:2,
   terminalId:'K01',terminalReference:'000042',terminalMatchState:'matched_declined',terminalMethod:'knet',
   terminalReportEventId:'report',originalAmount:'2.500',currency:'KWD',decisions:['verify_payment']}]})})
 global.fetch=fetcher
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   await user.click(screen.getByText('Review orders'))
   await user.type(await screen.findByRole('textbox',{name:'Terminal reference'}),'000042')
   expect(fetcher.mock.calls.at(-1)[0]).toContain('terminalReference=000042')
   expect(await screen.findByText('000042')).toBeVisible()
   expect(screen.queryByText('Reject')).toBeNull()
   const release=screen.getByRole('button',{name:'Release declined attempt'})
   expect(release).toBeDisabled()
   await user.type(screen.getByRole('textbox',{name:/reason/i}),'Report checked')
   await user.click(release)
   const post=fetcher.mock.calls.find(([url])=>url.endsWith('/verify-payment'))
   expect(JSON.parse(post[1].body)).toMatchObject({reportEventId:'report',reference:'000042',outcome:'declined',expectedReviewVersion:'2'})
 }finally{global.fetch=prior}
})

it('submits only explicitly confirmed report coverage and current revisions',async()=>{
 const prior=global.fetch
 const user=userEvent.setup()
 const fetcher=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'case',actionId:'a',revision:2,decisions:[],
   terminalId:'K01',terminalBusinessDate:'2026-12-12',receivedAt:'2026-12-12T15:00:00Z',terminalMatchState:'awaiting_report'}]})})
 global.fetch=fetcher
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   await user.click(screen.getByText('Review orders'))
   await user.click(await screen.findByText('Review terminal report'))
   const submit=screen.getByRole('button',{name:'Confirm complete coverage'})
   expect(submit).toBeDisabled()
   for(const [name,value] of [['Terminal ID','K01'],['Business date','2026-12-12'],['Report reference','0009'],['Coverage from','2026-12-12T00:00:00Z'],['Coverage to','2026-12-13T00:00:00Z'],['Reason','No entries']]){
     await user.type(screen.getByLabelText(name),value)
   }
   await user.click(submit)
   const post=fetcher.mock.calls.find(([url])=>url.endsWith('/terminal-reports'))
   expect(JSON.parse(post[1].body)).toMatchObject({reportReference:'0009',completeCoverageConfirmed:true,entries:[],reviews:[{reviewId:'case',expectedReviewVersion:'2'}]})
 }finally{global.fetch=prior}
})

it.each([{allocationId:'original'},{terminalId:'K01',terminalReference:'000042',terminalMethod:'knet'}])('submits late non-cash evidence without drawer inputs (%j)',async fields=>{
 const prior=global.fetch
 const user=userEvent.setup()
 const row={...fields,id:'case',actionId:'action',revision:2,chainDigest:'digest',openingId:'shift',closingEntryId:'closing',
   originalAmount:'4.750',currency:'KWD',decisions:['reconcile_late_sale']}
 const request=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[row]})})
 global.fetch=request
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   await user.click(screen.getByText('Review orders'))
   const button=await screen.findByRole('button',{name:'Reconcile late sale'})
   expect(screen.queryByLabelText('Cash already counted')).toBeNull()
   expect(screen.queryByLabelText('Cash received separately')).toBeNull()
   await user.type(screen.getByLabelText('Reason'),'reviewed')
   await user.type(screen.getByLabelText('Evidence reference'),'000042')
   await user.click(button)
   expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({cashAlreadyCounted:'0',cashReceivedSeparately:'0',evidenceReference:'000042'})
 }finally{global.fetch=prior}
})

it.each(['ar','en'] as const)('answers a KNET settle the ledger refused with the sentence of its setting in %s',async locale=>{
 const prior=global.fetch
 const user=userEvent.setup()
 const checkout=locale==='ar'?arCheckout:enCheckout
 const review=locale==='ar'?arReview:enReview
 const fetcher=jest.fn(async(_url:string,options?:RequestInit)=>options?.method
   ?{ok:false,status:400,json:async()=>({error:'Accounting not configured',code:'GL_ACCOUNTS_MISSING',setting:'knet_bank_account'})}
   :{ok:true,json:async()=>({results:[{id:'case',actionId:'a',revision:2,terminalId:'K01',terminalReference:'000042',
      terminalMatchState:'matched_approved',terminalMethod:'knet',terminalReportEventId:'report',originalAmount:'2.500',currency:'KWD',
      decisions:['verify_payment']}]})})
 global.fetch=fetcher as unknown as typeof fetch
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale={locale}/>,{locale})
   await user.click(screen.getByText(locale==='ar'?'مراجعة الطلبات':'Review orders'))
   await user.type(await screen.findByRole('textbox',{name:review.reason}),'Report checked')
   await user.click(screen.getByRole('button',{name:review.settleApproved}))
   // The refusal names the setting the manager has to fix: the sentence of
   // that setting is shown, and the generic one is not (fix round 1, P1-1).
   expect(await screen.findByText(checkout.errors.knetBankAccountMissing)).toBeVisible()
   expect(screen.queryByText(review.failed)).toBeNull()
 }finally{global.fetch=prior}
})

it('searches history by the exact terminal reference and separates cashier, report and decision times',async()=>{
 const prior=global.fetch
 const mock=jest.fn(async(url:string)=>({ok:true,json:async()=>({results:url.includes('terminalReference=000042')?[{
   id:'review',actionId:'action',userId:'cashier',capturedAt:'09:00',receivedAt:'10:00',terminalMatchedAt:'11:00',
   terminalMatchedBy:'verifier',terminalId:'T1',terminalReference:'000042',terminalMethod:'knet',decisions:[],
   events:[{eventType:'late_sale_reconciled',actorUserId:'manager',recordedAt:'12:00',autoPostSales:false,details:{tender:'knet'}}]
 }]:[]})}))
 global.fetch=mock as unknown as typeof fetch
 try{
   renderWithIntl(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Action history'))
   await userEvent.setup().type(screen.getByRole('textbox',{name:'Terminal reference'}),'000042')
   expect(await screen.findByText('000042')).toBeVisible()
   for(const value of ['cashier','manager','verifier','09:00','10:00','11:00','12:00','Automatic posting off'])
     expect(screen.getByText(value)).toBeVisible()
 }finally{global.fetch=prior}
})
