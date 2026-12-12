import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { NumberCardBlock } from '@/components/workspace/blocks/NumberCardBlock'
import { getCurrencySymbol } from '@/lib/money'
import type { NumberCardBlock as NumberCardBlockType } from '@/lib/workspace/types'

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

function renderCard(data: NumberCardBlockType['data'], value = 1234.5, company: CompanyContext = KWD_COMPANY) {
  const block: NumberCardBlockType = {
    id: 'nc1',
    type: 'number_card',
    colSpan: 3,
    data,
  }

  return renderWithIntl(
    <CompanyContextProvider value={company}>
      <NumberCardBlock
        block={block}
        metrics={{ [data.metricKey]: { value } }}
        loading={false}
      />
    </CompanyContextProvider>
  )
}

describe('NumberCardBlock', () => {
  test.each([
    {
      name: 'money: true',
      data: {
        label: "Today's Revenue",
        metricKey: 'today_sales_total',
        color: 'blue',
        href: '/sales',
        icon: 'DollarSign',
        money: true,
      },
    },
    {
      name: "legacy prefix: 'Rs'",
      data: {
        label: "Today's Revenue",
        metricKey: 'today_sales_total',
        color: 'blue',
        href: '/sales',
        icon: 'DollarSign',
        prefix: 'Rs',
      },
    },
    {
      name: 'a saved sales card with no flag',
      data: {
        label: 'This Month Sales',
        metricKey: 'month_sales_total',
        color: 'blue',
        href: '/sales',
        icon: 'DollarSign',
      },
    },
  ])('formats money cards with KWD symbol and 3 decimals for $name', ({ data }) => {
    const { container } = renderCard(data, 1234.5)
    const kwdSymbol = getCurrencySymbol('KWD')

    expect(container.textContent).toContain(kwdSymbol)
    expect(container.textContent).toContain('1,234.500')
    expect(container.textContent).not.toContain('Rs')
  })

  it('uses the company currency and its decimals (SAR)', () => {
    const { container } = renderCard(
      { label: "Today's Revenue", metricKey: 'today_sales_total', color: 'blue', href: '/sales', icon: 'DollarSign', money: true },
      1234.5,
      { ...KWD_COMPANY, currency: 'SAR' },
    )

    expect(container.textContent).toContain(getCurrencySymbol('SAR'))
    expect(container.textContent).toContain('1,234.50')
    expect(container.textContent).not.toContain('1,234.500')
  })

  it('renders non-money prefix unchanged', () => {
    renderCard(
      {
        label: "Today's Sales",
        metricKey: 'today_sales_count',
        color: 'green',
        href: '/sales',
        icon: 'Receipt',
        prefix: '#',
      },
      42
    )

    expect(screen.getByText('#')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
  })
})

describe('NumberCardBlock through the shared formatting layer', () => {
  it('reads the count of a non-money card through the shared layer and not with the default locale of the runtime', () => {
    const runtimeLocale = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(() => '9.999')

    try {
      renderCard(
        {
          label: "Today's Sales",
          metricKey: 'today_sales_count',
          color: 'green',
          href: '/sales',
          icon: 'Receipt',
        },
        1234567,
      )

      expect(screen.getByText('1,234,567')).toBeInTheDocument()
    } finally {
      runtimeLocale.mockRestore()
    }
  })

  it('shows the amount of a money card with the symbol and the decimals of the currency of the company', () => {
    const { container } = renderCard(
      {
        label: "Today's Revenue",
        metricKey: 'today_sales_total',
        color: 'blue',
        href: '/sales',
        icon: 'DollarSign',
        money: true,
      },
      1234.5,
    )

    expect(container.textContent).toContain(getCurrencySymbol('KWD'))
    expect(container.textContent).toContain('1,234.500')
  })
})
