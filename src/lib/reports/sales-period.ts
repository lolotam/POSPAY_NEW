import { sql } from 'drizzle-orm'
import { resolveTimeZone } from '@/i18n/formatting'
import { sales } from '@/lib/db/schema'
import { zonedDayBounds } from '@/lib/time/zoned-day-bounds'

export interface SalesDates {
  fromDate: string
  toDate: string
  timeZone?: string
}

export function salesPeriod({ fromDate, toDate, timeZone: candidate }: SalesDates) {
  const timeZone = resolveTimeZone({ tenantTimeZone: candidate })
  const { start, endExclusive } = zonedDayBounds(fromDate, toDate, timeZone)
  // Inline the validated IANA zone as a literal so Postgres matches identical
  // expressions in SELECT and GROUP BY instead of treating bound params as distinct.
  const zoneLiteral = sql.raw(`'${timeZone.replace(/'/g, "''")}'`)
  const localCreatedAt = sql`((${sales.createdAt} AT TIME ZONE 'UTC') AT TIME ZONE ${zoneLiteral})`
  const day = sql<string>`TO_CHAR(${localCreatedAt}, 'YYYY-MM-DD')`
  return { start, endExclusive, timeZone, localCreatedAt, day }
}
