/**
 * The tenders of a sale (station 3.4).
 *
 * One sale can be paid with several tenders: cash, card, KNET, bank transfer and
 * gift cards. The cashier builds a list of them, the server checks it and turns
 * it into a plan: what each tender is, what the cashier handed over in cash,
 * how much change is given back and which method the sale carries.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`. No
 * amount is ever carried as a JS float, so a third decimal of a Kuwaiti dinar
 * survives the trip from the screen to the ledger.
 */

import {
  addMoney,
  allocate,
  compareMoney,
  mulDivMoney,
  parseMoneyInput,
  roundMoney,
  subMoney,
  sumMoney,
} from '@/lib/money'

/**
 * The methods that carry money the customer hands over now. A tender of one of
 * them is money that is in the drawer, in the card terminal or on the bank
 * account of the company.
 */
export const MONEY_TENDER_METHODS = ['cash', 'card', 'knet', 'bank_transfer', 'gift_card'] as const

export type MoneyTenderMethod = (typeof MONEY_TENDER_METHODS)[number]

/**
 * The method that puts the sale on the account of a customer: nothing is paid
 * now, the amount is owed. It is the only tender that is not money.
 */
export const ON_ACCOUNT_TENDER_METHOD = 'credit'

/** Whether a method is a tender that carries money. */
export function isMoneyTenderMethod(method: string): boolean {
  return (MONEY_TENDER_METHODS as readonly string[]).includes(method)
}

/** One tender of the request body. */
export interface TenderInput {
  method: string
  /** The amount as it was written: a decimal text or a number. */
  amount: string | number
  reference?: string
  giftCardId?: string | null
}

/** One tender after the server has read it. */
export interface Tender {
  method: string
  /** The amount at the decimals of the currency. */
  amount: string
  reference?: string
  giftCardId?: string | null
}

/** The plan of a list of tenders against the total of a sale. */
export interface TenderPlan {
  /** Every tender, in the order the cashier gave them. */
  tenders: Tender[]
  /** The tenders that carry money, in the same order. */
  moneyTenders: Tender[]
  /** The tenders that put the sale on the account of a customer. */
  onAccountTenders: Tender[]
  /** The sum of the money tenders. */
  moneyTotal: string
  /** The sum of the on-account tenders. */
  onAccountTotal: string
  /** The cash the cashier handed over. */
  cashTendered: string
  /** The change that is given back. It comes out of the cash only. */
  change: string
  /** The method of the largest tender: the method the sale carries. */
  largestMethod: string
  /** The amount of the money that settles the sale (the money without the change). */
  netMoneyReceived: string
}

/** Why a list of tenders was refused. */
export interface TenderError {
  /** The code of the refusal, for the client and the logs. */
  code: string
  /** The message of the refusal. */
  message: string
}

/** The answer of the planner: a plan, or the reason there is none. */
export type TenderPlanResult =
  | { ok: true; plan: TenderPlan }
  | { ok: false; error: TenderError }

