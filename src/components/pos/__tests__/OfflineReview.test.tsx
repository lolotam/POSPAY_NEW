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
