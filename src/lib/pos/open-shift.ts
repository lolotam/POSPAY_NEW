/**
 * The shift a cash sale needs (QA-015).
 *
 * The cash of a company that works with shifts is counted in the drawer of
 * a shift: a cash sale that happens in no shift is money that no drawer
 * holds and no reconciliation sees.
 *
 * The setting that is already there is the shift itself: a company that has
 * shifts reconciles its cash in them, so its cash sales happen in an open
 * shift of the cashier. A company that never opened a shift sells from the
 * back office, and its invoices carry no drawer.
 *
 * The helper is shared: the work orders of PR B need the same rule.
 */

import { and, eq, ne } from 'drizzle-orm'
import { posOpeningEntries } from '@/lib/db/schema'
import { roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ShiftDbLike = any

/** The answer of the shift rule: the write is allowed, or it is refused. */
export type OpenShiftCheck =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string }

/**
 * Whether the company works with shifts: it has a shift that was not
 * cancelled.
 */
export async function companyUsesShifts(db: ShiftDbLike, tenantId: string): Promise<boolean> {
  const rows = await db
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .where(and(
      eq(posOpeningEntries.tenantId, tenantId),
      ne(posOpeningEntries.status, 'cancelled'),
    ))
    .limit(1)
  return rows.length > 0
}

/**
 * Checks that a write that takes cash happens in a shift of the company.
 *
 * A write that names a shift is left to the resolver of the shift: it
 * refuses a shift that is closed and a shift of another cashier.
 */
export async function checkOpenShiftForCash(input: {
  db: ShiftDbLike
  tenantId: string
  /** The shift the write names, if any. */
  posOpeningEntryId?: string | null
  /** Whether the write takes cash. */
  hasCashTender: boolean
}): Promise<OpenShiftCheck> {
  if (!input.hasCashTender) return { ok: true }
  if (input.posOpeningEntryId) return { ok: true }
  if (!(await companyUsesShifts(input.db, input.tenantId))) return { ok: true }
  return {
    ok: false,
    status: 400,
    code: 'OPEN_SHIFT_REQUIRED',
    error: 'A cash sale needs an open shift: open a shift before you sell',
  }
}

/**
 * The money of the drawer that a cash write takes out, for the rule of the
 * shift.
 */
export function cashOfTenders(
  tenders: readonly { method: string; amount: string | number }[] | undefined,
  currency: string,
): string {
  if (!tenders) return roundMoney('0', currency)
  let total = roundMoney('0', currency)
  for (const tender of tenders) {
    if (tender.method !== 'cash') continue
    total = subMoney(total, moneyText(tender.amount, currency), currency)
  }
  return total
}
