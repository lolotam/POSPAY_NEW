import {renderWithIntl} from '@/test-utils/intl'
import { buildSavedSplit } from '@/test-utils/restaurant-order-split'
import {act,fireEvent,screen,waitFor} from '@testing-library/react'
import {beginIntent,checkoutStorageKey,persistAttempt} from '@/lib/pos/checkout-intent'
import {createRestaurantQueue, type SplitVersionChange} from '@/lib/pos/restaurant-queue'
import arErrors from '../../../../messages/ar/errors.json'
import arPos from '../../../../messages/ar/pos.json'
import enErrors from '../../../../messages/en/errors.json'
import enPos from '../../../../messages/en/pos.json'
import {BillSplitPanel} from '../BillSplitPanel'
import enCheckout from '../../../../messages/en/posCheckout.json'
jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:jest.fn()}))
it('defers the order read until requested',()=>{
  renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD"/>)
  expect(screen.getByTestId('bill-split')).toBeEnabled()
  expect(screen.queryByTestId('split-panel')).toBeNull()
})

it('renders a delivery split heading without a table separator', async () => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({
    id: 'delivery-bill', orderNo: 'DEL-001', orderType: 'delivery', table: null,
    total: '2.000', items: [],
  }) })) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId="delivery-bill" currency="KWD" />)
    fireEvent.click(screen.getByTestId('bill-split'))
    expect(await screen.findByRole('heading', { name: 'DEL-001' })).toBeVisible()
  } finally {
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

const giftCardBill = {
  id: 'gift-card-bill', tenantId: 'company', splitActor: 'cashier', tableId: 'T7',
  orderType: 'dine_in', total: '12.500', updatedAt: 'v1',
  items: [
    { id: 'card-line', itemId: 'card', itemName: 'Gift card', quantity: 1, unitPrice: '10.000' },
    { id: 'burger-line', itemId: 'burger', itemName: 'Burger', quantity: 1, unitPrice: '2.500' },
  ],
}

it('excludes a voided delivery part from the amount still unissued', async () => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  const part = { subtotal: '2.500', discountAmount: '0.000', taxAmount: '0.000', tipAmount: '0.000', serviceAmount: '0.000', taxBreakdown: [], lines: [] }
  const bill = { ...giftCardBill, orderType: 'delivery', tableId: null, split: buildSavedSplit([
    { ...part, id: 'void', partNo: 1, total: '2.500', saleId: 'invoice', invoiceTotal: '2.500', chargedFee: '0.000', voided: true },
    { ...part, id: 'unissued', partNo: 2, total: '3.000', deliveryFee: '0.500', chargedFee: undefined },
  ]) }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => bill })) as unknown as typeof fetch

  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD" />)
    fireEvent.click(screen.getByTestId('bill-split'))
    const amounts = await screen.findByText(text => text.startsWith(enPos.billSplit.issued) && text.includes(enPos.billSplit.unissued))
    expect(amounts).toHaveTextContent(`${enPos.billSplit.issued} 0.000`)
    expect(amounts).toHaveTextContent(`${enPos.billSplit.unissued} 3.000`)
  } finally {
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

it.each([200, 409])('only adopts a delivery split version after a successful confirm (HTTP %s)', async status => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  const bill = {
    ...giftCardBill, id: 'delivery-split', orderType: 'delivery' as const, tableId: null,
    updatedAt: '2026-12-18T12:00:00.000Z',
    items: [{ id: 'dish', itemId: 'menu-item', itemName: 'Dish', unitPrice: '12.500',
      quantity: 1, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }],
  }
  const saved = { ...bill, updatedAt: '2026-12-18T12:00:01.000Z', splitMode: 'equal' }
  const queue = createRestaurantQueue(originalFetch)
  queue.hydrate(bill)
  const onVersion = jest.fn((event: Event) => queue.acceptSplitVersion((event as CustomEvent<SplitVersionChange>).detail))
  window.addEventListener('pos:split-version', onVersion)
  let confirmed = false
  global.fetch = jest.fn(async (_url: string, options?: RequestInit) => {
    if (!options?.method) return { ok: true, json: async () => confirmed ? saved : bill }
    const { action } = JSON.parse(String(options.body))
    if (action === 'preview') return { ok: true, json: async () => ({ previewDigest: 'digest', parts: [] }) }
    confirmed = status === 200
    return { ok: confirmed, status, json: async () => confirmed ? saved : {} }
  }) as unknown as typeof fetch

  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD" />)
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByTestId('preview'))
    fireEvent.click(await screen.findByTestId('confirm'))
    if (status === 200) {
      await waitFor(() => expect(queue.current()).toMatchObject({ updatedAt: saved.updatedAt, splitMode: 'equal' }))
      expect(queue.current()?.items).toBe(bill.items)
      const [event] = onVersion.mock.calls[0]
      const changedElsewhere = { ...bill, updatedAt: '2026-12-18T12:00:02.000Z' }
      queue.hydrate(changedElsewhere)
      expect(onVersion(event)).toBe(false)
      expect(queue.current()).toBe(changedElsewhere)
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent(enPos.billSplit.stale)
      expect(queue.current()?.updatedAt).toBe(bill.updatedAt)
      expect(onVersion).not.toHaveBeenCalled()
    }
  } finally {
    window.removeEventListener('pos:split-version', onVersion)
    window.sessionStorage.removeItem(checkoutStorageKey({
      kind: 'sale', tenantId: bill.tenantId, userId: bill.splitActor, billId: `split:${bill.id}`,
    }))
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

it.each(['ar', 'en'] as const)('shows exclusive-only tax on a saved split part in %s', async locale => {
  const labels = locale === 'ar' ? arPos.billSplit : enPos.billSplit
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  const bill = { ...giftCardBill, split: buildSavedSplit([{
    id: 'part', partNo: 1, subtotal: '2.500', discountAmount: '0.000', taxAmount: '0.500',
    tipAmount: '0.000', serviceAmount: '0.000', chargedFee: undefined, total: '3.000',
    taxBreakdown: [{ taxName: 'VAT', rate: 20, accountId: null, includedInPrice: false, amount: '0.500' }],
    lines: [{
      id: 'share', restaurantOrderItemId: 'burger-line', grossAmount: '2.500',
      quantityNumerator: '1', quantityDenominator: '1', postingQuantity: '1.000',
      discountAmount: '0.000', taxAmount: '0.500', total: '3.000', serviceEligibleBase: '2.500',
    }],
  }]) }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => bill })) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD" />, { locale })
    fireEvent.click(screen.getByTestId('bill-split'))
    const part = await screen.findByTestId('split-part')
    expect(part).toHaveTextContent(`${labels.taxExclusive} 0.500`)
    expect(part).not.toHaveTextContent(labels.taxIncluded)
  } finally {
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

it.each(['ar','en'] as const)('confirms a zero invoice with saved components and no tender in %s', async locale => {
  const originalFetch=global.fetch
  const css=global.CSS
  global.CSS={...css,supports:()=>false} as typeof CSS
  const labels=locale==='ar'?arPos.billSplit:enPos.billSplit
  const bill={...giftCardBill,split:buildSavedSplit([
    {id:'part',partNo:1,subtotal:'1.200',discountAmount:'1.100',taxAmount:'0.025',tipAmount:'0.000',
      serviceAmount:'0.000',
      chargedFee: undefined,
      total:'0.100',taxBreakdown:[{taxName:'VAT',rate:33.33,accountId:null,includedInPrice:true,amount:'0.025'}],
      lines:[{id:'share',restaurantOrderItemId:'burger-line',grossAmount:'1.200',
        quantityNumerator:'1',quantityDenominator:'1',postingQuantity:'1.000',discountAmount:'1.100',taxAmount:'0.025',total:'0.100',
        serviceEligibleBase:'0.075'}]},
  ], { rate: '1.00', factor: '0.0100' })}
  const fetchMock=jest.fn(async (_url:string,options?:RequestInit)=>({
    ok:true,json:async()=>options?.method?{id:'sale',unsettledPartCount:0}:bill,
  }))
  global.fetch=fetchMock as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD"/>,{locale})
    fireEvent.click(screen.getByTestId('bill-split'))
    expect(await screen.findByTestId('split-part')).toHaveTextContent(labels.originalTip)
    expect(screen.getByTestId('split-part')).toHaveTextContent(`${labels.taxIncluded} 0.025`)
    expect(screen.getByTestId('split-part')).not.toHaveTextContent(labels.taxExclusive)
    fireEvent.click(screen.getByTestId('split-pay'))
    fireEvent.change(screen.getByRole('textbox',{name:labels.points}),{target:{value:'10'}})
    expect(screen.getByText(labels.zeroConfirmation)).toBeVisible()
    expect(screen.queryByTestId('split-method-cash')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:labels.confirmZero}))
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith('/api/sales',expect.objectContaining({method:'POST'})))
    const [,options]=fetchMock.mock.calls.find(([url,request])=>url==='/api/sales'&&request?.method==='POST')!
    const payload=JSON.parse(String(options?.body))
    expect(payload).toMatchObject({confirmZero:true,total:'0.000',tipAmount:'0.000'})
    expect(payload.payments).toBeUndefined()
  } finally {
    window.sessionStorage.removeItem(checkoutStorageKey({
      kind:'sale',tenantId:bill.tenantId,userId:bill.splitActor,billId:`split:${bill.id}`,
    }))
    global.fetch=originalFetch
    global.CSS=css
  }
})

