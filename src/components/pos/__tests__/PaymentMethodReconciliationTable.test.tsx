import { useState } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

/** The table as the shift close screen uses it: the counted amount follows what the cashier types. */
function CountingTable({ breakdown }: { breakdown: PaymentMethodBreakdown }) {
  const [actualAmounts, setActualAmounts] = useState<Record<string, number>>({})
  return (
    <CompanyContextProvider value={KWD_COMPANY}>
      <PaymentMethodReconciliationTable
        breakdown={breakdown}
        actualAmounts={actualAmounts}
        onActualAmountChange={(paymentMethod, amount) =>
          setActualAmounts((current) => ({ ...current, [paymentMethod]: amount }))
        }
        readOnly={false}
      />
    </CompanyContextProvider>
  )
}

/** The room the padding of the start of the input keeps, in pixels. */
const PADDING_OF_START: Record<string, number> = {
  'ps-1': 4,
  'ps-1.5': 6,
  'ps-2': 8,
  'ps-2.5': 10,
  'ps-3': 12,
  'ps-4': 16,
  'ps-6': 24,
  'ps-7': 28,
}

/**
 * The room of the prefix of the currency and the room of the digits of the
 * input, as a browser would draw them: the items of the row take their room
 * in order from the start of the field, and an item that is taken out of the
 * flow is drawn over the field instead of beside it. jsdom has no layout, so
 * the test draws the field itself.
 */
function coversDigits(
  prefix: HTMLElement,
  input: HTMLInputElement,
  dir: 'ltr' | 'rtl',
): boolean {
  const outOfFlow = (el: HTMLElement) => el.className.includes('absolute')
  const items = [
    { el: prefix, width: 34 }, // the room "KWD" takes, with the space around it
    { el: input, width: 110 },
  ]
  const fieldWidth = items
    .filter((item) => !outOfFlow(item.el))
    .reduce((sum, item) => sum + item.width, 0)
  const rooms = new Map<HTMLElement, { left: number; right: number }>()
  let taken = 0
  for (const item of items) {
    let left: number
    if (outOfFlow(item.el)) {
      left = dir === 'ltr' ? 8 : fieldWidth - 8 - item.width
    } else {
      left = dir === 'ltr' ? taken : fieldWidth - taken - item.width
      taken += item.width
    }
    rooms.set(item.el, { left, right: left + item.width })
  }
  const prefixRoom = rooms.get(prefix)!
  const inputRoom = rooms.get(input)!
  const match = input.className.match(/ps-([\d.]+)/)
  const padding = match ? PADDING_OF_START[`ps-${match[1]}`] ?? 0 : 0
  const digits =
    dir === 'ltr'
      ? { left: inputRoom.left + padding, right: inputRoom.right }
      : { left: inputRoom.left, right: inputRoom.right - padding }
  return prefixRoom.left < digits.right && digits.left < prefixRoom.right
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

  it('reconciles KNET when the shift collected a payment but recorded no KNET sale', () => {
    renderTable({
      openingBalances: { cash: 0 },
      salesByMethod: { knet: { sales: 5, returns: 0, netSales: 5, transactionCount: 0 } },
      expectedAmounts: { cash: 0, knet: 5 },
      varianceByMethod: { cash: 0, knet: 0 },
      totalVariance: 0,
    }, { knet: 5 })
    const row = screen.getByText('KNET').closest('tr')!
    expect(within(row).getAllByText(/5\.000/)).toHaveLength(3)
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

  it('counted-amount field keeps a 44px touch height below desktop', () => {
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
    const field = screen.getByRole('spinbutton').parentElement as HTMLElement
    expect(field.className).toContain('min-h-11')
    expect(field.className).toContain('xl:min-h-0')
  })

  it('keeps the currency of the company clear of the counted digits', async () => {
    const breakdown: PaymentMethodBreakdown = {
      openingBalances: { cash: 10 },
      salesByMethod: {
        cash: { sales: 5, returns: 0, netSales: 5, transactionCount: 1 },
      },
      expectedAmounts: { cash: 15 },
      varianceByMethod: { cash: 0 },
      totalVariance: 0,
    }

    const user = userEvent.setup()
    render(<CountingTable breakdown={breakdown} />)

    const input = screen.getByRole('spinbutton') as HTMLInputElement
    await user.type(input, '12.500')
    expect(input).toHaveValue(12.5)

    const prefix = screen.getByText('KWD')

    // The room of the prefix and the room of the digits do not overlap, in
    // both directions.
    expect(coversDigits(prefix, input, 'ltr')).toBe(false)
    expect(coversDigits(prefix, input, 'rtl')).toBe(false)

    // The prefix stands in the flow of the field, beside the digits, so a code
    // of three letters never covers what the cashier types.
    expect(prefix).not.toHaveClass('absolute')
    expect(prefix.parentElement).toBe(input.parentElement)
    expect(prefix.parentElement).toHaveClass('flex', 'items-center')
    // The digits take the rest of the field, so they start after the prefix.
    expect(input).toHaveClass('flex-1', 'min-w-0')
    expect(input.className).not.toMatch(/ps-/)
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
