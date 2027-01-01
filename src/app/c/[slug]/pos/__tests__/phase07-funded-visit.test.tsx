import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { BookingActions } from '@/components/appointments/BookingActions'
import { POSPaymentModal } from '@/components/pos/POSPaymentModal'
import { toast } from '@/components/ui/toast'
import { getPendingAttempt } from '@/lib/pos/checkout-intent'
import en from '../../../../../../messages/en/posCheckout.json'
import ar from '../../../../../../messages/ar/posCheckout.json'
import POSPage from '../page'

let mockSearch = ''
const mockReceipt = jest.fn()
jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'p07' }), usePathname: () => '/c/p07/service-appointments',
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'staff' } }, status: 'authenticated' }) }))
jest.mock('@/hooks/usePermission', () => ({ usePermission: () => true, useAllowedOrderTypes: () => [] }))
jest.mock('@/hooks/usePrint', () => ({ quickPrint: jest.fn() }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }) }))
jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))
jest.mock('@/components/appointments/DepositLink', () => ({ DepositLink: () => null }))
jest.mock('@/components/appointments/DepositAuthority', () => ({ DepositAuthority: () => null }))
jest.mock('@/components/modals', () => ({ CustomerFormModal: () => null, VehicleModal: () => null }))
jest.mock('@/components/pos', () => ({
  ShiftOpenModal: () => null, ShiftCloseModal: () => null, DiscountModal: () => null, HeldSalesModal: () => null,
  ReturnLookupModal: () => null, VehicleMismatchDialog: () => null, ProductGrid: () => null,
  CartPanel: jest.requireActual('@/components/pos/CartPanel').CartPanel,
  POSPaymentModal: jest.requireActual('@/components/pos/POSPaymentModal').POSPaymentModal,
  PendingAttemptDialog: jest.requireActual('@/components/pos/PendingAttemptDialog').PendingAttemptDialog,
  SaleSuccessModal: ({ lastSale }: { lastSale: unknown }) => { if (lastSale) mockReceipt(lastSale); return null },
}))

const company: CompanyContext = { tenantId: 'company', tenantSlug: 'p07', tenantName: 'Test salon', role: 'owner', isOwner: true,
  businessType: 'salon', currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h' }
const cash = { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 1 }
const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none' }
  globalThis.CSS = { ...globalThis.CSS, supports: () => false } as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia = jest.fn().mockImplementation(media => ({ media, matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn() }))
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
  jest.restoreAllMocks()
  mockReceipt.mockClear()
  mockSearch = ''
  sessionStorage.clear()
  localStorage.clear()
})

