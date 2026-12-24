/**
 * The money of the invoice and the void of an invoice that has a return
 * (QA-045, QA-047).
 *
 * The invoice showed the money the cashier handed over as the money that
 * paid the invoice, so a sale of 12.000 that was paid with 15.000 and gave
 * 3.000 back showed "Paid 15.000" against a total of 12.000. The invoice
 * shows what settled it, the money that was handed over and the change that
 * was given back.
 *
 * A sale that has an active return is not voided (station 3.4, decision D5):
 * the mistake is corrected with a return, not with a void. The action is not
 * offered, and the reason is told in the language of the screen.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRouter } from 'next/navigation'
import { renderWithIntl } from '@/test-utils/intl'
import SalesInvoiceDetailPage from '../page'

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return {
    useParams: () => ({ id: 'sale-1' }),
    useRouter: () => router,
    usePathname: () => '/c/test-shop/sales/sale-1',
    useSearchParams: () => new URLSearchParams(),
  }
})

// SalesInvoiceDetailPage imports useResolvedPermission from usePermission,
// whose role helpers import next/server, which jsdom has no Request for.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => false,
  useResolvedPermission: () => false,
  usePermissionsPending: () => false,
}))

// The invoice is loaded through the realtime hook: the hook reads the sale
// once, the way it does in the app.
const mockSaleRefresh = new Set<() => Promise<void>>()

jest.mock('@/hooks', () => {
  const React = jest.requireActual('react')
  return {
    useRealtimeData: (refresh: () => Promise<void>) => {
      const loaded = React.useRef(false)
      React.useEffect(() => {
        mockSaleRefresh.add(refresh)
        if (!loaded.current) {
          loaded.current = true
          void refresh()
        }
        return () => { mockSaleRefresh.delete(refresh) }
      }, [refresh])
      return { refresh: jest.fn(), isRealtime: false, isConnected: false }
    },
  }
})

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
  }),
  useCompanyOptional: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
  }),
}))

jest.mock('@/components/modals', () => ({
  // The reason of the void is a dialog of its own, so the test sees whether
  // it opened.
  CancellationReasonModal: ({ isOpen, onConfirm }: { isOpen?: boolean; onConfirm:(reason:string)=>void }) =>
    isOpen
      ? React.createElement('div', { role: 'dialog', 'aria-label': 'Void reason' },
        React.createElement('button', {onClick:()=>onConfirm('Wrong order')}, 'Confirm void'))
      : null,
  ItemModal: () => null,
  CustomerFormModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

const SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-000017',
  salesOrderId: null,
  customerId: 'cust-1',
  customerName: 'Customer One',
  warehouseId: 'wh-1',
  costCenterId: null,
  subtotal: '12.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '12.000',
  paidAmount: '12.000',
  paymentMethod: 'cash',
  cashTendered: '15.000',
  changeAmount: '3.000',
  status: 'completed',
  notes: null,
  voidReason: null,
  voidedAt: null,
  isReturn: false,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  items: [
    {
      id: 'item-1',
      itemId: 'item-1',
      itemName: 'Coffee',
      quantity: '1',
      unitPrice: '12.000',
      discount: '0.000',
      taxAmount: '0.000',
      taxRate: '0',
      total: '12.000',
      item: { name: 'Coffee', sku: 'CF-1' },
    },
  ],
  // The receipt that was written before the applied share of a receipt
  // existed: it carries the money of the drawer, the change included.
  payments: [
    {
      id: 'pay-1',
      amount: '15.000',
      method: 'cash',
      reference: null,
      receivedBy: null,
      createdAt: '2026-12-01T09:00:00.000Z',
      voidedAt: null,
    },
  ],
  returns: [] as { id: string; total: string }[],
}

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body }
}

function mockFetch(overrides: { sale?: unknown; refunds?: unknown[]; costCenters?: unknown[] } = {}) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('/api/sales/sale-1/payments')) {
      return jsonResponse({
        totalPaid: '15.000',
        balanceDue: '0.000',
        paymentEntries: [],
        journalEntryAllocations: [],
      })
    }
    if (url.includes('/api/refunds')) return jsonResponse({ data: overrides.refunds ?? [] })
    if (url.includes('/api/sales/sale-1')) {
      return jsonResponse(overrides.sale ?? SALE)
    }
    if (url.includes('/api/warehouses')) return jsonResponse([])
    if (url.includes('/api/categories')) return jsonResponse([])
    if (url.includes('/api/accounting/cost-centers')) return jsonResponse(overrides.costCenters ?? [])
    return jsonResponse({})
  }) as unknown as typeof fetch
}

it.each([
  ['en', 'Customer return'],
  ['ar', 'إرجاع من العميل'],
] as const)('shows the sale cost-center name once and translates the stored void reason in %s', async (locale, reason) => {
  mockFetch({
    sale: { ...SALE, status: 'void', voidReason: 'Customer return', costCenterId: 'cc-main' },
    costCenters: [{ id: 'cc-main', name: 'Main', code: 'Main' }],
  })
  renderWithIntl(<SalesInvoiceDetailPage />, { locale })
  expect(await screen.findByText(reason)).toBeVisible()
  expect(screen.getByText('Main', { exact: true })).toBeVisible()
  expect(screen.queryByText('MainMain')).not.toBeInTheDocument()
})

/** The amount that stands next to a label of the summary of the invoice. */
function amountNextTo(label: string): string {
  for (const labelElement of screen.getAllByText(label)) {
    const spans = labelElement.parentElement?.querySelectorAll('span') ?? []
    if (spans.length === 2) {
      const value = spans[1].textContent?.trim() ?? ''
      if (/^[\d.,]+$/.test(value)) return value
    }
  }
  throw new Error(`no amount stands next to "${label}"`)
}

