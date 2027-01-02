import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import labels from '../../../../../../../messages/en/sales.json'
import Layaway from '../page'

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn() }
  return { useRouter: () => router, useParams: () => ({ id: 'lay', slug: 'p08' }), usePathname: () => '/c/p08/layaways/lay',
    useSearchParams: () => new URLSearchParams() }
})
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/hooks', () => jest.requireActual('@/hooks/useRealtimeData'))
jest.mock('@/hooks/useWebSocket', () => ({ useWebSocket: () => ({ isConnected: false }), wsClient: null }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))

it('S020: a delayed initial read must not reinstate the balance after the latest fully-paid receipt is visible', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const createdAt = '2027-01-01T10:00:00Z'
  const deposit = { id: 'first', paymentMethod: 'cash', amount: '3.000', reference: 'First receipt', createdAt }
  const pending = { id: 'lay', layawayNo: 'LAY-08', status: 'active', createdAt, updatedAt: createdAt, customerName: 'Customer',
    total: '10.000', subtotal: '10.000', taxAmount: '0.000', depositAmount: '3.000', paidAmount: '3.000', balanceDue: '7.000',
    items: [{ id: 'item', itemName: 'Kit', unitPrice: '10.000', quantity: '1.000', total: '10.000' }], payments: [deposit] }
  const paid = { ...pending, status: 'fully_paid', paidAmount: '10.000', balanceDue: '0.000', updatedAt: '2027-01-01T10:05:00Z',
    payments: [deposit, { ...deposit, id: 'second', amount: '7.000', reference: 'Final receipt', createdAt: '2027-01-01T10:05:00Z' }] }
  let release!: (response: Response) => void
  const slow = new Promise<Response>(resolve => { release = resolve })
  let reads = 0
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url !== '/api/layaways/lay' || (init?.method ?? 'GET') !== 'GET') throw new Error('Unexpected request')
    return ++reads === 1 ? slow : reply(paid)
  })
  try {
    const params = Promise.resolve({ id: 'lay' })
    await act(async () => {
      renderWithIntl(<CompanyContextProvider value={{ tenantId: 'company', tenantSlug: 'p08', tenantName: 'Salon', businessType: 'salon',
        role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }}><Layaway params={params} /></CompanyContextProvider>)
    })
    await waitFor(() => expect(reads).toBeGreaterThan(0))
    // The page and useRealtimeData currently both read on mount. A single initial read is also safe.
    if (reads === 1) release(reply(paid))
    expect(await screen.findByText('Final receipt')).toBeVisible()
    expect(screen.getByText('LAY-08')).toBeVisible()
    await act(async () => { release(reply(pending)) })
    expect({ receipt: !!screen.queryByText('Final receipt'), fullyPaid: !!screen.queryByText(labels.statuses.fullyPaid),
      collectAgain: !!screen.queryByRole('button', { name: labels.layawayDetail.addPayment }) })
      .toEqual({ receipt: true, fullyPaid: true, collectAgain: false })
  } finally {
    if (original) Object.defineProperty(globalThis, 'fetch', original)
    else Reflect.deleteProperty(globalThis, 'fetch')
  }
})
