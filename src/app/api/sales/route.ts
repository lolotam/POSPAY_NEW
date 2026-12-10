import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { sales, saleItems, items, stockMovements, payments, customers, customerCreditTransactions, workOrders, workOrderParts, insuranceEstimates, insuranceEstimateItems, vehicles, warehouseStock, warehouses, loyaltyPrograms, loyaltyTiers, loyaltyTransactions, refunds, heldSales, salesOrders, posProfiles, posProfileUsers, posOpeningEntries, giftCards, giftCardTransactions, restaurantOrders } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { eq, and, asc, desc, sql, or, ilike, inArray, ne } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { generateActivityDescription, logActivityTx } from '@/lib/utils/activity-log'
import { requirePermission } from '@/lib/auth/roles'
import { sameHoldRevision } from '@/lib/held-sales/revision'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { DEFAULT_CURRENCY_CODE, addMoney, allocate, compareMoney, mulDivMoney, mulMoney, parseMoneyInput, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText, proratedRefund, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { computePosExclusiveTax } from '@/lib/pos/cart-money'
import { postSaleToGL, postGiftCardSaleToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig, requireOverpaymentAdvanceAccount } from '@/lib/accounting/validate-config'
import { checkSaleAnomalies, checkRefundAnomalies, checkDuplicateTransaction } from '@/lib/ai/anomaly-detector'
import { auditSaleCalculation } from '@/lib/ai/calculation-auditor'
import { auditSaleIntegrity } from '@/lib/audit/realtime-hooks'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSerialAvailability, allocateSerials } from '@/lib/inventory/serial-numbers'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownItem, toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { salesListSchema, createSaleSchema } from '@/lib/validation/schemas/sales'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type IdempotencyReservation } from '@/lib/idempotency'
import { branchIdOf, findOpenShiftOfCashier, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, COMPANY_SCOPE, isRowInScope, requireBranchAccess, scopeOf, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { paymentInsert, refundInsert, salesInsert, stockMovementInsert } from '@/lib/branches/inserts'

const EXPONENT_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

/** The work order statuses that may still be invoiced (the same list the invoice route accepts). */
const INVOICEABLE_WORK_ORDER_STATUSES: readonly string[] = ['draft', 'confirmed', 'in_progress', 'completed']

/**
 * The restaurant order statuses that may still be invoiced. A cancelled order and a
 * terminal order (completed) may not be sold again.
 */
const INVOICEABLE_RESTAURANT_ORDER_STATUSES: readonly string[] = ['open', 'closed']

/**
 * Expands any scientific-notation number text so precision checks see every decimal
 * digit (including tiny values like 1e-7) before any rounding happens.
 */
function toExactDecimalText(value: number | string): string {
  const raw = typeof value === 'string' ? value.trim() : String(value)
  const match = EXPONENT_PATTERN.exec(raw)
  if (!match) return raw

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = intPart + fracPart
  const pointPosition = intPart.length + exponent

  if (pointPosition <= 0) return `${sign}0.${'0'.repeat(-pointPosition)}${digits}`
  if (pointPosition >= digits.length) return `${sign}${digits}${'0'.repeat(pointPosition - digits.length)}`
  return `${sign}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`
}

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toExactDecimalText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

function absMoneyText(value: string, currency: string): string {
  return compareMoney(value, '0', currency) < 0 ? subMoney('0', value, currency) : roundMoney(value, currency)
}

// GET all sales for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, salesListSchema)
    if (!parsed.success) return parsed.response

    const { search, status, customerId, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the decimals of the amounts compared below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Station 1.9b, disposition F: the list is filtered by the branches of the
      // person, on the count as well as on the rows (B10).
      const scope = scopeOf(session)

      // Build where conditions (tenantId filter handled by RLS)
      const conditions = []

      const scopedSales = branchFilter(scope, sales.branchId)
      if (scopedSales) conditions.push(scopedSales)

      // Filter by customer
      if (customerId) {
        conditions.push(eq(sales.customerId, customerId))
      }

      // Filter by status
      if (status && status !== 'all') {
        conditions.push(eq(sales.status, status as 'pending' | 'partial' | 'completed' | 'void'))
      }

      // Server-side search filter (invoice number or customer name)
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(sales.invoiceNo, `%${escaped}%`),
            ilike(sales.customerName, `%${escaped}%`)
          )!
        )
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(sales)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100) // Max 100 per page
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.sales.findMany({
        where: whereClause,
        with: {
          customer: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              item: true,
            },
          },
        },
        orderBy: [desc(sales.createdAt)],
        limit,
        offset,
      })

      // Get returns only for original sales on the current page (not all returns in DB)
      const originalSaleIds = result
        .filter((s: { isReturn: boolean | null }) => !s.isReturn)
        .map((s: { id: string }) => s.id)

      const returnsBySaleId = await pageReturns(db, originalSaleIds)

      // Add return information to each sale
      const salesWithReturnInfo = result.map((sale: typeof result[0]) => {
        // For returns, get the original sale info
        let originalSale = null
        if (sale.isReturn && sale.returnAgainst) {
          const original = result.find(s => s.id === sale.returnAgainst)
          if (original) {
            originalSale = {
              id: original.id,
              invoiceNo: original.invoiceNo,
            }
          }
        }

        // For original sales, calculate return status
        let returnStatus: 'none' | 'partial' | 'full' = 'none'
        let linkedReturns: { id: string; invoiceNo: string; total: string }[] = []

        if (!sale.isReturn) {
          const returns = returnsBySaleId.get(sale.id) || []
          if (returns.length > 0) {
            // A return of another branch counts in the status of the sale (B12) but
            // is never handed out as a row: the list only shows what the person may see.
            linkedReturns = returns
              .filter(r => isRowInScope(scope, r))
              .map(r => ({
                id: r.id,
                invoiceNo: r.invoiceNo,
                total: r.total,
              }))

            // Calculate total returned amount (handle both positive and legacy negative return totals).
            const totalReturned = sumMoney(
              returns.map(r => absMoneyText(moneyText(r.total, currency), currency)),
              currency,
            )
            const originalTotal = moneyText(sale.total, currency)

            // RC-1: Use proper currency comparison instead of hardcoded epsilon
            // Full return if returned amount >= original total (within currency precision)
            if (compareMoney(totalReturned, originalTotal, currency) >= 0) {
              returnStatus = 'full'
            } else if (compareMoney(totalReturned, '0', currency) > 0) {
              returnStatus = 'partial'
            }
          }
        }

        return {
          ...sale,
          originalSale,
          returnStatus,
          linkedReturns,
        }
      })

      // Fetch linked sales order numbers for sales created from SOs
      const soIds = [...new Set(
        salesWithReturnInfo
          .map((s: { salesOrderId?: string | null }) => s.salesOrderId)
          .filter(Boolean) as string[]
      )]

      let soMap: Record<string, string> = {}
      if (soIds.length > 0) {
        const soRecords = await db
          .select({ id: salesOrders.id, orderNo: salesOrders.orderNo })
          .from(salesOrders)
          .where(sql`${salesOrders.id} IN ${soIds}`)
        soMap = Object.fromEntries(soRecords.map(so => [so.id, so.orderNo]))
      }

      const salesWithSource = salesWithReturnInfo.map((sale: { salesOrderId?: string | null }) => ({
        ...sale,
        salesOrderNo: sale.salesOrderId ? soMap[sale.salesOrderId] || null : null,
      }))

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(salesWithSource)
      }

      return NextResponse.json({
        data: salesWithSource,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales', error)
    return NextResponse.json({ error: 'Failed to fetch sales' }, { status: 500 })
  }
}

/**
 * The returns posted against the sales of the current page (station 1.9b, B12).
 *
 * The branch policies of `sales` hide the returns of the other branches from a
 * scoped person, but the list still has to say that a sale of the person was
 * returned: the read runs under `withScopeElevated` and is restricted to the
 * ids of the sales the page already filtered by scope, so it never widens the
 * list. Only the columns the answer needs are read, and a return outside the
 * scope of the person is counted in `returnStatus` without being handed out
 * as a row.
 *
 * This is the second allowed caller of the elevation; the ratchet pins it by
 * name.
 */
async function pageReturns(
  db: TenantDb,
  originalSaleIds: string[]
): Promise<Map<string, Array<{ id: string; invoiceNo: string; total: string; branchId: string | null }>>> {
  const bySaleId = new Map<
    string,
    Array<{ id: string; invoiceNo: string; total: string; branchId: string | null }>
  >()
  if (originalSaleIds.length === 0) return bySaleId

  const rows = await withScopeElevated(db as unknown as ScopeElevationClient, () =>
    db
      .select({
        id: sales.id,
        invoiceNo: sales.invoiceNo,
        total: sales.total,
        returnAgainst: sales.returnAgainst,
        branchId: sales.branchId,
      })
      .from(sales)
      .where(and(eq(sales.isReturn, true), inArray(sales.returnAgainst, originalSaleIds)))
  )

  for (const row of rows) {
    if (!row.returnAgainst) continue
    const existing = bySaleId.get(row.returnAgainst) ?? []
    existing.push({
      id: row.id,
      invoiceNo: row.invoiceNo,
      total: row.total,
      branchId: row.branchId,
    })
    bySaleId.set(row.returnAgainst, existing)
  }

  return bySaleId
}

