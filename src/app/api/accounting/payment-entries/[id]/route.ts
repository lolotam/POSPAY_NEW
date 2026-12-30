import { NextRequest, NextResponse } from 'next/server'
import { classifyPaymentEntry } from '@/lib/accounting/payment-classification'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, paymentEntryDeductions, bankAccounts, chartOfAccounts, modesOfPayment, tenants, users, costCenters } from '@/lib/db/schema'
import { and, eq, asc, inArray } from 'drizzle-orm'
import { subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { lockTenantUsageForGL, readMoneyAmount } from '@/lib/accounting/gl'
import { findInternalTransferAccountRefusal } from '@/lib/accounting/payment-entry'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePaymentEntrySchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const [entry] = await db.select({
      id: paymentEntries.id,
      tenantId: paymentEntries.tenantId,
      entryNumber: paymentEntries.entryNumber,
      paymentType: paymentEntries.paymentType,
      postingDate: paymentEntries.postingDate,
      partyType: paymentEntries.partyType,
      partyId: paymentEntries.partyId,
      partyName: paymentEntries.partyName,
      paidFromAccountId: paymentEntries.paidFromAccountId,
      paidToAccountId: paymentEntries.paidToAccountId,
      modeOfPaymentId: paymentEntries.modeOfPaymentId,
      paidAmount: paymentEntries.paidAmount,
      receivedAmount: paymentEntries.receivedAmount,
      totalAllocatedAmount: paymentEntries.totalAllocatedAmount,
      unallocatedAmount: paymentEntries.unallocatedAmount,
      writeOffAmount: paymentEntries.writeOffAmount,
      referenceNo: paymentEntries.referenceNo,
      referenceDate: paymentEntries.referenceDate,
      bankAccountId: paymentEntries.bankAccountId,
      clearanceDate: paymentEntries.clearanceDate,
      status: paymentEntries.status,
      remarks: paymentEntries.remarks,
      submittedAt: paymentEntries.submittedAt,
      submittedBy: paymentEntries.submittedBy,
      cancelledAt: paymentEntries.cancelledAt,
      cancellationReason: paymentEntries.cancellationReason,
      createdBy: paymentEntries.createdBy,
      createdAt: paymentEntries.createdAt,
      updatedAt: paymentEntries.updatedAt,
      modeName: modesOfPayment.name,
    })
      .from(paymentEntries)
      .leftJoin(modesOfPayment, eq(paymentEntries.modeOfPaymentId, modesOfPayment.id))
      .where(eq(paymentEntries.id, id))

    if (!entry) return NextResponse.json({ error: 'Payment entry not found' }, { status: 404 })

    // Fetch references
    const references = await db.select().from(paymentEntryReferences)
      .where(eq(paymentEntryReferences.paymentEntryId, id))
      .orderBy(asc(paymentEntryReferences.createdAt))

    // Fetch deductions
    const deductions = await db.select({
      id: paymentEntryDeductions.id,
      accountId: paymentEntryDeductions.accountId,
      costCenterId: paymentEntryDeductions.costCenterId,
      amount: paymentEntryDeductions.amount,
      description: paymentEntryDeductions.description,
      accountName: chartOfAccounts.name,
      accountNumber: chartOfAccounts.accountNumber,
    })
      .from(paymentEntryDeductions)
      .leftJoin(chartOfAccounts, eq(paymentEntryDeductions.accountId, chartOfAccounts.id))
      .where(eq(paymentEntryDeductions.paymentEntryId, id))

    // Fetch account names for display
    const [paidFromAccount] = entry.paidFromAccountId
      ? await db.select({ name: chartOfAccounts.name, accountNumber: chartOfAccounts.accountNumber })
          .from(chartOfAccounts).where(eq(chartOfAccounts.id, entry.paidFromAccountId))
      : [null]
    const [paidToAccount] = entry.paidToAccountId
      ? await db.select({ name: chartOfAccounts.name, accountNumber: chartOfAccounts.accountNumber })
          .from(chartOfAccounts).where(eq(chartOfAccounts.id, entry.paidToAccountId))
      : [null]

    // Fetch creator and submitter names
    let createdByName: string | null = null
    let submittedByName: string | null = null
    if (entry.createdBy) {
      const [creator] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, entry.createdBy))
      createdByName = creator?.fullName || null
    }
    if (entry.submittedBy) {
      const [submitter] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, entry.submittedBy))
      submittedByName = submitter?.fullName || null
    }

    return NextResponse.json({
      ...entry,
      paidFromAccount,
      paidToAccount,
      modeOfPayment: entry.modeName ? { name: entry.modeName } : null,
      references,
      deductions,
      createdByName,
      submittedByName,
    })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    // Station 0189: lock tenants FOR KEY SHARE before payment_entries
    // (FOR NO KEY UPDATE) and lockTenantUsageForGL, matching company deletion
    // (tenants FOR UPDATE -> child tables -> tenant_usage).
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, session.user.tenantId))
      .for('key share')
      .limit(1)

    // Can only update draft entries
    // Station 0189: NO KEY UPDATE serializes PUT with submit / cancel / a
    // concurrent PUT, and stays compatible with the RI_FKey_noaction_del check
    // (FOR KEY SHARE) of the deletes of bank_accounts / chart_of_accounts /
    // modes_of_payment.
    const [existing] = await tx.select().from(paymentEntries).where(eq(paymentEntries.id, id)).for('no key update')
    if (!existing) return NextResponse.json({ error: 'Payment entry not found' }, { status: 404 })
    if (existing.status !== 'draft') {
      return NextResponse.json({ error: 'Only draft entries can be updated' }, { status: 400 })
    }

    const parsed = await validateBody(request, updatePaymentEntrySchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // Station layaway-cash (R09, decisions A and E): a cash receipt is
    // refused here as well: only a fully valid non-cash edit can convert a
    // legacy cash draft, and a draft is never converted by itself.
    const effectivePaymentType = body.paymentType ?? existing.paymentType
    const effectivePartyType =
      body.partyType !== undefined ? (body.partyType || null) : existing.partyType

    if (effectivePaymentType !== 'internal_transfer' && !effectivePartyType) {
      return NextResponse.json(
        { error: 'Party type is required for receive/pay entries' },
        { status: 400 },
      )
    }
    if (effectivePaymentType === 'receive' && effectivePartyType !== 'customer') {
      return NextResponse.json(
        { error: 'Party type must be "customer" for receive payments' },
        { status: 400 },
      )
    }
    if (effectivePaymentType === 'pay' && effectivePartyType !== 'supplier') {
      return NextResponse.json(
        { error: 'Party type must be "supplier" for pay payments' },
        { status: 400 },
      )
    }

    const effectiveReferenceCount = body.references !== undefined
      ? body.references.length
      : effectivePaymentType === 'internal_transfer'
        ? (await tx.select({ id: paymentEntryReferences.id }).from(paymentEntryReferences).where(and(
            eq(paymentEntryReferences.tenantId, session.user.tenantId),
            eq(paymentEntryReferences.paymentEntryId, id),
          ))).length
        : 0
    if (effectivePaymentType === 'internal_transfer' && effectiveReferenceCount > 0) {
      return NextResponse.json(
        { error: 'Internal transfers cannot carry payment references' },
        { status: 400 },
      )
    }

    if (effectivePaymentType === 'internal_transfer') {
      const effectivePaidFromAccountId =
        body.paidFromAccountId !== undefined
          ? body.paidFromAccountId || null
          : existing.paidFromAccountId
      const effectivePaidToAccountId =
        body.paidToAccountId !== undefined
          ? body.paidToAccountId || null
          : existing.paidToAccountId
      let deductionAccountIds: string[]
      if (body.deductions !== undefined) {
        deductionAccountIds = body.deductions.map((deduction) => deduction.accountId)
      } else {
        const retainedDeductions: Array<{ accountId: string }> = await tx
          .select({ accountId: paymentEntryDeductions.accountId })
          .from(paymentEntryDeductions)
          .where(and(
            eq(paymentEntryDeductions.tenantId, session.user.tenantId),
            eq(paymentEntryDeductions.paymentEntryId, id),
          ))
        deductionAccountIds = retainedDeductions.map((deduction) => deduction.accountId)
      }
      const transferRefusal = await findInternalTransferAccountRefusal(tx, session.user.tenantId, [
        effectivePaidFromAccountId,
        effectivePaidToAccountId,
        ...deductionAccountIds,
      ])
      if (transferRefusal) {
        return NextResponse.json(
          { error: transferRefusal, code: 'GL_ACCOUNT_INVALID' },
          { status: 400 },
        )
      }
    }

    const editClassification = await classifyPaymentEntry(tx, session.user.tenantId, {
      paymentType: effectivePaymentType,
      partyType: effectivePartyType,
      modeOfPaymentId:
        body.modeOfPaymentId !== undefined
          ? body.modeOfPaymentId || null
          : existing.modeOfPaymentId,
      paidToAccountId:
        body.paidToAccountId !== undefined
          ? body.paidToAccountId || null
          : existing.paidToAccountId,
    })

    if (editClassification.kind === 'invalid') {
      return NextResponse.json(
        { error: 'Check the payment method, party and accounts.', code: 'PAYMENT_CLASSIFICATION_INVALID' },
        { status: 400 }
      )
    }

    if (editClassification.kind === 'cash') {
      return NextResponse.json(
        {
          error: 'Collect cash from the invoice payment screen.',
          code: 'CASH_INVOICE_DIRECT_ONLY',
        },
        { status: 400 }
      )
    }

    // Optimistic locking: check for concurrent modifications
    if (body.expectedUpdatedAt) {
      const clientTime = new Date(body.expectedUpdatedAt).getTime()
      const serverTime = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return NextResponse.json({
          error: 'This payment entry was modified by another user. Please refresh and try again.',
          code: 'CONFLICT',
        }, { status: 409 })
      }
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() }

    // The currency of the tenant decides how many decimals an amount may carry.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bodyAny = body as Record<string, any>
    const fields = ['paymentType', 'postingDate', 'partyType', 'partyId', 'partyName',
      'paidFromAccountId', 'paidToAccountId', 'modeOfPaymentId',
      'referenceNo', 'referenceDate',
      'bankAccountId', 'remarks']

    for (const field of fields) {
      if (bodyAny[field] !== undefined) {
        updateData[field] = bodyAny[field] || null
      }
    }
    if (editClassification.kind === 'non_cash' && !editClassification.modeUsable) {
      updateData.modeOfPaymentId = null
    }

    // The money fields are written as decimal text at the currency's decimals.
    let paidAmountText: string | null = null
    if (body.paidAmount !== undefined) {
      paidAmountText = readMoneyAmount(body.paidAmount, currency)
      if (paidAmountText === null) {
        return NextResponse.json({
          error: 'The paid amount must have at most the decimals of the currency',
        }, { status: 400 })
      }
      updateData.paidAmount = toDbAmount(paidAmountText, currency, { integerDigits: 13 })
    }

    if (body.receivedAmount !== undefined) {
      const receivedAmountText = readMoneyAmount(body.receivedAmount, currency)
      if (receivedAmountText === null) {
        return NextResponse.json({
          error: 'The received amount must have at most the decimals of the currency',
        }, { status: 400 })
      }
      updateData.receivedAmount = toDbAmount(receivedAmountText, currency, { integerDigits: 13 })
    }

    // Station 0189: follow payment_entries (NO KEY UPDATE) -> bank_accounts
    // (KEY SHARE) -> cost_centers (KEY SHARE) -> tenant_usage (slot 12) ->
    // modes_of_payment / chart_of_accounts (slot 13) before
    // references/deductions writes fire track_storage.
    if (body.references !== undefined || body.deductions !== undefined) {
      if (typeof updateData.bankAccountId === 'string' && updateData.bankAccountId) {
        await tx
          .select({ id: bankAccounts.id })
          .from(bankAccounts)
          .where(
            and(
              eq(bankAccounts.tenantId, session.user.tenantId),
              eq(bankAccounts.id, updateData.bankAccountId),
            ),
          )
          .for('key share')
      }

      // Station 0189: every cost center a deduction names is locked in the
      // order of its ids, so a deduction with a cost center cannot race the
      // RI_FKey_noaction_del check of DELETE cost-centers/[id].
      const costCenterIds = [...new Set(
        (body.deductions ?? [])
          .map((deduction) => deduction.costCenterId)
          .filter((costCenterId): costCenterId is string => !!costCenterId),
      )].sort()
      if (costCenterIds.length > 0) {
        await tx.select({ id: costCenters.id }).from(costCenters)
          .where(and(eq(costCenters.tenantId, session.user.tenantId), inArray(costCenters.id, costCenterIds)))
          .orderBy(costCenters.id)
          .for('key share')
      }
      await lockTenantUsageForGL(tx, session.user.tenantId)
    }

    // Recalculate amounts if references/deductions changed
    if (body.references !== undefined) {
      // The amounts arrive as decimal text; an amount with more decimals than the
      // currency has is refused instead of being rounded.
      const referenceAmounts: Array<{
        totalAmount: string
        outstandingAmount: string
        allocatedAmount: string
      }> = []
      for (const ref of body.references) {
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

      const totalAllocated = sumMoney(referenceAmounts.map((ref) => ref.allocatedAmount), currency)
      updateData.totalAllocatedAmount = toDbAmount(totalAllocated, currency, { integerDigits: 13 })

      // Delete and re-insert references (atomic within transaction)
      await tx.delete(paymentEntryReferences).where(eq(paymentEntryReferences.paymentEntryId, id))
      if (body.references.length > 0) {
        await tx.insert(paymentEntryReferences).values(
          body.references.map((ref, index) => ({
            tenantId: session.user.tenantId,
            paymentEntryId: id,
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
    }

    if (body.deductions !== undefined) {
      const deductionAmounts: string[] = []
      for (const deduction of body.deductions) {
        const amount = readMoneyAmount(deduction.amount, currency)
        if (amount === null) {
          return NextResponse.json({
            error: 'Each deduction needs an amount with at most the decimals of the currency',
          }, { status: 400 })
        }
        deductionAmounts.push(amount)
      }

      const totalDeductions = sumMoney(deductionAmounts, currency)
      updateData.writeOffAmount = toDbAmount(totalDeductions, currency, { integerDigits: 13 })

      await tx.delete(paymentEntryDeductions).where(eq(paymentEntryDeductions.paymentEntryId, id))
      if (body.deductions.length > 0) {
        await tx.insert(paymentEntryDeductions).values(
          body.deductions.map((d, index) => ({
            tenantId: session.user.tenantId,
            paymentEntryId: id,
            accountId: d.accountId,
            costCenterId: d.costCenterId || null,
            amount: toDbAmount(deductionAmounts[index], currency, { integerDigits: 13 }),
            description: d.description || null,
          }))
        )
      }
    }

    // Recalculate unallocated
    const paidAmount = paidAmountText ?? String(existing.paidAmount)
    const totalAllocated = String(updateData.totalAllocatedAmount ?? existing.totalAllocatedAmount)
    const writeOff = String(updateData.writeOffAmount ?? existing.writeOffAmount)
    const unallocated = subMoney(paidAmount, totalAllocated, currency)
    const unallocatedAfterWriteOff = subMoney(unallocated, writeOff, currency)
    updateData.unallocatedAmount = toDbAmount(
      Number(unallocatedAfterWriteOff) > 0 ? unallocatedAfterWriteOff : '0',
      currency,
      { integerDigits: 13 }
    )

    const [updated] = await tx.update(paymentEntries).set(updateData).where(eq(paymentEntries.id, id)).returning()

    logAndBroadcast(session.user.tenantId, 'payment-entry', 'updated', id)
    return NextResponse.json(updated)
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
