import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { workOrderParts, items, insuranceEstimateItems, warehouseStock, heldSales, workOrders, insuranceEstimates, warehouses } from '@/lib/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { isWorkOrderReservingStatus } from '@/lib/sales/stock-reservations'
import { uomError } from '@/lib/uom/errors'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'
import { uomErrorResponse } from '@/lib/uom/http'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'

// GET reservations for a specific item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: itemId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Get item details (RLS scopes to tenant)
      const item = await db.query.items.findFirst({
        where: eq(items.id, itemId),
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person sees the reservations of their own
      // branches only: the work orders and the holds of their branches, and
      // the estimates of the stock locations of their branches. The helpers
      // hold the rules, so they are never written by hand here.
      const scope = scopeOf(session)

      const workOrderScope = branchFilter(scope, workOrders.branchId)
      const workOrderPartsWhere = workOrderScope
        ? and(
            eq(workOrderParts.itemId, itemId),
            inArray(
              workOrderParts.workOrderId,
              db.select({ id: workOrders.id }).from(workOrders).where(workOrderScope)
            )
          )
        : eq(workOrderParts.itemId, itemId)

      // 1. Get reservations from active work orders (RLS scopes)
      const workOrderReservations = await db.query.workOrderParts.findMany({
        where: workOrderPartsWhere,
        with: {
          workOrder: {
            with: {
              customer: true,
              vehicle: true,
            },
          },
        },
      })

      let totalReservedMills = BigInt(0)
      const activeWorkOrderReservations = workOrderReservations
        .filter(r => {
          const workOrder = Array.isArray(r.workOrder) ? r.workOrder[0] : r.workOrder
          return isWorkOrderReservingStatus(workOrder?.status)
        })
        .map(r => {
          const workOrder = Array.isArray(r.workOrder) ? r.workOrder[0] : r.workOrder
          const customer = workOrder ? (Array.isArray(workOrder.customer) ? workOrder.customer[0] : workOrder.customer) : null
          const vehicle = workOrder ? (Array.isArray(workOrder.vehicle) ? workOrder.vehicle[0] : workOrder.vehicle) : null
          const quantityMills = parseBaseQuantityText(r.quantity, { allowNegative: false }).mills
          totalReservedMills += quantityMills
          return {
            id: r.id,
            type: 'work_order' as const,
            quantity: Number(quantityMills) / 1000,
            referenceId: r.workOrderId,
            referenceNo: workOrder?.orderNo,
            customer: customer?.name || 'Walk-in',
            vehicle: vehicle
              ? `${vehicle.licensePlate ? `[${vehicle.licensePlate}] ` : ''}${vehicle.year || ''} ${vehicle.make} ${vehicle.model}`.trim()
              : null,
            createdAt: workOrder?.createdAt,
          }
        })

      // 2. Get reservations from non-expired held sales (RLS scopes)
      const heldSalesScope = branchFilter(scope, heldSales.branchId)
      const heldSalesData = await db.query.heldSales.findMany({
        where: and(sql`${heldSales.expiresAt} > NOW()`, heldSalesScope),
        with: {
          customer: true,
        },
      })

      const heldSaleReservations: Array<{
        id: string
        type: 'held_sale'
        quantity: number
        referenceId: string
        referenceNo: string
        customer: string
        vehicle: null
        createdAt: Date | null
      }> = []

      for (const held of heldSalesData) {
        const cartItems = held.cartItems as Array<Record<string, unknown>>
        const customer = Array.isArray(held.customer) ? held.customer[0] : held.customer
        if (!Array.isArray(cartItems)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
        }
        for (const cartItem of cartItems) {
          if (typeof cartItem !== 'object' || cartItem === null || Array.isArray(cartItem)) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
          }
          // The held line matches in the canonical lower-case form of the
          // identifier, so a hold that spells its item in another letter
          // case is still the reservation of this item.
          const heldItemId = cartItem.itemId
          if (typeof heldItemId === 'string' && heldItemId.length > 0 &&
            heldItemId.toLowerCase() === itemId.toLowerCase()) {
            const quantityMills = readHeldLineBaseMills(cartItem)
            totalReservedMills += quantityMills
            heldSaleReservations.push({
              id: `held-${held.id}`,
              type: 'held_sale',
              quantity: Number(quantityMills) / 1000,
              referenceId: held.id,
              referenceNo: held.holdNumber || 'Held Sale',
              customer: customer?.name || 'Walk-in',
              vehicle: null,
              createdAt: held.createdAt,
            })
          }
        }
      }

      // 3. Get reservations from estimates with holdStock enabled (RLS scopes)
      const estimateScope = warehouseBranchFilter(scope, warehouses.branchId)
      const estimateItemsWhere = estimateScope
        ? and(
            eq(insuranceEstimateItems.itemId, itemId),
            inArray(
              insuranceEstimateItems.estimateId,
              db.select({ id: insuranceEstimates.id })
                .from(insuranceEstimates)
                .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
                .where(estimateScope)
            )
          )
        : eq(insuranceEstimateItems.itemId, itemId)

      const estimateReservations = await db.query.insuranceEstimateItems.findMany({
        where: estimateItemsWhere,
        with: {
          estimate: {
            with: {
              customer: true,
              vehicle: true,
            },
          },
        },
      })

      const holdStockEstimateReservations = estimateReservations
        .filter(r => {
          const estimate = Array.isArray(r.estimate) ? r.estimate[0] : r.estimate
          return estimate?.holdStock === true &&
            !['cancelled', 'work_order_created'].includes(estimate?.status || '')
        })
        .map(r => {
          const estimate = Array.isArray(r.estimate) ? r.estimate[0] : r.estimate
          const customer = estimate ? (Array.isArray(estimate.customer) ? estimate.customer[0] : estimate.customer) : null
          const vehicle = estimate ? (Array.isArray(estimate.vehicle) ? estimate.vehicle[0] : estimate.vehicle) : null
          const quantityMills = parseBaseQuantityText(r.quantity || '0', { allowNegative: false }).mills
          totalReservedMills += quantityMills
          return {
            id: r.id,
            type: 'estimate' as const,
            quantity: Number(quantityMills) / 1000,
            referenceId: r.estimateId,
            referenceNo: estimate?.estimateNo || 'Estimate',
            customer: customer?.name || 'Walk-in',
            vehicle: vehicle
              ? `${vehicle.licensePlate ? `[${vehicle.licensePlate}] ` : ''}${vehicle.year || ''} ${vehicle.make} ${vehicle.model}`.trim()
              : null,
            createdAt: estimate?.createdAt,
          }
        })

      // Combine all reservations
      const allReservations = [
        ...activeWorkOrderReservations,
        ...heldSaleReservations,
        ...holdStockEstimateReservations,
      ]

      // Get aggregated stock and persistent reservations from visible warehouses (RLS scopes).
      // Every row is validated by itself (the single-row storage bound) and the
      // sums accumulate as unbounded bigints, so a sum of many rows never fails
      // the bound of one row.
      const stockRows = await db
        .select({
          currentStock: warehouseStock.currentStock,
          reservedStock: warehouseStock.reservedStock,
        })
        .from(warehouseStock)
        .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, session.user.tenantId)))
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.itemId, itemId),
          warehouseBranchFilter(scope, warehouses.branchId)
        ))
      let currentMills = BigInt(0)
      let persistentReservedMills = BigInt(0)
      for (const row of stockRows) {
        currentMills += parseBaseQuantityText(row.currentStock).mills
        persistentReservedMills += parseBaseQuantityText(row.reservedStock || '0', { allowNegative: false }).mills
      }
      const currentStock = stockRows.length > 0 ? formatBaseQuantity(currentMills) : '0'
      totalReservedMills += persistentReservedMills
      const totalReserved = Number(totalReservedMills) / 1000
      const availableMills = currentMills > totalReservedMills
        ? currentMills - totalReservedMills
        : BigInt(0)

      return NextResponse.json({
        item: {
          id: item.id,
          name: item.name,
          currentStock,
        },
        totalReserved,
        // The available stock is a quantity, not money: it is not rounded at the
        // currency's decimals.
        availableStock: Number(availableMills) / 1000,
        reservations: allReservations,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items/[id]/reservations', error)
    return NextResponse.json({ error: 'Failed to fetch reservations' }, { status: 500 })
  }
}
