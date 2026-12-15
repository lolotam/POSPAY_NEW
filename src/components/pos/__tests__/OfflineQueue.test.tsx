import {render,screen,fireEvent,act} from '@testing-library/react'
import {OfflineQueue} from '../OfflineQueue'

it('deduplicates uncertain outcomes and avoids multiple retry requests',async()=>{
 const actions=['queued','uploading','unknown','blocked','rejected','conflict','quarantined','confirmed','resolved'].map((state,i)=>({
   actionId:String(i),clientOrderId:'order-'+i,state,capturedAt:'2026-12-14T00:00:00Z',reason:i===5?'TABLE_UNAVAILABLE':undefined
 }))
 let done!:()=>void
 const retry=jest.fn(()=>new Promise<void>(resolve=>{done=resolve}))
 const page=render(<OfflineQueue locale="en" actions={[...actions,actions[2]]} retry={retry}/>)
 expect(screen.getByText(/Waiting actions 7/)).toBeVisible()
 expect(screen.getByText('TABLE_UNAVAILABLE')).toBeVisible()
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
 render(<OfflineQueue locale="en" actions={[action,action]} retry={async()=>{}}/>)
 expect(screen.getByText(/Waiting actions 1/)).toBeVisible()
 expect(screen.getByText(/4.750 KWD/)).toBeVisible()
 expect(screen.getByText('Verify cash collection')).toBeVisible()
})

it('keeps unverified terminal attempts and original references visible after reload',()=>{
 const action={operation:'payment.verify',actionId:'try1',clientOrderId:'order',state:'prepared_uncertain',capturedAt:'2026-12-14T00:00:00Z',body:{amount:'2.500',currency:'KWD'}}
 const view=render(<OfflineQueue locale="en" actions={[action]} retry={jest.fn()}/>)
 expect(screen.getByText(/Unverified.*try1.*2.500 KWD/)).toBeVisible()
 const captured={...action,state:'conflict',capture:{reference:'000077',amount:'2.500',currency:'KWD'}}
 view.rerender(<OfflineQueue locale="en" actions={[captured]} retry={jest.fn()}/>)
 expect(screen.getByText(/Unverified.*000077/)).toBeVisible()
})
