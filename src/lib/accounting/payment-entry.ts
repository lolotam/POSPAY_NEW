// Payment Entry business logic
// Handles GL posting, outstanding calculations, allocation, and submission

import { createGLEntries, GLAccountInvalidError, type GLAccountExpectation, type GLEntryInput } from './gl'
import { accountingSettings, chartOfAccounts, paymentEntries, paymentLedger, paymentSchedules, sales, purchases, modesOfPayment } from '@/lib/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { assertRowFoundInScope, type BranchScope } from '@/lib/branches/scope'
import { percentOf, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { applyPurchasePayment } from '@/lib/purchases/balance'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { isKnet } from './knet-method'
import { toAmountText } from '@/lib/utils/round'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

interface InternalTransferAccountRow {
  id: string
  tenantId: string
  accountType: string
  isActive: boolean
  isGroup: boolean
}

/**
 * The reason an account cannot be used by an internal transfer, or null when
 * the account can carry one of its legs or deductions.
 */
function internalTransferAccountRefusal(
  account: InternalTransferAccountRow | null | undefined,
  tenantId: string,
): string | null {
  if (!account) {
    return 'An account of this internal transfer does not exist in this company.'
  }
  if (account.tenantId !== tenantId) {
    return 'An account of this internal transfer does not belong to this company.'
  }
  if (!account.isActive) {
    return 'An account of this internal transfer is not an active account.'
  }
  if (account.isGroup) {
    return 'An account of this internal transfer is a group of accounts and cannot carry a posting.'
  }
  if (account.accountType === 'receivable' || account.accountType === 'payable') {
    return 'An internal transfer cannot use a receivable or payable account.'
  }
  return null
}

/**
 * Reads the supplied accounts of an internal transfer with plain reads (no row
 * locks) and returns the first refusal, or null when every supplied account is
 * an active posting account of the company that is neither receivable nor
 * payable.
 */
export async function findInternalTransferAccountRefusal(
  tx: DbOrTx,
  tenantId: string,
  accountIds: readonly (string | null | undefined)[],
): Promise<string | null> {
  const uniqueIds = [...new Set(
    accountIds
      .filter((accountId): accountId is string => typeof accountId === 'string' && accountId.length > 0)
      .map((accountId) => accountId.toLowerCase()),
  )]
  if (uniqueIds.length === 0) return null

  const rows: InternalTransferAccountRow[] = await tx
    .select({
      id: chartOfAccounts.id,
      tenantId: chartOfAccounts.tenantId,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
      isGroup: chartOfAccounts.isGroup,
    })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.tenantId, tenantId),
      inArray(chartOfAccounts.id, uniqueIds),
    ))

  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row] as const))
  for (const accountId of uniqueIds) {
    const refusal = internalTransferAccountRefusal(byId.get(accountId) ?? null, tenantId)
    if (refusal) return refusal
  }
  return null
}

/**
 * The account checks an internal transfer runs on the locked rows of every
 * account of its voucher, in a fixed order, inside the GL writer.
 */
function internalTransferAccountChecks(
  tenantId: string,
  accountIds: readonly string[],
): GLAccountExpectation[] {
  return [...new Set(
    accountIds
      .filter((accountId) => typeof accountId === 'string' && accountId.length > 0)
      .map((accountId) => accountId.toLowerCase()),
  )]
    .sort()
    .map((accountId) => ({
      accountId,
      check: (row) => {
        const refusal = internalTransferAccountRefusal(row, tenantId)
        if (refusal) throw new GLAccountInvalidError(refusal)
      },
    }))
}

interface AccountingConfig {
  defaultReceivableAccountId: string | null
  defaultPayableAccountId: string | null
  defaultCashAccountId: string | null
  defaultBankAccountId: string | null
  defaultWriteOffAccountId: string | null
  defaultAdvanceReceivedAccountId: string | null
  defaultAdvancePaidAccountId: string | null
  currentFiscalYearId: string | null
}

