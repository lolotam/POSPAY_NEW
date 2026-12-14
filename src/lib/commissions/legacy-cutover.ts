// The cutover of a company to the salon (station 4.6).
//
// A company runs exactly one commission engine. The legacy engine (the rates
// of the workshop, the matrix, the payouts) and the engine of the salon (the
// plans and the statements) are two different engines, so a company that
// becomes a salon leaves the legacy engine behind.
//
// The legacy rows that are still OPEN are money the company still owes to its
// staff: a payout that is neither paid nor voided, and a commission that was
// approved and never paid. The salon engine does not read those rows and does
// not pay them, so a company that switches while they are open would strand
// them: the staff would wait for a payout that no screen of the salon can
// produce any more.
//
// The cutover is therefore refused while those rows are open. The company
// settles them (or voids them) first, and the cutover then goes through.

import { NextResponse } from 'next/server'
import { and, eq, isNull, notInArray, sql } from 'drizzle-orm'
import { commissionPayouts, commissions } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'

/**
 * The namespace of the advisory lock of the cutover of the legacy engine.
 *
 * The prefix IS the namespace: the lock of the storage of the platform
 * (public.tenant_storage_lock_key) and the lock of the hierarchy of the
 * branches (branch_hierarchy_) are other locks, and the lock of the cutover
 * never waits for them and is never waited for by them.
 */
export const LEGACY_CUTOVER_LOCK_PREFIX = 'salon_legacy_cutover_'

/**
 * Take the advisory lock of the cutover of the legacy engine of a company.
 *
 * The lock is a transaction scoped advisory lock, so it is released when the
 * transaction of the caller ends, and it is taken BEFORE anything mutable is
 * read. The writers of the legacy engine (the creation of a legacy payout, the
 * approval of a commission, the cancellation of a payout that gives its
 * commissions back) take the SAME lock, so the count of the open rows and the
 * switch of the company cannot be separated by a write of the legacy engine:
 * the writer waits for the cutover, and the cutover sees the row the writer
 * wrote.
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company of the lock
 */
