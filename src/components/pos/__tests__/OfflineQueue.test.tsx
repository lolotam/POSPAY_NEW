import {screen,fireEvent,act} from '@testing-library/react'
import {OfflineQueue} from '../OfflineQueue'
import {renderWithIntl} from '@/test-utils/intl'

for(const locale of ['ar','en'] as const){
 it('dismisses a resolved handoff without counting it or offering retry in '+locale,()=>{
   const actions=[{actionId:'report',clientOrderId:'bill',state:'resolved',operation:'kitchen.handoff',
     capturedAt:'2026-12-11T00:00:00Z',reason:'PARENT_REJECTED'}]
   renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn()}/>,{locale})
   expect(screen.getByText(locale==='ar'?'عمليات منتظرة 0':'Waiting actions 0')).toBeVisible()
   expect(screen.getByTitle('bill')).toBeVisible()
   fireEvent.click(screen.getByRole('button',{name:locale==='ar'?'إخفاء':'Dismiss'}))
   expect(screen.queryByTitle('bill')).toBeNull()
   expect(screen.queryByRole('button')).toBeNull()
 })
 it('labels queued operations and unknown conflicts in '+locale,()=>{
   const actions=[{actionId:'a',clientOrderId:'12345678-long-order',state:'conflict',
     capturedAt:'2026-12-11T00:00:00Z',operation:'line.add',reason:'FUTURE_CODE'}]
   const {container}=renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={async()=>{}}/>,{locale})
   expect(screen.getByText(locale==='ar'?'إضافة صنف':'Add item')).toBeVisible()
   expect(screen.getByText(locale==='ar'?'يحتاج مراجعة':'Needs review')).toBeVisible()
   expect(screen.getByText('12345678').tagName).toBe('BDI')
   expect(screen.getByTitle(actions[0].clientOrderId)).toHaveTextContent('12345678')
   const timestamp=actions[0].capturedAt
   const formatted=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuwait'}).format(new Date(timestamp))
   expect(container.textContent).not.toContain(timestamp)
   expect(screen.getByText(formatted.replace(/\s+/g,' '))).toBeVisible()
   expect(container.textContent).not.toMatch(/line\.add|FUTURE_CODE|long-order|[{}]/)
 })
}

it('deduplicates uncertain outcomes and avoids multiple retry requests',async()=>{
 const actions=['queued','uploading','unknown','blocked','rejected','conflict','quarantined','confirmed','resolved'].map((state,i)=>({
   actionId:String(i),clientOrderId:'order-'+i,state,capturedAt:'2026-12-14T00:00:00Z',reason:i===5?'TABLE_UNAVAILABLE':undefined
 }))
 let done!:()=>void
 const retry=jest.fn(()=>new Promise<void>(resolve=>{done=resolve}))
 const page=renderWithIntl(<OfflineQueue locale="en" actions={[...actions,actions[2]]} retry={retry}/>)
 expect(screen.getByText(/Waiting actions 7/)).toBeVisible()
 expect(screen.getByText('Table unavailable')).toBeVisible()
 expect(screen.queryByText('order-7')).toBeNull()
 const button=screen.getByText('Retry sync')
 fireEvent.click(button);fireEvent.click(button)
 expect(retry).toHaveBeenCalledTimes(1)
 await act(async()=>done())
 page.rerender(<OfflineQueue locale="en" actions={[actions[4]]} retry={retry} refreshFailed/>)
 expect(screen.getByText(/Waiting actions 1/)).toBeVisible()
 expect(screen.getByText(/Refresh failed/)).toBeVisible()
})

it('counts protected money once and distinguishes it from an ordinary upload',()=>{
 const action={actionId:'a',clientOrderId:'o',state:'prepared_uncertain',capturedAt:'2026-12-15',operation:'sale.create',body:{amount:'4.750',currency:'KWD'}}
 renderWithIntl(<OfflineQueue locale="en" actions={[action,action]} retry={async()=>{}}/>)
 expect(screen.getByText(/Waiting actions 1/)).toBeVisible()
 expect(screen.getByText(/4.750 KWD/)).toBeVisible()
 expect(screen.getByText('Verify cash collection')).toBeVisible()
})

it('keeps unverified terminal attempts and original references visible after reload',()=>{
 const action={operation:'payment.verify',actionId:'try1',clientOrderId:'order',state:'prepared_uncertain',capturedAt:'2026-12-14T00:00:00Z',body:{amount:'2.500',currency:'KWD'}}
 const view=renderWithIntl(<OfflineQueue locale="en" actions={[action]} retry={jest.fn()}/>)
 expect(screen.getByText(/Unverified.*try1.*2.500 KWD/)).toBeVisible()
 const captured={...action,state:'conflict',capture:{reference:'000077',amount:'2.500',currency:'KWD'}}
 view.rerender(<OfflineQueue locale="en" actions={[captured]} retry={jest.fn()}/>)
 expect(screen.getByText(/Unverified.*000077/)).toBeVisible()
})
