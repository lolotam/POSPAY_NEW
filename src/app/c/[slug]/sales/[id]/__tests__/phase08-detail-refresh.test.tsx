import { act, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import labels from '../../../../../../../messages/en/sales.json'
import Invoice from '../page'

let mockRefresh: () => Promise<void>
jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return { useParams: () => ({ id: 'invoice', slug: 'p08' }), useRouter: () => router,
    useSearchParams: () => new URLSearchParams(), usePathname: () => '/c/p08/sales/invoice' }
})
jest.mock('@/hooks/usePermission', () => ({ usePermission: () => false, useResolvedPermission: () => false, usePermissionsPending: () => false }))
jest.mock('@/hooks', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return { useRealtimeData: (refresh: () => Promise<void>, options: { refreshOnMount?: boolean }) => {
    const mount = options.refreshOnMount !== false
    if (mount) mockRefresh = refresh
    React.useEffect(() => { if (mount) void mockRefresh() }, [mount])
    return { refresh, isRealtime: true, isConnected: true }
  } }
})
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null, ItemModal: () => null, CustomerFormModal: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))

it('S019: a late collection snapshot must not re-enable Add Payment after a newer scoped invoice is fully settled', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const createdAt = '2027-01-01T10:00:00Z'
  const pending = { id: 'invoice', invoiceNo: 'INV-08', customerId: 'customer', customerName: 'Customer', customer: { id: 'customer', name: 'Customer' },
    user: { fullName: 'Cashier' }, subtotal: '2.500', discountAmount: '0.000', taxAmount: '0.000', total: '2.500', status: 'pending',
    isReturn: false, paymentMethod: 'credit', payments: [], returns: [], scope: { mode: 'scoped', partial: true },
    totalPaid: '0.000', paidAmountInScope: '0.000', balanceDue: '2.500', settledOutsideScope: false, createdAt, updatedAt: createdAt,
    items: [{ id: 'line', itemId: 'kit', itemName: 'Kit', quantity: '1.000', unitPrice: '2.500', discount: '0', taxAmount: '0', taxRate: '0', total: '2.500' }] }
  const paid = { ...pending, status: 'completed', balanceDue: '0.000', settledOutsideScope: true, updatedAt: '2027-01-01T10:05:00Z' }
  let release!: (response: Response) => void
  const slow = new Promise<Response>(resolve => { release = resolve })
  let reads = 0
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') !== 'GET') throw new Error('Read-only test')
    if (url === '/api/sales/invoice') {
      reads++
      if (reads === 2) return slow
      return reply(reads === 1 ? pending : paid)
    }
    if (url === '/api/sales/invoice/payments') return reply({ totalPaid: '0.000', balanceDue: '2.500', scope: pending.scope,
      paymentEntries: [], journalEntryAllocations: [] })
    if (String(url).startsWith('/api/refunds?')) return reply({ data: [] })
    return reply([])
  })
  try {
    renderWithIntl(<CompanyContextProvider value={{ tenantId: 'company', tenantSlug: 'p08', tenantName: 'Salon', businessType: 'salon',
      role: 'cashier', isOwner: false, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }}><Invoice /></CompanyContextProvider>)
    const pay = { name: labels.salesInvoice.addPayment }
    expect(await screen.findByRole('button', pay)).toBeEnabled()
    const old = mockRefresh()
    await act(async () => { await mockRefresh() })
    expect(reads).toBe(3)
    expect(screen.queryByRole('button', pay)).not.toBeInTheDocument()
    await act(async () => { release(reply(pending)); await old })
    expect(screen.queryByRole('button', pay)).not.toBeInTheDocument()
  } finally {
    if (original) Object.defineProperty(globalThis, 'fetch', original)
    else Reflect.deleteProperty(globalThis, 'fetch')
  }
})
