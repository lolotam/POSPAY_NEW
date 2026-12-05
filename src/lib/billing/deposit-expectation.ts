import { compareMoneyExact } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { getYearlyPriceAcceptance, type DbReader } from '@/lib/billing/plan'

/**
 * The yearly plan price the platform charges today.
 */
export interface YearlyPlanPrice {
  amount: string
  currency: string
}

/**
 * What a bank deposit is expected to be, and whether the deposit matches it.
 */
export interface DepositExpectation {
  /** The amount a non-wallet deposit is expected to carry, in the platform currency, or null. */
  expectedAmount: string | null
  /** Whether the deposit amount equals one of the amounts accepted at submission, or null. */
  amountMatches: boolean | null
  /** The label of the plan the deposit pays for. */
  planLabel: string
  /** The yearly plan price today, in the platform currency, or null when there is none. */
  currentPrice: string | null
}

export const STANDARD_PLAN_LABEL = 'Standard'
export const WALLET_DEPOSIT_LABEL = 'Wallet top-up'

/**
 * Builds the expectation of a bank deposit.
 *
 * A wallet top-up is not a plan payment, so it has no expected amount. Every other
 * deposit pays one company for one year, so the expected amount is the yearly plan price
 * that was in effect when the deposit was submitted, in the platform currency. The deposit
 * matches when it carries any price that was accepted at that moment: the price of the day
 * or a price that was in effect during the 14 days before it. A deposit in another currency
 * never matches.
 */
export async function describeDepositExpectation(input: {
  amount: string
  currency: string
  isWalletDeposit: boolean
  /** When the deposit was submitted: the prices are read as of that moment. */
  createdAt: Date
  planPrice: YearlyPlanPrice | null
  pendingCompanyName?: string | null
  /** The reference price stored with the deposit (null on a legacy row). */
  storedExpectedAmount?: string | null
  /** The match stored with the deposit (null on a legacy row). */
  storedAmountMatched?: boolean | null
  client?: DbReader
}): Promise<DepositExpectation> {
  const {
    amount,
    currency,
    isWalletDeposit,
    createdAt,
    planPrice,
    pendingCompanyName,
    storedExpectedAmount,
    storedAmountMatched,
    client,
  } = input

  const planLabel = pendingCompanyName?.trim()
    ? pendingCompanyName.trim()
    : isWalletDeposit
      ? WALLET_DEPOSIT_LABEL
      : STANDARD_PLAN_LABEL

  if (isWalletDeposit || !planPrice) {
    return { expectedAmount: null, amountMatches: null, planLabel, currentPrice: null }
  }

  const currentPrice = planPrice.currency === PLATFORM_BILLING_CURRENCY ? planPrice.amount : null

  // A deposit that stored its match keeps it: the price window it was accepted in has passed
  // by now, and the admin has to see the reference price that was accepted at submission.
  // Only a legacy row (no stored values) falls back to the price history of its creation time.
  if (storedExpectedAmount !== null && storedExpectedAmount !== undefined) {
    return {
      expectedAmount: storedExpectedAmount,
      amountMatches: storedAmountMatched ?? null,
      planLabel,
      currentPrice,
    }
  }

  const acceptance = await getYearlyPriceAcceptance(createdAt, client)

  const expectedAmount = acceptance.priceAt

  // A deposit in another currency can never match a price in the platform currency.
  if (currency !== PLATFORM_BILLING_CURRENCY) {
    return { expectedAmount, amountMatches: false, planLabel, currentPrice }
  }

  let amountMatches = false
  try {
    amountMatches = acceptance.acceptableAmounts.some(
      (candidate) => compareMoneyExact(amount, candidate) === 0
    )
  } catch {
    amountMatches = false
  }

  return { expectedAmount, amountMatches, planLabel, currentPrice }
}
