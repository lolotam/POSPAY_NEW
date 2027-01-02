import { readRefusalCode } from '@/lib/pos/refusal'
import { isKnetBankAccountRefusal } from '@/lib/pos/payment-refusal'

/**
 * The codes of the deposit that the checkout of a sale can answer with. The
 * screen shows the sentence of the code instead of the generic refusal, so
 * the cashier knows whether the deposit changed, the excess is wrong or the
 * ledger is missing an account.
 */
export const DEPOSIT_ERROR_CODES = [
  'DEPOSIT_CHECKOUT_CHANGED',
  'DEPOSIT_CHECKOUT_BALANCE',
  'DEPOSIT_CHECKOUT_LINES',
  'DEPOSIT_AMOUNT_CHANGED',
  'DEPOSIT_WAMD_CHANGED',
  'DEPOSIT_CHANGED',
  'DEPOSIT_REFUND_CHANGED',
  'DEPOSIT_EXCESS_REQUIRED',
  'DEPOSIT_EXCESS_CHANGED',
  'DEPOSIT_EXCESS_METHOD',
  'DEPOSIT_REMAINING_CAP',
  'DEPOSIT_DRAWER_SHORT',
  'DEPOSIT_PROVIDER_REVIEW',
  'DEPOSIT_TENDER_UNAVAILABLE',
  'DEPOSIT_GL_ACCOUNTS_MISSING',
  'DEPOSIT_GL_ACCOUNTS_INVALID',
  'DEPOSIT_REFUND_SOURCE_UNAVAILABLE',
  'DEPOSIT_SHIFT_REQUIRED',
  'DEPOSIT_INVALID_AMOUNT',
  'DEPOSIT_QUOTE_CAP',
  'DEPOSIT_ILLEGAL_STATE',
  'DEPOSIT_INVALID_BALANCE',
  'DEPOSIT_CURRENCY_UNSUPPORTED',
  'DEPOSIT_POSTING_EVIDENCE_REQUIRED',
  'DEPOSIT_TIP_NOT_ALLOWED',
] as const

export type DepositErrorCode = typeof DEPOSIT_ERROR_CODES[number]

/**
 * The codes of the deposit that mean the draft of the booking is stale: the
 * screen reloads the booking deposit draft when one is loaded and one of
 * these codes arrives, so the cashier reviews the cart with the new deposit.
 */
export const DEPOSIT_DRAFT_RELOAD_CODES = [
  'DEPOSIT_CHECKOUT_LINES',
  'DEPOSIT_EXCESS_CHANGED',
  'DEPOSIT_REFUND_SOURCE_UNAVAILABLE',
  'DEPOSIT_AMOUNT_CHANGED',
  'DEPOSIT_WAMD_CHANGED',
  'DEPOSIT_CHANGED',
  'DEPOSIT_CHECKOUT_CHANGED',
  'DEPOSIT_CHECKOUT_BALANCE',
  'DEPOSIT_REFUND_CHANGED',
] as const

/**
 * Whether a refusal code asks the screen to reload the booking deposit draft.
 *
 * @param code - The code of the refusal of the sale
 */
export function reloadsBookingDepositDraft(code: string | null | undefined): boolean {
  return typeof code === 'string'
    && (DEPOSIT_DRAFT_RELOAD_CODES as readonly string[]).includes(code)
}

/**
 * The code of the deposit of a refusal, or undefined when the refusal names
 * no deposit.
 *
 * @param body - The parsed body of the answer of the server
 */
export function readDepositErrorCode(body: unknown): DepositErrorCode | undefined {
  if (!body || typeof body !== 'object') return undefined
  const code = (body as { code?: unknown }).code
  if (typeof code !== 'string') return undefined
  return (DEPOSIT_ERROR_CODES as readonly string[]).includes(code)
    ? code as DepositErrorCode
    : undefined
}

/**
 * The key of the sentence of a refusal of the deposit.
 *
 * @param code - The code of the refusal of the deposit
 */
export function depositRefusalMessageKey(code: DepositErrorCode): `errors.deposit.${DepositErrorCode}` {
  return `errors.deposit.${code}`
}

/**
 * The keys of the language of the cashier that the screen answers a refused
 * sale with.
 *
 * A refusal of the deposit has a key of its own: the cashier reads why the
 * deposit refused the sale (the excess of the deposit has to be chosen, for
 * instance) instead of reading a failure of the sale.
 */
export type SaleRefusalKey =
  | 'errors.knetBankAccountMissing'
  | 'posPage.holdChangedBeforePaying'
  | 'posPage.failedToCompleteSale'
  | 'errors.refusalGeneric'
  | 'errors.splitTotalChanged'
  | 'errors.saleTotalChanged'
  | 'errors.taxTotalChanged'
  | 'errors.creditApprovalChanged'
  | 'errors.serialCountMismatch'
  | 'errors.commissionNoPlan'
  | 'errors.itemPriceChanged'
  | `errors.deposit.${DepositErrorCode}`

/**
 * The refusal keys, other than the deposit keys, that the resend path of the
 * register shows in the words of the screen instead of a catalogued or stock
 * sentence: the split total, the cart total, the tax of the cart, the credit
 * approval or the serial count changed, no commission plan is assigned, or
 * the price of a line is not the one of the catalogue (T12).
 */
const SALE_REFUSAL_MESSAGE_KEYS: ReadonlySet<SaleRefusalKey> = new Set<SaleRefusalKey>([
  'errors.splitTotalChanged',
  'errors.saleTotalChanged',
  'errors.taxTotalChanged',
  'errors.creditApprovalChanged',
  'errors.serialCountMismatch',
  'errors.commissionNoPlan',
  'errors.itemPriceChanged',
])