async function getPaymentAccountingConfig(tx: DbOrTx, tenantId: string): Promise<AccountingConfig | null> {
  const [settings] = await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId, tenantId)).limit(1)
  if (!settings) return null
  return {
    defaultReceivableAccountId: settings.defaultReceivableAccountId,
    defaultPayableAccountId: settings.defaultPayableAccountId,
    defaultCashAccountId: settings.defaultCashAccountId,
    defaultBankAccountId: settings.defaultBankAccountId,
    defaultWriteOffAccountId: settings.defaultWriteOffAccountId,
    defaultAdvanceReceivedAccountId: settings.defaultAdvanceReceivedAccountId,
    defaultAdvancePaidAccountId: settings.defaultAdvancePaidAccountId,
    currentFiscalYearId: settings.currentFiscalYearId,
  }
}

interface PaymentEntryData {
  id: string
  tenantId: string
  entryNumber: string
  paymentType: 'receive' | 'pay' | 'internal_transfer'
  postingDate: string
  partyType?: 'customer' | 'supplier' | null
  partyId?: string | null
  modeOfPaymentId?: string | null
  paidFromAccountId: string
  paidToAccountId: string
  paidAmount: number
  receivedAmount: number
  totalAllocatedAmount: number
  unallocatedAmount: number
  writeOffAmount: number
  references: Array<{
    referenceType: string
    referenceId: string
    referenceNumber?: string | null
    totalAmount: number
    outstandingAmount: number
    allocatedAmount: number
    paymentScheduleId?: string | null
  }>
  costCenterId?: string | null
  deductions: Array<{
    accountId: string
    costCenterId?: string | null
    amount: number
    description?: string | null
  }>
}

/**
 * Posts a submitted PaymentEntry to the General Ledger.
 *
 * Receive (customer pays):
 *   Dr: paid_to (Bank/Cash)        [receivedAmount]
 *   Cr: paid_from (Receivable)     [paidAmount] party=customer
 *
 * Pay (to supplier):
 *   Dr: paid_to (Payable)          [paidAmount] party=supplier
 *   Cr: paid_from (Bank/Cash)      [paidAmount]
 *
 * Internal Transfer:
 *   Dr: paid_to (Bank B)           [receivedAmount]
 *   Cr: paid_from (Bank A)         [paidAmount]
 *
 * Deductions create additional GL entries for write-offs/exchange differences.
 */
