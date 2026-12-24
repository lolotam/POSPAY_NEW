/**
 * Station 2.7e (T047): the prices of the suppliers, the exact balances, the
 * dates of the purchases and the document numbers of the buying screens.
 *
 * A balance is money: it is read at the minor unit of its currency and it is
 * grouped the way the language of the screen writes an amount. The amounts
 * that are still due are the difference of the total and of what was paid,
 * and the screen computes that difference with the arithmetic of the server,
 * so the screen and the route read the same number.
 *
 * The dates are the business days of the tenant, written in the pattern the
 * tenant chose, and they never depend on the zone of the machine that runs
 * the test.
 *
 * The document numbers are machine values: the screen shows them byte for
 * byte, and the digits stay Latin in Arabic.
 */

import * as React from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { subMoney } from '@/lib/money'
import SuppliersPage from '../../suppliers/page'
import PurchasesPage from '../page'
import DashboardPurchases from '@/app/(dashboard)/purchases/page'
import { PurchaseInvoiceTemplate } from '@/components/print/templates/PurchaseInvoiceTemplate'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import PurchasesDetailPage from '../[id]/page'
import PurchaseOrderDetailPage from '@/app/(dashboard)/purchase-orders/[id]/page'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', accountId: null, role: 'owner' } },
    status: 'authenticated',
  }),
}))

// The permission helpers of the roles module import the server runtime, which
// jsdom does not provide; the screens never call it.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    refresh: jest.fn(),
  }),
  usePathname: () => '/c/test-shop/purchases/purchase-1',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'purchase-1' }),
}))

// The realtime hooks call the fetcher once on mount; no socket is opened in a
// test.
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: (callback: () => unknown) => {
    const { useEffect } = jest.requireActual('react')
    useEffect(() => {
      void callback()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return {
      isRealtime: false,
      isConnected: false,
      refresh: jest.fn(),
      refreshAll: jest.fn(),
    }
  },
  useRealtimeDataMultiple: () => {},
  useRealtimeDataDocument: () => {},
}))

// The warnings of the screen are an AI call; the test needs no warning.
jest.mock('@/hooks/useSmartWarnings', () => ({
  useSmartWarnings: () => ({
    warnings: [],
    loading: false,
    checkWarnings: jest.fn(async () => []),
    clearWarnings: jest.fn(),
  }),
}))

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

/** The supplier of the fixtures. */
const SUPPLIER = {
  id: 'supplier-1',
  name: 'Al Rawabi',
  email: 'orders@alrawabi.example',
  phone: '+965 5000 0000',
  address: 'Hawalli',
  taxId: 'KW-1234567',
  balance: '1234.500',
  taxInclusive: false,
  isActive: true,
  createdAt: '2026-01-02T10:00:00.000Z',
}

/** The history of the balance of the supplier above. */
const BALANCE_HISTORY = {
  supplier: { id: 'supplier-1', name: 'Al Rawabi', currentBalance: '1234.500' },
  records: [
    {
      id: 'audit-1',
      type: 'purchase',
      amount: '234.500',
      previousBalance: '1000.000',
      newBalance: '1234.500',
      referenceType: 'purchase',
      referenceId: 'purchase-1',
      notes: null,
      createdBy: 'user-1',
      createdByName: 'Dana Root',
      createdAt: '2026-01-01T21:05:00.000Z',
      referenceDetails: { purchaseNo: 'PI-2026-0007' },
    },
  ],
  pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
}

/** The prices of the items of the supplier. */
const ITEM_COSTS = {
  data: [
    {
      id: 'cost-1',
      itemId: 'item-1',
      itemName: 'Blue Widget',
      itemSku: 'BW-001',
      lastCostPrice: '5.250',
      totalPurchasedQty: '12.000',
      lastPurchaseDate: '2026-01-02',
      lastPurchaseNo: 'PI-2026-0007',
    },
  ],
  pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
}