it.each(['ar','en'] as const)('refuses a split payment whose points are worth more than the amount payable before the tip in %s', async locale => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  const labels = locale === 'ar' ? arPos.billSplit : enPos.billSplit
  const bill = {
    ...giftCardBill,
    customerId: 'customer-1',
    split: buildSavedSplit([{
      id: 'part', partNo: 1, subtotal: '3.000', discountAmount: '0.000', taxAmount: '0.000',
      tipAmount: '0.500', serviceAmount: '0.000', chargedFee: undefined, total: '3.000', taxBreakdown: [], lines: [],
    }], { rate: '1.00', factor: '0.0100' }),
  }
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => bill })) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD" />, { locale })
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByTestId('split-pay'))
    // 300 points are worth 3.000, more than the 2.500 that are payable before
    // the tip of the part.
    fireEvent.change(screen.getByRole('textbox', { name: labels.points }), { target: { value: '300' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(labels.loyaltyOverCap)
    expect(screen.getByTestId('split-submit')).toBeDisabled()
    // The tip is never quietly reduced to pay for a redemption the server refuses.
    expect(screen.getByTestId('split-due')).toHaveTextContent('3.000')
  } finally {
    window.sessionStorage.removeItem(checkoutStorageKey({
      kind: 'sale', tenantId: bill.tenantId, userId: bill.splitActor, billId: 'split:' + bill.id,
    }))
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

const splitRefusals = [
  { status: 422, code: 'SPLIT_GIFT_CARD' },
  { status: 409, code: 'SPLIT_SERIAL_WAREHOUSE' },
  { status: 500, code: null },
] as const

describe.each(['preview', 'confirm'] as const)('equal split %s refusal', (action) => {
  it.each(splitRefusals.flatMap(refusal =>
    (['ar', 'en'] as const).map(locale => ({ ...refusal, locale })),
  ))('shows the message for HTTP $status in $locale', async ({ status, code, locale }) => {
    const originalFetch = global.fetch
    const originalCss = global.CSS
    global.CSS = { ...originalCss, supports: () => false } as typeof CSS
    const fetchMock = jest.fn(async (_url: string, options?: RequestInit) => {
      if (!options?.method) return { ok: true, json: async () => giftCardBill }
      const body = JSON.parse(String(options.body))
      return body.action === action
        ? { ok: false, status, json: async () => code ? { code } : { error: 'Unexpected server error' } }
        : { ok: true, json: async () => ({ previewDigest: 'digest', parts: [] }) }
    })
    global.fetch = fetchMock as unknown as typeof fetch
    try {
      renderWithIntl(<BillSplitPanel orderId={giftCardBill.id} currency="KWD" />, { locale })
      fireEvent.click(screen.getByTestId('bill-split'))
      fireEvent.click(await screen.findByTestId('preview'))
      if (action === 'confirm') fireEvent.click(await screen.findByTestId('confirm'))
      const messages = locale === 'ar' ? arErrors : enErrors
      const posMessages = locale === 'ar' ? arPos : enPos
      expect(await screen.findByRole('alert')).toHaveTextContent(code ? messages.codes[code] : posMessages.billSplit.failed)
      const [url, options] = fetchMock.mock.calls[action === 'preview' ? 1 : 2]
      expect(url).toBe(`/api/restaurant-orders/${giftCardBill.id}/split`)
      expect(JSON.parse(String(options?.body))).toMatchObject({ action, mode: 'equal', partCount: 2 })
    } finally {
      window.sessionStorage.removeItem(checkoutStorageKey({
        kind: 'sale', tenantId: giftCardBill.tenantId, userId: giftCardBill.splitActor, billId: `split:${giftCardBill.id}`,
      }))
      global.fetch = originalFetch
      global.CSS = originalCss
    }
  })
})

it('gives split buttons and inputs 44px minimum touch targets below xl', async () => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => giftCardBill })) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId={giftCardBill.id} currency="KWD" />)
    const trigger = screen.getByTestId('bill-split')
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByTestId('split-item'))
    const panel = screen.getByTestId('split-panel')
    expect(panel.querySelectorAll('input')).toHaveLength(5)
    expect(panel.querySelectorAll('button').length).toBeGreaterThan(0)
    for (const control of [trigger, ...panel.querySelectorAll('button, input')]) {
      expect(control).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    }
  } finally {
    global.fetch = originalFetch
    global.CSS = originalCss
  }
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
    for (const line of screen.getAllByTestId('split-share')) {
      expect(line).toHaveTextContent(locale === 'ar'
        ? 'Tea · الكمية 3 · الحصة 3/2 · المبلغ 2.625 KWD'
        : 'Tea · Quantity 3 · Share 3/2 · Amount 2.625 KWD')
    }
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
    expect(await screen.findByRole('heading', {
      name: locale === 'ar' ? /^الجزء غير المدفوع 1/ : /^Unpaid part 1/,
    })).toBeVisible()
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

