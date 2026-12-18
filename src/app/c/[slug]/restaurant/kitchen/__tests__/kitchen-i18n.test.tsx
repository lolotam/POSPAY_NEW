import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import KitchenDisplayPage from '@/app/c/[slug]/restaurant/kitchen/page'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  // The chef drives the station of the kitchen: the actions of the station
  // are shown to the roles that hold manageRestaurantOrders.
  useSession: () => ({
    data: { user: { id: 'user-1', role: 'chef', tenantId: 'tenant-1' } },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

let mockCreated:(event:{id:string})=>void
let mockRefresh:()=>Promise<void>
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (refresh:typeof mockRefresh,options:{onKitchenCreation?:typeof mockCreated})=>{
    if(options?.onKitchenCreation){mockCreated=options.onKitchenCreation;mockRefresh=refresh}
    return {refresh:jest.fn(),isRealtime:false,isConnected:false}
  },
}))

const FIXED_NOW = new Date('2026-12-05T10:05:00.000Z')

const KITCHEN_ORDER = {
  branchId: 'main',
  id: 'kitchen-order-1',
  status: 'pending',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  restaurantOrderId: 'order-1',
  orderNo: 'ORD-1001',batchNo:2,serverName:'Noor',
  orderType: 'dine_in',
  tableName: 'Table 7',
  tableArea: 'Terrace',
  items: [
    {
      id: 'kitchen-item-1',
      status: 'pending',
      restaurantOrderItemId: 'item-1',
      itemName: 'Grilled Salmon',
      quantity: 1,
      modifiers: [{id:'cheese',name:'Extra Cheese',price:'0.250'}],
      notes: 'Well done',
    },
    {
      id: 'kitchen-item-2',
      status: 'ready',
      restaurantOrderItemId: 'item-2',
      itemName: 'Mint Lemonade',
      quantity: 1,
      modifiers: [],
      notes: null,
    },
  ],
  totalItems: 2,
  pendingItems: 1,
  preparingItems: 0,
  readyItems: 1,
  servedItems: 0,
}

const mockFetch = jest.fn()

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(FIXED_NOW)
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/kitchen-orders')) {
      return { ok: true, json: async () => [KITCHEN_ORDER] }
    }
    return { ok: true, json: async () => ({}) }
  })
  global.fetch = (async (url: string, init?: RequestInit) => url === '/api/kitchen-orders?view=outputs'
    ? {ok:true,json:async()=>({branches:[{id:'main',name:'Main',outputMode:{kitchen:'kds',receipt:'browser'}}]})}
    : mockFetch(url,init)) as typeof fetch
})

afterEach(() => {
  jest.useRealTimers()
})

it.each([['en','takeaway','Paid'],['ar','delivery','مدفوع']] as const)('shows payment beside preparation in %s',async(locale,orderType,label)=>{
  mockFetch.mockImplementation(async (url:string)=>({ok:true,json:async()=>url.includes('retractions')?[]:
    [{...KITCHEN_ORDER,paid:true,orderType,status:'pending',items:[{...KITCHEN_ORDER.items[0],status:'pending'}]}]}))
  renderKitchen(locale)
  await screen.findByText('ORD-1001')
  expect(screen.queryByRole('button',{name:/Remove from screen|إزالة من الشاشة/})).toBeNull()
  expect(screen.getByText(label)).toBeVisible()
  expect(screen.getByText(locale==='ar'?'قيد الانتظار':'Pending')).toBeVisible()
})

