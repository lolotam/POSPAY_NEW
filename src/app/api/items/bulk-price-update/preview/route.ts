import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { itemUnits, items, unitsOfMeasure } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { formatConversionFactor, parseConversionFactor } from '@/lib/uom/decimal'
import { resolveUnitPrice } from '@/lib/uom/money'
import { validateBody } from '@/lib/validation/helpers'
import { bulkPriceUpdatePreviewSchema } from '@/lib/validation/schemas/items'
import { parseMoneyInput } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST - Preview bulk price updates (shows current vs new prices)
export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db): Promise<{ error: NextResponse } | { data: unknown[] }> => {
      // Station 1.9b: the prices of the items are the pricing of the whole
      // company, so the screen is a company screen: a scoped person is refused
      // before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, bulkPriceUpdatePreviewSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'manageItems')
      if (permError) return { error: permError }

      // The currency of the tenant decides the number of decimals of every price below.
    const tenantId = session.user.tenantId
    const currency = await getTenantCurrency(db, tenantId)

    const itemIds = body.updates.map(u => u.itemId)
    const currentItems = await db.select({
      id: items.id,
      name: items.name,
      sku: items.sku,
      costPrice: items.costPrice,
      sellingPrice: items.sellingPrice,
    })
      .from(items)
      .where(and(inArray(items.id, itemIds), eq(items.tenantId, tenantId)))

    const itemMap = new Map(currentItems.map(i => [i.id, i]))

    const activeMappings = itemIds.length === 0
      ? []
      : await db
        .select({
          id: itemUnits.id,
          itemId: itemUnits.itemId,
          unitId: itemUnits.unitId,
          conversionFactor: itemUnits.conversionFactor,
          sellingPrice: itemUnits.sellingPrice,
          unitCode: unitsOfMeasure.code,
        })
        .from(itemUnits)
        .innerJoin(
          unitsOfMeasure,
          and(
            eq(unitsOfMeasure.tenantId, itemUnits.tenantId),
            eq(unitsOfMeasure.id, itemUnits.unitId),
          ),
        )
        .where(and(
          eq(itemUnits.tenantId, tenantId),
          inArray(itemUnits.itemId, itemIds),
          eq(itemUnits.isActive, true),
          eq(unitsOfMeasure.isActive, true),
        ))
        .orderBy(itemUnits.isBase, itemUnits.id)

    const mappingsByItem = new Map<string, typeof activeMappings>()
    for (const mapping of activeMappings) {
      const list = mappingsByItem.get(mapping.itemId) ?? []
      list.push(mapping)
      mappingsByItem.set(mapping.itemId, list)
    }

    const preview = body.updates.map(update => {
      const current = itemMap.get(update.itemId)
      if (!current) return { itemId: update.itemId, error: 'Not found' }

      // The prices are shown as the decimal text of the currency, so a KWD price keeps
      // its third decimal and a SAR price keeps its two.
      const newCostPrice = update.costPrice !== undefined
        ? parseMoneyInput(toAmountText(update.costPrice), currency)
        : null
      const newSellingPrice = update.sellingPrice !== undefined
        ? parseMoneyInput(toAmountText(update.sellingPrice), currency)
        : null

      if (newCostPrice && !newCostPrice.ok) {
        return { itemId: update.itemId, error: `Cost price is not valid for ${currency}: ${newCostPrice.reason}` }
      }
      if (newSellingPrice && !newSellingPrice.ok) {
        return { itemId: update.itemId, error: `Selling price is not valid for ${currency}: ${newSellingPrice.reason}` }
      }

      const basePriceText = newSellingPrice && newSellingPrice.ok
        ? newSellingPrice.value
        : moneyText(current.sellingPrice, currency)
      const unitPrices = (mappingsByItem.get(update.itemId) ?? []).map((mapping) => {
        const factor = parseConversionFactor(mapping.conversionFactor)
        const explicitPrice = mapping.sellingPrice === null
          ? null
          : moneyText(mapping.sellingPrice, currency)
        const price = resolveUnitPrice({
          baseUnitPrice: basePriceText,
          explicitUnitPrice: explicitPrice,
          currency,
          factor,
        })
        return {
          itemUnitId: mapping.id,
          unitId: mapping.unitId,
          unitCode: mapping.unitCode,
          conversionFactor: formatConversionFactor(factor),
          sellingPrice: explicitPrice,
          effectiveSellingPrice: price.unitPrice,
          priceSource: price.source,
        }
      })

      return {
        itemId: update.itemId,
        name: current.name,
        sku: current.sku,
        currentCostPrice: current.costPrice,
        newCostPrice: newCostPrice ? newCostPrice.value : current.costPrice,
        costPriceChanged: newCostPrice !== null && newCostPrice.value !== moneyText(current.costPrice, currency),
        currentSellingPrice: current.sellingPrice,
        newSellingPrice: newSellingPrice ? newSellingPrice.value : current.sellingPrice,
        sellingPriceChanged: newSellingPrice !== null && newSellingPrice.value !== moneyText(current.sellingPrice, currency),
        unitPrices,
      }
    })

    return { data: preview }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
