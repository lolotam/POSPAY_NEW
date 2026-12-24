import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { layaways, layawayItems, layawayPayments, customers, customerCreditTransactions, users, items as itemsTable } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, compareMoney, compareMoneyExact, roundMoney, sumDecimals, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateLayawaySchema } from '@/lib/validation/schemas/layaways'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  LAYAWAY_CANCEL_ALLOWED_KEYS,
  layawayPayoutRefusal,
  layawayPayoutRefusalForStatus,
} from '@/lib/layaways/payout'

// GET single layaway with items and payments
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return { error: paramsParsed.response }
    const { id } = paramsParsed.data

    // Get layaway with joins (RLS filters by tenant)
    const [layaway] = await db
      .select({
        id: layaways.id,
        layawayNo: layaways.layawayNo,
        customerId: layaways.customerId,
        customerName: customers.name,
        customerPhone: customers.phone,
        customerEmail: customers.email,
        subtotal: layaways.subtotal,
        taxAmount: layaways.taxAmount,
        total: layaways.total,
        depositAmount: layaways.depositAmount,
        paidAmount: layaways.paidAmount,
        balanceDue: layaways.balanceDue,
        status: layaways.status,
        dueDate: layaways.dueDate,
        notes: layaways.notes,
        cancellationReason: layaways.cancellationReason,
        cancelledAt: layaways.cancelledAt,
        createdBy: layaways.createdBy,
        createdByName: users.fullName,
        createdAt: layaways.createdAt,
        updatedAt: layaways.updatedAt,
      })
      .from(layaways)
      .leftJoin(customers, eq(layaways.customerId, customers.id))
      .leftJoin(users, eq(layaways.createdBy, users.id))
      .where(eq(layaways.id, id))

    if (!layaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        id: layawayItems.id,
        itemId: layawayItems.itemId,
        itemName: layawayItems.itemName,
        itemSku: itemsTable.sku,
        itemBarcode: itemsTable.barcode,
        itemOemPartNumber: itemsTable.oemPartNumber,
        itemPluCode: itemsTable.pluCode,
        quantity: layawayItems.quantity,
        itemUnitId: layawayItems.itemUnitId,
        unitCode: layawayItems.unitCode,
        baseUnitCode: layawayItems.baseUnitCode,
        conversionFactor: layawayItems.conversionFactor,
        quantityIncrement: layawayItems.quantityIncrement,
        unitVersion: layawayItems.unitVersion,
        baseQuantity: layawayItems.baseQuantity,
        pricingBaseAmount: layawayItems.pricingBaseAmount,
        unitPrice: layawayItems.unitPrice,
        total: layawayItems.total,
      })
      .from(layawayItems)
      .leftJoin(itemsTable, eq(layawayItems.itemId, itemsTable.id))
      .where(eq(layawayItems.layawayId, id))

    // Get payments
    const payments = await db
      .select({
        id: layawayPayments.id,
        amount: layawayPayments.amount,
        paymentMethod: layawayPayments.paymentMethod,
        reference: layawayPayments.reference,
        receivedBy: layawayPayments.receivedBy,
        receivedByName: users.fullName,
        createdAt: layawayPayments.createdAt,
      })
      .from(layawayPayments)
      .leftJoin(users, eq(layawayPayments.receivedBy, users.id))
      .where(eq(layawayPayments.layawayId, id))

    return { data: { ...layaway, items, payments } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// PUT update layaway
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return { error: paramsParsed.response }
    const { id } = paramsParsed.data

    // The RAW body of the request, read before the validation: the
    // validation strips the fields it does not know and drops the empty
    // values, so a field that asks for a payout can be gone by the time the
    // parsed body is read (fix round 1, item 5).
    const rawBody = await request.clone().json().catch(() => null)

    // A request that cancels a layaway and asks for a payout of the money is
    // refused before the validation touches it.
    // The request of a cancellation may only carry the keys the
    // cancellation names: a key that is not one of them asks for something
    // the route does not do, and it may be a payout of the money of the
    // layaway (fix round 3, P2-2).
    const rawPayoutRefusal = layawayPayoutRefusalForStatus(rawBody, 'cancelled', {
      allowedKeys: LAYAWAY_CANCEL_ALLOWED_KEYS,
    })
    if (rawPayoutRefusal) {
      return {
        error: NextResponse.json(
          { error: rawPayoutRefusal.error, code: rawPayoutRefusal.code },
          { status: 400 },
        ),
      }
    }

    const parsed = await validateBody(request, updateLayawaySchema)
    if (!parsed.success) return { error: parsed.response }
    const { dueDate, notes, status, cancellationReason, expectedUpdatedAt } = parsed.data

    const permError = requirePermission(session, 'manageSales')
    if (permError) return { error: permError }

    // Handle cancellation with transaction
    if (status === 'cancelled') {
      // The money of a cancelled layaway goes back to the credit of the
      // customer and to nowhere else (owner decision C of 2026-12-11). A
      // request that asks for a payout of any kind is refused here, before
      // anything is written, and the refusal carries a code the screen can
      // show in the language of the cashier.
      const payoutRefusal = layawayPayoutRefusal({
        refundToCredit: parsed.data.refundToCredit,
        refundAmount: parsed.data.refundAmount,
        refundMethod: parsed.data.refundMethod,
      })
      if (payoutRefusal) {
        return {
          error: NextResponse.json(
            { error: payoutRefusal.error, code: payoutRefusal.code },
            { status: 400 },
          ),
        }
      }

      // The currency of the tenant decides the decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Get current layaway with lock to prevent concurrent modification (RLS filters by tenant)
      const [currentLayaway] = await tx
        .select()
        .from(layaways)
        .where(eq(layaways.id, id))
        .for('update')

      if (!currentLayaway) {
        return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
      }

      // Optimistic locking check
      if (expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = currentLayaway.updatedAt ? new Date(currentLayaway.updatedAt).getTime() : 0
        if (serverTime > clientTime) {
          return {
            error: NextResponse.json({
              error: 'This record was modified by another user. Please refresh and try again.',
              code: 'CONFLICT'
            }, { status: 409 })
          }
        }
      }

      // A layaway that is paid in full is still a layaway the customer can
      // walk away from. Cancelling it pays the money back to the credit of
      // the customer, never to the drawer of the shift.
      if (currentLayaway.status !== 'active' && currentLayaway.status !== 'fully_paid') {
        return { error: NextResponse.json({ error: 'Only active or fully paid layaways can be cancelled' }, { status: 400 }) }
      }

      // Station layaway-cash (R07): the receipts of the contract are locked
      // with it, so the amount that is given back is the sum of the receipts.
      const receiptRows = await tx
        .select({ id: layawayPayments.id, amount: layawayPayments.amount })
        .from(layawayPayments)
        .where(
          and(
            eq(layawayPayments.layawayId, id),
            eq(layawayPayments.tenantId, session.user.tenantId),
          )
        )
        .for('update')

      let receiptsMatchPaid = false
      if (currentLayaway.paidAmount != null) {
        try {
          const receiptSum = sumDecimals(
            receiptRows.map((row: { amount: string }) => String(row.amount))
          )
          const paidValue = String(currentLayaway.paidAmount)
          const roundedPaid = roundMoney(paidValue, currency)
          receiptsMatchPaid =
            compareMoneyExact(paidValue, roundedPaid) === 0 &&
            compareMoneyExact(receiptSum, paidValue) === 0
        } catch {
          receiptsMatchPaid = false
        }
      }
      if (!receiptsMatchPaid) {
        return {
          error: NextResponse.json(
            { error: 'The layaway balance requires reconciliation.', code: 'LAYAWAY_BALANCE_MISMATCH' },
            { status: 409 }
          ),
        }
      }

      // Refund paid amount to customer credit balance if any payments were made
      const paidAmount = moneyText(currentLayaway.paidAmount, currency)
      let refundProcessed = false

      if (compareMoney(paidAmount, '0', currency) > 0 && currentLayaway.customerId) {
        // Lock customer row and update credit balance
        const [customer] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, currentLayaway.customerId))
          .for('update')

        if (customer) {
          const refundAmount = paidAmount
          const newBalance = addMoney(customer.balance, refundAmount, currency)

          // Create credit transaction
          await tx.insert(customerCreditTransactions).values({
            tenantId: session.user.tenantId,
            customerId: currentLayaway.customerId,
            type: 'refund',
            amount: toDbAmount(refundAmount, currency, { integerDigits: 11 }),
            balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
            referenceType: 'layaway',
            referenceId: currentLayaway.id,
            notes: `Refund from cancelled layaway ${currentLayaway.layawayNo}${cancellationReason ? ` - ${cancellationReason}` : ''}`,
            createdBy: session.user.id,
          })

          // Update customer balance
          await tx.update(customers)
            .set({
              balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
              updatedAt: new Date(),
            })
            .where(eq(customers.id, currentLayaway.customerId))

          refundProcessed = true
        }
      }

      // The ledger of the receipts of the layaway stays as it is (R07).
      //
      // The money of the layaway never left the store: it is in the drawer
      // of the shift that collected it, and it becomes the store credit of
      // the customer. Reversing the receipts would book the cash of the store
      // down and would remove the advance of the customer, and both are
      // wrong: the cancellation consumes no journal balance and needs no new
      // posting.
      const [updated] = await tx.update(layaways)
        .set({
          status: 'cancelled',
          cancellationReason: cancellationReason || null,
          cancelledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(layaways.id, id))
        .returning()

      return { data: updated, tenantId: session.user.tenantId, customerId: currentLayaway.customerId, refundProcessed }
    }

    // Non-cancellation update (editing notes, dueDate)
    const [currentLayaway] = await tx
      .select()
      .from(layaways)
      .where(eq(layaways.id, id))

    if (!currentLayaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = currentLayaway.updatedAt ? new Date(currentLayaway.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return {
          error: NextResponse.json({
            error: 'This record was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 })
        }
      }
    }

    if (currentLayaway.status !== 'active' && currentLayaway.status !== 'fully_paid') {
      return { error: NextResponse.json({ error: 'Only active or fully paid layaways can be edited' }, { status: 400 }) }
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() }
    if (dueDate !== undefined) updateData.dueDate = dueDate || null
    if (notes !== undefined) updateData.notes = notes || null

    const [updated] = await tx.update(layaways)
      .set(updateData)
      .where(eq(layaways.id, id))
      .returning()

    return { data: updated, tenantId: session.user.tenantId, customerId: null, refundProcessed: false }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  logAndBroadcast(result.tenantId, 'layaway', 'updated', result.data.id)
  if (result.customerId && result.refundProcessed) {
    logAndBroadcast(result.tenantId, 'customer', 'updated', result.customerId)
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// DELETE layaway
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return { error: paramsParsed.response }
    const { id } = paramsParsed.data

    const permError = requirePermission(session, 'manageSales')
    if (permError) return { error: permError }

    // Get current layaway with lock (RLS filters by tenant)
    const [currentLayaway] = await tx
      .select()
      .from(layaways)
      .where(eq(layaways.id, id))
      .for('update')

    if (!currentLayaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    if (currentLayaway.status !== 'active') {
      return { error: NextResponse.json({ error: 'Only active layaways can be deleted' }, { status: 400 }) }
    }

    // Station layaway-cash (R07): lock all receipts of the contract before
    // checking whether any money was collected.
    const paymentsResult = await tx
      .select({ id: layawayPayments.id, amount: layawayPayments.amount })
      .from(layawayPayments)
      .where(
        and(
          eq(layawayPayments.layawayId, id),
          eq(layawayPayments.tenantId, session.user.tenantId),
        )
      )
      .for('update')

    // Calculate exact total payments without currency rounding hiding sub-minor receipts
    const totalPayments = sumDecimals(paymentsResult.map((p: { amount: string }) => String(p.amount)))

    // Station layaway-cash (R07): a contract that took money is never
    // deleted. The money of a receipt is either the money of a drawer or a
    // liability of the customer: deleting the contract would leave both
    // without a document. It is cancelled or forfeited instead.
    if (compareMoneyExact(totalPayments, '0') > 0) {
      return {
        error: NextResponse.json({
          error: 'Cancel or forfeit this layaway instead.',
          code: 'LAYAWAY_HAS_RECEIPTS'
        }, { status: 409 })
      }
    }

    // Delete payments
    await tx.delete(layawayPayments)
      .where(eq(layawayPayments.layawayId, id))

    // Delete items
    await tx.delete(layawayItems)
      .where(eq(layawayItems.layawayId, id))

    // Delete layaway
    await tx.delete(layaways)
      .where(eq(layaways.id, id))

    return { data: { success: true }, tenantId: session.user.tenantId, id }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  logAndBroadcast(result.tenantId, 'layaway', 'deleted', result.id)
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