export async function lockLegacyCommissionCutover(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${LEGACY_CUTOVER_LOCK_PREFIX}::text || ${tenantId}))`
  )
}

/**
 * The business type of the company as the DATABASE stores it right now.
 *
 * The value of the session is the value the session was built with, and a
 * session that was opened before the cutover still carries the business type
 * the company had before it. The authority is the ROW OF THE COMPANY:
 * `tenants.business_type` is the business type of the company, and the cutover
 * writes it in the same transaction as the switch of its default activity.
 *
 * The default activity is NOT the authority: an activity is one activity of
 * the company, and a company that runs the engine of the salon on some of
 * its invoices keeps the legacy engine for the others (station 4.5). Such a
 * company carries a salon activity and a company row that is not a salon, and
 * the legacy engine still belongs to it.
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company to read
 * @returns `salon` when the company runs the engine of the salon
 */
export async function readStoredBusinessType(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
): Promise<'salon' | 'other'> {
  const result = await tx.execute<{ tenant_business_type: string | null }>(sql`
    SELECT business_type::text AS tenant_business_type
    FROM tenants WHERE id = ${tenantId} LIMIT 1
  `)
  const stored = result.rows?.[0]?.tenant_business_type ?? null
  return stored === 'salon' ? 'salon' : 'other'
}

/**
 * The refusal of a writer of the legacy engine for a company that is a salon.
 *
 * The refusal is thrown and not returned, so the transaction of the writer
 * rolls back: a refused writer writes NOTHING, not even the row it was
 * about to write.
 */
export class LegacyEngineRefusedError extends Error {
  readonly response: NextResponse

  constructor(response: NextResponse) {
    super('LEGACY_ENGINE_REFUSED')
    this.name = 'LegacyEngineRefusedError'
    this.response = response
  }
}

/**
 * The answer of a route to the refusal of the legacy engine, when the error
 * carries one.
 *
 * @param error - The error of the route
 * @returns The refusal, or null when the error is another one
 */
export function legacyEngineRefusalResponse(error: unknown): NextResponse | null {
  if (error instanceof LegacyEngineRefusedError) return error.response
  return null
}

/**
 * Take the lock of the cutover and refuse a company that is a salon.
 *
 * EVERY writer of the legacy engine (the creation of a legacy payout, the
 * approval or the void of a commission, the approval, the payment or the
 * void of a legacy payout, the calculation of a legacy commission) calls
 * this helper FIRST, inside its own transaction, and BEFORE it reads or
 * writes anything of the legacy engine.
 *
 * The lock is taken first, and the business type of the company is read
 * AFTER it, from the database and under the lock. The value of the session
 * is never the authority: a session that was opened before the cutover
 * still carries the business type the company had before it, and a writer
 * that trusts it would write a row of the legacy engine in a company that
 * has already become a salon.
 *
 * @param tx - The transaction of the caller
 * @param tenantId - The company of the writer
 * @throws LegacyEngineRefusedError when the company is a salon
 */
export async function lockAndAssertLegacyEngine(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
): Promise<void> {
  await lockLegacyCommissionCutover(tx, tenantId)
  const stored = await readStoredBusinessType(tx, tenantId)
  if (stored === 'salon') {
    // The same answer the session answers: a salon does not learn that the
    // route of the legacy engine exists.
    throw new LegacyEngineRefusedError(requireNonSalonBusinessType('salon')!)
  }
}

/**
 * The stable code of the refusal of the cutover to the salon.
 *
 * The code is what a client reads: it tells a refusal of the cutover apart
 * from every other conflict of the hierarchy, and it never changes meaning.
 */
export const LEGACY_COMMISSIONS_OPEN = 'LEGACY_COMMISSIONS_OPEN'

/**
 * The open rows of the legacy engine of a company.
 *
 * `openPayouts` counts the payouts of the legacy engine that are neither
 * paid nor voided: a draft payout and an approved payout are both open.
 *
 * `openCommissions` counts the commissions of the legacy engine that were
 * approved and never paid: they belong to no payout, so nothing settles them
 * but a new payout of the legacy engine.
 */
export interface OpenLegacyCommissions {
  readonly openPayouts: number
  readonly openCommissions: number
}

/**
 * True when the company still carries an open row of the legacy engine.
 */
export function hasOpenLegacyCommissions(open: OpenLegacyCommissions): boolean {
  return open.openPayouts > 0 || open.openCommissions > 0
}

/**
 * The open rows of the legacy engine of a company.
 *
 * The count is read inside the transaction that performs the cutover, but the
 * transaction alone is not enough: a payout that is written BETWEEN the two
 * counts would be seen by neither of them (the first count runs before the
 * payout exists, the second one runs after the payout took its commissions).
 * The caller therefore holds the advisory lock of the cutover
 * ({@link lockLegacyCommissionCutover}) around the count AND the switch, and
 * the writers of the legacy engine take the same lock, so the count and the
 * switch cannot be separated by a write of the legacy engine.
 *
 * @param db - The transaction of the cutover
 * @param tenantId - The company of the cutover
 * @returns The number of open payouts and of open commissions
 */
export async function countOpenLegacyCommissions(
  db: TenantDb,
  tenantId: string,
): Promise<OpenLegacyCommissions> {
  const [payouts] = await db
    .select({ count: sql<number>`count(*)` })
    .from(commissionPayouts)
    .where(and(
      eq(commissionPayouts.tenantId, tenantId),
      // The salon engine owns its own rows: a statement of the salon is
      // never a legacy payout and never blocks the cutover.
      eq(commissionPayouts.origin, 'legacy'),
      // A payout that is paid or voided is closed: it keeps its history and
      // it is not money the company still owes.
      notInArray(commissionPayouts.status, ['paid', 'cancelled']),
    ))

  const [unpaid] = await db
    .select({ count: sql<number>`count(*)` })
    .from(commissions)
    .where(and(
      eq(commissions.tenantId, tenantId),
      // A commission is owed once it is approved.
      eq(commissions.status, 'approved'),
      // A commission that belongs to a payout is settled by that payout, so
      // it is not an open commission of its own.
      isNull(commissions.payoutId),
    ))

  return {
    openPayouts: Number(payouts?.count ?? 0),
    openCommissions: Number(unpaid?.count ?? 0),
  }
}

/**
 * The refusal of the cutover while the legacy engine of the company still
 * carries an open row.
 *
 * The answer is 409 with the stable code, and it carries the sentence of the
 * reader in both languages of the product: the screen shows the sentence of
 * the language it reads, and the code lets it tell this refusal apart from
 * every other conflict.
 */
export function legacyCommissionsOpenResponse(open: OpenLegacyCommissions): NextResponse {
  return NextResponse.json(
    {
      error:
        'The company still has open legacy commissions. Settle or void them before switching to the salon.',
      code: LEGACY_COMMISSIONS_OPEN,
      openPayouts: open.openPayouts,
      openCommissions: open.openCommissions,
      message: {
        en: 'The company still has open legacy commissions. Settle or void them before switching to the salon.',
        ar: 'لا يزال لدى الشركة عمولات قديمة غير مغلقة. يرجى تسويتها أو إلغائها قبل التبديل إلى الصالون.',
      },
    },
    { status: 409 },
  )
}
