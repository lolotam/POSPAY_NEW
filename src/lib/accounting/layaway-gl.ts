// Layaway posting: the receipts, the settlement of a completion and the
// forfeiture of a contract (station layaway-cash, R03 and R05-R07).
//
// The module never reads the posting setting on its own: the caller locks the
// tenant snapshot once per transaction and hands it to postIfEnabled, so the
// decision of an operation cannot change between the read and the commit.

import { accountingSettings, glEntries, modesOfPayment } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { createGLEntries, type GLEntryInput } from './gl'
import { ensureKnetModeOfPayment } from './modes-of-payment'
import { compareMoney, sumMoney } from '@/lib/money'
import { NextResponse } from 'next/server'
import { PostingRequiredError } from './post-if-enabled'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/** The posting settings of a tenant, as the locked snapshot of one transaction. */
export interface PostingSettings {
  autoPostSales: boolean
  autoPostPurchases: boolean
  currentFiscalYearId: string | null
  defaultReceivableAccountId: string | null
  defaultPayableAccountId: string | null
  defaultIncomeAccountId: string | null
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
}

/**
 * Reads accounting_settings once for the operation, inside the caller's
 * transaction, and locks the row when it exists.
 *
 * A missing row is not an error: it fixes OFF for this operation, even if a row
 * appears later. A failed read aborts the operation: the error is not caught.
 * The lock is held until the caller commits or rolls back.
 */
export async function readPostingSettings(
  tx: DbOrTx,
  tenantId: string,
): Promise<PostingSettings | null> {
  const [row] = await tx
    .select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .for('update')

  if (!row) return null

  return {
    autoPostSales: row.autoPostSales,
    autoPostPurchases: row.autoPostPurchases,
    currentFiscalYearId: row.currentFiscalYearId,
    defaultReceivableAccountId: row.defaultReceivableAccountId,
    defaultPayableAccountId: row.defaultPayableAccountId,
    defaultIncomeAccountId: row.defaultIncomeAccountId,
    defaultCashAccountId: row.defaultCashAccountId,
    defaultBankAccountId: row.defaultBankAccountId,
    defaultTaxAccountId: row.defaultTaxAccountId,
    defaultCOGSAccountId: row.defaultCOGSAccountId,
    defaultStockAccountId: row.defaultStockAccountId,
    defaultRoundOffAccountId: row.defaultRoundOffAccountId,
    defaultAdvanceReceivedAccountId: row.defaultAdvanceReceivedAccountId,
    defaultCostCenterId: row.defaultCostCenterId,
    defaultStockAdjustmentAccountId: row.defaultStockAdjustmentAccountId,
    defaultWipAccountId: row.defaultWipAccountId || null,
    defaultGiftCardLiabilityAccountId: row.defaultGiftCardLiabilityAccountId || null,
    defaultCashOverShortAccountId: row.defaultCashOverShortAccountId || null,
  }
}

/** A receipt of a layaway, as the settlement reads it. */
export interface ReceiptRow {
  id: string
  amount: string
  paymentMethod: string
  autoPostSales: boolean | null
  tenderAccountId: string | null
  advanceAccountId: string | null
}

/** The accounts a receipt was posted to; both are stored on the receipt. */
export interface ReceiptAccounts {
  tenderAccountId: string
  advanceAccountId: string
}

function missingAccount(what: string): Error {
  return new Error(
    'GL_ACCOUNTS_MISSING: Cannot post a layaway receipt - missing ' +
      what +
      '. Configure in Settings -> Accounting.'
  )
}

/**
 * The account of a tender of a layaway receipt (R03).
 *
 * Cash is posted to the cash account. Card, bank transfer and KNET are posted to
 * the account of their mode of payment or, when the tenant mapped none, to the
 * bank account of the tenant: the money of a bank tender never lands in the cash
 * account. A tender whose account cannot be resolved is refused instead of being
 * posted somewhere else.
 */