// POST create new sale
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The idempotency key is read before the body: a malformed key is refused before
    // any write. A missing key is accepted (owner decision C4) and logged once below.
    const parsedKey = parseIdempotencyKey(request)
    if ('error' in parsedKey) return parsedKey.error
    const idempotencyKey = parsedKey.key

    const parsed = await validateBody(request, createSaleSchema)
    if (!parsed.success) return parsed.response

    const { customerId, vehicleId, customerName, vehiclePlate, vehicleDescription, cartItems, paymentMethod, subtotal, discount, discountType, discountReason, tax, taxRate: _bodyTaxRate, taxInclusive: _bodyTaxInclusive, taxBreakdown: bodyTaxBreakdown, total, amountPaid, creditAmount, addOverpaymentToCredit, isReturn, returnAgainst, refundAmount, refundMethod, warehouseId: providedWarehouseId, posOpeningEntryId, loyaltyPointsRedeemed, costCenterId: providedCostCenterId, workOrderId, restaurantOrderId, tipAmount, giftCardId, heldSaleId, heldSaleRevision } = parsed.data

    // Check permission: createSales for regular sales, processReturns for returns
    if (isReturn) {
      const permError = requirePermission(session, 'processReturns')
      if (permError) return permError
    } else {
      const permError = requirePermission(session, 'createSales')
      if (permError) return permError
    }
    // Note: gift_card is NOT in refundMethod enum (Zod blocks it at validation)

    // Early client-side discount sanity check (skip for returns)
    // Server-side validation with calculated subtotal happens after cart expansion (line ~492)
    if (!isReturn && discount && discount < 0) {
      return NextResponse.json({ error: 'Discount cannot be negative' }, { status: 400 })
    }

    // An unlinked return would trust client-supplied totals and refund amounts, so refuse it.
    if (isReturn && !returnAgainst) {
      return NextResponse.json(
        { error: 'Load the original invoice to process a return' },
        { status: 400 }
      )
    }

    const effectiveRefundMethod = refundMethod ?? 'cash'

    if (isReturn && effectiveRefundMethod === 'credit' && !customerId) {
      return NextResponse.json(
        { error: 'A customer is required for a credit refund' },
        { status: 400 }
      )
    }

    if (isReturn && ((amountPaid ?? 0) > 0 || creditAmount > 0 || Boolean(giftCardId))) {
      return NextResponse.json(
        { error: 'A return cannot carry a payment' },
        { status: 400 }
      )
    }

    if (!idempotencyKey) {
      console.warn('[idempotency] idempotency_key_missing', {
        operation: 'POST /api/sales',
        tenantId: session.user.tenantId,
      })
    }

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs).
    // K7: the user is resolved only after the request is known to be valid, so an
    // invalid request provisions no user.
    const userId = await resolveUserIdRequired(session)

    // The scope and the fingerprint of the request: a retry of the same key must carry
    // the same body, and a return is a different write than a sale.
    const scope = isReturn ? 'sale.return' : 'sale.create'
    const requestHash = hashRequest('POST /api/sales', {}, parsed.data)
    const routeResources: Record<string, unknown> = isReturn ? { returnAgainst } : {}

    // The anomaly and the audit checks run after the commit, and never on a replay.
    const afterCommit: { effect: (() => void) | null } = { effect: null }

    // Execute with RLS tenant context. The write and its idempotency key share one
    // transaction: an error rolls both back, so the same key can be retried.
    const { value: response, effects } = await withDeferredEffects(async () =>
      withTenant(session, async (db) => {
        // The membership of the actor (K2): a replay must come from the same membership.
        const membership = idempotencyKey
          ? await resolveMembership(db, session.user.accountId, session.user.tenantId)
          : null

        const reservation: IdempotencyReservation | null = idempotencyKey
          ? {
              tenantId: session.user.tenantId,
              scope,
              key: idempotencyKey,
              userId,
              membershipId: membership?.id ?? null,
              membershipActive: membership?.isActive ?? true,
              routeResources,
              requestHash,
            }
          : null

        // Station 1.8: the branch of the operation. It is written on the sale,
        // on its payments, on its refunds and on its stock movements, and it is
        // stored on the idempotency key row (K6). It is never taken from the
        // request: it is resolved by the server from the shift, the linked
        // document or the default branch of the company.
        let operationBranchId!: string

        return runIdempotentWrite(db, reservation, async () => {
          // The currency of the tenant decides the number of decimals of every
          // amount in this request. The lookup is one query; when the database
          // cannot answer it the request continues with the default currency
          // and the write checks the amount against the column again.
          const currency = await getTenantCurrency(db, session.user.tenantId).catch(() => DEFAULT_CURRENCY_CODE)

          // A walk-in cannot use store credit. The check runs before the shift
          // and the stock of this write are read, so a request that is already
          // invalid is refused without touching the database (station 1.10,
          // E-2). The totals of the request are only trusted when the cart of
          // the request adds up to the subtotal of the request; otherwise the
          // authoritative check after the cart expansion answers.
          if (!isReturn && !customerId) {
            const requestCartTotal = moneyNumber(
              sumMoney(
                (cartItems ?? []).map((item) => mulMoney(item.unitPrice, item.quantity, currency)),
                currency
              ),
              currency
            )
            const requestIsConsistent =
              compareMoney(requestCartTotal, moneyNumber(subtotal, currency), currency) === 0
            const requestOverpayment =
              compareMoney(amountPaid ?? 0, moneyNumber(total, currency), currency) > 0
            if (
              moneyNumber(creditAmount, currency) > 0 ||
              (addOverpaymentToCredit && requestOverpayment && requestIsConsistent)
            ) {
              return NextResponse.json(
                { error: 'A customer is required to use or add store credit' },
                { status: 400 }
              )
            }
          }

          // Station 1.8, K2: the shift is the FIRST lock of this write. The
          // resolver locks the shift row, the assignment of the cashier and
          // the stock location of the shift FOR SHARE, and it checks the
          // tenant, the cashier, the open state, the register and the stock
          // location BEFORE this route prices the cart or looks at the
          // stock. A request that names another stock location than the one of
          // the shift is refused, even inside the same branch.
          let shiftBranchId: string | null = null
          let shiftWarehouseId: string | null = null

          if (posOpeningEntryId) {
            const shift = await resolveBranch(
              db,
              session.user.tenantId,
              {
                kind: 'shift',
                openingEntryId: posOpeningEntryId,
                actorUserId: userId,
                requestedWarehouseId: providedWarehouseId ?? null,
              }
            )

            if (shift.kind !== 'shift') {
              throw new Error('BRANCH_SOURCE_MISMATCH')
            }

            shiftBranchId = shift.branchId
            shiftWarehouseId = shift.warehouseId
          } else {
            // The POS path needs the explicit id of the shift it works in: a
            // request that names no shift while the cashier has one open is
            // refused, instead of the branch being taken from a shift that
            // was found by a search (K2).
            const openShift = await findOpenShiftOfCashier(
              db,
              session.user.tenantId,
              userId
            )

            if (openShift) {
              return NextResponse.json(
                {
                  error:
                    'This request names no shift while a shift of yours is open. Send the id of that shift.',
                  reason: 'SHIFT_NOT_OPEN',
                },
                { status: 409 }
              )
            }
          }

          // The hold of this checkout carries its own branch, its own shift and
          // its own stock location (K7). They are read under the row lock
          // below and they have to agree with the branch of this sale.
          let holdBranchId: string | null = null
          let holdWarehouseId: string | null = null
          let holdOpeningEntryId: string | null = null

          // K4: the hold this sale consumes is locked (tenant + id) before the stock
          // checks, so a hold that is gone or expired refuses the sale with 409 and the
          // whole write (the key row included) rolls back.
          if (heldSaleId) {
            const [heldSale] = await db
              .select({
                id: heldSales.id,
                expiresAt: heldSales.expiresAt,
                isExpired: sql<boolean>`${heldSales.expiresAt} <= NOW()`,
                branchId: heldSales.branchId,
                posOpeningEntryId: heldSales.posOpeningEntryId,
                warehouseId: heldSales.warehouseId,
              })
              .from(heldSales)
              .where(and(
                eq(heldSales.id, heldSaleId),
                eq(heldSales.tenantId, session.user.tenantId),
              ))
              .for('update')

            if (!heldSale || heldSale.isExpired) {
              return NextResponse.json(
                { error: 'Held sale is no longer available' },
                { status: 409 },
              )
            }

            // R2: the revision of the hold (the moment it expires) is compared under the
            // row lock. Another cashier that re-held the cart in the meantime renewed it:
            // this sale pays a stale copy of the hold and must not delete the newer one.
            if (!sameHoldRevision(heldSale.expiresAt, heldSaleRevision)) {
              return NextResponse.json(
                { error: 'Held sale was changed by another cashier' },
                { status: 409 },
              )
            }

            holdBranchId = heldSale.branchId
            holdWarehouseId = heldSale.warehouseId
            holdOpeningEntryId = heldSale.posOpeningEntryId
          }

          // K6: the quota and the accounting configuration are mutable rows, so they are
          // read after the reservation: a committed sale replays even when the quota ran
          // out or the configuration changed meanwhile.
          const quotaError = await requireQuota(session.user.tenantId, 'essential')
          if (quotaError) return quotaError

          const acctError = await requireAccountingConfig(db, session.user.tenantId, 'sale', { readThroughHandle: true })
          if (acctError) return acctError

          // A money amount must fit the decimals of the currency of the tenant.
          const moneyInputs: Array<[string, number | string]> = [
            ['discount', discount],
            ['tax', tax],
            ['amountPaid', amountPaid ?? 0],
            ['creditAmount', creditAmount ?? 0],
          ]
          // A return's header subtotal and total are never used: the amounts come from the original sale.
          if (!isReturn) moneyInputs.push(['subtotal', subtotal], ['total', total])
          if (refundAmount !== undefined) moneyInputs.push(['refundAmount', refundAmount])
          if (tipAmount !== undefined) moneyInputs.push(['tipAmount', tipAmount])
          for (const [name, value] of moneyInputs) {
            const error = moneyError(name, value, currency)
            if (error) return NextResponse.json({ error }, { status: 400 })
          }
          for (const [index, cartItem] of cartItems.entries()) {
            const priceError = moneyError(`Cart item ${index + 1} unit price`, cartItem.unitPrice, currency)
            if (priceError) return NextResponse.json({ error: priceError }, { status: 400 })
            const discountError = moneyError(`Cart item ${index + 1} discount`, cartItem.discount, currency)
            if (discountError) return NextResponse.json({ error: discountError }, { status: 400 })
            if (cartItem.taxBreakdown) {
              for (const [tbIndex, tb] of cartItem.taxBreakdown.entries()) {
                const tbError = moneyError(`Cart item ${index + 1} tax breakdown ${tbIndex + 1} amount`, tb.amount, currency)
                if (tbError) return NextResponse.json({ error: tbError }, { status: 400 })
              }
            }
          }
          if (bodyTaxBreakdown) {
            for (const [index, tb] of bodyTaxBreakdown.entries()) {
              const error = moneyError(`Tax breakdown ${index + 1} amount`, tb.amount, currency)
              if (error) return NextResponse.json({ error }, { status: 400 })
            }
          }
          if (!isReturn) {
            const hasNegativeBreakdown =
              bodyTaxBreakdown?.some((tb) => tb.amount < 0) ||
              cartItems.some((ci) => ci.taxBreakdown?.some((tb) => tb.amount < 0))
            if (hasNegativeBreakdown) {
              return NextResponse.json({ error: 'Tax breakdown amounts cannot be negative' }, { status: 400 })
            }
          }

          // Station 1.8, section 3: the branch of the operation.
          //
          // The sources, in order: the shift (resolved above), the linked
          // document or the consumed hold, the validated requested stock
          // location, and finally the default branch of the company. Every
          // linked document and the consumed hold have to agree with the
          // answer, otherwise the sale is refused.
          const branchCandidates: { source: string; branchId: string }[] = []
          if (shiftBranchId) {
            branchCandidates.push({ source: 'shift', branchId: shiftBranchId })
          }

          // The linked documents are read here to decide the branch before the
          // pricing of the cart; their locks are taken inside the
          // transaction below and their stamps are checked again there.
          let workOrderBranchId: string | null = null
          let workOrderWarehouseId: string | null = null
          if (workOrderId && !isReturn) {
            const [linkedWorkOrder] = await db
              .select({ branchId: workOrders.branchId, warehouseId: workOrders.warehouseId })
              .from(workOrders)
              .where(and(
                eq(workOrders.id, workOrderId),
                eq(workOrders.tenantId, session.user.tenantId),
              ))
              .limit(1)
            workOrderBranchId = linkedWorkOrder?.branchId ?? null
            workOrderWarehouseId = linkedWorkOrder?.warehouseId ?? null
            if (workOrderBranchId) {
              branchCandidates.push({ source: 'work order', branchId: workOrderBranchId })
            }
          }

          let orderBranchId: string | null = null
          if (restaurantOrderId) {
            const [linkedOrder] = await db
              .select({ branchId: restaurantOrders.branchId })
              .from(restaurantOrders)
              .where(and(
                eq(restaurantOrders.id, restaurantOrderId),
                eq(restaurantOrders.tenantId, session.user.tenantId),
              ))
              .limit(1)
            orderBranchId = linkedOrder?.branchId ?? null
            if (orderBranchId) {
              branchCandidates.push({ source: 'restaurant order', branchId: orderBranchId })
            }
          }

          if (holdBranchId) {
            branchCandidates.push({ source: 'hold', branchId: holdBranchId })
          }

          // The stock location of the request.
          let warehouseId = providedWarehouseId

          // Validate provided warehouse exists and is active
          if (warehouseId) {
            const warehouse = await db.query.warehouses.findFirst({
              where: and(
                eq(warehouses.id, warehouseId),
                eq(warehouses.tenantId, session.user.tenantId),
                eq(warehouses.isActive, true),
              ),
            })
            if (!warehouse) {
              return NextResponse.json({ error: 'Selected warehouse not found or inactive' }, { status: 400 })
            }
          }

          // The branch of the requested stock location.
          let requestedWarehouseBranchId: string | null = null
          if (warehouseId) {
            const requested = await resolveBranch(
              db,
              session.user.tenantId,
              { kind: 'warehouse', warehouseId }
            )
            requestedWarehouseBranchId = branchIdOf(requested)
          }

          // The answer: the first candidate wins, and every other candidate
          // has to agree with it.
          let resolvedBranchId: string
          if (branchCandidates.length > 0) {
            resolvedBranchId = branchCandidates[0].branchId
            for (const candidate of branchCandidates) {
              if (candidate.branchId !== resolvedBranchId) {
                return NextResponse.json(
                  {
                    error: `The ${candidate.source} of this sale belongs to another branch.`,
                    reason: 'BRANCH_MISMATCH',
                  },
                  { status: 409 }
                )
              }
            }
          } else if (requestedWarehouseBranchId) {
            resolvedBranchId = requestedWarehouseBranchId
          } else {
            const defaultBranch = await resolveBranch(
              db,
              session.user.tenantId,
              { kind: 'default' }
            )
            resolvedBranchId = branchIdOf(defaultBranch)
          }

          // A stock location of another branch does not belong to this sale.
          if (
            requestedWarehouseBranchId &&
            requestedWarehouseBranchId !== resolvedBranchId
          ) {
            return NextResponse.json(
              {
                error: 'The selected stock location belongs to another branch.',
                reason: 'BRANCH_MISMATCH',
              },
              { status: 409 }
            )
          }

          operationBranchId = resolvedBranchId

          // Station 1.9, K6: the sale, its payments, its refunds and its stock
          // movements all land in this branch, so the branch has to be inside
          // the scope of the person. The check runs before the write, so the
          // answer of a scoped person is a 403 and not a row the database
          // refuses with a WITH CHECK error.
          requireBranchAccess(scopeOf(session), resolvedBranchId)

          // The stock location of the sale: the one of the shift, else the one
          // of the hold, else the one of the work order, else the requested
          // one, else an active stock location of the branch of this sale.
          if (shiftWarehouseId) {
            // The shift has the stock location of its register; the resolver
            // already refused another one.
            warehouseId = shiftWarehouseId
          } else if (holdWarehouseId) {
            // A hold that is bound to a stock location is paid at that stock
            // location and nowhere else (K7).
            if (warehouseId && warehouseId !== holdWarehouseId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            warehouseId = holdWarehouseId
          } else if (workOrderWarehouseId) {
            if (warehouseId && warehouseId !== workOrderWarehouseId) {
              return NextResponse.json(
                {
                  error: 'The work order of this sale has another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            warehouseId = workOrderWarehouseId
          }

          if (!warehouseId) {
            // An active stock location of the branch of this operation: the
            // default one first, then the lowest id.
            const branchWarehouses = await db
              .select({ id: warehouses.id })
              .from(warehouses)
              .where(and(
                eq(warehouses.tenantId, session.user.tenantId),
                eq(warehouses.isActive, true),
                eq(warehouses.branchId, resolvedBranchId),
              ))
              .orderBy(desc(warehouses.isDefault), asc(warehouses.id))
              .limit(1)

            warehouseId = branchWarehouses[0]?.id ?? null

            if (!warehouseId) {
              return NextResponse.json(
                {
                  error: 'This company has no active stock location on the branch of this operation.',
                  reason: 'HIERARCHY_NOT_READY',
                },
                { status: 409 }
              )
            }
          }

          // The branch of the stock location of this sale: every movement of
          // the sale carries the branch of its own stock location, so it has
          // to be the branch of the sale.
          const saleWarehouse = await resolveBranch(
            db,
            session.user.tenantId,
            { kind: 'warehouse', warehouseId }
          )
          const warehouseBranchId = branchIdOf(saleWarehouse)

          if (warehouseBranchId !== resolvedBranchId) {
            return NextResponse.json(
              {
                error: 'The stock location of this sale belongs to another branch.',
                reason: 'BRANCH_MISMATCH',
              },
              { status: 409 }
            )
          }

          // The consumed hold has to agree with this sale: its branch, its
          // shift and its stock location (K7).
          if (heldSaleId) {
            if ((holdBranchId ?? null) !== resolvedBranchId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another branch.',
                  reason: 'BRANCH_MISMATCH',
                },
                { status: 409 }
              )
            }
            if (holdWarehouseId && holdWarehouseId !== warehouseId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            // A hold that is bound to a shift is paid in that exact shift
            // (K7). A request without a shift never consumes a hold of a
            // shift: the two ids have to be the same one.
            if (holdOpeningEntryId && holdOpeningEntryId !== (posOpeningEntryId ?? null)) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another shift.',
                  reason: 'HELD_SHIFT_MISMATCH',
                },
                { status: 409 }
              )
            }
          }

          // Resolve denormalized names
          let resolvedCustomerName = customerName
          let resolvedVehiclePlate = vehiclePlate
          let resolvedVehicleDescription = vehicleDescription

          // Load sale customer details and any missing name (RLS scopes the query).
          const customer = customerId && (!isReturn || !resolvedCustomerName)
            ? await db.query.customers.findFirst({ where: eq(customers.id, customerId) })
            : undefined
          if (customer && !resolvedCustomerName) {
            resolvedCustomerName = customer.name
          }

          // Get vehicle info if not provided (RLS scopes the query)
          if (vehicleId && (!resolvedVehiclePlate || !resolvedVehicleDescription)) {
            const vehicle = await db.query.vehicles.findFirst({
              where: eq(vehicles.id, vehicleId),
            })
            if (vehicle) {
              if (!resolvedVehiclePlate) {
                resolvedVehiclePlate = vehicle.licensePlate ?? undefined
              }
              if (!resolvedVehicleDescription) {
                resolvedVehicleDescription = `${vehicle.year ? `${vehicle.year} ` : ''}${vehicle.make} ${vehicle.model}`
              }
            }
          }

          // Issue #10: Validate vehicle belongs to customer (if both provided)
          if (customerId && vehicleId) {
            const vehicle = await db.query.vehicles.findFirst({
              where: eq(vehicles.id, vehicleId),
            })
            if (vehicle && vehicle.customerId && vehicle.customerId !== customerId) {
              return NextResponse.json({
                error: 'Selected vehicle does not belong to the selected customer',
                code: 'VEHICLE_CUSTOMER_MISMATCH'
              }, { status: 400 })
            }
          }

          // Returns linked to an original sale are validated and priced atomically inside
          // the transaction under a row lock on the original sale so concurrent returns cannot
          // race or under-refund the remainder.

          if (!isReturn && cartItems.some((item) => !item.itemId || item.itemId.trim() === '')) {
            return NextResponse.json({ error: 'Invalid items in cart' }, { status: 400 })
          }

          // Verify all items belong to this tenant before processing (RLS scopes)
          // Issue #3: For returns, skip validation for items with null/empty itemId (deleted items)
          const uniqueItemIds = Array.from(new Set(
            cartItems
              .map((item) => item.itemId)
              .filter((id): id is string => !!id && id.trim() !== ''),
          ))
          const tenantItems = uniqueItemIds.length > 0
            ? await db.query.items.findMany({
                where: sql`${items.id} IN (${sql.join(uniqueItemIds.map((id: string) => sql`${id}`), sql`, `)})`,
              })
            : []

        if (!isReturn && tenantItems.length !== uniqueItemIds.length) {
          return NextResponse.json({ error: 'Invalid items in cart' }, { status: 400 })
        }

        // Block returns of gift card items — gift cards are non-returnable
        if (isReturn) {
          for (const cartItem of cartItems) {
            const item = tenantItems.find(i => i.id === cartItem.itemId)
            if (item?.isGiftCard) {
              return NextResponse.json({
                error: `Gift card item "${cartItem.name}" cannot be returned`,
                code: 'GIFT_CARD_NOT_RETURNABLE'
              }, { status: 400 })
            }
          }
        }

        // Build cart items for processing
        interface ExpandedCartItem {
          cartIndex: number
          expandedIndex?: number
          itemId: string
          name: string
          quantity: number
          unitPrice: number
          discount: number
          total: number
          costPrice: number
          serialNumberIds?: string[]
          taxRate?: number
          taxAmount?: number
          taxTemplateId?: string | null
          taxBreakdown?: TaxBreakdownItem[] | null
        }

        const expandedCartItems: ExpandedCartItem[] = []

        for (const [cartIndex, cartItem] of cartItems.entries()) {
          const item = tenantItems.find(i => i.id === cartItem.itemId)
          // Issue #3: For returns, allow items with no matching item record (deleted items)
          if (!item && !isReturn) continue

          const unitPrice = moneyNumber(cartItem.unitPrice, currency)
          const quantity = cartItem.quantity
          const itemDiscount = moneyNumber(cartItem.discount || 0, currency)

          // Issue #20: Validate negative prices (only for non-returns)
          if (!isReturn && unitPrice < 0) {
            return NextResponse.json({ error: `Price cannot be negative for "${cartItem.name}"` }, { status: 400 })
          }

          // Issue #15: Validate item-level discount doesn't exceed item subtotal
          const itemSubtotal = moneyNumber(mulMoney(unitPrice, Math.abs(quantity), currency), currency)
          if (itemDiscount > itemSubtotal && !isReturn) {
            return NextResponse.json({ error: `Discount exceeds item total for "${cartItem.name}"` }, { status: 400 })
          }

          const itemTotal = moneyNumber(subMoney(mulMoney(unitPrice, quantity, currency), itemDiscount, currency), currency)
          expandedCartItems.push({
            cartIndex,
            expandedIndex: expandedCartItems.length,
            itemId: cartItem.itemId || '',
            name: cartItem.name || '',
            quantity: quantity,
            unitPrice: unitPrice,
            discount: itemDiscount,
            total: itemTotal,
            costPrice: item ? moneyNumber(item.costPrice, currency) : 0,
            serialNumberIds: cartItem.serialNumberIds || undefined,
          })
        }

        // The amounts the client sends are rounded at the currency's decimals.
        let finalSubtotal = isReturn ? 0 : moneyNumber(subtotal, currency)
        const finalDiscount = moneyNumber(discount || 0, currency)
        const finalTax = moneyNumber(tax || 0, currency)
        let finalTotal = isReturn ? 0 : moneyNumber(total, currency)

        // F3: the tier the loyalty discount was priced with. The discount is computed before
        // the customer row is locked, so the tier is checked again under the lock before the
        // sale is written (see the check after lockCustomerRow below).
        let loyaltyPricedTier: 'bronze' | 'silver' | 'gold' | 'platinum' | null = null

        // Server-side tax recalculation result (populated when client doesn't send taxBreakdown)
        let serverTaxResult: Awaited<ReturnType<typeof recalculateDocumentTax>> | null = null
        let storedBreakdown = (bodyTaxBreakdown || null) as TaxBreakdownItem[] | null

        // Issue #4: Server-side total validation
        if (!isReturn) {
          const calculatedSubtotal = moneyNumber(sumMoney(expandedCartItems.map(item => item.total), currency), currency)
          // The subtotal must equal the stored line totals at currency precision.
          if (compareMoney(calculatedSubtotal, finalSubtotal, currency) !== 0) {
            return NextResponse.json({
              error: 'Cart total mismatch. Please refresh and try again.',
            }, { status: 400 })
          }

          // Server-side discount validation against calculated subtotal
          if (finalDiscount > calculatedSubtotal) {
            return NextResponse.json({ error: 'Discount cannot exceed subtotal' }, { status: 400 })
          }

          // Server-side tax validation and recalculation
          // If client sends taxBreakdown (modern POS), validate it.
          // If not, recalculate server-side using templates to ensure correct tax.
          if (bodyTaxBreakdown && bodyTaxBreakdown.length > 0) {
            // Template-based tax from client: validate total matches finalTax
            const breakdownTotal = moneyNumber(sumMoney(bodyTaxBreakdown.map(b => b.amount), currency), currency)
            // The tolerance is a money amount, not a percentage.
            if (Math.abs(breakdownTotal - finalTax) > 0.50) {
              return NextResponse.json({
                error: 'Tax breakdown total does not match tax amount. Please refresh and try again.',
              }, { status: 400 })
            }
          } else {
            // No client breakdown: compute server-side using tax templates
            const saleLineItems = expandedCartItems.map(ci => ({
              itemId: ci.itemId || null,
              lineTotal: ci.total,
            }))
            serverTaxResult = await recalculateDocumentTax(db, session.user.tenantId, saleLineItems, {
              type: 'sales',
              taxExempt: customer?.taxExempt === true,
            })
            // Validate server-computed tax vs client tax (allow small rounding diff)
            if (Math.abs(serverTaxResult.totalTax - finalTax) > 0.50) {
              return NextResponse.json({
                error: 'Tax calculation mismatch. Please refresh and try again.',
              }, { status: 400 })
            }
          }

          storedBreakdown = bodyTaxBreakdown?.length
            ? bodyTaxBreakdown.map(item => ({ ...item, accountId: item.accountId ?? null }))
            : serverTaxResult?.taxBreakdown ?? null
          const exclusiveTax = computePosExclusiveTax(storedBreakdown ?? [], currency)
          let loyaltyValue = '0'
          if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
            if (!customerId || !customer) {
              return NextResponse.json({ error: 'A customer is required to redeem loyalty points' }, { status: 400 })
            }
            const activeLoyalty = await db.query.loyaltyPrograms.findFirst({
              where: and(
                eq(loyaltyPrograms.tenantId, session.user.tenantId),
                eq(loyaltyPrograms.status, 'active'),
              ),
            })
            if (!activeLoyalty) {
              return NextResponse.json({ error: 'No active loyalty program' }, { status: 400 })
            }
            if ((customer.loyaltyPoints || 0) < loyaltyPointsRedeemed) {
              return NextResponse.json({ error: 'Insufficient loyalty points' }, { status: 400 })
            }
            const tiers = await db.select().from(loyaltyTiers).where(and(
              eq(loyaltyTiers.tenantId, session.user.tenantId),
              eq(loyaltyTiers.isActive, true),
            ))
            // F3: the tier the discount is priced with is kept, so it can be compared with
            // the tier of the locked customer row before the sale is written.
            const pricedTier = customer.loyaltyTier || 'bronze'
            loyaltyPricedTier = pricedTier
            const redeemRate = tiers.find(t => t.tier === pricedTier)?.redeemRate ?? '1'
            // Integer points times a two-decimal rate is exact; round the final product once.
            const pointsAtRate = mulMoney(String(loyaltyPointsRedeemed), redeemRate, currency)
            loyaltyValue = mulMoney(activeLoyalty.conversionFactor, pointsAtRate, currency)
          }
          const tip = toAmountText(tipAmount ?? 0)
          let serverTotal = addMoney(
            subMoney(addMoney(subMoney(calculatedSubtotal, finalDiscount, currency), exclusiveTax, currency), loyaltyValue, currency),
            tip,
            currency,
          )
          if (compareMoney(serverTotal, '0', currency) < 0) serverTotal = roundMoney('0', currency)
          if (compareMoney(serverTotal, finalTotal, currency) !== 0) {
            return NextResponse.json({ error: 'Cart total mismatch. Please refresh and try again.' }, { status: 400 })
          }
          finalSubtotal = calculatedSubtotal
          finalTotal = moneyNumber(serverTotal, currency)
        }

          // PRE-TRANSACTION STOCK CHECK (for early validation and user feedback)
          // Note: This check uses a snapshot of reserved quantities and may be slightly stale.
          // The authoritative check happens INSIDE the transaction with FOR UPDATE locks.
          // This pre-check provides early validation and better error messages.
          // Skip for returns (they add stock back; reservations could otherwise make available < negative return qty).
          const reservedMap = new Map<string, number>()
          // The part of the reservations that comes from the holds is kept apart: it is
          // computed again inside the transaction, after the stock rows are locked, so a hold
          // that was consumed meanwhile is not subtracted twice (station 1.10, F5).
          const heldReservedMap = new Map<string, number>()
          if (!isReturn) {
          // Get reserved quantities from multiple sources (RLS scopes all queries)

          // 1. Reserved from draft work orders (warehouse-scoped)
          const reservedFromWorkOrders = await db
            .select({
              itemId: workOrderParts.itemId,
              reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
            })
            .from(workOrderParts)
            .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
            .where(and(
              eq(workOrders.status, 'draft'),
              eq(workOrders.warehouseId, warehouseId!)
            ))
            .groupBy(workOrderParts.itemId)

          // 2. Reserved from non-expired held sales (JSONB cart items) - warehouse-scoped
          const heldSalesConditions = [
            eq(heldSales.tenantId, session.user.tenantId),
            eq(heldSales.warehouseId, warehouseId!),
            sql`${heldSales.expiresAt} > NOW()`,
          ]
          // K4: the hold this sale consumes is not a reservation against itself.
          if (heldSaleId) heldSalesConditions.push(ne(heldSales.id, heldSaleId))

          const heldSalesData = await db.query.heldSales.findMany({
            where: and(...heldSalesConditions),
          })

          // 3. Reserved from estimates with holdStock enabled - warehouse-scoped
          const reservedFromEstimates = await db
            .select({
              itemId: insuranceEstimateItems.itemId,
              reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
            })
            .from(insuranceEstimateItems)
            .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
            .where(
              and(
                eq(insuranceEstimates.holdStock, true),
                eq(insuranceEstimates.warehouseId, warehouseId!),
                sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
                sql`${insuranceEstimateItems.itemId} IS NOT NULL`
              )
            )
            .groupBy(insuranceEstimateItems.itemId)

        // Combine all sources into reservedMap

        // Add work order reservations
        for (const r of reservedFromWorkOrders) {
          reservedMap.set(r.itemId, (reservedMap.get(r.itemId) || 0) + parseFloat(r.reservedQty))
        }

        // Add held sales reservations (parse JSONB cart items)
        for (const held of heldSalesData) {
          const cartItems = held.cartItems as Array<{ itemId: string; quantity: number }>
          if (Array.isArray(cartItems)) {
            for (const item of cartItems) {
              if (item.itemId) {
                heldReservedMap.set(item.itemId, (heldReservedMap.get(item.itemId) || 0) + (item.quantity || 0))
              }
            }
          }
        }
        for (const [heldItemId, heldQty] of heldReservedMap) {
          reservedMap.set(heldItemId, (reservedMap.get(heldItemId) || 0) + heldQty)
        }

          // Add estimate reservations (with holdStock enabled)
          for (const r of reservedFromEstimates) {
            if (r.itemId) {
              reservedMap.set(r.itemId, (reservedMap.get(r.itemId) || 0) + parseFloat(r.reservedQty))
            }
          }

          const insufficientStockItems: string[] = []
          for (const cartItem of expandedCartItems) {
            const item = await db.query.items.findFirst({
              where: eq(items.id, cartItem.itemId),
            })
            if (item && item.trackStock) {
              // Get stock from warehouseStock table (RLS scopes)
              const stock = await db.query.warehouseStock.findFirst({
                where: and(
                  eq(warehouseStock.itemId, item.id),
                  eq(warehouseStock.warehouseId, warehouseId)
                ),
              })
              const currentStock = stock ? parseFloat(stock.currentStock) : 0
              const reserved = reservedMap.get(item.id) || 0
              const availableStock = currentStock - reserved
              if (availableStock < cartItem.quantity) {
                insufficientStockItems.push(`${cartItem.name} (need: ${cartItem.quantity}, available: ${availableStock})`)
              }
            }
          }

          if (insufficientStockItems.length > 0) {
            return NextResponse.json({
              error: `Insufficient stock for: ${insufficientStockItems.join(', ')}`,
              insufficientStockItems,
            }, { status: 400 })
          }
          }

          // Calculate payment amounts using final totals
          const totalAmount = finalTotal
          // Credit payment method means "sell on credit" — no money received now
          const cashCardAmount = paymentMethod === 'credit' ? 0 : moneyNumber(amountPaid || 0, currency)
          const creditUsed = moneyNumber(creditAmount || 0, currency)
          const totalPaid = moneyNumber(addMoney(cashCardAmount, creditUsed, currency), currency)
          // A return never produces a customer overpayment.
          const overpayment = !isReturn && compareMoney(totalPaid, totalAmount, currency) > 0
            ? moneyNumber(subMoney(totalPaid, totalAmount, currency), currency)
            : 0
          const actualPaidAmount = compareMoney(totalPaid, totalAmount, currency) < 0 ? totalPaid : totalAmount

          // Credit sales require a customer (need to know who owes the money)
          if (paymentMethod === 'credit' && !customerId) {
            return NextResponse.json({ error: 'A customer must be selected for credit sales' }, { status: 400 })
          }

          // Store credit can only be used or added against a customer account; without one the
          // payment would be recorded but never debited (or the overpayment would vanish)
          if (!customerId && (creditUsed > 0 || (addOverpaymentToCredit && overpayment > 0))) {
            return NextResponse.json({ error: 'A customer is required to use or add store credit' }, { status: 400 })
          }

          // If using customer credit balance, verify customer has enough balance (RLS scopes)
          if (creditUsed > 0 && customerId) {
            const customer = await db.query.customers.findFirst({
              where: eq(customers.id, customerId),
            })
            if (!customer || compareMoney(customer.balance, creditUsed, currency) < 0) {
              return NextResponse.json({ error: 'Insufficient customer credit balance' }, { status: 400 })
            }
          }

          // Resolve cost center from POS profile (GL account now resolved from Modes of Payment in auto-post)
          let costCenterId = providedCostCenterId || null
          if (posOpeningEntryId) {
            const openingEntry = await db.query.posOpeningEntries.findFirst({
              where: eq(posOpeningEntries.id, posOpeningEntryId),
            })
            if (openingEntry) {
              const posProfile = await db.query.posProfiles.findFirst({
                where: eq(posProfiles.id, openingEntry.posProfileId),
              })
              if (posProfile && !costCenterId && posProfile.costCenterId) {
                costCenterId = posProfile.costCenterId
              }
            }
          }

          // Create sale and items in transaction (RLS scopes)
          type SalesTxResult =
            | { errorResponse: NextResponse }
            | {
                sale: typeof sales.$inferSelect & { generatedGiftCards: { cardNumber: string; balance: number }[] }
                refundAmount: number
                originalSaleTotal: number
                affectedItemIds: string[]
              }
          const txResult: SalesTxResult = await db.transaction(async (tx): Promise<SalesTxResult> => {
            // Lock order (station 1.10, F5/F6/F7): work order / restaurant order /
            // original sale -> customer -> nextCounterNumber -> the insert of the sale
            // -> the delete of the hold -> the usage row. Every writer of a sale takes
            // the locks in this order, so two sales of the same tenant cannot deadlock.
            //
            // The hold this sale consumes is NOT deleted here: its deletion fires the
            // storage trigger, which locks the tenant_usage row. Deleting it here would
            // take tenant_usage before the counter, while an ordinary sale takes the
            // counter before tenant_usage. The hold is deleted after the sale was
            // written (see below), so both paths take counter -> tenant_usage.

            // K5: the work order is locked before the invoice number is taken, like the
            // invoice route does: a work order that is already invoiced or not ready
            // must not burn a number.
            if (workOrderId && !isReturn) {
              const [lockedWorkOrder] = await tx
                .select({
                  saleId: workOrders.saleId,
                  status: workOrders.status,
                  branchId: workOrders.branchId,
                })
                .from(workOrders)
                .where(and(
                  eq(workOrders.id, workOrderId),
                  eq(workOrders.tenantId, session.user.tenantId),
                ))
                .for('update')

              const invoiceable =
                lockedWorkOrder &&
                !lockedWorkOrder.saleId &&
                INVOICEABLE_WORK_ORDER_STATUSES.includes(lockedWorkOrder.status)

              if (!invoiceable) {
                return { errorResponse: NextResponse.json({ error: 'Work order already invoiced' }, { status: 409 }) }
              }

              // Station 1.8: the work order and this sale have to sit on the
              // same branch. The stamp is read under the lock of the work
              // order, so it cannot change between the decision and the
              // write.
              if ((lockedWorkOrder.branchId ?? null) !== (workOrderBranchId ?? null)) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The work order of this sale belongs to another branch.',
                      reason: 'BRANCH_MISMATCH',
                    },
                    { status: 409 }
                  )
                }
              }
            }

            // F3: the restaurant order is linked inside the sale transaction. The order is
            // locked, an order that is already invoiced is refused, and the sale id is written
            // back to the order in the same transaction. A lost answer can therefore neither
            // leave the order open nor create a second invoice for it.
            let linkedRestaurantOrderId: string | null = null
            if (restaurantOrderId) {
              const [lockedOrder] = await tx
                .select({
                  id: restaurantOrders.id,
                  saleId: restaurantOrders.saleId,
                  status: restaurantOrders.status,
                  branchId: restaurantOrders.branchId,
                })
                .from(restaurantOrders)
                .where(and(
                  eq(restaurantOrders.id, restaurantOrderId),
                  eq(restaurantOrders.tenantId, session.user.tenantId),
                ))
                .for('update')

              if (!lockedOrder) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 }) }
              }

              if (lockedOrder.saleId) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order already invoiced' }, { status: 409 }) }
              }

              // F4: only an order that can still be invoiced may be sold. A cancelled or
              // a terminal order is refused here, before any money is written.
              if (!INVOICEABLE_RESTAURANT_ORDER_STATUSES.includes(lockedOrder.status)) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order cannot be invoiced' }, { status: 409 }) }
              }

              // Station 1.8: the restaurant order and this sale have to sit on
              // the same branch, and the stamp of the order is read under its
              // lock.
              if ((lockedOrder.branchId ?? null) !== (orderBranchId ?? null)) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The restaurant order of this sale belongs to another branch.',
                      reason: 'BRANCH_MISMATCH',
                    },
                    { status: 409 }
                  )
                }
              }

              const [existingOrderSale] = await tx
                .select({ id: sales.id })
                .from(sales)
                .where(and(
                  eq(sales.tenantId, session.user.tenantId),
                  eq(sales.restaurantOrderId, restaurantOrderId),
                  ne(sales.status, 'void'),
                ))
                .limit(1)

              if (existingOrderSale) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order already invoiced' }, { status: 409 }) }
              }

              linkedRestaurantOrderId = lockedOrder.id
            }

            // F6: the loyalty path locks the customer for update. When a sale can earn
            // points, that lock must be taken before the counter: two sales of the same
            // loyalty customer would otherwise take a key-share lock, wait for the
            // counter and deadlock when the first one upgrades the lock.
            // The program is read here, before the counter, and reused below.
            const activeLoyaltyProgram = customerId && !isReturn
              ? await tx.query.loyaltyPrograms.findFirst({
                  where: and(
                    eq(loyaltyPrograms.tenantId, session.user.tenantId),
                    eq(loyaltyPrograms.status, 'active'),
                  ),
                })
              : null

            // Lock order (station 1.10, F4/F6/F7): work order / restaurant order /
            // original sale -> customer -> nextCounterNumber -> the insert of the sale
            // -> the delete of the hold -> the usage row. Every writer of a sale takes
            // the locks in this order, so two sales of the same customer cannot deadlock.
            //
            // The customer row is locked before the counter: a cash return that waits for the
            // counter must not hold a key-share lock that a credit return waits for. The lock
            // is only as strong as the request needs: a request that changes the balance, the
            // credit or the loyalty of the customer locks the row for update, every other
            // request only locks it for key share (the foreign key of the sale needs that).
            const customerRowChanges =
              creditUsed > 0 ||
              (overpayment > 0 && addOverpaymentToCredit) ||
              (loyaltyPointsRedeemed ?? 0) > 0 ||
              // Earning loyalty points writes the row of the customer, so the lock must
              // be the strong one, and it must be taken before the counter (F6).
              !!activeLoyaltyProgram ||
              (isReturn && !!customerId && (effectiveRefundMethod === 'credit' || !!returnAgainst))

            const lockCustomerRow = async () => {
              if (!customerId) return
              await tx
                .select({ id: customers.id })
                .from(customers)
                .where(and(
                  eq(customers.id, customerId),
                  eq(customers.tenantId, session.user.tenantId),
                ))
                .for(customerRowChanges ? 'update' : 'key share')
            }

            // F7: a return that is linked to an original sale locks that sale first and
            // the customer after it, exactly like the payment route (sale then customer)
            // and the void route do. Every other write locks the customer here.
            const customerLocksAfterOriginalSale = isReturn && !!returnAgainst
            if (!customerLocksAfterOriginalSale) {
              await lockCustomerRow()

              // F3: the loyalty discount was priced from a read of the customer that was
              // taken before the lock. The points and the tier are checked again here, under
              // the lock of the row, so two sales of the same customer cannot both pass the
              // check: the second one waits for the lock and then sees the balance of the
              // first one. The answer is a 409 and the idempotency wrapper rolls the whole
              // write back.
              if (customerId && loyaltyPricedTier && loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                const [lockedCustomer] = await tx
                  .select({
                    id: customers.id,
                    loyaltyPoints: customers.loyaltyPoints,
                    loyaltyTier: customers.loyaltyTier,
                  })
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))

                if (!lockedCustomer) {
                  return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
                }
                if ((lockedCustomer.loyaltyPoints || 0) < loyaltyPointsRedeemed) {
                  return { errorResponse: NextResponse.json({ error: 'Insufficient loyalty points' }, { status: 409 }) }
                }
                if ((lockedCustomer.loyaltyTier || 'bronze') !== loyaltyPricedTier) {
                  return { errorResponse: NextResponse.json({ error: 'Loyalty tier changed. Please refresh and try again.' }, { status: 409 }) }
                }
              }
            }

            if (!isReturn && addOverpaymentToCredit && overpayment > 0) {
              const errorResponse = await requireOverpaymentAdvanceAccount(tx, session.user.tenantId)
              if (errorResponse) return { errorResponse }
            }

            let txSubtotal = finalSubtotal
            let txDiscount = finalDiscount
            let txTax = finalTax
            let txTotal = finalTotal
            let txTaxBreakdown: TaxBreakdownItem[] | null = storedBreakdown
            let txRefundAmountText = isReturn ? moneyText(refundAmount ?? 0, currency) : roundMoney('0', currency)
            let txCartItems: ExpandedCartItem[] = expandedCartItems
            let txOriginalSaleTotal = finalTotal

            let originalSaleBranchId: string | null = null

            if (isReturn && returnAgainst) {
              // Station 1.9, K7: the origin of the return and the returns that are
              // already posted against it are read with the branch scope of the
              // transaction lifted. The money tables hide the rows of the other
              // branches, so a scoped person could neither read the invoice the
              // return answers nor the refunds that already reduce its cap. The
              // scope of the transaction is restored right after the read, also
              // when the read fails.
              const origin = await withScopeElevated(tx, async () => {
                // F7: the original sale is locked before the customer row, the same order
                // the payment route (sale then customer) and the void route use.
                const [lockedSale] = await tx
                  .select()
                  .from(sales)
                  .where(and(
                    eq(sales.id, returnAgainst),
                    eq(sales.tenantId, session.user.tenantId),
                  ))
                  .for('update')

                const postedReturns = await tx
                  .select()
                  .from(sales)
                  .where(and(
                    eq(sales.tenantId, session.user.tenantId),
                    eq(sales.returnAgainst, returnAgainst),
                    eq(sales.isReturn, true),
                    ne(sales.status, 'void'),
                  ))

                return { originalSale: lockedSale ?? null, existingReturns: postedReturns }
              })

              const originalSale = origin.originalSale
              const existingReturns = origin.existingReturns

              // Station 1.9, K7: a return may be posted in another branch. The
              // scope of the person has to contain the branch of the original
              // sale AND the branch the return is posted in, and the 1.8 proof
              // has to hold for the origin: the actor is assigned to an active
              // register of the branch the invoice was sold in. The original
              // sale is locked above, so the branch it carries cannot change
              // between these checks and the write; all of them run before any
              // refund and before any stock change.
              //
              // The check on the origin runs BEFORE the answers about the
              // state of the invoice: those answers tell the reader that the
              // invoice exists and whether it is a return or a voided sale, so
              // they must not be given to a person who may not work in the
              // branch of that invoice (station 1.9, fix round 1, item 6).
              const branchScope = scopeOf(session)
              if (originalSale) {
                requireBranchAccess(branchScope, originalSale.branchId)
              }
              requireBranchAccess(branchScope, operationBranchId)

              if (!originalSale) {
                return { errorResponse: NextResponse.json({ error: 'Original sale not found' }, { status: 400 }) }
              }
              if (originalSale.isReturn) {
                return { errorResponse: NextResponse.json({ error: 'A return cannot be made against another return' }, { status: 400 }) }
              }
              if (originalSale.status === 'void') {
                return { errorResponse: NextResponse.json({ error: 'Cannot process return against a voided sale' }, { status: 400 }) }
              }

              originalSaleBranchId = originalSale.branchId

              if (originalSaleBranchId !== operationBranchId) {
                const originAssignments = await tx
                  .select({ id: posProfileUsers.id })
                  .from(posProfileUsers)
                  .innerJoin(
                    posProfiles,
                    and(
                      eq(posProfiles.id, posProfileUsers.posProfileId),
                      eq(posProfiles.tenantId, session.user.tenantId),
                    )
                  )
                  .where(and(
                    eq(posProfileUsers.tenantId, session.user.tenantId),
                    eq(posProfileUsers.userId, userId),
                    eq(posProfiles.status, 'active'),
                    eq(posProfiles.branchId, originalSaleBranchId),
                  ))
                  .limit(1)

                if (originAssignments.length === 0) {
                  throw new BranchScopeError(
                    'RETURN_ORIGIN_NOT_ASSIGNED',
                    'This return leaves the branch of the original sale, and you are not assigned to an active register of that branch.'
                  )
                }
              }
              // Prevent crediting or reversing loyalty on a different or missing customer than the original sale.
              if (originalSale.customerId && originalSale.customerId !== customerId) {
                return { errorResponse: NextResponse.json({ error: 'The return must use the customer of the original sale' }, { status: 400 }) }
              }

              // F7: the customer row is locked after the original sale and before the
              // counter, so the locks of this route and of the payment route do not
              // contradict each other.
              await lockCustomerRow()

              if (effectiveRefundMethod === 'credit' && customerId) {
                // The customer row is already locked before the counter, a plain read is enough.
                const [refundCustomer] = await tx
                  .select({ id: customers.id })
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                if (!refundCustomer) {
                  return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
                }
              }

              const originalSaleItems = await tx
                .select()
                .from(saleItems)
                .where(and(
                  eq(saleItems.saleId, returnAgainst),
                  eq(saleItems.tenantId, session.user.tenantId),
                ))

              const existingReturnIds = existingReturns.map((r) => r.id)
              const existingReturnItems = existingReturnIds.length > 0
                ? await tx
                    .select()
                    .from(saleItems)
                    .where(and(
                      eq(saleItems.tenantId, session.user.tenantId),
                      inArray(saleItems.saleId, existingReturnIds),
                    ))
                : []

              const originalTotalText = absMoneyText(moneyText(originalSale.total, currency), currency)
              const totalAlreadyReturnedText = sumMoney(
                existingReturns.map((r) => absMoneyText(moneyText(r.total, currency), currency)),
                currency,
              )
              if (compareMoney(originalTotalText, '0', currency) > 0 && compareMoney(totalAlreadyReturnedText, originalTotalText, currency) >= 0) {
                return {
                  errorResponse: NextResponse.json({
                    error: 'This sale has already been fully returned',
                  }, { status: 400 }),
                }
              }

              interface SaleLineRefundState {
                item: typeof originalSaleItems[0]
                origQty: number
                storedLineTotal: string
                storedLineDiscount: string
                storedLineTax: string
                storedBreakdown: TaxBreakdownItem[]
                returnedQty: number
                refundedLineTotal: string
                refundedLineDiscount: string
                refundedLineTax: string
              }

              const lineStates: SaleLineRefundState[] = originalSaleItems.map((si) => ({
                item: si,
                origQty: Math.abs(parseFloat(si.quantity)),
                storedLineTotal: absMoneyText(moneyText(si.total, currency), currency),
                storedLineDiscount: absMoneyText(moneyText(si.discount || '0', currency), currency),
                storedLineTax: absMoneyText(moneyText(si.taxAmount || '0', currency), currency),
                storedBreakdown: (si.taxBreakdown as TaxBreakdownItem[] | null) || [],
                returnedQty: 0,
                refundedLineTotal: roundMoney('0', currency),
                refundedLineDiscount: roundMoney('0', currency),
                refundedLineTax: roundMoney('0', currency),
              }))

              const attributeExistingReturnItem = (eri: typeof originalSaleItems[0], candidates: SaleLineRefundState[]) => {
                let remainingQty = Math.abs(parseFloat(eri.quantity))
                if (remainingQty <= 0 || candidates.length === 0) return

                const eriTotal = absMoneyText(moneyText(eri.total, currency), currency)
                const eriDiscount = absMoneyText(moneyText(eri.discount || '0', currency), currency)
                const eriTax = absMoneyText(moneyText(eri.taxAmount || '0', currency), currency)
                const initialQty = remainingQty
                let remTotal = eriTotal
                let remDiscount = eriDiscount
                let remTax = eriTax

                for (let idx = 0; idx < candidates.length && remainingQty > 0; idx++) {
                  const state = candidates[idx]
                  const available = state.origQty - state.returnedQty
                  if (available <= 0) continue

                  const takeQty = Math.min(available, remainingQty)
                  const isLastSlice = takeQty >= remainingQty
                  const sliceTotal = isLastSlice
                    ? remTotal
                    : mulDivMoney(eriTotal, String(takeQty), String(initialQty), currency)
                  const sliceDiscount = isLastSlice
                    ? remDiscount
                    : mulDivMoney(eriDiscount, String(takeQty), String(initialQty), currency)
                  const sliceTax = isLastSlice
                    ? remTax
                    : mulDivMoney(eriTax, String(takeQty), String(initialQty), currency)

                  state.returnedQty += takeQty
                  state.refundedLineTotal = addMoney(state.refundedLineTotal, sliceTotal, currency)
                  state.refundedLineDiscount = addMoney(state.refundedLineDiscount, sliceDiscount, currency)
                  state.refundedLineTax = addMoney(state.refundedLineTax, sliceTax, currency)

                  remainingQty -= takeQty
                  remTotal = subMoney(remTotal, sliceTotal, currency)
                  remDiscount = subMoney(remDiscount, sliceDiscount, currency)
                  remTax = subMoney(remTax, sliceTax, currency)
                }
              }

              for (const eri of existingReturnItems) {
                const matchesItem = (s: SaleLineRefundState) =>
                  (eri.itemId && s.item.itemId === eri.itemId) || s.item.itemName === eri.itemName
                const exactPrice = lineStates.filter(
                  (s) => matchesItem(s) && compareMoney(s.item.unitPrice, eri.unitPrice, currency) === 0 && s.origQty - s.returnedQty > 0
                )
                const fallback = lineStates.filter(
                  (s) => matchesItem(s) && s.origQty - s.returnedQty > 0
                )
                attributeExistingReturnItem(eri, exactPrice.length > 0 ? exactPrice : fallback)
              }

              const storedSaleSubtotalText = absMoneyText(moneyText(originalSale.subtotal, currency), currency)
              const storedSaleDiscountText = absMoneyText(moneyText(originalSale.discountAmount || '0', currency), currency)
              const saleHasExclusiveTaxFallback = compareMoney(
                originalTotalText,
                subMoney(storedSaleSubtotalText, storedSaleDiscountText, currency),
                currency,
              ) > 0

              const resolvedLines: Array<{
                expanded: ExpandedCartItem
                lineTotalRefund: string
                lineTaxRefund: string
                exclusiveLineTaxRefund: string
                taxBreakdown: TaxBreakdownItem[]
              }> = []

              for (const [cartIndex, cartItem] of cartItems.entries()) {
                const returnQty = Math.abs(cartItem.quantity)
                const matchesItem = (s: SaleLineRefundState) =>
                  (cartItem.itemId && s.item.itemId === cartItem.itemId) || s.item.itemName === cartItem.name

                const candidateExact = lineStates.find(
                  (s) => matchesItem(s) && compareMoney(s.item.unitPrice, cartItem.unitPrice, currency) === 0 && s.origQty - s.returnedQty > 0
                )
                const candidateFallback = lineStates.find(
                  (s) => matchesItem(s) && s.origQty - s.returnedQty > 0
                )
                const anyMatch = lineStates.find(matchesItem)
                const matchedState = candidateExact || candidateFallback || anyMatch

                if (!matchedState) {
                  return {
                    errorResponse: NextResponse.json({
                      error: `Item "${cartItem.name}" was not in the original sale`,
                    }, { status: 400 }),
                  }
                }

                const maxReturnable = matchedState.origQty - matchedState.returnedQty
                if (returnQty > maxReturnable) {
                  if (maxReturnable <= 0) {
                    return {
                      errorResponse: NextResponse.json({
                        error: `Item "${cartItem.name}" has already been fully returned`,
                      }, { status: 400 }),
                    }
                  }
                  return {
                    errorResponse: NextResponse.json({
                      error: `Cannot return ${returnQty} of "${cartItem.name}". Only ${maxReturnable} remaining (${matchedState.returnedQty} already returned)`,
                    }, { status: 400 }),
                  }
                }

                const lineTotalRefund = proratedRefund(
                  matchedState.storedLineTotal,
                  matchedState.origQty,
                  returnQty,
                  matchedState.refundedLineTotal,
                  matchedState.returnedQty,
                  currency,
                )
                const lineDiscountRefund = proratedRefund(
                  matchedState.storedLineDiscount,
                  matchedState.origQty,
                  returnQty,
                  matchedState.refundedLineDiscount,
                  matchedState.returnedQty,
                  currency,
                )
                const lineTaxRefund = proratedRefund(
                  matchedState.storedLineTax,
                  matchedState.origQty,
                  returnQty,
                  matchedState.refundedLineTax,
                  matchedState.returnedQty,
                  currency,
                )

                matchedState.returnedQty += returnQty
                matchedState.refundedLineTotal = addMoney(matchedState.refundedLineTotal, lineTotalRefund, currency)
                matchedState.refundedLineDiscount = addMoney(matchedState.refundedLineDiscount, lineDiscountRefund, currency)
                matchedState.refundedLineTax = addMoney(matchedState.refundedLineTax, lineTaxRefund, currency)

                const lineTaxBreakdown: TaxBreakdownItem[] = matchedState.storedBreakdown.map((component) => ({
                  ...component,
                  amount: Number(component.amount),
                }))
                if (lineTaxBreakdown.length > 0) {
                  const componentAmounts = lineTaxBreakdown.map((component) => moneyText(component.amount, currency))
                  const allocated = allocate(lineTaxRefund, componentAmounts, currency)
                  lineTaxBreakdown.forEach((component, index) => {
                    component.amount = Number(allocated[index])
                  })
                }

                const exclusiveLineTaxRefund = lineTaxBreakdown.length > 0
                  ? sumMoney(
                      lineTaxBreakdown
                        .filter((b) => !b.includedInPrice)
                        .map((b) => moneyText(b.amount, currency)),
                      currency,
                    )
                  : (saleHasExclusiveTaxFallback ? lineTaxRefund : roundMoney('0', currency))

                const tenantItem = tenantItems.find((i) => i.id === (matchedState.item.itemId || cartItem.itemId))
                resolvedLines.push({
                  expanded: {
                    cartIndex,
                    itemId: matchedState.item.itemId || '',
                    name: matchedState.item.itemName || cartItem.name || '',
                    quantity: -returnQty,
                    unitPrice: moneyNumber(matchedState.item.unitPrice, currency),
                    discount: moneyNumber(lineDiscountRefund, currency),
                    total: moneyNumber(subMoney('0', lineTotalRefund, currency), currency),
                    costPrice: tenantItem ? moneyNumber(tenantItem.costPrice, currency) : 0,
                    serialNumberIds: cartItem.serialNumberIds || undefined,
                    taxRate: parseFloat(matchedState.item.taxRate || '0'),
                    taxAmount: moneyNumber(lineTaxRefund, currency),
                    taxTemplateId: matchedState.item.taxTemplateId || null,
                    taxBreakdown: lineTaxBreakdown.length > 0 ? lineTaxBreakdown : null,
                  },
                  lineTotalRefund,
                  lineTaxRefund,
                  exclusiveLineTaxRefund,
                  taxBreakdown: lineTaxBreakdown,
                })
              }

              const returnSubtotalText = sumMoney(resolvedLines.map((l) => l.lineTotalRefund), currency)
              const returnTaxText = sumMoney(resolvedLines.map((l) => l.lineTaxRefund), currency)
              const returnExclusiveTaxText = sumMoney(resolvedLines.map((l) => l.exclusiveLineTaxRefund), currency)
              const aggregatedReturnTaxBreakdown = aggregateTaxBreakdownForCurrency(
                resolvedLines.map((l) => l.taxBreakdown),
                currency,
              )

              const alreadyRefundedSaleDiscountText = sumMoney(
                existingReturns.map((r) => absMoneyText(moneyText(r.discountAmount || '0', currency), currency)),
                currency,
              )
              const remainingSaleDiscountRaw = subMoney(storedSaleDiscountText, alreadyRefundedSaleDiscountText, currency)
              const remainingSaleDiscountText = compareMoney(remainingSaleDiscountRaw, '0', currency) > 0
                ? remainingSaleDiscountRaw
                : roundMoney('0', currency)

              const allOriginalLinesReturned = lineStates.every((s) => s.returnedQty >= s.origQty)
              let returnSaleDiscountText = roundMoney('0', currency)
              if (allOriginalLinesReturned) {
                returnSaleDiscountText = remainingSaleDiscountText
              } else if (
                compareMoney(storedSaleSubtotalText, '0', currency) > 0 &&
                compareMoney(storedSaleDiscountText, '0', currency) > 0
              ) {
                const proratedDiscount = mulDivMoney(
                  storedSaleDiscountText,
                  returnSubtotalText,
                  storedSaleSubtotalText,
                  currency,
                )
                returnSaleDiscountText = compareMoney(proratedDiscount, remainingSaleDiscountText, currency) > 0
                  ? remainingSaleDiscountText
                  : proratedDiscount
              }

              const remainingOriginalTotalRaw = subMoney(originalTotalText, totalAlreadyReturnedText, currency)
              const remainingOriginalTotalText = compareMoney(remainingOriginalTotalRaw, '0', currency) > 0
                ? remainingOriginalTotalRaw
                : roundMoney('0', currency)

              let returnTotalText: string
              if (allOriginalLinesReturned) {
                // The final return settles the exact remaining balance of the original sale.
                returnTotalText = remainingOriginalTotalText
              } else {
                const computedReturnTotal = addMoney(
                  subMoney(returnSubtotalText, returnSaleDiscountText, currency),
                  returnExclusiveTaxText,
                  currency,
                )
                if (compareMoney(computedReturnTotal, '0', currency) <= 0) {
                  returnTotalText = roundMoney('0', currency)
                } else if (compareMoney(computedReturnTotal, remainingOriginalTotalText, currency) > 0) {
                  returnTotalText = remainingOriginalTotalText
                } else {
                  returnTotalText = computedReturnTotal
                }
              }

              txSubtotal = moneyNumber(returnSubtotalText, currency)
              txDiscount = moneyNumber(returnSaleDiscountText, currency)
              txTax = moneyNumber(returnTaxText, currency)
              txTotal = moneyNumber(returnTotalText, currency)
              txTaxBreakdown = aggregatedReturnTaxBreakdown.length > 0 ? aggregatedReturnTaxBreakdown : null
              txRefundAmountText = returnTotalText
              txCartItems = resolvedLines.map((l) => l.expanded)
              txOriginalSaleTotal = moneyNumber(originalTotalText, currency)
            }

            // Gift card redemption: the card is locked and checked before the
            // counter (station 1.10, D2), so the lock order of this route is
            // customer -> gift card -> counter -> the insert of the sale ->
            // the usage row. The redeem route takes the lock of the card
            // before it writes its transaction, so a POS sale and a
            // redemption of the same card cannot deadlock. The balance of
            // the card is written below, where the sale exists.
            // The card stays locked for the rest of the transaction, so a
            // reload, an activation or a redemption of the same card waits
            // for this transaction to finish. This is on purpose: the
            // balance of the card is checked once, under the lock.
            let giftCardRedemption: {
              giftCardId: string
              newBalance: number
              newStatus: 'used' | 'active'
            } | null = null

            if (paymentMethod === 'gift_card' && giftCardId && cashCardAmount > 0) {
              const [currentCard] = await tx
                .select()
                .from(giftCards)
                .where(and(eq(giftCards.id, giftCardId), eq(giftCards.tenantId, session.user.tenantId)))
                .for('update')

              if (!currentCard) {
                throw new Error('GIFT_CARD_NOT_FOUND')
              }
              if (currentCard.status !== 'active') {
                throw new Error('GIFT_CARD_NOT_ACTIVE')
              }
              if (currentCard.expiryDate) {
                const expiryDate = new Date(currentCard.expiryDate)
                const today = new Date()
                today.setHours(0, 0, 0, 0)
                if (expiryDate < today) {
                  await tx.update(giftCards)
                    .set({ status: 'expired' })
                    .where(eq(giftCards.id, giftCardId))
                  throw new Error('GIFT_CARD_EXPIRED')
                }
              }

              const cardBalance = moneyNumber(currentCard.currentBalance, currency)
              // The tolerance is a money amount, not a percentage.
              if (cardBalance < cashCardAmount - 0.01) {
                throw new Error('GIFT_CARD_INSUFFICIENT_BALANCE')
              }

              const newBalance = moneyNumber(
                compareMoney(cardBalance, cashCardAmount, currency) > 0
                  ? subMoney(cardBalance, cashCardAmount, currency)
                  : '0',
                currency,
              )
              const newStatus = newBalance < 0.01 ? 'used' as const : 'active' as const

              giftCardRedemption = { giftCardId, newBalance, newStatus }
            }

            // The invoice/return number comes from the per-tenant counter. It is taken right
            // before the insert, so a check that returns an error never burns a number.
            // Lock order (station 1.10, F5/F6/F7): document -> work order / restaurant
            // order / original sale -> customer -> gift card -> counter -> insert -> hold -> usage.
            const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, isReturn ? 'RTN' : 'INV')

            // Create sale
            const saleResult = await tx.insert(sales).values(salesInsert({
              tenantId: session.user.tenantId,
              createdBy: userId,
              customerId: customerId || null,
              vehicleId: vehicleId || null,
              warehouseId: warehouseId,
              posOpeningEntryId: posOpeningEntryId || null,
              // Station 1.8: the branch of the operation, and the branch of
              // the invoice a return answers to.
              branchId: operationBranchId,
              originalBranchId: originalSaleBranchId,
              // Denormalized fields for historical accuracy
              customerName: resolvedCustomerName || null,
              vehiclePlate: resolvedVehiclePlate || null,
              vehicleDescription: resolvedVehicleDescription || null,
              invoiceNo,
              subtotal: toDbAmount(txSubtotal, currency, { integerDigits: 11 }),
              discountAmount: toDbAmount(txDiscount, currency, { integerDigits: 11 }),
              discountType: discountType || null,
              discountReason: discountReason || null,
              taxAmount: toDbAmount(txTax, currency, { integerDigits: 11 }),
              taxBreakdown: toTaxBreakdownJson(txTaxBreakdown),
              total: toDbAmount(txTotal, currency, { integerDigits: 11 }),
              paidAmount: toDbAmount(isReturn ? 0 : actualPaidAmount, currency, { integerDigits: 11 }), // Returns don't have payments received
              paymentMethod: isReturn ? 'cash' : (creditUsed > 0 && cashCardAmount === 0 ? 'credit' : (paymentMethod || 'cash')),
              // Issue #13: Differentiate between pending (no payment) and partial payment
              status: isReturn ? 'completed' : (actualPaidAmount >= totalAmount ? 'completed' : actualPaidAmount > 0 ? 'partial' : 'pending'),
              isReturn: isReturn || false,
              returnAgainst: isReturn ? returnAgainst : null,
              costCenterId: costCenterId || null,
              workOrderId: workOrderId || null,
              restaurantOrderId: restaurantOrderId || null,
            })).returning()
            const newSale = (saleResult as typeof sales.$inferSelect[])[0]

            // K4 / F5: the hold this sale consumes is deleted here, after the invoice
            // number was taken and the sale was written. The deletion fires the storage
            // trigger, which locks the tenant_usage row: taking it after the counter
            // keeps the order counter -> tenant_usage the same as for an ordinary
            // sale, so a held checkout and an ordinary checkout cannot deadlock.
            // The deletion is part of this transaction: a failure keeps the hold.
            if (heldSaleId) {
              const deletedHolds = await tx
                .delete(heldSales)
                .where(and(
                  eq(heldSales.id, heldSaleId),
                  eq(heldSales.tenantId, session.user.tenantId),
                ))
                .returning({ id: heldSales.id })

              if (deletedHolds.length !== 1) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'Held sale is no longer available' },
                    { status: 409 },
                  ),
                }
              }

              // The broadcast waits for the commit: a client must never see a hold that
              // was rolled back.
              // Station 1.9b, review round 2: the hold event is published only when
              // the branch of the hold is known, so no event of a branch-bound
              // type is ever sent with an empty branch list (B17).
              if (holdBranchId) {
                broadcastChange(session.user.tenantId, 'held-sale', 'deleted', heldSaleId, undefined, { branchIds: [holdBranchId] })
              }
            }

            // The activity row of the sale belongs to the write: it is written through the
            // transaction and awaited, so a sale without its row is never committed (R15).
            await logActivityTx(tx, {
              tenantId: session.user.tenantId,
              userId,
              action: 'create',
              entityType: 'sale',
              entityId: newSale.id,
              entityName: newSale.invoiceNo,
              description: isReturn
                ? `Processed return ${newSale.invoiceNo}${returnAgainst ? ' against original sale' : ''}`
                : generateActivityDescription('create', 'sale', newSale.invoiceNo),
            })

            // The work order is invoiced in the same transaction as the sale: a work order
            // that is not invoiced with its sale must not be invoiced at all.
            if (workOrderId && !isReturn) {
              const updatedWorkOrders = await tx.update(workOrders)
                .set({
                  saleId: newSale.id,
                  status: 'invoiced',
                  updatedAt: new Date(),
                })
                .where(and(
                  eq(workOrders.id, workOrderId),
                  eq(workOrders.tenantId, session.user.tenantId),
                ))
                .returning({ id: workOrders.id })

              if (updatedWorkOrders.length !== 1) {
                return { errorResponse: NextResponse.json({ error: 'Work order could not be invoiced' }, { status: 409 }) }
              }
            }

            // F3: the restaurant order points at the sale in the same transaction, so an
            // order and its invoice always commit together.
            if (linkedRestaurantOrderId) {
              const updatedOrders = await tx
                .update(restaurantOrders)
                .set({ saleId: newSale.id, updatedAt: new Date() })
                .where(and(
                  eq(restaurantOrders.id, linkedRestaurantOrderId),
                  eq(restaurantOrders.tenantId, session.user.tenantId),
                ))
                .returning({ id: restaurantOrders.id })

              if (updatedOrders.length !== 1) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order could not be invoiced' }, { status: 409 }) }
              }
            }

          // Create payment record for cash/card payment
          if (cashCardAmount > 0) {
            await tx.insert(payments).values(paymentInsert({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              branchId: newSale.branchId,
              amount: toDbAmount(cashCardAmount, currency, { integerDigits: 11 }),
              method: paymentMethod || 'cash',
              receivedBy: userId,
            }))
          }

          // Create payment record for credit used
          if (creditUsed > 0) {
            await tx.insert(payments).values(paymentInsert({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              branchId: newSale.branchId,
              amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
              method: 'credit',
              receivedBy: userId,
            }))
          }

          // Gift card redemption: the card was locked and checked before the
          // counter (station 1.10, D2). Its balance is deducted here, and the
          // transaction row is written here too, because it points at the sale
          // that the insert above created.
          if (giftCardRedemption) {
            await tx.update(giftCards)
              .set({ currentBalance: toDbAmount(giftCardRedemption.newBalance, currency, { integerDigits: 11 }), status: giftCardRedemption.newStatus })
              .where(eq(giftCards.id, giftCardRedemption.giftCardId))

            await tx.insert(giftCardTransactions).values({
              tenantId: session.user.tenantId,
              giftCardId: giftCardRedemption.giftCardId,
              type: 'redemption',
              amount: toDbAmount(cashCardAmount, currency, { integerDigits: 11 }),
              balanceAfter: toDbAmount(giftCardRedemption.newBalance, currency, { integerDigits: 11 }),
              saleId: newSale.id,
              createdBy: userId,
            })
          }

            // Handle customer credit transactions (RLS scopes inside transaction)
            let overpaymentCredited = 0
            if (customerId) {
              // The customer row was locked before the counter, so concurrent sales cannot
              // both spend the same credit. The row is read again only when this request
              // changes the balance of the customer: a stronger lock here would be an upgrade
              // after the counter (station 1.10, F4).
              let customer: typeof customers.$inferSelect | undefined
              if (customerRowChanges) {
                const customerQuery = tx
                  .select()
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                const [lockedCustomerRow] = await customerQuery.for('update')
                customer = lockedCustomerRow
              }

            if (customer) {
              let newBalance = moneyNumber(customer.balance, currency)

              // Deduct credit if used (re-verify against the locked balance)
              if (creditUsed > 0) {
                if (compareMoney(newBalance, creditUsed, currency) < 0) {
                  throw new Error('INSUFFICIENT_CREDIT')
                }
                newBalance = moneyNumber(subMoney(newBalance, creditUsed, currency), currency)
                await tx.insert(customerCreditTransactions).values({
                  tenantId: session.user.tenantId,
                  customerId,
                  type: 'use',
                  amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
                  balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                  referenceType: 'sale',
                  referenceId: newSale.id,
                  notes: `Payment for ${invoiceNo}`,
                  createdBy: userId,
                })
              }

              // Add overpayment as credit (only if customer requested)
              if (overpayment > 0 && addOverpaymentToCredit) {
                overpaymentCredited = overpayment
                newBalance = moneyNumber(addMoney(newBalance, overpayment, currency), currency)
                await tx.insert(customerCreditTransactions).values({
                  tenantId: session.user.tenantId,
                  customerId,
                  type: 'overpayment',
                  amount: toDbAmount(overpayment, currency, { integerDigits: 11 }),
                  balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                  referenceType: 'sale',
                  referenceId: newSale.id,
                  notes: `Overpayment from ${invoiceNo}`,
                  createdBy: userId,
                })
              }

              // Update customer balance if changed
              if (creditUsed > 0 || (overpayment > 0 && addOverpaymentToCredit)) {
                await tx.update(customers)
                  .set({
                    balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    updatedAt: new Date(),
                  })
                  .where(eq(customers.id, customerId))
              }
            }
          }

            // AUTHORITATIVE STOCK CHECK: Create sale items and update stock
            // This section uses FOR UPDATE locks to prevent race conditions.
            // Even if the pre-transaction check passed, we re-verify here with exclusive locks.
            // This ensures consistency even with concurrent bundle sales.
            //
            // The reservations of the holds are read again here, right before the check and
            // after the stock rows are locked: a hold that was consumed meanwhile must not be
            // subtracted a second time (station 1.10, F5).
            let freshHeldReservations: Map<string, number> | null = null
            for (const cartItem of txCartItems) {
              // Get item info (for trackStock flag) - RLS scopes inside transaction
              const [lockedItem] = cartItem.itemId
                ? await tx
                    .select()
                    .from(items)
                    .where(eq(items.id, cartItem.itemId))
                    .for('update')
                : [undefined]

            // Calculate per-item tax: use server-resolved return tax, client-provided per-item data, or server-computed template data
            const clientCartItem = cartItems[cartItem.cartIndex]
            const itemTaxRate = cartItem.taxRate ?? clientCartItem?.taxRate ?? 0
            let itemTaxAmount = cartItem.taxAmount ?? clientCartItem?.taxAmount ?? 0
            const itemTaxTemplateId = cartItem.taxTemplateId !== undefined ? cartItem.taxTemplateId : (clientCartItem?.taxTemplateId ?? null)
            let itemTaxBreakdown = cartItem.taxBreakdown !== undefined ? cartItem.taxBreakdown : (clientCartItem?.taxBreakdown ?? null)

            // If client didn't provide per-item tax, use server-computed template results
            if (!clientCartItem?.taxAmount && serverTaxResult && !isReturn) {
              const perItem = cartItem.expandedIndex !== undefined
                ? serverTaxResult.perItemTax[cartItem.expandedIndex]
                : null
              if (perItem) {
                itemTaxAmount = perItem.taxAmount
                itemTaxBreakdown = perItem.taxBreakdown || null
              }
            }

            // Create sale item
            await tx.insert(saleItems).values({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              itemId: cartItem.itemId || null,
              itemName: cartItem.name,
              quantity: String(cartItem.quantity), // Negative for returns; a quantity is not money
              unitPrice: toDbAmount(cartItem.unitPrice, currency, { integerDigits: 11 }),
              discount: toDbAmount(cartItem.discount || 0, currency, { integerDigits: 11 }),
              taxRate: String(itemTaxRate), // A tax rate is a percentage, not money
              taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
              taxTemplateId: itemTaxTemplateId,
              taxBreakdown: toTaxBreakdownJson(itemTaxBreakdown ?? null),
              total: toDbAmount(cartItem.total, currency, { integerDigits: 11 }), // Negative for returns
              serialNumberIds: cartItem.serialNumberIds?.length ? cartItem.serialNumberIds : null,
            })

              // Update warehouse stock (safe now because row is locked)
              if (lockedItem?.trackStock) {
                // Lock and get warehouse stock - RLS scopes inside transaction
                const [lockedStock] = await tx
                  .select()
                  .from(warehouseStock)
                  .where(and(
                    eq(warehouseStock.itemId, cartItem.itemId),
                    eq(warehouseStock.warehouseId, warehouseId)
                  ))
                  .for('update')

              // For returns: quantity is negative, so subtracting negative = adding back
              // For sales: quantity is positive, so subtracting = reducing stock

              // Skip stock validation for returns (we're adding stock back)
              if (!isReturn && cartItem.quantity > 0) {
                if (!freshHeldReservations) {
                  const freshHeldConditions = [
                    eq(heldSales.tenantId, session.user.tenantId),
                    eq(heldSales.warehouseId, warehouseId!),
                    sql`${heldSales.expiresAt} > NOW()`,
                  ]
                  // K4: the hold this sale consumes is not a reservation against itself.
                  if (heldSaleId) freshHeldConditions.push(ne(heldSales.id, heldSaleId))

                  const freshHolds = await tx.query.heldSales.findMany({
                    where: and(...freshHeldConditions),
                  })

                  freshHeldReservations = new Map<string, number>()
                  for (const held of freshHolds) {
                    const heldItems = held.cartItems as Array<{ itemId: string; quantity: number }>
                    if (!Array.isArray(heldItems)) continue
                    for (const heldItem of heldItems) {
                      if (!heldItem.itemId) continue
                      freshHeldReservations.set(
                        heldItem.itemId,
                        (freshHeldReservations.get(heldItem.itemId) || 0) + (heldItem.quantity || 0),
                      )
                    }
                  }
                }

                const currentStock = lockedStock ? parseFloat(lockedStock.currentStock) : 0
                // The hold part of the reservations is the fresh one, the work order and the
                // estimate part is the snapshot of the start of the request.
                const reserved =
                  (reservedMap.get(lockedItem.id) || 0) -
                  (heldReservedMap.get(lockedItem.id) || 0) +
                  (freshHeldReservations.get(lockedItem.id) || 0)
                const availableStock = currentStock - reserved
                if (availableStock < cartItem.quantity) {
                  throw new Error(`INSUFFICIENT_STOCK:${cartItem.name} (need: ${cartItem.quantity}, have: ${availableStock})`)
                }
              }

              // Serial number tracking
              if (lockedItem?.trackSerialNumbers && cartItem.serialNumberIds?.length) {
                if (!isReturn) {
                  // Validate serial count matches quantity
                  if (cartItem.serialNumberIds.length !== cartItem.quantity) {
                    throw new Error(`SERIAL_MISMATCH:${cartItem.name} requires ${cartItem.quantity} serial number(s), but ${cartItem.serialNumberIds.length} provided`)
                  }
                  // Validate availability + allocate as 'sold'
                  await validateSerialAvailability(scopeOf(session), tx, cartItem.serialNumberIds, cartItem.itemId, warehouseId)
                  await allocateSerials(scopeOf(session), tx, {
                    tenantId: session.user.tenantId,
                    serialNumberIds: cartItem.serialNumberIds,
                    newStatus: 'sold',
                    referenceType: 'sale',
                    referenceId: newSale.id,
                    changedBy: userId,
                  })
                } else {
                  // For returns: mark serials as 'returned' and move back to warehouse
                  await allocateSerials(scopeOf(session), tx, {
                    tenantId: session.user.tenantId,
                    serialNumberIds: cartItem.serialNumberIds,
                    newStatus: 'returned',
                    referenceType: 'return',
                    referenceId: newSale.id,
                    changedBy: userId,
                  })
                }
              }

              if (lockedStock) {
                // Update existing warehouse stock
                await tx.update(warehouseStock)
                  .set({
                    currentStock: sql`${warehouseStock.currentStock} - ${cartItem.quantity}`,
                    updatedAt: new Date(),
                  })
                  .where(eq(warehouseStock.id, lockedStock.id))
              } else {
                // Create warehouse stock record (for returns adding new stock)
                await tx.insert(warehouseStock).values({
                  tenantId: session.user.tenantId,
                  warehouseId: warehouseId,
                  itemId: cartItem.itemId,
                  currentStock: String(-cartItem.quantity), // Negative of negative = positive for returns
                  minStock: '0',
                })
              }

              // Create stock movement
              // For returns: quantity is negative, stock movement shows items coming back in
              await tx.insert(stockMovements).values(stockMovementInsert({
                tenantId: session.user.tenantId,
                warehouseId: warehouseId,
                // Station 1.8: the movement carries the branch of the stock
                // location it moved, which is the branch of this sale.
                branchId: warehouseBranchId,
                itemId: cartItem.itemId,
                type: isReturn ? 'in' : 'out',
                quantity: String(Math.abs(cartItem.quantity)), // Always positive in stock movement
                referenceType: isReturn ? 'return' : 'sale',
                referenceId: newSale.id,
              }))
            }
          }

            // Auto-create gift cards for gift card items sold
            const generatedGiftCards: { cardNumber: string; balance: number }[] = []
            if (!isReturn) {
              for (const cartItem of expandedCartItems) {
                const item = tenantItems.find(i => i.id === cartItem.itemId)
                if (item?.isGiftCard && cartItem.quantity > 0) {
                  for (let gc = 0; gc < cartItem.quantity; gc++) {
                    const ts = Date.now().toString(36)
                    const rand = crypto.randomBytes(5).toString('hex').toUpperCase()
                    const cardNumber = `GC-${ts}-${rand}`
                    await tx.insert(giftCards).values({
                      tenantId: session.user.tenantId,
                      cardNumber,
                      initialBalance: toDbAmount(cartItem.unitPrice, currency, { integerDigits: 11 }),
                      currentBalance: toDbAmount(cartItem.unitPrice, currency, { integerDigits: 11 }),
                      status: 'active',
                      issuedTo: customerId || null,
                      createdBy: userId,
                      purchaseSaleId: newSale.id,
                    })
                    generatedGiftCards.push({
                      cardNumber,
                      balance: moneyNumber(cartItem.unitPrice, currency),
                    })
                  }
                }
              }
            }

            // For returns, handle refund based on method using server-derived txRefundAmountText
            if (isReturn && compareMoney(txRefundAmountText, '0', currency) > 0) {
              if (effectiveRefundMethod === 'credit' && customerId) {
                // Add refund amount to customer credit
                // Use row lock to prevent race conditions on credit balance update - RLS scopes
                const [customer] = await tx
                  .select()
                  .from(customers)
                  .where(eq(customers.id, customerId))
                  .for('update')

              if (customer) {
                const newBalance = moneyNumber(
                  addMoney(customer.balance || '0', txRefundAmountText, currency),
                  currency,
                )
                await tx.insert(customerCreditTransactions).values({
                  tenantId: session.user.tenantId,
                  customerId,
                  type: 'refund',
                  amount: toDbAmount(txRefundAmountText, currency, { integerDigits: 11 }),
                  balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                  referenceType: 'return',
                  referenceId: newSale.id,
                  notes: `Refund from ${invoiceNo}`,
                  createdBy: userId,
                })

                await tx.update(customers)
                  .set({
                    balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    updatedAt: new Date(),
                  })
                  .where(eq(customers.id, customerId))
              }
            } else if (effectiveRefundMethod === 'cash' || effectiveRefundMethod === 'card') {
              // Issue 7: Create payment record for cash/card refunds (negative amount for audit trail)
              await tx.insert(payments).values(paymentInsert({
                tenantId: session.user.tenantId,
                saleId: newSale.id,
                branchId: newSale.branchId,
                // Negative to indicate money out
                amount: toDbAmount(subMoney('0', txRefundAmountText, currency), currency, { integerDigits: 11 }),
                method: effectiveRefundMethod,
                receivedBy: userId,
              }))
            }

              // 8K: Insert refund audit record
              await tx.insert(refunds).values(refundInsert({
                tenantId: session.user.tenantId,
                saleId: newSale.id,
                branchId: newSale.branchId,
                originalSaleId: returnAgainst || null,
                amount: toDbAmount(txRefundAmountText, currency, { integerDigits: 11 }),
                method: effectiveRefundMethod,
                processedBy: userId,
                reason: `Return ${newSale.invoiceNo}${returnAgainst ? ' against original sale' : ''}`,
              }))
          }

            // === LOYALTY PROGRAM INTEGRATION ===
            if (customerId && !isReturn) {
              // F6: the active program was read before the counter, because the lock of
              // the customer row depends on it. It is not read again here.
              const activeLoyalty = activeLoyaltyProgram

              if (activeLoyalty) {
                // Fetch tiers for this program
                const tiers = await tx
                  .select()
                  .from(loyaltyTiers)
                  .where(and(
                    eq(loyaltyTiers.tenantId, session.user.tenantId),
                    eq(loyaltyTiers.isActive, true)
                  ))

                // Get current customer data. The row was already locked for update
                // before the counter (F6), so the lock is never upgraded here.
                const [currentCustomer] = await tx
                  .select()
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))

                if (currentCustomer) {
                  let currentPoints = currentCustomer.loyaltyPoints || 0
                  let currentTier = currentCustomer.loyaltyTier || 'bronze'

                  // 1. Process redemption FIRST (before earning to prevent inflation)
                  if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                    // F3: the points were checked under the lock of the customer row, so the
                    // whole amount that was discounted is redeemed. A lower balance here means
                    // the row was changed without the lock: the sale is refused instead of
                    // keeping a discount that was not paid for with points.
                    if (currentPoints < loyaltyPointsRedeemed) {
                      throw new Error('LOYALTY_POINTS_CHANGED')
                    }
                    currentPoints -= loyaltyPointsRedeemed
                    await tx.insert(loyaltyTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'redeem',
                      points: -loyaltyPointsRedeemed,
                      balanceAfter: currentPoints,
                      saleId: newSale.id,
                      notes: `Redeemed ${loyaltyPointsRedeemed} points for ${invoiceNo}`,
                    })
                  }

                  // 2. Calculate and add earned points
                  // Fix #13: Default to 0 if collectionFactor/earnRate are null/undefined to prevent NaN
                  // The factors and the earned points are counts and rates, not money.
                  const collectionFactor = parseFloat(activeLoyalty.collectionFactor) || 0
                  const customerTier = tiers.find(t => t.tier === currentTier)
                  const earnRate = customerTier ? (parseFloat(customerTier.earnRate) || 1) : 1
                  const saleAmount = Math.abs(finalTotal)
                  const earnedPoints = Math.floor(saleAmount * collectionFactor * earnRate)

                  if (earnedPoints > 0) {
                    currentPoints += earnedPoints
                    await tx.insert(loyaltyTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'earn',
                      points: earnedPoints,
                      balanceAfter: currentPoints,
                      saleId: newSale.id,
                      notes: `Earned ${earnedPoints} points from ${invoiceNo}`,
                    })
                  }

                  // 3. Check for tier upgrade
                  const sortedTiers = [...tiers].sort((a, b) => b.minPoints - a.minPoints)
                  for (const tier of sortedTiers) {
                    if (currentPoints >= tier.minPoints) {
                      currentTier = tier.tier
                      break
                    }
                  }

                  // 4. Update customer loyalty data
                  if (earnedPoints > 0 || (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0)) {
                    await tx.update(customers)
                      .set({
                        loyaltyPoints: currentPoints,
                        loyaltyTier: currentTier as 'bronze' | 'silver' | 'gold' | 'platinum',
                        updatedAt: new Date(),
                      })
                      .where(and(
                        eq(customers.id, customerId),
                        eq(customers.tenantId, session.user.tenantId),
                      ))
                  }
                } else if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                  // F3: the row was locked and checked above, so it must be here. Without it the
                  // redemption cannot be written and the discount would stay on the sale.
                  throw new Error('LOYALTY_CUSTOMER_NOT_FOUND')
                }
              } else if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                // F3: the discount was priced with an active program. Without one the redemption
                // cannot be written, so the sale must not keep the discount.
                throw new Error('LOYALTY_PROGRAM_NOT_ACTIVE')
              }
            }

            // Handle loyalty point reversal for returns
            if (isReturn && returnAgainst && customerId) {
              // Find loyalty transactions from the original sale
              const originalLoyaltyTxns = await tx
                .select()
                .from(loyaltyTransactions)
                .where(and(
                  eq(loyaltyTransactions.tenantId, session.user.tenantId),
                  eq(loyaltyTransactions.saleId, returnAgainst),
                  eq(loyaltyTransactions.type, 'earn')
                ))

              if (originalLoyaltyTxns.length > 0) {
                const totalEarnedFromOriginal = originalLoyaltyTxns.reduce((sum, t) => sum + t.points, 0)
                // Issue #17: Calculate proportional reversal based on return amount vs original sale total
                // The proportion drives a number of points; it is not a money amount.
                const [originalSaleData] = await tx
                  .select({ total: sales.total })
                  .from(sales)
                  .where(and(
                    eq(sales.id, returnAgainst),
                    eq(sales.tenantId, session.user.tenantId),
                  ))
                const originalSaleTotal = originalSaleData ? Math.abs(parseFloat(originalSaleData.total)) : 0
                const returnProportion = originalSaleTotal > 0 ? Math.abs(txTotal) / originalSaleTotal : 0
                const pointsToReverse = Math.min(totalEarnedFromOriginal, Math.floor(totalEarnedFromOriginal * returnProportion))

                if (pointsToReverse > 0) {
                  // The row of the customer was already locked for update after the
                  // original sale and before the counter (F7), so the lock is never
                  // upgraded here.
                  const [currentCustomer] = await tx
                    .select()
                    .from(customers)
                    .where(and(
                      eq(customers.id, customerId),
                      eq(customers.tenantId, session.user.tenantId),
                    ))

                  if (currentCustomer) {
                    const newPoints = Math.max(0, (currentCustomer.loyaltyPoints || 0) - pointsToReverse)
                    await tx.insert(loyaltyTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'reversal',
                      points: -pointsToReverse,
                      balanceAfter: newPoints,
                      saleId: newSale.id,
                      notes: `Reversed ${pointsToReverse} points due to return ${invoiceNo}`,
                    })
                    await tx.update(customers)
                      .set({
                        loyaltyPoints: newPoints,
                        updatedAt: new Date(),
                      })
                      .where(and(
                        eq(customers.id, customerId),
                        eq(customers.tenantId, session.user.tenantId),
                      ))
                  }
                }
              }
            }

            // Auto-post to General Ledger
            {
              // Separate gift card items from regular items for GL posting
              const giftCardItemIds = new Set(tenantItems.filter((item) => item.isGiftCard).map((item) => item.id))
              const giftCardItems = txCartItems.filter((ci) => giftCardItemIds.has(ci.itemId))
              const giftCardItemTotal = moneyNumber(sumMoney(giftCardItems.map((ci) => ci.total), currency), currency)
              const regularTotal = moneyNumber(subMoney(txTotal, giftCardItemTotal, currency), currency)

              // Calculate COGS for regular (non-gift-card) items (also needed for returns to reverse COGS)
              const totalCOGS = moneyNumber(sumMoney(txCartItems.map((ci) => {
                if (giftCardItemIds.has(ci.itemId)) return '0'
                return mulMoney(ci.costPrice, Math.abs(ci.quantity), currency)
              }), currency), currency)

              // Post regular items as normal sale
              if (regularTotal > 0 || isReturn) {
                await postSaleToGL(tx, session.user.tenantId, {
                  saleId: newSale.id,
                  invoiceNumber: newSale.invoiceNo,
                  saleDate: new Date().toISOString().split('T')[0],
                  subtotal: moneyNumber(subMoney(txSubtotal, giftCardItemTotal, currency), currency),
                  tax: txTax,
                  discount: txDiscount,
                  total: regularTotal,
                  amountPaid: moneyNumber(subMoney(cashCardAmount, giftCardItemTotal, currency), currency),
                  creditAmount: creditUsed,
                  overpaymentCredit: !isReturn && giftCardItems.length === 0 && overpaymentCredited > 0
                    ? overpaymentCredited
                    : undefined,
                  costOfGoodsSold: totalCOGS,
                  paymentMethod: paymentMethod || 'cash',
                  refundMethod: isReturn ? effectiveRefundMethod : undefined,
                  customerId: customerId || null,
                  isReturn,
                  costCenterId: costCenterId || null,
                  taxBreakdown: txTaxBreakdown ?? undefined,
                })
              }

              // Post gift card items as liability (not revenue)
              if (giftCardItemTotal > 0 && !isReturn) {
                await postGiftCardSaleToGL(tx, session.user.tenantId, {
                  saleId: newSale.id,
                  invoiceNumber: newSale.invoiceNo,
                  saleDate: new Date().toISOString().split('T')[0],
                  amount: giftCardItemTotal,
                  paymentMethod: paymentMethod || 'cash',
                  customerId: customerId || null,
                  costCenterId: costCenterId || null,
                })
              }
            }

            return {
              sale: { ...newSale, generatedGiftCards },
              refundAmount: moneyNumber(txRefundAmountText, currency),
              originalSaleTotal: txOriginalSaleTotal,
              affectedItemIds: [...new Set(txCartItems.map((i) => i.itemId).filter(Boolean))],
            }
          })

          if ('errorResponse' in txResult) {
            return txResult.errorResponse
          }
          const result = txResult.sale

          // The activity row of the sale is written inside the transaction (R15), so only
          // the broadcast is left here. It waits for the commit of the write.
          broadcastChange(session.user.tenantId, 'sale', 'created', result.id, undefined, { branchIds: [result.branchId] })
          // WS-3: Broadcast specific item stock updates (not 'all')
          for (const itemId of txResult.affectedItemIds) {
            logAndBroadcast(session.user.tenantId, 'item', 'updated', itemId)
          }
          // WS-2: Broadcast warehouse-stock updates
          if (warehouseId) {
            logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [warehouseBranchId] })
          }
          // Broadcast gift card update (payment with gift card)
          if (giftCardId && paymentMethod === 'gift_card') {
            logAndBroadcast(session.user.tenantId, 'gift-card', 'updated', giftCardId)
          }
          // Broadcast gift card creation (gift card items sold)
          if (result.generatedGiftCards?.length) {
            logAndBroadcast(session.user.tenantId, 'gift-card', 'created', result.id)
          }

          // The work order was invoiced inside the transaction; only its broadcast is left.
          if (workOrderId && workOrderBranchId) {
            logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId, branchIds: [workOrderBranchId] })
          }

          // The anomaly and the audit checks run after the commit: they read a sale that
          // is really written, and a replay runs none of them.
          afterCommit.effect = () => {
            // AI: Anomaly detection (fire-and-forget)
            if (!isReturn) {
              checkSaleAnomalies(COMPANY_SCOPE, session.user.tenantId, {
                id: result.id,
                invoiceNo: result.invoiceNo,
                subtotal: finalSubtotal,
                discountAmount: finalDiscount,
                taxAmount: finalTax,
                totalAmount: finalTotal,
                createdByName: session.user.name || undefined,
                items: expandedCartItems.map(i => ({
                  itemName: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  costPrice: i.costPrice,
                  // The discount percentage is a percentage, not a money amount.
                  discountPercent: (i.unitPrice * i.quantity) > 0 ? (i.discount / (i.unitPrice * i.quantity)) * 100 : 0,
                })),
              })

              // Integrity audit (fire-and-forget)
              auditSaleIntegrity(result.id, session.user.tenantId)

              // AI: Calculation audit (fire-and-forget)
              auditSaleCalculation({
                id: result.id,
                invoiceNo: result.invoiceNo,
                tenantId: session.user.tenantId,
                subtotal: finalSubtotal,
                discountAmount: finalDiscount,
                taxAmount: finalTax,
                totalAmount: finalTotal,
                items: expandedCartItems.map(i => ({
                  itemName: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  discount: i.discount,
                  total: i.total,
                })),
              })

              // AI: Duplicate transaction detection (fire-and-forget)
              checkDuplicateTransaction(COMPANY_SCOPE, session.user.tenantId, {
                id: result.id,
                invoiceNo: result.invoiceNo,
                customerId: customerId || null,
                totalAmount: finalTotal,
                createdAt: new Date(),
              })
            } else {
              // AI: Refund anomaly detection (fire-and-forget)
              if (txResult.refundAmount > 0 && returnAgainst) {
                checkRefundAnomalies(COMPANY_SCOPE, session.user.tenantId, {
                  id: result.id,
                  saleId: result.id,
                  invoiceNo: result.invoiceNo,
                  refundAmount: txResult.refundAmount,
                  refundMethod: effectiveRefundMethod,
                  originalSaleTotal: txResult.originalSaleTotal,
                  originalSaleDate: new Date().toISOString(),
                  originalPaymentMethod: paymentMethod,
                  cashierName: session.user.name || undefined,
                })
              }
            }

          }
          return NextResponse.json(result)
        }, { operationBranch: () => operationBranchId, scope: scopeOf(session) })
      })
    )

    // The write is committed: the broadcasts and the checks of the sale can run now.
    flushEffects(effects)
    afterCommit.effect?.()

    return response
  } catch (error) {
    // The write was refused on purpose: the transaction is rolled back and the answer
    // of the route is the one the write produced.
    if (error instanceof AbortWrite) return error.response

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/sales', error, { method: 'POST', path: '/api/sales' })
    const message = error instanceof Error ? error.message : ''

    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Handle insufficient stock error from inside transaction
    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({
        error: `Insufficient stock: ${message.replace('INSUFFICIENT_STOCK:', '')}`,
      }, { status: 400 })
    }

    if (message.startsWith('SERIAL_MISMATCH:')) {
      return NextResponse.json({ error: message.replace('SERIAL_MISMATCH:', '') }, { status: 400 })
    }

    // Gift card errors
    if (message === 'GIFT_CARD_NOT_FOUND') {
      return NextResponse.json({ error: 'Gift card not found' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_NOT_ACTIVE') {
      return NextResponse.json({ error: 'Gift card is not active' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_EXPIRED') {
      return NextResponse.json({ error: 'Gift card has expired' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_INSUFFICIENT_BALANCE') {
      return NextResponse.json({ error: 'Insufficient gift card balance' }, { status: 400 })
    }
    if (message === 'INSUFFICIENT_CREDIT') {
      return NextResponse.json({ error: 'Insufficient customer credit balance' }, { status: 400 })
    }

    // F3: the loyalty of the customer changed under the lock of the customer row. The write
    // was rolled back and nothing was written; the sale is refused.
    if (message === 'LOYALTY_POINTS_CHANGED') {
      return NextResponse.json({ error: 'Insufficient loyalty points' }, { status: 409 })
    }
    if (message === 'LOYALTY_CUSTOMER_NOT_FOUND') {
      return NextResponse.json({ error: 'Customer not found' }, { status: 400 })
    }
    if (message === 'LOYALTY_PROGRAM_NOT_ACTIVE') {
      return NextResponse.json({ error: 'No active loyalty program' }, { status: 409 })
    }

    return NextResponse.json({ error: 'Failed to create sale' }, { status: 500 })
  }
}
