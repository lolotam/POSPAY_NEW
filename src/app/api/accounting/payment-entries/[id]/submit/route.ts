import { lockInvoiceExposure } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, paymentEntryDeductions, accountingSettings, sales } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { addMoney, compareMoney, roundMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPaymentEntryToGL, updateInvoiceOutstanding, createPaymentLedgerEntries } from '@/lib/accounting/payment-entry'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { glRefusal } from '@/lib/accounting/gl-refusal'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'manageAccounting')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  let result
  try {
  result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const tenantId = session.user.tenantId

    // The currency of the tenant decides the decimals of every amount written here.
    const currency = await getTenantCurrency(tx, tenantId)

    // Fetch entry
    const [entry] = await tx.select().from(paymentEntries).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).for('update')
    if (!entry) return NextResponse.json({ error: 'Payment entry not found' }, { status: 404 })
    if (entry.status !== 'draft') {
      return NextResponse.json({ error: 'Only draft entries can be submitted' }, { status: 400 })
    }

    // Validate accounts are set
    if (!entry.paidFromAccountId || !entry.paidToAccountId) {
      return NextResponse.json({ error: 'Both paid from and paid to accounts must be set' }, { status: 400 })
    }

    // Fetch references and deductions
    const references = await tx.select().from(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.paymentEntryId, id)))
    const deductions = await tx.select().from(paymentEntryDeductions).where(and(eq(paymentEntryDeductions.tenantId, tenantId), eq(paymentEntryDeductions.paymentEntryId, id)))

    // Fetch accounting config for payment ledger
    const [settings] = await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId, tenantId)).limit(1)

    // Build data for GL posting
    const data = {
      id: entry.id,
      tenantId,
      entryNumber: entry.entryNumber,
      paymentType: entry.paymentType,
      postingDate: entry.postingDate,
      partyType: entry.partyType,
      partyId: entry.partyId,
      modeOfPaymentId: entry.modeOfPaymentId,
      paidFromAccountId: entry.paidFromAccountId,
      paidToAccountId: entry.paidToAccountId,
      paidAmount: Number(entry.paidAmount),
      receivedAmount: Number(entry.receivedAmount),
      totalAllocatedAmount: Number(entry.totalAllocatedAmount),
      unallocatedAmount: Number(entry.unallocatedAmount),
      writeOffAmount: Number(entry.writeOffAmount),
      references: references.map(r => ({
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        referenceNumber: r.referenceNumber,
        totalAmount: Number(r.totalAmount),
        outstandingAmount: Number(r.outstandingAmount),
        allocatedAmount: Number(r.allocatedAmount),
        paymentScheduleId: r.paymentScheduleId,
      })),
      deductions: deductions.map(d => ({
        accountId: d.accountId,
        costCenterId: d.costCenterId,
        amount: Number(d.amount),
        description: d.description,
      })),
    }

    // Stage 3 critique, item 1: the draft carries the balance the client sent
    // when it was created, and that balance may be stale by the time the entry
    // is submitted: two drafts of the same amount can be written against one
    // debt. The live balance is recomputed here, before a single line reaches
    // the ledger, so a second draft is refused with no GL effect.
    //
    // The sales the entry allocates to are locked FOR UPDATE in a fixed order
    // (the order of their ids), so two submits of the same invoices take the
    // locks in the same order and cannot deadlock, and the balance cannot
    // change between this check and the update of the invoice below.
    const saleReferenceIds = [
      ...new Set(
        references
          .filter((reference) => reference.referenceType === 'sale')
          .map((reference) => reference.referenceId),
      ),
    ].sort()

    if (saleReferenceIds.length > 0) {
      const lockedSales = new Map<string, string>()
      for (const saleId of saleReferenceIds) {
        const [lockedSale] = await tx
          .select({ id: sales.id, total: sales.total, status: sales.status, isReturn: sales.isReturn, branchId: sales.branchId })
          .from(sales)
          .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
          .for('update')
        assertRowFoundInScope(COMPANY_SCOPE, lockedSale)
        if (
          lockedSale.isReturn ||
          !['pending', 'partial', 'completed'].includes(lockedSale.status)
        ) {
          return NextResponse.json(
            { error: 'This invoice cannot receive a payment', code: 'SALE_NOT_PAYABLE', saleId },
            { status: 400 },
          )
        }
        lockedSales.set(lockedSale.id, moneyText(lockedSale.total, currency))
      }

      // Every allocation of this entry is summed per sale: one entry may
      // allocate to the same invoice more than once.
      await lockInvoiceExposure(tx, tenantId, saleReferenceIds)
      const allocatedBySale = new Map<string, string>()
      for (const reference of references) {
        if (reference.referenceType !== 'sale') continue
        const previous = allocatedBySale.get(reference.referenceId) ?? roundMoney('0', currency)
        allocatedBySale.set(
          reference.referenceId,
          addMoney(previous, moneyText(reference.allocatedAmount, currency), currency),
        )
      }

      // The screen of this route is a company screen, so the money of the
      // invoice is read at company scope: a payment that was taken in another
      // branch counts, and the entry can never allocate more than what is
      // still owed.
      for (const [saleId, allocatedText] of allocatedBySale) {
        const saleTotal = lockedSales.get(saleId)
        if (saleTotal === undefined) continue
        const allocations = await readSalePaymentAllocations(
          { elevated: true },
          COMPANY_SCOPE,
          tx,
          tenantId,
          saleId,
          currency,
        )
        const { outstanding } = saleOutstanding(saleTotal, allocations, currency)
        if (compareMoney(allocatedText, outstanding, currency) > 0) {
          return NextResponse.json(
            {
              error: `Allocated amount (${allocatedText}) exceeds what is still due on the invoice (${outstanding})`,
              code: 'AMOUNT_OVER_OUTSTANDING',
              saleId,
              outstanding,
            },
            { status: 400 },
          )
        }
      }
    }

    // 1. Create GL entries
    await postPaymentEntryToGL(tx, data, currency)

    // 2. Update invoice outstanding amounts
    let branchByReference = new Map<string, string>()
    if (references.length > 0) {
      branchByReference = await updateInvoiceOutstanding(tx, data.references, currency, {
        tenantId: session.user.tenantId,
        scope: scopeOf(session),
      })
    }

    // 3. Create payment ledger entries
    const config = settings ? {
      defaultReceivableAccountId: settings.defaultReceivableAccountId,
      defaultPayableAccountId: settings.defaultPayableAccountId,
      defaultCashAccountId: settings.defaultCashAccountId,
      defaultBankAccountId: settings.defaultBankAccountId,
      defaultWriteOffAccountId: settings.defaultWriteOffAccountId,
      defaultAdvanceReceivedAccountId: settings.defaultAdvanceReceivedAccountId,
      defaultAdvancePaidAccountId: settings.defaultAdvancePaidAccountId,
      currentFiscalYearId: settings.currentFiscalYearId,
    } : null
    await createPaymentLedgerEntries(tx, data, config, currency)

    // 4. Update entry status
    const [updated] = await tx.update(paymentEntries).set({
      status: 'submitted',
      submittedAt: new Date(),
      submittedBy: session.user.id,
      updatedAt: new Date(),
    }).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).returning()

    logAndBroadcast(tenantId, 'payment-entry', 'updated', id)
    // Also broadcast sale/purchase updates
    //
    // The branch of every invoice the allocation touches is in the map:
    // `updateInvoiceOutstanding` reads the branch of the sale or of the
    // purchase and that column is NOT NULL, so the lookup never comes back
    // empty for a reference of those two types.
    for (const ref of references) {
      const branchId = branchByReference.get(ref.referenceId)
      if (!branchId) continue
      if (ref.referenceType === 'sale') {
        logAndBroadcast(tenantId, 'sale', 'updated', ref.referenceId, { branchIds: [branchId] })
      } else if (ref.referenceType === 'purchase') {
        logAndBroadcast(tenantId, 'purchase', 'updated', ref.referenceId, { branchIds: [branchId] })
      }
    }

    return NextResponse.json(updated)
  })
  } catch (error) {
    const postingRefusal = glRefusal(error)
    if (postingRefusal) return NextResponse.json(postingRefusal.body, { status: postingRefusal.status })

    // Station 1.9: the allocation of a payment entry writes the invoices it
    // is allocated to, so the refusal of the branch scope and the missing
    // invoice are answered with their own status. The transaction is already
    // rolled back, so nothing of the posting survives.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
}
