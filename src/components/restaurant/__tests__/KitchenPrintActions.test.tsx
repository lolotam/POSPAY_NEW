import { fireEvent,screen,waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { PrintBoundary } from '../KitchenPrintBaseline'
import { KitchenPrintActions } from '../KitchenPrintActions'
import { printPrepared } from '@/lib/print/browser-document'
jest.mock('@/lib/print/browser-document',()=>({printPrepared:jest.fn()}))
const props={branchId:'a',mode:'cashier' as const,screen:'cashier' as const,batch:{id:'id',batchNo:1}}
test('one pending request, no output after a mode change',async()=>{
  const old=global.fetch
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>({id:'id',branchId:'a',outputMode:{kitchen:'kds'}})})
  try {
    const {rerender}=renderWithIntl(<KitchenPrintActions {...props}/>)
    const button=screen.getByRole('button')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(jest.mocked(fetch).mock.calls.filter(([url])=>String(url).includes('kitchen-orders'))).toHaveLength(1)
    expect(printPrepared).not.toHaveBeenCalled()
    rerender(<KitchenPrintActions {...props} mode="kds"/>)
    expect(screen.queryByRole('button')).toBeNull()
  } finally { global.fetch=old }
})

test('refreshed ticket uses the selected cashier roll and never prints on mount',async()=>{
  const old=global.fetch
  const source={id:'id',branchId:'a',outputMode:{kitchen:'cashier'},orderType:'delivery',orderNo:'ORD1',
    status:'ready',createdAt:'2026-12-12T09:00:00Z',printItems:[{itemName:'Soup',remainingQuantity:1,voidedQuantity:0}]}
  global.fetch=jest.fn().mockImplementation(async url=>({ok:true,headers:new Headers(),json:async()=>url.includes('settings')?{receipt:{paperSize:'thermal_80mm'}}:url.endsWith('/print')?{copy:false}:source}))
  jest.mocked(printPrepared).mockResolvedValue(true)
  try{
    renderWithIntl(<KitchenPrintActions {...props} cashierPaper="58mm"/>)
    expect(printPrepared).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button'))
    await waitFor(()=>expect(printPrepared).toHaveBeenCalledWith(
      expect.any(String),expect.stringContaining('Soup'),'en',expect.objectContaining({paperSize:'thermal_58mm'})))
  }finally{global.fetch=old}
})

test('the kitchen PC can keep a selected record after the board removes a card',async()=>{
  const {KitchenHistory}=await import('../KitchenPrintActions')
  const old=global.fetch
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>({id:'record',branchId:'a',
    outputMode:{kitchen:'kitchen_pc'},printItems:[{}],withdrawals:[{id:'abcd',quantity:1,itemName:'Soup'}]})})
  try{
    renderWithIntl(<KitchenHistory branchId="a" records={[{id:'record',orderNo:'ORD-9',batchNo:2}]}/>)
    fireEvent.click(screen.getByRole('button',{name:/ORD-9/}))
    expect(await screen.findByRole('button',{name:/VOID/})).toBeVisible()
    expect(fetch).toHaveBeenCalledWith('/api/kitchen-orders/record',{cache:'no-store'})
  }finally{global.fetch=old}
})

test('manual reload uses server COPY, branch time and 80mm on settings failure',async()=>{
  const old=global.fetch
  const id=crypto.randomUUID(),branchId=crypto.randomUUID(),tenantId=crypto.randomUUID()
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  let claims=0
  const source={id,branchId,branchTimeZone:'Asia/Tokyo',outputMode:{kitchen:'cashier'},orderType:'delivery',orderNo:'ORD1',
    status:'ready',createdAt:'2026-12-12T09:00:00Z',printItems:[{itemName:'Soup',remainingQuantity:1,voidedQuantity:0}]}
  global.fetch=jest.fn().mockImplementation(async url=>({
    ok:!url.includes('settings'),headers:new Headers(),json:async()=>url.endsWith('/print')?{copy:claims++>0}:source}))
  jest.mocked(printPrepared).mockClear().mockResolvedValue(true)
  try{
    for(const count of [1,2]){
      // Simulate another device with no local evidence of the first claim.
      localStorage.removeItem(deviceKey(tenantId,branchId))
      const view=renderWithIntl(<CompanyContextProvider value={{tenantId,tenantName:'Test',tenantSlug:'test',role:'owner',
        businessType:'restaurant',isOwner:true,currency:'KWD',dateFormat:'',timeFormat:''}}>
        <PrintBoundary.Provider value={Date.parse('2026-12-12T08:00:00Z')}>
          <KitchenPrintActions {...props} batch={{id}} branchId={branchId}/>
        </PrintBoundary.Provider>
      </CompanyContextProvider>)
      expect(claims).toBe(count-1)
      fireEvent.click(screen.getByRole('button'))
      await waitFor(()=>expect(printPrepared).toHaveBeenCalledTimes(count))
      expect(fetch).toHaveBeenCalledWith('/api/kitchen-orders/'+id+'/print',expect.objectContaining({
        method:'POST',body:JSON.stringify({branchId,screen:'cashier'})}))
      const [,html,,settings]=jest.mocked(printPrepared).mock.calls[count-1]
      expect(settings.paperSize).toBe('thermal_80mm')
      expect(html).toMatch(/18:00|6:00 PM/)
      expect(html.includes('COPY')).toBe(count===2)
      view.unmount()
    }
  }finally{global.fetch=old}
})