/** The purchase of the list. */
const PURCHASE = {
  id: 'purchase-1',
  purchaseNo: 'PI-2026-0001',
  purchaseOrderId: 'po-1',
  purchaseOrderNo: 'PO-2026-0001',
  supplierId: 'supplier-1',
  supplierName: 'Al Rawabi',
  warehouseId: 'warehouse-1',
  warehouseName: 'Main Warehouse',
  subtotal: '1000.000',
  taxAmount: '0.000',
  total: '1000.000',
  paidAmount: '234.500',
  status: 'partial',
  notes: null,
  isReturn: false,
  createdByName: 'Dana Root',
  createdAt: '2026-01-01T21:05:00.000Z',
  updatedAt: '2026-01-01T21:05:00.000Z',
}

/** The purchase of the detail screen. */
const PURCHASE_DETAIL = {
  ...PURCHASE,
  costCenterId: null,
  supplierInvoiceNo: 'INV-8891',
  supplierBillDate: '2026-01-03',
  paymentTerm: 'cash',
  createdBy: 'user-1',
  cancellationReason: null,
  cancelledAt: null,
  items: [
    {
      id: 'item-row-1',
      itemId: 'item-1',
      itemName: 'Blue Widget',
      itemSku: 'BW-001',
      itemBarcode: '6281000000017',
      itemOemPartNumber: null,
      itemPluCode: null,
      quantity: '2',
      unitPrice: '500.000',
      tax: '0.000',
      total: '1000.000',
    },
  ],
  payments: [
    {
      id: 'payment-1',
      amount: '234.500',
      paymentMethod: 'cash',
      paymentReference: null,
      notes: null,
      paidAt: '2026-01-01T21:05:00.000Z',
      createdByName: 'Dana Root',
    },
  ],
}

const fetchMock = jest.fn()

function answer(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response
}

function answerFor(url: string): Response {
  if (url.startsWith('/api/suppliers/') && url.includes('balance-history')) {
    return answer(BALANCE_HISTORY)
  }
  if (url.startsWith('/api/suppliers/') && url.includes('item-costs')) {
    return answer(ITEM_COSTS)
  }
  if (url.startsWith('/api/suppliers/')) {
    return answer(SUPPLIER)
  }
  if (url.startsWith('/api/suppliers?all=true')) {
    return answer([SUPPLIER])
  }
  if (url.startsWith('/api/suppliers?')) {
    return answer({
      data: [SUPPLIER],
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    })
  }
  if (url.startsWith('/api/purchases/purchase-1/payments')) {
    return answer({ payments: [], paymentEntries: [], journalEntryAllocations: [] })
  }
  if (url.startsWith('/api/purchases/purchase-1')) {
    return answer(PURCHASE_DETAIL)
  }
  if (url.startsWith('/api/purchases?')) {
    return answer({
      data: [PURCHASE],
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    })
  }
  // The lists of the screens (warehouses, categories, cost centers).
  return answer([])
}

interface RenderOptions {
  locale?: 'en' | 'ar'
  company?: Partial<CompanyContext>
}

function withCompany(options: RenderOptions, children: React.ReactNode) {
  return (
    <CompanyContextProvider value={{ ...BASE_COMPANY, ...options.company }}>
      {children}
    </CompanyContextProvider>
  )
}

function renderSuppliers(options: RenderOptions = {}) {
  return renderWithIntl(withCompany(options, <SuppliersPage />), {
    locale: options.locale ?? 'en',
  })
}

function renderPurchaseList(options: RenderOptions = {}) {
  return renderWithIntl(withCompany(options, <PurchasesPage />), {
    locale: options.locale ?? 'en',
  })
}

function renderPurchaseDetail(options: RenderOptions = {}) {
  return renderWithIntl(withCompany(options, <PurchasesDetailPage />), {
    locale: options.locale ?? 'en',
  })
}

beforeAll(() => {
  Element.prototype.getAnimations = (() => []) as unknown as typeof Element.prototype.getAnimations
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
})