export async function postPaymentEntryToGL(
  tx: DbOrTx,
  data: PaymentEntryData,
  resolvedCurrency?: string
): Promise<string[]> {
  const config = await getPaymentAccountingConfig(tx, data.tenantId)
  const currency = resolvedCurrency || (await getTenantCurrency(tx, data.tenantId))
  let paymentTag: GLEntryInput['paymentTag']
  if (data.modeOfPaymentId) {
    const [mode] = await tx.select({ methodKey: modesOfPayment.methodKey })
      .from(modesOfPayment)
      .where(and(eq(modesOfPayment.tenantId, data.tenantId), eq(modesOfPayment.id, data.modeOfPaymentId)))
      .limit(1)
    if (!mode) throw new GLAccountInvalidError('The mode of payment is not a mode of this company.')
    if (isKnet(mode.methodKey)) paymentTag = 'knet'
  }
  const entries: GLEntryInput[] = []

  if (data.paymentType === 'receive') {
    // Dr: Bank/Cash (paid_to)
    entries.push({
      accountId: data.paidToAccountId,
      debit: data.receivedAmount,
      paymentTag,
      costCenterId: data.costCenterId || null,
      remarks: `Payment received - ${data.entryNumber}`,
    })

    // For each reference, create a separate Cr entry with against_voucher
    if (data.references.length > 0) {
      for (const ref of data.references) {
        entries.push({
          accountId: data.paidFromAccountId,
          credit: ref.allocatedAmount,
          partyType: data.partyType || null,
          partyId: data.partyId || null,
          costCenterId: data.costCenterId || null,
          againstVoucherType: ref.referenceType,
          againstVoucherId: ref.referenceId,
          remarks: `Payment against ${ref.referenceNumber || ref.referenceType}`,
        })
      }
    }

    // Unallocated amount (advance)
    if (data.unallocatedAmount > 0) {
      entries.push({
        accountId: data.paidFromAccountId,
        credit: data.unallocatedAmount,
        partyType: data.partyType || null,
        partyId: data.partyId || null,
        costCenterId: data.costCenterId || null,
        remarks: 'Advance payment (unallocated)',
      })
    }
  } else if (data.paymentType === 'pay') {
    // Dr: Payable (paid_to) - for each reference with against_voucher
    if (data.references.length > 0) {
      for (const ref of data.references) {
        entries.push({
          accountId: data.paidToAccountId,
          debit: ref.allocatedAmount,
          partyType: data.partyType || null,
          partyId: data.partyId || null,
          costCenterId: data.costCenterId || null,
          againstVoucherType: ref.referenceType,
          againstVoucherId: ref.referenceId,
          remarks: `Payment against ${ref.referenceNumber || ref.referenceType}`,
        })
      }
    }

    // Unallocated amount (advance to supplier)
    if (data.unallocatedAmount > 0) {
      entries.push({
        accountId: data.paidToAccountId,
        debit: data.unallocatedAmount,
        partyType: data.partyType || null,
        partyId: data.partyId || null,
        costCenterId: data.costCenterId || null,
        remarks: 'Advance payment (unallocated)',
      })
    }

    // Cr: Bank/Cash (paid_from)
    entries.push({
      accountId: data.paidFromAccountId,
      credit: data.paidAmount,
      paymentTag,
      costCenterId: data.costCenterId || null,
      remarks: `Payment made - ${data.entryNumber}`,
    })
  } else {
    // Internal Transfer
    entries.push({
      accountId: data.paidToAccountId.toLowerCase(),
      debit: data.receivedAmount,
      paymentTag,
      costCenterId: data.costCenterId || null,
      remarks: `Internal transfer in - ${data.entryNumber}`,
    })
    entries.push({
      accountId: data.paidFromAccountId.toLowerCase(),
      credit: data.paidAmount,
      paymentTag,
      costCenterId: data.costCenterId || null,
      remarks: `Internal transfer out - ${data.entryNumber}`,
    })
  }

  // Deductions (write-off, exchange gain/loss)
  for (const deduction of data.deductions) {
    entries.push({
      accountId: data.paymentType === 'internal_transfer'
        ? deduction.accountId.toLowerCase()
        : deduction.accountId,
      debit: deduction.amount > 0
        ? Number(roundMoney(toAmountText(deduction.amount), currency))
        : 0,
      credit: deduction.amount < 0
        ? Number(roundMoney(toAmountText(Math.abs(deduction.amount)), currency))
        : 0,
      costCenterId: deduction.costCenterId || null,
      remarks: deduction.description || 'Payment deduction',
    })
  }

  // Fix #11: Verify entries balance before posting (defense-in-depth)
  // The sums are exact: the amounts are decimal text at the currency's decimals.
  const totalDebit = sumMoney(entries.map((e) => toAmountText(e.debit || 0)), currency)
  const totalCredit = sumMoney(entries.map((e) => toAmountText(e.credit || 0)), currency)
  const diff = subMoney(totalDebit, totalCredit, currency)
  if (Number(diff) !== 0) {
    throw new Error(`Payment entry GL imbalance: debits=${totalDebit}, credits=${totalCredit}, diff=${diff}`)
  }

  const accountChecks = data.paymentType === 'internal_transfer'
    ? internalTransferAccountChecks(data.tenantId, entries.map((entry) => entry.accountId))
    : null

  return createGLEntries(tx, {
    tenantId: data.tenantId,
    postingDate: data.postingDate,
    voucherType: 'payment_entry',
    voucherId: data.id,
    voucherNumber: data.entryNumber,
    fiscalYearId: config?.currentFiscalYearId || null,
    entries,
    ...(accountChecks ? { accountChecks } : {}),
  })
}

/**
 * Updates invoice outstanding amounts after payment allocation.
 * Updates paidAmount on sales/purchases and payment schedule statuses.
 *
 * The allocated amount is written as decimal text at the currency's decimals, so the
 * SQL arithmetic adds exactly what the allocation says.
 */