beforeAll(() => {
  // jsdom does not know the entries of the performance timeline.
  if (typeof performance !== 'undefined' && !performance.getEntriesByType) {
    performance.getEntriesByType = () => []
  }
  if (typeof CSS.supports !== 'function') CSS.supports = () => false
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The invoice of a sale (RTL)', () => {
  it('opens the shared receipt with signed return lines and summary amounts', async () => {
    const user = userEvent.setup()
    mockFetch({ sale: {
      ...SALE,
      isReturn: true,
      subtotal: '10.000',
      discountAmount: '1.000',
      taxAmount: '0.450',
      total: '9.450',
      changeAmount: null,
      items: [{ ...SALE.items[0], quantity: '-1', unitPrice: '10.000', total: '-10.000' }],
      payments: [],
    } })
    renderWithIntl(<SalesInvoiceDetailPage />)

    const trigger = await screen.findByRole('button', { name: 'Preview receipt' })
    await user.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: /INV-000017/ })
    await waitFor(() => {
      expect(dialog).toHaveTextContent(/Coffee.*-10\.000/)
      expect(dialog).toHaveTextContent(/Subtotal:.*-10\.000/)
      expect(dialog).toHaveTextContent(/Discount:.*-1\.000/)
      expect(dialog).toHaveTextContent(/Tax:.*-0\.450/)
      expect(dialog).toHaveTextContent(/Total:.*-9\.450/)
    })
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
    })
  })

  it.each(['en', 'ar'] as const)('groups fractional line quantities and preserves exact money in %s', async (locale) => {
    mockFetch({ sale: {
      ...SALE,
      items: [{ ...SALE.items[0], quantity: '1234.567', unitPrice: '99999999999.999', total: '-99999999999.999' }],
    } })
    renderWithIntl(<SalesInvoiceDetailPage />, { locale })
    const row = await screen.findByRole('row', { name: /Coffee/ })
    expect(row).toHaveTextContent('1,234.567')
    expect(row).toHaveTextContent('-99,999,999,999.999')
  })

  it('shows what paid the invoice, the money handed over and the change', async () => {
    mockFetch()
    renderWithIntl(<SalesInvoiceDetailPage />)

    await waitFor(() => expect(amountNextTo('Paid')).toBe('12.000'))
    expect(amountNextTo('Paid')).toBe('12.000')
    expect(amountNextTo('Cash tendered')).toBe('15.000')
    expect(amountNextTo('Change')).toBe('3.000')
  })

  it('updates Add Payment and its prefill from realtime invoice detail', async () => {
    const responses = { sale: { ...SALE, status: 'partial', balanceDue: '0.000' } }
    mockFetch(responses)
    renderWithIntl(<SalesInvoiceDetailPage />)

    await screen.findAllByText(SALE.invoiceNo)
    expect(screen.queryByRole('button', { name: 'Add Payment' })).toBeNull()

    responses.sale = { ...responses.sale, balanceDue: '0.001' }
    await act(async () => { await Promise.all([...mockSaleRefresh].map((refresh) => refresh())) })
    const addPayment = screen.getByRole('button', { name: 'Add Payment' })
    fireEvent.click(addPayment)
    const target = (useRouter().push as jest.Mock).mock.calls.at(-1)?.[0]
    expect(new URL(target, 'https://app.example.com').searchParams.get('amount')).toBe('0.001')

    responses.sale = { ...responses.sale, balanceDue: '0.000' }
    await act(async () => { await Promise.all([...mockSaleRefresh].map((refresh) => refresh())) })
    expect(screen.queryByRole('button', { name: 'Add Payment' })).toBeNull()
  })

  it('does not offer the void of an invoice that has an active return', async () => {
    mockFetch({
      sale: { ...SALE, returns: [{ id: 'return-1', total: '-12.000' }] },
    })
    const user = userEvent.setup()
    renderWithIntl(<SalesInvoiceDetailPage />)

    const voidButton = await screen.findByRole('button', { name: 'Void' })

    // The keyboard reaches the button, and the reason opens with it.
    await user.keyboard('{Tab}')
    voidButton.focus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'This invoice has an active return and cannot be voided',
    )

    // The button is not offered, but it stays in the tab order: a natively
    // disabled button takes no focus, so the reason of the blocked void would
    // never reach the keyboard.
    expect(voidButton).toHaveAttribute('aria-disabled', 'true')
    expect(voidButton).not.toHaveAttribute('disabled')
    expect(screen.getByText('Active return')).toBeInTheDocument()

    // The press of the blocked button does nothing: no reason is asked for.
    fireEvent.click(voidButton)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the reason of the blocked void when it is pressed (fix round 2, P2-3)', async () => {
    mockFetch({
      sale: { ...SALE, returns: [{ id: 'return-1', total: '-12.000' }] },
    })
    renderWithIntl(<SalesInvoiceDetailPage />)

    const voidButton = await screen.findByRole('button', { name: 'Void' })

    // A screen of touch has no hover, and the finger does not move the focus
    // the way the mouse does: the tap of the finger is the only way to reach
    // the reason of the blocked void.
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.pointerDown(voidButton, {
      pointerType: 'touch',
      pointerId: 1,
      isPrimary: true,
      button: 0,
    })
    fireEvent.pointerUp(voidButton, {
      pointerType: 'touch',
      pointerId: 1,
      isPrimary: true,
      button: 0,
    })
    fireEvent.click(voidButton)

    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'This invoice has an active return and cannot be voided',
    )

    // The tap shows the reason, it does not void the invoice.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('tells the reason of the blocked void in Arabic', async () => {
    mockFetch({
      sale: { ...SALE, returns: [{ id: 'return-1', total: '-12.000' }] },
    })
    const user = userEvent.setup()
    renderWithIntl(<SalesInvoiceDetailPage />, { locale: 'ar' })

    const voidButton = await screen.findByRole('button', { name: 'إبطال' })

    // The reason opens with the keyboard, in the language of the screen.
    await user.keyboard('{Tab}')
    voidButton.focus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'هذه الفاتورة تحتوي على مرتجع نشط ولا يمكن إبطالها',
    )

    // The button stays in the tab order, so the reason reaches the keyboard.
    expect(voidButton).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('مرتجع نشط')).toBeInTheDocument()
    expect(amountNextTo('مدفوع')).toBe('12.000')
    expect(amountNextTo('النقد المستلم')).toBe('15.000')
    expect(amountNextTo('الباقي')).toBe('3.000')
  })

  it('reads the reason of a return in the language of the screen', async () => {
    mockFetch({
      refunds: [
        {
          id: 'refund-1',
          saleId: 'return-1',
          originalSaleId: 'sale-1',
          amount: '3.000',
          method: 'cash',
          reason: 'Return RTN-000001 against original sale',
          createdAt: '2026-12-02T09:00:00.000Z',
          saleInvoiceNo: 'RTN-000001',
          originalSaleInvoiceNo: 'INV-000017',
          processedByName: 'Cashier',
        },
      ],
    })
    renderWithIntl(<SalesInvoiceDetailPage />)

    await waitFor(() =>
      expect(screen.getByText('Return of invoice RTN-000001')).toBeInTheDocument(),
    )
    expect(screen.getByText('Return of invoice RTN-000001')).toBeInTheDocument()
    expect(
      screen.queryByText('Return RTN-000001 against original sale'),
    ).not.toBeInTheDocument()
  })

  it('reads the reason of a return in Arabic', async () => {
    mockFetch({
      refunds: [
        {
          id: 'refund-1',
          saleId: 'return-1',
          originalSaleId: 'sale-1',
          amount: '3.000',
          method: 'cash',
          reason: 'Return RTN-000001 against original sale',
          createdAt: '2026-12-02T09:00:00.000Z',
          saleInvoiceNo: 'RTN-000001',
          originalSaleInvoiceNo: 'INV-000017',
          processedByName: 'Cashier',
        },
      ],
    })
    renderWithIntl(<SalesInvoiceDetailPage />, { locale: 'ar' })

    const refundReason = await screen.findByText('استرجاع الفاتورة RTN-000001')
    const refundRow = refundReason.closest('tr')
    expect(refundRow).toHaveTextContent('نقداً')
    expect(refundRow).not.toHaveTextContent('cash')
  })

  it('offers the void of an invoice that has no return', async () => {
    mockFetch()
    renderWithIntl(<SalesInvoiceDetailPage />)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Void' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Void' })).not.toBeDisabled()
  })
})


