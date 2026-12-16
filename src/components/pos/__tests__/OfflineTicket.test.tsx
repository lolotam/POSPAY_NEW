import {screen,fireEvent} from '@testing-library/react'
import {OfflineTicket} from '../OfflineTicket'
import {renderWithIntl} from '@/test-utils/intl'

for(const locale of ['ar','en'] as const){
 it.each([
   ['takeaway','Takeaway','سفري'],['dine_in','Dine in','محلي'],['delivery','Delivery','توصيل'],
   ['future_type','Other order','طلب آخر'],
 ])('labels %s on the '+locale+' ticket',(orderType,en,ar)=>{
   const batch={batchId:'12345678-long-batch',clientOrderId:'abcdefgh-long-order',orderType,
     submittedAt:'2026-12-11T00:00:00Z',items:[{restaurantOrderItemId:'line',itemName:'Tea',quantity:1,modifiers:[{id:'mod12345-extra'}]}],history:[{revision:1,disposition:'unspecified' as const,reportedAt:'2026-12-11T00:00:00Z'}]}
   const {container}=renderWithIntl(<OfflineTicket batch={batch} locale={locale} report={async()=>{}} tablet/>,{locale})
   expect(screen.getByText(locale==='ar'?ar:en)).toBeVisible()
   expect(screen.getByTitle('mod12345-extra')).toHaveTextContent('mod12345')
   expect(screen.getByTitle(batch.batchId)).toHaveTextContent('12345678')
   expect(screen.getByTitle(batch.clientOrderId)).toHaveTextContent('abcdefgh')
   const timestamp=batch.submittedAt
   const formatted=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuwait'}).format(new Date(timestamp))
   expect(container.textContent).not.toContain(timestamp)
   expect(screen.getByText(formatted.replace(/\s+/g,' '))).toBeVisible()
   expect(screen.queryByText(/^(takeaway|delivery)$/)).toBeNull()
   expect(screen.queryByText(/\b(dine_in|future_type)\b/)).toBeNull()
   expect(container.textContent).not.toMatch(/long-batch|long-order|[{}]/)
   expect(container.querySelector('small bdi')).toBeInTheDocument()
 })
}
it('requires a separate handoff decision and avoids iPad printing',async()=>{
 const report=jest.fn()
 const batch={batchId:'B',clientOrderId:'O',submittedAt:'2026-12-11T00:00:00Z',orderType:'delivery',
 history:[{revision:1,disposition:'unspecified' as const,reportedAt:'2026-12-11T00:00:00Z'}],
 items:[{restaurantOrderItemId:'I',itemName:'Tea',quantity:2,modifiers:[]}]}
 const page=renderWithIntl(<OfflineTicket batch={batch} locale="en" report={report} tablet/>)
 expect(screen.queryByText('Print ticket')).toBeNull()
 expect(screen.getByText(/Tea/)).toBeVisible()
 page.rerender(<OfflineTicket batch={batch} locale="en" report={report} tablet={false}/>)
 const print=jest.spyOn(window,'open').mockReturnValue(null)
 fireEvent.click(screen.getByText('Print ticket'))
 expect(await screen.findByRole('alert')).toBeVisible()
 expect(report).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('Handed to kitchen'))
 expect(report).toHaveBeenCalledWith('handed')
 print.mockRestore()
 page.rerender(<OfflineTicket batch={{...batch,history:[...batch.history,{revision:2,disposition:'uncertain',reportedAt:batch.submittedAt}]}} locale="en" report={report} tablet frozen/>)
 expect(screen.getByText('Not handed').closest('button')).toBeDisabled()
})
