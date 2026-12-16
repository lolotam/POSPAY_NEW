import {renderWithIntl} from '@/test-utils/intl'
import {fireEvent,screen,waitFor} from '@testing-library/react'
import {BillSplitPanel} from '../BillSplitPanel'
jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:jest.fn()}))
it('defers the order read until requested',()=>{
  renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD"/>)
  expect(screen.getByTestId('bill-split')).toBeEnabled()
  expect(screen.queryByTestId('split-panel')).toBeNull()
})

it('previews a 1+1 resplit after two of the four units have been issued', async () => {
  const original = global.fetch
  const css = global.CSS
  global.CSS = { ...css, supports: () => false } as typeof CSS
  const share = { restaurantOrderItemId: 'tea', quantityNumerator: '2', quantityDenominator: '1', grossAmount: '2.000' }
  const part = { total: '2.000', discountAmount: '0', taxAmount: '0', tipAmount: '0' }
  const bill = {
    id: 't7', tableId: 'T7', tenantId: 'company', splitActor: 'cashier', orderType: 'dine_in',
    updatedAt: 'v1', total: '4.000', items: [{ id: 'tea', itemName: 'Tea', quantity: 4 }],
    split: { currency: 'KWD', canRedistribute: true, protected: false, parts: [
      { ...part, id: 'issued', partNo: 1, saleId: 'invoice', invoiceTotal: '2.000', lines: [share] },
      { ...part, id: 'unpaid', partNo: 2, lines: [share] },
    ] },
  }
  const fetchMock = jest.fn(async (_url: string, options?: RequestInit) => ({
    ok: true,
    json: async () => options?.method ? { previewDigest: 'digest', parts: [] } : bill,
  }))
  global.fetch = fetchMock as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD" />, { locale: 'en' })
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByRole('button', { name: 'Split remaining balance' }))
    fireEvent.click(screen.getByTestId('split-item'))
    fireEvent.click(screen.getByTestId('split-distribute'))
    expect(screen.getAllByRole('textbox', { name: /Tea/ }).map(field => (field as HTMLInputElement).value))
      .toEqual(['1', '1'])
    expect(screen.getByTestId('preview')).toBeEnabled()
    fireEvent.click(screen.getByTestId('preview'))
    expect(await screen.findByTestId('confirm')).toBeEnabled()
    const [url, options] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/restaurant-orders/t7/split')
    expect(JSON.parse(String(options?.body))).toEqual({
      expectedUpdatedAt: 'v1', action: 'preview', operation: 'resplit_unpaid', mode: 'item',
      parts: [1, 2].map(partNo => ({ partNo, lines: [{ restaurantOrderItemId: 'tea', quantity: '1' }] })),
    })
  } finally {
    global.fetch = original
    global.CSS = css
  }
})


it.each(['ar','en'] as const)('invalidates an equal preview after a count change in %s',async locale=>{
  const original=global.fetch
  const css=global.CSS
  global.CSS={...css,supports:()=>false} as typeof CSS
  const order={id:'t7',tenantId:'company',splitActor:'cashier',tableId:'T7',orderType:'dine_in',items:[{id:'tea',itemName:'Tea',quantity:3}],total:'5.250',updatedAt:'v1'}
  global.fetch=jest.fn(async(_:unknown,options?:RequestInit)=>({ok:true,json:async()=>options?.method?
    {previewDigest:'digest',parts:[1,2].map(partNo=>({partNo,lines:[{restaurantOrderItemId:'tea',quantityNumerator:'3',quantityDenominator:'2',grossAmount:'2.625'}],total:'2.625',discountAmount:'0',taxAmount:'0'}))}:order})) as unknown as typeof fetch
  try{
    renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD"/>,{locale})
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByTestId('preview'))
    expect(await screen.findByTestId('confirm')).toBeEnabled()
    expect(screen.getAllByTestId('split-part')).toHaveLength(2)
    expect(screen.getAllByText('3/2')).toHaveLength(2)
    expect(screen.getAllByText(/Tea × 3/)).toHaveLength(2)
    for(const value of ['0','1','2.5','2e1','']){
      fireEvent.change(screen.getByTestId('count'),{target:{value}})
      expect(screen.getByTestId('preview')).toBeDisabled()
      expect(screen.getByRole('alert')).toBeVisible()
    }
    fireEvent.change(screen.getByTestId('count'),{target:{value:'51'}})
    expect(screen.queryByTestId('confirm')).toBeNull()
    expect(screen.getByTestId('preview')).toBeDisabled()
    fireEvent.change(screen.getByTestId('count'),{target:{value:'2'}})
    fireEvent.click(screen.getByTestId('split-item'))
    const fields=screen.getAllByRole('textbox',{name:/Tea/})
    expect(fields).toHaveLength(2)
    fireEvent.change(fields[0],{target:{value:'1'}})
    expect(screen.getByTestId('preview')).toBeDisabled()
    fireEvent.change(fields[1],{target:{value:'2'}})
    expect(screen.getByTestId('preview')).toBeEnabled()
  }finally{global.fetch=original;global.CSS=css}
})

it.each(['ar','en'] as const)('selects the sparse unpaid part and protects the terminal before sending money in %s',async locale=>{
  const original=global.fetch,css=global.CSS
  global.CSS={...css,supports:()=>false} as typeof CSS
  const part={id:'part-4',partNo:4,total:'1.250',subtotal:'1.250',discountAmount:'0.000',tipAmount:'0.000',taxAmount:'0.000',lines:[]}
  const bill={id:'t7',tenantId:'t',splitActor:'a',orderType:'dine_in',tableId:'T7',total:'2.500',items:[],updatedAt:'v1',
    split:{currency:'KWD',allocationDigest:'digest',protected:false,canRedistribute:false,rate:'1',
      parts:[{...part,id:'part-2',partNo:2,saleId:'invoice',outstanding:'0.000',invoiceTotal:'1.250'},part]}}
  const writes:object[]=[]
  global.fetch=jest.fn(async(_:unknown,options?:RequestInit)=>{
    if(options?.method)writes.push(JSON.parse(String(options.body)))
    return {ok:true,json:async()=>options?.method?{state:'pending'}:bill}
  }) as unknown as typeof fetch
  try{
    renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD"/>,{locale})
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByTestId('split-pay'))
    expect(screen.queryByTestId('split-method-credit')).toBeNull()
    fireEvent.click(screen.getByTestId('split-method-knet'))
    expect(screen.getByTestId('split-submit')).toBeDisabled()
    for(const [name,value] of [['terminal','TERM'],['date','2026-12-16'],['tip','0.250']]){
      fireEvent.change(screen.getByTestId('split-'+name),{target:{value}})
    }
    fireEvent.click(screen.getByTestId('split-submit'))
    await waitFor(()=>expect(writes).toHaveLength(1))
    expect(writes[0]).toMatchObject({action:'protect_payment',restaurantBillPartId:'part-4',allocatedTotal:'1.250',
      total:'1.500',payments:[{method:'knet',terminalId:'TERM',amount:'1.500'}]})
  }finally{global.fetch=original;global.CSS=css}
})
