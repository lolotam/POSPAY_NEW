import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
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
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { purchasesListSchema, createPurchaseSchema } from '@/lib/validation/schemas/purchases'
import { addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { branchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { purchaseInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, COMPANY_SCOPE, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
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
      const conditions: ReturnType<typeof eq>[] = []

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

      if (status) {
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
        .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
        .leftJoin(warehouses, eq(purchases.warehouseId, warehouses.id))
        .leftJoin(users, eq(purchases.createdBy, users.id))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(1000)

      return { data, isAll: true }
      }

    // Get total count
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchases)
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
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
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .leftJoin(warehouses, eq(purchases.warehouseId, warehouses.id))
      .leftJoin(users, eq(purchases.createdBy, users.id))
      .leftJoin(purchaseOrders, eq(purchases.purchaseOrderId, purchaseOrders.id))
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

  const parsed = await validateBody(request, createPurchaseSchema)
  if (!parsed.success) return parsed.response
  const { supplierId, warehouseId, purchaseOrderId, supplierInvoiceNo, supplierBillDate, paymentTerm, notes, costCenterId, items } = parsed.data

  const effectivePaymentTerm = paymentTerm || 'cash'

  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Issue #94: Verify permission to manage purchases
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Calculate totals from items
      const lineTotals: string[] = []
      const taxAmounts: string[] = []

      if (items && items.length > 0) {
        items.forEach((item) => {
          lineTotals.push(mulMoney(toAmountText(item.unitPrice), item.quantity, currency))
          taxAmounts.push(moneyText(Math.max(0, item.tax || 0), currency))
        })
      }

      const subtotal = sumMoney(lineTotals, currency)
      const taxAmount = sumMoney(taxAmounts, currency)
      const total = addMoney(subtotal, taxAmount, currency)

      // Validate supplier exists (RLS filters by tenant)
      const [supplier] = await tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))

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

      // Station 1.8 (K5): an invoice that names a purchase order has to sit
      // on the same branch as that order. Two different branches are a
      // conflict, not a silent re-stamp of the invoice.
      if (purchaseOrderId) {
        const [linkedOrder] = await tx
          .select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
          .from(purchaseOrders)
          .where(and(
            eq(purchaseOrders.id, purchaseOrderId),
            eq(purchaseOrders.tenantId, session.user.tenantId)
          ))
          .for('share')

        if (!linkedOrder) {
          return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
        }

        assertStampsAgree(
          purchaseBranchId,
          linkedOrder.branchId,
          'The purchase order of this invoice belongs to another branch than the stock location that receives the goods.'
        )
      }

      // Create purchase invoice
      // Station 1.9, K6: the invoice lands in the branch of the receiving
      // stock location, so that branch has to be inside the scope of the person.
      // Station 1.9b, B15: the check runs before the counter is written, so a
      // refused request consumes no number.
      requireBranchAccess(scopeOf(session), purchaseBranchId)

      // Generate purchase number from daily counter
      const purchaseNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PI', new Date())

      const [newPurchase] = await tx.insert(purchases).values(purchaseInsert({
        tenantId: session.user.tenantId,
        purchaseNo,
        purchaseOrderId: purchaseOrderId || null,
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
        const purchaseItemsData = items.map((item) => {
          const itemTotal = mulMoney(toAmountText(item.unitPrice), item.quantity, currency)
          const itemTax = moneyText(Math.max(0, item.tax || 0), currency)

          return {
            tenantId: session.user.tenantId,
            purchaseId: newPurchase.id,
            itemId: item.itemId || null,
            itemName: item.itemId ? catalogueNameOf(itemNames, item.itemId) ?? item.itemName : item.itemName,
            quantity: item.quantity.toString(),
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
        const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'purchase' })

        if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
          // Template configured — use computed values
          finalTotal = moneyText(taxResult.total, currency)
          await tx.update(purchases)
            .set({
              subtotal: toDbAmount(moneyText(taxResult.subtotal, currency), currency, { integerDigits: 11 }),
              taxAmount: toDbAmount(moneyText(taxResult.totalTax, currency), currency, { integerDigits: 11 }),
              taxBreakdown: toTaxBreakdownJson(taxResult.taxBreakdown),
              total: toDbAmount(finalTotal, currency, { integerDigits: 11 }),
            })
            .where(eq(purchases.id, newPurchase.id))
        }
      }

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
          unitPrice: item.unitPrice,
          quantity: item.quantity,
        })),
      })
    }

    return NextResponse.json(result.data)
  } catch (error) {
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
