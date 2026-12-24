import { guard, lockedOrder, processOrder } from '@/lib/uom/purchase-invoice'
import { check } from '@/lib/uom/cost'
import { costCenters } from '@/lib/db/schema'
import { assertAmount } from '@/lib/uom/cost'
import { selections, draftTax, parents, purchaseTransaction, purchaseBody, uomErrorResponse } from '@/lib/uom/purchase'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withAuthTenant } from '@/lib/db'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { purchases, purchaseItems, suppliers, warehouses, users, purchaseOrders } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, asc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { auditPurchaseIntegrity } from '@/lib/audit/realtime-hooks'
import { checkPurchaseAnomalies } from '@/lib/ai/anomaly-detector'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { purchasesListSchema, createPurchaseSchema } from '@/lib/validation/schemas/purchases'
import { addMoney, currencyDecimals, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { assertStampsAgree, branchOfWarehouse } from '@/lib/branches/writers'
import { purchaseInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, COMPANY_SCOPE, isRowInScope, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'
import { catalogueItemNames, catalogueNameOf, unknownItemIds } from '@/lib/purchases/line-names'

// GET all purchases for the tenant (with pagination support)
export async function GET(request: NextRequest) {
  try {
    const parsed = validateSearchParams(request, purchasesListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, all, status, supplierId: filterSupplierId, warehouseId: filterWarehouseId, sortBy, sortOrder: sortOrderParam } = parsed.data

    const result = await withAuthTenant(async (session, db) => {
      // QA-022/035: the purchase invoices are a purchasing read. A person who
      // may not manage the purchases of the company reads none of them.
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // Build where conditions - RLS handles tenant filtering
      const conditions: ReturnType<typeof eq>[] = [eq(purchases.tenantId, session.user.tenantId)]

      // Station 1.9b, disposition F: the list is filtered by the branches of
      // the person, on the count as well as on the rows (B10).
      const scope = scopeOf(session)
      const scopedPurchases = branchFilter(scope, purchases.branchId)
      if (scopedPurchases) conditions.push(scopedPurchases)

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(purchases.purchaseNo, `%${escaped}%`),
            ilike(suppliers.name, `%${escaped}%`)
          )!
        )
      }

      if (status === 'paid' || status === 'partial') {
        const scale = currencyDecimals(await getTenantCurrency(db, session.user.tenantId))
        const scaleSql = sql.raw(String(scale))
        const hasBalanceDue = sql`CASE WHEN ${purchases.isReturn} THEN ROUND(ABS(CAST(${purchases.total} AS numeric)), ${scaleSql}) > ROUND(ABS(CAST(${purchases.paidAmount} AS numeric)), ${scaleSql}) ELSE ROUND(CAST(${purchases.total} AS numeric), ${scaleSql}) > ROUND(CAST(${purchases.paidAmount} AS numeric), ${scaleSql}) END`
        const settledBalance = sql`NOT (${hasBalanceDue})`
        if (status === 'paid') {
          conditions.push(and(eq(purchases.status, 'paid'), settledBalance)!)
        } else {
          conditions.push(or(eq(purchases.status, 'partial'), and(eq(purchases.status, 'paid'), hasBalanceDue))!)
        }
      } else if (status) {
        conditions.push(eq(purchases.status, status))
      }

      if (filterSupplierId) {
        conditions.push(eq(purchases.supplierId, filterSupplierId))
      }

      if (filterWarehouseId) {
        conditions.push(eq(purchases.warehouseId, filterWarehouseId))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Build sort order
      const sortFn = sortOrderParam === 'asc' ? asc : desc
      const sortFieldMap: Record<string, typeof purchases.createdAt | typeof purchases.purchaseNo | typeof purchases.status | typeof purchases.total | typeof suppliers.name> = {
        createdAt: purchases.createdAt,
        purchaseNo: purchases.purchaseNo,
        status: purchases.status,
        total: purchases.total,
        supplierName: suppliers.name,
      }
      const orderByField = sortFieldMap[sortBy] || purchases.createdAt
      const orderByClause = sortFn(orderByField)

    // Return all purchases (for dropdowns)
    if (all) {
      const data = await db
        .select({
          id: purchases.id,
          purchaseNo: purchases.purchaseNo,
          purchaseOrderId: purchases.purchaseOrderId,
          supplierId: purchases.supplierId,
          supplierName: suppliers.name,
          warehouseId: purchases.warehouseId,
          warehouseName: warehouses.name,
          supplierInvoiceNo: purchases.supplierInvoiceNo,
          supplierBillDate: purchases.supplierBillDate,
          paymentTerm: purchases.paymentTerm,
          subtotal: purchases.subtotal,
          taxAmount: purchases.taxAmount,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
          status: purchases.status,
          notes: purchases.notes,
          isReturn: purchases.isReturn,
          createdBy: purchases.createdBy,
          createdByName: users.fullName,
          cancellationReason: purchases.cancellationReason,
          cancelledAt: purchases.cancelledAt,
          createdAt: purchases.createdAt,
          updatedAt: purchases.updatedAt,
        })
        .from(purchases)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchases.supplierId, suppliers.id)))
        .leftJoin(warehouses, and(eq(warehouses.tenantId, session.user.tenantId), eq(purchases.warehouseId, warehouses.id)))
        .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchases.createdBy, users.id)))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(1000)

      return { data, isAll: true }
      }

    // Get total count
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchases)
      .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchases.supplierId, suppliers.id)))
      .where(whereClause)

    const total = Number(count)
    const totalPages = Math.ceil(total / pageSize)
    const offset = (page - 1) * pageSize

    // Get paginated results
    const data = await db
      .select({
        id: purchases.id,
        purchaseNo: purchases.purchaseNo,
        purchaseOrderId: purchases.purchaseOrderId,
        purchaseOrderNo: purchaseOrders.orderNo,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        warehouseId: purchases.warehouseId,
        warehouseName: warehouses.name,
        supplierInvoiceNo: purchases.supplierInvoiceNo,
        supplierBillDate: purchases.supplierBillDate,
        paymentTerm: purchases.paymentTerm,
        subtotal: purchases.subtotal,
        taxAmount: purchases.taxAmount,
        total: purchases.total,
        paidAmount: purchases.paidAmount,
        status: purchases.status,
        notes: purchases.notes,
        isReturn: purchases.isReturn,
        createdBy: purchases.createdBy,
        createdByName: users.fullName,
        cancellationReason: purchases.cancellationReason,
        cancelledAt: purchases.cancelledAt,
        createdAt: purchases.createdAt,
        updatedAt: purchases.updatedAt,
      })
      .from(purchases)
      .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(purchases.supplierId, suppliers.id)))
      .leftJoin(warehouses, and(eq(warehouses.tenantId, session.user.tenantId), eq(purchases.warehouseId, warehouses.id)))
      .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchases.createdBy, users.id)))
      .leftJoin(purchaseOrders, and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchases.purchaseOrderId, purchaseOrders.id)))
      .where(whereClause)
      .orderBy(orderByClause)
      .limit(pageSize)
      .offset(offset)

      return { data, pagination: { page, pageSize, total, totalPages } }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    // Return array directly for 'all' mode, or paginated response
    if ('isAll' in result && result.isAll) {
      return NextResponse.json(result.data)
    }
    return NextResponse.json({ data: result.data, pagination: result.pagination })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchases', error)
    return NextResponse.json(
      { error: 'Failed to fetch purchases' },
      { status: 500 }
    )
  }
}