it.each([
  { status: 400, body: { error: 'Accounting not configured', code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' }, message: enCheckout.errors.knetBankAccountMissing },
  { status: 403, body: { error: 'This cashier is not assigned to the register of this shift.', code: 'PROFILE_USER_MISSING' }, message: enCheckout.posPage.staffProfileMissing },
])('answers a refused KNET split payment (HTTP $status) with the sentence of its setting', async ({ status, body, message }) => {
  const original = global.fetch, css = global.CSS
  global.CSS = { ...css, supports: () => false } as typeof CSS
  const part = { id: 'part-4', partNo: 4, total: '1.250', subtotal: '1.250', discountAmount: '0.000', tipAmount: '0.000', taxAmount: '0.000', lines: [] }
  const bill = { id: 't7', tenantId: 't', splitActor: 'a', orderType: 'dine_in', tableId: 'T7', total: '2.500', items: [], updatedAt: 'v1',
    split: { currency: 'KWD', allocationDigest: 'digest', protected: false, canRedistribute: false, rate: '1', parts: [part] } }
  global.fetch = jest.fn(async (_url: string, options?: RequestInit) => options?.method
    ? { ok: false, status, json: async () => body }
    : { ok: true, json: async () => bill }) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId="t7" currency="KWD" />, { locale: 'en' })
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByTestId('split-pay'))
    fireEvent.click(screen.getByTestId('split-method-knet'))
    for (const [name, value] of [['terminal', 'TERM'], ['date', '2026-12-16']]) {
      fireEvent.change(screen.getByTestId('split-' + name), { target: { value } })
    }
    fireEvent.click(screen.getByTestId('split-submit'))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  } finally {
    window.sessionStorage.removeItem(checkoutStorageKey({ kind: 'sale', tenantId: bill.tenantId, userId: bill.splitActor, billId: 'split:t7' }))
    global.fetch = original
    global.CSS = css
  }
})

