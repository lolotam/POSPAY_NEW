import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouseStock, warehouses, items, itemUnits, unitsOfMeasure } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { exactDecimalToString, formatQuantityIncrement, parseQuantityIncrement } from '@/lib/uom/decimal'
import { parseBaseQuantityText } from '@/lib/uom/quantity'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'

// GET warehouse stock details for a specific item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageInventory')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const tenantId = session.user.tenantId

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify item exists (tenant and RLS scope)
      const item = await db.query.items.findFirst({
        where: and(eq(items.id, id), eq(items.tenantId, tenantId)),
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person sees the stock of the stock locations
      // of their own branches only. The helper holds the rule, so it is
      // never written by hand here.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const visibleWarehouses = () => db
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.tenantId, tenantId), scoped))

      // Get all visible warehouses of the tenant
      const allWarehouses = await db.query.warehouses.findMany({
        where: and(
          eq(warehouses.tenantId, tenantId),
          eq(warehouses.isActive, true),
          scoped ? inArray(warehouses.id, visibleWarehouses()) : undefined
        ),
        orderBy: (warehouses, { asc }) => [asc(warehouses.name)],
      })

      // Get stock entries for this item in the visible warehouses
      const stockEntries = await db.query.warehouseStock.findMany({
        where: and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.itemId, id),
          scoped ? inArray(warehouseStock.warehouseId, visibleWarehouses()) : undefined
        ),
      })

      // Quantities are stored in the base unit; expose it with the stock details.
      const baseRows = await db
        .select({
          itemUnitId: itemUnits.id,
          unitId: itemUnits.unitId,
          code: unitsOfMeasure.code,
          nameEn: unitsOfMeasure.nameEn,
          nameAr: unitsOfMeasure.nameAr,
          quantityIncrement: itemUnits.quantityIncrement,
        })
        .from(itemUnits)
        .innerJoin(
          unitsOfMeasure,
          and(
            eq(unitsOfMeasure.tenantId, itemUnits.tenantId),
            eq(unitsOfMeasure.tenantId, tenantId),
            eq(unitsOfMeasure.id, itemUnits.unitId),
          ),
        )
        .where(and(
          eq(itemUnits.tenantId, tenantId),
          eq(itemUnits.itemId, id),
          eq(itemUnits.isBase, true),
          eq(itemUnits.isActive, true),
          eq(unitsOfMeasure.isActive, true),
        ))
        .limit(1)
      const baseRow = baseRows[0]
      const baseUnit = baseRow
        ? {
            itemUnitId: baseRow.itemUnitId,
            unitId: baseRow.unitId,
            code: baseRow.code,
            nameEn: baseRow.nameEn,
            nameAr: baseRow.nameAr,
            quantityIncrement: formatQuantityIncrement(parseQuantityIncrement(baseRow.quantityIncrement)),
          }
        : null

      // Create a map of stock by warehouse
      const stockByWarehouse = new Map(
        stockEntries.map(s => [s.warehouseId, s])
      )

      // Build response with all warehouses, including those with no stock
      const warehouseStockDetails = allWarehouses.map(warehouse => {
        const stock = stockByWarehouse.get(warehouse.id)
        return {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          warehouseCode: warehouse.code,
          isDefault: warehouse.isDefault,
          currentStock: stock?.currentStock || '0',
          minStock: stock?.minStock || '0',
          binLocation: stock?.binLocation || null,
          lastUpdated: stock?.updatedAt || null,
        }
      })

      // Calculate totals
      const totalStock = stockEntries.reduce(
        (sum, s) => sum + parseBaseQuantityText(s.currentStock).mills,
        BigInt(0)
      )

      return NextResponse.json({
        item: {
          id: item.id,
          name: item.name,
          sku: item.sku,
          unit: item.unit,
          trackStock: item.trackStock,
          requiresWholeQuantity: Boolean(item.requiresWholeQuantity || item.trackSerialNumbers),
          baseUnitCode: baseUnit ? baseUnit.code : item.unit,
        },
        baseUnit,
        totalStock: exactDecimalToString({ coefficient: totalStock, scale: 3 }),
        warehouses: warehouseStockDetails,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/items/[id]/warehouse-stock', error)
    return NextResponse.json({ error: 'Failed to fetch warehouse stock' }, { status: 500 })
  }
}
