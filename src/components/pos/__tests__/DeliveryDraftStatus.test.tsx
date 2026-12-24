import {render,screen,fireEvent} from '@testing-library/react'
import {DeliveryDraftStatus} from '../DeliveryDraftStatus'
import {offlineLabels} from '@/lib/pos/offline/labels'
import type {Draft} from '@/lib/pos/offline/delivery-drafts'

const base:Draft={id:'key',currency:'KWD',revision:1,state:'DRAFT_LOCAL'}
it.each(['ar','en'])('shows sent evidence only after durable confirmation in %s',locale=>{
 const {draft:t,quote,refusal}=offlineLabels(locale)
 const action=jest.fn()
 const view=(row:Draft,failed=false)=><DeliveryDraftStatus row={row} locale={locale} action={action} failed={failed}/>
 const page=render(view(base))
 expect(screen.getByText(t.waiting)).toBeVisible()
 expect(screen.getByText(t.pendingFee)).toBeVisible()
 expect(screen.queryByText(t.sent)).toBeNull()
 page.rerender(view({...base,state:'REVALIDATING'}))
 expect(screen.getByText(t.checking)).toBeVisible()
 expect(screen.queryByRole('button')).toBeNull()
 page.rerender(view({...base,state:'RETRY_PENDING'},true))
 expect(screen.getByRole('alert')).toHaveTextContent(t.storage)
 expect(screen.getByText(t.pending)).toBeVisible()
 expect(screen.queryByText(t.discard)).toBeNull()
 page.rerender(view({...base,state:'REJECTED',rejection:{code:'DELIVERY_BRANCH_CLOSED'}}))
 expect(screen.getByText(t.rejected)).toBeVisible()
 for(const previousFee of [null,'0.500','0.750']){
   page.rerender(view({...base,state:'AWAITING_FEE_CONFIRMATION',review:{outcome:'FEE_CHANGED',currency:'KWD',
     previousFee,deliveryFee:'0.750',previousTotal:'6.500',amountDue:'6.750',changedComponents:['total'],quoteFingerprint:'fp'}}))
   expect(screen.getByText(previousFee===null?t.available:previousFee==='0.500'?refusal.feeChanged:refusal.totalChanged)).toBeVisible()
   expect(screen.getByText('KWD 6.750')).toBeVisible()
 }
 fireEvent.click(screen.getByText(t.confirmTotal))
 expect(action).toHaveBeenCalledWith('approve')
 page.rerender(view({...base,state:'CONFIRMED_SENT',sent:{outcome:'CONFIRMED',orderId:'one',orderNo:'RO-1',
   clientOrderId:'key',currency:'KWD',deliveryFee:'0.750',amountDue:'6.750',acceptedAt:'now',updatedAt:'now',
   kitchen:{state:'sent',batchId:'batch',sentQuantity:1}}}))
 expect(screen.getByText(quote.deliveryConfirmed)).toBeVisible()
 expect(screen.getByText(t.sent)).toBeVisible()
 expect(screen.getByText('RO-1')).toBeVisible()
 expect(screen.getByText('KWD 0.750')).toBeVisible()
 expect(screen.getAllByRole('button')).toHaveLength(1)
})