import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { deviceKey,readDevice } from '@/lib/print/device-print-state'
test('manual printing with automation off and no baseline records the batch and marks COPY',async()=>{
  const tenantId=crypto.randomUUID(),branchId=crypto.randomUUID(),id=crypto.randomUUID()
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async (_:string,fn:()=>unknown)=>fn()}})
  const old=global.fetch
  const source={id,branchId,batchNo:1,outputMode:{kitchen:'cashier'},orderType:'delivery',orderNo:'ORD1',
    status:'ready',createdAt:'2026-12-12T09:00:00Z',printItems:[{itemName:'Soup',remainingQuantity:1,voidedQuantity:0}]}
  global.fetch=jest.fn().mockImplementation(async url=>({ok:true,headers:new Headers(),json:async()=>url.endsWith('/print')?{copy:false}:source}))
  jest.mocked(printPrepared).mockClear().mockResolvedValue(true)
  try{
    renderWithIntl(<CompanyContextProvider value={{tenantId,tenantName:'Test',tenantSlug:'test',role:'owner',
      businessType:'restaurant',isOwner:true,currency:'KWD',dateFormat:'',timeFormat:''}}>
      <KitchenPrintActions {...props} branchId={branchId} batch={{id}}/>
    </CompanyContextProvider>)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(()=>expect(printPrepared).toHaveBeenCalledTimes(1))
    expect(jest.mocked(printPrepared).mock.calls[0][1]).toContain('COPY')
    expect(readDevice(deviceKey(tenantId,branchId))).toEqual({enabledFor:null,printedBatchIds:[id]})
  }finally{global.fetch=old}
})

test('missing company context cannot certify an original',async()=>{
  const old=global.fetch
  const source={id:'id',branchId:'a',outputMode:{kitchen:'cashier'},orderType:'delivery',orderNo:'ORD1',
    status:'ready',createdAt:'2026-12-12T09:00:00Z',printItems:[{itemName:'Soup',remainingQuantity:1,voidedQuantity:0}]}
  global.fetch=jest.fn().mockImplementation(async url=>({ok:true,headers:new Headers(),json:async()=>url.endsWith('/print')?{copy:false}:source}))
  jest.mocked(printPrepared).mockClear().mockResolvedValue(true)
  try{
    renderWithIntl(<KitchenPrintActions {...props}/>)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(()=>expect(printPrepared).toHaveBeenCalledTimes(1))
    expect(jest.mocked(printPrepared).mock.calls[0][1]).toContain('COPY')
  }finally{global.fetch=old}
})

const batchId='a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const noticeId='b1a7f2b4-45ad-45d9-9513-897fc83256a4'
const internal=/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|a31a6dd9|b1a7f2b4/i

test.each([17,null])('history and action labels expose only public numbers for batch %s',async batchNo=>{
  const {KitchenHistory}=await import('../KitchenPrintActions')
  const old=global.fetch
  const record={id:batchId,orderNo:'ORD-42',batchNo}
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>({...record,branchId:'a',outputMode:{kitchen:'kitchen_pc'},
    printItems:[{}],withdrawals:[{id:noticeId,quantity:1,itemName:'Soup'}]})})
  try{
    renderWithIntl(<KitchenHistory branchId="a" records={[record]}/>)
    fireEvent.click(screen.getByRole('button',{name:/ORD-42/}))
    await screen.findByRole('button',{name:/VOID/})
    expect(screen.getByRole('textbox')).not.toHaveValue(batchId)
    // The fold toggle carries no number; the three labels with numbers are checked.
    const buttons=screen.getAllByRole('button').filter(b=>!b.hasAttribute('disabled')&&!b.hasAttribute('aria-expanded'))
    expect(buttons).toHaveLength(3)
    for(const button of buttons){
      expect(button.textContent).not.toMatch(internal)
      expect(button).toHaveTextContent('ORD-42')
      expect(button).toHaveTextContent(batchNo?'17':'Legacy batch')
    }
  }finally{global.fetch=old}
})