export async function updateInvoiceOutstanding(
  tx: DbOrTx,
  references: ReadonlyArray<{
    referenceType: string
    referenceId: string
    allocatedAmount: string
    paymentScheduleId?: string | null
  }>,
  currency: string,
  options: { tenantId: string; scope: BranchScope }
): Promise<Map<string, string>> {
  const branchByReference = new Map<string, string>()
  for (const ref of references) {
    let targetPurchase: {
      id: string
      branchId: string
      total: string
      paidAmount: string
      status: string
      isReturn: boolean
    } | undefined
    const allocated = toDbAmount(ref.allocatedAmount, currency, { integerDigits: 13 })

    // Station 1.9, K6: the branch of every invoice the allocation belongs to
    // is read in this transaction and checked, so a scoped person never writes
    // an invoice of a branch outside their scope.
    //
    // The check is the strict one: an invoice of another branch is invisible
    // on the money tables (the RLS policies hide it), so the read answers with
    // nothing. A check that accepts a missing row would let the write run on
    // a row nobody may see: the update would touch no row and the payment
    // entry would be written as if the invoice had been paid.
    //
    // The scope is a required argument (station 1.9, fix round 2, item 8):
    // an optional scope would let a caller skip the check silently.
    {
      if (ref.referenceType === 'sale') {
        const [targetSale] = await tx
          .select({ id: sales.id, branchId: sales.branchId })
          .from(sales)
          .where(and(
            eq(sales.id, ref.referenceId),
            eq(sales.tenantId, options.tenantId),
          ))
          .limit(1)

        assertRowFoundInScope(options.scope, targetSale)
        if (targetSale.branchId) branchByReference.set(ref.referenceId, targetSale.branchId)
      } else if (ref.referenceType === 'purchase') {
        const [purchaseRow] = await tx
          .select({ id: purchases.id, branchId: purchases.branchId, total: purchases.total, paidAmount: purchases.paidAmount, status: purchases.status, isReturn: purchases.isReturn })
          .from(purchases)
          .where(and(
            eq(purchases.id, ref.referenceId),
            eq(purchases.tenantId, options.tenantId),
          ))
          .limit(1)

        assertRowFoundInScope(options.scope, purchaseRow)
        if (purchaseRow.branchId) branchByReference.set(ref.referenceId, purchaseRow.branchId)
        targetPurchase = purchaseRow
      }
    }

    if (ref.referenceType === 'sale') {
      // Update sale paidAmount
      await tx.update(sales).set({
        paidAmount: sql`CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3))`,
        status: sql`CASE
          WHEN CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) >= CAST(${sales.total} AS numeric) THEN 'completed'
          WHEN CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) > 0 THEN 'partial'
          ELSE ${sales.status}
        END`,
      }).where(and(eq(sales.tenantId, options.tenantId), eq(sales.id, ref.referenceId)))
    } else if (ref.referenceType === 'purchase' && targetPurchase) {
      // Update purchase paidAmount
      //
      // The row is already locked FOR UPDATE by the caller (the submit route
      // locks the whole batch before this helper runs), and the money is
      // computed from the one row the scope check above read, so the decision
      // is made on the state that read answered with.

      // The paid amount and the status are computed with the money helpers,
      // not with SQL CASE text: the comparison rounds every operand to the
      // minor units of the currency, so a purchase with three historic
      // decimals is marked paid exactly when its rounded balance reaches
      // zero, and a paid amount that lands on the whole total is not left
      // 'partial' over a fils the currency cannot express.
      const { paidAmount: nextPaid, status: nextStatus } = applyPurchasePayment(targetPurchase, allocated, currency)
      await tx.update(purchases).set({
        paidAmount: nextPaid,
        status: nextStatus,
      }).where(and(eq(purchases.tenantId, options.tenantId), eq(purchases.id, ref.referenceId)))
    }

    // Update payment schedule if linked
    if (ref.paymentScheduleId) {
      await tx.update(paymentSchedules).set({
        paidAmount: sql`CAST(CAST(${paymentSchedules.paidAmount} AS numeric) + ${allocated} AS numeric(16,3))`,
        outstanding: sql`CAST(CAST(${paymentSchedules.outstanding} AS numeric) - ${allocated} AS numeric(16,3))`,
        status: sql`CASE
          WHEN CAST(CAST(${paymentSchedules.outstanding} AS numeric) - ${allocated} AS numeric(16,3)) <= 0 THEN 'paid'
          WHEN CAST(CAST(${paymentSchedules.paidAmount} AS numeric) + ${allocated} AS numeric(16,3)) > 0 THEN 'partly_paid'
          ELSE ${paymentSchedules.status}
        END`,
      }).where(and(eq(paymentSchedules.tenantId, options.tenantId), eq(paymentSchedules.id, ref.paymentScheduleId)))
    }
  }
  return branchByReference
}

/**
 * Creates payment ledger entries for fast outstanding queries.
 */
