import { addMoney, compareMoney, fromMinor, roundMoney, subMoney, sumMoney } from '@/lib/money'

/**
 * The tip of an invoice, read from the invoice itself.
 *
 * The order of a restaurant carries the tip of its invoice: the writer of the
 * invoice stored it on the order in the transaction of the invoice (the POS
 * stores it with the sale, the drawer before the invoice is written). An
 * invoice that was written before that rule existed leaves the order with the
 * default zero of the column, and a tip of zero cannot be told apart from
 * that default zero.
 *
 * The tip of such an invoice is derived from the invoice: the money of the
 * invoice, the parts of that money and the tax that is already inside the
 * prices of its lines. The derivation is trusted only when the money that
 * settled the invoice is the money of the invoice, when nothing else took
 * money off it (a loyalty redemption has no column of its own) and when what
 * is left is bigger than the rounding the currency can express: a leftover of
 * a fils is a rounding of the invoice as much as it is a tip. A case that
 * cannot be trusted is reported for reconciliation instead of being written.
 */

/** Why the tip of an invoice cannot be verified. */
export type InvoiceTipReconciliationReason =
  /** The money that settled the invoice is not the money of the invoice. */
  | 'INVOICE_NOT_SETTLED'
  /** A loyalty redemption took money off the total of the invoice and its value is stored nowhere. */
  | 'LOYALTY_REDEMPTION'
  /** The tax breakdown of the invoice cannot be read: the tax inside its prices is unknown. */
  | 'TAX_BREAKDOWN_UNREADABLE'
  /** The parts of the invoice are worth more than the invoice: the tip would be negative. */
  | 'TIP_NEGATIVE'
  /** The part of the money of the invoice that is neither its lines nor its tax is within the rounding the currency can express: it cannot be told from a rounding of the invoice. */
  | 'TIP_AMBIGUOUS'

/** What an invoice says about its own tip. */
export interface InvoiceTipEvidence {
  /** The total of the invoice: the money it asks for. */
  total: string
  /** The lines of the invoice, before the discount. */
  subtotal: string
  /** The discount of the invoice. */
  discountAmount: string
  /** The tax of the invoice. */
  taxAmount: string
  /** The tax breakdown of the invoice, as it is stored in its JSONB column. */
  taxBreakdown: unknown
  /** A return settles an earlier invoice: it is not the invoice of an order. */
  isReturn: boolean
  /** The status of the invoice. */
  status: string
}

/** What the tip of the invoice of an order is. */
export type InvoiceTipResolution =
  /** The order carries the tip of its invoice: it was written with the invoice. */
  | { kind: 'stored'; tip: string }
  /** The tip of the invoice was lost and was read back from the invoice. */
  | { kind: 'recovered'; tip: string }
  /** The invoice carries no tip. */
  | { kind: 'none'; tip: string }
  /** The tip of the invoice cannot be verified: the order keeps the tip it has. */
  | { kind: 'reconciliation'; tip: string; reason: InvoiceTipReconciliationReason }

/**
 * The tax of an invoice that is already inside the prices of its lines.
 *
 * The breakdown of an invoice is stored as JSON: the amounts are decimal text
 * and every part says whether its tax is inside the price of the line. A
 * breakdown that cannot be read is null: the tax inside the prices of the
 * invoice is then unknown.
 */
export function includedTaxOfInvoice(breakdown: unknown, currency: string): string | null {
  if (breakdown === null || breakdown === undefined) return roundMoney('0', currency)
  if (!Array.isArray(breakdown)) return null

  const included: string[] = []
  for (const part of breakdown) {
    if (typeof part !== 'object' || part === null) return null
    const row = part as Record<string, unknown>
    const amount = row.amount
    if (typeof amount !== 'string' && typeof amount !== 'number') return null
    const includedInPrice = row.includedInPrice
    if (includedInPrice !== undefined && typeof includedInPrice !== 'boolean') return null
    if (includedInPrice === true) included.push(String(amount))
  }

  return roundMoney(sumMoney(included, currency), currency)
}

/**
 * The rounding tolerance of a currency: the smallest amount it can express.
 *
 * The money of an invoice is a sum of rounded parts, so the part of the total
 * of an invoice that is neither its lines nor its tax can be a rounding of the
 * invoice as much as it can be a tip. A difference the currency can express in
 * its smallest unit is that rounding; a tip is bigger than it.
 *
 * The tolerance of KWD is a fils, the tolerance of a currency with two decimals
 * is a cent.
 */
