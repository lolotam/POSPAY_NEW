import { resolveInvoiceTip } from '@/lib/sales/invoice-tip'

/**
 * The tip of an invoice, read from the invoice itself.
 *
 * The tip of an invoice is the tip the invoice records, and nothing else: the
 * money of an invoice is never read as a tip, and an invoice that records no
 * tip waits for a person.
 */
const CURRENCY = 'KWD'

describe('the tip of an invoice', () => {
  it('uses the tip the invoice records', () => {
    const resolution = resolveInvoiceTip({
      currency: CURRENCY,
      invoice: {
        tip: '0.500',
        isReturn: false,
        status: 'completed',
      },
    })

    expect(resolution).toEqual({ kind: 'recorded', tip: '0.500' })
  })

  it('uses the zero the invoice records: a tip of nothing is a tip', () => {
    const resolution = resolveInvoiceTip({
      currency: CURRENCY,
      invoice: {
        tip: '0.000',
        isReturn: false,
        status: 'completed',
      },
    })

    expect(resolution).toEqual({ kind: 'recorded', tip: '0.000' })
  })

  it('refuses an invoice that records no tip', () => {
    // The invoice was written before the rule existed: it records no tip, and
    // nothing about its money can replace it.
    const resolution = resolveInvoiceTip({
      currency: CURRENCY,
      invoice: {
        tip: null,
        isReturn: false,
        status: 'completed',
      },
    })

    expect(resolution).toEqual({ kind: 'reconciliation', reason: 'TIP_NOT_RECORDED' })
  })

  it('says nothing about a return or a void invoice', () => {
    for (const invoice of [
      { isReturn: true, status: 'completed' },
      { isReturn: false, status: 'void' },
    ]) {
      const resolution = resolveInvoiceTip({
        currency: CURRENCY,
        invoice: {
          tip: '0.500',
          isReturn: invoice.isReturn,
          status: invoice.status,
        },
      })

      expect(resolution).toEqual({ kind: 'none' })
    }
  })

  it('says nothing when the order has no invoice', () => {
    const resolution = resolveInvoiceTip({
      currency: CURRENCY,
      invoice: null,
    })

    expect(resolution).toEqual({ kind: 'none' })
  })
})