beforeEach(() => {
  mockPush.mockClear()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown) => answerFor(String(input)))
  global.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The prices and the balances of the suppliers (T047)', () => {
  it('reads the balance of a supplier at the minor unit of the currency', async () => {
    renderSuppliers()

    // 1,234.500 KWD: the third decimal of the dinar is never rounded away.
    expect(await screen.findAllByText('KWD 1,234.500')).not.toHaveLength(0)
  })

  it('reads the price of an item at the minor unit of the currency', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    // The prices of the items live in a section that starts closed.
    fireEvent.click(await screen.findByRole('button', { name: /Item Pricing/i }))

    expect(await screen.findByText('KWD 5.250')).toBeInTheDocument()
  })

  it('reads the history of the balance with its amount and its balances', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    await screen.findByText('PI-2026-0007')

    // The sign of the change stays in front of the amount.
    const amountCell = screen
      .getAllByRole('cell')
      .find((cell) => cell.textContent?.trim() === '+KWD 234.500')
    expect(amountCell).toBeDefined()

    // The cell of the change holds the balance before and the balance after.
    const changeCell = screen
      .getAllByRole('cell')
      .find((cell) => cell.textContent?.includes('KWD 1,000.000'))
    expect(changeCell?.textContent).toContain('KWD 1,000.000')
    expect(changeCell?.textContent).toContain('KWD 1,234.500')
  })

  it('reads the quantity of the items without its noise', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    fireEvent.click(await screen.findByRole('button', { name: /Item Pricing/i }))

    await screen.findByText('KWD 5.250')
    expect(screen.getByText('12')).toBeInTheDocument()
  })
})

describe('The dates of the buying screens (T047)', () => {
  it('writes the day of the purchase in the pattern of the tenant', async () => {
    renderPurchaseList()

    // 21:05 UTC is 00:05 of the second of January in Kuwait.
    expect(await screen.findByText('02/01/2026')).toBeInTheDocument()
  })

  it.each([
    ['en', 'Draft'],
    ['ar', 'مسودة'],
  ] as const)('shows a draft invoice status in %s', async (locale, label) => {
    fetchMock.mockImplementation(async (input: unknown) => String(input).startsWith('/api/purchases?')
      ? answer({
          data: [{ ...PURCHASE, status: 'draft' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      : answerFor(String(input)))
    renderPurchaseList({ locale })
    expect(await screen.findByText(label, { selector: 'span' })).toBeVisible()
  })

  it.each([
    ['en', 'Select Item'],
    ['ar', 'اختر الصنف'],
  ] as const)('shows the catalog name and SKU for a draft line with a stored UUID in %s', async (locale, label) => {
    const itemId = '798e43fb-9864-4c1d-ada7-f635be4420db'
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url === '/api/purchases/purchase-1') {
        return answer({
          ...PURCHASE_DETAIL,
          status: 'draft',
          items: [{
            ...PURCHASE_DETAIL.items[0],
            itemId,
            itemName: itemId,
            catalogItemName: 'Blue Widget',
          }],
        })
      }
      return answerFor(url)
    })
    renderPurchaseDetail({ locale })
    const field = await screen.findByRole('combobox', { name: label })
    expect(field).toHaveValue('6281000000017 | Blue Widget | BW-001')
  })

  it.each(['en', 'ar'] as const)('shows the purchase cost-center name once in %s', async (locale) => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url === '/api/purchases/purchase-1') return answer({ ...PURCHASE_DETAIL, costCenterId: 'cc-main' })
      if (url === '/api/accounting/cost-centers?all=true') {
        return answer([{ id: 'cc-main', name: 'Main', code: 'Main', isActive: true, isGroup: false }])
      }
      return answerFor(url)
    })
    renderPurchaseDetail({ locale })
    expect(await screen.findByText('Main', { exact: true })).toBeVisible()
    expect(screen.queryByText('MainMain')).not.toBeInTheDocument()
  })

  it.each([
    ['en', 'Receiving History', '1,234 items'],
    ['ar', 'سجل الاستلام', '1,234 صنفًا'],
  ] as const)('formats purchase order receipt item counts in %s', async (locale, section, label) => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url === '/api/purchase-orders/purchase-1') {
        return answer({
          ...PURCHASE_DETAIL, orderNo: 'PO-0001', status: 'partially_received', items: [], linkedInvoices: [],
        })
      }
      if (url === '/api/purchase-orders/purchase-1/receipts') {
        return answer([{
          id: 'receipt-1', receiptNo: 'RCPT-0001', status: 'completed', receiptDate: '2026-01-13',
          totalItems: 1234, totalQtyReceived: 2500, items: [],
        }])
      }
      return answerFor(url)
    })
    renderWithIntl(withCompany({ locale }, <PurchaseOrderDetailPage />), { locale })
    fireEvent.click(await screen.findByRole('button', { name: section }))
    expect(await screen.findByText(label)).toBeVisible()
  })

  it('writes the day of the last purchase in the pattern of the tenant', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    // The prices of the items live in a section that starts closed.
    fireEvent.click(await screen.findByRole('button', { name: /Item Pricing/i }))

    expect(await screen.findByText('02/01/2026')).toBeInTheDocument()
  })

  it('writes the day of the history of the balance with its time', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    expect(await screen.findByText('02/01/2026 00:05')).toBeInTheDocument()
  })

  it('never writes a date the way the machine that runs the test writes it', async () => {
    renderPurchaseList()

    await screen.findByText('02/01/2026')
    expect(screen.queryByText(/Jan \d+, 2026/)).toBeNull()
  })
})

