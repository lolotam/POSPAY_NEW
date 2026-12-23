/**
 * Fix round 1 (P1-1): the refusal of the settlement of an order of the
 * restaurant.
 *
 * A table that is settled with KNET used to be answered with the generic
 * sentence of a failed settlement (`GL_ACCOUNTS_MISSING`), which names no
 * setting: the sentence of the setting the owner has to fix (the bank
 * account of the KNET mode of payment) never reached the cashier.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { OrderDetailDrawer } from '../OrderDetailDrawer'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import enPosCheckout from '../../../../messages/en/posCheckout.json'

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({}) }))
// The drawer reads the permissions of the person; this suite is about the refusal of the settlement, so the person may do everything.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useResolvedPermission: () => true,
  usePermissionsPending: () => false,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))
jest.mock('@/components/ui/modal', () => ({
  Drawer: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => (
    <>
      {children}
      {footer}
    </>
  ),
}))
jest.mock('@/components/modals', () => ({ CancellationReasonModal: () => null }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('../OrderSettleDialog', () => ({
  OrderSettleDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? <button onClick={() => onConfirm()}>Accept</button> : null,
}))

const ORDER = {
  id: 'order',
  orderNo: 'ORD',
  status: 'closed',
  // The route of the order answers canOpenPos: the person may open the register on this order, so the drawer collects its money.
  canOpenPos: true,
  paid: false,
  saleId: null,
  items: [],
  orderType: 'takeaway',
  total: '1.000',
  subtotal: '1.000',
  taxAmount: '0.000',
  tipAmount: '0.000',
  createdAt: '2026-12-12T09:00:00Z',
  updatedAt: '2026-12-12T09:00:00Z',
}

const COMPANY = {
  tenantId: 't',
  tenantSlug: 't',
  tenantName: 'Cafe',
  currency: 'KWD',
  isOwner: true,
  role: 'owner',
  businessType: 'restaurant',
  timeFormat: '12h',
  dateFormat: 'DD/MM/YYYY',
}

async function settleWith(answer: { status: number; body: unknown }) {
  const old = global.fetch
  global.fetch = jest.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (!url.includes('/restaurant-orders/')) return { ok: true, json: async () => [] }
    if (init?.method === 'PUT') return { ok: answer.status < 300, status: answer.status, json: async () => answer.body }
    return { ok: true, json: async () => ({ ...ORDER }) }
  })
  try {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <OrderDetailDrawer orderId="order" isOpen onClose={jest.fn()} />
      </CompanyContextProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /complete order/i }))
    fireEvent.click(await screen.findByText('Accept'))
    await waitFor(() =>
      expect(jest.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true),
    )
  } finally {
    global.fetch = old
  }
}

beforeEach(() => {
  jest.clearAllMocks()
})

test('a KNET settlement the ledger refused names the bank account of KNET', async () => {
  await settleWith({
    status: 400,
    body: {
      error: 'The KNET mode of payment has no bank account',
      code: 'GL_ACCOUNTS_MISSING',
      setting: 'knet_bank_account',
    },
  })

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(enPosCheckout.errors.knetBankAccountMissing),
  )
})

test('a settlement refused because the cashier is not on the register names the register', async () => {
  await settleWith({ status: 403, body: { error: 'Forbidden', reason: 'PROFILE_USER_MISSING' } })

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(enPosCheckout.posPage.staffProfileMissing),
  )
})

test('a refusal that names no setting keeps the sentence of the settlement', async () => {
  await settleWith({ status: 400, body: { error: 'The Sales Revenue account is missing', code: 'GL_ACCOUNTS_MISSING' } })

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(toast.error).not.toHaveBeenCalledWith(enPosCheckout.errors.knetBankAccountMissing)
  expect(toast.error).not.toHaveBeenCalledWith(enPosCheckout.posPage.staffProfileMissing)
})
