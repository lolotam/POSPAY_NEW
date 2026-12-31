// Auto-posting functions for sales, purchases, and payments
// Called from existing API routes to create GL entries automatically

import { createGLEntries, planGLPosting, reverseGLEntries, GLAccountInvalidError, GLFiscalYearNotFoundError, resolveServiceChargePostingEvidence, type GLEntryInput, type GLAccountExpectation } from './gl'
import {postIfEnabled,PostingRequiredError} from './post-if-enabled'
import { chartOfAccounts, costCenters, glEntries, accountingSettings, modesOfPayment } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { addMoney, compareMoney, mulMoney, subMoney, sumMoney, type MoneyInput } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import {
  LayawayPostingAccountsMissingError,
  LayawayPostingFailedError,
  GL_POSTING_FAILED_MESSAGE,
} from '@/lib/accounting/layaway-posting'
import { resolveKnetBankAccount } from '@/lib/accounting/knet-bank-account'
import { GiftCardTenderIsLiabilityError, GLAccountsMissingError } from '@/lib/accounting/gl-refusal'
import { normalizedModeKey, readBankAccountId, readKnetModeAccountId } from './modes-of-payment'
import { isKnet, normalizeMethodKey } from '@/lib/accounting/knet-method'
import type { TaxBreakdownItem, TaxBreakdownJson } from '@/lib/utils/tax-template'

// Accept any drizzle DB instance (PgTransaction or NodePgDatabase)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

const DELIVERY_FEE_REVENUE_REMARK = 'Delivery fee revenue'

/** The stable exception marker of a linked return whose original service posting is missing or unusable (station 5.2). */
export const SERVICE_CHARGE_ORIGINAL_POSTING_MISSING = 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING'

export interface AccountingConfig {
  defaultReceivableAccountId: string | null
  defaultPayableAccountId: string | null
  defaultIncomeAccountId: string | null
  deliveryRevenueAccountId: string | null
  defaultCashAccountId: string | null
  defaultBankAccountId: string | null
  defaultTaxAccountId: string | null
  defaultCOGSAccountId: string | null
  defaultStockAccountId: string | null
  defaultRoundOffAccountId: string | null
  defaultAdvanceReceivedAccountId: string | null
  defaultCostCenterId: string | null
  defaultStockAdjustmentAccountId: string | null
  defaultWipAccountId: string | null
  defaultGiftCardLiabilityAccountId: string | null
  defaultCashOverShortAccountId: string | null
  autoPostSales: boolean
  autoPostPurchases: boolean
  currentFiscalYearId: string | null
}

/**
 * Maps an already-read `accounting_settings` row into the `AccountingConfig`
 * shape consumed by the auto-posting helpers.
 */
export function accountingConfigFromSettings(
  settings: typeof accountingSettings.$inferSelect
): AccountingConfig {
  return {
    defaultReceivableAccountId: settings.defaultReceivableAccountId,
    defaultPayableAccountId: settings.defaultPayableAccountId,
    defaultIncomeAccountId: settings.defaultIncomeAccountId,
    deliveryRevenueAccountId: settings.deliveryRevenueAccountId,
    defaultCashAccountId: settings.defaultCashAccountId,
    defaultBankAccountId: settings.defaultBankAccountId,
    defaultTaxAccountId: settings.defaultTaxAccountId,
    defaultCOGSAccountId: settings.defaultCOGSAccountId,
    defaultStockAccountId: settings.defaultStockAccountId,
    defaultRoundOffAccountId: settings.defaultRoundOffAccountId,
    defaultAdvanceReceivedAccountId: settings.defaultAdvanceReceivedAccountId,
    defaultCostCenterId: settings.defaultCostCenterId,
    defaultStockAdjustmentAccountId: settings.defaultStockAdjustmentAccountId,
    defaultWipAccountId: settings.defaultWipAccountId || null,
    defaultGiftCardLiabilityAccountId: settings.defaultGiftCardLiabilityAccountId || null,
    defaultCashOverShortAccountId: settings.defaultCashOverShortAccountId || null,
    autoPostSales: settings.autoPostSales,
    autoPostPurchases: settings.autoPostPurchases,
    currentFiscalYearId: settings.currentFiscalYearId,
  }
}

/**
 * Fetch accounting settings for a tenant. Returns null if not configured.
 */
export async function getAccountingConfig(
  tx: DbOrTx,
  tenantId: string
): Promise<AccountingConfig | null> {
  const [settings] = await tx.select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)

  if (!settings) return null

  return accountingConfigFromSettings(settings)
}

/**
 * Post-lock revalidation of a prepared bank account (SAL-P06-GIFT R4).
 *
 * The prepared account was only read before the voucher locked its accounts.
 * For a card or bank transfer it must still be an active bank account of the
 * company when the locked row is read; the seller keeps the prepared ID and
 * never re-resolves the mapping.
 */
function bankAccountCheck(tenantId: string, accountId: string): GLAccountExpectation {
  return {
    accountId,
    check(account) {
      if (!account || account.tenantId !== tenantId || account.accountType !== 'bank' ||
          account.isGroup || !account.isActive) {
        throw new GLAccountInvalidError('The gift card payment account must be an active bank account of this company.')
      }
    },
  }
}

function preparedBankAccountCheck(
  tenantId: string,
  paymentMethod: string,
  accountId: string | null | undefined,
): GLAccountExpectation | null {
  const method = normalizeMethodKey(paymentMethod)
  if (!accountId || (method !== 'card' && method !== 'bank_transfer')) return null
  return bankAccountCheck(tenantId, accountId)
}

/**
 * Resolve the GL account for a payment method from the modes_of_payment table.
 * Looks up by method_key matching the POS payment method string.
 * Returns the defaultAccountId or null if not found.
 */
async function resolvePaymentAccountFromMode(
  tx: DbOrTx,
  tenantId: string,
  paymentMethod: string,
  lock = false
): Promise<string | null> {
  const methodKey = normalizeMethodKey(paymentMethod)
  if (!methodKey) return null

  const query = tx.select({
    defaultAccountId: modesOfPayment.defaultAccountId,
  })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(normalizedModeKey, methodKey),
      eq(modesOfPayment.isEnabled, true),
    ))
    .orderBy(sql`(${modesOfPayment.methodKey} = ${methodKey}) desc`, modesOfPayment.id)
  const [mode] = lock
    ? await query.for('share').limit(1)
    : await query.limit(1)

  if (mode?.defaultAccountId) return mode.defaultAccountId

  return null
}

/**
 * The GL account of a tender of a sale (station 3.4).
 *
 * A tender is posted to the account of its own mode of payment: a gift card
 * to the liability of the gift cards, a card or a KNET tender to the bank
 * account of the company, and the cash to the cash account. A method without a
 * mode of payment falls back to the cash account of the company.
 */
async function resolveTenderAccount(
  tx: DbOrTx,
  tenantId: string,
  method: string,
  config: AccountingConfig
): Promise<string> {
  // Station R36: the money of a KNET tender is money of the bank of the
  // company, never money of the drawer. The account is resolved BEFORE the
  // mode of payment of the method is read: a mode of payment of KNET that
  // points at an account that is not a bank account is refused, and a company
  // without a bank account is refused too (the money never falls back to the
  // cash account of the company).
  if (isKnet(method)) {
    return resolveKnetBankAccount(tx, tenantId, config)
  }

  const cashAccountId = config.defaultCashAccountId
  // The cash account of the company is only needed by a tender whose money is
  // money of the drawer. A tender that resolves to an account of its own (the
  // liability of the gift cards, the account of its mode of payment, the bank
  // account of the company) never touches the drawer, so a company that keeps
  // no cash account can still post it.
  const requireCashAccount = () => {
    if (!cashAccountId) {
      throw new Error('GL_ACCOUNTS_MISSING: Cannot post a payment — missing Cash account. Configure in Settings → Accounting.')
    }
    return cashAccountId
  }

  if (method === 'gift_card' && config.defaultGiftCardLiabilityAccountId) {
    return config.defaultGiftCardLiabilityAccountId
  }

  const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, method)
  if (modeAccount) return modeAccount

  if (method === 'cash') return requireCashAccount()
  if (
    method === 'bank_transfer' ||
    method === 'card' ||
    method === 'online'
  ) {
    if (config.defaultBankAccountId) return config.defaultBankAccountId
    return requireCashAccount()
  }

  console.warn(`[GL] No Mode of Payment found for method "${method}" (tenant: ${tenantId}). Falling back to default Cash account.`)
  return requireCashAccount()
}

/**
 * The GL account a refund of a tender is paid from (station 3.4, decision D3).
 *
 * A refund that a company cannot place falls back to the receivable of the
 * customer, exactly like the refund of a single method does.
 */
async function resolveRefundAccount(
  tx: DbOrTx,
  tenantId: string,
  method: string,
  config: AccountingConfig
): Promise<string> {
  // Station R36: a KNET refund is paid out of the bank of the company, never
  // out of the drawer. The account is resolved BEFORE the mode of payment of
  // the method is read: a mode of payment of KNET that points at an account
  // that is not a bank account is refused, and a company without a bank
  // account is refused too.
  if (isKnet(method)) {
    return resolveKnetBankAccount(tx, tenantId, config)
  }

  const cashAccountId = config.defaultCashAccountId
  const receivableAccountId = config.defaultReceivableAccountId
  if (!cashAccountId || !receivableAccountId) {
    throw new Error('GL_ACCOUNTS_MISSING: Cannot post a refund — missing Cash or Accounts Receivable account. Configure in Settings → Accounting.')
  }

  const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, method)
  if (modeAccount) return modeAccount

  if (method === 'cash') return cashAccountId
  if (method === 'bank_transfer' || method === 'card') {
    return config.defaultBankAccountId || cashAccountId
  }

  if (method !== 'credit') {
    console.warn(`[GL] No Mode of Payment found for method "${method}" (tenant: ${tenantId}). Using Accounts Receivable for refund.`)
  }
  return receivableAccountId
}

/**
 * Whether the money of a tender may fund a new gift card (owner rule).
 *
 * Only money the customer hands over now funds the liability a new gift card
 * creates: the cash of the drawer, the money of the card terminal, the money
 * of the KNET and the money of a bank transfer. The store credit of a
 * customer, the balance of another gift card and a sale on the account of a
 * customer never fund it.
 */
function canFundGiftCard(method: string | null | undefined): boolean {
  const key = normalizeMethodKey(method)
  return isKnet(key) || key === 'cash' || key === 'card' || key === 'bank_transfer'
}

/**
 * The part of every tender of a sale that funds the gift cards the sale
 * creates (station 3.4).
 *
 * The money of a new gift card is paid by the tenders of the sale, in the
 * order the cashier gave them, and only by the tenders that bring money in
 * (owner rule: a new gift card is funded by real money only). The change
 * comes out of the cash, so the cash that settles the invoice is the cash
 * that was handed over without the change.
 *
 * Every tender keeps its gross amount: the part that funds the gift cards and
 * the part that pays for the ordinary goods of the sale add up to it exactly.
 * The money of the gift cards that no tender with money in funds is returned
 * as `unfunded`: the caller refuses the posting, because the liability would
 * have no money behind it.
 */
function splitGiftCardFunding(
  tenders: readonly { method: string; amount: string }[],
  giftCardAmount: string,
  changeAmount: string,
  currency: string,
): { legs: { giftCard: string; ordinary: string }[]; unfunded: string } {
  const zero = moneyText('0', currency)

  // The change comes out of the cash, in the order of the cash tenders, and a
  // tender never goes below zero.
  let changeLeft = changeAmount
  const net = tenders.map((tender) => {
    if (
      normalizeMethodKey(tender.method) !== 'cash' ||
      compareMoney(changeLeft, zero, currency) <= 0
    ) {
      return tender.amount
    }
    const taken = compareMoney(tender.amount, changeLeft, currency) < 0
      ? tender.amount
      : changeLeft
    changeLeft = subMoney(changeLeft, taken, currency)
    return subMoney(tender.amount, taken, currency)
  })

  // The money of the gift cards comes from the tenders that bring money in,
  // in the order the cashier gave them.
  let left = giftCardAmount
  const giftCard = tenders.map((tender, index) => {
    if (compareMoney(left, zero, currency) <= 0) return zero
    if (!canFundGiftCard(tender.method)) return zero
    const part = compareMoney(net[index], left, currency) < 0 ? net[index] : left
    if (compareMoney(part, zero, currency) <= 0) return zero
    left = subMoney(left, part, currency)
    return part
  })

  return {
    legs: tenders.map((tender, index) => ({
      giftCard: giftCard[index],
      ordinary: subMoney(tender.amount, giftCard[index], currency),
    })),
    unfunded: left,
  }
}

