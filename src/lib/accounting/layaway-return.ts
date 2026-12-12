// The refund side of a layaway that was completed without a sale journal
// (station layaway-cash, R08/R11 and U07).
//
// A completion that was confirmed while automatic posting was OFF wrote no sale
// voucher, so a later return has nothing to reverse. The money that is paid back
// is debited to the Returns Clearing account of the tenant and credited to the
// account the refund is paid from; the ledger stays balanced without inventing a
// reversal of entries that were never written.

import { chartOfAccounts, layaways, layawayPayments, payments, sales } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { createGLEntries, type GLEntryInput } from './gl'
import { compareMoney } from '@/lib/money'
import { resolveLayawayTenderAccount, type PostingSettings } from './layaway-gl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/** The immutable key of the Returns Clearing account (R11). */
export const RETURNS_CLEARING_SYSTEM_KEY = 'returns_clearing'

/** The template leaf of the Returns Clearing account. */
export const RETURNS_CLEARING_TEMPLATE = {
  accountNumber: '2190',
  name: 'Returns Clearing',
  rootType: 'liability' as const,
  accountType: 'current_liability',
}

function missingAccount(what: string): Error {
  return new Error(
    'GL_ACCOUNTS_MISSING: Cannot post a layaway refund - missing ' +
      what +
      '. Configure in Settings -> Accounting.'
  )
}

/**
 * The Returns Clearing account of a tenant, provisioned on first use (R11).
 *
 * The lookup is serialised by a transaction-scoped advisory lock keyed by the
 * tenant and the system key, so two first uses in the same tenant cannot both
 * insert. Under that lock the row is re-read by tenant and key; a row that lost
 * the unique-key race is re-read and validated instead of being duplicated.
 * The account is never resolved by its number or its name: an account that
 * already occupies the template number is a conflict, not a candidate.
 */
