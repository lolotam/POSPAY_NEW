import { screen, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import {
  PaymentMethodReconciliationTable,
  type PaymentMethodBreakdown,
} from '@/components/pos/PaymentMethodReconciliationTable'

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

function renderTable(
  breakdown: PaymentMethodBreakdown,
  actualAmounts: Record<string, number>,
  locale: 'en' | 'ar' = 'en',
) {
  return render(
    <CompanyContextProvider value={KWD_COMPANY}>
      <PaymentMethodReconciliationTable
        breakdown={breakdown}
        actualAmounts={actualAmounts}
        readOnly
      />
    </CompanyContextProvider>,
    { locale },
  )
}

describe('PaymentMethodReconciliationTable', () => {
  it('renders rows and computes total variance only for openingBalances methods when non-empty', () => {
    const breakdown: PaymentMethodBreakdown = {
      openingBalances: { cash: 10, card: 0 },
      salesByMethod: {
        cash: { sales: 5, returns: 0, netSales: 5, transactionCount: 1 },
        card: { sales: 6.125, returns: 0, netSales: 6.125, transactionCount: 1 },
        bank_transfer: { sales: 25, returns: 0, netSales: 25, transactionCount: 1 },
        credit: { sales: 0, returns: 0, netSales: 0, transactionCount: 0 },
        gift_card: { sales: 0, returns: 0, netSales: 0, transactionCount: 0 },
      },
      expectedAmounts: {
        cash: 15,
        card: 6.125,
        bank_transfer: 25,
        credit: 0,
        gift_card: 0,
      },
      varianceByMethod: { cash: 0, card: 0, bank_transfer: 0, credit: 0, gift_card: 0 },
      totalVariance: 0,
    }

    renderTable(breakdown, { cash: 15, card: 6.125, bank_transfer: 0 })

    const tbody = screen.getAllByRole('rowgroup')[1]
    const bodyRows = within(tbody).getAllByRole('row')
    expect(bodyRows).toHaveLength(2)
    expect(within(tbody).getByText('Cash')).toBeInTheDocument()
    expect(within(tbody).getByText('Card')).toBeInTheDocument()
    expect(within(tbody).queryByText('Bank Transfer')).not.toBeInTheDocument()
    expect(within(tbody).queryByText('Store Credit')).not.toBeInTheDocument()

    // Variance is 0.000 (bank_transfer's 25 is NOT counted in total variance)
    const tfoot = screen.getAllByRole('rowgroup')[2]
    expect(within(tfoot).getByText('0.000')).toBeInTheDocument()
  })

  it('reconciles the cash and the card terminal when the shift was opened without a float for them', () => {
    const breakdown: PaymentMethodBreakdown = {
      openingBalances: {},
      salesByMethod: {
        cash: { sales: 0, returns: 0, netSales: 0, transactionCount: 0 },
        card: { sales: 6.125, returns: 0, netSales: 6.125, transactionCount: 1 },
        bank_transfer: { sales: 25, returns: 0, netSales: 25, transactionCount: 1 },
        credit: { sales: 7, returns: 0, netSales: 7, transactionCount: 1 },
        gift_card: { sales: 0, returns: 0, netSales: 0, transactionCount: 0 },
      },
      expectedAmounts: {
        cash: 0,
        card: 6.125,
        bank_transfer: 25,
        credit: 0,
        gift_card: 0,
      },
      varianceByMethod: { cash: 0, card: 0, bank_transfer: 0, credit: 0, gift_card: 0 },
      totalVariance: 0,
    }

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <PaymentMethodReconciliationTable
          breakdown={breakdown}
          actualAmounts={{}}
          readOnly={false}
        />
      </CompanyContextProvider>,
    )

    const tbody = screen.getAllByRole('rowgroup')[1]
    const bodyRows = within(tbody).getAllByRole('row')
    // The cash drawer and the card terminal: the shift was paid with the
    // card, so the card reconciles even though the shift was opened without
    // a float for it (station 3.4, decision D1).
    expect(bodyRows).toHaveLength(2)
    expect(within(tbody).getByText('Cash')).toBeInTheDocument()
    expect(within(tbody).getByText('Card')).toBeInTheDocument()
    expect(within(tbody).getAllByRole('spinbutton')).toHaveLength(2)
    // The bank transfer has no float to count and the store credit is not
    // money of the drawer: they reconcile only when the shift was opened
    // with them.
    expect(within(tbody).queryByText('Bank Transfer')).not.toBeInTheDocument()
    expect(within(tbody).queryByText('Store Credit')).not.toBeInTheDocument()
  })

  it('counts the cash in the currency of the company and never in dollars (QA-016)', () => {
    const breakdown: PaymentMethodBreakdown = {
      openingBalances: { cash: 10 },
      salesByMethod: {
        cash: { sales: 5, returns: 0, netSales: 5, transactionCount: 1 },
      },
      expectedAmounts: { cash: 15 },
      varianceByMethod: { cash: 0 },
      totalVariance: 0,
    }

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <PaymentMethodReconciliationTable
          breakdown={breakdown}
          actualAmounts={{}}
          readOnly={false}
        />
      </CompanyContextProvider>,
    )

    const input = screen.getByRole('spinbutton')
    // The prefix of the counted amount is the currency of the company.
    expect(input.parentElement?.textContent).toContain('KWD')
    expect(input.parentElement?.textContent).not.toContain('$')
  })

  it('shows the Arabic labels beside the unchanged payment values', () => {
    const breakdown: PaymentMethodBreakdown = {
      openingBalances: { cash: 10, card: 0 },
      salesByMethod: {
        cash: { sales: 5, returns: 0, netSales: 5, transactionCount: 1 },
        card: { sales: 6.125, returns: 0, netSales: 6.125, transactionCount: 1 },
      },
      expectedAmounts: { cash: 15, card: 6.125 },
      varianceByMethod: { cash: 0, card: 0 },
      totalVariance: 0,
    }

    renderTable(breakdown, { cash: 15, card: 6.125 }, 'ar')

    const tbody = screen.getAllByRole('rowgroup')[1]
    expect(within(tbody).getByText('نقداً')).toBeInTheDocument()
    expect(within(tbody).getByText('بطاقة')).toBeInTheDocument()

    // The money values stay the same in both languages.
    expect(within(tbody).getAllByText('15.000').length).toBeGreaterThan(0)
    expect(within(tbody).getAllByText('6.125').length).toBeGreaterThan(0)

    // The headers are translated.
    expect(screen.getByText('طريقة الدفع')).toBeInTheDocument()
    expect(screen.getAllByText('الرصيد الافتتاحي').length).toBeGreaterThan(0)
    expect(screen.getAllByText('صافي المبيعات').length).toBeGreaterThan(0)
    expect(screen.getByText('المتوقع')).toBeInTheDocument()
    expect(screen.getByText('الفعلي')).toBeInTheDocument()
    expect(screen.getAllByText('الفرق').length).toBeGreaterThan(0)
  })
})