describe('The document numbers of the buying screens (T047)', () => {
  it('keeps the number of the purchase as it is stored', async () => {
    renderPurchaseList()

    expect(await screen.findByText('PI-2026-0001')).toBeInTheDocument()
  })

  it('keeps the number of the purchase of the history as it is stored', async () => {
    renderSuppliers()

    fireEvent.click(await screen.findByText('Al Rawabi'))

    expect(await screen.findByText('PI-2026-0007')).toBeInTheDocument()
  })

  it('keeps the number of the purchase of the detail as it is stored', async () => {
    renderPurchaseDetail()

    await waitFor(() => {
      expect(screen.getAllByText('PI-2026-0001').length).toBeGreaterThan(0)
    })
  })
})

describe('The money of the purchases (T047)', () => {
  it('floors an overpaid invoice on both lists', async () => {
    fetchMock.mockImplementation(async (input: unknown) => String(input).startsWith('/api/purchases?')
      ? answer({
          data: [{ ...PURCHASE, paidAmount: '1000.001' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      : answerFor(String(input)))
    const list = renderPurchaseList()
    expect(await screen.findByText('KWD 0.000')).toBeInTheDocument()
    list.unmount()
    renderWithIntl(withCompany({}, <DashboardPurchases />))
    expect(await screen.findByText('0.000')).toBeInTheDocument()
  })

  it('shows Partly Paid and the remaining fils when a paid row still owes 0.001', async () => {
    fetchMock.mockImplementation(async (input: unknown) => String(input).startsWith('/api/purchases?')
      ? answer({
          data: [{ ...PURCHASE, status: 'paid', paidAmount: '999.999' }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      : answerFor(String(input)))
    renderPurchaseList()
    expect(await screen.findByText('Partly Paid', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('KWD 0.001')).toBeInTheDocument()
  })

  it('prefills the last fils from the invoice even when its history is empty', async () => {
    fetchMock.mockImplementation(async (input: unknown) => String(input) === '/api/purchases/purchase-1'
      ? answer({ ...PURCHASE_DETAIL, status: 'paid', paidAmount: '999.999', payments: [] })
      : answerFor(String(input)))
    renderPurchaseDetail()
    const button = await screen.findByRole('button', { name: 'Record Payment' })
    expect(screen.getAllByText('0.001').length).toBeGreaterThan(0)
    fireEvent.click(button)
    expect(mockPush).toHaveBeenCalledWith(expect.stringContaining('amount=0.001&'))
  })

  it('prints the one fils left on the invoice', () => {
    renderWithIntl(<PurchaseInvoiceTemplate
      purchase={{ ...PURCHASE_DETAIL, paidAmount: '999.999' }}
      currencyCode="KWD"
      settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
      businessName="Test Shop"
    />)
    expect(screen.getByText('KWD 0.001')).toBeInTheDocument()
  })

  it('reads the total and the amount that is still due of a purchase', async () => {
    renderPurchaseList()

    expect(await screen.findByText('KWD 1,000.000')).toBeInTheDocument()
    // 1,000.000 - 234.500 = 765.500, the difference of the server.
    expect(screen.getByText('KWD 765.500')).toBeInTheDocument()
  })

  it('reads the balance of the purchase of the detail', async () => {
    renderPurchaseDetail()

    // The balance is the total minus what was paid, computed by the server.
    await waitFor(() => {
      expect(screen.getAllByText('765.500').length).toBeGreaterThan(0)
    })
  })

  it('reads the same difference of the screen and of the server', async () => {
    renderPurchaseList()

    await screen.findByText('KWD 1,000.000')

    // The server computes the amount that is still due with its own
    // arithmetic, at the decimals of the currency.
    expect(subMoney(PURCHASE.total, PURCHASE.paidAmount, 'KWD')).toBe('765.500')
    expect(screen.getByText('KWD 765.500')).toBeInTheDocument()
  })
})

describe('The six currencies of the buying screens (T047)', () => {
  const cases = [
    { code: 'KWD', total: '1234.500', text: 'KWD 1,234.500', arabicText: 'د.ك 1,234.500' },
    { code: 'BHD', total: '1234.500', text: 'BHD 1,234.500', arabicText: '.د.ب 1,234.500' },
    { code: 'OMR', total: '1234.500', text: 'OMR 1,234.500', arabicText: 'ر.ع. 1,234.500' },
    { code: 'SAR', total: '1234.500', text: 'SAR 1,234.50', arabicText: '﷼ 1,234.50' },
    { code: 'AED', total: '1234.500', text: 'AED 1,234.50', arabicText: 'د.إ 1,234.50' },
    { code: 'QAR', total: '1234.500', text: 'QAR 1,234.50', arabicText: 'ر.ق 1,234.50' },
  ]

  it.each(cases.flatMap((entry) => [
    { ...entry, locale: 'en' as const, expected: entry.text },
    { ...entry, locale: 'ar' as const, expected: entry.arabicText },
  ]))('reads the total of a purchase in $code ($locale)', async ({ code, total, locale, expected }) => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.startsWith('/api/purchases?')) {
        return answer({
          data: [{ ...PURCHASE, total, subtotal: total }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      }
      return answerFor(url)
    })

    renderPurchaseList({ company: { currency: code }, locale })

    expect(await screen.findByText(expected)).toBeInTheDocument()
  })
})

describe('The six currencies of the detail of a purchase (T047)', () => {
  const cases = [
    { code: 'KWD', balance: '1,000.000', amount: '1000.000' },
    { code: 'BHD', balance: '1,000.000', amount: '1000.000' },
    { code: 'OMR', balance: '1,000.000', amount: '1000.000' },
    { code: 'SAR', balance: '1,000.00', amount: '1000.00' },
    { code: 'AED', balance: '1,000.00', amount: '1000.00' },
    { code: 'QAR', balance: '1,000.00', amount: '1000.00' },
  ]

  it.each(cases)(
    'reads the balance of a purchase in $code',
    async ({ code, balance, amount }) => {
    // The line of the invoice is worth 1200, so the balance is the only
    // amount of the screen that carries the value under test.
    const purchase = {
      ...PURCHASE_DETAIL,
      total: '1234.500',
      paidAmount: '234.500',
      items: [{ ...PURCHASE_DETAIL.items[0], quantity: '3', unitPrice: '400.000' }],
      payments: [{ ...PURCHASE_DETAIL.payments[0], amount: '234.500' }],
    }

    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.startsWith('/api/purchases/purchase-1/payments')) {
        return answer({ payments: [], paymentEntries: [], journalEntryAllocations: [] })
      }
      if (url.startsWith('/api/purchases/purchase-1')) {
        return answer(purchase)
      }
      return answerFor(url)
    })

    renderPurchaseDetail({ company: { currency: code } })

    await waitFor(() => {
      expect(screen.getAllByText(balance).length).toBeGreaterThan(0)
    })
    // The server computes the same difference.
    expect(subMoney(purchase.total, purchase.paidAmount, code)).toBe(amount)
    },
  )
})


describe('The rounding order of the money of the purchases (T047)', () => {
  it('keeps the third decimal of the dinar when the screen adds the payments', async () => {
    const purchase = {
      ...PURCHASE_DETAIL,
      total: '1000.000',
      paidAmount: '20.015',
      payments: [
        { ...PURCHASE_DETAIL.payments[0], id: 'payment-1', amount: '10.005' },
        { ...PURCHASE_DETAIL.payments[0], id: 'payment-2', amount: '10.010' },
      ],
    }

    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.startsWith('/api/purchases/purchase-1/payments')) {
        return answer({ payments: [], paymentEntries: [], journalEntryAllocations: [] })
      }
      if (url.startsWith('/api/purchases/purchase-1')) {
        return answer(purchase)
      }
      return answerFor(url)
    })

    renderPurchaseDetail()

    // The server adds 10.005 and 10.010 at three decimals: 20.015. A sum
    // rounded at two decimals would read 20.02 and the balance would not be
    // the balance of the server.
    await waitFor(() => {
      expect(screen.getAllByText('20.015').length).toBeGreaterThan(0)
    })
    expect(screen.getAllByText('979.985').length).toBeGreaterThan(0)
  })

  it('reads the amount that is still due of a riyal at two decimals', async () => {
    const purchase = {
      ...PURCHASE_DETAIL,
      total: '1000.00',
      paidAmount: '20.02',
      payments: [
        { ...PURCHASE_DETAIL.payments[0], id: 'payment-1', amount: '10.01' },
        { ...PURCHASE_DETAIL.payments[0], id: 'payment-2', amount: '10.01' },
      ],
    }

    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.startsWith('/api/purchases/purchase-1/payments')) {
        return answer({ payments: [], paymentEntries: [], journalEntryAllocations: [] })
      }
      if (url.startsWith('/api/purchases/purchase-1')) {
        return answer(purchase)
      }
      return answerFor(url)
    })

    renderPurchaseDetail({ company: { currency: 'SAR' } })

    // The server stored 10.01 twice, and the sum of the stored rows is what
    // the screen shows: 20.02, and 979.98 is still due.
    await waitFor(() => {
      expect(screen.getAllByText('20.02').length).toBeGreaterThan(0)
    })
    expect(screen.getAllByText('979.98').length).toBeGreaterThan(0)
  })
})

