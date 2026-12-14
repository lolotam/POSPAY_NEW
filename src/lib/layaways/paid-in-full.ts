/**
 * The one rule that says a layaway is paid in full.
 *
 * The layaway has a total, an amount paid and a balance. Three places used to
 * answer "is this layaway paid?" on their own: the route of the creation
 * wrote `active` even when the deposit was the whole total, the route of the
 * payments wrote `fully_paid` when a tenth of a dinar was still due, and the
 * screen of the layaway compared a float with a tolerance of a cent. The three
 * answers could disagree with each other, and a layaway that was paid in full
 * could still be forfeited.
 *
 * The rule is one comparison, on the money of the shared money module: the
 * customer has paid the whole total when the amount paid covers it. Nothing is
 * rounded away and no tolerance is allowed: a layaway that is short of a
 * thousandth of a dinar is not paid in full.
 */

import { compareMoney, subMoney, type MoneyInput } from '@/lib/money'

/**
 * Whether the customer of a layaway has paid the whole total.
 *
 * @param total The total of the layaway.
 * @param paid The amount that was paid so far (the deposit and the payments).
 * @param currency The currency of the tenant: it decides the decimals the
 *   comparison is made at.
 */
export function isLayawayPaidInFull(
  total: MoneyInput,
  paid: MoneyInput,
  currency: string,
): boolean {
  return compareMoney(paid, total, currency) >= 0
}

/**
 * What is left to pay on a layaway: the total minus the amount paid, and
 * never a negative amount. A layaway that is paid in full owes nothing.
 */
export function layawayBalanceDue(
  total: MoneyInput,
  paid: MoneyInput,
  currency: string,
): string {
  const difference = subMoney(total, paid, currency)
  return compareMoney(difference, '0', currency) < 0 ? '0' : difference
}
