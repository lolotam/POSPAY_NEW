import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, paymentEntryDeductions, modesOfPayment, bankAccounts, costCenters, tenants } from '@/lib/db/schema'
import { eq, desc, and, ilike, sql, or, inArray } from 'drizzle-orm'
import { compareMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount, lockTenantUsageForGL } from '@/lib/accounting/gl'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { findInternalTransferAccountRefusal, generateEntryNumber } from '@/lib/accounting/payment-entry'
import { classifyPaymentEntry } from '@/lib/accounting/payment-classification'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { paymentEntriesListSchema, createPaymentEntrySchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const parsedParams = validateSearchParams(request, paymentEntriesListSchema)
    if (!parsedParams.success) return parsedParams.response
    const { search, status, paymentType, partyType, partyId, fromDate, toDate, page, pageSize } = parsedParams.data

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the payment entries screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'viewAccounting')
      if (permError) return permError

      const conditions = []
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(or(
          ilike(paymentEntries.entryNumber, `%${escaped}%`),
          ilike(paymentEntries.partyName, `%${escaped}%`),
          ilike(paymentEntries.referenceNo, `%${escaped}%`),
        ))
      }
      if (status) conditions.push(eq(paymentEntries.status, status))
      if (paymentType) conditions.push(eq(paymentEntries.paymentType, paymentType))
      if (partyType) conditions.push(eq(paymentEntries.partyType, partyType))
      if (partyId) conditions.push(eq(paymentEntries.partyId, partyId))
      if (fromDate) conditions.push(sql`${paymentEntries.postingDate} >= ${fromDate}`)
      if (toDate) conditions.push(sql`${paymentEntries.postingDate} <= ${toDate}`)

      const where = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(paymentEntries).where(where)
      const data = await db.select({
        id: paymentEntries.id,
        entryNumber: paymentEntries.entryNumber,
        paymentType: paymentEntries.paymentType,
        postingDate: paymentEntries.postingDate,
        partyType: paymentEntries.partyType,
        partyId: paymentEntries.partyId,
        partyName: paymentEntries.partyName,
        paidAmount: paymentEntries.paidAmount,
        receivedAmount: paymentEntries.receivedAmount,
        totalAllocatedAmount: paymentEntries.totalAllocatedAmount,
        unallocatedAmount: paymentEntries.unallocatedAmount,
        status: paymentEntries.status,
        referenceNo: paymentEntries.referenceNo,
        modeOfPaymentId: paymentEntries.modeOfPaymentId,
        createdAt: paymentEntries.createdAt,
        modeName: modesOfPayment.name,
      })
        .from(paymentEntries)
        .leftJoin(modesOfPayment, eq(paymentEntries.modeOfPaymentId, modesOfPayment.id))
        .where(where)
        .orderBy(desc(paymentEntries.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({
        data,
        pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) },
      })
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C (B7): the payment entries screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const denied = requirePermission(session, 'manageAccounting')
      if (denied) return denied

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
      if (quotaError) return quotaError

      const parsed = await validateBody(request, createPaymentEntrySchema)
      if (!parsed.success) return parsed.response
      const {
        paymentType, postingDate, partyType, partyId, partyName,
        paidFromAccountId, paidToAccountId, modeOfPaymentId,
        paidAmount, receivedAmount,
        referenceNo, referenceDate, bankAccountId,
        remarks,
        references = [],
        deductions = [],
      } = parsed.data
      const tenantId = session.user.tenantId

      if (paymentType === 'internal_transfer' && references.length > 0) {
        return NextResponse.json(
          { error: 'Internal transfers cannot carry payment references' },
          { status: 400 },
        )
      }

      if (paymentType === 'internal_transfer') {
        const transferRefusal = await findInternalTransferAccountRefusal(tx, tenantId, [
          paidFromAccountId,
          paidToAccountId,
          ...deductions.map((deduction) => deduction.accountId),
        ])
        if (transferRefusal) {
          return NextResponse.json(
            { error: transferRefusal, code: 'GL_ACCOUNT_INVALID' },
            { status: 400 },
          )
        }
      }

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(tx, tenantId)

      if (paymentType !== 'internal_transfer' && !partyType) {
        return NextResponse.json({ error: 'Party type is required for receive/pay entries' }, { status: 400 })
      }

      // Validate party type matches payment type
      if (paymentType === 'receive' && partyType !== 'customer') {
        return NextResponse.json({ error: 'Party type must be "customer" for receive payments' }, { status: 400 })
      }
      if (paymentType === 'pay' && partyType !== 'supplier') {
        return NextResponse.json({ error: 'Party type must be "supplier" for pay payments' }, { status: 400 })
      }

      // Station layaway-cash (R09, decisions A and E): cash is collected on
      // the invoice screen and never through a payment entry. The
      // classification reads the mode, the account the money is received into
      // and the cash account of the tenant; it never trusts a label.
      const classification = await classifyPaymentEntry(tx, tenantId, {
        paymentType,
        partyType: partyType || null,
        modeOfPaymentId: modeOfPaymentId || null,
        paidToAccountId: paidToAccountId || null,
      })

      if (classification.kind === 'invalid') {
        return NextResponse.json(
          { error: 'Check the payment method, party and accounts.', code: 'PAYMENT_CLASSIFICATION_INVALID' },
          { status: 400 }
        )
      }

      if (classification.kind === 'cash') {
        return NextResponse.json(
          {
            error: 'Collect cash from the invoice payment screen.',
            code: 'CASH_INVOICE_DIRECT_ONLY',
          },
          { status: 400 }
        )
      }

      // The amounts arrive as decimal text; an amount with more decimals than the
      // currency has is refused instead of being rounded.
      const paidAmountText = readMoneyAmount(paidAmount, currency)
      const receivedAmountText = readMoneyAmount(receivedAmount ?? paidAmount, currency)
      if (paidAmountText === null || receivedAmountText === null) {
        return NextResponse.json({
          error: 'The paid and received amounts must have at most the decimals of the currency',
        }, { status: 400 })
      }

      const referenceAmounts: Array<{
        totalAmount: string
        outstandingAmount: string
        allocatedAmount: string
      }> = []
      for (const ref of references) {
        const totalAmount = readMoneyAmount(ref.totalAmount, currency)
        const outstandingAmount = readMoneyAmount(ref.outstandingAmount, currency)
        const allocatedAmount = readMoneyAmount(ref.allocatedAmount, currency)
        if (totalAmount === null || outstandingAmount === null || allocatedAmount === null) {
          return NextResponse.json({
            error: 'Each reference needs amounts with at most the decimals of the currency',
          }, { status: 400 })
        }
        referenceAmounts.push({ totalAmount, outstandingAmount, allocatedAmount })
      }

      const deductionAmounts: string[] = []
      for (const deduction of deductions) {
        const amount = readMoneyAmount(deduction.amount, currency)
        if (amount === null) {
          return NextResponse.json({
            error: 'Each deduction needs an amount with at most the decimals of the currency',
          }, { status: 400 })
        }
        deductionAmounts.push(amount)
      }

      const entryNumber = await generateEntryNumber(tx, tenantId)

      // Calculate allocated and unallocated amounts. The sums are exact, at the
      // currency's decimals.
      const totalAllocated = sumMoney(referenceAmounts.map((ref) => ref.allocatedAmount), currency)
      const totalDeductions = sumMoney(deductionAmounts, currency)

      // Station layaway-cash (R10): the equation of a receipt. P is the
      // money of the entry, R is the money that was really received, D is the
      // sum of the deductions, A is the sum of the allocations and U is what
      // is still available: P = R + D = A + U. The receipt is derived on the
      // server: R = P - D and U = P - A. A deduction never reduces what is
      // available.
      let derivedReceived: string
      let derivedUnallocated: string
      if (paymentType === 'pay') {
        // A supplier payment posts Dr AP(A) + Dr AP(U) + Dr Deduction(D) =
        // Cr Bank/Cash(P), so U = P - A - D.
        derivedReceived = receivedAmountText
        derivedUnallocated = subMoney(subMoney(paidAmountText, totalAllocated, currency), totalDeductions, currency)

        if (compareMoney(derivedUnallocated, '0', currency) < 0) {
          return NextResponse.json({
            error: 'Check the amounts, deductions and allocations.',
            code: 'PAYMENT_AMOUNTS_INVALID',
          }, { status: 400 })
        }
      } else {
        derivedReceived = subMoney(paidAmountText, totalDeductions, currency)
        derivedUnallocated = subMoney(paidAmountText, totalAllocated, currency)

        if (compareMoney(derivedReceived, '0', currency) < 0) {
          return NextResponse.json({
            error: 'Check the amounts, deductions and allocations.',
            code: 'PAYMENT_AMOUNTS_INVALID',
          }, { status: 400 })
        }
        if (compareMoney(derivedUnallocated, '0', currency) < 0) {
          return NextResponse.json({
            error: 'Check the amounts, deductions and allocations.',
            code: 'PAYMENT_AMOUNTS_INVALID',
          }, { status: 400 })
        }

        // A received amount that the request supplies has to be the derived
        // one: the server never trusts a client figure that contradicts the
        // equation.
        if (
          receivedAmount !== undefined &&
          receivedAmount !== null &&
          compareMoney(receivedAmountText, derivedReceived, currency) !== 0
        ) {
          return NextResponse.json({
            error: 'Check the amounts, deductions and allocations.',
            code: 'PAYMENT_AMOUNTS_INVALID',
          }, { status: 400 })
        }
      }

      for (const [index, ref] of references.entries()) {
        if (compareMoney(referenceAmounts[index].allocatedAmount, referenceAmounts[index].outstandingAmount, currency) > 0) {
          return NextResponse.json({
            error: `Allocated amount (${referenceAmounts[index].allocatedAmount}) exceeds outstanding amount (${referenceAmounts[index].outstandingAmount}) for reference ${ref.referenceNumber || ref.referenceId}`,
          }, { status: 400 })
        }
      }

      const unallocated = derivedUnallocated

      // Station 0189: lock tenants FOR KEY SHARE unconditionally before
      // bank_accounts, cost_centers, and tenant_usage (slot 12), matching
      // company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Station 0189: follow bank_accounts -> cost_centers -> tenant_usage
      // (slot 12) -> modes_of_payment / chart_of_accounts (slot 13) before
      // inserting payment_entries (whose FKs check bank_accounts,
      // modes_of_payment, and chart_of_accounts before track_storage updates
      // tenant_usage).
      if (bankAccountId) {
        await tx
          .select({ id: bankAccounts.id })
          .from(bankAccounts)
          .where(and(eq(bankAccounts.tenantId, tenantId), eq(bankAccounts.id, bankAccountId)))
          .for('key share')
          .limit(1)
      }

      // Station 0189: every cost center a deduction names is locked in the
      // order of its ids, so a deduction with a cost center cannot race the
      // RI_FKey_noaction_del check of DELETE cost-centers/[id].
      const costCenterIds = [...new Set(
        deductions
          .map((deduction) => deduction.costCenterId)
          .filter((costCenterId): costCenterId is string => !!costCenterId),
      )].sort()
      if (costCenterIds.length > 0) {
        await tx.select({ id: costCenters.id }).from(costCenters)
          .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
          .orderBy(costCenters.id)
          .for('key share')
      }
      await lockTenantUsageForGL(tx, tenantId)

      const [entry] = await tx.insert(paymentEntries).values({
        tenantId,
        entryNumber,
        paymentType,
        postingDate,
        partyType: partyType || null,
        partyId: partyId || null,
        partyName: partyName || null,
        paidFromAccountId: paidFromAccountId || null,
        paidToAccountId: paidToAccountId || null,
        // Station layaway-cash (R09): a draft of a non-cash receipt may
        // carry no mode of payment. The mode is required at the submission.
        modeOfPaymentId:
          classification.kind === 'non_cash' && !classification.modeUsable
            ? null
            : modeOfPaymentId || null,
        paidAmount: toDbAmount(paidAmountText, currency, { integerDigits: 13 }),
        receivedAmount: toDbAmount(derivedReceived, currency, { integerDigits: 13 }),
        totalAllocatedAmount: toDbAmount(totalAllocated, currency, { integerDigits: 13 }),
        // Station layaway-cash (R02): the comparison is exact money, never a
        // JavaScript number.
        unallocatedAmount: toDbAmount(
          compareMoney(unallocated, '0', currency) > 0 ? unallocated : '0',
          currency,
          { integerDigits: 13 }
        ),
        writeOffAmount: toDbAmount(totalDeductions, currency, { integerDigits: 13 }),
        referenceNo: referenceNo || null,
        referenceDate: referenceDate || null,
        bankAccountId: bankAccountId || null,
        status: 'draft',
        remarks: remarks || null,
        createdBy: session.user.id,
      }).returning()

      // Insert references
      if (references.length > 0) {
        await tx.insert(paymentEntryReferences).values(
          references.map((ref, index) => ({
            tenantId,
            paymentEntryId: entry.id,
            referenceType: ref.referenceType,
            referenceId: ref.referenceId,
            referenceNumber: ref.referenceNumber || null,
            totalAmount: toDbAmount(referenceAmounts[index].totalAmount, currency, { integerDigits: 13 }),
            outstandingAmount: toDbAmount(referenceAmounts[index].outstandingAmount, currency, { integerDigits: 13 }),
            allocatedAmount: toDbAmount(referenceAmounts[index].allocatedAmount, currency, { integerDigits: 13 }),
            paymentScheduleId: ref.paymentScheduleId || null,
          }))
        )
      }

      // Insert deductions
      if (deductions.length > 0) {
        await tx.insert(paymentEntryDeductions).values(
          deductions.map((d, index) => ({
            tenantId,
            paymentEntryId: entry.id,
            accountId: d.accountId,
            costCenterId: d.costCenterId || null,
            amount: toDbAmount(deductionAmounts[index], currency, { integerDigits: 13 }),
            description: d.description || null,
          }))
        )
      }

      logAndBroadcast(tenantId, 'payment-entry', 'created', entry.id)
      return NextResponse.json(entry, { status: 201 })
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
