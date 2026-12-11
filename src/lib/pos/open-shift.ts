/**
 * The shift a cash sale needs (QA-015).
 *
 * The cash of a company that works with shifts is counted in the drawer of
 * a shift: a cash sale that happens in no shift is money that no drawer
 * holds and no reconciliation sees.
 *
 * The question is asked of the BRANCH of the operation: a branch that works
 * with shifts reconciles its cash in its shifts, so its cash sales happen in
 * an open shift of the cashier. A branch that never opened a shift asks its
 * cashiers for nothing, and the shift of another branch never asks this one
 * for a shift.
 *
 * The helper is shared: the work orders of PR B need the same rule.
 */

import { and, eq, ne, type SQL } from 'drizzle-orm'
import { posOpeningEntries } from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ShiftDbLike = any

/**
 * The answer of the shift rule: the write is allowed, or it is refused.
 *
 * When the write is allowed, the answer carries the shift the write belongs
 * to. A cash write that names no shift is taken in the open shift of the
 * cashier, so the caller can bind the write to that shift: the money of the
 * write lands in the drawer of that shift, and the reconciliation of that
 * shift sees it (fix round 2, R2-02).
 */
export type OpenShiftCheck =
  | {
      ok: true
      /** The shift the write belongs to, when the write has one. */
      shiftId: string | null
    }
  | { ok: false; status: number; code: string; error: string }

/** The refusal of a cash write that has no open shift. */
function openShiftRequired(): OpenShiftCheck {
  return {
    ok: false,
    status: 400,
    code: 'OPEN_SHIFT_REQUIRED',
    error: 'A cash sale needs an open shift: open a shift before you sell',
  }
}

/**
 * Whether the branch of the operation works with shifts.
 *
 * It works with shifts when the BRANCH of the operation has a shift that was
 * not cancelled. The answer is asked of the branch and not of the company:
 * a branch that opens shifts reconciles its cash in them, and a branch that
 * never opened a shift asks its cashiers for nothing.
 *
 * The register of the cashier is NOT a signal here: a POS profile says that
 * the cashier may sell at a register, not that the branch counts its cash in
 * a drawer. Treating a register as a signal refuses every back-office cash
 * sale of a tenant that happens to own a POS profile, which is far more
 * than the rule asks for.
 */
export async function companyUsesShifts(
  db: ShiftDbLike,
  tenantId: string,
  input: { branchId?: string | null; userId?: string | null } = {},
): Promise<boolean> {
  const conditions: SQL[] = [
    eq(posOpeningEntries.tenantId, tenantId),
    ne(posOpeningEntries.status, 'cancelled'),
  ]
  if (input.branchId) conditions.push(eq(posOpeningEntries.branchId, input.branchId))

  const rows = await db
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .where(and(...conditions))
    .limit(1)
  return rows.length > 0
}

/**
 * The open shift of the cashier in the branch of the operation.
 */
export async function findOpenShiftOfBranch(
  db: ShiftDbLike,
  tenantId: string,
  input: { branchId?: string | null; userId?: string | null },
): Promise<{ id: string; branchId: string } | null> {
  if (!input.userId) return null
  const conditions: SQL[] = [
    eq(posOpeningEntries.tenantId, tenantId),
    eq(posOpeningEntries.userId, input.userId),
    eq(posOpeningEntries.status, 'open'),
  ]
  if (input.branchId) conditions.push(eq(posOpeningEntries.branchId, input.branchId))

  const rows = await db
    .select({ id: posOpeningEntries.id, branchId: posOpeningEntries.branchId })
    .from(posOpeningEntries)
    .where(and(...conditions))
    .limit(1)
  return rows[0] ?? null
}

/**
 * Checks that a write that takes cash happens in a shift of the company.
 *
 * A write that names a shift the caller already validated is left alone: the
 * resolver of the shift refuses a shift that is closed, a shift of another
 * cashier and a shift of another branch.
 *
 * A write that names no shift is refused when the branch of the operation
 * works with shifts and the cashier has no open shift there.
 */
export async function checkOpenShiftForCash(input: {
  db: ShiftDbLike
  tenantId: string
  /** The shift the write names, if any. */
  posOpeningEntryId?: string | null
  /** The shift the caller already validated (the resolver of the shift did it). */
  validatedOpenShiftId?: string | null
  /** The branch of the operation. */
  branchId?: string | null
  /** The cashier that makes the write. */
  userId?: string | null
  /** Whether the write takes cash. */
  hasCashTender: boolean
}): Promise<OpenShiftCheck> {
  if (!input.hasCashTender) {
    return {
      ok: true,
      shiftId: input.validatedOpenShiftId ?? input.posOpeningEntryId ?? null,
    }
  }
  // The shift was validated by the caller: it is open, it belongs to the
  // cashier and it is the shift of the branch of the operation.
  if (input.validatedOpenShiftId) return { ok: true, shiftId: input.validatedOpenShiftId }

  if (input.posOpeningEntryId) {
    const rows = await input.db
      .select({
        id: posOpeningEntries.id,
        status: posOpeningEntries.status,
        userId: posOpeningEntries.userId,
        branchId: posOpeningEntries.branchId,
      })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.id, input.posOpeningEntryId),
          eq(posOpeningEntries.tenantId, input.tenantId),
        ),
      )
      .limit(1)
    const shift = rows[0]
    if (!shift) return openShiftRequired()
    if (shift.status !== 'open') return openShiftRequired()
    if (input.userId && shift.userId !== input.userId) return openShiftRequired()
    if (input.branchId && shift.branchId !== input.branchId) return openShiftRequired()
    return { ok: true, shiftId: shift.id }
  }

  if (
    !(await companyUsesShifts(input.db, input.tenantId, {
      branchId: input.branchId,
      userId: input.userId,
    }))
  ) {
    // The branch does not count its cash in a drawer: the write has no
    // shift.
    return { ok: true, shiftId: null }
  }

  // The branch works with shifts: the cashier needs an open shift of that
  // branch. The answer carries the id of that shift, so the caller can bind
  // the write to it: the money of the write belongs to the drawer of that
  // shift (fix round 2, R2-02).
  const open = await findOpenShiftOfBranch(input.db, input.tenantId, {
    branchId: input.branchId,
    userId: input.userId,
  })
  if (open) return { ok: true, shiftId: open.id }
  return openShiftRequired()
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
    const amount = moneyText(tender.amount, currency)
    // Only the money the customer handed over counts.
    if (compareMoney(amount, '0', currency) <= 0) continue
    total = addMoney(total, amount, currency)
  }
  return total
}