interface SalePostingData {
  splitInvoice?:boolean
  /**
   * Caller-supplied snapshot from an already-locked `accounting_settings` read.
   * When provided (including `null`), avoids re-querying `accounting_settings`;
   * all other callers omit it and keep existing lookup behavior.
   */
  accountingConfig?: AccountingConfig | null
  /**
   * Enforce the account settings of the ledger even when the voucher is not
   * split (station 035 T047, round 2, finding 2): a caller that already wrote
   * the document refuses a posting whose COGS and Stock accounts are missing
   * or equal, a gift card without its liability, or a tax without an account,
   * instead of writing a voucher that silently drops those lines.
   */
  strictAccounts?: boolean
  /**
   * Disable the default-cost-center fallback of the settings (fix round 4, 3):
   * a caller that already resolved and locked the cost center of the voucher
   * (create-invoice does, before its counter) passes the resolved id, or null
   * when the company keeps none, so the ledger never re-applies the fallback
   * after the caller's locks.
   */
  skipDefaultCostCenterFallback?: boolean
  saleId: string
  invoiceNumber: string
  saleDate: string // YYYY-MM-DD
  subtotal: MoneyInput
  tax: MoneyInput
  discount: MoneyInput
  total: MoneyInput
  amountPaid: MoneyInput
  creditAmount: MoneyInput
  /**
   * The accounts of the advance that settle the sale, per account.
   *
   * The completion of a layaway settles the sale with the advance the
   * instalments built, and every instalment credited the account of the
   * advance that was configured when it was collected. The sale settles
   * against THOSE accounts, not against the account of today: the setting
   * may have changed between the instalment and the completion (fix round 3,
   * P1-b).
   */
  creditAllocations?: { accountId: string; amount: MoneyInput }[]
  overpaymentCredit?: MoneyInput
  /**
   * Internal (SAL-P06-GIFT): settle only the retained excess of a gift-card-only
   * sale. Its face is posted on the gift_card_sale voucher, so this voucher
   * carries only the retained tender and the customer advance — never tax,
   * revenue, receivable, discount or cost lines.
   */
  excessSettlement?: boolean
  /**
   * Internal: the payment account already resolved from the same configuration
   * and planned on this transaction (legacy single-tender settlement).
   */
  preparedPaymentAccountId?: string
  costOfGoodsSold: MoneyInput // Total cost of items sold (for COGS entry)
  paymentMethod: string
  customerId?: string | null
  isReturn?: boolean
  refundMethod?: string // For returns: the actual method used for refund
  costCenterId?: string | null
  taxBreakdown?: readonly (TaxBreakdownItem | TaxBreakdownJson)[]
  deliveryFee?: MoneyInput
  /** The original delivery invoice when the last return settles its remaining balance. */
  deliveryFeeReturnAgainst?: string
  /**
   * Station 5.2: the accepted service charge of the invoice or the actual
   * service reversal of a linked return. It is classified inside the existing
   * sales revenue account (lineKind `service_charge`) separately from the
   * ordinary revenue (`goods`). Omitted or zero keeps the legacy shape.
   */
  serviceAmount?: MoneyInput
  /**
   * Station 5.2: the original service posting of the invoice a return answers
   * (account and cost center). When absent the current income mapping is used.
   */
  originalServicePosting?: { accountId: string; costCenterId: string | null } | null
  /**
   * The tenders of a sale that is paid with several methods (station 3.4).
   *
   * The voucher keeps its receivable line and gets one debit line per tender,
   * each on the account of the mode of payment of that tender. The amounts are
   * the gross amounts the customer handed over.
   */
  tenders?: { method: string; amount: MoneyInput }[]
  /**
   * The change that is given back out of the cash (station 3.4, decision D2).
   * It leaves the cash account, so the cash that stays in the drawer is the
   * net of the cash tender.
   */
  changeAmount?: MoneyInput
  /**
   * The tenders of a refund (station 3.4, decision D3): the voucher gets one
   * credit line per method, in the proportion the original tenders paid.
   */
  refundTenders?: { method: string; amount: MoneyInput }[]
  /**
   * The part of a refund that was paid for with the deposit of an appointment
   * (station 4.11).
   *
   * The money of a deposit is money of the customer: it goes back to the
   * liability of the customer, never to the drawer of the till. The share of
   * a receipt that WAS booked goes back to the liability it was booked on, and
   * the share of a receipt that was never booked goes back to the account it
   * came in through (the mirror of the rule of the application).
   */
  refundAllocations?: { accountId: string; amount: MoneyInput }[]
  /**
   * The part of a refund that reduces the receivable of the customer
   * (station 3.4, decision D4): the return of a sale that was put on the
   * account of a customer. It is not money: the customer owes less.
   */
  refundReceivableAmount?: MoneyInput
  /**
   * The part of a refund that goes to the store credit of the customer
   * (station 3.4, decision D4): the return of a sale that is settled. It is
   * not money either: it is the liability of the customer that grows.
   */
  refundStoreCreditAmount?: MoneyInput
  /**
   * The money of the gift card items of the sale (station 3.4).
   *
   * A gift card item is not revenue: the sale creates a liability of the gift
   * cards, and that liability is credited in the voucher of the sale instead
   * of the revenue. The tenders of the sale are posted once, on the account of
   * their own method, so a KNET tender is never posted to the cash account.
   */
  giftCardItemAmount?: MoneyInput
}

/**
 * Posts a sale to the General Ledger.
 *
 * Standard sale entries:
 *   Dr Accounts Receivable / Cash    [total]
 *   Cr Sales Revenue                 [subtotal - discount]
 *   Cr Tax Payable                   [tax] (if any)
 *
 * If payment received at time of sale:
 *   Dr Cash/Bank                     [amountPaid]
 *   Cr Accounts Receivable           [amountPaid]
 */
