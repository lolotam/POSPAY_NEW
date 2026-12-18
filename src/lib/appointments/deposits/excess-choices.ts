/**
 * The ways the excess of a deposit may leave the salon.
 *
 * The till never guesses how the money of the customer leaves the salon: the
 * cashier chooses, and the server checks the choice against the money that is
 * really left.
 *
 * The money that is left after the bill of the sale was paid with the deposit
 * is the money of the receipts that the bill did not touch. A receipt of a
 * payment link may be paid back to the link (a bank transfer or a WAMD
 * transfer), a receipt of the drawer may only be paid in cash or become the
 * store credit of the customer.
 *
 * The module is PURE on purpose: the server and the screen run the SAME
 * function over the SAME numbers, so the ways the screen offers and the ways
 * the server accepts are the same (station 4.11).
 */

import { toMinor } from '@/lib/money/money'
import type { ExcessMethod } from './checkout-plan'
import { depositLeftovers } from './liability'

/** One receipt of a deposit, as the screen of the point of sale knows it. */
export type DepositChoiceSource = {
  /** The way the money came in: 'online' for a receipt of a payment link. */
  method: string | null
  /** The money of the receipt that may still be spent, at the decimals of the currency. */
  spendable: string
}

export type DepositExcessChoicesInput = {
  /** The receipts of the deposit, in the order they were written. */
  sources: readonly DepositChoiceSource[]
  /** The money of the deposit the bill of the sale took, at the decimals of the currency. */
  applied: string
  /** The currency of the deposit. */
  currency: string
  /** The person may pay the excess out of the branch at all. */
  payoutAllowed: boolean
  /** The ways the company may pay the excess out at all. */
  allowed: readonly ExcessMethod[]
}

/**
 * The ways the excess of the deposit may be paid out, for the money that is
 * really left after the bill of the sale.
 *
 * The money that is left is the money of the receipts the bill did not touch
 * (the shared `depositLeftovers`): a receipt of a payment link that is left
 * opens the bank transfer and the WAMD transfer, and the cashier always has
 * the cash and the store credit of the customer.
 *
 * @param input - The receipts of the deposit, the money the sale took and the
 *   rights of the company
 */
export function depositExcessChoices(input: DepositExcessChoicesInput): ExcessMethod[] {
  if (!input.payoutAllowed) return []
  const applied = toMinor(input.applied, input.currency)
  const leftovers = depositLeftovers(
    input.sources.map(source => ({
      spendable: toMinor(source.spendable, input.currency),
      event: { method: source.method },
    })),
    applied,
  )
  const choices: ExcessMethod[] = []
  if (input.allowed.includes('cash')) choices.push('cash')
  if (input.allowed.includes('credit')) choices.push('credit')
  if (leftovers.some(part => part.source.event.method === 'online')) {
    if (input.allowed.includes('bank_transfer')) choices.push('bank_transfer')
    if (input.allowed.includes('wamd')) choices.push('wamd')
  }
  return choices
}
