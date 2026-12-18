import * as offlineStore from '@/lib/pos/offline/store'
import { act, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ShiftCloseModal } from '@/components/pos/ShiftCloseModal'
import { openBillsVersion } from '@/lib/pos/open-bills-version'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'test-shop' }) }))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

// A shift opened with no balances and no sales: cash is reconciled at 0.000.
const EMPTY_SHIFT = {
  id: 'shift-1',
  entryNumber: 'POS-OPEN-1',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
  paymentMethodBreakdown: {
    openingBalances: {},
    salesByMethod: {},
    expectedAmounts: { cash: 0 },
    varianceByMethod: { cash: 0 },
    totalVariance: 0,
  },
}

const MANAGER_COMPANY: CompanyContext = {
  ...KWD_COMPANY,
  userId: 'manager-1',
  role: 'manager',
  isOwner: false,
}

// The shift of a colleague: the cashier of the shift is somebody else, and two
// table bills are still open on its branch.
const SHIFT_WITH_OPEN_BILLS = {
  id: 'shift-3',
  entryNumber: 'POS-OPEN-3',
  openingTime: '2026-12-05T08:00:00.000Z',
  status: 'open',
  userId: 'cashier-1',
  user: { id: 'cashier-1', fullName: 'Cashier One' },
  paymentMethodBreakdown: {
    openingBalances: {},
    salesByMethod: {},
    expectedAmounts: { cash: 0 },
    varianceByMethod: { cash: 0 },
    totalVariance: 0,
  },
  openTableBills: [
    { id: 'bill-1', orderNo: 'RO-000003', tableName: 'T7', total: '4.750', status: 'open' },
  ],
}