it.each([
  { outcome: 'partial', amount: '3.000', valid: true },
  { outcome: 'unknown', amount: '3.000', valid: true },
  { outcome: 'partial', amount: '0', valid: false },
  { outcome: 'unknown', amount: '5.001', valid: false },
])('reviews a $outcome terminal result with verified amount $amount on a 5 KWD request', async ({ outcome, amount, valid }) => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  const part = { id: 'part-1', partNo: 1, total: '5.000', discountAmount: '0', taxAmount: '0', tipAmount: '0', lines: [] }
  const attemptKey = '550e8400-e29b-41d4-a716-446655440000'
  const leg = { method: 'knet', amount: '5.000', terminalId: 'TERM', businessDate: '2026-12-16' }
  const bill = {
    id: 'terminal-review', tenantId: 'company', splitActor: 'manager', orderType: 'dine_in', tableId: 'T7',
    total: '5.000', items: [], updatedAt: 'v1',
    split: {
      currency: 'KWD', protected: true, parts: [part],
      pending: {
        attemptKey, revision: 2, state: 'review', canResolve: true, canFinish: false,
        terms: { currency: 'KWD', restaurantBillPartId: part.id, payments: [leg] },
        results: { 0: { outcome, actualAmount: outcome === 'partial' ? '3.000' : '5.000', reference: 'unverified' } },
      },
    },
  }
  const writes: { url: string; body: unknown }[] = []
  global.fetch = jest.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      writes.push({ url, body: JSON.parse(String(options.body)) })
      return { ok: true, json: async () => ({ state: 'compensated' }) }
    }
    return { ok: true, json: async () => writes.length ? {
      ...bill, updatedAt: 'v2', split: { ...bill.split, protected: false, pending: undefined },
    } : bill }
  }) as unknown as typeof fetch
  try {
    renderWithIntl(<BillSplitPanel orderId={bill.id} currency="KWD" />, { locale: 'en' })
    fireEvent.click(screen.getByTestId('bill-split'))
    fireEvent.click(await screen.findByRole('button', { name: 'Approved' }))
    for (const [name, value] of [
      ['Terminal report reference', 'report-1'],
      ['Reason for decision', 'Verified against the terminal report'],
      ['Terminal reference', 'collection-1'],
      ['Confirmed reversal reference', 'reversal-1'],
      ['Reversal time', '2026-12-16T12:30'],
    ]) {
      fireEvent.change(screen.getByLabelText(name), { target: { value } })
    }
    const confirm = screen.getByRole('button', { name: 'Confirm full external restitution' })
    expect(confirm).toBeDisabled()
    const verifiedAmount = screen.getByRole('textbox', { name: 'Verified amount collected' })
    fireEvent.input(verifiedAmount, { target: { value: amount } })
    expect(verifiedAmount).toHaveValue(amount)
    expect(screen.queryByRole('button', { name: 'Post verified payments' })).toBeNull()
    if (!valid) {
      const message = 'Enter an amount greater than zero and no more than 5.000 KWD.'
      expect(confirm).toBeDisabled()
      expect(screen.getByText(message)).toBeVisible()
      expect(verifiedAmount).toHaveAttribute('aria-invalid', 'true')
      expect(verifiedAmount).toHaveAccessibleDescription(message)
      fireEvent.click(confirm)
      expect(writes).toHaveLength(0)
      return
    }
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    expect(await screen.findByText('Restitution recorded. Payment hold released.')).toBeVisible()
    expect(writes).toEqual([{
      url: '/api/restaurant-orders/terminal-review/split',
      body: expect.objectContaining({
        action: 'resolve_terminal_payment', decision: 'verified_compensated', attemptKey, expectedAttemptRevision: 2,
        reason: 'Verified against the terminal report', evidenceReference: 'report-1',
        terminalResults: [{
          ...leg, legIndex: 0, currency: 'KWD', result: 'approved', reference: 'collection-1', amount: '3.000',
          compensation: {
            kind: 'reversal', status: 'confirmed', reference: 'reversal-1', originalReference: 'collection-1',
            currency: 'KWD', amount: '3.000', completedAt: new Date('2026-12-16T12:30').toISOString(),
          },
        }],
      }),
    }])
  } finally {
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

it.each(['ar', 'en'] as const)('blocks split actions and disables recovery when offline in %s', async locale => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
  const setOnLine = (online: boolean) => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: online })
  }
  const labels = locale === 'ar' ? arPos.billSplit : enPos.billSplit
  const scope = {
    kind: 'sale' as const, tenantId: giftCardBill.tenantId, userId: giftCardBill.splitActor, billId: `split:${giftCardBill.id}`,
  }
  const fetchMock = jest.fn(async (_url: string) => ({ ok: true, json: async () => giftCardBill }))
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  global.fetch = fetchMock as unknown as typeof fetch
  try {
    expect(persistAttempt(
      { ...beginIntent(scope), key: '550e8400-e29b-41d4-a716-446655440001' },
      {
        method: 'POST',
        endpoint: `/api/restaurant-orders/${giftCardBill.id}/split`,
        body: { action: 'confirm', mode: 'equal', partCount: 2, expectedUpdatedAt: giftCardBill.updatedAt, previewDigest: 'digest' },
      },
    )).toBe(true)
    setOnLine(false)
    renderWithIntl(<BillSplitPanel orderId={giftCardBill.id} currency="KWD" />, { locale })
    fireEvent.click(screen.getByTestId('bill-split'))
    const panel = await screen.findByTestId('split-panel')
    expect(await screen.findByRole('alert')).toHaveTextContent(labels.offline)
    expect(panel.querySelector('fieldset')).toBeNull()
    expect(screen.queryByTestId('split-recover')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    setOnLine(true)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: labels.retry })) })
    const recover = await screen.findByTestId('split-recover')
    expect(recover).toBeEnabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    setOnLine(false)
    fireEvent(window, new Event('offline'))
    expect(await screen.findByRole('alert')).toHaveTextContent(labels.offline)
    expect(recover).toBeDisabled()
    expect(panel.querySelector('fieldset')).toBeDisabled()
    fireEvent.click(recover)
    expect(screen.queryByText(labels.awaiting)).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: labels.retry })) })
    expect(screen.getByRole('alert')).toHaveTextContent(labels.offline)
    expect(recover).toBeDisabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/split'))).toBe(false)
  } finally {
    window.sessionStorage.removeItem(checkoutStorageKey(scope))
    if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
    else Reflect.deleteProperty(window.navigator, 'onLine')
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})

