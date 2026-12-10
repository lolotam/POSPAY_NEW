import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { items } from '@/lib/db/schema'
import { inArray } from 'drizzle-orm'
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
    const result = await withAuthTenant(async (session, db) => {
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
    const currency = await getTenantCurrency(db, session.user.tenantId)

    const itemIds = body.updates.map(u => u.itemId)
    const currentItems = await db.select({
      id: items.id,
      name: items.name,
      sku: items.sku,
      costPrice: items.costPrice,
      sellingPrice: items.sellingPrice,
    })
      .from(items)
      .where(inArray(items.id, itemIds))

    const itemMap = new Map(currentItems.map(i => [i.id, i]))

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
