import userEvent from '@testing-library/user-event'
import {render,screen,fireEvent} from '@testing-library/react'
import {OfflineReview} from '../OfflineReview'
it('shows separate confirmed and captured quantities, requires a reason and conceals unavailable choices',async()=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'case',revision:1,reasonCode:'CHANGED',decisions:['reject'],
   original:{items:[{quantity:3}]},confirmed:{items:[{quantity:1}]}}]})})
 try{
   render(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Review orders'))
   expect(await screen.findByText(/"quantity": 3/)).toBeVisible()
   expect(screen.getByText(/"quantity": 1/)).toBeVisible()
   expect(screen.getByText('Reject').closest('button')).toBeDisabled()
   expect(screen.queryByText('Accept')).toBeNull()
 }finally{global.fetch=prior}
})

it.each(['ar','en'])('shows an unpaid disposition and price evidence in %s',async locale=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({results:[{id:'id',revision:2,reasonCode:'Shift closed',
  decisions:['keep'],events:[{eventType:'price',details:{captured:'2.500',current:'2.750',quantity:3}}]}]})})
 try{
   render(<OfflineReview locale={locale} branchId="branch"/>)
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
   render(<OfflineReview branchId="branch" locale="en"/>)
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
   render(<OfflineReview branchId="branch" locale="en"/>)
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

it.each(['ar','en'])('separates posted and outstanding audit totals by currency and shows both receipt numbers in %s',async locale=>{
 const prior=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({totals:[
   {currency:'KWD',confirmedAmount:'6.750',unresolvedAmount:'1.500'},
   {currency:'USD',confirmedAmount:'4.00',unresolvedAmount:'0.00'}
 ],results:[{actionId:'sale',outcome:'confirmed',offlineReceiptNo:'LOCAL-10',invoiceNo:'INV-101',currency:'KWD',confirmedAmount:'4.750'}]})})
 try{
   render(<OfflineReview branchId="branch" locale={locale}/>)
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
   render(<OfflineReview branchId="branch" locale="en"/>)
   fireEvent.click(screen.getByText('Review orders'))
   expect(await screen.findByText('Original shift closed')).toBeVisible()
   expect(screen.queryByLabelText('Reason')).toBeNull()
 }finally{global.fetch=prior}
})