export function roundingToleranceOfCurrency(currency: string): string {
  return fromMinor(BigInt(1), currency)
}

/**
 * The tip of the invoice of an order.
 *
 * The stored tip of the order wins when it is above zero: it was written with
 * the invoice, in the transaction of the invoice. A stored tip of zero cannot
 * be told apart from the default zero of an order that was invoiced before the
 * tip was stored on the order, so the tip of the invoice is derived from the
 * invoice itself.
 *
 * The derivation is the money of the invoice, less its lines, plus its
 * discount, less its tax, plus the tax that is already inside the prices of
 * its lines. The last term is what a tax-inclusive invoice needs: the tax of
 * such an invoice sits inside the subtotal, so it is not a part of the tip.
 *
 * What is left after that is a tip only when the rounding of the currency
 * cannot explain it. The money that settled the invoice proves that the
 * invoice was paid, but the part of that money that is neither the lines nor
 * the tax can still carry the rounding of the invoice, and a rounding of a
 * fils is told from a tip of a fils by nothing: a leftover the currency can
 * express in its smallest unit waits for a person instead of being written.
 */
export function resolveInvoiceTip(input: {
  /** The tip the order carries. */
  storedTip: string
  /** The currency of the company. */
  currency: string
  /** The invoice of the order, when it has one. */
  invoice: InvoiceTipEvidence | null
  /**
   * The money that settled the invoice, when it is known: the part of every
   * receipt that settled it. Null when the invoice carries no payment row.
   */
  settledAmount: string | null
  /** Whether the invoice carries a loyalty redemption. */
  hasLoyaltyRedemption: boolean
}): InvoiceTipResolution {
  const currency = input.currency
  const stored = roundMoney(input.storedTip || '0', currency)
  const invoice = input.invoice

  if (!invoice) return { kind: 'none', tip: stored }

  // A tip above zero was written with the invoice: it is the tip of the invoice.
  if (compareMoney(stored, '0', currency) > 0) return { kind: 'stored', tip: stored }

  // A return settles an earlier invoice and a void invoice is no invoice at
  // all: neither of them says what the tip of the order was.
  if (invoice.isReturn || invoice.status === 'void') return { kind: 'none', tip: stored }

  // The money that settled the invoice must be the money of the invoice.
  // Otherwise the total of the invoice is not the money that was paid for it,
  // and the part of it that is neither the lines nor the tax is not a tip.
  if (
    input.settledAmount === null ||
    compareMoney(input.settledAmount, invoice.total, currency) !== 0
  ) {
    return { kind: 'reconciliation', tip: stored, reason: 'INVOICE_NOT_SETTLED' }
  }

  // A loyalty redemption takes money off the total of the invoice and its
  // value is stored nowhere: the tip cannot be told from it.
  if (input.hasLoyaltyRedemption) {
    return { kind: 'reconciliation', tip: stored, reason: 'LOYALTY_REDEMPTION' }
  }

  // The tax that is already inside the prices of the lines is part of the
  // lines: it is added back, or the tip of a tax-inclusive invoice would come
  // out negative.
  const includedTax = includedTaxOfInvoice(invoice.taxBreakdown, currency)
  if (includedTax === null) {
    return { kind: 'reconciliation', tip: stored, reason: 'TAX_BREAKDOWN_UNREADABLE' }
  }

  const tip = addMoney(
    subMoney(
      addMoney(
        subMoney(invoice.total, invoice.subtotal, currency),
        invoice.discountAmount,
        currency,
      ),
      invoice.taxAmount,
      currency,
    ),
    includedTax,
    currency,
  )

  if (compareMoney(tip, '0', currency) < 0) {
    return { kind: 'reconciliation', tip: stored, reason: 'TIP_NEGATIVE' }
  }
  if (compareMoney(tip, '0', currency) === 0) return { kind: 'none', tip: stored }

  // The residual is a tip only when the rounding of the currency cannot
  // explain it. The money that settled the invoice proves that the invoice
  // was paid, but the part of that money that is neither the lines nor the
  // tax can still be a rounding of the invoice: a leftover that the currency
  // can express in its smallest unit is a rounding as much as it is a tip.
  // It waits for a person instead of being written on the order.
  if (compareMoney(tip, roundingToleranceOfCurrency(currency), currency) <= 0) {
    return { kind: 'reconciliation', tip: stored, reason: 'TIP_AMBIGUOUS' }
  }

  return { kind: 'recovered', tip }
}
