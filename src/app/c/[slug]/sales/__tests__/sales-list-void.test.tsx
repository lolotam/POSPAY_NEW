/**
 * The void of a sale that has a return (QA-047).
 *
 * A sale that has an active return is not voided (station 3.4, decision D5):
 * the mistake is corrected with a return, not with a void. The list does not
 * offer the action on such a sale and tells the reason, in the language of
 * the screen.
 */

import * as React from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import SalesPage from '../page'

jest.mock('next/navigation', () => {
  const router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
  return {
    useRouter: () => router,
    usePathname: () => '/c/test-shop/sales',
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({ slug: 'test-shop' }),
  }
})

const RETURNED_SALE = {
  id: 'sale-1',
  invoiceNo: 'INV-000017',
  customerId: 'cust-1',
  customerName: 'Customer One',
  customer: { id: 'cust-1', name: 'Customer One' },
  user: { fullName: 'Cashier' },
  total: '12.000',
  paidAmount: '12.000',
  status: 'completed',
  isReturn: false,
  paymentMethod: 'cash',
  createdAt: '2026-12-01T09:00:00.000Z',
  returnStatus: 'full',
  linkedReturns: [{ id: 'return-1', invoiceNo: 'RTN-000001', total: '-12.000' }],
  items: [],
}

const PLAIN_SALE = {
  ...RETURNED_SALE,
  id: 'sale-2',
  invoiceNo: 'INV-000016',
  returnStatus: 'none',
  linkedReturns: [],
}

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [RETURNED_SALE, PLAIN_SALE, { ...PLAIN_SALE, id: 'void', invoiceNo: 'V-123', status: 'void', balanceDue: '12.000' }],
    pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
  useDateFormat: () => ({
    fDate: (value: string) => value,
    fDateTime: (value: string) => value,
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({ exportData: jest.fn(), isExporting: false }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
  }),
  useCompanyOptional: () => ({
    tenantSlug: 'test-shop',
    businessType: 'retail',
    currency: 'KWD',
  }),
}))

jest.mock('@/components/modals', () => ({
  // The reason of the void is a dialog of its own, so the test sees whether
  // it opened.
  CancellationReasonModal: ({ isOpen }: { isOpen?: boolean }) =>
    isOpen
      ? React.createElement('div', { role: 'dialog', 'aria-label': 'Void reason' })
      : null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/pos', () => ({
  SalesDashboard: () => null,
}))

/** The void action of the sale of an invoice. */
function voidButtonOf(invoiceNo: string): HTMLElement {
  const button = screen
    .getAllByRole('button')
    .find((candidate) => (candidate.getAttribute('aria-label') ?? '').includes(invoiceNo))
  if (!button) throw new Error(`no void action for ${invoiceNo}`)
  return button
}

beforeAll(() => {
  // jsdom does not know the entries of the performance timeline.
  if (typeof performance !== 'undefined' && !performance.getEntriesByType) {
    performance.getEntriesByType = () => []
  }
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The list of the sales (RTL)', () => {
  it('does not offer the void of a sale that has an active return', async () => {
    const user = userEvent.setup()
    renderWithIntl(<SalesPage />)

    await waitFor(() => expect(voidButtonOf('INV-000017')).toBeInTheDocument())
    const blockedVoid = voidButtonOf('INV-000017')

    // The keyboard reaches the button, and the reason opens with it.
    await user.keyboard('{Tab}')
    blockedVoid.focus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'This sale has an active return and cannot be voided',
    )

    // The void is not offered, but the button stays in the tab order: a
    // natively disabled button takes no focus, so the reason of the blocked
    // void would never reach the keyboard.
    expect(blockedVoid).toHaveAttribute('aria-disabled', 'true')
    expect(blockedVoid).not.toHaveAttribute('disabled')
    expect(voidButtonOf('INV-000016')).not.toHaveAttribute('aria-disabled')

    // The press of the blocked button does nothing: no reason is asked for,
    // and the row of the sale does not open.
    fireEvent.click(blockedVoid)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Items in sale INV-000017')).not.toBeInTheDocument()
  })

  it('opens the reason of the blocked void when it is pressed (fix round 2, P2-3)', async () => {
    renderWithIntl(<SalesPage />)

    await waitFor(() => expect(voidButtonOf('INV-000017')).toBeInTheDocument())
    const blockedVoid = voidButtonOf('INV-000017')

    // A screen of touch has no hover, and the finger does not move the focus
    // the way the mouse does: the tap of the finger is the only way to reach
    // the reason of the blocked void.
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.pointerDown(blockedVoid, {
      pointerType: 'touch',
      pointerId: 1,
      isPrimary: true,
      button: 0,
    })
    fireEvent.pointerUp(blockedVoid, {
      pointerType: 'touch',
      pointerId: 1,
      isPrimary: true,
      button: 0,
    })
    fireEvent.click(blockedVoid)

    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'This sale has an active return and cannot be voided',
    )

    // The tap shows the reason, it does not void the sale and it does not
    // open the row of the sale.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Items in sale INV-000017')).not.toBeInTheDocument()
  })

  it('tells the reason of the blocked void in Arabic', async () => {
    const user = userEvent.setup()
    renderWithIntl(<SalesPage />, { locale: 'ar' })

    await waitFor(() => expect(voidButtonOf('INV-000017')).toBeInTheDocument())
    const blockedVoid = voidButtonOf('INV-000017')

    // The reason opens with the keyboard, in the language of the screen.
    await user.keyboard('{Tab}')
    blockedVoid.focus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'هذه العملية تحتوي على مرتجع نشط ولا يمكن إبطالها',
    )

    // The button stays in the tab order, so the reason reaches the keyboard.
    expect(blockedVoid).toHaveAttribute('aria-disabled', 'true')
  })
})

it('hides the stale balance on a void invoice', async () => {
  renderWithIntl(<SalesPage />)
  await screen.findAllByText('V-123')
  expect(screen.queryAllByText(/المستحق:|Due:/i)).toHaveLength(0)
})
