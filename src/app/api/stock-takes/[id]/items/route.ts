import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { stockTakes, stockTakeItems, items, warehouses } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateStockTakeItemsSchema } from '@/lib/validation/schemas/stock'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, formatMoneyPlain, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'

// PUT - Bulk update counted quantities
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const parsed = await validateBody(request, updateStockTakeItemsSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    const result = await withAuthTenantTransaction(async (session, tx) => {
      const permError = requirePermission(session, 'manageInventory')
      if (permError) return { error: permError }

      // The currency of the tenant decides the number of decimals of every value below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      const [stockTake] = await tx.select()
        .from(stockTakes)
        .where(eq(stockTakes.id, id))
        .for('update')

      if (!stockTake) return { error: NextResponse.json({ error: 'Stock take not found' }, { status: 404 }) }

      // Station 1.9b: a scoped person may count only in the stock locations of
      // their own branches.
      const [countWarehouse] = await tx.select({ branchId: warehouses.branchId })
        .from(warehouses)
        .where(and(eq(warehouses.id, stockTake.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))
        .limit(1)
      requireBranchAccess(scopeOf(session), countWarehouse?.branchId ?? null)

      if (!['draft', 'in_progress'].includes(stockTake.status)) {
        return { error: NextResponse.json({ error: 'Can only update counts on draft or in-progress stock takes' }, { status: 400 }) }
      }

      let countedCount = 0
      let varianceCount = 0
      // The total variance value is money: it is summed exactly at the currency's decimals.
      const varianceValues: string[] = []

      for (const update of body.items) {
        const [item] = await tx.select()
          .from(stockTakeItems)
          .where(eq(stockTakeItems.id, update.itemId))

        if (!item || item.stockTakeId !== id) continue

        const expectedQty = parseFloat(item.expectedQuantity)
        const countedQty = update.countedQuantity
        const variance = countedQty - expectedQty

        // Use stored costPrice; if 0, look up current cost from items table
        let costPrice = parseFloat(item.costPrice || '0')
        if (costPrice === 0) {
          const [source] = await tx.select({
            cost: sql<string>`CASE WHEN COALESCE(${items.costPrice}, 0) > 0 THEN ${items.costPrice} ELSE COALESCE(${items.valuationRate}, 0) END`,
          }).from(items).where(eq(items.id, item.itemId))
          if (source) costPrice = parseFloat(source.cost || '0')
        }

        // The variance value is money: the quantity difference times the unit cost,
        // rounded once at the currency's decimals.
        const varianceValue = mulMoney(variance, moneyText(costPrice, currency), currency)

        await tx.update(stockTakeItems)
          .set({
            countedQuantity: countedQty.toString(),
            variance: variance.toString(),
            varianceValue: toDbAmount(varianceValue, currency, { integerDigits: 11 }),
            costPrice: toDbAmount(costPrice, currency, { integerDigits: 11 }),
            countedBy: session.user.id,
            countedAt: new Date(),
            notes: update.notes || item.notes,
          })
          .where(eq(stockTakeItems.id, update.itemId))
      }

      // Recalculate summary from all items
      const allItems = await tx.select()
        .from(stockTakeItems)
        .where(eq(stockTakeItems.stockTakeId, id))

      for (const item of allItems) {
        if (item.countedQuantity !== null) {
          countedCount++
          const v = parseFloat(item.variance || '0')
          if (v !== 0) varianceCount++
          varianceValues.push(moneyText(item.varianceValue || '0', currency))
        }
      }

      const totalVarianceValue = sumMoney(varianceValues, currency)

      await tx.update(stockTakes)
        .set({
          itemsCounted: countedCount,
          varianceCount,
          totalVarianceValue: toDbAmount(totalVarianceValue, currency, { integerDigits: 11 }),
          updatedAt: new Date(),
        })
        .where(eq(stockTakes.id, id))

      logAndBroadcast(session.user.tenantId, 'stock-take', 'updated', id)
      return { data: { success: true, itemsCounted: countedCount, varianceCount, totalVarianceValue: formatMoneyPlain(totalVarianceValue, currency) } }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if ('error' in result) return result.error
    return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // A value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    throw error
  }
}