it.each(['en','ar'] as const)('keeps one-tap departure only for paid dine-in without a paid badge in %s',async locale=>{
  mockFetch.mockImplementation(async (url:string,init?:RequestInit)=>({ok:true,json:async()=>init?.method==='PUT'?
    {id:KITCHEN_ORDER.id,active:false,leftScreenAt:'2026-12-14T10:00:00Z'}:url.includes('retractions')?[]:[
      {...KITCHEN_ORDER,paid:true},{...KITCHEN_ORDER,id:'unpaid',orderNo:'ORD-1002',paid:false,orderType:'takeaway'}
    ]}))
  renderKitchen(locale)
  await screen.findByText('ORD-1002')
  expect(screen.queryByText(/^(Paid|مدفوع)$/)).toBeNull()
  const remove=screen.getByRole('button',{name:/Remove from screen|إزالة من الشاشة/})
  expect(remove.closest('[data-batch-id]')).toHaveAttribute('data-batch-id',KITCHEN_ORDER.id)
  await userEvent.setup({advanceTimers:jest.advanceTimersByTime}).click(remove)
  expect(mockFetch).toHaveBeenCalledWith('/api/kitchen-orders/'+KITCHEN_ORDER.id,
    expect.objectContaining({method:'PUT',body:JSON.stringify({action:'bump'})}))
})

function renderKitchen(locale: 'en' | 'ar') {
  return renderWithIntl(<KitchenDisplayPage />, { locale })
}

describe('restaurant namespace — kitchen display', () => {
  it('translates the kitchen status captions and actions in Arabic', async () => {
    renderKitchen('ar')

    expect(await screen.findByText('Kitchen Display'.replace('Kitchen Display', 'شاشة المطبخ'))).toBeInTheDocument()
    expect(screen.getAllByText('قيد الانتظار').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'الكل جاهز' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تقديم الأصناف' })).toBeInTheDocument()
    // Known order type caption is translated (pos.orderType.dineIn).
    expect(screen.getByText('محلي')).toBeInTheDocument()
  })

  it('keeps the English kitchen contract unchanged', async () => {
    renderKitchen('en')

    expect(await screen.findByText('Kitchen Display')).toBeInTheDocument()
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'All Ready' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark Served' })).toBeInTheDocument()
    expect(screen.getByText('Dine In')).toBeInTheDocument()
  })

  it('keeps tenant table names, item names and notes untouched', async () => {
    renderKitchen('ar')

    expect(await screen.findByText('Table 7')).toBeInTheDocument()
    expect((await screen.findAllByText(/Grilled Salmon/)).length).toBeGreaterThan(0)
    expect(screen.getByText('Well done')).toBeInTheDocument()
    expect(screen.getByText('(Terrace)')).toBeInTheDocument()
  })

  it('sends the raw kitchen item status payload', async () => {
    const user = userEvent.setup({ delay: null })
    renderKitchen('ar')

    await user.click((await screen.findAllByText(/Grilled Salmon/))[0])

    await waitFor(() => {
      const call = mockFetch.mock.calls.find(
        ([url, init]) => String(url).includes('/api/kitchen-orders/kitchen-order-1/items/kitchen-item-1') && init?.method === 'PUT',
      )
      expect(call).toBeDefined()
      expect(JSON.parse(String((call as [string, RequestInit])[1].body))).toMatchObject({
        expectedStatus:'pending',expectedRemainingQuantity:1,status:'preparing',
      })
    })
  })

  it('shows the same elapsed time value in English and Arabic', async () => {
    const { unmount } = renderKitchen('en')
    expect(await screen.findByText('5m ago')).toBeInTheDocument()
    unmount()

    renderKitchen('ar')
    expect(await screen.findByText('منذ 5 دقائق')).toBeInTheDocument()
  })

  it('sends checked ticket actions for All Ready and Mark Served in Arabic', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderKitchen('ar')

    await user.click(await screen.findByRole('button', { name: 'الكل جاهز' }))
    await waitFor(() => {
      const readyCall = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith('/api/kitchen-orders/kitchen-order-1') &&
          init?.method === 'PUT',
      )
      expect(readyCall).toBeDefined()
      expect(JSON.parse(String((readyCall as [string, RequestInit])[1].body)).action).toBe('all_ready')
    })

    const serveButton = screen.getByRole('button', { name: 'تقديم الأصناف' })
    await waitFor(() => expect(serveButton).toBeEnabled())
    await user.click(serveButton)
    await waitFor(() => {
      const servedCall = [...mockFetch.mock.calls].reverse().find(
        ([url, init]) =>
          String(url).endsWith('/api/kitchen-orders/kitchen-order-1') &&
          init?.method === 'PUT',
      )
      expect(servedCall).toBeDefined()
      expect(JSON.parse(String((servedCall as [string, RequestInit])[1].body)).action).toBe('mark_served')
    })
  })

  it.each([
    [0, 'الآن'],
    [1, 'منذ دقيقة'],
    [2, 'منذ دقيقتين'],
    [3, 'منذ 3 دقائق'],
    [11, 'منذ 11 دقيقة'],
    [100, 'منذ ساعة و40 دقيقة'],
  ])('renders Arabic elapsed time plural for %i minutes in restaurant namespace', async (minutes, expected) => {
    const createdAt = new Date(FIXED_NOW.getTime() - minutes * 60 * 1000).toISOString()
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/api/kitchen-orders')) {
        return { ok: true, json: async () => [{ ...KITCHEN_ORDER, createdAt }] }
      }
      return { ok: true, json: async () => ({}) }
    })

    renderKitchen('ar')
    expect(await screen.findByText(expected)).toBeInTheDocument()
  })
})