describe('The Arabic of the buying screens (T047)', () => {
  it('keeps the Latin digits of the money in Arabic', async () => {
    renderPurchaseList({ locale: 'ar' })

    expect(await screen.findByText('د.ك 1,000.000')).toBeInTheDocument()
    expect(screen.queryByText(/[\u0660-\u0669]/)).toBeNull()
  })

  it('keeps the Latin digits of the dates in Arabic', async () => {
    renderPurchaseList({ locale: 'ar' })

    expect(await screen.findByText('02/01/2026')).toBeInTheDocument()
    expect(screen.queryByText(/[\u0660-\u0669]/)).toBeNull()
  })
})

describe('Negative purchase return balance due display', () => {
  it('renders -10.000 in the balance due display for an unrefunded negative purchase return', async () => {
    const printView = renderWithIntl(<PurchaseInvoiceTemplate
      purchase={{
        ...PURCHASE_DETAIL,
        isReturn: true,
        subtotal: '-10.000',
        total: '-10.000',
        paidAmount: '0.000',
        status: 'pending',
        items: [],
        payments: [],
      }}
      currencyCode="KWD"
      settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
      businessName="Test Shop"
    />)

    const balanceDueLabel = screen.getByText('Balance Due:')
    expect(balanceDueLabel.parentElement).toHaveTextContent('KWD -10.000')
    printView.unmount()

    fetchMock.mockImplementation(async (input: unknown) => String(input).startsWith('/api/purchases?')
      ? answer({
          data: [{
            ...PURCHASE,
            isReturn: true,
            subtotal: '-10.000',
            total: '-10.000',
            paidAmount: '0.000',
            status: 'pending',
          }],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      : answerFor(String(input)))

    renderPurchaseList()
    expect(await screen.findAllByText('KWD -10.000')).toHaveLength(2)
  })
})
