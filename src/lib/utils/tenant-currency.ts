/**
 * The currency of a tenant.
 *
 * A function that rounds or formats money takes the currency from its caller: the
 * tenant, the account or the row it belongs to. This helper resolves it from the
 * tenant row, so a route never has to guess a currency.
 */

import { eq } from 'drizzle-orm'
import { tenants } from '@/lib/db/schema'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money'

// Accept any drizzle DB or transaction instance
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/**
 * The currency of the tenant, or the default currency when the tenant row has none.
 * A tenant row always has one; the fallback only covers a row written before the
 * currency default existed.
 */
export async function getTenantCurrency(db: DbLike, tenantId: string): Promise<string> {
  const tenant = await db.query.tenants.findFirst({
    where: eq(tenants.id, tenantId),
  })

  return tenant?.currency || DEFAULT_CURRENCY_CODE
}