/**
 * Whether the resend path shows the sentence of this key: every deposit key
 * and the keys of SALE_REFUSAL_MESSAGE_KEYS. The generic and failure keys are
 * not, so a catalogued or stock sentence can still win over them.
 */
export function hasSaleRefusalMessage(key: SaleRefusalKey): boolean {
  return key.startsWith('errors.deposit.') || SALE_REFUSAL_MESSAGE_KEYS.has(key)
}

/**
 * The answer of the screen of the point of sale to a refused sale: either a
 * key of the language of the cashier, or a sentence the screen computed.
 */
export type SaleRefusalAnswer =
  | { kind: 'key'; key: SaleRefusalKey }
  | { kind: 'text'; text: string }

/**
 * The sentences the screen computes for itself, in the language of the
 * cashier. They are given by the screen, because they need the money and the
 * names of the company.
 */
export type SaleRefusalResolvers = {
  /** The sentence of a refused line of the performers, in percent. */
  performersError?: (body: unknown) => string | null | undefined
  /** The sentence of a refused line of the stock, with the name of the item. */
  localizedCheckoutError?: (error: string | undefined) => string | null | undefined
  /** The sentence of the shared catalogue of the outcomes. */
  catalogueMessage?: (body: unknown) => string | null | undefined
}

/**
 * The answer of the screen of the point of sale to a refused sale.
 *
 * The screen never shows the sentence of the server: every refusal is
 * answered in the words of the screen (fix round 2, P2-11). A refusal of the
 * deposit is answered with the sentence of its code, so a cashier that has to
 * choose how the excess of a deposit is returned reads the prompt of that
 * choice and not a failure of the sale.
 *
 * @param status - The status of the answer of the server (undefined when there
 *   was no answer at all)
 * @param body - The parsed body of the answer of the server
 * @param resolvers - The sentences the screen computes for itself
 */
export function saleRefusalAnswer(
  status: number | undefined,
  body: unknown,
  resolvers: SaleRefusalResolvers = {},
): SaleRefusalAnswer {
  const error = (body ?? null) as { error?: string; code?: string; reason?: string } | null
  const refusalCode = readRefusalCode(error)

  // The ledger refused a KNET payment because the KNET mode of payment
  // carries no bank account: the cashier fixes it in the settings.
  if (isKnetBankAccountRefusal(body)) return { kind: 'key', key: 'errors.knetBankAccountMissing' }

  // Station 4.3: a refused line of performers has a message of its own, in
  // the language of the cashier and in percent.
  const performersError = resolvers.performersError?.(body) ?? null
  if (performersError) return { kind: 'text', text: performersError }

  // R2: the hold was changed by another cashier. The cart stays, the cashier
  // has to recall the hold again before it is paid.
  if (status === 409 && error?.error === 'Held sale was changed by another cashier') {
    return { kind: 'key', key: 'posPage.holdChangedBeforePaying' }
  }

  // Station 4.11: a refusal of the deposit has a sentence of its own: the
  // cashier reads why the deposit refused the sale instead of a generic
  // failure.
  const depositCode = readDepositErrorCode(body)
  if (depositCode) return { kind: 'key', key: depositRefusalMessageKey(depositCode) }

  // T12: the register refused the price of a line because it is not the price
  // of the catalogue. Nothing was written; the cashier adds the line again to
  // sell it at its current price.
  if (refusalCode === 'RATE_CHANGE_NOT_ALLOWED') return { kind: 'key', key: 'errors.itemPriceChanged' }

  // The total of a split bill changed under the cashier: the cashier reviews
  // the cart and tries again with the new total.
  if (refusalCode === 'SPLIT_TOTAL_CHANGED') return { kind: 'key', key: 'errors.splitTotalChanged' }

  // The cart total changed under the cashier: the cashier refreshes the cart
  // and tries again.
  if (refusalCode === 'SALE_TOTAL_MISMATCH') return { kind: 'key', key: 'errors.saleTotalChanged' }

  // The tax of the cart changed under the cashier, the credit approval of the
  // customer is no longer usable, or the serial numbers do not match the
  // quantity: the cashier fixes the cart and tries again.
  if (refusalCode === 'TAX_TOTAL_MISMATCH') return { kind: 'key', key: 'errors.taxTotalChanged' }
  if (refusalCode === 'CREDIT_MISMATCH') return { kind: 'key', key: 'errors.creditApprovalChanged' }
  if (refusalCode === 'SERIAL_MISMATCH') return { kind: 'key', key: 'errors.serialCountMismatch' }
  if (refusalCode === 'NO_PLAN') return { kind: 'key', key: 'errors.commissionNoPlan' }

  // Only a localized stock line wins over the catalogued message; raw server
  // English never does.
  const localizedStock = refusalCode === 'INSUFFICIENT_STOCK'
    ? resolvers.localizedCheckoutError?.(error?.error) ?? null
    : null
  if (localizedStock && localizedStock !== error?.error) return { kind: 'text', text: localizedStock }

  const mapped = resolvers.catalogueMessage?.(body) ?? null
  if (mapped) return { kind: 'text', text: mapped }

  // A refusal the screen does not know is answered in the words of the
  // screen, never with the English sentence of the server (fix round 2,
  // P2-11).
  if (refusalCode) return { kind: 'key', key: 'errors.refusalGeneric' }

  const checkoutError = resolvers.localizedCheckoutError?.(error?.error) ?? null
  if (checkoutError) return { kind: 'text', text: checkoutError }
  return { kind: 'key', key: 'posPage.failedToCompleteSale' }
}