describe('ShiftCloseModal', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    // jsdom has no Web Animations API, CSS.supports or performance entries; the ui-sdk modal reads them.
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('blocks cash closure when the register retains local money',async()=>{
    const local=jest.spyOn(offlineStore,'hasPendingMoney').mockResolvedValue(true)
    try{
      fetchMock.mockResolvedValueOnce({ok:true,json:async()=>EMPTY_SHIFT})
          const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
      expect(await screen.findByText(/Resolve offline payments/i)).toBeVisible()
      expect(closeButton).toBeDisabled()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }finally{local.mockRestore()}
  })

  it.each([
    ['zero-balance shift', EMPTY_SHIFT, [{ paymentMethod: 'cash', amount: 0 }]],
    ['shift with historical KNET and credit', {
      ...EMPTY_SHIFT,
      lateSales: ['credit','knet'].map(tender=>({tender,saleId:tender,invoiceNo:'INV-'+tender,branchId:'A',
        openingEntryId:'shift-1',amount:'2.500',currency:'KWD',cashAlreadyCounted:'0.000',cashReceivedSeparately:'0.000',
        offlineReceiptNo:null,evidenceReference:'approval',terminalReference:tender==='knet'?'000042':null,
        historicalCashier:'cashier-1',decidedBy:'manager-1',autoPostSales:true,adjustmentVoucherId:null})),
    }, [{ paymentMethod: 'cash', amount: 0 }]],
    ['shift with a late KNET collection', {
      ...EMPTY_SHIFT,
      paymentMethodBreakdown: {
        ...EMPTY_SHIFT.paymentMethodBreakdown,
        salesByMethod: { knet: { sales: 5, returns: 0, netSales: 5, transactionCount: 0 } },
        expectedAmounts: { cash: 0, knet: 5 },
      },
    }, [{ paymentMethod: 'cash', amount: 0 }, { paymentMethod: 'knet', amount: 0 }]],
  ] as const)('initializes and submits counted amounts for a %s', async (_label, shiftDetails, actualAmounts) => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => shiftDetails })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'closing-1' }) })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    if ('lateSales' in shiftDetails) {
      expect(await screen.findByText('000042')).toBeVisible()
      expect(screen.getByText('INV-credit')).toBeVisible()
      expect(screen.getAllByTitle('manager-1')).toHaveLength(2)
      expect(screen.getAllByText('manager-')).toHaveLength(2)
    }
    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/pos-opening-entries/shift-1/close')
    expect(JSON.parse(init.body).actualAmounts).toEqual(actualAmounts)
  })

  it('shows the Arabic labels beside the unchanged payment values and submits raw method codes', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          // The details of the shift that was chosen: the modal never closes
          // the shift of another answer.
          id: 'shift-1',
          entryNumber: 'POS-OPEN-2',
          openingTime: '2026-12-05T08:00:00.000Z',
          status: 'open',
          calculatedTotals: { totalSales: 25, totalReturns: 0, netSales: 25, totalTransactions: 2 },
          paymentMethodBreakdown: {
            openingBalances: { cash: 10, card: 0 },
            salesByMethod: {
              cash: { sales: 15, returns: 0, netSales: 15, transactionCount: 1 },
              card: { sales: 10, returns: 0, netSales: 10, transactionCount: 1 },
            },
            expectedAmounts: { cash: 25, card: 10 },
            varianceByMethod: { cash: 0, card: 0 },
            totalVariance: 0,
          },
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'closing-2' }) })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('ملخص الوردية')).toBeInTheDocument()
    expect(screen.getByText('إجمالي المبيعات')).toBeInTheDocument()
    expect(screen.getByText('مطابقة طرق الدفع')).toBeInTheDocument()
    expect(screen.getByText('نقداً')).toBeInTheDocument()
    expect(screen.getByText('بطاقة')).toBeInTheDocument()

    // The money values stay the same in both languages.
    expect(screen.getAllByText('25.000').length).toBeGreaterThan(0)
    expect(screen.getAllByText('10.000').length).toBeGreaterThan(0)

    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[0], { target: { value: '25' } })
    fireEvent.change(inputs[1], { target: { value: '10' } })
    fireEvent.change(screen.getByPlaceholderText('أي ملاحظات حول إغلاق هذه الوردية...'), {
      target: { value: 'إغلاق مسائي' },
    })

    const closeButton = screen.getByRole('button', { name: /إغلاق الوردية/ })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/pos-opening-entries/shift-1/close')
    expect(JSON.parse(init.body)).toEqual({
      actualAmounts: [
        { paymentMethod: 'cash', amount: 25 },
        { paymentMethod: 'card', amount: 10 },
      ],
      notes: 'إغلاق مسائي',
    })
  })

  it('writes the opening time of the shift in the clock and the zone of the tenant', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => EMPTY_SHIFT })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    // 08:00 UTC of the 5th of December is 11:00 of Kuwait, and the tenant
    // reads the 12-hour clock.
    expect(await screen.findByText('11:00 AM')).toBeInTheDocument()
    // The browser default of the old code carried the seconds.
    expect(screen.queryByText('11:00:00 AM')).toBeNull()
  })

  it('writes the opening time of the shift in Arabic with the digits of the product', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => EMPTY_SHIFT })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('11:00 ص')).toBeInTheDocument()
  })

  it('lets a manager open the shift of a colleague, read the open bills and confirm the close explicitly', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const target = String(url)
      if (target.includes('status=open')) {
        return {
          ok: true,
          json: async () => [
            { id: 'shift-3', entryNumber: 'POS-OPEN-3', user: { id: 'cashier-1', fullName: 'Cashier One' } },
          ],
        }
      }
      if (target.includes('/close')) return { ok: true, json: async () => ({ id: 'closing-3' }) }
      return { ok: true, json: async () => SHIFT_WITH_OPEN_BILLS }
    })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={MANAGER_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={{
            id: 'shift-3',
            entryNumber: 'POS-OPEN-3',
            openingTime: '2026-12-05T08:00:00.000Z',
            status: 'open',
          }}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    // B8: the bills of the shift that is closed are read before anything is
    // confirmed, and the shift of the colleague can be chosen.
    expect(await screen.findByText(/Open table bills/)).toBeInTheDocument()
    expect(screen.getByText('KWD 4.750')).toBeVisible()
    expect(screen.getByText('RO-000003')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /shift to close/i })).toBeInTheDocument()

    // The close stays refused until the approver confirms it explicitly.
    const closeButton = screen.getByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeDisabled())

    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    const closeCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/close'))
    expect(closeCall).toBeDefined()
    expect(String(closeCall?.[0])).toBe('/api/pos-opening-entries/shift-3/close')
    // The confirmation names the shift that is closed and the bills the
    // approver read, and a note that was not typed is not sent at all.
    expect(JSON.parse(String(closeCall?.[1]?.body))).toEqual({
      actualAmounts: [{ paymentMethod: 'cash', amount: 0 }],
      openBillsConfirmation: {
        shiftId: 'shift-3',
        billIds: ['bill-1'],
        // Fix round 3 (MEDIUM-1): the confirmation is bound to the version of
        // the list that was READ: the ids alone do not say that the amount
        // and the status of the bill are the ones that were shown.
        listVersion: openBillsVersion([{ id: 'bill-1', total: '4.750', status: 'open' }]),
      },
    })
  })

  it('shows the state of the terminal attempts that block the close and what the cashier may do', async () => {
    const attemptKey = '3b0d855e-6173-430e-9ba0-8e2beb98a46c'
    fetchMock.mockImplementation(async (url: string) => {
      const target = String(url)
      if (target.includes('/api/pos/payment-attempts')) {
        return { ok: true, json: async () => ({ attemptKey, state: 'declined', terms: {}, results: {}, canResolve: false }) }
      }
      if (target.includes('/close')) {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            code: 'POS_PAYMENT_ATTEMPTS_PENDING',
            error: 'POS_PAYMENT_ATTEMPTS_PENDING',
            paymentAttempts: [{ attemptKey, amount: '4.750', currency: 'KWD' }],
          }),
        }
      }
      return { ok: true, json: async () => EMPTY_SHIFT }
    })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    // The attempt that blocks the close is listed with its state and with what
    // the cashier may do with it. The separator of the row is a real character.
    expect(await screen.findByText(/Declined/)).toBeVisible()
    expect(screen.getByText('Release checkout')).toBeVisible()
    expect(screen.getByText('4.750 KWD · ' + attemptKey)).toBeVisible()
  })

  it('never sends the money of a shift other than the one that is chosen', async () => {
    // The answer of the server carries another shift than the one that was
    // chosen: the close is not sent, whatever the money on screen says.
    fetchMock.mockImplementation(async (url: string) => {
      const target = String(url)
      if (target.includes('status=open')) return { ok: true, json: async () => [] }
      if (target.includes('/close')) return { ok: true, json: async () => ({ id: 'closing-9' }) }
      return { ok: true, json: async () => ({ ...EMPTY_SHIFT, id: 'shift-9' }) }
    })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeDisabled())
    fireEvent.click(closeButton)

    expect(onShiftClosed).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/close'))).toBe(false)
  })

  it('ignores the answer of a shift that is no longer the one that is chosen', async () => {
    let resolveFirst: ((value: unknown) => void) | null = null
    fetchMock.mockImplementation((url: string) => {
      const target = String(url)
      if (target.includes('/api/pos-opening-entries/shift-1')) {
        // The answer of the first shift arrives late.
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      if (target.includes('/api/pos-opening-entries/shift-2')) {
        return Promise.resolve({ ok: true, json: async () => ({ ...EMPTY_SHIFT, id: 'shift-2', entryNumber: 'POS-OPEN-2' }) })
      }
      if (target.includes('status=open')) return Promise.resolve({ ok: true, json: async () => [] })
      return Promise.resolve({ ok: true, json: async () => ({ id: 'closing-2' }) })
    })
    const onShiftClosed = jest.fn()

    const { rerender } = render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    // The modal is closed and opened again on another shift while the first
    // answer is still on its way.
    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen={false}
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )
    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={{ ...EMPTY_SHIFT, id: 'shift-2', entryNumber: 'POS-OPEN-2' }}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())

    // The late answer of the first shift never replaces the shift on screen.
    ;(resolveFirst as ((value: unknown) => void) | null)?.({ ok: true, json: async () => ({ ...EMPTY_SHIFT, id: 'shift-1', entryNumber: 'POS-OPEN-1' }) })
    await waitFor(() => expect(screen.getByText('POS-OPEN-2')).toBeInTheDocument())

    fireEvent.click(closeButton)
    await waitFor(() => expect(onShiftClosed).toHaveBeenCalledTimes(1))
    expect(onShiftClosed).toHaveBeenCalledWith('shift-2')
    const closeCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/close'))
    expect(String(closeCall?.[0])).toBe('/api/pos-opening-entries/shift-2/close')
  })
})