export async function createPaymentLedgerEntries(
  tx: DbOrTx,
  data: PaymentEntryData,
  config: AccountingConfig | null,
  resolvedCurrency?: string
): Promise<void> {
  if (data.paymentType === 'internal_transfer') return
  if (!data.partyType || !data.partyId) return

  const currency = resolvedCurrency || (await getTenantCurrency(tx, data.tenantId))
  const accountType = data.partyType === 'customer' ? 'receivable' : 'payable'
  const accountId = data.partyType === 'customer'
    ? (config?.defaultReceivableAccountId || data.paidFromAccountId)
    : (config?.defaultPayableAccountId || data.paidToAccountId)

  // For each reference, create a negative entry (reduces outstanding)
  for (const ref of data.references) {
    await tx.insert(paymentLedger).values({
      tenantId: data.tenantId,
      postingDate: data.postingDate,
      accountType,
      accountId,
      partyType: data.partyType,
      partyId: data.partyId,
      voucherType: 'payment_entry',
      voucherId: data.id,
      againstVoucherType: ref.referenceType,
      againstVoucherId: ref.referenceId,
      amount: toDbAmount(toAmountText(-ref.allocatedAmount), currency, { integerDigits: 13 }), // negative = reduces outstanding
      dueDate: null,
    })
  }

  // Unallocated (advance) entry
  if (data.unallocatedAmount > 0) {
    await tx.insert(paymentLedger).values({
      tenantId: data.tenantId,
      postingDate: data.postingDate,
      accountType,
      accountId,
      partyType: data.partyType,
      partyId: data.partyId,
      voucherType: 'payment_entry',
      voucherId: data.id,
      amount: toDbAmount(toAmountText(-data.unallocatedAmount), currency, { integerDigits: 13 }),
      dueDate: null,
    })
  }
}

/**
 * Calculate payment schedule due dates from a template
 */
export function calculatePaymentSchedule(
  invoiceDate: string, // YYYY-MM-DD
  total: number,
  templateItems: Array<{
    paymentTermId: string
    invoicePortion: number
    dueDateBasedOn: string
    creditDays: number
    discountType?: string | null
    discount?: number | null
    discountValidityDays?: number | null
  }>,
  currency: string
): Array<{
  paymentTermId: string
  dueDate: string
  invoicePortion: number
  paymentAmount: number
  outstanding: number
  discountType?: string | null
  discount?: number | null
  discountDate?: string | null
}> {
  const baseDate = new Date(invoiceDate)
  return templateItems.map(item => {
    let dueDate: Date

    switch (item.dueDateBasedOn) {
      case 'days_after_invoice':
        dueDate = new Date(baseDate)
        dueDate.setDate(dueDate.getDate() + item.creditDays)
        break
      case 'days_after_month_end': {
        dueDate = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 0) // last day of month
        dueDate.setDate(dueDate.getDate() + item.creditDays)
        break
      }
      case 'months_after_month_end': {
        dueDate = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1 + item.creditDays, 0) // last day of month + N months
        break
      }
      default:
        dueDate = new Date(baseDate)
        dueDate.setDate(dueDate.getDate() + item.creditDays)
    }

    const paymentAmount = Number(percentOf(toAmountText(total), item.invoicePortion, currency))

    let discountDate: string | null = null
    if (item.discountValidityDays && item.discountValidityDays > 0) {
      const dd = new Date(baseDate)
      dd.setDate(dd.getDate() + item.discountValidityDays)
      discountDate = dd.toISOString().split('T')[0]
    }

    return {
      paymentTermId: item.paymentTermId,
      dueDate: dueDate.toISOString().split('T')[0],
      invoicePortion: item.invoicePortion,
      paymentAmount,
      outstanding: paymentAmount,
      discountType: item.discountType || null,
      discount: item.discount || null,
      discountDate,
    }
  })
}

/**
 * Generate a unique entry number for payment entries
 */
export async function generateEntryNumber(tx: DbOrTx, tenantId: string): Promise<string> {
  // Use advisory lock to prevent duplicate numbers
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payment_entry_' || ${tenantId}))`)

  const [result] = await tx.select({
    maxNum: sql<string>`COALESCE(MAX(CAST(SUBSTRING(${paymentEntries.entryNumber} FROM 4) AS integer)), 0)`,
  }).from(paymentEntries)

  const nextNum = Number(result?.maxNum || 0) + 1
  return `PE-${String(nextNum).padStart(4, '0')}`
}
