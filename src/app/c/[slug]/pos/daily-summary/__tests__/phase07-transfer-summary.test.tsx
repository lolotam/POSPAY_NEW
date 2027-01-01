import { act, renderHook, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { reply } from '@/components/attendance/test-support'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import en from '../../../../../../../messages/en/serviceAppointments.json'
import ar from '../../../../../../../messages/ar/serviceAppointments.json'
import Summary from '../page'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'p07' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
jest.mock('@/hooks', () => ({ ...jest.requireActual('@/hooks/useRealtimeData'), useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/hooks/useWebSocket', () => ({ useWebSocket: () => ({ isConnected: false }), wsClient: null }))

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none' }
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

it.each([['ar', ar], ['en', en]] as const)('S017 %s: a transferred advance is a receipt only in East and an application only in West', async (locale, t) => {
  const tenantId = `branch-report-${locale}`
  const branch = renderHook(() => useSelectedBranch(tenantId))
  act(() => branch.result.current.setBranchId('east'))
  let release!: (response: Response) => void
  const delayedWest = new Promise<Response>(resolve => { release = resolve })
  const calls: string[] = []
  const summary = { totalSales: '0.000', totalReturns: '0.000', netSales: '0.000', totalTransactions: 0, totalVariance: '0.000' }
  const receipt = { method: 'cash', amount: '3.000', currency: 'KWD' }
  const movement = { amount: '3.000', currency: 'KWD', collectedBy: 'East', earnedBy: 'West', reference: null }
  const common = { totalShifts: 0, summary, shifts: [], paymentMethodBreakdown: [], depositRefunds: [], depositRefundsDue: [] }
  let day = ''
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL) => {
    const request = new URL(String(url), window.location.origin)
    if (request.pathname !== '/api/pos-daily-summary') throw new Error('Unexpected request')
    const id = request.searchParams.get('branchId')
    if (!id) throw new Error('Branch filter missing')
    calls.push(id)
    day = request.searchParams.get('date') ?? ''
    if (id === 'west') return delayedWest
    if (id === 'control') return reply({ ...common, date: day, depositReceipts: [], depositMovements: [] })
    return reply({ ...common, date: day, depositReceipts: [receipt], depositNetByMethod: [receipt],
      depositNetTotals: [{ amount: '3.000', currency: 'KWD' }],
      depositMovements: [{ ...movement, id: 'collection', kind: 'collect', method: 'cash', occurredAt: `${day}T08:00:00Z` }] })
  })
  renderWithIntl(<CompanyContextProvider value={{ tenantId, tenantSlug: 'p07', tenantName: 'Salon', businessType: 'salon',
    role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }}><Summary /></CompanyContextProvider>, { locale })
  const collected = t.authority.collected.replace('{branch}', 'East')
  const earned = t.authority.earned.replace('{branch}', 'West')
  const receiptsTitle = t.depositLink.receipts.split('{amount}')[0].trim()
  expect(await screen.findByText(t.deposit.collected)).toBeVisible()
  expect(screen.getByText(collected)).toBeVisible()
  expect(screen.getByText(earned)).toBeVisible()
  expect(screen.getByText(new RegExp(receiptsTitle))).toHaveTextContent('3.000')
  expect(screen.queryByText(t.authority.applied)).not.toBeInTheDocument()
  act(() => branch.result.current.setBranchId('west'))
  expect(screen.queryByText(t.deposit.collected)).not.toBeInTheDocument()
  expect(screen.queryByText(new RegExp(receiptsTitle))).not.toBeInTheDocument()
  await act(async () => { release(reply({ ...common, date: day, depositReceipts: [], depositNetByMethod: [], depositNetTotals: [],
    depositMovements: [{ ...movement, id: 'application', kind: 'apply', method: null, occurredAt: `${day}T09:00:00Z` }] })) })
  expect(await screen.findByText(t.authority.applied)).toBeVisible()
  expect(screen.getByText(collected)).toBeVisible()
  expect(screen.getByText(earned)).toBeVisible()
  expect(screen.queryByText(new RegExp(receiptsTitle))).not.toBeInTheDocument()
  await act(async () => { branch.result.current.setBranchId('control') })
  expect(screen.queryByText(t.authority.applied)).not.toBeInTheDocument()
  expect(screen.queryByText(collected)).not.toBeInTheDocument()
  expect(screen.queryByText(earned)).not.toBeInTheDocument()
  expect(calls).toEqual(['east', 'west', 'control'])
})