describe('ShiftCloseModal footer controls (T007)', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => EMPTY_SHIFT })
  })

  it('gives the Cancel and Close Shift buttons a 44px target in a footer that wraps', async () => {
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    const close = screen.getByRole('button', { name: /close shift/i })

    expect(cancel).toHaveAttribute('type', 'button')
    expect(close).toHaveAttribute('type', 'submit')
    for (const button of [cancel, close]) {
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }

    // The footer of the actions wraps instead of clipping.
    expect(cancel.parentElement).toHaveClass('flex-wrap')
    expect(close.parentElement).toBe(cancel.parentElement)
  })

  it('cancels without sending a close request', async () => {
    const user = userEvent.setup({ delay: null })
    const onShiftClosed = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={onShiftClosed}
        />
      </CompanyContextProvider>,
    )

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    await user.click(cancel)

    expect(onShiftClosed).not.toHaveBeenCalled()
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/close') && init?.method === 'POST',
    )
    expect(postCall).toBeUndefined()
  })
})

it('distinguishes unavailable withdrawal totals from an empty shift',async()=>{
 const {SentItemVoids}=await import('../SentItemVoids')
 render(<SentItemVoids data={{}} currency="KWD"/>,{locale:'en'})
 expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/i)
})

let mockPreview:()=>Promise<void>
jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:(fn:typeof mockPreview)=>{mockPreview=fn;return {}}}))
it('refreshes withdrawals independently while preserving a counted amount',async()=>{
 const original=global.fetch
 const response=(data:object)=>({ok:true,json:async()=>({...EMPTY_SHIFT,...data})})
 const fetcher=jest.fn().mockResolvedValueOnce(response({sentItemVoidsByUser:[],sentItemVoidCount:0,sentItemVoidValue:'0.000'}))
 .mockResolvedValueOnce(response({sentItemVoidsByUser:[{userId:'a',userName:'Alex',count:2,value:'3.500'}],sentItemVoidCount:2,sentItemVoidValue:'3.500'}))
 global.fetch=fetcher
 try{
   render(<CompanyContextProvider value={KWD_COMPANY}><ShiftCloseModal isOpen shift={EMPTY_SHIFT} onClose={jest.fn()} onShiftClosed={jest.fn()}/></CompanyContextProvider>)
   const input=await screen.findByRole('spinbutton')
   fireEvent.change(input,{target:{value:'21'}})
   await act(async()=>mockPreview())
   expect(screen.getByText('Alex')).toBeVisible()
   expect(input).toHaveValue(21)
 }finally{global.fetch=original}
})