it('disables splitting when an open bill goes offline without a pending attempt', async () => {
  const originalFetch = global.fetch
  const originalCss = global.CSS
  const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
  const setOnLine = (online: boolean) => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: online })
  }
  const scope = {
    kind: 'sale' as const, tenantId: giftCardBill.tenantId, userId: giftCardBill.splitActor, billId: `split:${giftCardBill.id}`,
  }
  const fetchMock = jest.fn(async (_url: string) => ({ ok: true, json: async () => giftCardBill }))
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
  global.fetch = fetchMock as unknown as typeof fetch
  try {
    setOnLine(true)
    expect(window.sessionStorage.getItem(checkoutStorageKey(scope))).toBeNull()
    renderWithIntl(<BillSplitPanel orderId={giftCardBill.id} currency="KWD" />, { locale: 'en' })
    fireEvent.click(screen.getByTestId('bill-split'))
    const preview = await screen.findByTestId('preview')
    const fieldset = screen.getByTestId('split-panel').querySelector('fieldset')
    expect(screen.queryByTestId('split-recover')).toBeNull()
    expect(fieldset).toBeEnabled()
    expect(preview).toBeEnabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    setOnLine(false)
    fireEvent(window, new Event('offline'))
    expect(await screen.findByRole('alert')).toHaveTextContent(enPos.billSplit.offline)
    expect(fieldset).toBeDisabled()
    expect(preview).toBeDisabled()
    fireEvent.click(preview)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/split'))).toBe(false)
  } finally {
    if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
    else Reflect.deleteProperty(window.navigator, 'onLine')
    global.fetch = originalFetch
    global.CSS = originalCss
  }
})