// POST create new purchase invoice
export async function POST(request: NextRequest) {
  // Auth check FIRST before body parsing
  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const quotaError = await requireQuota(preSession.user.tenantId, 'standard')
  if (quotaError) return quotaError

  const parsed = await validateBody(request, createPurchaseSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  if (parsed.data.purchaseOrderId != null) {
    const input = { ...parsed.data, updateStock: false }
    const orderId = parsed.data.purchaseOrderId
    try {
      const result = await purchaseTransaction(async (session, db, client) => {
        const denied = requirePermission(session, 'managePurchases')
        if (denied) return { error: denied }
        const command = await guard(db, client, session, orderId, request, input, true)
        const order = await lockedOrder(db, session, orderId)
        const [receivingLocation] = await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(
            eq(warehouses.tenantId, session.user.tenantId),
            eq(warehouses.id, input.warehouseId)
          ))
          .limit(1)
          .for('share')
        if (receivingLocation && isRowInScope(scopeOf(session), receivingLocation)) {
          const receivingBranchId = await branchOfWarehouse(db, session.user.tenantId, input.warehouseId)
          assertStampsAgree(
            receivingBranchId,
            order.branchId,
            'The purchase order of this invoice belongs to another branch than the stock location that receives the goods.'
          )
        }
        check(input.supplierId === order.supplierId && input.warehouseId === order.warehouseId)
        const created = await processOrder(db, client, session, order, input, command)
        check(created)
        return created
      })
      if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      if ('error' in result) return result.error
      result.notify?.()
      return NextResponse.json(result.data)
    } catch (error) {
      const response = uomErrorResponse(error) ?? hierarchyErrorResponse(error)
      if (response) return response
      throw error
    }
  }
  const { supplierId, warehouseId, supplierInvoiceNo, supplierBillDate, paymentTerm, notes, costCenterId, items } = parsed.data
  const effectivePaymentTerm = paymentTerm || 'cash'

  try {
    const result = await purchaseTransaction(async (session, tx, client) => {
      // Issue #94: Verify permission to manage purchases
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      await parents(tx, session.user.tenantId, session.user.id, supplierId)
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Validate supplier exists (RLS filters by tenant)
      const [supplier] = await tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.tenantId, session.user.tenantId), eq(suppliers.id, supplierId)))

      if (!supplier) {
        return { error: NextResponse.json({ error: 'Supplier not found' }, { status: 404 }) }
      }

      // Validate warehouse exists (explicit tenant predicate, WSR-012)
      const [warehouse] = await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(
          eq(warehouses.id, warehouseId),
          eq(warehouses.tenantId, session.user.tenantId)
        ))

      if (!warehouse) {
        return { error: NextResponse.json({ error: 'Warehouse not found' }, { status: 404 }) }
      }

      // Salon 4.2: services carry no stock.
      const purchasedItemIds = (items ?? [])
        .map((item) => item.itemId)
        .filter((value): value is string => Boolean(value))

      const serviceItems = await findServiceItems(tx, session.user.tenantId, purchasedItemIds)
      if (serviceItems.length > 0) {
        return { error: NextResponse.json(serviceItemResponse(
          `A purchase cannot buy a service: ${serviceItems.map((item) => item.name).join(', ')}.`
        ), { status: 400 }) }
      }

      // R33: a linked line carries the catalogue name, never the name the client sent.
      const itemNames = await catalogueItemNames(tx, session.user.tenantId, purchasedItemIds)
      const missingItemIds = unknownItemIds(purchasedItemIds, itemNames)
      if (missingItemIds.length > 0) {
        return { error: NextResponse.json({ error: 'Item not found' }, { status: 400 }) }
      }

      // Station 1.8: the branch of this invoice is the branch of the stock
      // location that receives the goods. The resolver locks that stock
      // location FOR SHARE, so it cannot move between this decision and the
      // insert below.
      const purchaseBranchId = await branchOfWarehouse(
        tx,
        session.user.tenantId,
        warehouseId
      )

      if (costCenterId) {
        const [center] = await tx.select().from(costCenters).where(and(eq(costCenters.tenantId, session.user.tenantId),
          eq(costCenters.id, costCenterId)))
        check(center)
      }

      // Create purchase invoice
      // Station 1.9, K6: the invoice lands in the branch of the receiving
      // stock location, so that branch has to be inside the scope of the person.
      // Station 1.9b, B15: the check runs before the counter is written, so a
      // refused request consumes no number.
      requireBranchAccess(scopeOf(session), purchaseBranchId)

      // Generate purchase number from daily counter
      const purchaseNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PI', new Date())

      const snapshots = await selections(tx, client, session.user.tenantId, parsed.data, items ?? [])
      const subtotal = sumMoney((items ?? []).map(item => mulMoney(item.unitPrice, item.quantity, currency)), currency)
      const taxAmount = sumMoney((items ?? []).map(item => item.tax ?? '0'), currency)
      const total = addMoney(subtotal, taxAmount, currency)
      const [newPurchase] = await tx.insert(purchases).values(purchaseInsert({
        tenantId: session.user.tenantId,
        purchaseNo,
        purchaseOrderId: null,
        supplierId,
        warehouseId,
        // Station 1.8: the branch of the receiving stock location.
        branchId: purchaseBranchId,
        supplierInvoiceNo: supplierInvoiceNo || null,
        supplierBillDate: supplierBillDate || null,
        paymentTerm: effectivePaymentTerm,
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
        paidAmount: '0',
        status: 'draft',
        notes: notes || null,
        costCenterId: costCenterId || null,
        createdBy: session.user.id,
      })).returning()

      // Note: Supplier balance is NOT updated on draft creation.
      // It will be updated when the purchase is submitted (draft â†’ pending).

      // Add items if provided
      let finalTotal = total
      if (items && items.length > 0) {
        const purchaseItemsData = items.map((item, index) => {
          const itemTotal = mulMoney(toAmountText(item.unitPrice), item.quantity, currency)
          const itemTax = moneyText(item.tax ?? '0', currency)

          return {
            tenantId: session.user.tenantId,
            purchaseId: newPurchase.id,
            itemId: item.itemId || null,
            itemName: item.itemId ? catalogueNameOf(itemNames, item.itemId) ?? item.itemName : item.itemName,
            quantity: item.quantity.toString(),
            ...snapshots[index],
            unitPrice: toDbAmount(toAmountText(item.unitPrice), currency, { integerDigits: 11 }),
            tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
            total: toDbAmount(addMoney(itemTotal, itemTax, currency), currency, { integerDigits: 11 }),
          }
        })

        await tx.insert(purchaseItems).values(purchaseItemsData)

        // Dual mode: try template-based tax recalculation
        const lineItems = items.map(item => ({
          itemId: item.itemId || null,
          lineTotal: mulMoney(toAmountText(item.unitPrice), item.quantity, currency),
        }))
        const taxResult = await draftTax(tx, session.user.tenantId, lineItems, items)

        if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
          // Template configured — use computed values
          finalTotal = moneyText(taxResult.total, currency)
          const [priced] = await tx.update(purchases)
            .set({
              subtotal: toDbAmount(moneyText(taxResult.subtotal, currency), currency, { integerDigits: 11 }),
              taxAmount: toDbAmount(moneyText(taxResult.totalTax, currency), currency, { integerDigits: 11 }),
              taxBreakdown: taxResult.taxBreakdown,
              total: toDbAmount(finalTotal, currency, { integerDigits: 11 }),
            })
            .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, newPurchase.id))).returning()
          Object.assign(newPurchase, priced)
        }
      }

      assertAmount(parsed.data.total, finalTotal, currency)
      return { data: newPurchase, tenantId: session.user.tenantId, total: Number(finalTotal) }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    // Broadcast the changes to connected clients
    logAndBroadcast(result.tenantId, 'purchase', 'created', result.data.id, { branchIds: [result.data.branchId] })

    // Integrity audit (fire-and-forget)
    auditPurchaseIntegrity(result.data.id, result.tenantId)

    // AI: Purchase anomaly detection (fire-and-forget)
    if (items && items.length > 0) {
      checkPurchaseAnomalies(COMPANY_SCOPE, result.tenantId, {
        id: result.data.id,
        purchaseNo: result.data.purchaseNo,
        total: result.total,
        items: items.map(item => ({
          itemName: item.itemName,
          unitPrice: Number(item.unitPrice),
          quantity: Number(item.quantity),
        })),
      })
    }

    return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/purchases', error)
    return NextResponse.json(
      { error: 'Failed to create purchase invoice' },
      { status: 500 }
    )
  }
}