it('shows Extra Cheese on the ticket',async()=>{
  renderKitchen('en')
  expect(await screen.findByText(/Extra Cheese/)).toBeInTheDocument()
})

it.each([false,true])('shows retry when the bulk result is unconfirmed, HTTP success %s',async ok=>{
 const user=userEvent.setup({advanceTimers:jest.advanceTimersByTime})
 renderKitchen('en')
 const ready=await screen.findByRole('button',{name:/All Ready/i})
 mockFetch.mockResolvedValueOnce({ok,json:async()=>({})})
 await user.click(ready)
 expect(await screen.findByRole('button',{name:/retry/i})).toBeEnabled()
})

it.each(['ar','en'] as const)('shows the accepted server and batch in %s',async locale=>{
 renderKitchen(locale)
 expect(await screen.findByText('Noor')).toBeVisible()
 expect(screen.getByText(/Batch 2|دفعة 2/)).toBeVisible()
 expect(screen.getAllByText('ORD-1001')[0]).toBeVisible()
})

it('reuses the key after an unknown outcome and starts a new attempt after partial confirmation',async()=>{
 const user=userEvent.setup({advanceTimers:jest.advanceTimersByTime})
 renderKitchen('en')
 const ready=await screen.findByRole('button',{name:/All Ready/i})
 mockFetch.mockResolvedValueOnce({ok:false,status:503})
 await user.click(ready)
 const retry=await screen.findByRole('button',{name:/retry/i})
 const items=[KITCHEN_ORDER.items[0],{...KITCHEN_ORDER.items[1],status:'ready'}]
 mockFetch.mockResolvedValueOnce({ok:true,json:async()=>({...KITCHEN_ORDER,items,outcome:'partial',results:[
  {itemId:items[0].id,quantity:1,status:'pending',outcome:'failed',code:'KITCHEN_LINE_UPDATE_FAILED'},
  {itemId:items[1].id,quantity:1,status:'ready',outcome:'updated'},
 ]})})
 await waitFor(()=>expect(retry).toBeEnabled())
 await user.click(retry)
 await waitFor(()=>expect(mockFetch.mock.calls.filter(([,init])=>init?.method==='PUT')).toHaveLength(2))
 await waitFor(()=>expect(screen.getByRole('button',{name:/retry/i})).toBeEnabled())
 await user.click(screen.getByRole('button',{name:/retry/i}))
 await waitFor(()=>expect(mockFetch.mock.calls.filter(([,init])=>init?.method==='PUT')).toHaveLength(3))
 const keys=mockFetch.mock.calls.filter(([,init])=>init?.method==='PUT').map(([,init])=>init.headers['Idempotency-Key'])
 expect(keys).toHaveLength(3)
 expect(keys[1]).toBe(keys[0])
 expect(keys[2]).not.toBe(keys[0])
})