export async function resolveLayawayTenderAccount(
  tx: DbOrTx,
  tenantId: string,
  method: string,
  settings: PostingSettings,
): Promise<string> {
  const [mode] = await tx
    .select({ defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(
      and(
        eq(modesOfPayment.tenantId, tenantId),
        eq(modesOfPayment.methodKey, method),
        eq(modesOfPayment.isEnabled, true),
      )
    )
    .limit(1)

  if (mode && mode.defaultAccountId) return mode.defaultAccountId

  if (method === 'cash') {
    if (!settings.defaultCashAccountId) throw missingAccount('Cash account')
    return settings.defaultCashAccountId
  }

  if (method === 'knet') {
    // A company that was set up before KNET existed has no mode of payment for
    // it: the row is written here, the first time a KNET tender is posted.
    const knetAccountId = await ensureKnetModeOfPayment(tx, tenantId)
    if (!knetAccountId) throw missingAccount('Bank account')
    return knetAccountId
  }

  if (method === 'card' || method === 'bank_transfer') {
    if (!settings.defaultBankAccountId) throw missingAccount('Bank account')
    return settings.defaultBankAccountId
  }

  throw new Error('LAYAWAY_METHOD_UNSUPPORTED: ' + method)
}

/** The Customer Advances account a new receipt is credited to. */
export function resolveLayawayAdvanceAccount(settings: PostingSettings): string {
  if (!settings.defaultAdvanceReceivedAccountId) {
    throw missingAccount('Customer Advances account')
  }
  return settings.defaultAdvanceReceivedAccountId
}

export interface LayawayReceiptPostingInput {
  receiptId: string
  layawayId: string
  layawayNo: string
  customerId: string
  paymentDate: string
  /** The amount as exact decimal text at the currency's decimals. */
  amount: string
  method: string
  currency: string
  settings: PostingSettings
}

/**
 * Posts one layaway receipt: Dr the account of the tender, Cr Customer Advances.
 *
 * The voucher stays the layaway (voucherId = layawayId) and both lines are
 * identified by againstVoucherType = 'layaway_payment' and
 * againstVoucherId = receipt.id, so the settlement can match a journal to the
 * receipt it belongs to. Returns the accounts the journal used: the caller stores
 * them on the receipt, where they stay immutable.
 */
export async function postLayawayReceiptToGL(
  tx: DbOrTx,
  tenantId: string,
  input: LayawayReceiptPostingInput,
): Promise<{ entryIds: string[]; accounts: ReceiptAccounts }> {
  const settings = input.settings

  if (!settings.currentFiscalYearId) {
    throw new Error(
      'No active fiscal year configured. Please set a current fiscal year in Accounting Settings.'
    )
  }

  if (compareMoney(input.amount, '0', input.currency) <= 0) {
    throw new Error('LAYAWAY_AMOUNT_INVALID: a layaway receipt must be positive')
  }

  const tenderAccountId = await resolveLayawayTenderAccount(tx, tenantId, input.method, settings)
  const advanceAccountId = resolveLayawayAdvanceAccount(settings)
  const costCenterId = settings.defaultCostCenterId || null

  const entryIds = await createGLEntries(tx, {
    tenantId,
    postingDate: input.paymentDate,
    voucherType: 'layaway_payment',
    voucherId: input.layawayId,
    voucherNumber: input.layawayNo,
    fiscalYearId: settings.currentFiscalYearId,
    currency: input.currency,
    entries: [
      {
        accountId: tenderAccountId,
        debit: input.amount,
        costCenterId,
        againstVoucherType: 'layaway_payment',
        againstVoucherId: input.receiptId,
        remarks: 'Layaway receipt received (' + input.method + ')',
      },
      {
        accountId: advanceAccountId,
        credit: input.amount,
        partyType: 'customer',
        partyId: input.customerId,
        costCenterId,
        againstVoucherType: 'layaway_payment',
        againstVoucherId: input.receiptId,
        remarks: 'Customer layaway deposit',
      },
    ],
  })

  if (entryIds.length === 0) {
    throw new Error('GL_POSTING_FAILED: the layaway receipt produced no journal entry')
  }

  return { entryIds, accounts: { tenderAccountId, advanceAccountId } }
}

/** One proven posted receipt: the liability the settlement has to consume. */
export interface SettlementLine {
  receiptId: string
  /** The Customer Advances account the receipt was credited to. */
  advanceAccountId: string
  amount: string
}

export type SettlementProof =
  | { ok: true; posted: SettlementLine[]; omitted: { receiptId: string; amount: string }[] }
  | { ok: false; reason: string }

/**
 * Proves the posting history of a layaway before a settlement (R05, P2).
 *
 * A receipt that recorded ON has to be matched, line by line, to the journal it
 * says it wrote: same tenant, same contract, same customer, the exact amount, the
 * immutable tender and advance accounts of the receipt, the two sides and the
 * reference of the receipt. A receipt that recorded OFF is a deliberate omission
 * and needs no journal. A legacy receipt without a flag proves nothing by itself:
 * it is accepted only when exactly one balanced journal of this contract matches
 * it without ambiguity.
 *
 * The proof is deliberately strict: a missing, partial, duplicated, reversed,
 * misattributed or ambiguous journal is a failure, never an inferred posting.
 */
export async function proveLayawaySettlement(
  tx: DbOrTx,
  tenantId: string,
  input: {
    layawayId: string
    customerId: string
    receipts: ReceiptRow[]
    currency: string
  },
): Promise<SettlementProof> {
  const layawayId = input.layawayId
  const customerId = input.customerId
  const receipts = input.receipts
  const currency = input.currency

  const lines = await tx
    .select({
      id: glEntries.id,
      accountId: glEntries.accountId,
      debit: glEntries.debit,
      credit: glEntries.credit,
      partyType: glEntries.partyType,
      partyId: glEntries.partyId,
      againstVoucherType: glEntries.againstVoucherType,
      againstVoucherId: glEntries.againstVoucherId,
    })
    .from(glEntries)
    .where(
      and(
        eq(glEntries.tenantId, tenantId),
        eq(glEntries.voucherType, 'layaway_payment'),
        eq(glEntries.voucherId, layawayId),
      )
    )

  interface GlLine {
    accountId: string
    debit: string
    credit: string
    partyType: string | null
    partyId: string | null
    againstVoucherType: string | null
    againstVoucherId: string | null
  }

  const allLines = lines as GlLine[]
  const claimed = new Set<string>()
  const posted: SettlementLine[] = []
  const omitted: { receiptId: string; amount: string }[] = []

  for (const receipt of receipts) {
    const own = allLines.filter(
      (line) =>
        line.againstVoucherType === 'layaway_payment' && line.againstVoucherId === receipt.id
    )

    if (receipt.autoPostSales === false) {
      // A recorded OFF is a deliberate omission: no journal is expected, and a
      // journal that claims the receipt is a contradiction.
      if (own.length > 0) {
        return { ok: false, reason: 'receipt ' + receipt.id + ' recorded OFF but has a journal' }
      }
      omitted.push({ receiptId: receipt.id, amount: receipt.amount })
      continue
    }

    if (receipt.autoPostSales === true) {
      if (!receipt.tenderAccountId || !receipt.advanceAccountId) {
        return { ok: false, reason: 'receipt ' + receipt.id + ' recorded ON without its accounts' }
      }
      const failure = matchReceiptJournal(own, receipt, customerId, currency)
      if (failure) return { ok: false, reason: 'receipt ' + receipt.id + ': ' + failure }
      claimed.add(receipt.id)
      posted.push({
        receiptId: receipt.id,
        advanceAccountId: receipt.advanceAccountId,
        amount: receipt.amount,
      })
      continue
    }

    // A legacy receipt: only one unambiguous balanced journal of this contract,
    // which no other receipt claims, can prove it.
    const creditCandidates = allLines.filter((line) => {
      const key = line.againstVoucherId || ''
      if (key && claimed.has(key)) return false
      return (
        line.againstVoucherType === null &&
        compareMoney(line.credit, '0', currency) > 0 &&
        line.partyType === 'customer' &&
        line.partyId === customerId &&
        compareMoney(line.credit, receipt.amount, currency) === 0
      )
    })

    if (creditCandidates.length !== 1) {
      return {
        ok: false,
        reason:
          'receipt ' +
          receipt.id +
          ' has no unambiguous advance journal (' +
          creditCandidates.length +
          ' candidates)',
      }
    }

    const creditLine = creditCandidates[0]
    const debitCandidates = allLines.filter(
      (line) =>
        line.againstVoucherType === null &&
        compareMoney(line.debit, receipt.amount, currency) === 0 &&
        compareMoney(line.credit, '0', currency) === 0 &&
        line.accountId !== creditLine.accountId
    )

    if (debitCandidates.length !== 1) {
      return {
        ok: false,
        reason:
          'receipt ' +
          receipt.id +
          ' has no unambiguous tender journal (' +
          debitCandidates.length +
          ' candidates)',
      }
    }

    claimed.add(receipt.id)
    posted.push({
      receiptId: receipt.id,
      advanceAccountId: creditLine.accountId,
      amount: receipt.amount,
    })
  }

  return { ok: true, posted, omitted }
}

/**
 * Matches the journal of one receipt that recorded ON. Returns a reason when the
 * journal does not prove the receipt, or null when it does.
 */
function matchReceiptJournal(
  own: Array<{
    accountId: string
    debit: string
    credit: string
    partyType: string | null
    partyId: string | null
  }>,
  receipt: ReceiptRow,
  customerId: string,
  currency: string
): string | null {
  if (own.length !== 2) return 'expected 2 journal lines, found ' + own.length

  const debitLines = own.filter((line) => compareMoney(line.debit, '0', currency) > 0)
  const creditLines = own.filter((line) => compareMoney(line.credit, '0', currency) > 0)

  if (debitLines.length !== 1 || creditLines.length !== 1) {
    return 'the journal is not one debit and one credit'
  }

  const debitLine = debitLines[0]
  const creditLine = creditLines[0]

  if (debitLine.accountId !== receipt.tenderAccountId) {
    return 'the debit is not on the recorded tender account'
  }
  if (creditLine.accountId !== receipt.advanceAccountId) {
    return 'the credit is not on the recorded advance account'
  }
  if (compareMoney(debitLine.debit, receipt.amount, currency) !== 0) {
    return 'the debit does not match the receipt amount'
  }
  if (compareMoney(creditLine.credit, receipt.amount, currency) !== 0) {
    return 'the credit does not match the receipt amount'
  }
  if (creditLine.partyType !== 'customer' || creditLine.partyId !== customerId) {
    return 'the advance is not the advance of this customer'
  }

  return null
}

/**
 * The refusal of a posting failure, as the API/error contract of the station
 * describes it: a missing configuration is a 400, a posting that was required
 * and did not happen is a 409. Returns null for an error that is not a posting
 * failure, so the caller keeps its own mapping.
 */
export function postingErrorResponse(error: unknown): NextResponse | null {
  const message = error instanceof Error ? error.message : String(error)

  if (message.startsWith('GL_ACCOUNTS_MISSING')) {
    return NextResponse.json(
      { error: 'Configure the required ledger accounts.', code: 'GL_ACCOUNTS_MISSING' },
      { status: 400 }
    )
  }

  if (error instanceof PostingRequiredError || message.startsWith('GL_POSTING_FAILED')) {
    return NextResponse.json(
      { error: 'Posting failed. No changes were saved.', code: 'GL_POSTING_FAILED' },
      { status: 409 }
    )
  }

  if (message.startsWith('LAYAWAY_METHOD_UNSUPPORTED')) {
    return NextResponse.json(
      {
        error: 'Choose cash, card, bank transfer or KNET.',
        code: 'LAYAWAY_METHOD_UNSUPPORTED',
      },
      { status: 400 }
    )
  }

  return null
}

/** The sum of the proven posted receipts, as exact decimal text. */
export function sumSettlement(lines: SettlementLine[], currency: string): string {
  return sumMoney(
    lines.map((line) => line.amount),
    currency
  )
}

export interface LayawayForfeitPostingInput {
  layawayId: string
  layawayNo: string
  customerId: string
  /** The amount that is forfeited, as exact decimal text. */
  amount: string
  currency: string
  postingDate: string
  /** The proven receipts, with the share of the forfeiture that falls on each. */
  shares: { receiptId: string; advanceAccountId: string; amount: string }[]
  settings: PostingSettings
}

/**
 * Posts the forfeiture of a layaway: Dr the historical Customer Advances account
 * of each receipt for its share, Cr forfeiture income (R07).
 *
 * The current default advance account is never substituted for the account a
 * receipt was posted to.
 */
export async function postLayawayForfeitToGL(
  tx: DbOrTx,
  tenantId: string,
  input: LayawayForfeitPostingInput,
): Promise<string[]> {
  const settings = input.settings

  if (!settings.currentFiscalYearId) {
    throw new Error(
      'No active fiscal year configured. Please set a current fiscal year in Accounting Settings.'
    )
  }
  if (!settings.defaultIncomeAccountId) {
    throw missingAccount('Sales Revenue account')
  }
  if (input.shares.length === 0) {
    throw new Error('GL_POSTING_FAILED: a forfeiture needs at least one receipt share')
  }

  const costCenterId = settings.defaultCostCenterId || null
  const entries: GLEntryInput[] = input.shares.map((share) => ({
    accountId: share.advanceAccountId,
    debit: share.amount,
    partyType: 'customer' as const,
    partyId: input.customerId,
    costCenterId,
    againstVoucherType: 'layaway_payment',
    againstVoucherId: share.receiptId,
    remarks: 'Layaway forfeit - advance of receipt ' + share.receiptId,
  }))

  entries.push({
    accountId: settings.defaultIncomeAccountId,
    credit: input.amount,
    costCenterId,
    againstVoucherType: 'layaway_forfeit',
    againstVoucherId: input.layawayId,
    remarks: 'Layaway forfeit income (' + input.layawayNo + ')',
  })

  const entryIds = await createGLEntries(tx, {
    tenantId,
    postingDate: input.postingDate,
    voucherType: 'layaway_forfeit',
    voucherId: input.layawayId,
    voucherNumber: input.layawayNo,
    fiscalYearId: settings.currentFiscalYearId,
    currency: input.currency,
    entries,
  })

  if (entryIds.length === 0) {
    throw new Error('GL_POSTING_FAILED: the forfeiture produced no journal entry')
  }

  return entryIds
}
