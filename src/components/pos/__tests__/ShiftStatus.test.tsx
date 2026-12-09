import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ShiftStatus } from '@/components/pos/ShiftStatus'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function makeShift(totalTransactions: number) {
  return {
    id: 'shift-1',
    entryNumber: 'POS-OPEN-1',
    openingTime: '2026-12-05T08:00:00.000Z',
    status: 'open',
    posProfile: { id: 'prof-1', name: 'Main Register' },
    warehouse: { id: 'wh-1', name: 'Main Warehouse' },
    balances: [
      { paymentMethod: 'cash', openingAmount: '10.000' },
      { paymentMethod: 'bank_transfer', openingAmount: '5.000' },
    ],
    calculatedTotals: {
      totalSales: 25,
      totalReturns: 0,
      netSales: 25,
      totalTransactions,
    },
  }
}

describe('ShiftStatus', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-05T10:30:00.000Z'))
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it.each([
    [0, 'لا عمليات بيع'],
    [1, 'عملية بيع واحدة'],
    [2, 'عمليتا بيع'],
    [3, '3 عمليات بيع'],
    [11, '11 عملية بيع'],
    [100, '100 عملية بيع'],
  ])('renders Arabic sales plural for %i transactions in posCheckout', (count, expected) => {
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftStatus
          shift={makeShift(count)}
          hasOpenShift={true}
          onOpenShift={jest.fn()}
          onCloseShift={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(screen.getByText(expected)).toBeInTheDocument()
  })

  it('renders deterministic Arabic and English shift duration and bdi entryNumber', () => {
    const { unmount } = render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftStatus
          shift={makeShift(3)}
          hasOpenShift={true}
          onOpenShift={jest.fn()}
          onCloseShift={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    const entry = screen.getByText('POS-OPEN-1')
    expect(entry.tagName).toBe('BDI')
    expect(entry).toHaveAttribute('dir', 'ltr')

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('2 س 30 د')).toBeInTheDocument()
    expect(screen.getByText('الأرصدة الافتتاحية')).toBeInTheDocument()
    unmount()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftStatus
          shift={makeShift(3)}
          hasOpenShift={true}
          onOpenShift={jest.fn()}
          onCloseShift={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(screen.getByText('3 sales')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('2h 30m')).toBeInTheDocument()
  })

  // Exposes bug in src/components/pos/ShiftStatus.tsx:184 where opening balance
  // paymentMethod is rendered as `balance.paymentMethod.replace('_', ' ')` in English
  // instead of translating via `paymentMethods.shift.${method}`.
  it.failing('translates expanded opening balance payment method labels in Arabic', () => {
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftStatus
          shift={makeShift(3)}
          hasOpenShift={true}
          onOpenShift={jest.fn()}
          onCloseShift={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('نقداً')).toBeInTheDocument()
    expect(screen.getByText('تحويل بنكي')).toBeInTheDocument()
  })
})
