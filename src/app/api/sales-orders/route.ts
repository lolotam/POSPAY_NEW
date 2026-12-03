import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { salesOrders, salesOrderItems, customers, warehouses, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, asc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { salesOrdersListSchema, createSalesOrderSchema } from '@/lib/validation/schemas/sales'
import { addMoney, mulMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET all sales orders for the tenant (with pagination support)
export async function GET(request: NextRequest) {
  try {
    const parsed = validateSearchParams(request, salesOrdersListSchema)
    if (!parsed.success) return parsed.response

    const { all, page, pageSize, search, status, customerId: filterCustomerId, warehouseId: filterWarehouseId, sortBy, sortOrder: sortOrderParam } = parsed.data

    const result = await withAuthTenant(async (session, db) => {
      // Build where conditions - RLS handles tenant filtering
      const conditions: ReturnType<typeof eq>[] = []

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(salesOrders.orderNo, `%${escaped}%`),
            ilike(salesOrders.customerName, `%${escaped}%`)
          )!
        )
      }

      if (status) {
        conditions.push(eq(salesOrders.status, status as 'draft' | 'confirmed' | 'partially_fulfilled' | 'fulfilled' | 'cancelled'))
      }

      if (filterCustomerId) {
        conditions.push(eq(salesOrders.customerId, filterCustomerId))
      }

      if (filterWarehouseId) {
        conditions.push(eq(salesOrders.warehouseId, filterWarehouseId))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Build sort order
      const sortFn = sortOrderParam === 'asc' ? asc : desc
      const sortFieldMap: Record<string, typeof salesOrders.createdAt | typeof salesOrders.orderNo | typeof salesOrders.status | typeof salesOrders.total> = {
        createdAt: salesOrders.createdAt,
        orderNo: salesOrders.orderNo,
        status: salesOrders.status,
        total: salesOrders.total,
      }
      const orderByField = sortFieldMap[sortBy] || salesOrders.createdAt
      const orderByClause = sortFn(orderByField)

      // Return all sales orders (for dropdowns)
      if (all) {
        const data = await db
          .select({
            id: salesOrders.id,
            orderNo: salesOrders.orderNo,
            customerId: salesOrders.customerId,
            customerName: salesOrders.customerName,
            warehouseId: salesOrders.warehouseId,
            warehouseName: warehouses.name,
            expectedDeliveryDate: salesOrders.expectedDeliveryDate,
            subtotal: salesOrders.subtotal,
            discountAmount: salesOrders.discountAmount,
            taxAmount: salesOrders.taxAmount,
            total: salesOrders.total,
            status: salesOrders.status,
            notes: salesOrders.notes,
            createdBy: salesOrders.createdBy,
            createdByName: users.fullName,
            cancellationReason: salesOrders.cancellationReason,
            cancelledAt: salesOrders.cancelledAt,
            confirmedAt: salesOrders.confirmedAt,
            createdAt: salesOrders.createdAt,
            updatedAt: salesOrders.updatedAt,
          })
          .from(salesOrders)
          .leftJoin(warehouses, eq(salesOrders.warehouseId, warehouses.id))
          .leftJoin(users, eq(salesOrders.createdBy, users.id))
          .where(whereClause)
          .orderBy(orderByClause)
          .limit(1000)

        return { data, isAll: true }
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(salesOrders)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results
      const data = await db
        .select({
          id: salesOrders.id,
          orderNo: salesOrders.orderNo,
          customerId: salesOrders.customerId,
          customerName: salesOrders.customerName,
          warehouseId: salesOrders.warehouseId,
          warehouseName: warehouses.name,
          expectedDeliveryDate: salesOrders.expectedDeliveryDate,
          subtotal: salesOrders.subtotal,
          discountAmount: salesOrders.discountAmount,
          taxAmount: salesOrders.taxAmount,
          total: salesOrders.total,
          status: salesOrders.status,
          notes: salesOrders.notes,
          createdBy: salesOrders.createdBy,
          createdByName: users.fullName,
          cancellationReason: salesOrders.cancellationReason,
          cancelledAt: salesOrders.cancelledAt,
          confirmedAt: salesOrders.confirmedAt,
          createdAt: salesOrders.createdAt,
          updatedAt: salesOrders.updatedAt,
        })
        .from(salesOrders)
        .leftJoin(warehouses, eq(salesOrders.warehouseId, warehouses.id))
        .leftJoin(users, eq(salesOrders.createdBy, users.id))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset(offset)

      return { data, pagination: { page, pageSize, total, totalPages } }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if ('isAll' in result && result.isAll) {
      return NextResponse.json(result.data)
    }
    return NextResponse.json({ data: result.data, pagination: result.pagination })
  } catch (error) {
    logError('api/sales-orders', error)
    return NextResponse.json(
      { error: 'Failed to fetch sales orders' },
      { status: 500 }
    )
  }
}

// POST create new sales order
export async function POST(request: NextRequest) {
  const parsed = await validateBody(request, createSalesOrderSchema)
  if (!parsed.success) return parsed.response

  const { customerId, customerName, vehicleId, vehiclePlate, vehicleDescription, warehouseId, expectedDeliveryDate, deliveryAddress, notes, items } = parsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'createSales')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return { error: quotaError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Validate warehouse exists (RLS filters by tenant)
    const [warehouse] = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(eq(warehouses.id, warehouseId))

    if (!warehouse) {
      return { error: NextResponse.json({ error: 'Warehouse not found' }, { status: 404 }) }
    }

    // Validate customer if provided
    if (customerId) {
      const [customer] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.id, customerId))

      if (!customer) {
        return { error: NextResponse.json({ error: 'Customer not found' }, { status: 404 }) }
      }
    }

    // Generate order number with lock
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const orderNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.salesOrder, `SO-${dateStr}-`)

    // Create sales order
    const [newOrder] = await tx.insert(salesOrders).values({
      tenantId: session.user.tenantId,
      orderNo,
      customerId: customerId || null,
      customerName: customerName || null,
      vehicleId: vehicleId || null,
      vehiclePlate: vehiclePlate || null,
      vehicleDescription: vehicleDescription || null,
      warehouseId,
      expectedDeliveryDate: expectedDeliveryDate || null,
      deliveryAddress: deliveryAddress || null,
      notes: notes || null,
      status: 'draft',
      createdBy: session.user.id,
    }).returning()

    // Add items if provided
    if (items && items.length > 0) {
      const lineSubtotals: string[] = []
      const itemDiscounts: string[] = []
      const itemTaxes: string[] = []

      const orderItems = items.map((item) => {
        const unitPriceText = toAmountText(item.unitPrice)
        const itemSubtotal = mulMoney(unitPriceText, item.quantity, currency)
        const itemDiscount = roundMoney(toAmountText(Math.max(0, item.discount || 0)), currency)
        const itemTaxAmount = roundMoney(toAmountText(Math.max(0, item.taxAmount || item.tax || 0)), currency)
        lineSubtotals.push(itemSubtotal)
        itemDiscounts.push(itemDiscount)
        itemTaxes.push(itemTaxAmount)
        const itemTotal = addMoney(subMoney(itemSubtotal, itemDiscount, currency), itemTaxAmount, currency)

        return {
          tenantId: session.user.tenantId,
          salesOrderId: newOrder.id,
          itemId: item.itemId || null,
          itemName: item.itemName,
          quantity: item.quantity.toString(),
          unitPrice: toDbAmount(unitPriceText, currency, { integerDigits: 11 }),
          discount: toDbAmount(itemDiscount, currency, { integerDigits: 11 }),
          discountType: item.discountType || null,
          tax: toDbAmount(toAmountText(item.tax || 0), currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
          taxRate: (item.taxRate || 0).toString(),
          total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
        }
      })

      await tx.insert(salesOrderItems).values(orderItems)

      // Dual mode: try template-based tax recalculation
      const lineItems = items.map(item => ({
        itemId: item.itemId || null,
        lineTotal: mulMoney(toAmountText(item.unitPrice), item.quantity, currency),
      }))
      const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })

      const totalDiscount = sumMoney(itemDiscounts, currency)

      if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
        // Template configured — use computed values
        const taxSubtotal = moneyText(taxResult.subtotal, currency)
        const taxTotal = moneyText(taxResult.totalTax, currency)
        const grandTotal = addMoney(subMoney(taxSubtotal, totalDiscount, currency), taxTotal, currency)
        await tx.update(salesOrders)
          .set({
            subtotal: toDbAmount(taxSubtotal, currency, { integerDigits: 11 }),
            discountAmount: toDbAmount(totalDiscount, currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(taxTotal, currency, { integerDigits: 11 }),
            taxBreakdown: toTaxBreakdownJson(taxResult.taxBreakdown),
            total: toDbAmount(grandTotal, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(eq(salesOrders.id, newOrder.id))
      } else {
        // No template — use manual flat tax
        const subtotal = sumMoney(lineSubtotals, currency)
        const totalTax = sumMoney(itemTaxes, currency)
        const grandTotal = addMoney(subMoney(subtotal, totalDiscount, currency), totalTax, currency)

        await tx.update(salesOrders)
          .set({
            subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
            discountAmount: toDbAmount(totalDiscount, currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(totalTax, currency, { integerDigits: 11 }),
            total: toDbAmount(grandTotal, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(eq(salesOrders.id, newOrder.id))
      }
    }

    logAndBroadcast(session.user.tenantId, 'sales-order', 'created', newOrder.id)

    return { data: newOrder }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