/** Coverage only. The writer must still lock and authorize each funding source. */
export function planSplitTenders(
  input: Parameters<typeof planTenders>[0] & { customerId: string | null },
  operation: 'issue' | 'later',
): TenderPlanResult {
  const reject = (code: string): TenderPlanResult => ({ ok: false, error: { code, message: code } })
  if (input.tenders.length > 20) return reject('SPLIT_TENDER_LIMIT')
  const permitted = new Set(['cash', 'card', 'knet', 'bank_transfer'])
  if (operation === 'issue') {
    permitted.add('gift_card')
    permitted.add(ON_ACCOUNT_TENDER_METHOD)
  }
  for (const leg of input.tenders) {
    if (!permitted.has(leg.method)) return reject('SPLIT_UNSUPPORTED_TENDER')
    if (leg.method === 'credit' && !input.customerId) return reject('SPLIT_CUSTOMER_REQUIRED')
    if ((leg.method === 'gift_card') !== Boolean(leg.giftCardId)) return reject('SPLIT_INVALID_CARD')
  }
  for (const value of [input.total, input.creditUsed, ...input.tenders.map(t => t.amount)]) {
    if (typeof value !== 'string' || !parseMoneyInput(value.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1'), input.currency).ok ||
      compareMoney(value, '0', input.currency) < 0) return reject('SPLIT_INVALID_AMOUNT')
  }
  if (!input.customerId && compareMoney(input.creditUsed, '0', input.currency) > 0) return reject('SPLIT_CUSTOMER_REQUIRED')
  const plan=planTenders(input)
  if(plan.ok||plan.error.code!=='TENDERS_DO_NOT_COVER'||operation!=='issue'||!input.customerId||
    input.tenders.some(t=>t.method===ON_ACCOUNT_TENDER_METHOD)||input.tenders.length>=20)return plan
  // The unpaid portion of an identified customer's partial collection is
  // a receivable. Reuse the ordinary planner and credit-limit admission.
  const amount=subMoney(input.total,sumMoney([input.creditUsed,...input.tenders.map(t=>t.amount)],input.currency),input.currency)
  return planTenders({...input,tenders:[...input.tenders,{method:ON_ACCOUNT_TENDER_METHOD,amount}]})
}

/**
 * Reads a list of tenders and plans them against the total of a sale.
 *
 * The rules of the plan (station 3.4, items 1 and 2):
 * - every amount is positive and fits the decimals of the currency;
 * - the card, KNET and gift card tenders together never exceed the amount that
 *   is due: only the cash may be handed over too much;
 * - the tenders cover the amount that is due, unless a tender puts the sale on
 *   the account of a customer;
 * - the excess is the change, and it comes out of the cash only.
 *
 * `creditUsed` is the store credit of a customer that is applied to this sale:
 * it covers its part of the total first, so the tenders only owe the rest.
 */
export function planTenders(input: {
  tenders: readonly TenderInput[]
  /** The total of the sale. */
  total: string
  /** The store credit of the customer that is applied to the sale. */
  creditUsed: string
  currency: string
}): TenderPlanResult {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const tenders: Tender[] = []
  for (const [index, tender] of input.tenders.entries()) {
    const amount = roundMoney(tender.amount, currency)
    if (compareMoney(amount, zero, currency) <= 0) {
      return {
        ok: false,
        error: {
          code: 'TENDER_AMOUNT_NOT_POSITIVE',
          message: `Tender ${index + 1} must be greater than zero`,
        },
      }
    }
    tenders.push({
      method: tender.method,
      amount,
      reference: tender.reference,
      giftCardId: tender.giftCardId,
    })
  }

  const moneyTenders = tenders.filter((tender) => isMoneyTenderMethod(tender.method))
  const onAccountTenders = tenders.filter((tender) => tender.method === ON_ACCOUNT_TENDER_METHOD)

  const moneyTotal = sumMoney(moneyTenders.map((tender) => tender.amount), currency)
  const onAccountTotal = sumMoney(onAccountTenders.map((tender) => tender.amount), currency)
  const cashTendered = sumMoney(
    moneyTenders.filter((tender) => tender.method === 'cash').map((tender) => tender.amount),
    currency,
  )
  const nonCashTotal = sumMoney(
    moneyTenders.filter((tender) => tender.method !== 'cash').map((tender) => tender.amount),
    currency,
  )

  // The amount the tenders still owe after the store credit and the part on
  // the account have been taken off the total.
  const dueText = subMoney(
    subMoney(input.total, input.creditUsed, currency),
    onAccountTotal,
    currency,
  )

  if (compareMoney(dueText, zero, currency) < 0) {
    return {
      ok: false,
      error: {
        code: 'TENDERS_EXCEED_TOTAL',
        message: 'The tenders exceed the amount of the sale',
      },
    }
  }

  // Only the cash may be handed over too much: the card, the KNET and the gift
  // card tenders together may never exceed the amount that is due.
  if (compareMoney(nonCashTotal, dueText, currency) > 0) {
    return {
      ok: false,
      error: {
        code: 'TENDER_OVER_TENDER',
        message: 'Card, KNET and gift card payments cannot exceed the amount due',
      },
    }
  }

  // The tenders must cover what is due.
  if (compareMoney(moneyTotal, dueText, currency) < 0) {
    return {
      ok: false,
      error: {
        code: 'TENDERS_DO_NOT_COVER',
        message: 'The payments do not cover the amount due',
      },
    }
  }

  // The change is the excess of the money over what was due, and it comes out
  // of the cash only.
  const change = subMoney(moneyTotal, dueText, currency)

  // A sale that is put on the account of a customer cannot give change: the
  // money of the drawer would be more than the sale was worth, and every
  // engine that reads the payment rows of a sale (the drawer of the shift,
  // the refundable tenders of a return) would read the difference as money
  // that was never kept. The tender that puts the sale on the account is
  // money that was not paid, so the tenders of the sale have to add up to
  // exactly what is due.
  if (
    compareMoney(change, zero, currency) > 0 &&
    compareMoney(onAccountTotal, zero, currency) > 0
  ) {
    return {
      ok: false,
      error: {
        code: 'CHANGE_WITH_ON_ACCOUNT',
        message: 'A sale that is put on the account of a customer cannot give change',
      },
    }
  }

  if (compareMoney(change, cashTendered, currency) > 0) {
    return {
      ok: false,
      error: {
        code: 'CHANGE_EXCEEDS_CASH',
        message: 'The change is larger than the cash that was handed over',
      },
    }
  }

  // The method of the largest tender is the method the sale carries. The
  // reports do not rely on it: they read the payment rows.
  let largestMethod = tenders[0]?.method ?? 'cash'
  let largestAmount = zero
  for (const tender of tenders) {
    if (compareMoney(tender.amount, largestAmount, currency) > 0) {
      largestAmount = tender.amount
      largestMethod = tender.method
    }
  }

  return {
    ok: true,
    plan: {
      tenders,
      moneyTenders,
      onAccountTenders,
      moneyTotal,
      onAccountTotal,
      cashTendered,
      change,
      largestMethod,
      netMoneyReceived: subMoney(moneyTotal, change, currency),
    },
  }
}

/**
 * Takes an amount off a list of tenders, in the order of the tenders.
 *
 * The money of the items that are gift cards is paid by the tenders of the
 * sale, so it is taken off them before they are posted. A tender never goes
 * below zero.
 */
export function subtractFromTenders(
  tenders: readonly { method: string; amount: string }[],
  amount: string,
  currency: string,
): { method: string; amount: string }[] {
  const zero = roundMoney('0', currency)
  let left = amount

  return tenders.map((tender) => {
    if (compareMoney(left, zero, currency) <= 0) {
      return { method: tender.method, amount: tender.amount }
    }
    const taken = compareMoney(tender.amount, left, currency) < 0 ? tender.amount : left
    left = subMoney(left, taken, currency)
    return { method: tender.method, amount: subMoney(tender.amount, taken, currency) }
  })
}

/**
 * One channel of a refund: the method and the amount of the original tender.
 */
export interface RefundChannel {
  method: string
  /** The net amount of the original tender: the cash without its change. */
  amount: string
}

/**
 * Splits a refund across the channels of the original tenders, in proportion to
 * what each of them paid (station 3.4, decision D3).
 *
 * Every share is rounded to the decimals of the currency, and the rounding
 * remainder goes to the last channel: the shares therefore add up exactly to
 * the amount of the refund.
 *
 * The remainder may not break the cap of the last channel: a share is never
 * more than what is left of the tender it belongs to, or a refund would pay
 * back more than the customer handed over. When the remainder would turn
 * negative (more tenders than the amount of the refund has decimals) or would
 * pass the cap of the last channel, the amount is split with the
 * largest-remainder method of the money module, which spreads the remainder
 * over the channels that still have room for it and never loses a decimal.
 */
export function splitRefundByTender(
  refundAmount: string,
  channels: readonly RefundChannel[],
  currency: string,
): { method: string; amount: string }[] {
  const zero = roundMoney('0', currency)
  const positive = channels.filter((channel) => compareMoney(channel.amount, zero, currency) > 0)
  if (positive.length === 0) return []

  const total = sumMoney(positive.map((channel) => channel.amount), currency)
  if (compareMoney(total, zero, currency) <= 0) return []

  // The share of every channel but the last, each rounded on its own.
  const shares: string[] = []
  for (const channel of positive.slice(0, -1)) {
    shares.push(mulDivMoney(refundAmount, channel.amount, total, currency))
  }

  const lastIndex = positive.length - 1
  const sumOfOthers = sumMoney(shares, currency)
  const lastShare = subMoney(refundAmount, sumOfOthers, currency)
  const lastCap = positive[lastIndex].amount

  // The remainder of the rounding must stay inside the cap of the last
  // channel: a share is never more than what is left of the tender it belongs
  // to. When the remainder breaks that rule (or would turn the share
  // negative), the amount is split with the largest-remainder method instead,
  // which spreads the remainder over the channels that have room for it.
  if (compareMoney(lastShare, zero, currency) < 0 || compareMoney(lastShare, lastCap, currency) > 0) {
    const parts = allocate(refundAmount, positive.map((channel) => channel.amount), currency)
    return dropZeroShares(
      positive.map((channel, index) => ({ method: channel.method, amount: parts[index] })),
      currency,
    )
  }

  shares.push(lastShare)
  return dropZeroShares(
    positive.map((channel, index) => ({ method: channel.method, amount: shares[index] })),
    currency,
  )
}

/**
 * Drops the shares that carry no money.
 *
 * A share of zero is the rounding of a share that is too small to be paid:
 * the cashier sees no tender for it, so the prefill does not carry it
 * either. The sum of the shares that are left is the amount of the refund:
 * the share that was dropped was zero.
 */
function dropZeroShares(
  shares: { method: string; amount: string }[],
  currency: string,
): { method: string; amount: string }[] {
  const zero = roundMoney('0', currency)
  return shares.filter((share) => compareMoney(share.amount, zero, currency) !== 0)
}


/**
 * One tender of the original sale, seen from a return.
 *
 * The amount is the net amount of the tender: the cash without its change.
 * The refunded amount is what was already paid back on this method, and the
 * refundable amount is what is left.
 */
export interface RefundableTender {
  method: string
  /** The net amount of the original tender: the cash without its change. */
  amount: string
  /** The amount that was refunded on this method already. */
  refunded: string
  /** What is left to refund on this method. */
  refundable: string
}

/** One share of a refund: the method and the amount the cashier chose. */
export interface RefundShareInput {
  method: string
  amount: string
}

/**
 * Reads the payment rows of the original sale and says what can still be
 * refunded on every method (station 3.4, decision D3).
 *
 * The rules are the rules of the shift engine:
 * - a voided row is not a payment of the sale any more;
 * - the change of the sale comes out of the cash, so the cash is refunded
 *   without its change;
 * - the overpayment that was credited to the credit of the customer is not
 *   money of the drawer, so it is not refunded either;
 * - what was refunded already on a method is not refundable any more.
 *
 * Only the tenders that carry money are channels (station 3.4, decision D4):
 * the store credit of a customer and a payment that was made on the page of
 * a provider are not money of the drawer, so they are never paid back as
 * money. What is not money is settled by the plan of the return.
 *
 * When the rows of the sale do not add up (the change is larger than the cash
 * that was handed over), the sale is inconsistent and the return is refused.
 */
export function computeRefundableTenders(input: {
  /** The payment rows of the original sale. */
  rows: readonly {
    method: string
    amount: string
    /** The part of the receipt that settled the invoice (station 3.4, fix round 7). */
    appliedAmount?: string | null
    voidedAt?: Date | string | null
  }[]
  /** The total of the original sale. */
  saleTotal: string
  /** The overpayment of the sale that was credited to the customer. */
  creditedOverpayment: string
  /** The refunds that were already made against the original sale. */
  refundedByMethod: readonly RefundShareInput[]
  currency: string
}): { ok: true; tenders: RefundableTender[]; change: string } | { ok: false; error: TenderError } {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const computed = computeTenderChannels(input)
  if (!computed.ok) return computed

  const refundedByMethod = new Map<string, string>()
  for (const refunded of input.refundedByMethod) {
    refundedByMethod.set(
      refunded.method,
      addMoney(refundedByMethod.get(refunded.method) ?? zero, refunded.amount, currency),
    )
  }

  const tenders: RefundableTender[] = []
  for (const channel of computed.channels) {
    const amount = channel.amount
    if (compareMoney(amount, zero, currency) <= 0) continue
    const refunded = refundedByMethod.get(channel.method) ?? zero
    const left = subMoney(amount, refunded, currency)
    const refundable = compareMoney(left, zero, currency) > 0 ? left : zero
    tenders.push({ method: channel.method, amount, refunded, refundable })
  }

  return { ok: true, tenders, change: computed.change }
}

/**
 * The tenders of the original sale that carry money, and the change of the
 * sale (station 3.4).
 *
 * The channels are the tenders of the sale as the money of the drawer sees
 * them: several payment rows of the same method are one channel, the change
 * comes out of the cash, and only the tenders that carry money are channels
 * (station 3.4, decision D4).
 *
 * The order of the channels is the order of the payment rows: the order the
 * cashier gave the tenders in. A refund that goes to the store credit of the
 * customer takes the money of the channels in that order.
 */
export function computeTenderChannels(input: {
  /** The payment rows of the original sale. */
  rows: readonly {
    method: string
    amount: string
    /** The part of the receipt that settled the invoice (station 3.4, fix round 7). */
    appliedAmount?: string | null
    voidedAt?: Date | string | null
  }[]
  /** The total of the original sale. */
  saleTotal: string
  /** The overpayment of the sale that was credited to the customer. */
  creditedOverpayment: string
  currency: string
}): { ok: true; channels: { method: string; amount: string }[]; change: string } | { ok: false; error: TenderError } {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const activeRows = input.rows.filter((row) => !row.voidedAt)

  // The change is what the tenders hold above the total of the sale, without
  // the overpayment that was credited to the customer.
  const rowsTotal = sumMoney(activeRows.map((row) => row.amount), currency)
  const rawChange = subMoney(
    subMoney(rowsTotal, input.saleTotal, currency),
    input.creditedOverpayment,
    currency,
  )
  const change = compareMoney(rawChange, zero, currency) > 0 ? rawChange : zero

  const channelOrder: string[] = []
  const channelAmounts = new Map<string, string>()
  // What every tender settled of the invoice. A receipt that was credited to
  // the customer or that gave change back carries the whole amount it was
  // handed over, but only the share that settled the invoice is money of the
  // drawer that can be paid back (station 3.4, fix round 7).
  const channelApplied = new Map<string, string>()
  for (const row of activeRows) {
    if (!isMoneyTenderMethod(row.method)) continue
    if (!channelAmounts.has(row.method)) {
      channelOrder.push(row.method)
      channelAmounts.set(row.method, zero)
      channelApplied.set(row.method, zero)
    }
    channelAmounts.set(
      row.method,
      addMoney(channelAmounts.get(row.method)!, row.amount, currency),
    )
    channelApplied.set(
      row.method,
      addMoney(
        channelApplied.get(row.method)!,
        row.appliedAmount ?? row.amount,
        currency,
      ),
    )
  }

  const cashTotal = channelAmounts.get('cash') ?? zero
  if (compareMoney(change, cashTotal, currency) > 0) {
    return {
      ok: false,
      error: {
        code: 'SALE_PAYMENTS_INCONSISTENT',
        message: 'The payments of the original sale do not add up',
      },
    }
  }
  if (compareMoney(change, zero, currency) > 0) {
    channelAmounts.set('cash', subMoney(cashTotal, change, currency))
  }
  // A tender never carries more than it settled: the part of a receipt that
  // was credited to the customer is not money that can be paid back.
  for (const method of channelOrder) {
    const gross = channelAmounts.get(method)!
    const applied = channelApplied.get(method)!
    if (compareMoney(gross, applied, currency) > 0) {
      channelAmounts.set(method, applied)
    }
  }

  return {
    ok: true,
    channels: channelOrder.map((method) => ({
      method,
      amount: channelAmounts.get(method)!,
    })),
    change,
  }
}

/**
 * One payment row of a sale, as the money of a refund reads it.
 */
export interface SalePaymentRow {
  method: string
  amount: string
  /**
   * The part of the receipt that settled the invoice (station 3.4, fix
   * round 7). A row that was written before the column existed settles the
   * invoice with its whole amount.
   */
  appliedAmount?: string | null
  voidedAt?: Date | string | null
}

/**
 * The payment rows of a sale, with the fallback of the header of the sale.
 *
 * A sale that was paid without a tender list can carry no payment row at
 * all. The engine of the shift then reads the money of such a sale from the
 * header of the sale (the method and the amount that was paid), and the
 * refund of such a sale is paid back the same way.
 *
 * Every path that reads the money of a sale for a refund runs this function:
 * the plan of the refund and the consumption of the refunds that were already
 * made against the sale. The two paths therefore read the very same tenders,
 * and a refund that was already paid back is never paid back a second time.
 */
export function saleRefundRows(input: {
  /** The payment rows of the sale. */
  rows: readonly SalePaymentRow[]
  /** The method the sale carries: the method of its largest tender. */
  headerPaymentMethod?: string
  /** The amount that was paid on the sale, as the header of the sale carries it. */
  headerPaidAmount?: string
  /**
   * The part of the header of the sale that no payment row carries: the
   * money the customer paid before the tenders existed.
   *
   * It is a tender of the sale like any other. Without it a return of a
   * legacy sale would pay back less than the customer handed over, and the
   * rest of it would go to the store credit of the customer.
   */
  legacyHeaderAmount?: string
  currency: string
}): SalePaymentRow[] {
  const zero = roundMoney('0', input.currency)
  const headerMethod = input.headerPaymentMethod ?? ''

  if (input.rows.length > 0) {
    // The money of the header that no row carries is the oldest tender of
    // the sale: it comes first, the way the cashier paid it.
    const legacy = roundMoney(input.legacyHeaderAmount ?? '0', input.currency)
    if (
      isMoneyTenderMethod(headerMethod) &&
      compareMoney(legacy, zero, input.currency) > 0
    ) {
      return [{ method: headerMethod, amount: legacy }, ...input.rows]
    }
    return [...input.rows]
  }

  const headerAmount = roundMoney(input.headerPaidAmount ?? '0', input.currency)
  if (!isMoneyTenderMethod(headerMethod)) return []
  if (compareMoney(headerAmount, zero, input.currency) <= 0) return []

  return [{ method: headerMethod, amount: headerAmount }]
}

/**
 * The plan of a return: what is paid out in money and what is not (station 3.4,
 * decision D4).
 *
 * The money of a return is never more than what the customer handed over: the
 * money that is paid back is the smaller of the amount of the return and the
 * sum that is still refundable over the money tenders of the original sale.
 * The rest of the return is not money: it reduces what the customer still
 * owes on the sale, and what is left of it when the sale is settled goes to
 * the store credit of the customer.
 */
export interface ReturnRefundPlan {
  /** The tenders of the original sale that can still be refunded. */
  tenders: RefundableTender[]
  /** The sum of what is still refundable over the money tenders. */
  refundableMoneyTotal: string
  /** The money that is paid out for this return. */
  moneyTotal: string
  /** The part of the return that is not paid out in money. */
  nonMoneyTotal: string
  /** The part of the return that reduces what the customer still owes. */
  receivableTotal: string
  /** The part of the return that goes to the store credit of the customer. */
  storeCreditTotal: string
}

/**
 * The basis of the plan of a return: everything the plan is computed from.
 *
 * The screen of the sale and the return of the sale read the same basis and
 * run the same function on it, so the two never disagree.
 */
export interface ReturnRefundBasis {
  /**
   * The payment rows of the original sale.
   *
   * A voided row is not a payment of the sale any more, but it is kept in
   * the basis: the plan reads it and drops it, so the screen of the sale and
   * the return itself read the same rows and never disagree.
   *
   * These are the rows as they are: the plan of the return turns them into
   * the tenders of the sale (with `saleRefundRows`), once. Rows that are
   * already turned into tenders would carry the money of the legacy header a
   * second time.
   */
  rows: {
    method: string
    amount: string
    /** The part of the receipt that settled the invoice (station 3.4, fix round 7). */
    appliedAmount?: string | null
    voidedAt?: Date | string | null
  }[]
  /** The total of the original sale. */
  saleTotal: string
  /** The overpayment of the sale that was credited to the customer. */
  creditedOverpayment: string
  /** The refunds that were already made against the original sale. */
  refundedByMethod: { method: string; amount: string }[]
  /** What the customer still owes on the original sale. */
  receivableOutstanding: string
  /**
   * The method the sale carries: the method of its largest tender.
   *
   * A sale that was paid without a tender list can have no payment row at
   * all. The engine of the shift then reads the money of the sale from the
   * header of the sale, and the refund of such a sale is paid back the same
   * way.
   */
  headerPaymentMethod?: string
  /** The amount that was paid on the sale, as the header of the sale carries it. */
  headerPaidAmount?: string
  /** The part of the header of the sale that no payment row carries. */
  legacyHeaderAmount?: string
}

/**
 * Plans a return over the payment rows of the original sale (station 3.4,
 * decision D4).
 *
 * The rules of the plan:
 * - the money that is paid back is the smaller of the amount of the return and
 *   the sum that is still refundable over the money tenders: cash that was
 *   never handed over is never paid back;
 * - the rest of the return reduces what the customer still owes on the sale,
 *   up to what is still owed;
 * - what is left of it goes to the store credit of the customer, because the
 *   sale is settled (or because the customer owes less than the rest of the
 *   return).
 *
 * A sale that was paid with money only therefore gives all of the return back
 * in money, and a sale that was put on the account of a customer gives no
 * money back at all: its return reduces what the customer owes.
 */
export function computeReturnRefundPlan(input: {
  /** The payment rows of the original sale. */
  rows: readonly {
    method: string
    amount: string
    /** The part of the receipt that settled the invoice (station 3.4, fix round 7). */
    appliedAmount?: string | null
    voidedAt?: Date | string | null
  }[]
  /** The total of the original sale. */
  saleTotal: string
  /** The overpayment of the sale that was credited to the credit of the customer. */
  creditedOverpayment: string
  /** The refunds that were already made against the original sale. */
  refundedByMethod: readonly RefundShareInput[]
  /** What the customer still owes on the original sale. */
  receivableOutstanding: string
  /** The method the sale carries: the method of its largest tender. */
  headerPaymentMethod?: string
  /** The amount that was paid on the sale, as the header of the sale carries it. */
  headerPaidAmount?: string
  /** The part of the header of the sale that no payment row carries. */
  legacyHeaderAmount?: string
  /** The amount of the return. */
  returnTotal: string
  currency: string
}): { ok: true; plan: ReturnRefundPlan } | { ok: false; error: TenderError } {
  const { currency } = input
  const zero = roundMoney('0', currency)

  // A sale that was paid without a tender list can carry no payment row at
  // all. The engine of the shift reads the money of such a sale from the
  // header of the sale (the method and the amount that was paid), and the
  // refund of the sale is paid back the same way: the drawer of the shift
  // and the refund of the sale never disagree. The consumption of the refunds
  // that were already made runs the same function, so both paths read the
  // very same tenders.
  const rows = saleRefundRows({
    rows: input.rows,
    headerPaymentMethod: input.headerPaymentMethod,
    headerPaidAmount: input.headerPaidAmount,
    legacyHeaderAmount: input.legacyHeaderAmount,
    currency,
  })

  const refundable = computeRefundableTenders({
    rows,
    saleTotal: input.saleTotal,
    creditedOverpayment: input.creditedOverpayment,
    refundedByMethod: input.refundedByMethod,
    currency,
  })
  if (!refundable.ok) return refundable

  // The money that is still refundable over the money tenders of the sale.
  const refundableMoneyTotal = sumMoney(
    refundable.tenders.map((tender) => tender.refundable),
    currency,
  )

  // The amount of the return is never negative: a return of nothing returns
  // nothing.
  const returnTotalRaw = roundMoney(input.returnTotal, currency)
  const returnTotal = compareMoney(returnTotalRaw, zero, currency) > 0 ? returnTotalRaw : zero

  // The money that is paid back: never more than what was handed over.
  const moneyTotal = compareMoney(returnTotal, refundableMoneyTotal, currency) > 0
    ? refundableMoneyTotal
    : returnTotal

  // The rest of the return is not money.
  const nonMoneyTotal = subMoney(returnTotal, moneyTotal, currency)

  // The part that reduces what the customer still owes, up to what is owed.
  const outstandingRaw = roundMoney(input.receivableOutstanding, currency)
  const outstanding = compareMoney(outstandingRaw, zero, currency) > 0 ? outstandingRaw : zero
  const receivableTotal = compareMoney(nonMoneyTotal, outstanding, currency) > 0
    ? outstanding
    : nonMoneyTotal

  // What is left goes to the store credit of the customer.
  const storeCreditTotal = subMoney(nonMoneyTotal, receivableTotal, currency)

  return {
    ok: true,
    plan: {
      tenders: refundable.tenders,
      refundableMoneyTotal,
      moneyTotal,
      nonMoneyTotal,
      receivableTotal,
      storeCreditTotal,
    },
  }
}

/**
 * The plan of a return that goes to the store credit of the customer
 * (station 3.4, decision D4).
 *
 * The cashier can send the whole refund to the store credit of the customer
 * (the refund method `credit`). That path never pays out money: the part of
 * the return that was really paid for becomes store credit, and the part the
 * customer never paid reduces what the customer still owes on the sale. The
 * debt of the customer is never turned into spendable money.
 *
 * A sale that was paid in money and whose whole refund comes out of that
 * money is the classic path (decision D3): the whole refund goes to the store
 * credit of the customer, as it did before D4.
 *
 * The screen of the return and the return itself run this function over the
 * same plan, so the two never disagree.
 */
export interface StoreCreditRefundPlan {
  /** The money that is paid back in money: nothing, the refund is store credit. */
  moneyTotal: string
  /** The part of the return that reduces what the customer still owes. */
  receivableTotal: string
  /** The part of the return that goes to the store credit of the customer. */
  storeCreditTotal: string
  /**
   * Whether the refund is the classic one: a sale that was paid in money and
   * whose whole refund comes out of that money. The classic path is
   * unchanged: the whole refund goes to the store credit of the customer.
   */
  classic: boolean
}

/**
 * Plans a return that goes to the store credit of the customer over the plan
 * of the return (station 3.4, decision D4).
 */
export function computeStoreCreditRefundPlan(input: {
  /** The plan of the return (decision D4). */
  plan: ReturnRefundPlan
  /** The amount of the return. */
  returnTotal: string
  /** The total of the original sale. */
  saleTotal: string
  currency: string
}): StoreCreditRefundPlan {
  const { currency } = input
  const zero = roundMoney('0', currency)
  const returnTotal = roundMoney(input.returnTotal, currency)
  const receivableTotal = roundMoney(input.plan.receivableTotal, currency)

  // The money that was handed over for the sale. A sale that was paid in
  // money has no unpaid part: its money rows cover the total of the sale.
  // The sale that was put on the account of the customer (or paid with the
  // store credit of the customer) has no money row at all, or a money row
  // that does not cover it.
  const paidMoneyTotal = sumMoney(
    input.plan.tenders.map((tender) => tender.amount),
    currency,
  )
  const salePaidInMoney = compareMoney(paidMoneyTotal, input.saleTotal, currency) >= 0

  // The classic path: the sale was paid in money and the whole refund comes
  // out of that money. The whole refund goes to the store credit of the
  // customer.
  const classic =
    salePaidInMoney &&
    compareMoney(input.plan.moneyTotal, returnTotal, currency) === 0

  if (classic) {
    return {
      moneyTotal: zero,
      receivableTotal: zero,
      storeCreditTotal: returnTotal,
      classic: true,
    }
  }

  // The unpaid part of the return reduces what the customer still owes, and
  // the rest is the money that was really paid: it becomes store credit.
  return {
    moneyTotal: zero,
    receivableTotal,
    storeCreditTotal: subMoney(returnTotal, receivableTotal, currency),
    classic: false,
  }
}

/**
 * Checks the split of the refund the cashier chose (station 3.4, decision D3).
 *
 * The server enforces the split:
 * - every method of the split is a tender of the original sale that can still
 *   be refunded;
 * - a method appears once: two shares of the same method would add up to more
 *   than the cap of that method;
 * - no method is refunded more than what is left of it, and the cap is the sum
 *   of every share of that method;
 * - the shares add up exactly to the amount of the refund, at the decimals of
 *   the currency.
 *
 * A share of zero is not a refusal: the cashier may zero a tender of the
 * original sale to pay the whole refund on another one. The zero share is
 * dropped, and the split that is returned holds the shares that carry money.
 */
export function validateRefundSplit(input: {
  shares: readonly RefundShareInput[]
  refundableTenders: readonly RefundableTender[]
  refundAmount: string
  currency: string
}): { ok: true; shares: { method: string; amount: string }[] } | { ok: false; error: TenderError } {
  const { currency } = input
  const zero = roundMoney('0', currency)

  const shares: { method: string; amount: string }[] = []
  const seenMethods = new Set<string>()
  // The sum of the shares of every method: the cap of a method is checked
  // against the sum, never against a single share.
  const totalByMethod = new Map<string, string>()

  for (const [index, share] of input.shares.entries()) {
    const amount = roundMoney(share.amount, currency)

    if (compareMoney(amount, zero, currency) < 0) {
      return {
        ok: false,
        error: {
          code: 'REFUND_SPLIT_AMOUNT_NOT_POSITIVE',
          message: `The refund of ${index + 1} must not be negative`,
        },
      }
    }

    // A share of zero carries no money: it is dropped, so the refund of the
    // tender it belongs to is not paid twice and the row of the share is not
    // written. The share is dropped before its method is read: a tender the
    // cashier zeroed is not a refund of that method.
    if (compareMoney(amount, zero, currency) === 0) continue

    const tender = input.refundableTenders.find((row) => row.method === share.method)
    if (!tender) {
      return {
        ok: false,
        error: {
          code: 'REFUND_SPLIT_UNKNOWN_METHOD',
          message: `${share.method} was not paid on this sale`,
        },
      }
    }

    // A method appears once: two shares of the same method are one share
    // that is written twice, and they would slip past the cap of the method.
    if (seenMethods.has(share.method)) {
      return {
        ok: false,
        error: {
          code: 'REFUND_SPLIT_DUPLICATE_METHOD',
          message: `The refund of ${share.method} is split over two shares: it is one tender`,
        },
      }
    }
    seenMethods.add(share.method)

    const methodTotal = addMoney(totalByMethod.get(share.method) ?? zero, amount, currency)
    totalByMethod.set(share.method, methodTotal)

    if (compareMoney(methodTotal, tender.refundable, currency) > 0) {
      return {
        ok: false,
        error: {
          code: 'REFUND_SPLIT_OVER_CAP',
          message: `The refund of ${share.method} is more than what is left of it`,
        },
      }
    }

    shares.push({ method: share.method, amount })
  }

  const total = sumMoney(shares.map((share) => share.amount), currency)
  if (compareMoney(total, input.refundAmount, currency) !== 0) {
    return {
      ok: false,
      error: {
        code: 'REFUND_SPLIT_TOTAL_MISMATCH',
        message: 'The split of the refund does not add up to the amount of the refund',
      },
    }
  }

  return { ok: true, shares }
}