export async function ensureReturnsClearingAccount(tx: DbOrTx, tenantId: string): Promise<string> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId + ':' + RETURNS_CLEARING_SYSTEM_KEY}))`
  )

  const existing = await readByKey(tx, tenantId)
  if (existing) return validateClearingRow(existing, tenantId)

  // The number of the template must be free: an account that already occupies it
  // is never adopted, renumbered or overwritten.
  const [numberConflict] = await tx
    .select({ id: chartOfAccounts.id })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.tenantId, tenantId),
        eq(chartOfAccounts.accountNumber, RETURNS_CLEARING_TEMPLATE.accountNumber),
      )
    )
    .limit(1)

  if (numberConflict) throw missingAccount('Returns Clearing account')

  const [parent] = await tx
    .select({ id: chartOfAccounts.id })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.tenantId, tenantId),
        eq(chartOfAccounts.accountNumber, '2100'),
        eq(chartOfAccounts.isGroup, true),
      )
    )
    .limit(1)

  try {
    const [inserted] = await tx
      .insert(chartOfAccounts)
      .values({
        tenantId,
        name: RETURNS_CLEARING_TEMPLATE.name,
        accountNumber: RETURNS_CLEARING_TEMPLATE.accountNumber,
        rootType: RETURNS_CLEARING_TEMPLATE.rootType,
        accountType: RETURNS_CLEARING_TEMPLATE.accountType,
        isGroup: false,
        isSystemAccount: true,
        systemKey: RETURNS_CLEARING_SYSTEM_KEY,
        parentId: parent ? parent.id : null,
      })
      .returning()

    return validateClearingRow(inserted, tenantId)
  } catch (error) {
    // The unique key on (tenant, system key) is the last guard: the winner of a
    // race is re-read and validated, never duplicated.
    const winner = await readByKey(tx, tenantId)
    if (winner) return validateClearingRow(winner, tenantId)
    throw error
  }
}

async function readByKey(tx: DbOrTx, tenantId: string) {
  const [row] = await tx
    .select({
      id: chartOfAccounts.id,
      tenantId: chartOfAccounts.tenantId,
      isSystemAccount: chartOfAccounts.isSystemAccount,
      isActive: chartOfAccounts.isActive,
      isGroup: chartOfAccounts.isGroup,
    })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.tenantId, tenantId),
        eq(chartOfAccounts.systemKey, RETURNS_CLEARING_SYSTEM_KEY),
      )
    )
    .limit(1)

  return row || null
}

function validateClearingRow(
  row: { id: string; tenantId: string; isSystemAccount: boolean; isActive: boolean; isGroup: boolean },
  tenantId: string
): string {
  if (
    row.tenantId !== tenantId ||
    !row.isSystemAccount ||
    !row.isActive ||
    row.isGroup
  ) {
    throw missingAccount('Returns Clearing account')
  }
  return row.id
}

/** The layaway a sale came from, when the link is proven by the summary payment. */
export interface LayawayReturnContext {
  layawayId: string
  layawayNo: string
  originalInvoiceNo: string
  customerId: string
  /** True when the completion was confirmed with automatic posting ON. */
  postedCompletion: boolean
  /** True when at least one receipt of the contract was posted to the ledger. */
  hasPostedReceipts: boolean
}

/**
 * Reads the layaway a sale was completed from, through the typed link of its
 * summary payment (R06/R08).
 *
 * Returns null for an ordinary sale. The evidence written at completion is the
 * only thing that decides whether the sale has a voucher: today's settings are
 * never consulted.
 */
export async function readLayawayReturnContext(
  tx: DbOrTx,
  tenantId: string,
  originalSaleId: string
): Promise<LayawayReturnContext | null> {
  const [summary] = await tx
    .select({
      layawayId: payments.layawayId,
      evidence: payments.layawayCompletionEvidence,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        eq(payments.saleId, originalSaleId),
        sql`${payments.layawayId} IS NOT NULL`,
      )
    )
    .limit(1)

  if (!summary || !summary.layawayId) return null

  const [layaway] = await tx
    .select({ id: layaways.id, layawayNo: layaways.layawayNo, customerId: layaways.customerId })
    .from(layaways)
    .where(and(eq(layaways.id, summary.layawayId), eq(layaways.tenantId, tenantId)))
    .limit(1)

  const [sale] = await tx
    .select({ invoiceNo: sales.invoiceNo })
    .from(sales)
    .where(and(eq(sales.id, originalSaleId), eq(sales.tenantId, tenantId)))
    .limit(1)

  if (!layaway || !sale) return null

  const evidence = (summary.evidence || null) as
    | { autoPostSales?: boolean; receipts?: { posted?: boolean }[] }
    | null

  if (!evidence || typeof evidence.autoPostSales !== 'boolean') return null

  const receipts = await tx
    .select({ autoPostSales: layawayPayments.autoPostSales })
    .from(layawayPayments)
    .where(
      and(
        eq(layawayPayments.tenantId, tenantId),
        eq(layawayPayments.layawayId, layaway.id),
      )
    )

  return {
    layawayId: layaway.id,
    layawayNo: layaway.layawayNo,
    originalInvoiceNo: sale.invoiceNo,
    customerId: layaway.customerId,
    postedCompletion: evidence.autoPostSales === true,
    hasPostedReceipts: receipts.some(
      (receipt: { autoPostSales: boolean | null }) => receipt.autoPostSales === true
    ),
  }
}

export interface LayawayReturnPostingInput {
  refundSaleId: string
  refundInvoiceNo: string
  originalSaleId: string
  originalInvoiceNo: string
  layawayId: string
  layawayNo: string
  customerId: string | null
  postingDate: string
  currency: string
  settings: PostingSettings
  /** The money shares of the refund, by method. */
  shares: { method: string; amount: string }[]
  /** The part of the refund that became the store credit of the customer. */
  creditShare: string
}

/**
 * Posts the refund of a layaway that was completed without a sale journal (U07).
 *
 * Nothing is reversed: no revenue, no tax, no cost and no stock entry was ever
 * written for that sale. The refund itself is a movement of money and always
 * needs its own balanced journal: the amount that is paid back is debited to
 * Returns Clearing and credited to the account the refund leaves from, and a
 * store-credit share is credited to Customer Advances.
 *
 * The cash leg is mandatory in both posting states; the other legs follow the
 * setting of the operation, so a refund made while posting is OFF writes only
 * its cash leg.
 */
export async function postLayawayReturnToGL(
  tx: DbOrTx,
  tenantId: string,
  input: LayawayReturnPostingInput
): Promise<string[]> {
  const settings = input.settings

  if (!settings.currentFiscalYearId) {
    throw new Error(
      'No active fiscal year configured. Please set a current fiscal year in Accounting Settings.'
    )
  }

  const clearingAccountId = await ensureReturnsClearingAccount(tx, tenantId)
  const costCenterId = settings.defaultCostCenterId || null
  const memo =
    'Layaway ' +
    input.layawayNo +
    ' refund against invoice ' +
    input.originalInvoiceNo

  const entries: GLEntryInput[] = []

  for (const share of input.shares) {
    if (compareMoney(share.amount, '0', input.currency) <= 0) continue

    // While automatic posting is OFF only the cash leg is posted: the other
    // shares keep the existing OFF behaviour of a return.
    const mandatory = share.method === 'cash'
    if (!mandatory && !settings.autoPostSales) continue

    const payoutAccountId = await resolveLayawayTenderAccount(
      tx,
      tenantId,
      share.method,
      settings
    )

    entries.push({
      accountId: clearingAccountId,
      debit: share.amount,
      partyType: input.customerId ? 'customer' : null,
      partyId: input.customerId,
      costCenterId,
      againstVoucherType: 'sale',
      againstVoucherId: input.originalSaleId,
      remarks: memo + ' (' + share.method + ')',
    })
    entries.push({
      accountId: payoutAccountId,
      credit: share.amount,
      partyType: input.customerId ? 'customer' : null,
      partyId: input.customerId,
      costCenterId,
      againstVoucherType: 'sale',
      againstVoucherId: input.originalSaleId,
      remarks: memo + ' (' + share.method + ')',
    })
  }

  if (compareMoney(input.creditShare, '0', input.currency) > 0 && settings.autoPostSales) {
    if (!settings.defaultAdvanceReceivedAccountId) {
      throw missingAccount('Customer Advances account')
    }

    entries.push({
      accountId: clearingAccountId,
      debit: input.creditShare,
      partyType: input.customerId ? 'customer' : null,
      partyId: input.customerId,
      costCenterId,
      againstVoucherType: 'sale',
      againstVoucherId: input.originalSaleId,
      remarks: memo + ' (store credit)',
    })
    entries.push({
      accountId: settings.defaultAdvanceReceivedAccountId,
      credit: input.creditShare,
      partyType: input.customerId ? 'customer' : null,
      partyId: input.customerId,
      costCenterId,
      againstVoucherType: 'sale',
      againstVoucherId: input.originalSaleId,
      remarks: memo + ' (store credit)',
    })
  }

  if (entries.length === 0) return []

  return createGLEntries(tx, {
    tenantId,
    postingDate: input.postingDate,
    voucherType: 'refund',
    voucherId: input.refundSaleId,
    voucherNumber: input.refundInvoiceNo,
    fiscalYearId: settings.currentFiscalYearId,
    currency: input.currency,
    entries,
  })
}
