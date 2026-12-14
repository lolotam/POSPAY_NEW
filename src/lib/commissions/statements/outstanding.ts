/**
 * Station 4.6: the statements of the salon that the company still owes, and
 * the refusal of the switch AWAY from the salon.
 *
 * This module is the mirror of src/lib/commissions/legacy-cutover.ts: the
 * cutover to the salon is refused while the rows of the LEGACY engine are
 * still open, and the switch away from the salon is refused while the
 * statements of the SALON engine are still owed.
 *
 * A company runs exactly one commission engine. A statement of the salon that
 * is approved and payable is money the company still owes to its staff: the
 * engine of the legacy engine never pays it, so a company that leaves the
 * salon while such a statement is open would strand it. The staff would wait
 * for a transfer that no screen of the company can produce any more.
 *
 * The status of a statement that is owed is the one the settlement reads
 * (src/lib/commissions/statements/pay.ts and the settlement queue of
 * src/lib/commissions/statements/read.ts): origin 'salon', status 'approved'
 * and disposition 'payable'. A draft is not owed, and a paid statement is
 * settled.
 */

import { NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { commissionPayouts } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The stable code of the refusal of the switch away from the salon.
 *
 * The code is what a client reads: it tells this refusal apart from the
 * refusal of the cutover to the salon (LEGACY_COMMISSIONS_OPEN) and from every
 * other conflict of the hierarchy, and it never changes meaning.
 */
export const SALON_STATEMENTS_UNPAID = 'SALON_STATEMENTS_UNPAID'

/**
 * The statements of the salon that are approved and were never paid.
 *
 * The count is read inside the transaction that performs the switch, and the
 * caller holds the advisory lock of the cutover
 * ({@link lockLegacyCommissionCutover}) around the count AND the switch, so a
 * settlement that runs at the same time waits for the switch and the switch
 * never counts a set of rows a settlement has already changed.
 *
 * @param db - The transaction of the switch
 * @param tenantId - The company of the switch
 * @returns The number of the approved and unpaid statements of the salon
 */
export async function countUnpaidSalonStatements(
  db: TenantDb,
  tenantId: string,
): Promise<number> {
  const [counted] = await db
    .select({ count: sql<number>`count(*)` })
    .from(commissionPayouts)
    .where(
      and(
        eq(commissionPayouts.tenantId, tenantId),
        // The engine of the salon owns its own rows: a legacy payout is never
        // a statement of the salon and never blocks the switch away from it.
        eq(commissionPayouts.origin, 'salon'),
        // A statement is owed once it is approved...
        eq(commissionPayouts.status, 'approved'),
        // ...and only a payable statement carries money: a statement that was
        // closed at zero or carried forward owes nothing.
        eq(commissionPayouts.disposition, 'payable'),
      ),
    )

  return Number(counted?.count ?? 0)
}

/**
 * The refusal of the switch away from the salon while the company still owes
 * a statement of the salon.
 *
 * The answer is 409 with the stable code, and it carries the sentence of the
 * reader in both languages of the product: the screen shows the sentence of
 * the language it reads, and the code lets it tell this refusal apart from
 * every other conflict.
 *
 * @param count - The number of the approved and unpaid statements
 */
export function salonStatementsUnpaidResponse(count: number): NextResponse {
  return NextResponse.json(
    {
      error:
        'The company still has approved salon commission statements that were not paid. Settle them before the company leaves the salon.',
      code: SALON_STATEMENTS_UNPAID,
      unpaidStatements: count,
      message: {
        en: 'The company still has approved salon commission statements that were not paid. Settle them before the company leaves the salon.',
        ar: 'لا يزال لدى الشركة كشوف عمولات صالون معتمدة غير مسدّدة. يرجى تسويتها قبل مغادرة الشركة الصالون.',
      },
    },
    { status: 409 },
  )
}