it('fetches persisted creation details once and clears the board after access loss',async()=>{
 renderKitchen('en')
 await screen.findAllByText('ORD-1001')
 const newOrder={...KITCHEN_ORDER,orderNo:'ORD-NEW',active:true,id:'fresh'}
 mockFetch.mockResolvedValueOnce({ok:true,json:async()=>newOrder})
 await act(async()=>{mockCreated({id:'fresh'});mockCreated({id:'fresh'})})
 expect(mockFetch.mock.calls.filter(([url])=>url==='/api/kitchen-orders/fresh')).toHaveLength(1)
 expect(screen.getAllByText('ORD-NEW')[0]).toBeVisible()
 mockFetch.mockResolvedValueOnce({ok:false,status:403})
 await act(async()=>mockRefresh())
 expect(screen.queryAllByText('ORD-1001')).toHaveLength(0)
})

it.each(['scope','ten pages','missing boundary','minute'])('reloads authorized active work on %s',async cause=>{
 let full=0,pages=0
 mockFetch.mockImplementation(async(url:string)=>{
   const headers={get:(key:string)=>key==='X-Server-Time'?new Date().toISOString():cause==='scope'&&pages?'next':'original'}
   if(url.includes('retractions'))return {ok:true,json:async()=>[]}
   if(url.includes('activeOnly')){
     full++
     return {ok:true,headers,json:async()=>full===1?[KITCHEN_ORDER]:[]}
   }
   if(url.includes('departedSince'))return {ok:true,headers,json:async()=>({data:[],hasMore:false})}
   pages++
   const cursor=cause==='missing boundary'?null:{id:'row-'+pages,updatedAt:new Date().toISOString()}
   return {ok:true,headers,json:async()=>({data:[{...KITCHEN_ORDER,active:true}],hasMore:cause==='ten pages',cursor})}
 })
 renderKitchen('en')
 await screen.findAllByText('ORD-1001')
 if(cause==='minute')jest.setSystemTime(new Date(Date.now()+60000))
 await act(async()=>mockRefresh())
 expect(full).toBe(2)
 expect(pages).toBe(cause==='ten pages'?10:cause==='minute'?0:1)
 expect(screen.queryAllByText('ORD-1001')).toHaveLength(0)
})

it.each([true, false])('observes an unpublished commit once, including a departure before polling (active=%s)', async active => {
  const headers = { get: (key:string) => key === 'X-Server-Time' ? new Date().toISOString() : 'scope' }
  const row = { ...KITCHEN_ORDER, id:'unpublished', orderNo:'ORD-LOST', active }
  mockFetch.mockImplementation(async (url:string) => {
    if (url.includes('retractions')) return { ok:true, json:async () => [] }
    if (url.includes('activeOnly')) return { ok:true, headers, json:async () => [KITCHEN_ORDER] }
    const data = url.includes('departedSince') ? [] : [row]
    return { ok:true, headers, json:async () => ({data, hasMore:false, cursor:row}) }
  })
  renderKitchen('en')
  await screen.findAllByText('ORD-1001')
  const commit = Date.now()
  // Neither the client response nor the websocket message reached this device.
  await act(async () => { jest.advanceTimersByTime(15000); await mockRefresh() })
  expect(Date.now() - commit).toBeLessThanOrEqual(20000)
  expect(screen.queryAllByText('ORD-LOST')).toHaveLength(active ? 1 : 0)
  await act(async () => { mockCreated({id:row.id}); await mockRefresh() })
  expect(mockFetch.mock.calls.some(([url]) => url === '/api/kitchen-orders/unpublished')).toBe(false)
  expect(screen.queryAllByText('ORD-LOST')).toHaveLength(active ? 1 : 0)
})

it('announces recovery from a broken cursor even when the board was empty', async () => {
  const headers = { get: (key:string) => key === 'X-Server-Time' ? new Date().toISOString() : 'scope' }
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  let reads = 0
  mockFetch.mockImplementation(async (url:string) => {
    if (url.includes('retractions')) return {ok:true, json:async () => []}
    if (url.includes('activeOnly')) {
      if (++reads > 1) await pending
      return {ok:true, headers, json:async () => reads === 1 ? [] : [KITCHEN_ORDER]}
    }
    return {ok:true, headers, json:async () => ({data:[], hasMore:url.includes('updatedSince')})}
  })
  renderKitchen('en')
  await waitFor(() => expect(mockFetch.mock.calls.some(([url]) => url.includes('departedSince'))).toBe(true))
  let reload!: Promise<void>
  await act(async () => { reload = mockRefresh() })
  try {
    expect(screen.getByText('Refreshing kitchen orders…')).toBeVisible()
  } finally {
    await act(async () => { finish(); await reload })
  }
  expect(screen.queryByText('Refreshing kitchen orders…')).toBeNull()
  expect(screen.getAllByText('ORD-1001')[0]).toBeVisible()
})

