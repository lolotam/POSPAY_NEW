/**
 * The presentation settings of a tenant.
 *
 * A surface that shows the values of a tenant reads its settings once, before
 * the rows, and hands them to the formatting layer: the currency, the zone,
 * the date pattern and the clock of the tenant decide how its values read.
 */

import { eq } from 'drizzle-orm'
import { tenants } from '@/lib/db/schema'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money'

// Accept any drizzle DB or transaction instance
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/** The settings of the presentation of one tenant. */
export interface TenantPresentationSettings {
  /** The operating currency of the tenant. */
  currency: string
  /** The business zone of the tenant. */
  timezone: string
  /** The date pattern of the tenant, as it is stored. */
  dateFormat: string
  /** The clock of the tenant, as it is stored. */
  timeFormat: string
}

/**
 * The presentation settings of a tenant, read with one query.
 *
 * A tenant row always holds them; the fallbacks only cover a row written
 * before the columns existed.
 */
export async function getTenantPresentationSettings(
  db: DbLike,
  tenantId: string,
): Promise<TenantPresentationSettings> {
  const tenant = await db.query.tenants.findFirst({
    where: eq(tenants.id, tenantId),
  })

  return {
    currency: tenant?.currency || DEFAULT_CURRENCY_CODE,
    timezone: tenant?.timezone || 'Asia/Kuwait',
    dateFormat: tenant?.dateFormat || 'DD/MM/YYYY',
    timeFormat: tenant?.timeFormat || '12h',
  }
}
