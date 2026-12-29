/** Imported pending invoices can have no creator. Both lists must keep payment available. */
import '@/test-utils/fetch-globals'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LegacySalesPage from '@/app/(dashboard)/sales/page'
import SalesPage from '@/app/c/[slug]/sales/page'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ isRealtime: false }),
}))

jest.mock('@/components/pos', () => ({ SalesDashboard: () => null }))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))

const company: CompanyContext = {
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

const pendingSale = {
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  customer: { id: 'cust-1', name: 'Customer One' },
  subtotal: '12.000',
  discountAmount: '0.000',
  taxAmount: '0.000',
  total: '12.000',
  paidAmount: '0.000',
  balanceDue: '12.000',
  status: 'pending',
  isReturn: false,
  createdAt: '2026-12-01T09:00:00.000Z',
  items: [],
}

beforeAll(() => {
  // The UI SDK dialog asks for browser APIs absent in jsdom.
  HTMLElement.prototype.checkVisibility ??= function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...global.CSS, supports: global.CSS?.supports ?? (() => false) }
  global.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe.each([
  ['tenant sales', SalesPage],
  ['legacy dashboard sales', LegacySalesPage],
] as const)('%s list with nullable invoice fields', (_label, Page) => {
  it.each([
    {
      name: 'a valid creator and no payment method',
      sale: { ...pendingSale, user: { fullName: 'Cashier' }, paymentMethod: null, paymentMethods: [] },
    },
    {
      name: 'no creator',
      sale: { ...pendingSale, createdBy: null, user: null, paymentMethod: 'cash', paymentMethods: ['cash'] },
    },
  ])('keeps a pending invoice visible and collectible with $name', async ({ sale }) => {
    const user = userEvent.setup()
    const listPayload = {
      data: [sale],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    }
    let releaseList!: () => void
    const listGate = new Promise<void>((resolve) => { releaseList = resolve })
    const readList = jest.fn()

    jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method && init.method !== 'GET') throw new Error('Unexpected non-read fixture request')
      if (url.startsWith('/api/sales?')) {
        readList()
        await listGate
        return Response.json(listPayload)
      }
      if (url === '/api/sales/sale-2/payments') {
        return Response.json({ payments: [], totalPaid: '0.000', balanceDue: '12.000', scope: { partial: false } })
      }
      if (url === '/api/customers/cust-1/credit') return Response.json({ balance: '0.000' })
      throw new Error('Unexpected fixture URL: ' + url)
    })

    renderWithIntl(
      <CompanyContextProvider value={company}><Page /></CompanyContextProvider>,
    )
    expect(readList).toHaveBeenCalled()
    await act(async () => { releaseList() })

    expect(await screen.findByText(pendingSale.invoiceNo)).toBeVisible()
    const attribution = screen.getByText(/Customer One/)
    expect(attribution).toBeVisible()
    if (sale.user) {
      expect(attribution).toHaveTextContent('Cashier')
    } else {
      expect(attribution).not.toHaveTextContent(/Cashier|null|undefined/i)
    }
    const opener = screen.getByRole('button', { name: 'Add payment to sale INV-000016' })
    expect(opener).toBeEnabled()
    await user.click(opener)
    expect(await screen.findByRole('dialog')).toBeVisible()
  })
})