import {toast} from '@/components/ui/toast'

describe.each(['ar','en'] as const)('invoice void in %s', locale=>{
 it.each(['failure','detached'])('localizes %s',async outcome=>{
  const success=jest.spyOn(toast,'success').mockImplementation(()=>undefined)
  const failure=jest.spyOn(toast,'error').mockImplementation(()=>undefined)
  try {
    mockFetch()
    renderWithIntl(<SalesInvoiceDetailPage />, {locale})
    fireEvent.click(await screen.findByRole('button',{name:locale==='ar'?'إبطال':'Void'}))
    const confirm=await screen.findByRole('button',{name:'Confirm void'})
    if(outcome==='failure'){
      ;(global.fetch as jest.Mock).mockResolvedValueOnce({ok:false,json:async()=>({error:'Internal SQL detail'})})
      fireEvent.click(confirm)
      await waitFor(()=>expect(failure).toHaveBeenCalledWith(locale==='ar'?'تعذّر إبطال الفاتورة':'Failed to void invoice'))
      return
    }
    ;(global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({warningCode:'TABLE_REASSIGN_REQUIRED'}))
    fireEvent.click(confirm)
    await waitFor(()=>expect(success).toHaveBeenCalledWith(locale==='ar'
      ? 'تم إبطال الفاتورة INV-000017. الطاولة قيد الاستخدام. عيّن طاولة أخرى للطلب.'
      : 'Sale INV-000017 was voided. The table is in use. Assign another table to the order.'))
  } finally {success.mockRestore();failure.mockRestore()}
})

})
