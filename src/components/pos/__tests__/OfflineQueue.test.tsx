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
