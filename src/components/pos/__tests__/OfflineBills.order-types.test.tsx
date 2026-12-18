import {renderWithIntl} from '@/test-utils/intl'
import {screen} from '@testing-library/react'
import {OfflineBills, type RegisterMenu} from '../OfflineBills'

/**
 * The register of the waiter works without a connection: it cannot ask the
 * server again, so the bills of the order types the person may not take are
 * not listed, and the order types outside the list are closed.
 */
it('hides the bills of the order types the person may not take',()=>{
 const bill=(orderType:'dine_in'|'takeaway'|'delivery'|'drive_through',clientOrderId:string)=>
   ({clientOrderId,orderType,localRevision:0,items:[]})
 const data:RegisterMenu={
   currency:'KWD',menu:[],links:[],tables:[],
   bills:[bill('dine_in','a'),bill('takeaway','b'),bill('delivery','c'),bill('drive_through','d')],
   allowedOrderTypes:['dine_in','drive_through'],
 }
 renderWithIntl(<OfflineBills locale="en" data={data} save={jest.fn()}/>)

 // Only the tables and the cars of the waiter are listed.
 expect(screen.getByText('Bill 1')).toBeInTheDocument()
 expect(screen.getByText('Bill 2')).toBeInTheDocument()
 expect(screen.queryByText('Bill 3')).toBeNull()
 expect(screen.queryByText('Bill 4')).toBeNull()

 // The order types outside the list are closed as well.
 expect(screen.getByRole('button',{name:'Dine in'})).toBeEnabled()
 expect(screen.getByRole('button',{name:'Drive-through'})).toBeEnabled()
 expect(screen.getByRole('button',{name:'Takeaway'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'Delivery'})).toBeDisabled()
})

it('keeps every bill when the register was prepared without a list of types',()=>{
 const bill=(orderType:'dine_in'|'takeaway',clientOrderId:string)=>
   ({clientOrderId,orderType,localRevision:0,items:[]})
 const data:RegisterMenu={currency:'KWD',menu:[],links:[],tables:[],bills:[bill('dine_in','a'),bill('takeaway','b')]}
 renderWithIntl(<OfflineBills locale="en" data={data} save={jest.fn()}/>)
 expect(screen.getByText('Bill 1')).toBeInTheDocument()
 expect(screen.getByText('Bill 2')).toBeInTheDocument()
})
