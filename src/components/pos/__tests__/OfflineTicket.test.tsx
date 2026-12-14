import {render,screen,fireEvent} from '@testing-library/react'
import {OfflineTicket} from '../OfflineTicket'
it('requires a separate handoff decision and avoids iPad printing',async()=>{
 const report=jest.fn()
 const batch={batchId:'B',clientOrderId:'O',submittedAt:'2026-12-11T00:00:00Z',orderType:'delivery',
 history:[{revision:1,disposition:'unspecified' as const,reportedAt:'2026-12-11T00:00:00Z'}],
 items:[{restaurantOrderItemId:'I',itemName:'Tea',quantity:2,modifiers:[]}]}
 const page=render(<OfflineTicket batch={batch} locale="en" report={report} tablet/>)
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