it('S013: the refreshed funded visit keeps its identity and 7.000 due through payment reopen, lost reply and cashier remount', async () => {
  const user = userEvent.setup({ delay: null })
  const scope = { tenantId: company.tenantId, userId: 'staff', kind: 'sale' as const }
  const saleRequests: RequestInit[] = []
  const draftReads: string[] = []
  const appointment = { id: 'visit', version: 4, depositVersion: 2 }
  const customer = { id: 'client', name: 'Test client', phone: null }
  const path = '/api/service-appointments/visit'
  const register = { id: 'shift', entryNumber: 'OPEN-1', openingTime: '2027-01-02T08:00:00Z', branchId: 'east', status: 'open',
    warehouse: { id: 'warehouse', name: 'East' }, posProfile: { id: 'till', name: 'Counter', costCenterId: null,
      applyDiscountOn: 'grand_total', allowDiscountChange: true, maxDiscountPercent: '100', allowRateChange: false,
      printReceiptOnComplete: false, skipPrintPreview: true, receiptPrintFormat: '80mm', showLogoOnReceipt: false, paymentMethods: [cash] } }
  let version = 3
  const ok = (value: unknown) => ({ status: 200, ok: true, json: async () => value }) as Response
  const network = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === path) return ok({ id: appointment.id, version, status: version === 3 ? 'arrived' : 'completed', canPreparePos: true,
      branchId: 'east', collectingBranchId: 'east', canSeeDeposit: true, actions: [], events: [], nextCursor: null,
      lines: [{ position: 1, serviceName: 'Haircut', durationMinutes: 30, bufferMinutes: 10 }], blockedUntil: '2027-01-02T09:40:00Z' })
    if (url === `${path}/deposit`) return ok({ appointmentVersion: version, branchId: 'east', currency: 'KWD', quotedTotal: '10.000',
      canAgree: false, methods: [], openings: [], deposit: { id: 'advance', version: 2, state: 'held', agreedAmount: '3.000', remaining: '3.000' } })
    if (url.startsWith('/api/service-appointments/deposit-refunds?')) return ok({ rows: [], openings: [] })
    if (url.startsWith(`${path}/pos-draft?`)) {
      draftReads.push(url)
      return ok({ appointment, customerId: customer.id, lines: [{ itemId: 'cut', performers: [{ userId: 'staff', shareBps: 10000 }] }],
        deposit: { available: '3.000', due: '7.000', excess: '0.000', choices: ['cash', 'credit', 'bank_transfer'],
          collectingBranchId: 'east', sources: [{ method: 'cash', spendable: '3.000' }], payoutAllowed: true } })
    }
    if (url === '/api/sales' && init?.method === 'POST') {
      saleRequests.push(init)
      throw new TypeError('Response lost')
    }
    if (url.startsWith('/api/my/scope')) return ok({ mode: 'company' })
    if (url === '/api/pos-opening-entries?current=true') return ok({ hasOpenShift: true, shift: register })
    if (url.startsWith('/api/pos/performers')) return ok([{ id: 'staff', name: 'Staff' }])
    if (url.startsWith('/api/items')) return ok({ data: [{ id: 'cut', name: 'Haircut', kind: 'service', sellingPrice: '10.000', trackStock: false }], pagination: { total: 1 } })
    if (url === '/api/customers/client/credit') return ok({ balance: '0.000' })
    if (url.startsWith('/api/customers')) return ok([customer])
    if (url.startsWith('/api/tenant')) return ok({ name: company.tenantName, currency: 'KWD', taxRate: '0', taxInclusive: false })
    if (url.startsWith('/api/loyalty-programs')) return ok(null)
    if (url.startsWith('/api/accounting/settings')) return ok({})
    if ((init?.method ?? 'GET') !== 'GET' || url.includes('payment-link')) throw new Error('Unexpected request')
    return ok([])
  })
  globalThis.fetch = network
  jest.spyOn(toast, 'error').mockImplementation(() => '')
  jest.spyOn(toast, 'warning').mockImplementation(() => '')
  const panel = (refresh: number) => <CompanyContextProvider value={company}><BookingActions id="visit" refresh={refresh}
    branches={[{ id: 'east', name: 'East', timeZone: 'UTC', today: '2027-01-02' }]} close={jest.fn()} changed={jest.fn()} /></CompanyContextProvider>
  const visit = renderWithIntl(panel(0))
  expect(await screen.findByText('Remaining deposit 3.000 KWD')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Convert to POS' })).toHaveAttribute('href', '/c/p07/pos?appointment=visit&version=3')
  version = 4
  await act(async () => { visit.rerender(panel(1)) })
  const href = screen.getByRole('link', { name: 'Convert to POS' }).getAttribute('href')!
  expect(href).toBe('/c/p07/pos?appointment=visit&version=4')
  mockSearch = new URL(href, window.location.origin).search
  visit.unmount()
  const pos = () => renderWithIntl(<CompanyContextProvider value={company}><POSPage /></CompanyContextProvider>)
  const cashier = pos()
  const load = await screen.findByRole('button', { name: 'Convert to POS' })
  await waitFor(() => expect(load).toBeEnabled())
  await user.click(load)
  await screen.findByText('Haircut')
  expect(draftReads).toEqual([`${path}/pos-draft?branchId=east&expectedVersion=4`])
  const payment = async () => {
    await user.click(screen.getByRole('button', { name: 'Pay Now' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Payment' }))
    expect(dialog.getByText(en.payment.totalAmount).parentElement).toHaveTextContent('KWD 7.000')
    expect(dialog.getByText(customer.name)).toBeVisible()
    return dialog
  }
  await user.click((await payment()).getByRole('button', { name: en.payment.cancel }))
  expect(saleRequests).toHaveLength(0)
  await user.click((await payment()).getByRole('button', { name: en.payment.completeSale }))
  await screen.findByRole('dialog', { name: en.pendingAttempt.title })
  expect(saleRequests).toHaveLength(1)
  const body = JSON.parse(String(saleRequests[0].body))
  expect(body).toMatchObject({ appointment, customerId: customer.id, total: '10.000', depositApplied: '3.000',
    posOpeningEntryId: register.id, payments: [{ method: 'cash', amount: '7.000' }] })
  const attempt = getPendingAttempt(scope)
  expect(attempt).toMatchObject({ body, state: 'unknown', key: expect.any(String) })
  expect(mockReceipt).not.toHaveBeenCalled()
  cashier.unmount()
  mockSearch = ''
  pos()
  const recovery = within(await screen.findByRole('dialog', { name: en.pendingAttempt.title }))
  expect(getPendingAttempt(scope)).toEqual(attempt)
  expect(saleRequests).toHaveLength(1)
  await user.click(recovery.getByRole('button', { name: en.pendingAttempt.resend }))
  await waitFor(() => expect(saleRequests).toHaveLength(2))
  expect(saleRequests[1]).toEqual(saleRequests[0])
  expect(saleRequests[1].headers).toMatchObject({ 'Idempotency-Key': attempt!.key })
  expect(mockReceipt).not.toHaveBeenCalled()
  expect(draftReads).toHaveLength(1)
  expect(network.mock.calls.filter(([url, init]) => init?.method === 'POST' && url !== '/api/sales')).toHaveLength(0)
}, 25000)

it.each([['ar', ar], ['en', en]] as const)('S013 %s: only the 3.000 cash part of a 4.000 return can be assigned to a tender', async (locale, t) => {
  const done = jest.fn()
  const modal = (amount: string) => <CompanyContextProvider value={company}>
    <POSPaymentModal isOpen isReturnMode total={-4} loyaltyRedeemValue={0} processing={false} onClose={jest.fn()}
      onCompleteSale={done} selectedCustomer={{ id: 'client', name: 'Test client', phone: null }} paymentMethod="cash"
      setPaymentMethod={jest.fn()} tenders={[]} onTendersChange={jest.fn()} refundMethod="cash" setRefundMethod={jest.fn()}
      refundableTenders={[{ method: 'cash', amount: '6.000', refunded: '0.000', refundable: '6.000' }]}
      refundSplit={[{ method: 'cash', amount }]} onRefundSplitChange={jest.fn()} refundMoneyTotal="3.000" depositRefundTotal="1.000"
      refundReceivableTotal="0.000" refundStoreCreditTotal="0.000" amountPaid="0.000" setAmountPaid={jest.fn()} creditAmount=""
      setCreditAmount={jest.fn()} customerCredit={0} enabledPaymentMethods={[cash]} enabledRefundMethods={['cash']}
      loyaltyProgram={null} loyaltyPointsToRedeem="" setLoyaltyPointsToRedeem={jest.fn()} showLoyaltyRedeem={false}
      setShowLoyaltyRedeem={jest.fn()} tierRedeemRate={1} loyaltyRedeemPoints={0} currency="KWD" giftCardNumber=""
      setGiftCardNumber={jest.fn()} giftCardInfo={null} giftCardLookupLoading={false} onLookupGiftCard={jest.fn()} />
  </CompanyContextProvider>
  const view = renderWithIntl(modal('4.000'), { locale })
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText(t.payment.refundAmount).parentElement).toHaveTextContent('4.000')
  expect(dialog.getByText(t.payment.refundMoneyPart).parentElement).toHaveTextContent('3.000')
  expect(dialog.getByText(t.payment.depositRefundPart).parentElement).toHaveTextContent('1.000')
  expect(dialog.getByTestId('pos-submit')).toBeDisabled()
  view.rerender(modal('3.000'))
  expect(dialog.getByTestId('pos-submit')).toBeEnabled()
  expect(done).not.toHaveBeenCalled()
})
