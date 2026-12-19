import { isSupportedCurrency } from '@/lib/money/currencies'
import { compareMoneyExact, roundMoney, toMinor } from '@/lib/money/money'

export function quoteDepositLines<T extends { price: string }>(rows: T[], currency: string) {
  const lines = rows.map(line => ({ ...line, price: roundMoney(line.price, currency) }))
  return { lines, total: lines.reduce((value, line) => value + toMinor(line.price, currency), BigInt(0)) }
}

export type DepositTotals = {
  collected: bigint
  applied: bigint
  refunded: bigint
  credited: bigint
  refundReserved: bigint
}

/**
 * The minor units of an amount of a deposit.
 *
 * The decimals of the currency decide the scale of the result: KWD, BHD and OMR
 * have three, the other currencies of the Gulf have two. An amount that carries
 * the zeros of the money columns ('10.000' for a company whose currency has two
 * decimals) is the amount it looks like, so it is accepted; an amount that
 * carries a fraction the currency does not have ('10.001' in SAR) is refused
 * instead of being rounded away.
 *
 * @param value - The amount as a decimal text
 * @param currency - The currency of the amount
 */
export function depositMinor(value: string, currency: string) {
  if (!isSupportedCurrency(currency)) throw new Error('DEPOSIT_CURRENCY_UNSUPPORTED')
  // The money columns hold three decimals for every currency, so a text of at
  // most three decimals is what the ledger and the gateways hand over.
  const shape = /^[0-9]{1,11}(?:\.[0-9]{1,3})?$/
  if (!shape.test(value)) throw new Error('DEPOSIT_INVALID_AMOUNT')
  if (compareMoneyExact(value, roundMoney(value, currency)) !== 0) throw new Error('DEPOSIT_INVALID_AMOUNT')
  return toMinor(value, currency)
}

/**
 * The minor units of an amount that comes from a `numeric(14, 3)` column.
 *
 * The money columns of the ledger carry three decimals for every currency, so
 * PostgreSQL hands back `10.000` for a company whose currency has two
 * decimals. The zeros that carry no meaning are dropped, and a value that
 * carries a fraction the currency does not have (a third decimal that is not
 * zero) is refused instead of being rounded away.
 *
 * @param value - The amount as the column holds it
 * @param currency - The currency of the amount
 */
export function depositStoredAmount(value: string, currency: string) {
  return depositMinor(value, currency)
}

export function depositBalance(totals: DepositTotals) {
  const { collected, applied, refunded, credited, refundReserved } = totals
  const remaining = collected - applied - refunded - credited
  const free = remaining - refundReserved
  if ([collected, applied, refunded, credited, refundReserved, free].some(amount => amount < BigInt(0))) {
    throw new Error('DEPOSIT_INVALID_BALANCE')
  }
  return { remaining, free }
}

export function requireDepositClaim(balance: ReturnType<typeof depositBalance>, amount: bigint, source?: DepositTotals) {
  if (amount <= BigInt(0) || amount > balance.free || (source && amount > depositBalance(source).free)) {
    throw new Error('DEPOSIT_REMAINING_CAP')
  }
}

export type DepositState = keyof typeof transitions

const transitions = {
  zero: [],
  awaiting: ['zero', 'link_pending', 'unpaid_closed', 'held'],
  link_pending: ['zero', 'awaiting', 'unpaid_closed', 'held'],
  unpaid_closed: [],
  held: ['decision_due', 'refund_due', 'settled'],
  decision_due: ['refund_due', 'settled'],
  refund_due: ['held', 'settled'],
  settled: [],
} satisfies Record<string, string[]>

export function requireDepositTransition(from: DepositState, to: DepositState) {
  const allowed: readonly string[] = transitions[from]
  if (from !== to && !allowed.includes(to)) throw new Error('DEPOSIT_ILLEGAL_STATE')
}
