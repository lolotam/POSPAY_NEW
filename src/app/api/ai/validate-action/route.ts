import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { purchaseItems, items, tenants } from '@/lib/db/schema'
import { eq, and, isNotNull, inArray, sql } from 'drizzle-orm'
import {
  validateSaleWarnings,
  validateReturnWarnings,
  validatePurchaseWarnings,
  validateStockWarnings,
  validatePriceChangeWarnings,
  validatePaymentWarnings,
  type SmartWarning,
} from '@/lib/ai/smart-warnings'
import { validateBody } from '@/lib/validation/helpers'
import { validateActionSchema } from '@/lib/validation/schemas/ai'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function POST(request: NextRequest) {
  try {

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the AI validation screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))
      const parsed = await validateBody(request, validateActionSchema)
      if (!parsed.success) return parsed.response
      const { action, locale } = parsed.data
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = parsed.data.data as any

      let warnings: SmartWarning[] = []

      // The amounts in the warnings are tenant money, so they carry the tenant's currency.
      const [tenant] = await db
        .select({ currency: tenants.currency })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .limit(1)
      const currency = tenant?.currency || DEFAULT_CURRENCY_CODE

      switch (action) {
        case 'sale':
          warnings = validateSaleWarnings(data, currency, locale)
          break

        case 'return':
          warnings = validateReturnWarnings(data, currency, locale)
          break

        case 'purchase': {
          // Enrich items with historical pricing
          const itemIds = (data.items || [])
            .map((i: { itemId?: string }) => i.itemId)
            .filter(Boolean) as string[]

          let priceMap: Record<string, { lastPrice: number; avgPrice: number }> = {}
          if (itemIds.length > 0) {
            const priceData = await db
              .select({
                itemId: purchaseItems.itemId,
                lastPrice: sql<number>`(
                  SELECT CAST(pi2.unit_price AS float)
                  FROM purchase_items pi2
                  WHERE pi2.item_id = ${purchaseItems.itemId}
                    AND pi2.tenant_id = ${purchaseItems.tenantId}
                  ORDER BY pi2.id DESC LIMIT 1
                )`,
                avgPrice: sql<number>`AVG(CAST(${purchaseItems.unitPrice} AS float))`,
              })
              .from(purchaseItems)
              .where(
                and(
                  isNotNull(purchaseItems.itemId),
                  inArray(purchaseItems.itemId, itemIds)
                )
              )
              .groupBy(purchaseItems.itemId, purchaseItems.tenantId)

            priceMap = Object.fromEntries(
              priceData
                .filter(p => p.itemId)
                .map(p => [p.itemId!, { lastPrice: p.lastPrice, avgPrice: p.avgPrice }])
            )
          }

          const enrichedItems = (data.items || []).map((item: {
            itemId?: string
            itemName: string
            quantity: number
            unitPrice: number
          }) => ({
            ...item,
            lastPurchasePrice: item.itemId ? priceMap[item.itemId]?.lastPrice : undefined,
            averagePurchasePrice: item.itemId ? priceMap[item.itemId]?.avgPrice : undefined,
          }))

          warnings = validatePurchaseWarnings({ ...data, items: enrichedItems }, currency, locale)
          break
        }

        case 'stock_adjustment':
          warnings = validateStockWarnings(data)
          break

        case 'price_change': {
          // Fetch current item prices
          if (data.itemId) {
            const [currentItem] = await db
              .select({
                sellingPrice: items.sellingPrice,
                costPrice: items.costPrice,
                name: items.name,
              })
              .from(items)
              .where(eq(items.id, data.itemId))
              .limit(1)

            if (currentItem) {
              warnings = validatePriceChangeWarnings({
                itemName: data.itemName || currentItem.name,
                oldSellingPrice: parseFloat(currentItem.sellingPrice || '0'),
                newSellingPrice: parseFloat(data.newSellingPrice || '0'),
                oldCostPrice: parseFloat(currentItem.costPrice || '0'),
                newCostPrice: parseFloat(data.newCostPrice || '0'),
              }, currency, locale)
            }
          }
          break
        }

        case 'payment':
          warnings = validatePaymentWarnings(data, currency, locale)
          break

        default:
          return { error: `Unknown action: ${action}`, status: 400 }
      }

      return { warnings, timestamp: new Date().toISOString() }
    })

    if (result instanceof NextResponse) return result
    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if ('error' in result && 'status' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status as number })
    }

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