import {toast} from '@/components/ui/toast'

it.each(['ar','en'] as const)('translates server refusals without displaying raw text in %s',async locale=>{
  const report=jest.spyOn(toast,'error').mockImplementation(()=>undefined)
  try {
    const user=userEvent.setup({delay:null})
    renderKitchen(locale)
    const button=(await screen.findAllByText(/Grilled Salmon/))[0]
    mockFetch.mockResolvedValueOnce({ok:false,status:400,json:async()=>({error:'Internal SQL detail'})})
    await user.click(button)
    await waitFor(()=>expect(report).toHaveBeenCalledWith(locale==='ar'?'تعذّر تحديث الصنف':'Failed to update item'))
    expect(report).not.toHaveBeenCalledWith('Internal SQL detail')
  } finally {report.mockRestore()}
})


it('keeps visible tickets and withdrawals through failed polls and hides only known cashier branches',async()=>{
  const outputs=jest.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ok:true,json:async()=>({branches:[{id:'main',name:'Main',outputMode:{kitchen:'cashier'}}]})})
    .mockResolvedValue({ok:false,status:503})
  const tickets=[KITCHEN_ORDER,{...KITCHEN_ORDER,id:'other',branchId:'absent',orderNo:'ORD-OTHER'}]
  const notices=tickets.map(row=>({id:row.id,branchId:row.branchId,itemName:'Withdrawal-'+row.branchId,
    orderNo:'Before',reason:'Wrong order',quantity:1}))
  global.fetch=jest.fn(async(url)=>String(url).includes('view=outputs') ? outputs() :
    {ok:true,json:async()=>String(url).includes('retractions')?notices:tickets})
  renderKitchen('en')
  await screen.findByText(/Withdrawal-main/)
  expect(screen.getAllByText('ORD-1001')[0]).toBeVisible()
  expect(screen.queryAllByRole('button',{name:'Acknowledge'})).toHaveLength(0)
  expect(screen.getByText(/actions are paused/i)).toBeVisible()
  for(let i=0;i<2;i++){
    await act(async()=>{await jest.advanceTimersByTimeAsync(15000)})
    expect(screen.queryByText(/Withdrawal-main/)).toBeNull()
    expect(screen.queryAllByText('ORD-1001')).toHaveLength(0)
    expect(screen.getAllByText('ORD-OTHER')[0]).toBeVisible()
    expect(screen.getByText(/Withdrawal-absent/)).toBeVisible()
    expect(screen.getByRole('button',{name:'Acknowledge'})).toBeVisible()
    expect(screen.getByRole('button',{name:'All Ready'})).toBeVisible()
    expect(screen.queryByText(/actions are paused/i)).toBeNull()
  }
  expect(outputs).toHaveBeenCalledTimes(3)
})

import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { deviceKey } from '@/lib/print/device-print-state'
import { printPrepared } from '@/lib/print/browser-document'
jest.mock('@/lib/print/browser-document',()=>({printPrepared:jest.fn(async()=>true)}))

