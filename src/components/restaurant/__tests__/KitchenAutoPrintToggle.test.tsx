import { useRealtimeData } from '@/hooks/useRealtimeData'
import { act,screen,fireEvent,waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { KitchenAutoPrintToggle } from '../KitchenAutoPrintToggle'
import { deviceKey, readDevice } from '@/lib/print/device-print-state'

jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:jest.fn()}))
const tenantId=crypto.randomUUID(),branchId=crypto.randomUUID()
const key=deviceKey(tenantId,branchId)
const props={tenantId,branchId,screen:'pos' as const,mode:'cashier' as const}
const old=global.fetch
afterEach(()=>{global.fetch=old;localStorage.removeItem(key)})
test('keyboard opt-in, printer warning, reset confirmation and ineligible mode',async()=>{
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers({'X-Server-Time':new Date().toISOString(),'X-Kitchen-Scope':'scope'}),json:async()=>[]})
  const user=userEvent.setup()
  const view=renderWithIntl(<KitchenAutoPrintToggle {...props}/>)
  const toggle=await screen.findByRole('button',{name:/Auto-print on this screen/})
  expect(toggle).toHaveAttribute('aria-pressed','false')
  expect(screen.getByText(/--kiosk-printing/)).toHaveTextContent(/default printer.*dialog/)
  toggle.focus()
  await user.keyboard('{Enter}')
  await waitFor(()=>expect(readDevice(key).enabledFor).toBe('pos'))
  fireEvent.click(screen.getByRole('button',{name:/Reset/}))
  expect(readDevice(key).enabledFor).toBe('pos')
  fireEvent.click(screen.getByRole('button',{name:/Confirm reset/}))
  await waitFor(()=>expect(localStorage.getItem(key)).toBeNull())
  view.rerender(<KitchenAutoPrintToggle {...props} mode="kds"/>)
  expect(screen.queryByText(/Auto-print/)).toBeNull()
})
test('unavailable coordination shows translated recovery',async()=>{
  Object.defineProperty(navigator,'locks',{configurable:true,value:undefined})
  renderWithIntl(<KitchenAutoPrintToggle {...props}/>)
  expect(await screen.findByRole('alert')).toHaveTextContent(/manual/i)
})

import { printPrepared } from '@/lib/print/browser-document'
jest.mock('@/lib/print/browser-document',()=>({printPrepared:jest.fn(async()=>true)}))

test.each(['pos','kds'] as const)('%s only claims a new eligible batch once, even with repeated delivery',async screenName=>{
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  jest.mocked(printPrepared).mockClear()
  const mode=screenName==='pos'?'cashier_kds':'kitchen_pc'
  const time='2026-12-12T09:00:00Z'
  const id=crypto.randomUUID()
  const ticket={branchId,id,batchNo:1,active:true,createdAt:'2026-12-12T09:01:00Z',updatedAt:time,orderNo:'B',orderType:'delivery',
    outputMode:{kitchen:mode},status:'ready',printItems:[{itemName:'Tea',remainingQuantity:1,voidedQuantity:0}]}
  const claims=jest.fn(()=>({copy:false}))
  global.fetch=jest.fn().mockImplementation(async (url:string)=>({ok:true,headers:new Headers({'X-Server-Time':time,'X-Kitchen-Scope':'A'}),
    json:async()=>url.endsWith('/print')?claims():url.endsWith(id)?ticket:[]}))
  const send=()=>window.dispatchEvent(new CustomEvent('pospay:kitchen-created',{detail:id}))
  const view=renderWithIntl(<KitchenAutoPrintToggle {...props} screen={screenName} mode={mode}/>)
  send()
  expect(claims).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button',{name:/Auto-print/}))
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('activeOnly=true'),expect.anything()))
  send()
  await waitFor(()=>expect(printPrepared).toHaveBeenCalledTimes(1))
  send()
  expect(readDevice(key).printedBatchIds).toEqual([id])
  expect(claims).toHaveBeenCalledTimes(1)
  expect(jest.mocked(printPrepared).mock.calls[0][1]).not.toContain('COPY')
  view.rerender(<KitchenAutoPrintToggle {...props} mode="kds"/>)
  send()
  expect(claims).toHaveBeenCalledTimes(1)
})

test('cashier ignores unknown output, keeps last valid location on failure, hides on confirmed KDS',async()=>{
  const {CashierAutoPrint}=await import('../KitchenAutoPrintToggle')
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  const location=(kitchen:string)=>({ok:true,json:async()=>({branches:[{id:branchId,outputMode:{kitchen}}]})})
  global.fetch=jest.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(location('cashier'))
    .mockRejectedValueOnce(Error()).mockResolvedValueOnce(location('kds'))
  renderWithIntl(<CashierAutoPrint tenantId={tenantId} branchId={branchId}/>)
  expect(screen.queryByText(/Auto-print/)).toBeNull()
  fireEvent.focus(window)
  expect(await screen.findByText(/Auto-print/)).toBeVisible()
  fireEvent.focus(window)
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(3))
  expect(screen.getByText(/Auto-print/)).toBeVisible()
  fireEvent.focus(window)
  await waitFor(()=>expect(screen.queryByText(/Auto-print/)).toBeNull())
})

test('a successful poll clears read and print failures and retries a refused claim',async()=>{
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  jest.mocked(printPrepared).mockClear()
  const time='2026-12-12T09:00:00Z',id=crypto.randomUUID()
  const ticket={branchId,id,batchNo:1,active:true,createdAt:'2026-12-12T09:01:00Z',updatedAt:time,orderNo:'B',orderType:'delivery',
    outputMode:{kitchen:'cashier'},status:'ready',printItems:[{itemName:'Tea',remainingQuantity:1,voidedQuantity:0}]}
  let polls=0,claims=0
  global.fetch=jest.fn().mockImplementation(async (url:string)=>{
    if(url.includes('activeOnly') && ++polls===1)throw Error('offline')
    if(url.endsWith('/print') && ++claims===1)return {ok:false,status:409}
    return {ok:true,headers:new Headers({'X-Server-Time':time,'X-Kitchen-Scope':'A'}),
      json:async()=>url.endsWith('/print')?{copy:false}:url.endsWith(id)?ticket:polls>2?[ticket]:[]}
  })
  const poll=async()=>act(async()=>{
    const call=jest.mocked(useRealtimeData).mock.calls.at(-1)!
    await call[0]({source:'poll',fresh:false})
  })
  renderWithIntl(<KitchenAutoPrintToggle {...props}/>)
  fireEvent.click(await screen.findByRole('button',{name:/Auto-print/}))
  expect(await screen.findByRole('alert')).toHaveTextContent(/refresh kitchen/i)
  await poll()
  expect(screen.queryByRole('alert')).toBeNull()
  await poll()
  expect(screen.getByRole('alert')).toHaveTextContent(/check the printer/i)
  expect(readDevice(key).printedBatchIds).toEqual([])
  await poll()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(printPrepared).toHaveBeenCalledTimes(1)
})
