/**
 * Station 4.6: the month cutoff of a salon commission statement
 * (specs/003-salon-commission-statement/spec.md US2, decision Q2 A,
 * data-model.md section 4).
 *
 * A statement of a closed month may be approved; a statement whose attribution
 * month is still open in one of the earning timezones its evidence recorded may
 * not. The month closes at the local midnight that opens the next month, in the
 * zone the station 4.5 writer snapshotted on the event: a branch that changed
 * its timezone afterwards never moves the cutoff of an earning that already
 * happened.
 *
 * The calculation is the one of the database, so the approval and the read of a
 * draft never disagree about the instant an approval becomes possible.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { rowsOf } from './repository'

/** The recorded earning timezones of a membership, without duplicates. */
export function recordedZonesOf(
  events: readonly { postingZone: string }[],
): string[] {
  return Array.from(new Set(events.map((event) => event.postingZone)))
}

/**
 * The first instant the attribution month is closed in every recorded earning
 * timezone, and whether the given instant reached it.
 */
export async function salonStatementMonthCutoff(
  db: TenantDb,
  periodStart: string,
  zones: readonly string[],
  instant: string,
): Promise<{ earliestApprovalAt: string; closed: boolean }> {
  const zoneList = sql.join(
    zones.map((zone) => sql`(${zone}::text)`),
    sql`, `,
  )

  const [row] = await rowsOf<{ earliest: string | null; closed: boolean | null }>(
    db,
    sql`
      SELECT to_char(MAX(closes.at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS earliest,
             (${instant}::timestamptz >= MAX(closes.at)) AS closed
        FROM (
          SELECT ((${periodStart}::date + interval '1 month')::timestamp AT TIME ZONE zones.zone) AS at
            FROM (VALUES ${zoneList}) AS zones(zone)
        ) closes
    `,
  )

  if (!row || row.earliest === null || row.closed === null) {
    throw new Error('The month cutoff of a statement without an earning timezone cannot be resolved')
  }
  return { earliestApprovalAt: row.earliest, closed: row.closed }
}