test('branch filters hide controls without stopping another kitchen PC observer',async()=>{
  const tenantId=crypto.randomUUID(),branchId=crypto.randomUUID(),id=crypto.randomUUID()
  const key=deviceKey(tenantId,branchId)
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  localStorage.setItem(key,JSON.stringify({enabledFor:'kds',printedBatchIds:[]}))
  const branches=[{id:branchId,name:'Kitchen PC',outputMode:{kitchen:'kitchen_pc'}},
    {id:'main',name:'Main',outputMode:{kitchen:'kds'}}]
  const ticket={...KITCHEN_ORDER,id,branchId,active:true,batchNo:1,orderType:'delivery',
    createdAt:'2026-12-05T10:06:00Z',updatedAt:'2026-12-05T10:06:00Z',outputMode:{kitchen:'kitchen_pc'},
    printItems:[{itemName:'Tea',remainingQuantity:1,voidedQuantity:0}]}
  global.fetch=jest.fn().mockImplementation(async (url:string)=>({ok:true,headers:new Headers({
    'X-Server-Time':FIXED_NOW.toISOString(),'X-Kitchen-Scope':'test'}),
    json:async()=>url.includes('view=outputs')?{branches}:url.includes('retractions')?[]:
      url.endsWith('/print')?{copy:false}:url.endsWith(id)?ticket:[KITCHEN_ORDER]}))
  try{
    renderWithIntl(<CompanyContextProvider value={{tenantId,tenantName:'Test',tenantSlug:'test',role:'owner',
      businessType:'restaurant',isOwner:true,currency:'KWD',dateFormat:'',timeFormat:''}}>
      <KitchenDisplayPage/>
    </CompanyContextProvider>,{locale:'en'})
    await screen.findByRole('button',{name:/Auto-print/})
    await userEvent.setup({delay:null}).click(screen.getByRole('button',{name:'Main'}))
    expect(screen.queryByRole('button',{name:/Auto-print/})).toBeNull()
    await act(async()=>{window.dispatchEvent(new CustomEvent('pospay:kitchen-created',{detail:id}))})
    expect(printPrepared).toHaveBeenCalledTimes(1)
  }finally{localStorage.removeItem(key)}
})

it.each(['kds','cashier','absent'])('keeps pending and failed reads read-only until %s is confirmed',async mode=>{
  let finish!:()=>void
  const pending=new Promise<void>(resolve=>{finish=resolve})
  const branches=mode==='absent'?[]:[{id:'main',name:'Main',outputMode:{kitchen:mode}}]
  const outputs=jest.fn().mockImplementationOnce(async()=>{await pending;return {ok:false,status:503}})
    .mockResolvedValueOnce({ok:true,json:async()=>({branches:[{id:'main',outputMode:{kitchen:'invalid'}}]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({branches})})
    .mockRejectedValue(new Error('offline'))
  const notice={id:'notice',branchId:'main',itemName:'Rice',orderNo:'ORD-OLD',reason:'Wrong order',quantity:1}
  global.fetch=jest.fn(async url=>String(url).includes('view=outputs')?outputs():
    {ok:true,json:async()=>String(url).includes('retractions')?[notice]:[{...KITCHEN_ORDER,paid:true}]})
  renderKitchen('en')
  await screen.findByText(/Rice/)
  const paused=()=>{
    expect(screen.getByText('ORD-1001')).toBeVisible()
    expect(screen.getByText(/Grilled Salmon/)).toBeVisible()
    expect(screen.getByText('Extra Cheese')).toBeVisible()
    expect(screen.getByText(/Mint Lemonade/)).toBeVisible()
    expect(screen.getByText(/Rice/)).toBeVisible()
    expect(document.querySelector('[data-batch-id] button')).toBeNull()
    expect(screen.queryByRole('button',{name:'Acknowledge'})).toBeNull()
    expect(screen.getByText(/actions are paused/i)).toBeVisible()
  }
  paused()
  await act(async()=>{finish()})
  paused()
  await act(async()=>{window.dispatchEvent(new Event('focus'))})
  paused()
  for(let i=0;i<2;i++){
    await act(async()=>{window.dispatchEvent(new Event('focus'))})
    expect(screen.queryByText(/actions are paused/i)).toBeNull()
    if(mode==='cashier'){
      expect(screen.queryByText('ORD-1001')).toBeNull()
      expect(screen.queryByText(/Rice/)).toBeNull()
    }else{
      for(const name of [/Grilled Salmon/,/Mint Lemonade/,/All Ready/,/Mark Served/,/Acknowledge/]){
        expect(screen.getByRole('button',{name})).toBeEnabled()
      }
    }
  }
  expect(outputs).toHaveBeenCalledTimes(4)
})