test.each(['RO-000042','ro-٠٠٠٠٤٢','ro-۰۰۰۰۴۲'])('finds departed batches by %s in this branch only',async input=>{
  const {KitchenHistory}=await import('../KitchenPrintActions')
  const old=global.fetch
  const order={orderNo:'RO-000042',branchId:'a',kitchenOrders:[{id:batchId,batchNo:17}]}
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>({data:[order,
    {...order,branchId:'b',kitchenOrders:[{id:noticeId,batchNo:99}]}]})})
  try{
    renderWithIntl(<KitchenHistory branchId="a" records={[]}/>)
    fireEvent.change(screen.getByRole('textbox'),{target:{value:input}})
    fireEvent.click(screen.getByRole('button',{name:'Look up batch'}))
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('search='+input.slice(0,3)+'000042&'),expect.anything())
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder',expect.stringContaining('RO-000017'))
    expect(await screen.findByRole('button',{name:/RO-000042.*17/})).toBeVisible()
    expect(screen.queryByRole('button',{name:/99/})).toBeNull()
    expect(document.body.textContent).not.toMatch(internal)
  }finally{global.fetch=old}
})
test('legacy documents cannot expose an internal order reference',()=>{
  const batch={id:batchId,batchNo:null,orderNo:noticeId}
  renderWithIntl(<KitchenPrintActions {...props} batch={batch}/>)
  expect(screen.getByRole('button')).toHaveTextContent('Legacy batch')
  expect(document.body.textContent).not.toMatch(internal)
})

describe('batch lookup outcomes and the fold on small screens',()=>{
  it.each([
    ['an unknown number',{data:[]}],
    ['a number in another branch',{data:[{orderNo:'RO-000099',branchId:'b',kitchenOrders:[{id:'x',batchNo:1}]}]}],
  ])('says the order was not found for %s, not that printing failed',async(_case,body)=>{
    const {KitchenHistory}=await import('../KitchenPrintActions')
    const old=global.fetch
    global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>body})
    try{
      renderWithIntl(<KitchenHistory branchId="a" records={[]}/>)
      fireEvent.change(screen.getByRole('textbox'),{target:{value:'RO-000099'}})
      fireEvent.click(screen.getByRole('button',{name:'Look up batch'}))
      expect((await screen.findByRole('alert')).textContent).toBe('No order with this number in this branch.')
    }finally{global.fetch=old}
  })

  it('says printing failed when the lookup request breaks',async()=>{
    const {KitchenHistory}=await import('../KitchenPrintActions')
    const old=global.fetch
    global.fetch=jest.fn().mockResolvedValue({ok:false,headers:new Headers(),json:async()=>({})})
    try{
      renderWithIntl(<KitchenHistory branchId="a" records={[]}/>)
      fireEvent.change(screen.getByRole('textbox'),{target:{value:'RO-000099'}})
      fireEvent.click(screen.getByRole('button',{name:'Look up batch'}))
      expect((await screen.findByRole('alert')).textContent).toBe('Could not print. Check the printer before retrying.')
    }finally{global.fetch=old}
  })

  it('folds the lookup behind a 44px toggle below md and opens it on demand',async()=>{
    const {KitchenHistory}=await import('../KitchenPrintActions')
    renderWithIntl(<KitchenHistory branchId="a" records={[]}/>)
    const toggle=screen.getByRole('button',{name:'Show batch lookup'})
    expect(toggle).toHaveClass('min-h-[44px]','md:hidden')
    expect(toggle).toHaveAttribute('aria-expanded','false')
    const panel=screen.getByRole('textbox').parentElement!
    expect(panel).toHaveClass('hidden','md:flex')
    expect(toggle).toHaveAttribute('aria-controls',panel.id)
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded','true')
    expect(panel).not.toHaveClass('hidden')
    expect(panel).toHaveClass('md:flex')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded','false')
    expect(panel).toHaveClass('hidden','md:flex')
  })

  it('says the order has no batches yet when it is in this branch without one',async()=>{
    const {KitchenHistory}=await import('../KitchenPrintActions')
    const old=global.fetch
    global.fetch=jest.fn().mockResolvedValue({ok:true,headers:new Headers(),json:async()=>({data:[{orderNo:'RO-000099',branchId:'a',kitchenOrders:[]}]})})
    try{
      renderWithIntl(<KitchenHistory branchId="a" records={[]}/>)
      fireEvent.change(screen.getByRole('textbox'),{target:{value:'RO-000099'}})
      fireEvent.click(screen.getByRole('button',{name:'Look up batch'}))
      expect((await screen.findByRole('alert')).textContent).toBe('This order has no kitchen batches yet.')
    }finally{global.fetch=old}
  })
})
