import { includedTaxOfInvoice, resolveInvoiceTip } from '@/lib/sales/invoice-tip'

/**
 * The tip of an invoice, read from the invoice itself.
 *
 * The arithmetic is exact: the currency of the company decides the decimals of
 * every amount, and the fils (the third decimal of KWD) are never rounded
 * away on the way.
 */
const CURRENCY = 'KWD'

const noBreakdown = null

describe('the tip of an invoice', () => {
  it('keeps the tip the order already carries', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.501',
      currency: CURRENCY,
      invoice: {
        total: '10.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.501',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'stored', tip: '0.501' })
  })

  it('derives the tip of an invoice whose tax sits on top of its lines', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.501',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'recovered', tip: '0.501' })
  })

  it('derives the tip of an invoice whose tax is inside the price of its lines', () => {
    // The lines are worth 10.500 with 0.500 of tax inside them, and the guest
    // tipped 0.501: the invoice asks for 11.001.
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '11.001',
        subtotal: '10.500',
        discountAmount: '0.000',
        taxAmount: '0.500',
        taxBreakdown: [{ taxName: 'VAT', rate: 5, amount: '0.500', accountId: null, includedInPrice: true }],
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '11.001',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'recovered', tip: '0.501' })
  })

  it('derives the tip of an invoice with a discount', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '8.501',
        subtotal: '10.000',
        discountAmount: '2.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '8.501',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'recovered', tip: '0.501' })
  })

  it('reads no tip out of an invoice that carries none', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.000',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.000',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'none', tip: '0.000' })
  })

  it('refuses a residual that the currency can explain as a rounding of the invoice', () => {
    // The invoice asks for one fils above its lines, and the money that settled
    // it is the money of the invoice: the part of the total that is neither the
    // lines nor the tax is a fils. A fils is the rounding the currency can
    // express, so the residual is a rounding of the invoice as much as it is a
    // tip: it is not written, it waits for a person.
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.001',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.001',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({
      kind: 'reconciliation',
      tip: '0.000',
      reason: 'TIP_AMBIGUOUS',
    })
  })

  it('reads a residual that is bigger than the rounding of the currency', () => {
    // Two fils are more than the rounding the currency can hide: the residual
    // of this invoice is a tip and not a rounding.
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.002',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.002',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({ kind: 'recovered', tip: '0.002' })
  })

  it('refuses an invoice whose money did not settle it', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: null,
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({
      kind: 'reconciliation',
      tip: '0.000',
      reason: 'INVOICE_NOT_SETTLED',
    })
  })

  it('refuses an invoice whose money is not the money of the invoice', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'partial',
      },
      settledAmount: '5.000',
      hasLoyaltyRedemption: false,
    })

    expect(resolution.kind).toBe('reconciliation')
  })

  it('refuses an invoice that carries a loyalty redemption', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '9.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '9.501',
      hasLoyaltyRedemption: true,
    })

    expect(resolution).toEqual({
      kind: 'reconciliation',
      tip: '0.000',
      reason: 'LOYALTY_REDEMPTION',
    })
  })

  it('refuses a breakdown it cannot read', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '10.501',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: { amount: '0.500' },
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '10.501',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({
      kind: 'reconciliation',
      tip: '0.000',
      reason: 'TAX_BREAKDOWN_UNREADABLE',
    })
  })

  it('refuses a tip that would be negative', () => {
    const resolution = resolveInvoiceTip({
      storedTip: '0.000',
      currency: CURRENCY,
      invoice: {
        total: '9.000',
        subtotal: '10.000',
        discountAmount: '0.000',
        taxAmount: '0.000',
        taxBreakdown: noBreakdown,
        isReturn: false,
        status: 'completed',
      },
      settledAmount: '9.000',
      hasLoyaltyRedemption: false,
    })

    expect(resolution).toEqual({
      kind: 'reconciliation',
      tip: '0.000',
      reason: 'TIP_NEGATIVE',
    })
  })

  it('says nothing about a return or a void invoice', () => {
    for (const invoice of [
      { isReturn: true, status: 'completed' },
      { isReturn: false, status: 'void' },
    ]) {
      const resolution = resolveInvoiceTip({
        storedTip: '0.000',
        currency: CURRENCY,
        invoice: {
          total: '10.501',
          subtotal: '10.000',
          discountAmount: '0.000',
          taxAmount: '0.000',
          taxBreakdown: noBreakdown,
          isReturn: invoice.isReturn,
          status: invoice.status,
        },
        settledAmount: '10.501',
        hasLoyaltyRedemption: false,
      })

      expect(resolution).toEqual({ kind: 'none', tip: '0.000' })
    }
  })

  it('reads the tax that is inside the prices of the lines', () => {
    expect(includedTaxOfInvoice(noBreakdown, CURRENCY)).toBe('0.000')
    expect(
      includedTaxOfInvoice(
        [
          { taxName: 'VAT', rate: 5, amount: '0.500', accountId: null, includedInPrice: true },
          { taxName: 'VAT', rate: 5, amount: '0.250', accountId: null, includedInPrice: false },
        ],
        CURRENCY,
      ),
    ).toBe('0.500')
    expect(includedTaxOfInvoice({ amount: '0.500' }, CURRENCY)).toBeNull()
  })
})
