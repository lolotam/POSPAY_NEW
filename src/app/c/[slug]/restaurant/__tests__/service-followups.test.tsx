import { fireEvent, screen, waitFor } from '@testing-library/react'
import { toast } from '@/components/ui/toast'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import WasteLogPage from '../waste-log/page'
import ReservationsPage from '../reservations/page'
import { HeldSalesModal } from '@/components/pos/HeldSalesModal'
import DeliveriesPage from '../deliveries/page'
import RecipesPage from '../recipes/page'

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/c/test-shop/restaurant',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1', role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

let rows: unknown[] = []

jest.mock('@/hooks/usePaginatedData', () => ({
  usePaginatedData: () => ({
    data: rows,
    pagination: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(), setAdditionalParams: jest.fn(),
    isRealtime: false,
  }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({
    showExportDialog: false,
    openExport: jest.fn(),
    closeExport: jest.fn(),
  }),
}))
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const stamp = '2026-04-11T10:30:00Z'
const originalFetch = global.fetch
beforeEach(() => {
  rows = []
  global.fetch = jest.fn(async () => ({ ok: false })) as unknown as typeof fetch
})
afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

function show(child: React.ReactNode) {
  return renderWithIntl(<CompanyContextProvider value={BASE_COMPANY}>{child}</CompanyContextProvider>, { locale: 'en' })
}

it('shows the recorded date, related item, stored cost and recorder together', async () => {
  rows = [{ id: 'w1', recordedAt: stamp, item: { name: 'Mint' }, quantity: '2', unit: 'kg',
    reason: 'Expired', costAmount: '1.875', recordedByUser: { fullName: 'Noor' } }]
  show(<WasteLogPage />)
  const row = (await screen.findByText('Mint')).closest('tr')!
  expect(row.cells[0]).toHaveTextContent('2026')
  expect(row.cells[1]).toHaveTextContent('Mint')
  expect(row.cells[4]).toHaveTextContent('1.875')
  expect(row.cells[5]).toHaveTextContent('Noor')
})

it.each(['filter', 'calendar'])('uses today for a past reservation %s', async source => {
  show(<ReservationsPage />)
  if (source === 'calendar') {
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Previous week' }))
  } else {
    fireEvent.change(document.querySelector('input[type=date]')!, { target: { value: '2000-01-01' } })
  }
  fireEvent.click(screen.getByRole('button', { name: 'New Reservation' }))
  await screen.findByPlaceholderText('Full name')
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuwait' }).format(new Date())
  expect(document.querySelector('[role=dialog] input[type=date]')).toHaveValue(today)
})

it.each([
  [404, 'TABLE_NOT_FOUND', 'Table not found. Choose another table.'],
  [404, 'CUSTOMER_NOT_FOUND', 'Customer not found. Choose another customer.'],
  [400, 'VALIDATION_FAILED', 'Check the reservation details and try again.'],
] as const)('explains reservation error %i %s', async (status, code, message) => {
  const report = jest.spyOn(toast, 'error').mockImplementation(() => undefined)
  global.fetch = jest.fn(async () => ({ ok: false, status, json: async () => ({ code, error: 'Changed wording' }) })) as unknown as typeof fetch
  show(<ReservationsPage />)
  fireEvent.click(screen.getByRole('button', { name: 'New Reservation' }))
  fireEvent.change(await screen.findByPlaceholderText('Full name'), { target: { value: 'Noor' } })
  fireEvent.change(document.querySelector('input[type=time]')!, { target: { value: '13:00' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create Reservation' }))
  await waitFor(() => expect(report).toHaveBeenCalledWith(message))
})

it('defaults to the filtered day in a new reservation', async () => {
  show(<ReservationsPage />)
  fireEvent.change(document.querySelector('input[type=date]')!, { target: { value: '2031-05-10' } })
  fireEvent.click(screen.getByRole('button', { name: 'New Reservation' }))
  await screen.findByPlaceholderText('Full name')
  expect(document.querySelector('[role=dialog] input[type=date]')).toHaveValue('2031-05-10')
})

it('refreshes the calendar after saving without waiting for a socket event', async () => {
  const success = jest.spyOn(toast, 'success').mockImplementation(() => undefined)
  let saved = false
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') saved = true
    const day = new URL(url, 'https://example.com').searchParams.get('fromDate')
    const data = day && saved ? [{ id:'r1', customerName:'Noor', reservationTime:'13:00',
      reservationDate:day, partySize:2, status:'confirmed' }] : []
    return { ok:true, json:async () => data }
  }) as unknown as typeof fetch
  show(<ReservationsPage />)
  fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
  await screen.findByText('0 reservations')
  fireEvent.click(screen.getByRole('button', { name: 'New Reservation' }))
  fireEvent.change(await screen.findByPlaceholderText('Full name'), { target: { value:'Noor' } })
  fireEvent.change(document.querySelector('input[type=time]')!, { target: { value:'13:00' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create Reservation' }))
  await waitFor(() => expect(success).toHaveBeenCalledWith('Reservation created'))
  expect(await screen.findByText('1 reservation')).toBeInTheDocument()
})

it('shows the held ticket count and formats the date without browser defaults', async () => {
  const native = jest.spyOn(Date.prototype, 'toLocaleString')
  show(<HeldSalesModal isOpen onClose={jest.fn()} onDelete={jest.fn()} onRecall={jest.fn()}
    heldSales={[{ id:'h1', holdNumber:'H1', customerId:null, vehicleId:null, warehouseId:null,
      notes:null, createdAt:stamp, expiresAt:stamp, customer:null, vehicle:null, subtotal:'3.000',
      cartItems:[{ cartLineId:'line', itemId:'i1', name:'Tea', quantity:3, unitPrice:1, total:3 }] }]} />)
  expect(await screen.findByText('Held Sales (1)')).toBeInTheDocument()
  expect(screen.getByText('3 items')).toBeInTheDocument()
  expect(native.mock.calls.filter(args => args.length === 0)).toHaveLength(0)
})

it('hides the fee and its explanation for free deliveries', async () => {
  rows = [{ id:'d1', orderNo:'D-1', deliveryAddress:'Block 2', deliveryFee:'0.000',
    deliveryStatus:'pending', status:'open', total:'5.000', createdAt:stamp }]
  show(<DeliveriesPage />)
  expect(await screen.findByText('Block 2')).toBeInTheDocument()
  expect(screen.queryByText(/delivery fee/i)).toBeNull()
})

it('shows the fee and explains its exclusion from the invoice total', async () => {
  rows = [{ id:'d1', orderNo:'D-1', deliveryAddress:'Block 2', deliveryPhone:'00123456',
    deliveryFee:'1.234', deliveryStatus:'pending', status:'open', total:'5.000', createdAt:stamp }]
  show(<DeliveriesPage />)
  expect(await screen.findByText('Block 2')).toBeInTheDocument()
  expect(screen.getByText('00123456')).toBeInTheDocument()
  expect(screen.getByText(/excluded from the invoice total/)).toBeInTheDocument()
  expect(screen.getByText(/1\.234/)).toBeInTheDocument()
  expect(screen.getByText(/5\.000/)).toBeInTheDocument()
})

it('reads the linked dish, ingredient count and food cost from the recipe list response', async () => {
  rows = [{ id:'recipe', name:'Mint recipe', item:{ name:'Mint tea', sellingPrice:'4.000' },
    ingredients:[{},{}], totalCost:'1.000', yieldQuantity:'1', yieldUnit:'serving' }]
  show(<RecipesPage />)
  const row = (await screen.findByText('Mint tea')).closest('tr')!
  expect(row.cells[2]).toHaveTextContent('2')
  expect(row.cells[4]).toHaveTextContent('25.0%')
})
