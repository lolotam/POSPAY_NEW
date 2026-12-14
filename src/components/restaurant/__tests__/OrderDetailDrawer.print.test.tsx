import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { OrderPrintActions } from '../KitchenPrintActions'

test.each(['completed','cancelled'])('cashier offers recorded documents on %s orders',status=>{
  const order={status,branchId:'a',outputMode:{kitchen:'cashier_kds' as const,receipt:'browser' as const},
    kitchenOrders:[{id:'batch',items:[{}],withdrawals:[{id:'12345678',quantity:1,itemName:'Soup'}]}]}
  renderWithIntl(<OrderPrintActions order={order}/>)
  expect(screen.getAllByRole('button')).toHaveLength(2)
  expect(screen.getByText(/VOID/i)).toBeVisible()
})

import { OrderReceipt } from '../OrderReceipt'
test('a reopened paid order offers a copy without settling again',()=>{
  renderWithIntl(<OrderReceipt saleId="accepted" fresh={false}/>)
  expect(screen.getByRole('button',{name:/copy/i})).toBeVisible()
})

import { fireEvent,waitFor } from '@testing-library/react'
import { OrderDetailDrawer } from '../OrderDetailDrawer'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:()=>({})}))
jest.mock('@/components/ui/modal',()=>({Drawer:({children,footer}:{children:React.ReactNode,footer:React.ReactNode})=><>{children}{footer}</>}))
jest.mock('@/components/modals',()=>({CancellationReasonModal:()=>null}))
jest.mock('@/components/ui/toast',()=>({toast:{success:jest.fn(),error:jest.fn()}}))
jest.mock('../OrderSettleDialog',()=>({OrderSettleDialog:({open,onConfirm}:{open:boolean,onConfirm:()=>void})=>open?<button onClick={()=>onConfirm()}>Accept</button>:null}))

test.each(['accepted','failed','linked'])('Orders %s completion keeps printing manual',async outcome=>{
  const old=global.fetch
  const order={id:'order',orderNo:'ORD',status:'closed',paid:outcome==='linked',saleId:outcome==='linked'?'sale':null,
    items:[],orderType:'takeaway',total:'1.000',subtotal:'1.000',taxAmount:'0.000',tipAmount:'0.000',
    createdAt:'2026-12-12T09:00:00Z',updatedAt:'2026-12-12T09:00:00Z'}
  global.fetch=jest.fn().mockImplementation(async(url:string,init?:RequestInit)=>{
    if(!url.includes('/restaurant-orders/'))return {ok:true,json:async()=>[]}
    if(init?.method==='PUT'){
      if(outcome==='failed')return {ok:false,json:async()=>({error:'declined'})}
      Object.assign(order,{status:'completed',paid:true,saleId:'sale',updatedAt:'2026-12-12T09:01:00Z'})
    }
    return {ok:true,json:async()=>({...order})}
  })
  try{
    renderWithIntl(<CompanyContextProvider value={{tenantId:'t',tenantSlug:'t',tenantName:'Cafe',currency:'KWD',isOwner:true,role:'owner',businessType:'restaurant',timeFormat:'12h',dateFormat:'DD/MM/YYYY'}}>
      <OrderDetailDrawer orderId="order" isOpen onClose={jest.fn()}/>
    </CompanyContextProvider>)
    fireEvent.click(await screen.findByRole('button',{name:outcome==='linked'?/finish order/i:/complete order/i}))
    if(outcome!=='linked')fireEvent.click(await screen.findByText('Accept'))
    await waitFor(()=>expect(jest.mocked(fetch).mock.calls.some(([,init])=>init?.method==='PUT')).toBe(true))
    if(outcome==='failed')expect(screen.queryByRole('button',{name:/receipt/i})).toBeNull()
    else expect(await screen.findByRole('button',{name:outcome==='linked'?/receipt copy/i:/^print receipt$/i})).toBeVisible()
    expect(jest.mocked(fetch).mock.calls.some(([url])=>String(url).includes('/api/sales/'))).toBe(false)
  } finally{global.fetch=old}
})
