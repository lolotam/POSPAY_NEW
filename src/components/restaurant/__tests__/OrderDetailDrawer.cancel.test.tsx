/**
 * Round 9: who may cancel an order, in the drawer of the order.
 *
 * The people who drive the station of the restaurant cancel any order. The
 * people who only take the orders cancel an order while nothing was sent to
 * the kitchen: once the kitchen got it, the button is gone, because the
 * server refuses that cancellation with a 403.
 */
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { OrderDetailDrawer } from '../OrderDetailDrawer'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'

let mockPermissions: Record<string, boolean> = {}

jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: () => ({}) }))
jest.mock('@/hooks/usePermission', () => ({
  usePermission: (permission: string) => mockPermissions[permission] ?? false,
  useResolvedPermission: (permission: string) => mockPermissions[permission] ?? false,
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
jest.mock('../OrderSettleDialog', () => ({ OrderSettleDialog: () => null }))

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

function order(sentQuantity: number) {
  return {
    id: 'order',
    orderNo: 'ORD',
    status: 'open',
    paid: false,
    saleId: null,
    canOpenPos: false,
    orderType: 'takeaway',
    total: '1.000',
    subtotal: '1.000',
    taxAmount: '0.000',
    tipAmount: '0.000',
    createdAt: '2026-12-12T09:00:00Z',
    updatedAt: '2026-12-12T09:00:00Z',
    items: [
      {
        id: 'line',
        itemId: null,
        itemName: 'Hummus',
        quantity: 1,
        unitPrice: '1.000',
        modifiers: [],
        sentQuantity,
        unsentQuantity: sentQuantity > 0 ? 0 : 1,
        voidedQuantity: 0,
        notes: null,
        status: 'pending',
      },
    ],
  }
}

async function renderDrawer(sentQuantity: number) {
  global.fetch = jest.fn().mockImplementation(async (url: string) => {
    if (!String(url).includes('/restaurant-orders/')) return { ok: true, json: async () => [] }
    return { ok: true, json: async () => order(sentQuantity) }
  }) as unknown as typeof fetch
  renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <OrderDetailDrawer orderId="order" isOpen onClose={jest.fn()} />
    </CompanyContextProvider>,
  )
  await screen.findByText('Hummus')
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPermissions = {}
})

test('the station of the restaurant cancels an order that was sent to the kitchen', async () => {
  mockPermissions['manageRestaurantOrders'] = true
  mockPermissions['takeRestaurantOrders'] = true
  await renderDrawer(1)
  expect(screen.getByRole('button', { name: 'Cancel Order' })).toBeInTheDocument()
})

test('the person who only takes the orders cancels an order that was not sent', async () => {
  mockPermissions['takeRestaurantOrders'] = true
  await renderDrawer(0)
  expect(screen.getByRole('button', { name: 'Cancel Order' })).toBeInTheDocument()
})

test('the person who only takes the orders never cancels an order that was sent', async () => {
  mockPermissions['takeRestaurantOrders'] = true
  await renderDrawer(1)
  expect(screen.queryByRole('button', { name: 'Cancel Order' })).not.toBeInTheDocument()
})
