import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { items } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { bulkPriceUpdateSchema } from '@/lib/validation/schemas/items'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST - Apply bulk price updates
export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b: the prices of the items are the pricing of the whole
      // company, so the screen is a company screen: a scoped person is refused
      // before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, bulkPriceUpdateSchema)
      if (!parsed.success) return { error: parsed.response }
      const { updates } = parsed.data

      const permError = requirePermission(session, 'manageItems')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the number of decimals of every price below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // The currency is known now, so the prices are checked against it before any
    // statement runs: a third decimal is refused for a two-decimal currency.
    const checkedUpdates: Array<{
      itemId: string
      costPrice?: string
      sellingPrice?: string
    }> = []

    for (const update of updates) {
      let costPrice: string | undefined
      let sellingPrice: string | undefined

      if (update.costPrice !== undefined) {
        const parsed = parseMoneyInput(toAmountText(update.costPrice), currency)
        if (!parsed.ok) {
          return { error: NextResponse.json(
            { error: `Cost price of item ${update.itemId} is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          ) }
        }
        costPrice = parsed.value
      }

      if (update.sellingPrice !== undefined) {
        const parsed = parseMoneyInput(toAmountText(update.sellingPrice), currency)
        if (!parsed.ok) {
          return { error: NextResponse.json(
            { error: `Selling price of item ${update.itemId} is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          ) }
        }
        sellingPrice = parsed.value
      }

      checkedUpdates.push({ itemId: update.itemId, costPrice, sellingPrice })
    }

    let updated = 0
    const errors: string[] = []

    for (const update of checkedUpdates) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const changes: Record<string, any> = { updatedAt: new Date() }

        if (update.costPrice !== undefined) {
          changes.costPrice = toDbAmount(update.costPrice, currency, { integerDigits: 11 })
        }

        if (update.sellingPrice !== undefined) {
          changes.sellingPrice = toDbAmount(update.sellingPrice, currency, { integerDigits: 11 })
        }

        const [updatedItem] = await tx.update(items)
          .set(changes)
          .where(eq(items.id, update.itemId))
          .returning({ id: items.id })

        if (updatedItem) {
          updated++
          logAndBroadcast(session.user.tenantId, 'item', 'updated', updatedItem.id)
        } else {
          errors.push(`Item ${update.itemId}: not found`)
        }
      } catch (error) {
        // A price that does not fit the money column is reported with its reason.
        errors.push(
          error instanceof MoneyScaleError || error instanceof MoneyRangeError
            ? `Item ${update.itemId}: ${error.message}`
            : `Item ${update.itemId}: update failed`,
        )
      }
    }

    return { data: { updated, total: updates.length, errors } }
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
