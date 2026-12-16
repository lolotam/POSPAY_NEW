import { Suspense } from 'react'
import { screen, fireEvent } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import WaitstaffPage from '@/app/c/[slug]/restaurant/waitstaff/page'

/**
 * The tab of the orders of the waiter.
 *
 * The status of an order is a value the tenant stored: the screen reads it in
 * its own language, and the words of the screen never fall back to English.
 */

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1', name: 'Noor' } }, status: 'authenticated' }),
  signOut: jest.fn(),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn(), prefetch: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
  usePathname: () => '/c/test-shop/restaurant',
  redirect: jest.fn(),
  notFound: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

const ORDER = {
  id: 'order-1',
  orderNo: 'ORD-001',
  tableId: 'table-1',
  orderType: 'dine_in',
  status: 'open',
  customerCount: 2,
  subtotal: '12.500',
  total: '12.500',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  items: [
    { id: 'line-1', itemName: 'Margherita Pizza', quantity: 3, unitPrice: '4.000', modifiers: null, notes: null, status: 'sent' },
  ],
  table: { name: 'Table 5' },
}

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Restaurant',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
  userId: 'user-1',
}

beforeEach(() => {
  global.fetch = jest.fn(async (url: string) => {
    if (url.includes('/api/restaurant-orders')) return { ok: true, json: async () => [ORDER] }
    if (url.includes('/api/restaurant-tables')) return { ok: true, json: async () => [] }
    return { ok: true, json: async () => [] }
  }) as unknown as typeof fetch
})

function renderWaitstaff(locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <Suspense fallback={null}>
        <WaitstaffPage />
      </Suspense>
    </CompanyContextProvider>,
    { locale },
  )
}

describe('the tab of the orders of the waiter', () => {
  it('reads the status of the order in the language of the screen', async () => {
    const { unmount } = renderWaitstaff('ar')

    fireEvent.click(await screen.findByRole('button', { name: /الطلب/ }))
    // The order is opened by the row of the tab.
    fireEvent.click(screen.getByRole('button', { name: /ORD-001/ }))
    expect(await screen.findByText('مفتوح')).toBeInTheDocument()
    unmount()

    renderWaitstaff('en')
    fireEvent.click(await screen.findByRole('button', { name: /Orders/ }))
    fireEvent.click(screen.getByRole('button', { name: /ORD-001/ }))
    expect(await screen.findByText('Open')).toBeInTheDocument()
  })
})

it('counts assigned tables across the manager view, excluding unassigned seats', async () => {
  global.fetch = jest.fn(async (url: string) => ({ ok:true, json:async () =>
    url.includes('restaurant-tables') ? ['user-1','user-2',null].map((serverId,i) => ({
      id:String(i), name:'Table '+i, capacity:4, status:'available', serverId,
    })) : [] })) as unknown as typeof fetch
  renderWaitstaff('en')
  expect(await screen.findByText(/2 assigned tables/)).toBeInTheDocument()
})
