/**
 * The shift a cash sale needs (QA-015, owner decision A of 2026-12-11).
 *
 * The cash of a company is counted in the drawer of a shift: a cash sale that
 * happens in no shift is money that no drawer holds and no reconciliation sees.
 *
 * The rule is the one of the owner decision A: any positive cash received at
 * sale creation needs the open shift of the cashier. A branch that never
 * opened a shift is not an exception any more: its first shift follows the
 * same rule, because the money of that first sale would otherwise be money no
 * drawer holds.
 *
 * The lock the guard needs is taken on its FIRST read of the row, never as a
 * late upgrade (stage 3 critique, item 4): the close of a shift takes the row
 * FOR UPDATE, so a guard that reads the row FOR SHARE before it decides
 * serializes with the close instead of racing it.
 *
 * The helper is shared: the work orders of PR B need the same rule.
 */

import { and, eq, type SQL } from 'drizzle-orm'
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
  | {
      ok: false
      status: number
      /** The stable code of the refusal. */
      code: string
      /** The stable reason of a refusal that names the state of the shift. */
      reason?: string
      error: string
    }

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
 * The same refusal, for a caller that already knows the cashier has no open
 * shift because it looked for one under its own lock: the answer of the rule
 * without a second query on `pos_opening_entries`.
 */
export function openShiftRequiredRefusal(): OpenShiftCheck {
  return openShiftRequired()
}

/** The refusal of a cash write that names a shift that is not open. */
function shiftNotOpen(): OpenShiftCheck {
  return {
    ok: false,
    status: 409,
    code: 'SHIFT_NOT_OPEN',
    reason: 'SHIFT_NOT_OPEN',
    error: 'This shift is not open',
  }
}

/**
 * The open shift of the cashier in the branch of the operation, locked
 * FOR SHARE.
 *
 * The lock is taken on this first read of the row, so the state of the shift
 * cannot change between the decision and the write of the caller.
 */
export async function findOpenShiftOfBranch(
  db: ShiftDbLike,
  tenantId: string,
  input: {
    branchId?: string | null
    userId?: string | null
    posProfileId?: string | null
    warehouseId?: string | null
  },
): Promise<{ id: string; branchId: string } | null> {
  if (!input.userId) return null
  const conditions: SQL[] = [
    eq(posOpeningEntries.tenantId, tenantId),
    eq(posOpeningEntries.userId, input.userId),
    eq(posOpeningEntries.status, 'open'),
  ]
  if (input.branchId) conditions.push(eq(posOpeningEntries.branchId, input.branchId))
  if (input.posProfileId) conditions.push(eq(posOpeningEntries.posProfileId, input.posProfileId))
  if (input.warehouseId) conditions.push(eq(posOpeningEntries.warehouseId, input.warehouseId))

  const rows = await db
    .select({ id: posOpeningEntries.id, branchId: posOpeningEntries.branchId })
    .from(posOpeningEntries)
    .where(and(...conditions))
    .limit(1)
    .for('share')
  return rows[0] ?? null
}

/**
 * Checks that a write that takes cash happens in an open shift of the cashier.
 *
 * A write that names a shift the caller already validated under its lock is
 * left alone: the resolver of the shift refuses a shift that is closed, a shift
 * of another cashier and a shift of another branch.
 *
 * A write that names a shift reads that exact row FOR SHARE and never falls
 * back to another one: an explicitly named register is never substituted.
 *
 * A write that names no shift is refused when the cashier has no open shift in
 * the branch of the operation. The branch that never opened a shift is not an
 * exception (owner decision A).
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
  /** The register the request names, when it names one. */
  posProfileId?: string | null
  /** The stock location where the sale takes place. */
  warehouseId?: string | null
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
    // The first read of the named row takes the lock the guard needs: a read
    // that is upgraded later deadlocks with the close of the same shift.
    const rows = await input.db
      .select({
        id: posOpeningEntries.id,
        status: posOpeningEntries.status,
        userId: posOpeningEntries.userId,
        branchId: posOpeningEntries.branchId,
        posProfileId: posOpeningEntries.posProfileId,
        warehouseId: posOpeningEntries.warehouseId,
      })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.id, input.posOpeningEntryId),
          eq(posOpeningEntries.tenantId, input.tenantId),
        ),
      )
      .limit(1)
      .for('share')
    const shift = rows[0]
    // A named shift that does not exist, or that belongs to another company,
    // is a shift the cashier does not have.
    if (!shift) return openShiftRequired()
    if (shift.status !== 'open') return shiftNotOpen()
    if (input.userId && shift.userId !== input.userId) return openShiftRequired()
    if (input.branchId && shift.branchId !== input.branchId) return openShiftRequired()
    if (input.posProfileId && shift.posProfileId !== input.posProfileId) return openShiftRequired()
    if (input.warehouseId && shift.warehouseId !== input.warehouseId) return openShiftRequired()
    return { ok: true, shiftId: shift.id }
  }

  // The write names no shift: it is taken in the open shift of the cashier in
  // the branch of the operation, and refused when there is none. The answer
  // carries the id of that shift, so the caller can bind the write to it: the
  // money of the write belongs to the drawer of that shift.
  const open = await findOpenShiftOfBranch(input.db, input.tenantId, {
    branchId: input.branchId,
    userId: input.userId,
    posProfileId: input.posProfileId,
    warehouseId: input.warehouseId,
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