export async function postSaleToGL(
  tx: DbOrTx,
  tenantId: string,
  data: SalePostingData
): Promise<string[] | null> {
  const config = data.accountingConfig !== undefined
    ? data.accountingConfig
    : await getAccountingConfig(tx, tenantId)
  if (!config) return null
  const outcome=await postIfEnabled(config,async()=>{

  const voucherType = data.isReturn ? 'refund' : 'sale'
  // Round 2 (finding 6): the guard below is a read-then-write — two concurrent
  // postings of the same voucher could both read zero original entries and
  // both write a voucher of their own. The transaction-scoped advisory lock
  // serializes the duplicates inside the same transaction: the second waiter
  // re-reads the entries the first one wrote and returns them instead of
  // writing again. It is released with the transaction, so a rollback leaves
  // no lock behind.
  const voucherLockKey = `gl_voucher:${tenantId}:${voucherType}:${data.saleId}`
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${voucherLockKey}, 0))`)
  const existingEntries = await tx.select({
    id: glEntries.id,
    remarks: glEntries.remarks,
    voucherNumber: glEntries.voucherNumber,
  })
    .from(glEntries)
    .where(and(
      eq(glEntries.tenantId, tenantId),
      eq(glEntries.voucherType, voucherType),
      eq(glEntries.voucherId, data.saleId),
    ))
  const originalEntries = existingEntries.filter(
    (entry: { remarks?: string | null; voucherNumber?: string | null }) =>
      !entry.remarks?.startsWith('Reversal:') &&
      !entry.voucherNumber?.startsWith('REV-'),
  )
  if (originalEntries.length > 0) {
    return originalEntries.map((entry: { id: string }) => entry.id)
  }

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const currency = await getTenantCurrency(tx, tenantId)

  // The cash account of the company is only needed by a posting that moves
  // money of the drawer: a tender in cash, the change that leaves it, or a
  // refund that is paid out of it. A card, KNET or bank transfer sale posts to
  // the account of its own method and never touches the cash account, so a
  // company that keeps none can still sell.
  const hasTenderList = Boolean(data.tenders && data.tenders.length > 0)
  const cashPayment = normalizeMethodKey(data.paymentMethod) === 'cash'
    && compareMoney(moneyText(data.amountPaid, currency), '0', currency) > 0
  const cashInvolved = data.isReturn
    || (hasTenderList
      ? data.tenders!.some((tender) => normalizeMethodKey(tender.method) === 'cash')
      : cashPayment)
    || compareMoney(moneyText(data.changeAmount ?? '0', currency), '0', currency) > 0

  /** The cash account of the company, or the typed refusal when it keeps none. */
  const requireCashAccountId = (): string => {
    if (!config.defaultCashAccountId) {
      throw new Error('GL_ACCOUNTS_MISSING: Cannot post a payment — missing Cash account. Configure in Settings → Accounting.')
    }
    return config.defaultCashAccountId
  }

  // Require minimum accounts configured
  if (!config.defaultIncomeAccountId || !config.defaultReceivableAccountId || (cashInvolved && !config.defaultCashAccountId)) {
    const missing = [
      !config.defaultIncomeAccountId && 'Sales Revenue',
      !config.defaultReceivableAccountId && 'Accounts Receivable',
      cashInvolved && !config.defaultCashAccountId && 'Cash',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post sale — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }
  const deliveryFee = moneyText(data.deliveryFee ?? '0', currency)
  let deliveryFeePosting: { accountId: string; amount: string } | undefined
  if (!data.isReturn && !data.excessSettlement && compareMoney(deliveryFee, '0', currency) > 0) {
    let accountId: string | null = config.deliveryRevenueAccountId
    if (!accountId) {
      const [account] = await tx.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(
        eq(chartOfAccounts.tenantId, tenantId),
        inArray(chartOfAccounts.accountNumber, ['4130', '4300']),
        eq(chartOfAccounts.rootType, 'income'),
        eq(chartOfAccounts.isGroup, false),
        eq(chartOfAccounts.isActive, true),
      )).orderBy(chartOfAccounts.accountNumber, chartOfAccounts.id).limit(1)
      accountId = account?.id ?? null
    }
    deliveryFeePosting = { accountId: accountId ?? config.defaultIncomeAccountId, amount: deliveryFee }
  }

  // Fix round 4 (3): a caller that already resolved the cost center of the
  // voucher under its own locks (create-invoice, before its INV counter) sets
  // `skipDefaultCostCenterFallback`, so the fallback of the settings is not
  // re-applied here after those locks.
  const costCenterId = data.skipDefaultCostCenterFallback
    ? (data.costCenterId ?? null)
    : (data.costCenterId || config.defaultCostCenterId || null)
  // Round 2 (finding 3) / R2 fix: the active non-group `cost_centers` FOR
  // SHARE guard applies to `strictAccounts` callers (such as sales-order
  // `create-invoice`, which already locked `cost_centers` FOR SHARE before
  // `INSERT sales` / slot 12). Legacy and POS callers outside `strictAccounts`
  // keep their existing behavior and never acquire a late `defaultCostCenterId`
  // row lock after `tenant_usage`.
  if (costCenterId && data.strictAccounts) {
    // Round 3 (fix 3): the row is taken FOR SHARE so a concurrent deactivate
    // cannot slip between this check and the voucher lines it guards.
    const [costCenter] = await tx.select({ id: costCenters.id })
      .from(costCenters)
      .where(and(
        eq(costCenters.id, costCenterId),
        eq(costCenters.tenantId, tenantId),
        eq(costCenters.isActive, true),
        eq(costCenters.isGroup, false),
      ))
      .for('share')
      .limit(1)
    if (!costCenter) {
      throw new GLAccountInvalidError('Cost center must be an active non-group cost center of this company.')
    }
  }
  const entries: GLEntryInput[] = []
  const fundingBankAccountIds = new Set<string>()

  if(data.splitInvoice || data.strictAccounts){
    const needsCost=compareMoney(data.costOfGoodsSold,'0',currency)>0
    const usesGift=data.paymentMethod==='gift_card'||data.tenders?.some(tender=>tender.method==='gift_card')
    if(needsCost&&(!config.defaultCOGSAccountId||!config.defaultStockAccountId||
      config.defaultCOGSAccountId===config.defaultStockAccountId))
      throw new Error('GL_ACCOUNTS_MISSING: Inventory and cost of sales accounts required')
    if(usesGift&&!config.defaultGiftCardLiabilityAccountId)
      throw new Error('GL_ACCOUNTS_MISSING: Gift Card Liability required')
    // Round 3 (fix 1): a zero-amount component carries no ledger line, so it
    // cannot block the voucher. Only the positive components must name their
    // account; a breakdown of nothing but zero components still posts no tax
    // line and keeps the default-account refusal.
    if (compareMoney(data.tax, '0', currency) > 0 && !config.defaultTaxAccountId) {
      const positiveComponents = (data.taxBreakdown ?? []).filter(
        (component) => compareMoney(moneyText(component.amount, currency), '0', currency) > 0,
      )
      if (positiveComponents.length === 0 || positiveComponents.some((component) => !component.accountId)) {
        throw new Error('GL_ACCOUNTS_MISSING: Tax account required')
      }
    }
  }

  // Build tax entries — per-account breakdown or single fallback
  //
  // The amounts of the tax lines stay decimal text: they are written to a
  // column that keeps three decimals, and a text never carries the noise of a
  // float on the way.
  const taxEntries: { accountId: string; amount: string; remark: string }[] = []

  if (!data.excessSettlement && data.taxBreakdown && data.taxBreakdown.length > 0) {
    // Group breakdown items by accountId (fallback to defaultTaxAccountId).
    // The payload holds numbers (written before the money module) or decimal text.
    // The group totals are exact: they are added at the currency's decimals.
    const byAccount = new Map<string, string>()
    for (const item of data.taxBreakdown) {
      const acctId = item.accountId || config.defaultTaxAccountId
      if (!acctId) continue
      const amount = moneyText(item.amount, currency)
      if (compareMoney(amount, '0', currency) <= 0) continue
      byAccount.set(acctId, addMoney(byAccount.get(acctId) || '0', amount, currency))
    }
    for (const [acctId, amount] of byAccount) {
      taxEntries.push({ accountId: acctId, amount, remark: 'Tax collected on sale' })
    }
  } else if (!data.excessSettlement && compareMoney(data.tax, '0', currency) > 0 && config.defaultTaxAccountId) {
    // Legacy single-account fallback
    taxEntries.push({ accountId: config.defaultTaxAccountId, amount: moneyText(data.tax, currency), remark: 'Tax collected on sale' })
  }

  const totalTaxPosted = sumMoney(taxEntries.map((e) => e.amount), currency)
  // Station 3.4: the money of the gift card items of the sale is the liability
  // of the gift cards the sale creates, not revenue. It leaves the revenue and
  // is credited to the liability account of the gift cards, in the voucher of
  // the sale itself.
  const giftCardItemAmount = moneyText(data.giftCardItemAmount ?? '0', currency)
  if (data.isReturn && data.deliveryFeeReturnAgainst) {
    // Use the original voucher so a change to the chart cannot redirect the reversal.
    const [originalFee] = await tx.select({ accountId: glEntries.accountId, amount: glEntries.credit })
      .from(glEntries).where(and(
        eq(glEntries.tenantId, tenantId),
        eq(glEntries.voucherType, 'sale'),
        eq(glEntries.voucherId, data.deliveryFeeReturnAgainst),
        eq(glEntries.remarks, DELIVERY_FEE_REVENUE_REMARK),
      )).limit(1)
    deliveryFeePosting = originalFee
  }
  if (deliveryFeePosting) {
    entries.push({
      accountId: deliveryFeePosting.accountId,
      ...(data.isReturn ? { debit: deliveryFeePosting.amount } : { credit: deliveryFeePosting.amount }),
      costCenterId,
      remarks: data.isReturn ? 'Delivery fee reversal on return' : DELIVERY_FEE_REVENUE_REMARK,
    })
  }
  // The rest of the invoice goes to sales revenue after the separate credits.
  const adjustedNetRevenue = subMoney(
    subMoney(moneyText(data.total, currency), totalTaxPosted, currency),
    addMoney(giftCardItemAmount, deliveryFeePosting?.amount ?? '0', currency),
    currency,
  )
  const feeMakesRevenueNegative = deliveryFeePosting && compareMoney(adjustedNetRevenue, '0', currency) < 0
  // Station 5.2: the accepted service of a restaurant sale is classified
  // inside the existing sales revenue account. The ordinary revenue is the
  // remaining adjusted net revenue after the service classification.
  const rawService = moneyText(data.serviceAmount ?? '0', currency)
  const effectiveService = compareMoney(rawService, '0', currency) > 0 ? rawService : moneyText('0', currency)
  const hasService = compareMoney(effectiveService, '0', currency) > 0
  const restaurantContext = !data.excessSettlement && (data.serviceAmount !== undefined || hasService)
  const ordinaryRevenue = subMoney(adjustedNetRevenue, effectiveService, currency)
  const originalServicePosting = data.originalServicePosting ?? null
  const serviceRevenueAccountId = data.isReturn && originalServicePosting
    ? originalServicePosting.accountId
    : config.defaultIncomeAccountId
  const serviceRevenueCostCenterId = data.isReturn && originalServicePosting
    ? originalServicePosting.costCenterId
    : costCenterId

  if (data.isReturn) {
    // Return/refund: reverse the original entries
    // Dr Sales Revenue (reduce revenue)
    if (restaurantContext) {
      if (hasService) {
        entries.push({
          accountId: serviceRevenueAccountId,
          debit: effectiveService,
          costCenterId: serviceRevenueCostCenterId,
          remarks: 'Service charge reversal',
          lineKind: 'service_charge',
        })
      }
      if (!hasService || compareMoney(ordinaryRevenue, '0', currency) !== 0) {
        entries.push({
          accountId: config.defaultIncomeAccountId,
          ...(compareMoney(ordinaryRevenue, '0', currency) < 0
            ? { credit: subMoney('0', ordinaryRevenue, currency) }
            : { debit: ordinaryRevenue }),
          costCenterId,
          remarks: 'Sales return',
          lineKind: 'goods',
        })
      }
    } else {
      entries.push({
        accountId: config.defaultIncomeAccountId,
        ...(feeMakesRevenueNegative
          ? { credit: subMoney('0', adjustedNetRevenue, currency) }
          : { debit: adjustedNetRevenue }),
        costCenterId,
        remarks: 'Sales return',
      })
    }

    // Dr Tax Payable (reduce tax) — per-account entries
    for (const te of taxEntries) {
      entries.push({
        accountId: te.accountId,
        debit: te.amount,
        costCenterId,
        remarks: 'Tax reversal on return',
      })
    }

    // Cr Accounts Receivable / Cash (refund) — resolve from Modes of Payment
    // Use refundMethod (actual refund method) instead of paymentMethod (original sale method)
    const refundPaymentMethod = data.refundMethod || data.paymentMethod

    // Station 3.4 (decision D4): the part of the return that is not money.
    // The money that was handed over is paid back over the tenders of the
    // original sale; the rest of the return reduces what the customer still
    // owes, or goes to the store credit of the customer.
    const refundReceivable = moneyText(data.refundReceivableAmount ?? '0', currency)
    const refundStoreCredit = moneyText(data.refundStoreCreditAmount ?? '0', currency)
    // The part of the refund that the deposit of the appointment paid for: it
    // is credited on the liability of the customer, never on the drawer.
    const depositRefunds = (data.refundAllocations ?? []).map(allocation => ({
      accountId: allocation.accountId, amount: moneyText(allocation.amount, currency),
    }))
    const depositRefundTotal = sumMoney(depositRefunds.map(allocation => allocation.amount), currency)

    if (data.refundTenders && data.refundTenders.length > 0) {
      // Station 3.4 (decision D3): the refund of a sale that was paid with
      // several tenders is split by the server. Every method of the original
      // sale gets its own credit line, on the account of its own mode of
      // payment.
      for (const tender of data.refundTenders) {
        const refundAccountId = await resolveRefundAccount(tx, tenantId, tender.method, config)
        entries.push({
          accountId: refundAccountId,
          credit: tender.amount,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          // Station R36: the line of a KNET refund carries the tag of the
          // money of the bank.
          paymentTag: isKnet(tender.method) ? 'knet' : undefined,
          remarks: `Refund to customer (${tender.method})`,
        })
      }
    } else if (compareMoney(refundReceivable, '0', currency) === 0 && compareMoney(refundStoreCredit, '0', currency) === 0) {
      // The refund of a sale that was paid with one method: the whole
      // return is paid back on the account of that method. The part of the
      // return that the deposit of the appointment paid for goes back to the
      // deposit and never to the drawer of the till: a sale that was paid in
      // full by its deposit never credits a cash account, because no money
      // ever left the drawer.
      const cashRefund = subMoney(moneyText(data.total, currency), depositRefundTotal, currency)
      if (compareMoney(cashRefund, '0', currency) > 0) {
        const refundAccountId = await resolveRefundAccount(tx, tenantId, refundPaymentMethod, config)
        entries.push({
          accountId: refundAccountId,
          credit: cashRefund,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          // Station R36: the line of a KNET refund carries the tag of the
          // money of the bank.
          paymentTag: isKnet(refundPaymentMethod) ? 'knet' : undefined,
          remarks: 'Refund to customer',
        })
      }
    }

    // Station 4.11: the part of the return that the deposit of the
    // appointment paid for. The money of a deposit is money of the customer:
    // it goes back to the liability of the customer and never to the drawer
    // of the till.
    for (const allocation of depositRefunds) {
      entries.push({
        accountId: allocation.accountId,
        credit: allocation.amount,
        partyType: data.customerId ? 'customer' : null,
        partyId: data.customerId || null,
        costCenterId: data.costCenterId || null,
        remarks: 'Deposit of the appointment returned to the customer',
      })
    }

    // Station 3.4 (decision D4): the part of the return that reduces what
    // the customer still owes on the sale. The receivable of the customer
    // goes down, so the sale is settled by its own return.
    if (compareMoney(refundReceivable, '0', currency) > 0) {
      entries.push({
        accountId: config.defaultReceivableAccountId,
        credit: refundReceivable,
        partyType: data.customerId ? 'customer' : null,
        partyId: data.customerId || null,
        costCenterId,
        remarks: 'Return reduces the receivable of the customer',
      })
    }

    // Station 3.4 (decision D4): the part of the return that goes to the
    // store credit of the customer. The liability of the customer grows.
    if (compareMoney(refundStoreCredit, '0', currency) > 0) {
      const advanceAccountId = config.defaultAdvanceReceivedAccountId
      if (!advanceAccountId) {
        throw new Error('GL_ACCOUNTS_MISSING: Cannot post a return to the store credit \u2014 missing Customer Advances account. Configure in Settings \u2192 Accounting.')
      }
      entries.push({
        accountId: advanceAccountId,
        credit: refundStoreCredit,
        partyType: data.customerId ? 'customer' : null,
        partyId: data.customerId || null,
        costCenterId,
        remarks: 'Return credited to the store credit of the customer',
      })
    }

    // COGS reversal: Dr Stock/Inventory, Cr COGS (returns goods to stock)
    if (compareMoney(data.costOfGoodsSold, '0', currency) > 0 && config.defaultCOGSAccountId && config.defaultStockAccountId
        && config.defaultCOGSAccountId !== config.defaultStockAccountId) {
      entries.push({
        accountId: config.defaultStockAccountId,
        debit: data.costOfGoodsSold,
        costCenterId,
        remarks: 'Inventory restored on return',
      })
      entries.push({
        accountId: config.defaultCOGSAccountId,
        credit: data.costOfGoodsSold,
        costCenterId,
        remarks: 'COGS reversal on return',
      })
    }
  } else {
    // Normal sale
    // Dr Accounts Receivable for full amount
    if (!data.excessSettlement) {
      entries.push({
        accountId: config.defaultReceivableAccountId,
        debit: data.total,
        partyType: data.customerId ? 'customer' : null,
        partyId: data.customerId || null,
        costCenterId,
        remarks: 'Sale receivable',
      })
    }

    // Cr Sales Revenue (adjusted so credits always balance against total)
    if (restaurantContext) {
      if (hasService) {
        entries.push({
          accountId: config.defaultIncomeAccountId,
          credit: effectiveService,
          costCenterId,
          remarks: 'Service charge revenue',
          lineKind: 'service_charge',
        })
      }
      if (!hasService || compareMoney(ordinaryRevenue, '0', currency) !== 0) {
        entries.push({
          accountId: config.defaultIncomeAccountId,
          ...(compareMoney(ordinaryRevenue, '0', currency) < 0
            ? { debit: subMoney('0', ordinaryRevenue, currency) }
            : { credit: ordinaryRevenue }),
          costCenterId,
          remarks: 'Sales revenue',
          lineKind: 'goods',
        })
      }
    } else if (!data.excessSettlement) {
      entries.push({
        accountId: config.defaultIncomeAccountId,
        ...(feeMakesRevenueNegative
          ? { debit: subMoney('0', adjustedNetRevenue, currency) }
          : { credit: adjustedNetRevenue }),
        costCenterId,
        remarks: 'Sales revenue',
      })
    }

    // Station 3.4: the gift card items of the sale create a liability of the
    // gift cards. The liability is credited in the voucher of the sale, so
    // the tenders of the sale are posted once, on the account of their own
    // method.
    if (!data.excessSettlement && compareMoney(giftCardItemAmount, '0', currency) > 0) {
      if (!config.defaultGiftCardLiabilityAccountId) {
        throw new Error('GL_ACCOUNTS_MISSING: Cannot post a sale with gift card items — missing Gift Card Liability account. Configure in Settings → Accounting.')
      }
      entries.push({
        accountId: config.defaultGiftCardLiabilityAccountId,
        credit: giftCardItemAmount,
        costCenterId,
        remarks: 'Gift card liability created',
      })
    }

    // Cr Tax Payable — per-account entries
    for (const te of taxEntries) {
      entries.push({
        accountId: te.accountId,
        credit: te.amount,
        costCenterId,
        remarks: te.remark,
      })
    }

    const advanceAccountId = config.defaultAdvanceReceivedAccountId
    const overpaymentCredit = moneyText(data.overpaymentCredit ?? '0', currency)
    if (compareMoney(overpaymentCredit, '0', currency) > 0 && !advanceAccountId) {
      throw new GLAccountsMissingError('Cannot post a sale with customer overpayment — missing Customer Advances account. Configure in Settings → Accounting.')
    }
    const overpayment = advanceAccountId && compareMoney(overpaymentCredit, '0', currency) > 0
      ? overpaymentCredit
      : moneyText('0', currency)
    // The overpayment that was credited to the customer is never more than the
    // money that was handed over.
    const paidText = moneyText(data.amountPaid, currency)
    const cashOverpayment = compareMoney(overpayment, paidText, currency) > 0
      ? paidText
      : overpayment

    // A list already supplies net amountPaid. A single cash payment supplies gross.
    // The change the cashier gave back leaves the cash account: the cash that
    // stays in the drawer is the net of the cash tender.
    const change = moneyText(data.changeAmount ?? '0', currency)
    const singleCashWithChange = !hasTenderList && data.paymentMethod === 'cash'
      && compareMoney(change, '0', currency) > 0
      && compareMoney(change, paidText, currency) <= 0
    const tenders = singleCashWithChange ? [{ method: 'cash', amount: paidText }] : data.tenders
    if (tenders && tenders.length > 0) {
      // Station 3.4: a sale that is paid with several tenders keeps one debit
      // line per tender, each on the account of the mode of payment of that
      // tender. The amount of a tender is the gross amount the customer
      // handed over.
      let cashAccountId: string | null = null
      const sellsGiftCards = compareMoney(giftCardItemAmount, '0', currency) > 0
      let nonGiftCardPayable = subMoney(data.total, giftCardItemAmount, currency)
      // Station 3.4: the money of the gift cards the sale creates is paid by
      // the tenders of the sale. Only the part of a tender that funds a gift
      // card is bound to the rules of the gift card funding; the part that
      // pays for the ordinary goods of the sale goes to the account of the
      // mode of payment of the tender, the way it always did.
      const funding = splitGiftCardFunding(
        tenders.map((tender) => ({
          method: tender.method,
          amount: moneyText(tender.amount, currency),
        })),
        sellsGiftCards ? giftCardItemAmount : moneyText('0', currency),
        change,
        currency,
      )
      if (compareMoney(funding.unfunded, '0', currency) > 0) {
        // The money of the gift cards the sale creates is not funded by the
        // tenders that bring money in: something that is not money would fund
        // the liability, and the ledger would carry a liability without money
        // behind it.
        throw new GiftCardTenderIsLiabilityError()
      }
      for (const [index, tender] of tenders.entries()) {
        const spendsGiftCard = normalizeMethodKey(tender.method) === 'gift_card'
        if (sellsGiftCards && spendsGiftCard) {
          // Gift card tenders can settle the rest of the invoice without funding the new liability.
          nonGiftCardPayable = subMoney(nonGiftCardPayable, tender.amount, currency)
          if (compareMoney(nonGiftCardPayable, '0', currency) < 0) throw new GiftCardTenderIsLiabilityError()
        }
        // The part of the tender that funds the gift cards of the sale goes to
        // the account of the gift card funding; the rest of the tender pays
        // for the ordinary goods and goes to the account of its own method.
        const giftCardPart = funding.legs[index].giftCard
        const ordinaryPart = funding.legs[index].ordinary
        const giftCardAccountId = compareMoney(giftCardPart, '0', currency) > 0
          ? await resolveGiftCardTenderAccount(tx, tenantId, tender.method, config)
          : null
        // A card or bank transfer that funds a gift card must still be an
        // active bank account of the company on the LOCKED row, whether or not
        // the sale retained an excess.
        const fundingMethod = normalizeMethodKey(tender.method)
        if (giftCardAccountId && (fundingMethod === 'card' || fundingMethod === 'bank_transfer')) {
          fundingBankAccountIds.add(giftCardAccountId)
        }
        const ordinaryAccountId = compareMoney(ordinaryPart, '0', currency) > 0
          ? await resolveTenderAccount(tx, tenantId, spendsGiftCard ? 'gift_card' : tender.method, config)
          : null
        // A tender that lands on one account keeps one line: the money of the
        // tender is never written twice and never lost.
        const legs = giftCardAccountId && ordinaryAccountId && giftCardAccountId === ordinaryAccountId
          ? [{ accountId: giftCardAccountId, amount: addMoney(giftCardPart, ordinaryPart, currency) }]
          : [
            ...(giftCardAccountId ? [{ accountId: giftCardAccountId, amount: giftCardPart }] : []),
            ...(ordinaryAccountId ? [{ accountId: ordinaryAccountId, amount: ordinaryPart }] : []),
          ]
        for (const leg of legs) {
          entries.push({
            accountId: leg.accountId,
            debit: leg.amount,
            costCenterId,
            // Station R36: the line of a KNET tender carries the tag of the
            // money of the bank, and the writer checks the LOCKED row of its
            // account before it writes the voucher.
            paymentTag: isKnet(tender.method) ? 'knet' : undefined,
            remarks: `Payment received (${tender.method})`,
          })
        }
        if (tender.method === 'cash') cashAccountId = ordinaryAccountId ?? giftCardAccountId
      }

      if (compareMoney(change, '0', currency) > 0) {
        const changeAccountId = cashAccountId ?? await resolveTenderAccount(tx, tenantId, 'cash', config)
        entries.push({
          accountId: changeAccountId,
          credit: change,
          costCenterId,
          remarks: 'Change given to the customer',
        })
      }

      const netPaid = singleCashWithChange ? subMoney(paidText, change, currency) : paidText
      const tenderReceivableCredit = subMoney(netPaid, cashOverpayment, currency)
      if (compareMoney(tenderReceivableCredit, '0', currency) > 0) {
        entries.push({
          accountId: config.defaultReceivableAccountId,
          credit: tenderReceivableCredit,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          remarks: 'Payment against sale',
        })
      }
    } else if (compareMoney(data.amountPaid, '0', currency) > 0) {
      // If payment received immediately (cash/card/gift_card), settle the receivable
      let resolvedPaymentAccountId: string

      if (data.preparedPaymentAccountId) {
        // The retained tender and the gift-card face were resolved from one
        // accounting configuration and planned together; use that same
        // account instead of re-reading the mode mapping after the first
        // voucher has written.
        resolvedPaymentAccountId = data.preparedPaymentAccountId
      } else if (data.paymentMethod === 'gift_card' && config.defaultGiftCardLiabilityAccountId) {
        // Gift card payment: reduce the liability (someone previously bought this card)
        resolvedPaymentAccountId = config.defaultGiftCardLiabilityAccountId
      } else if (isKnet(data.paymentMethod)) {
        // Station R36: the money of a KNET tender is money of the bank of the
        // company, never money of the drawer: the account is resolved BEFORE
        // the mode of payment of the method is read.
        resolvedPaymentAccountId = await resolveKnetBankAccount(tx, tenantId, config)
      } else {
        // Resolve from Modes of Payment default account
        const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, data.paymentMethod)
        if (modeAccount) {
          resolvedPaymentAccountId = modeAccount
        } else if (data.paymentMethod === 'cash') {
          resolvedPaymentAccountId = requireCashAccountId()
        } else if (
          data.paymentMethod === 'bank_transfer' ||
          data.paymentMethod === 'card'
        ) {
          resolvedPaymentAccountId = config.defaultBankAccountId ?? requireCashAccountId()
        } else {
          console.warn(`[GL] No Mode of Payment found for method "${data.paymentMethod}" (tenant: ${tenantId}). Falling back to default Cash account.`)
          resolvedPaymentAccountId = requireCashAccountId()
        }
      }

      // A tender whose money is money of the bank needs a bank account of the
      // company. When the company has neither the account of the method nor a
      // cash account to fall back on, the posting is refused with the code of
      // the setting that has to be fixed, instead of writing a line without an
      // account.
      if (!resolvedPaymentAccountId) {
        throw new Error('GL_ACCOUNTS_MISSING: Cannot post a payment — missing Cash account. Configure in Settings → Accounting.')
      }
      if (compareMoney(giftCardItemAmount, '0', currency) > 0) {
        const method = normalizeMethodKey(data.paymentMethod)
        if (method === 'card' || method === 'bank_transfer') {
          fundingBankAccountIds.add(resolvedPaymentAccountId)
        }
      }

      const receivableCredit = subMoney(data.amountPaid, cashOverpayment, currency)

      // Dr Cash/Bank/Gift Card Liability
      entries.push({
        accountId: resolvedPaymentAccountId,
        debit: data.amountPaid,
        costCenterId,
        // Station R36: the line of a KNET tender carries the tag of the money
        // of the bank, and the writer checks the LOCKED row of its account.
        paymentTag: isKnet(data.paymentMethod) ? 'knet' : undefined,
        remarks: `Payment received (${data.paymentMethod})`,
      })

      // Cr Accounts Receivable
      if (compareMoney(receivableCredit, '0', currency) > 0) {
        entries.push({
          accountId: config.defaultReceivableAccountId,
          credit: receivableCredit,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          remarks: 'Payment against sale',
        })
      }
    }

    // Cr Customer Advance (overpayment kept as store credit)
    if (compareMoney(overpayment, '0', currency) > 0 && advanceAccountId) {
      entries.push({
        accountId: advanceAccountId,
        credit: overpayment,
        partyType: data.customerId ? 'customer' : null,
        partyId: data.customerId || null,
        costCenterId,
        remarks: 'Customer overpayment credited to advance',
      })
    }

    // If customer credit (store credit/advance) used, settle that portion of receivable
    //
    // The money that settles the sale with the advance of the customer needs
    // the account of the advance: without it the receivable of the sale would
    // stay open and the voucher would not balance. A company without the
    // account is refused with GL_ACCOUNTS_MISSING, exactly the way a return
    // to the store credit is refused above: the line is never skipped
    // silently (fix round 1, item 1).
    if (!data.excessSettlement && compareMoney(data.creditAmount, '0', currency) > 0) {
      // The accounts the advance was credited to: the accounts the caller
      // names, or the account of the company when it names none.
      const creditAllocations = data.creditAllocations && data.creditAllocations.length > 0
        ? data.creditAllocations
        : advanceAccountId
          ? [{ accountId: advanceAccountId, amount: data.creditAmount }]
          : []
      if (creditAllocations.length === 0) {
        throw new Error('GL_ACCOUNTS_MISSING: Cannot post a sale settled with customer credit — missing Customer Advances account. Configure in Settings → Accounting.')
      }
      // The accounts add up to the money that settles the sale: a voucher
      // that does not balance is never written.
      const allocatedTotal = sumMoney(
        creditAllocations.map((allocation) => moneyText(allocation.amount, currency)),
        currency,
      )
      if (compareMoney(allocatedTotal, moneyText(data.creditAmount, currency), currency) !== 0) {
        throw new Error('GL_ACCOUNTS_MISSING: The accounts of the customer advance do not add up to the money that settles the sale.')
      }
      // Dr Customer Advance/Deposit (liability reduction)
      for (const allocation of creditAllocations) {
        entries.push({
          accountId: allocation.accountId,
          debit: allocation.amount,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          remarks: 'Customer credit applied to sale',
        })
      }

      // Cr Accounts Receivable for the credit that settled this sale.
      const creditOverpayment = subMoney(overpayment, cashOverpayment, currency)
      const receivableCredit = subMoney(data.creditAmount, creditOverpayment, currency)
      if (compareMoney(receivableCredit, '0', currency) > 0) {
        entries.push({
          accountId: config.defaultReceivableAccountId,
          credit: receivableCredit,
          partyType: data.customerId ? 'customer' : null,
          partyId: data.customerId || null,
          costCenterId,
          remarks: 'Receivable settled by customer credit',
        })
      }
    }

    // COGS entries: Dr Cost of Goods Sold, Cr Stock/Inventory
    // Only post if both accounts are configured and they are different accounts
    if (!data.excessSettlement && compareMoney(data.costOfGoodsSold, '0', currency) > 0 && config.defaultCOGSAccountId && config.defaultStockAccountId
        && config.defaultCOGSAccountId !== config.defaultStockAccountId) {
      entries.push({
        accountId: config.defaultCOGSAccountId,
        debit: data.costOfGoodsSold,
        costCenterId,
        remarks: 'Cost of goods sold',
      })
      entries.push({
        accountId: config.defaultStockAccountId,
        credit: data.costOfGoodsSold,
        costCenterId,
        remarks: 'Inventory reduction on sale',
      })
    }
  }

  const accountChecks: GLAccountExpectation[] = []
  const preparedBankCheck = preparedBankAccountCheck(
    tenantId,
    data.paymentMethod,
    data.preparedPaymentAccountId,
  )
  if (preparedBankCheck && entries.some((entry) => entry.accountId === preparedBankCheck.accountId)) {
    accountChecks.push(preparedBankCheck)
  }
  for (const accountId of fundingBankAccountIds) {
    if (accountChecks.some((check) => check.accountId === accountId)) continue
    if (!entries.some((entry) => entry.accountId === accountId)) continue
    accountChecks.push(bankAccountCheck(tenantId, accountId))
  }
  if (!data.isReturn && deliveryFeePosting) {
    accountChecks.push({
      accountId: deliveryFeePosting.accountId,
      check(account) {
        if (!account || account.tenantId !== tenantId || account.rootType !== 'income' ||
          account.isGroup || !account.isActive) {
          throw new GLAccountInvalidError('Delivery revenue requires an active posting income account.')
        }
      },
    })
  }
  if (restaurantContext) {
    const checked = new Set<string>()
    const addIncomeAccountCheck = (accountId: string) => {
      if (checked.has(accountId)) return
      checked.add(accountId)
      accountChecks.push({
        accountId,
        check(account) {
          if (!account) {
            throw new GLAccountInvalidError(
              'The Sales Revenue account of this company does not exist. Go to Settings → Accounting to configure default accounts.',
            )
          }
          if (account.tenantId !== tenantId) {
            throw new GLAccountInvalidError(
              'The Sales Revenue account of this company does not belong to this company. Go to Settings → Accounting to configure default accounts.',
            )
          }
          if (!account.isActive) {
            throw new GLAccountInvalidError(
              'The Sales Revenue account of this company is not an active account of the ledger. Go to Settings → Accounting to configure default accounts.',
            )
          }
          if (account.isGroup) {
            throw new GLAccountInvalidError(
              'The Sales Revenue account of this company is a group of accounts, and a group never carries a voucher. Go to Settings → Accounting to configure default accounts.',
            )
          }
          if (account.rootType !== 'income') {
            throw new GLAccountInvalidError(
              'The Sales Revenue account of this company is not an income account of the ledger. Go to Settings → Accounting to configure default accounts.',
            )
          }
        },
      })
    }
    addIncomeAccountCheck(config.defaultIncomeAccountId)
    if (data.isReturn && originalServicePosting &&
        originalServicePosting.accountId !== config.defaultIncomeAccountId) {
      addIncomeAccountCheck(originalServicePosting.accountId)
    }
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.saleDate,
    voucherType,
    voucherId: data.saleId,
    voucherNumber: data.invoiceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
    accountChecks: accountChecks.length > 0 ? accountChecks : undefined,
  })
  })
  return outcome.result
}

/**
 * A collection on an invoice that was not paid in full.
 *
 * The voucher of the sale was posted when the sale was made: the revenue and
 * the receivable of the invoice are already in the ledger. The money that is
 * collected now is a payment on that invoice and nothing else:
 * - the money of every tender is debited on the account of its own method;
 * - the change comes out of the cash;
 * - the receivable of the invoice goes down by the money that settled it.
 */
interface SaleCollectionPostingData {
  saleId: string
  invoiceNumber: string
  saleDate: string // YYYY-MM-DD
  /** The money the customer handed over, per method. */
  tenders: { method: string; amount: MoneyInput }[]
  /** The change that was given back. */
  changeAmount?: MoneyInput
  /** The money that settled the invoice. */
  appliedAmount: MoneyInput
  customerId?: string | null
  costCenterId?: string | null
}

/**
 * Posts a collection on an invoice that was not paid in full.
 *
 * The rules are the rules of the voucher of a sale: every tender is debited
 * on the account of its own mode of payment, the change leaves the cash
 * account, and the receivable of the invoice is credited with the money that
 * settled it. Every amount is exact decimal text at the decimals of the
 * currency of the company.
 */
export async function postSaleCollectionToGL(
  tx: DbOrTx,
  tenantId: string,
  data: SaleCollectionPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultReceivableAccountId || !config.defaultCashAccountId) {
    const missing = [
      !config.defaultReceivableAccountId && 'Accounts Receivable',
      !config.defaultCashAccountId && 'Cash',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post a collection — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null
  const currency = await getTenantCurrency(tx, tenantId)
  const entries: GLEntryInput[] = []

  let cashAccountId: string | null = null
  for (const tender of data.tenders) {
    const tenderAccountId = await resolveTenderAccount(tx, tenantId, tender.method, config)
    if (tender.method === 'cash') cashAccountId = tenderAccountId
    entries.push({
      accountId: tenderAccountId,
      debit: tender.amount,
      costCenterId,
      // Station R36: the line of a KNET tender carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: isKnet(tender.method) ? 'knet' : undefined,
      remarks: `Payment received (${tender.method})`,
    })
  }

  // The change the cashier gave back leaves the cash account: the cash that
  // stays in the drawer is the net of the cash tender.
  const change = moneyText(data.changeAmount ?? '0', currency)
  if (compareMoney(change, '0', currency) > 0) {
    const changeAccountId = cashAccountId ?? await resolveTenderAccount(tx, tenantId, 'cash', config)
    entries.push({
      accountId: changeAccountId,
      credit: change,
      costCenterId,
      remarks: 'Change given to the customer',
    })
  }

  const applied = moneyText(data.appliedAmount, currency)
  if (compareMoney(applied, '0', currency) > 0) {
    entries.push({
      accountId: config.defaultReceivableAccountId,
      credit: applied,
      partyType: data.customerId ? 'customer' : null,
      partyId: data.customerId || null,
      costCenterId,
      remarks: 'Payment against sale',
    })
  }

  if (entries.length === 0) return null

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.saleDate,
    voucherType: 'payment',
    voucherId: data.saleId,
    voucherNumber: data.invoiceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

interface PurchasePostingData {
  purchaseId: string
  invoiceNumber: string
  purchaseDate: string
  subtotal: MoneyInput
  tax: MoneyInput
  discount: number
  total: MoneyInput
  amountPaid: number
  paymentMethod?: string
  supplierId?: string | null
  costCenterId?: string | null
  taxBreakdown?: { accountId: string | null; amount: MoneyInput }[]
  isReturn?: boolean
}

/**
 * Posts a purchase to the General Ledger.
 *
 * Purchase entries:
 *   Dr COGS / Expense           [subtotal - discount]
 *   Dr Tax (input tax)          [tax] (if any)
 *   Cr Accounts Payable         [total]
 *
 * If payment made:
 *   Dr Accounts Payable         [amountPaid]
 *   Cr Cash/Bank                [amountPaid]
 */
export async function postPurchaseToGL(
  tx: DbOrTx,
  tenantId: string,
  data: PurchasePostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostPurchases) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  // Use Stock/Inventory account (asset) for purchases, fallback to COGS if not set
  const purchaseDebitAccountId = config.defaultStockAccountId || config.defaultCOGSAccountId
  if (!purchaseDebitAccountId || !config.defaultPayableAccountId || !config.defaultCashAccountId) {
    const missing = [
      !purchaseDebitAccountId && 'Stock/Inventory or COGS',
      !config.defaultPayableAccountId && 'Accounts Payable',
      !config.defaultCashAccountId && 'Cash',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post purchase — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null
  const entries: GLEntryInput[] = []

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // Build tax entries — per-account breakdown or single fallback (mirrors postSaleToGL pattern)
  const taxEntries: { accountId: string; amount: string; remark: string }[] = []

  if (data.taxBreakdown && data.taxBreakdown.length > 0) {
    // Group breakdown items by accountId (fallback to defaultTaxAccountId).
    // The payload holds numbers (written before the money module) or decimal text.
    // The group totals are exact: they are added at the currency's decimals.
    const byAccount = new Map<string, string>()
    for (const item of data.taxBreakdown) {
      const acctId = item.accountId || config.defaultTaxAccountId
      if (!acctId) continue
      const amount = moneyText(item.amount, currency)
      if (compareMoney(amount, '0', currency) <= 0) continue
      byAccount.set(acctId, addMoney(byAccount.get(acctId) || '0', amount, currency))
    }
    for (const [acctId, amount] of byAccount) {
      taxEntries.push({ accountId: acctId, amount, remark: 'Input tax on purchase' })
    }
  } else if (compareMoney(data.tax, '0', currency) > 0 && config.defaultTaxAccountId) {
    // Legacy single-account fallback
    taxEntries.push({ accountId: config.defaultTaxAccountId, amount: moneyText(data.tax, currency), remark: 'Input tax on purchase' })
  }

  const totalTaxPosted = sumMoney(taxEntries.map((e) => e.amount), currency)
  // Net cost = total - all tax entries (ensures debits = credits)
  const adjustedNetCost = subMoney(data.total, totalTaxPosted, currency)

  if (data.isReturn) {
    // Purchase return: reverse the original entries
    // Cr Stock/Inventory (reduce inventory)
    entries.push({
      accountId: purchaseDebitAccountId,
      credit: adjustedNetCost,
      costCenterId,
      remarks: 'Purchase return - inventory returned',
    })

    // Cr Tax (reduce input tax) — per-account entries
    for (const taxEntry of taxEntries) {
      entries.push({
        accountId: taxEntry.accountId,
        credit: taxEntry.amount,
        costCenterId,
        remarks: 'Tax reversal on purchase return',
      })
    }

    // Dr Accounts Payable (reduce payable)
    entries.push({
      accountId: config.defaultPayableAccountId,
      debit: data.total,
      partyType: data.supplierId ? 'supplier' : null,
      partyId: data.supplierId || null,
      costCenterId,
      remarks: 'Purchase return - payable reduced',
    })
  } else {
    // Normal purchase
    // Dr Stock/Inventory (asset account for purchased goods)
    entries.push({
      accountId: purchaseDebitAccountId,
      debit: adjustedNetCost,
      costCenterId,
      remarks: 'Purchase - inventory received',
    })

    // Dr Tax (input) — per-account entries
    for (const taxEntry of taxEntries) {
      entries.push({
        accountId: taxEntry.accountId,
        debit: taxEntry.amount,
        costCenterId,
        remarks: taxEntry.remark,
      })
    }

    // Cr Accounts Payable
    entries.push({
      accountId: config.defaultPayableAccountId,
      credit: data.total,
      partyType: data.supplierId ? 'supplier' : null,
      partyId: data.supplierId || null,
      costCenterId,
      remarks: 'Purchase payable',
    })

    // If payment made immediately
    if (data.amountPaid > 0) {
      // M2: Resolve payment account from Modes of Payment, with fallback
      const purchaseMethod = data.paymentMethod || 'cash'
      let paymentAccountId: string
      if (isKnet(purchaseMethod)) {
        // Station R36: the money of a KNET amount is money of the bank of the
        // company, never money of the drawer: the account is a bank account of
        // the company, or the posting is refused (nothing is saved).
        paymentAccountId = await resolveKnetBankAccount(tx, tenantId, config)
      } else {
        const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, purchaseMethod)
        if (modeAccount) {
          paymentAccountId = modeAccount
        } else if (purchaseMethod === 'cash') {
          paymentAccountId = config.defaultCashAccountId
        } else if (purchaseMethod === 'bank_transfer' || purchaseMethod === 'card') {
          paymentAccountId = config.defaultBankAccountId || config.defaultCashAccountId
        } else {
          console.warn(`[GL] No Mode of Payment found for purchase method "${data.paymentMethod}" (tenant: ${tenantId}). Falling back to default Cash account.`)
          paymentAccountId = config.defaultCashAccountId
        }
      }

      // Dr Accounts Payable
      entries.push({
        accountId: config.defaultPayableAccountId,
        debit: data.amountPaid,
        partyType: data.supplierId ? 'supplier' : null,
        partyId: data.supplierId || null,
        costCenterId,
        remarks: 'Payment against purchase',
      })

      // Cr Cash/Bank
      entries.push({
        accountId: paymentAccountId,
        credit: data.amountPaid,
        costCenterId,
        // Station R36: the line of a KNET amount carries the tag of the
        // money of the bank, and the writer checks the LOCKED row of its
        // account before it writes the voucher.
        paymentTag: isKnet(purchaseMethod) ? 'knet' : undefined,
        remarks: `Payment made (${data.paymentMethod || 'cash'})`,
      })
    }
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.purchaseDate,
    voucherType: 'purchase',
    voucherId: data.purchaseId,
    voucherNumber: data.invoiceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

interface PaymentPostingData {
  paymentId: string
  paymentDate: string
  amount: number
  overpaymentCredit?: number
  paymentMethod: string
  partyType: 'customer' | 'supplier'
  partyId?: string | null // Optional for walk-in sales
  referenceNumber?: string
  costCenterId?: string | null
}

/**
 * Posts a standalone payment to the General Ledger.
 *
 * Customer payment (receiving money):
 *   Dr Cash/Bank          [amount]
 *   Cr Accounts Receivable [amount]
 *
 * Supplier payment (paying money):
 *   Dr Accounts Payable   [amount]
 *   Cr Cash/Bank          [amount]
 */
export async function postPaymentToGL(
  tx: DbOrTx,
  tenantId: string,
  data: PaymentPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  // The money of a KNET amount is money of the bank of the company, never
  // money of the drawer (R36, fix round 4, P5): the bank account is resolved
  // BEFORE the accounts of the voucher are read, and the cash account of the
  // company is NOT required for a KNET payment.
  //
  // The refusal of the resolver is the typed one of the ledger: the route
  // answers it with a 400 and the code of the refusal, and the transaction
  // of the caller rolls back.
  const knetPayment = isKnet(data.paymentMethod)
  const knetAccountId = knetPayment
    ? await resolveKnetBankAccount(tx, tenantId, config)
    : null

  const missing = [
    // The cash account is only needed by a payment that pays the drawer.
    !knetPayment && !config.defaultCashAccountId && 'Cash',
    !config.defaultReceivableAccountId && 'Accounts Receivable',
    !config.defaultPayableAccountId && 'Accounts Payable',
  ].filter(Boolean).join(', ')
  if (missing) {
    throw new GLAccountsMissingError(`Cannot post payment — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }
  // The check above guarantees these accounts; the locals carry the narrowed
  // types (the cash account is only guaranteed for a payment that is not KNET).
  const receivableAccountId = config.defaultReceivableAccountId as string
  const payableAccountId = config.defaultPayableAccountId as string
  const cashAccountId = config.defaultCashAccountId as string

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // Resolve payment account from Modes of Payment, then fall back to accounting settings
  let paymentAccountId: string
  if (knetAccountId) {
    // Station R36: the account was resolved above, before the accounts of the
    // voucher were read: the money of a KNET amount is money of the bank of
    // the company, never money of the drawer.
    paymentAccountId = knetAccountId
  } else {
    const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, data.paymentMethod)
    if (modeAccount) {
      paymentAccountId = modeAccount
    } else if (data.paymentMethod === 'cash') {
      paymentAccountId = cashAccountId
    } else if (
      data.paymentMethod === 'bank_transfer' ||
      data.paymentMethod === 'card' ||
      data.paymentMethod === 'online'
    ) {
      // The money of an online payment arrives on the account of the company,
      // so it is money of the bank and not money of the cash box.
      paymentAccountId = config.defaultBankAccountId || cashAccountId
    } else if (data.paymentMethod === 'gift_card' && config.defaultGiftCardLiabilityAccountId) {
      paymentAccountId = config.defaultGiftCardLiabilityAccountId
    } else {
      console.warn(`[GL] No Mode of Payment found for method "${data.paymentMethod}" (tenant: ${tenantId}). Falling back to default Cash account.`)
      paymentAccountId = cashAccountId
    }
  }

  const entries: GLEntryInput[] = []

  // The posted amount is the one the currency's decimals carry.
  const amount = moneyNumber(data.amount, currency)

  if (data.partyType === 'customer') {
    // Receiving money from customer
    entries.push({
      accountId: paymentAccountId,
      debit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: knetPayment ? 'knet' : undefined,
      remarks: `Payment from customer`,
    })
    const advanceAccountId = config.defaultAdvanceReceivedAccountId
    const overpaymentCredit = data.overpaymentCredit ?? 0
    const overpayment = advanceAccountId && overpaymentCredit > 0
      ? moneyNumber(overpaymentCredit, currency)
      : 0
    const receivableCredit = moneyNumber(subMoney(amount, overpayment, currency), currency)
    const party = data.partyId ? { partyType: 'customer' as const, partyId: data.partyId } : {}
    if (receivableCredit > 0) {
      entries.push({
        accountId: receivableAccountId,
        credit: receivableCredit,
        ...party,
        costCenterId,
        remarks: 'Customer payment received',
      })
    }
    if (overpayment > 0 && advanceAccountId) {
      entries.push({
        accountId: advanceAccountId,
        credit: overpayment,
        ...party,
        costCenterId,
        remarks: 'Customer overpayment credited to advance',
      })
    }
  } else {
    // Paying supplier
    entries.push({
      accountId: payableAccountId,
      debit: amount,
      ...(data.partyId ? { partyType: 'supplier' as const, partyId: data.partyId } : {}),
      costCenterId,
      remarks: 'Supplier payment made',
    })
    entries.push({
      accountId: paymentAccountId,
      credit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: knetPayment ? 'knet' : undefined,
      remarks: `Payment to supplier`,
    })
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.paymentDate,
    voucherType: 'payment',
    voucherId: data.paymentId,
    voucherNumber: data.referenceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

interface StockAdjustmentPostingData {
  adjustmentId: string       // stock_movement ID
  tenantId: string
  itemName: string
  quantityChange: number     // positive = increase, negative = decrease
  costPrice: number          // item.costPrice (unit cost)
  costCenterId?: string | null
  notes?: string
}

/**
 * Posts a stock adjustment to the General Ledger.
 *
 * Stock decrease (shrinkage, damage, write-off):
 *   Dr Stock Adjustment (5500 - expense ↑)
 *   Cr Stock / Inventory (1140 - asset ↓)
 *
 * Stock increase (found items, corrections):
 *   Dr Stock / Inventory (1140 - asset ↑)
 *   Cr Stock Adjustment (5500 - income ↑)
 *
 * Value = abs(quantityChange) × item.costPrice
 */
export async function postStockAdjustmentToGL(
  tx: DbOrTx,
  tenantId: string,
  data: StockAdjustmentPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // Value = abs(quantityChange) × item.costPrice: the quantity is not money, the
  // result is, so the multiplication is exact and rounded once.
  const value = moneyNumber(
    mulMoney(moneyText(data.costPrice, currency), String(Math.abs(data.quantityChange)), currency),
    currency
  )

  if (value === 0) return null // no GL entry for zero value

  const stockAccountId = config.defaultStockAccountId
  const adjustmentAccountId = config.defaultStockAdjustmentAccountId

  if (!stockAccountId || !adjustmentAccountId) {
    const missing = [
      !stockAccountId && 'Stock/Inventory',
      !adjustmentAccountId && 'Stock Adjustment',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post stock adjustment — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  const entries: GLEntryInput[] = []

  if (data.quantityChange < 0) {
    // Stock DECREASE: Dr Stock Adjustment (expense), Cr Stock (asset)
    entries.push({
      accountId: adjustmentAccountId,
      debit: value,
      costCenterId,
      remarks: `Stock decrease: ${data.itemName}`,
    })
    entries.push({
      accountId: stockAccountId,
      credit: value,
      costCenterId,
      remarks: `Inventory reduction: ${data.itemName}`,
    })
  } else {
    // Stock INCREASE: Dr Stock (asset), Cr Stock Adjustment
    entries.push({
      accountId: stockAccountId,
      debit: value,
      costCenterId,
      remarks: `Inventory increase: ${data.itemName}`,
    })
    entries.push({
      accountId: adjustmentAccountId,
      credit: value,
      costCenterId,
      remarks: `Stock adjustment credit: ${data.itemName}`,
    })
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'stock_adjustment',
    voucherId: data.adjustmentId,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

/**
 * Posts a void/cancellation to the GL by reversing all entries for a voucher.
 */
export async function postVoidToGL(
  tx: DbOrTx,
  tenantId: string,
  voucherType: string,
  voucherId: string,
  voidDate?: string
): Promise<string[] | null> {
  return reverseGLEntries(tx, tenantId, voucherType, voucherId, voidDate)
}

// ==================== WORK ORDER WIP TRACKING ====================

interface WorkOrderPartPostingData {
  workOrderId: string
  workOrderNo: string
  itemName: string
  quantity: number
  costPrice: number // unit cost
  costCenterId?: string | null
  isRemoval?: boolean // true when removing parts from work order
}

/**
 * Posts work order parts to GL as Work In Progress.
 *
 * When parts added:
 *   Dr Work In Progress (WIP asset)
 *   Cr Stock / Inventory (asset)
 *
 * When parts removed:
 *   Dr Stock / Inventory (asset)
 *   Cr Work In Progress (WIP asset)
 */
export async function postWorkOrderPartsToGL(
  tx: DbOrTx,
  tenantId: string,
  data: WorkOrderPartPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const wipAccountId = config.defaultWipAccountId
  const stockAccountId = config.defaultStockAccountId

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // Both accounts must be configured for WIP tracking
  if (!wipAccountId || !stockAccountId) {
    const missing = [
      !wipAccountId && 'Work In Progress (WIP)',
      !stockAccountId && 'Stock/Inventory',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post work order parts — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  const value = moneyNumber(
    mulMoney(moneyText(data.costPrice, currency), String(Math.abs(data.quantity)), currency),
    currency
  )
  if (value === 0) return null

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null
  const entries: GLEntryInput[] = []

  if (data.isRemoval) {
    // Parts removed from work order - reverse WIP
    entries.push({
      accountId: stockAccountId,
      debit: value,
      costCenterId,
      remarks: `WO ${data.workOrderNo} part returned: ${data.itemName}`,
    })
    entries.push({
      accountId: wipAccountId,
      credit: value,
      costCenterId,
      remarks: `WIP reversal: ${data.itemName}`,
    })
  } else {
    // Parts added to work order
    entries.push({
      accountId: wipAccountId,
      debit: value,
      costCenterId,
      remarks: `WO ${data.workOrderNo} part: ${data.itemName}`,
    })
    entries.push({
      accountId: stockAccountId,
      credit: value,
      costCenterId,
      remarks: `Stock to WIP: ${data.itemName}`,
    })
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'work_order_part',
    voucherId: data.workOrderId,
    voucherNumber: data.workOrderNo,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

interface WorkOrderInvoiceWipData {
  workOrderId: string
  workOrderNo: string
  totalPartsCost: number  // Total cost of parts at cost price
  totalLaborCost: number  // Total labor cost
  costCenterId?: string | null
}

/**
 * Transfers WIP to COGS when a work order is invoiced.
 *
 * Dr Cost of Goods Sold
 * Cr Work In Progress
 */
export async function postWorkOrderInvoiceWipToGL(
  tx: DbOrTx,
  tenantId: string,
  data: WorkOrderInvoiceWipData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const wipAccountId = config.defaultWipAccountId
  const cogsAccountId = config.defaultCOGSAccountId

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  if (!wipAccountId || !cogsAccountId) {
    const missing = [
      !wipAccountId && 'Work In Progress (WIP)',
      !cogsAccountId && 'Cost of Goods Sold',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post work order invoice — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  // Parts and labour are both money: they are added exactly, at the currency's decimals.
  const totalWip = moneyNumber(
    addMoney(moneyText(data.totalPartsCost, currency), moneyText(data.totalLaborCost, currency), currency),
    currency
  )
  if (totalWip === 0) return null

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null
  const entries: GLEntryInput[] = [
    {
      accountId: cogsAccountId,
      debit: totalWip,
      costCenterId,
      remarks: `WO ${data.workOrderNo} cost transfer`,
    },
    {
      accountId: wipAccountId,
      credit: totalWip,
      costCenterId,
      remarks: `WIP closed on invoice: WO ${data.workOrderNo}`,
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'work_order_invoice',
    voucherId: data.workOrderId,
    voucherNumber: data.workOrderNo,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ==================== STOCK TRANSFERS ====================

interface StockTransferPostingData {
  transferId: string
  transferNo?: string
  items: { itemName: string; quantity: number; costPrice: number }[]
  costCenterId?: string | null
}

/**
 * Posts a stock transfer to the General Ledger.
 * Since transfers are between warehouses within the same entity,
 * the accounting entry is neutral (same stock account).
 * However, if per-warehouse accounts were configured, this would debit
 * destination and credit source. For now, we create a nominal entry
 * to document the transfer value.
 *
 * Dr Stock / Inventory (transfer value)
 * Cr Stock / Inventory (transfer value)
 * This creates an audit trail without affecting balances.
 */
export async function postStockTransferToGL(
  tx: DbOrTx,
  tenantId: string,
  data: StockTransferPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const stockAccountId = config.defaultStockAccountId
  if (!stockAccountId) {
    throw new Error('GL_ACCOUNTS_MISSING: Cannot post stock transfer — missing Stock/Inventory account. Configure in Settings → Accounting.')
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // Every line is a quantity times a unit cost; the lines are summed exactly.
  const lineValues = data.items.map((item) =>
    mulMoney(moneyText(item.costPrice, currency), String(Math.abs(item.quantity)), currency)
  )
  const totalValue = moneyNumber(sumMoney(lineValues, currency), currency)

  if (totalValue === 0) return null

  const entries: GLEntryInput[] = [
    {
      accountId: stockAccountId,
      debit: totalValue,
      costCenterId,
      remarks: `Stock transfer received: ${data.transferNo || data.transferId}`,
    },
    {
      accountId: stockAccountId,
      credit: totalValue,
      costCenterId,
      remarks: `Stock transfer sent: ${data.transferNo || data.transferId}`,
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'stock_transfer',
    voucherId: data.transferId,
    voucherNumber: data.transferNo,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── Gift Card Sale GL ─────────────────────────────────────────
// When a gift card is sold as a POS item, the revenue is deferred:
//   Dr Cash/Bank            [amount]  (received payment)
//   Cr Gift Card Liability  [amount]  (created new liability)

async function resolveGiftCardTenderAccount(
  tx: DbOrTx,
  tenantId: string,
  method: string,
  config: AccountingConfig,
): Promise<string> {
  const liabilityAccountId = config.defaultGiftCardLiabilityAccountId
  if (!liabilityAccountId) throw new GLAccountsMissingError('Gift Card Liability account is required.')

  const key = normalizeMethodKey(method)
  const knet = isKnet(key)
  // The money of a gift card the company sells (or reloads) is money it
  // receives now. Only a tender that brings money in may fund it: cash, card,
  // KNET and bank transfer. A sale on the account of a customer, the store
  // credit of a customer and the balance of a gift card are refused here, so
  // the ledger never debits the cash account of the company for money that was
  // never handed over.
  if (!canFundGiftCard(key)) {
    throw new GiftCardTenderIsLiabilityError()
  }
  const mappedAccountId = knet
    ? await readKnetModeAccountId(tx, tenantId, true)
    : await resolvePaymentAccountFromMode(tx, tenantId, method, true)
  if (mappedAccountId === liabilityAccountId) throw new GiftCardTenderIsLiabilityError()

  const needsBank = key === 'card' || key === 'bank_transfer'
  const paymentAccountId = knet
    ? await resolveKnetBankAccount(tx, tenantId, config)
    : mappedAccountId ?? (needsBank ? config.defaultBankAccountId
      : key === 'gift_card' ? liabilityAccountId : config.defaultCashAccountId)

  if (paymentAccountId === liabilityAccountId) throw new GiftCardTenderIsLiabilityError()
  if (!paymentAccountId) throw new GLAccountsMissingError()
  if (needsBank && !await readBankAccountId(tx, tenantId, paymentAccountId)) {
    throw new GLAccountInvalidError('The gift card payment account must be an active bank account of this company.')
  }
  return paymentAccountId
}

/**
 * The accounts of the gift-card sale voucher for one configuration: the
 * payment account of the tender and the liability of the gift cards.
 */
export async function resolveGiftCardSaleAccountIds(
  tx: DbOrTx,
  tenantId: string,
  paymentMethod: string,
  config: AccountingConfig,
): Promise<{ paymentAccountId: string; liabilityAccountId: string }> {
  if (!config.defaultGiftCardLiabilityAccountId) throw new GLAccountsMissingError()
  return {
    paymentAccountId: await resolveGiftCardTenderAccount(tx, tenantId, paymentMethod, config),
    liabilityAccountId: config.defaultGiftCardLiabilityAccountId,
  }
}

interface GiftCardSalePostingData {
  saleId: string
  invoiceNumber: string
  saleDate: string
  amount: number
  paymentMethod: string
  customerId?: string | null
  costCenterId?: string | null
  /** Caller-supplied configuration snapshot; omitted callers keep existing lookup behavior. */
  accountingConfig?: AccountingConfig | null
  /** Internal: accounts already resolved from the same configuration and planned on this transaction. */
  preparedAccounts?: { paymentAccountId: string; liabilityAccountId: string }
}

export async function postGiftCardSaleToGL(
  tx: DbOrTx,
  tenantId: string,
  data: GiftCardSalePostingData
): Promise<string[] | null> {
  const config = data.accountingConfig !== undefined
    ? data.accountingConfig
    : await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultGiftCardLiabilityAccountId) throw new GLAccountsMissingError()

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)
  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  const { paymentAccountId, liabilityAccountId } = data.preparedAccounts ?? await resolveGiftCardSaleAccountIds(
    tx, tenantId, data.paymentMethod, config,
  )

  const entries: GLEntryInput[] = [
    {
      accountId: paymentAccountId,
      debit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: isKnet(data.paymentMethod) ? 'knet' : undefined,
      remarks: 'Gift card sale - payment received',
    },
    {
      accountId: liabilityAccountId,
      credit: amount,
      costCenterId,
      remarks: 'Gift card liability created',
    },
  ]

  const preparedBankCheck = preparedBankAccountCheck(
    tenantId,
    data.paymentMethod,
    paymentAccountId,
  )

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.saleDate,
    voucherType: 'gift_card_sale',
    voucherId: data.saleId,
    voucherNumber: data.invoiceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
    accountChecks: preparedBankCheck ? [preparedBankCheck] : undefined,
  })
}

// ─── Gift Card Reload GL ─────────────────────────────────────────
// When a gift card is reloaded (topped up), cash comes in and liability increases:
//   Dr Cash/Bank            [amount]  (received payment for reload)
//   Cr Gift Card Liability  [amount]  (increased deferred revenue)

interface GiftCardReloadPostingData {
  giftCardId: string
  transactionId: string
  amount: number
  paymentMethod?: string
  costCenterId?: string | null
}

export async function postGiftCardReloadToGL(
  tx: DbOrTx,
  tenantId: string,
  data: GiftCardReloadPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  // EX2: no current fiscal year while the posting is on is the missing fiscal
  // year refusal, the same typed refusal the ledger gives for a year that is
  // not one of the company.
  if (!config.currentFiscalYearId) {
    throw new GLFiscalYearNotFoundError()
  }

  if (!config.defaultGiftCardLiabilityAccountId) throw new GLAccountsMissingError()

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  const paymentMethod = data.paymentMethod || 'cash'
  const paymentAccountId = await resolveGiftCardTenderAccount(tx, tenantId, paymentMethod, config)
  const preparedBankCheck = preparedBankAccountCheck(tenantId, paymentMethod, paymentAccountId)

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  const entries: GLEntryInput[] = [
    {
      accountId: paymentAccountId,
      debit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: isKnet(paymentMethod) ? 'knet' : undefined,
      remarks: 'Gift card reload - payment received',
    },
    {
      accountId: config.defaultGiftCardLiabilityAccountId,
      credit: amount,
      costCenterId,
      remarks: 'Gift card liability increased on reload',
    },
  ]

  // EX2: with the automatic posting ON the voucher is mandatory. A refusal of
  // the ledger (a closed fiscal year, an inactive account, a year or account
  // of another company) rolls the transaction of the caller back instead of
  // leaving a reload without its voucher. The reads of the settings and of
  // the accounts stay OUTSIDE the try: a failure of the database while they
  // are read is a fault of the server, never a refusal of the books. The
  // typed refusals keep their own code for the caller; any other refusal of
  // the writer is GL_POSTING_FAILED.
  try {
    return await createGLEntries(tx, {
      tenantId,
      postingDate: new Date().toISOString().split('T')[0],
      voucherType: 'gift_card_reload',
      voucherId: data.transactionId,
      fiscalYearId: config.currentFiscalYearId,
      currency,
      entries,
      accountChecks: preparedBankCheck ? [preparedBankCheck] : undefined,
    })
  } catch (error) {
    if (
      error instanceof GLAccountsMissingError ||
      error instanceof GLAccountInvalidError ||
      error instanceof GLFiscalYearNotFoundError
    ) {
      throw error
    }
    throw new LayawayPostingFailedError(GL_POSTING_FAILED_MESSAGE, { cause: error })
  }
}

// ─── Customer Credit GL ──────────────────────────────────────────
// Manual customer credit operations (add, use, adjustment) need GL posting:
//   Add:        Dr Cash/Bank, Cr Customer Advance (received deposit)
//   Use:        Dr Customer Advance, Cr Accounts Receivable (applied to invoice)
//   Adjustment: Dr/Cr Customer Advance vs Dr/Cr Stock Adjustment account

interface CustomerCreditPostingData {
  transactionId: string
  customerId: string
  type: 'add' | 'refund' | 'overpayment' | 'use' | 'adjustment'
  amount: number
  paymentMethod?: string
  notes?: string
}

export async function postCustomerCreditToGL(
  tx: DbOrTx,
  tenantId: string,
  data: CustomerCreditPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultAdvanceReceivedAccountId && data.type !== 'add') {
    return null // Customer Advance account not configured, skip GL posting
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(Math.abs(data.amount), currency)
  if (amount <= 0) return null

  if (!config.defaultAdvanceReceivedAccountId) throw new GLAccountsMissingError()

  const entries: GLEntryInput[] = []
  const costCenterId = config.defaultCostCenterId || null

  if (data.type === 'add' || data.type === 'refund' || data.type === 'overpayment') {
    // Receiving payment as customer deposit/advance
    // Dr Cash/Bank (asset ↑), Cr Customer Advance (liability ↑)
    if (data.type !== 'add' && !config.defaultCashAccountId) return null

    // M3: Resolve payment account from Modes of Payment instead of always Cash
    const method = data.paymentMethod || 'cash'
    let cashAccountId: string | null
    if (isKnet(method)) {
      // Station R36: the money of a KNET amount is money of the bank of the
      // company, never money of the drawer: the account is a bank account of
      // the company, or the posting is refused (nothing is saved).
      cashAccountId = await resolveKnetBankAccount(tx, tenantId, config)
    } else {
      const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, method)
      if (modeAccount) {
        cashAccountId = modeAccount
      } else if (method === 'cash') {
        cashAccountId = config.defaultCashAccountId
      } else if (method === 'bank_transfer' || method === 'card') {
        cashAccountId = config.defaultBankAccountId || config.defaultCashAccountId
      } else {
        console.warn(`[GL] No Mode of Payment found for customer credit method "${method}" (tenant: ${tenantId}). Falling back to default Cash account.`)
        cashAccountId = config.defaultCashAccountId
      }
    }

    if (!cashAccountId) {
      if (data.type === 'add') throw new GLAccountsMissingError()
      return null
    }

    entries.push({
      accountId: cashAccountId,
      debit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: isKnet(method) ? 'knet' : undefined,
      remarks: `Customer credit ${data.type} (${method})`,
    })
    entries.push({
      accountId: config.defaultAdvanceReceivedAccountId,
      credit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: data.notes || `Customer advance received (${data.type})`,
    })
  } else if (data.type === 'use') {
    // Applying credit to settle receivable
    // Dr Customer Advance (liability ↓), Cr Accounts Receivable (asset ↓)
    if (!config.defaultReceivableAccountId) return null

    entries.push({
      accountId: config.defaultAdvanceReceivedAccountId,
      debit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: data.notes || 'Customer credit applied',
    })
    entries.push({
      accountId: config.defaultReceivableAccountId,
      credit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: 'Receivable settled by customer credit',
    })
  } else {
    // Adjustment — positive means adding credit, negative means reducing
    if (!config.defaultCashAccountId) return null

    if (data.amount >= 0) {
      entries.push({
        accountId: config.defaultCashAccountId,
        debit: amount,
        costCenterId,
        remarks: 'Customer credit adjustment (increase)',
      })
      entries.push({
        accountId: config.defaultAdvanceReceivedAccountId,
        credit: amount,
        partyType: 'customer',
        partyId: data.customerId,
        costCenterId,
        remarks: data.notes || 'Customer advance adjustment',
      })
    } else {
      entries.push({
        accountId: config.defaultAdvanceReceivedAccountId,
        debit: amount,
        partyType: 'customer',
        partyId: data.customerId,
        costCenterId,
        remarks: data.notes || 'Customer advance adjustment (reduction)',
      })
      entries.push({
        accountId: config.defaultCashAccountId,
        credit: amount,
        costCenterId,
        remarks: 'Customer credit adjustment (decrease)',
      })
    }
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'customer_credit',
    voucherId: data.transactionId,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── Gift Card Redemption GL (standalone) ────────────────────────
// When a gift card is redeemed outside a POS sale (e.g., admin cash refund):
//   Dr Gift Card Liability  [amount]  (reduced deferred revenue)
//   Cr Cash/Bank            [amount]  (cash paid out)

interface GiftCardRedemptionPostingData {
  giftCardId: string
  transactionId: string
  amount: number
  saleId?: string | null // If linked to a sale, skip (handled by postSaleToGL)
}

export async function postGiftCardRedemptionToGL(
  tx: DbOrTx,
  tenantId: string,
  data: GiftCardRedemptionPostingData
): Promise<string[] | null> {
  // If linked to a sale, the sale's GL posting handles the gift card liability
  if (data.saleId) return null

  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultGiftCardLiabilityAccountId || !config.defaultCashAccountId) {
    const missing = [
      !config.defaultGiftCardLiabilityAccountId && 'Gift Card Liability',
      !config.defaultCashAccountId && 'Cash',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post gift card redemption — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  const entries: GLEntryInput[] = [
    {
      accountId: config.defaultGiftCardLiabilityAccountId,
      debit: amount,
      remarks: 'Gift card redeemed - liability reduced',
    },
    {
      accountId: config.defaultCashAccountId,
      credit: amount,
      remarks: 'Gift card redemption - cash paid out',
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'gift_card_redemption',
    voucherId: data.transactionId,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── Credit Payment GL (for partial payments) ────────────────────
// When customer credit is used to pay a partially-paid sale:
//   Dr Customer Advance  [amount]  (liability ↓)
//   Cr Accounts Receivable [amount] (receivable ↓)

interface CreditPaymentPostingData {
  saleId: string
  paymentDate: string
  amount: number
  customerId: string
  referenceNumber?: string
  costCenterId?: string | null
}

export async function postCreditPaymentToGL(
  tx: DbOrTx,
  tenantId: string,
  data: CreditPaymentPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultAdvanceReceivedAccountId || !config.defaultReceivableAccountId) {
    return null // Required accounts not configured, skip
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  const entries: GLEntryInput[] = [
    {
      accountId: config.defaultAdvanceReceivedAccountId,
      debit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: 'Customer credit applied to sale payment',
    },
    {
      accountId: config.defaultReceivableAccountId,
      credit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: 'Receivable settled by customer credit',
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.paymentDate,
    voucherType: 'credit_payment',
    voucherId: data.saleId,
    voucherNumber: data.referenceNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── POS Shift Closing: Cash Over/Short ─────────────────────────

interface PosShiftVarianceData {
  closingEntryId: string
  postingDate: string
  totalVariance: number // positive = over, negative = short
  notes?: string
}

/**
 * Post GL entry for POS shift cash variance (over/short).
 * - Short (variance < 0): Dr Cash Over/Short (expense) / Cr Cash
 * - Over  (variance > 0): Dr Cash / Cr Cash Over/Short (income)
 * Requires: autoPostSales + defaultCashOverShortAccountId + defaultCashAccountId
 */
export async function postPosShiftVarianceToGL(
  tx: DbOrTx,
  tenantId: string,
  data: PosShiftVarianceData
) {
  if (data.totalVariance === 0) return null

  const config = await getAccountingConfig(tx, tenantId)
  if (!config) return null
  if (!config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultCashOverShortAccountId || !config.defaultCashAccountId) {
    const missing = [
      !config.defaultCashOverShortAccountId && 'Cash Over/Short',
      !config.defaultCashAccountId && 'Cash',
    ].filter(Boolean).join(', ')
    throw new Error(`GL_ACCOUNTS_MISSING: Cannot post shift variance — missing ${missing} account(s). Configure in Settings → Accounting.`)
  }

  const costCenterId = config.defaultCostCenterId || undefined

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)
  const absVariance = moneyNumber(Math.abs(data.totalVariance), currency)

  const entries: GLEntryInput[] = []

  if (data.totalVariance < 0) {
    // Cash SHORT: expense increased, cash decreased
    entries.push(
      {
        accountId: config.defaultCashOverShortAccountId,
        debit: absVariance,
        costCenterId,
        remarks: data.notes || 'POS shift cash shortage',
      },
      {
        accountId: config.defaultCashAccountId,
        credit: absVariance,
        costCenterId,
        remarks: data.notes || 'POS shift cash shortage',
      }
    )
  } else {
    // Cash OVER: cash increased, income/contra increased
    entries.push(
      {
        accountId: config.defaultCashAccountId,
        debit: absVariance,
        costCenterId,
        remarks: data.notes || 'POS shift cash overage',
      },
      {
        accountId: config.defaultCashOverShortAccountId,
        credit: absVariance,
        costCenterId,
        remarks: data.notes || 'POS shift cash overage',
      }
    )
  }

  return createGLEntries(tx, {
    tenantId,
    postingDate: data.postingDate,
    voucherType: 'pos_shift_closing',
    voucherId: data.closingEntryId,
    voucherNumber: `POS-CLOSE-${data.closingEntryId.slice(0, 8)}`,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── Layaway Deposit/Payment GL Posting ─────────────────────────

interface LayawayPaymentPostingData {
  layawayId: string
  layawayNo: string
  paymentDate: string
  amount: number
  paymentMethod: string
  customerId: string
  costCenterId?: string | null
}

/**
 * Posts a layaway deposit/payment to GL.
 *
 * Dr Cash/Bank         [amount] (resolved from Modes of Payment)
 * Cr Advance Received  [amount] (customer deposit liability)
 */
export async function postLayawayPaymentToGL(
  tx: DbOrTx,
  tenantId: string,
  data: LayawayPaymentPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  // Station R34: with the posting ON the voucher is mandatory. A payment that
  // is kept without its voucher leaves the books wrong, so a refusal of the
  // ledger rolls the transaction of the caller back instead of being logged
  // and ignored. The two refusals are told apart: a missing account is a
  // setting of the company (GL_ACCOUNTS_MISSING), any other refusal is a
  // state of the books (GL_POSTING_FAILED).
  //
  // The reads of the settings and of the accounts stay OUTSIDE the try of the
  // writer: a failure of the database while they are read is a fault of the
  // server (the 500 of the route), never a refusal of the ledger (409).
  if (!config.defaultAdvanceReceivedAccountId || !config.defaultCashAccountId) {
    throw new LayawayPostingAccountsMissingError()
  }

  if (!config.currentFiscalYearId) {
    throw new LayawayPostingFailedError(
      'No active fiscal year configured. Please set a current fiscal year in Accounting Settings.'
    )
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // Resolve payment account from Modes of Payment
  let paymentAccountId: string
  if (isKnet(data.paymentMethod)) {
    // Station R36: the money of a KNET tender is money of the bank, never
    // money of the drawer. The account of the mode of payment of KNET is used
    // only when it is a bank account of the company; otherwise the default
    // bank account of the company is used. A company without a bank account
    // cannot post a KNET instalment: the voucher is refused (a missing
    // account of the company, 400) instead of posting the money of the bank
    // to the cash account of the company.
    paymentAccountId = await resolveKnetBankAccount(tx, tenantId, config)
  } else {
    const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, data.paymentMethod)
    if (modeAccount) {
      paymentAccountId = modeAccount
    } else if (data.paymentMethod === 'cash') {
      paymentAccountId = config.defaultCashAccountId
    } else if (
      data.paymentMethod === 'bank_transfer' ||
      data.paymentMethod === 'card'
    ) {
      // The card and the bank transfer keep the rule of the main: the account
      // of the bank, else the cash account of the company.
      paymentAccountId = config.defaultBankAccountId || config.defaultCashAccountId
    } else {
      console.warn(`[GL] No Mode of Payment found for layaway method "${data.paymentMethod}" (tenant: ${tenantId}). Falling back to default Cash account.`)
      paymentAccountId = config.defaultCashAccountId
    }
  }

  const entries: GLEntryInput[] = [
    {
      accountId: paymentAccountId,
      debit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: isKnet(data.paymentMethod) ? 'knet' : undefined,
      remarks: `Layaway deposit received (${data.paymentMethod})`,
    },
    {
      accountId: config.defaultAdvanceReceivedAccountId,
      credit: amount,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: 'Customer layaway deposit',
    },
  ]

  // ONLY the writer of the ledger is wrapped here: a refusal of the ledger is
  // a state of the books (409), and the error that caused it travels as the
  // cause of the refusal, for the log, never in the answer of the route.
  try {
    return await createGLEntries(tx, {
      tenantId,
      postingDate: data.paymentDate,
      voucherType: 'layaway_payment',
      voucherId: data.layawayId,
      voucherNumber: data.layawayNo,
      fiscalYearId: config.currentFiscalYearId,
      currency,
      entries,
    })
  } catch (error) {
    // The refusals of this function keep their own code: the caller maps them
    // to the answer of the route.
    //
    // The refusals of the ledger itself travel out of the function as they
    // are (R36, fix round 2, P5): a missing account of the company and an
    // account that cannot carry the voucher are SETTINGS of the company, and
    // the route answers them with GL_ACCOUNTS_MISSING or GL_ACCOUNT_INVALID
    // (a 400). Wrapping them would answer a 409 GL_POSTING_FAILED and hide
    // the setting the person has to fix.
    if (
      error instanceof LayawayPostingFailedError ||
      error instanceof GLAccountsMissingError ||
      error instanceof GLAccountInvalidError
    ) {
      throw error
    }

    throw new LayawayPostingFailedError(GL_POSTING_FAILED_MESSAGE, { cause: error })
  }
}

// ─── Layaway Forfeit GL ─────────────────────────────────────────
// When a layaway is forfeited, the money the customer does not get back is
// reclassified:
//   Forfeited portion: Dr the accounts the receipts of the layaway credited
//                      (liability ↓), Cr Revenue/Other Income (income ↑)
//   Refund portion:    Handled by customer credit GL (postCustomerCreditToGL)

interface LayawayForfeitPostingData {
  layawayId: string
  layawayNo: string
  /**
   * The debit lines of the voucher: the accounts the receipts of the layaway
   * credited, and the share of the forfeited money each of them carries.
   *
   * The lines are the accounts of the ledger, never the default advance
   * account of today: the money of a layaway entered the store through its
   * instalments, and every instalment credited the account of the advance
   * that was configured when it was collected (station layaway cash, R07).
   */
  debitLines: { accountId: string; amount: string }[]
  customerId: string
  costCenterId?: string | null
}

/**
 * Declares the fiscal year and the accounts of the forfeit of a layaway in the
 * plan of the locks of the transaction.
 *
 * The forfeit is posted in the CURRENT fiscal year of the company, and it
 * touches the accounts the receipts of the layaway credited and the account
 * of the income. The transaction must know them BEFORE its first write, or it
 * takes an account and then the row of a year, and it waits for the closing
 * of that year while the closing waits for the account (P1 of the review of
 * PR 168).
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company of the layaway
 * @param accountIds - The accounts the receipts of the layaway credited
 */
export async function planLayawayForfeitPosting(
  tx: DbOrTx,
  tenantId: string,
  accountIds: readonly string[],
): Promise<void> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return
  if (!config.currentFiscalYearId) return

  planGLPosting(tx, {
    fiscalYearIds: [config.currentFiscalYearId],
    accountIds: [...accountIds, config.defaultIncomeAccountId],
  })
}

export async function postLayawayForfeitToGL(
  tx: DbOrTx,
  tenantId: string,
  data: LayawayForfeitPostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  // The income account is where the forfeited money lands. A company that
  // posts its sales and has no income account is NOT skipped: the posting is
  // refused, because a skipped voucher leaves the money of the layaway in
  // the advance of a customer who never got it back (R07).
  if (!config.defaultIncomeAccountId) {
    throw new Error('GL_ACCOUNTS_MISSING: Cannot post the forfeiture of a layaway — missing Sales Revenue account. Configure in Settings → Accounting.')
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  // The money the store keeps: the sum of the debit lines, read exactly.
  const amount = sumMoney(
    data.debitLines.map((line) => moneyText(line.amount, currency)),
    currency,
  )
  if (compareMoney(amount, '0', currency) <= 0) return null

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null

  // The debit lines: every account the receipts of the layaway credited, with
  // the share of the forfeited money it carries. A share of zero is not
  // written: a line of zero is not a movement.
  const entries: GLEntryInput[] = []
  for (const line of data.debitLines) {
    const share = moneyText(line.amount, currency)
    if (compareMoney(share, '0', currency) <= 0) continue
    entries.push({
      accountId: line.accountId,
      debit: share,
      partyType: 'customer',
      partyId: data.customerId,
      costCenterId,
      remarks: `Layaway forfeit - advance reclassified as revenue`,
    })
  }

  if (entries.length === 0) return null

  entries.push({
    accountId: config.defaultIncomeAccountId,
    credit: amount,
    costCenterId,
    remarks: `Layaway forfeit income (${data.layawayNo})`,
  })

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'layaway_forfeit',
    voucherId: data.layawayId,
    voucherNumber: data.layawayNo,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
    // The income account is checked on the LOCKED row, inside the writer: the
    // account of the settings can be turned into a group, deactivated, or
    // moved to another side of the ledger between the check of the route and
    // the posting, and the money of the layaway must never land on an account
    // that cannot carry it (fix round 2, P2-2).
    accountChecks: [{
      accountId: config.defaultIncomeAccountId,
      check: (row) => {
        if (!row) {
          throw new GLAccountInvalidError(
            'The Sales Revenue account of this company does not exist. Go to Settings → Accounting to configure default accounts.',
          )
        }
        if (row.tenantId !== tenantId) {
          throw new GLAccountInvalidError(
            'The Sales Revenue account of this company does not belong to this company. Go to Settings → Accounting to configure default accounts.',
          )
        }
        if (!row.isActive) {
          throw new GLAccountInvalidError(
            'The Sales Revenue account of this company is not an active account of the ledger. Go to Settings → Accounting to configure default accounts.',
          )
        }
        if (row.isGroup) {
          throw new GLAccountInvalidError(
            'The Sales Revenue account of this company is a group of accounts, and a group never carries a voucher. Go to Settings → Accounting to configure default accounts.',
          )
        }
        if (row.rootType !== 'income') {
          throw new GLAccountInvalidError(
            'The Sales Revenue account of this company is not an income account of the ledger. Go to Settings → Accounting to configure default accounts.',
          )
        }
      },
    }],
  })
}

// ─── Commission Payout GL ───────────────────────────────────────
// When a commission payout is marked as paid:
//   Dr Commission Expense  [amount]
//   Cr Cash/Bank           [amount]

interface CommissionPayoutPostingData {
  payoutId: string
  payoutNo: string
  amount: number
  paymentMethod: string
  costCenterId?: string | null
}

export async function postCommissionPayoutToGL(
  tx: DbOrTx,
  tenantId: string,
  data: CommissionPayoutPostingData
): Promise<string[] | null> {
  // The name of the method of payment is normalised ONCE (R36, fix round 2,
  // P2): a method written "KNET" is the method of the bank, whatever the
  // case it was written in.
  const method = normalizeMethodKey(data.paymentMethod)
  const knetPayment = isKnet(method)

  // Station 0189: follow accounting_settings (FOR SHARE) -> cost_centers
  // (FOR KEY SHARE) -> tenant_usage (slot 12) before resolveKnetBankAccount
  // (which may take tenant_usage via ensureKnetModeOfPayment) so a KNET
  // payout never races DELETE cost-centers/[id] or PUT accounting/settings.
  await tx
    .select({ id: accountingSettings.id })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .for('share')
    .limit(1)

  const config = await getAccountingConfig(tx, tenantId)
  // Station R36 (P1-2): with the posting OFF nothing is posted and nothing
  // changes: the payout is paid and no voucher is written (the same policy as
  // the layaway of R34).
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    // A KNET payout is never skipped silently: a company that cannot carry
    // the voucher is REFUSED with the typed error, the transaction of the
    // route rolls back and the payout stays unpaid.
    if (knetPayment) throw new GLAccountsMissingError()
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  const costCenterId = data.costCenterId || config.defaultCostCenterId || null
  if (costCenterId) {
    await tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.id, costCenterId)))
      .for('key share')
      .limit(1)
  }

  // Station R36 (P1-2): the money of a KNET payout is money of the bank of
  // the company. The bank account is resolved BEFORE the accounts of the
  // voucher are read: a company that cannot carry the money of the payout is
  // REFUSED with the typed error, the transaction of the route rolls back and
  // the payout is never saved as paid.
  const knetAccountId = knetPayment
    ? await resolveKnetBankAccount(tx, tenantId, config)
    : null

  // Commission Expense account — use COGS as fallback (commissions are a cost of sales)
  const expenseAccountId = config.defaultCOGSAccountId
  if (!expenseAccountId) {
    // Station R36 (P1-2): a KNET payout is never skipped silently. A company
    // that cannot carry the voucher is REFUSED with the typed error, the
    // transaction of the route rolls back and the payout stays unpaid.
    if (knetPayment) throw new GLAccountsMissingError()
    return null // Required accounts not configured, skip
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.amount, currency)
  if (amount <= 0) return null

  // Resolve payment account from Modes of Payment
  let paymentAccountId: string
  if (knetAccountId) {
    // Station R36: the account was resolved above, before the checks of the
    // accounts of the voucher.
    paymentAccountId = knetAccountId
  } else {
    // The cash account is only needed by a payout that pays the drawer: the
    // money of a KNET payout is money of the bank.
    const cashAccountId = config.defaultCashAccountId
    if (!cashAccountId) {
      return null // Required accounts not configured, skip
    }
    const modeAccount = await resolvePaymentAccountFromMode(tx, tenantId, data.paymentMethod)
    if (modeAccount) {
      paymentAccountId = modeAccount
    } else if (method === 'cash') {
      paymentAccountId = cashAccountId
    } else if (
      method === 'bank_transfer' ||
      method === 'card'
    ) {
      paymentAccountId = config.defaultBankAccountId || cashAccountId
    } else {
      console.warn(`[GL] No Mode of Payment found for commission payout method "${data.paymentMethod}" (tenant: ${tenantId}). Falling back to default Cash account.`)
      paymentAccountId = cashAccountId
    }
  }

  const entries: GLEntryInput[] = [
    {
      accountId: expenseAccountId,
      debit: amount,
      costCenterId,
      remarks: `Commission payout (${data.payoutNo})`,
    },
    {
      accountId: paymentAccountId,
      credit: amount,
      costCenterId,
      // Station R36: the line of a KNET amount carries the tag of the money
      // of the bank, and the writer checks the LOCKED row of its account.
      paymentTag: knetPayment ? 'knet' : undefined,
      remarks: `Commission paid via ${data.paymentMethod}`,
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'commission_payout',
    voucherId: data.payoutId,
    voucherNumber: data.payoutNo,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

// ─── Gift Card Breakage Revenue GL ──────────────────────────────
// When a gift card expires/is blocked with remaining balance:
//   Dr Gift Card Liability  [remainingBalance]
//   Cr Revenue              [remainingBalance]

interface GiftCardBreakagePostingData {
  giftCardId: string
  cardNumber: string
  remainingBalance: number
}

export async function postGiftCardBreakageToGL(
  tx: DbOrTx,
  tenantId: string,
  data: GiftCardBreakagePostingData
): Promise<string[] | null> {
  const config = await getAccountingConfig(tx, tenantId)
  if (!config || !config.autoPostSales) return null

  if (!config.currentFiscalYearId) {
    throw new Error('No active fiscal year configured. Please set a current fiscal year in Accounting Settings.')
  }

  if (!config.defaultGiftCardLiabilityAccountId || !config.defaultIncomeAccountId) {
    return null // Required accounts not configured, skip
  }

  // The currency of the tenant decides the decimals of every amount posted here.
  const currency = await getTenantCurrency(tx, tenantId)

  const amount = moneyNumber(data.remainingBalance, currency)
  if (amount <= 0) return null

  const costCenterId = config.defaultCostCenterId || null

  const entries: GLEntryInput[] = [
    {
      accountId: config.defaultGiftCardLiabilityAccountId,
      debit: amount,
      costCenterId,
      remarks: `Gift card breakage - liability written off (${data.cardNumber})`,
    },
    {
      accountId: config.defaultIncomeAccountId,
      credit: amount,
      costCenterId,
      remarks: `Gift card breakage revenue (${data.cardNumber})`,
    },
  ]

  return createGLEntries(tx, {
    tenantId,
    postingDate: new Date().toISOString().split('T')[0],
    voucherType: 'gift_card_breakage',
    voucherId: data.giftCardId,
    voucherNumber: data.cardNumber,
    fiscalYearId: config.currentFiscalYearId,
    currency,
    entries,
  })
}

/** Post only the counted overage already recognized by the submitted closure. */
export async function postLateSaleToGL(tx:DbOrTx,tenantId:string,evidence:{
 closingEntryId:string,cashAlreadyCounted:string,previouslyCounted:string,decisionId:string,
 tender?:string|null,amount?:string,saleId?:string
},postSale:()=>Promise<string[]|null>){
 const [settings]=await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId,tenantId)).for('share')
 const outcome=await postIfEnabled(settings??null,async()=>{
   const vouchers=await postSale()
   if(!vouchers?.length)throw new PostingRequiredError()
   const currency=await getTenantCurrency(tx,tenantId)
   const counted=evidence.cashAlreadyCounted
   if(evidence.tender&&evidence.tender!=='cash'){
     if(!evidence.saleId||!evidence.amount||compareMoney(counted,'0',currency)!==0)throw new PostingRequiredError()
     // Check what the voucher actually debited. The ordinary card fallback to
     // cash cannot represent a verified electronic payment on a closed drawer.
     const lines:{accountId:string,kind:string|null,debit:string}[]=await tx.select({
       accountId:glEntries.accountId,kind:chartOfAccounts.accountType,debit:glEntries.debit,
     }).from(glEntries).innerJoin(chartOfAccounts,and(eq(chartOfAccounts.tenantId,tenantId),
       eq(chartOfAccounts.id,glEntries.accountId))).where(and(eq(glEntries.tenantId,tenantId),
       eq(glEntries.voucherType,'sale'),eq(glEntries.voucherId,evidence.saleId)))
     const required=lines.filter(line=>evidence.tender==='credit'?
       line.accountId===settings.defaultReceivableAccountId:line.kind==='bank')
     if(lines.some(line=>line.accountId===settings.defaultCashAccountId&&compareMoney(line.debit,'0',currency)>0)||
        compareMoney(sumMoney(required.map(line=>line.debit),currency),evidence.amount,currency)!==0)
       throw new PostingRequiredError('Missing non-cash settlement debit')
   }
   if(compareMoney(counted,'0',currency)===0)return {adjustmentVoucherId:null}
   const {defaultCashAccountId:cash,defaultCashOverShortAccountId:variance,currentFiscalYearId:fiscalYearId}=settings
   if(!cash||!variance||!fiscalYearId||cash===variance)throw new PostingRequiredError('Missing adjustment accounts')
   const entries:Pick<typeof glEntries.$inferSelect,'accountId'|'debit'|'credit'>[]=await tx.select({
     accountId:glEntries.accountId,debit:glEntries.debit,credit:glEntries.credit
   }).from(glEntries).where(and(eq(glEntries.tenantId,tenantId),eq(glEntries.voucherType,'pos_shift_closing'),
     eq(glEntries.voucherId,evidence.closingEntryId))).for('share')
   const net=(account:string)=>sumMoney(entries.filter(e=>e.accountId===account).map(e=>subMoney(e.debit,e.credit,currency)),currency)
   const required=addMoney(evidence.previouslyCounted,counted,currency)
   if(compareMoney(net(cash),required,currency)<0||compareMoney(subMoney('0',net(variance),currency),required,currency)<0)
     throw new PostingRequiredError('Unrecognized original closing cash')
   const adjustmentVoucherId=crypto.randomUUID()
   const correction=await createGLEntries(tx,{tenantId,currency,fiscalYearId,postingDate:new Date().toISOString().split('T')[0],
     voucherType:'offline_cash_adjustment',voucherId:adjustmentVoucherId,voucherNumber:'LATE-'+evidence.decisionId,
     entries:[{accountId:variance,debit:counted,remarks:'Already counted at '+evidence.closingEntryId},
       {accountId:cash,credit:counted,remarks:'Already counted at '+evidence.closingEntryId}]})
   if(!correction||correction.length!==2)throw new PostingRequiredError()
   return {adjustmentVoucherId}
 })
 return {autoPostSales:outcome.autoPostSales,adjustmentVoucherId:outcome.result?.adjustmentVoucherId??null}
}

/**
 * Station 5.2 (plan §4.3, D4): resolves the posting of the service reversal of
 * a linked return.
 *
 * The historical lookup of the original service posting runs for every linked
 * return that carries a positive original service line, also when current
 * automatic posting is disabled, so the accountant-visible exception is always
 * recorded. The commercial entitlement of the return already exists: a missing
 * or unusable original posting never refuses the return.
 */
export type ServiceChargeReturnPostingBasis =
  | 'original_posting'
  | 'current_income_mapping'
  | 'posting_disabled'

export interface ServiceChargeReturnPosting {
  evidenceStatus: 'available' | 'missing' | 'unusable'
  originalPosting: { accountId: string; costCenterId: string | null } | null
  postingBasis: ServiceChargeReturnPostingBasis
  marker: typeof SERVICE_CHARGE_ORIGINAL_POSTING_MISSING | null
  exception: boolean
  autoPostSales: boolean
}

export async function resolveServiceChargeReturnPosting(
  tx: DbOrTx,
  tenantId: string,
  input: {
    originalSaleId: string
    originalServiceLineId: string | null
    originalServiceAmount: MoneyInput
  },
): Promise<ServiceChargeReturnPosting> {
  const config = await getAccountingConfig(tx, tenantId)
  const autoPostSales = config?.autoPostSales === true
  const evidence = await resolveServiceChargePostingEvidence(tx, {
    tenantId,
    originalSaleId: input.originalSaleId,
    originalServiceLineId: input.originalServiceLineId,
    originalServiceAmount: input.originalServiceAmount,
  })
  if (evidence.status === 'available') {
    return {
      evidenceStatus: 'available',
      originalPosting: {
        accountId: evidence.accountId,
        costCenterId: evidence.costCenterId,
      },
      postingBasis: autoPostSales ? 'original_posting' : 'posting_disabled',
      marker: null,
      exception: false,
      autoPostSales,
    }
  }
  return {
    evidenceStatus: evidence.status,
    originalPosting: null,
    postingBasis: autoPostSales ? 'current_income_mapping' : 'posting_disabled',
    marker: SERVICE_CHARGE_ORIGINAL_POSTING_MISSING,
    exception: true,
    autoPostSales,
  }
}
