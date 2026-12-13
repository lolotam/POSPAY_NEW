import { roundMoney } from '@/lib/money'

/**
 * The tip of an invoice, read from the invoice itself.
 *
 * An invoice records the tip it charged in its own column, and the writer of
 * the invoice writes it in the transaction of the invoice. An invoice that was
 * written before that rule existed records no tip, and nothing about its money
 * can replace it: the part of its total that is neither its lines nor its tax
 * is a rounding of the invoice as much as it is a tip, a loyalty redemption
 * takes money off the total and its value is stored nowhere, and the money that
 * settled the invoice proves nothing about what the guest tipped.
 *
 * The tip of an order is the tip of its invoice. An invoice that records no
 * tip is reported for reconciliation instead of being read out of the money of
 * the invoice, and the tip of the order is not written at all.
 */

/** Why the tip of an invoice cannot be verified. */
export type InvoiceTipReconciliationReason =
  /** The invoice records no tip of its own: it was written before the rule existed. */
  | 'TIP_NOT_RECORDED'

/** What an invoice says about its own tip. */
export interface InvoiceTipEvidence {
  /** The tip the invoice records: null when the invoice records no tip. */
  tip: string | null
  /** A return settles an earlier invoice: it is not the invoice of an order. */
  isReturn: boolean
  /** The status of the invoice. */
  status: string
}

/** What the tip of the invoice of an order is. */
export type InvoiceTipResolution =
  /** The invoice records its own tip: that is the tip of the order. */
  | { kind: 'recorded'; tip: string }
  /** The invoice says nothing about a tip. */
  | { kind: 'none' }
  /** The tip of the invoice cannot be verified: it waits for a person. */
  | { kind: 'reconciliation'; reason: InvoiceTipReconciliationReason }

/**
 * The tip of the invoice of an order.
 *
 * The tip of an invoice is the tip the invoice records, and nothing else:
 * the money of the invoice is never read as a tip, and the tip the order
 * carries is never trusted on its own (an order that was invoiced before the
 * tip was stored on it keeps a tip of its own that the invoice knows
 * nothing about).
 *
 * An invoice that records no tip is reported for reconciliation: the tip of
 * the order is not written, and a person decides what it was.
 */
export function resolveInvoiceTip(input: {
  /** The currency of the company. */
  currency: string
  /** The invoice of the order, when it has one. */
  invoice: InvoiceTipEvidence | null
}): InvoiceTipResolution {
  const currency = input.currency
  const invoice = input.invoice

  // No invoice: there is nothing to read a tip from.
  if (!invoice) return { kind: 'none' }

  // A return settles an earlier invoice and a void invoice is no invoice at
  // all: neither of them says what the tip of the order was.
  if (invoice.isReturn || invoice.status === 'void') return { kind: 'none' }

  // The invoice records its own tip: that is the tip of the order.
  if (invoice.tip !== null && invoice.tip !== undefined) {
    return { kind: 'recorded', tip: roundMoney(invoice.tip, currency) }
  }

  // The invoice records no tip: it was written before the rule existed, and
  // its money cannot replace the tip it does not carry.
  return { kind: 'reconciliation', reason: 'TIP_NOT_RECORDED' }
}