describe('ShiftCloseModal finishes an approved attempt', () => {
  const fetchMock = jest.fn()
  const attemptKey = '9f1c1f2a-4a1e-4a0a-9a2a-2b1c0d3e4f50'

  // The shift took 10.000 on a card before the attempt was protected, and the
  // sale of the attempt (4.750 on a card) is on the shift once it is finished.
  const SHIFT_BEFORE = {
    ...EMPTY_SHIFT,
    paymentMethodBreakdown: {
      openingBalances: {},
      salesByMethod: { card: { sales: 10, returns: 0, netSales: 10, transactionCount: 1 } },
      expectedAmounts: { cash: 0, card: 10 },
      varianceByMethod: { cash: 0, card: 0 },
      totalVariance: 0,
    },
  }
  const SHIFT_AFTER = {
    ...SHIFT_BEFORE,
    paymentMethodBreakdown: {
      ...SHIFT_BEFORE.paymentMethodBreakdown,
      salesByMethod: { card: { sales: 14.75, returns: 0, netSales: 14.75, transactionCount: 2 } },
      expectedAmounts: { cash: 0, card: 14.75 },
    },
  }

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('offers the finish action inside the attempt dialog and creates the sale of the snapshot', async () => {
    // The snapshot the server kept with the terms of the attempt: the sale of
    // an approved attempt is created from it, with the key of the attempt.
    const snapshot = {
      posOpeningEntryId: 'shift-1', total: '4.750', subtotal: '4.750',
      amountPaid: '4.750', paymentMethod: 'card', cartItems: [],
    }
    fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
      const target = String(url)
      if (target.includes('/api/pos/payment-attempts')) {
        return {
          ok: true,
          json: async () => ({
            attemptKey, attemptRevision: 2, state: 'approved', saleId: null, canResolve: false,
            terms: { currency: 'KWD', payments: [], sale: snapshot }, results: {},
          }),
        }
      }
      if (target.endsWith('/api/sales') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ id: 'sale-1' }) }
      }
      if (target.includes('/close')) {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            code: 'POS_PAYMENT_ATTEMPTS_PENDING',
            error: 'POS_PAYMENT_ATTEMPTS_PENDING',
            paymentAttempts: [{ attemptKey, amount: '4.750', currency: 'KWD' }],
          }),
        }
      }
      return { ok: true, json: async () => EMPTY_SHIFT }
    })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())
    fireEvent.click(closeButton)

    // The card of the attempt says the action is to record the approved payment.
    const card = await screen.findByRole('button', { name: new RegExp(attemptKey) })
    fireEvent.click(card)

    // The dialog of the attempt has to be able to do it: the button exists only
    // when the modal passes the finish action to the dialog.
    const finish = await screen.findByTestId('pending-resend')
    expect(finish).toBeVisible()
    fireEvent.click(finish)

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/api/sales') && (init as { method?: string } | undefined)?.method === 'POST',
      )
      expect(call).toBeDefined()
      const init = call?.[1] as { headers: Record<string, string>; body: string }
      expect(init.headers['Idempotency-Key']).toBe(attemptKey)
      expect(JSON.parse(String(init.body))).toEqual({ ...snapshot, attemptKey })
    })
  })

  // Fix round 3 (P1-3): the sale of the attempt is on the shift once it is
  // finished, so the amounts the server expects are higher than the ones this
  // window read when it opened. Closing the shift on the amounts of the first
  // read would post a shortage the cashier never saw.
  it('reads the shift again after the attempt was finished, so the close carries no phantom shortage', async () => {
    const snapshot = {
      posOpeningEntryId: 'shift-1', total: '4.750', subtotal: '4.750',
      amountPaid: '4.750', paymentMethod: 'card', cartItems: [],
    }
    let shiftReads = 0
    fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
      const target = String(url)
      if (target.includes('/api/pos/payment-attempts')) {
        return {
          ok: true,
          json: async () => ({
            attemptKey, attemptRevision: 2, state: 'approved', saleId: null, canResolve: false,
            terms: { currency: 'KWD', payments: [], sale: snapshot }, results: {},
          }),
        }
      }
      if (target.endsWith('/api/sales') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ id: 'sale-1' }) }
      }
      if (target.includes('/close')) {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            code: 'POS_PAYMENT_ATTEMPTS_PENDING',
            error: 'POS_PAYMENT_ATTEMPTS_PENDING',
            paymentAttempts: [{ attemptKey, amount: '4.750', currency: 'KWD' }],
          }),
        }
      }
      if (target.includes('/api/pos-opening-entries/shift-1')) {
        shiftReads += 1
        return { ok: true, json: async () => (shiftReads === 1 ? SHIFT_BEFORE : SHIFT_AFTER) }
      }
      return { ok: true, json: async () => SHIFT_BEFORE }
    })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftCloseModal
          isOpen
          shift={EMPTY_SHIFT}
          onClose={jest.fn()}
          onShiftClosed={jest.fn()}
        />
      </CompanyContextProvider>,
    )

    // The cashier counts the card money he has: 10.000, the whole expected
    // amount of the first read.
    const closeButton = await screen.findByRole('button', { name: /close shift/i })
    await waitFor(() => expect(closeButton).toBeEnabled())
    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[1], { target: { value: '10' } })
    fireEvent.click(closeButton)

    // The close is refused while the attempt is open.
    const card = await screen.findByRole('button', { name: new RegExp(attemptKey) })
    fireEvent.click(card)
    const finish = await screen.findByTestId('pending-resend')
    fireEvent.click(finish)

    // The dialog of the attempt is closed once the sale exists...
    await waitFor(() => expect(screen.queryByTestId('pending-resend')).toBeNull())
    // ...and the shift is read again: the amount the server now expects is the
    // one on the screen, so the cashier sees the 4.750 he has to account for
    // instead of closing the shift on a shortage he never saw.
    await waitFor(() => expect(screen.getAllByText('14.750').length).toBeGreaterThan(0))
    expect(shiftReads).toBeGreaterThan(1)
    // What the cashier counted is kept: a refresh never erases his count.
    expect(screen.getAllByRole('spinbutton')[1]).toHaveValue(10)
  })
})
