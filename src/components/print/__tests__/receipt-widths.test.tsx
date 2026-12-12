/**
 * The widths of the printed receipt (station 2.7, part 2.7h, task T080).
 *
 * A receipt is printed on a thermal roll of 58 mm, on a thermal roll of 80 mm
 * or on a full page. The amounts of the receipt are grouped at every width,
 * the sign and the fraction of an amount are kept, and a code of a mixed
 * direction keeps its own direction inside an Arabic document.
 */

import type { ReactElement } from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { PrintFormattingProvider } from '@/components/print/print-formatting'
import { capturePrintContext } from '@/lib/print/print-context'
import { ReceiptTemplate } from '@/components/print/templates/ReceiptTemplate'
import { DEFAULT_PRINT_SETTINGS, type PaperSize } from '@/lib/print/types'

/** The context of a printed receipt: the pattern, the clock and the zone of the tenant. */
const CONTEXT = capturePrintContext({
  locale: 'en',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

const ARABIC_CONTEXT = capturePrintContext({
  locale: 'ar',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

/**
 * A sale with the amounts of the edges: the maximum of the sale column, the
 * larger synthetic maximum of the presentation, a negative refund and a
 * trailing zero.
 */
const WIDE_SALE = {
  saleNo: 'SAL-9002',
  status: 'completed',
  createdAt: '2026-12-01T09:30:00.000Z',
  subtotal: '100000000000.000',
  taxAmount: '0.000',
  discountAmount: '0.500',
  total: '99999999999.999',
  paidAmount: '100000000000.000',
  changeAmount: '0.000',
  notes: null,
  customer: { name: 'Al Maha Trading', phone: '+96560001234', email: null },
  items: [
    {
      id: 'i1',
      quantity: 2,
      unitPrice: '99999999999.999',
      totalPrice: '99999999999.999',
      discount: '0.000',
      item: { name: 'Engine oil 5W30', sku: 'OIL-5W30-AB' },
    },
    {
      id: 'i2',
      quantity: 1,
      unitPrice: '9999999999999.999',
      totalPrice: '-1234.500',
      discount: '0.500',
      item: { name: 'Refund of a part', sku: 'PART-9' },
    },
  ],
  payments: [{ id: 'p1', method: 'cash', amount: '100000000000.000', reference: null }],
  cashier: { name: 'Nadia' },
}

/** A receipt on one of the three widths, inside a captured context. */
function renderReceipt(
  paperSize: PaperSize,
  ui: ReactElement,
  context = CONTEXT,
  locale: 'en' | 'ar' = 'en'
) {
  return renderWithIntl(
    <PrintFormattingProvider value={context}>{ui}</PrintFormattingProvider>,
    { locale }
  )
}

const WIDTHS: PaperSize[] = ['thermal_58mm', 'thermal_80mm', 'a4']

describe('the widths of the printed receipt (station 2.7h)', () => {
  it.each(WIDTHS)('groups the amounts of the %s receipt', (paperSize) => {
    renderReceipt(
      paperSize,
      <ReceiptTemplate
        sale={WIDE_SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }}
        businessName="Smart POS"
      />
    )

    // The maximum of the sale column (numeric(14,3)) and the larger synthetic
    // maximum of the presentation (numeric(16,3)).
    expect(screen.getAllByText(/99,999,999,999\.999/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/9,999,999,999,999\.999/).length).toBeGreaterThan(0)
  })

  it.each(WIDTHS)('keeps the sign of a refund on the %s receipt', (paperSize) => {
    renderReceipt(
      paperSize,
      <ReceiptTemplate
        sale={WIDE_SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }}
        businessName="Smart POS"
      />
    )

    expect(screen.getByText(/-1,234\.500/)).toBeInTheDocument()
  })

  it.each(WIDTHS)('keeps the trailing zeros of an amount on the %s receipt', (paperSize) => {
    renderReceipt(
      paperSize,
      <ReceiptTemplate
        sale={WIDE_SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }}
        businessName="Smart POS"
      />
    )

    // The discount of the second line keeps its third decimal.
    expect(screen.getAllByText(/0\.500/).length).toBeGreaterThan(0)
  })

  it('keeps the direction of a mixed code in an Arabic receipt', () => {
    const { container } = renderReceipt(
      'a4',
      <ReceiptTemplate
        sale={WIDE_SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
        businessName="Smart POS"
      />,
      ARABIC_CONTEXT,
      'ar'
    )

    const code = container.querySelector('bdi')
    expect(code).not.toBeNull()
    expect(code?.textContent).toContain('OIL-5W30-AB')
  })
})
