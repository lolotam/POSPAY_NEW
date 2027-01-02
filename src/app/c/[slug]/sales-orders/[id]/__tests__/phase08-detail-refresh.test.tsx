import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import labels from '../../../../../../../messages/en/sales.json'
import Order from '../page'

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return { useRouter: () => router, useParams: () => ({ id: 'order', slug: 'p08' }), useSearchParams: () => new URLSearchParams(),
    usePathname: () => '/c/p08/sales-orders/order' }
})
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null, ItemModal: () => null,
  CustomerFormModal: () => null, CreateSalesInvoiceModal: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))
jest.mock('@/hooks', () => jest.requireActual('@/hooks/useRealtimeData'))
jest.mock('@/hooks/useWebSocket', () => ({ useWebSocket: () => ({ isConnected: false }), wsClient: null }))

it('S018: a late partial read must not remove the last invoice or re-enable fulfilment for a completed order', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const createdAt = '2027-01-01T10:00:00Z'
  const header = { id: 'order', orderNo: 'SO-08', customerName: 'Customer', warehouseId: 'west', warehouseName: 'West',
    subtotal: '8.000', total: '8.000', discountAmount: '0.000', taxAmount: '0.000', currencyCode: 'KWD', createdAt }
  const line = { id: 'line', itemId: 'kit', itemName: 'Kit', quantity: '2.000', unitPrice: '4.000', discount: '0', tax: '0', taxRate: '0', taxAmount: '0', total: '8.000' }
  const invoice = { id: 'first', invoiceNo: 'INV-01', status: 'pending', total: '4.000', createdAt }
  const partial = { ...header, status: 'partially_fulfilled', items: [{ ...line, fulfilledQuantity: '1.000' }], linkedInvoices: [invoice], updatedAt: createdAt }
  const complete = { ...header, status: 'fulfilled', items: [{ ...line, fulfilledQuantity: '2.000' }], updatedAt: '2027-01-01T10:10:00Z',
    linkedInvoices: [invoice, { ...invoice, id: 'last', invoiceNo: 'INV-02', createdAt: '2027-01-01T10:10:00Z' }] }
  let release!: (response: Response) => void
  const slow = new Promise<Response>(resolve => { release = resolve })
  let reads = 0
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') !== 'GET') throw new Error('Read-only test')
    if (url !== '/api/sales-orders/order') return reply([])
    reads++
    if (reads === 2) return slow
    return reply(reads === 1 ? partial : complete)
  })
  try {
    renderWithIntl(<CompanyContextProvider value={{ tenantId: 'tenant', tenantName: 'Salon', tenantSlug: 'p08', businessType: 'salon',
      role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }}><Order /></CompanyContextProvider>)
    expect((await screen.findByText('INV-01')).closest('a')).toHaveAttribute('href', '/c/p08/sales/first')
    const refresh = screen.getByRole('button', { name: labels.salesOrderDetail.refresh })
    fireEvent.click(refresh)
    fireEvent.click(refresh)
    expect((await screen.findByText('INV-02')).closest('a')).toHaveAttribute('href', '/c/p08/sales/last')
    const action = () => screen.queryByRole('button', { name: labels.salesOrderDetail.createInvoice })
    await waitFor(() => expect(action()).not.toBeInTheDocument())
    expect(reads).toBe(3)
    await act(async () => { release(reply(partial)) })
    expect({ lastInvoice: screen.queryByText('INV-02')?.closest('a')?.getAttribute('href'), canFulfil: !!action() })
      .toEqual({ lastInvoice: '/c/p08/sales/last', canFulfil: false })
  } finally {
    if (original) Object.defineProperty(globalThis, 'fetch', original)
    else Reflect.deleteProperty(globalThis, 'fetch')
  }
})
