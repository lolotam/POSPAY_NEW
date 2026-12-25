// The drawer of a layaway receipt (station layaway-cash, R04).
//
// Owner decision B: a layaway has no branch of its own. Every receipt counts
// in the drawer of the shift that collected it, and the branch of the
// operation is the branch of that shift.
//
// The rules of the resolver:
//
//   - a receipt of cash needs an open shift of the collector, and the shift is
//     locked FOR UPDATE before any other write of the operation, so the close
//     of that shift and the collection cannot both win;
//   - a shift the request names is never substituted: a named shift that is
//     closed, foreign or out of scope refuses the request;
//   - a request that names no shift takes the only open shift of the
//     collector; with no open shift the request is refused, and with several
//     open shifts the collector has to choose the drawer;
//   - a receipt that is not cash needs no shift and stores no shift id.

import { and, asc, eq } from 'drizzle-orm'
import { posOpeningEntries } from '@/lib/db/schema'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/**
 * The answer of the drawer rule: the receipt may be taken in this shift, or
 * the request is refused with the stable code of the station.
 */
export type LayawayShiftResolution =
  | {
      ok: true
      /** The shift that holds the money, or null for a receipt that is not cash. */
      shiftId: string | null
      /** The branch of the operation: the branch of the shift. */
      branchId: string | null
    }
  | {
      ok: false
      status: number
      /** The stable code of the refusal. */
      code: 'OPEN_SHIFT_REQUIRED' | 'SHIFT_SELECTION_REQUIRED' | 'SHIFT_NOT_OPEN'
      error: string
    }

/** No shift of the collector can take the money. */
function openShiftRequired(): LayawayShiftResolution {
  return {
    ok: false,
    status: 400,
    code: 'OPEN_SHIFT_REQUIRED',
    error: 'Open a shift to receive cash.',
  }
}

/** The collector has to choose the drawer. */
function shiftSelectionRequired(): LayawayShiftResolution {
  return {
    ok: false,
    status: 400,
    code: 'SHIFT_SELECTION_REQUIRED',
    error: 'Select the shift and drawer to receive cash.',
  }
}

/** The named shift has closed. */
function shiftNotOpen(): LayawayShiftResolution {
  return {
    ok: false,
    status: 409,
    code: 'SHIFT_NOT_OPEN',
    error: 'This shift has closed. Open a shift to continue.',
  }
}

/**
 * Resolves the drawer of a layaway receipt.
 *
 * The shift is the first lock of the operation (R01): the caller locks the
 * shift before the contract, the counter and the money.
 */
export async function resolveLayawayCollectingShift(
  tx: DbOrTx,
  tenantId: string,
  input: {
    /** The shift the request names, if any. */
    posOpeningEntryId?: string | null
    /** The cashier that makes the request. */
    userId: string
    /** The branch scope of the cashier. */
    scope: BranchScope
    /** True when the receipt takes cash. */
    hasCashTender: boolean
  }
): Promise<LayawayShiftResolution> {
  // A receipt that is not cash needs no drawer.
  if (!input.hasCashTender) {
    return { ok: true, shiftId: null, branchId: null }
  }

  if (input.posOpeningEntryId) {
    // The named row is locked FOR UPDATE: the close of the same shift waits for
    // this transaction, and this transaction waits for the close.
    const rows = await tx
      .select({
        id: posOpeningEntries.id,
        userId: posOpeningEntries.userId,
        branchId: posOpeningEntries.branchId,
        status: posOpeningEntries.status,
      })
      .from(posOpeningEntries)
      .where(
        and(
          eq(posOpeningEntries.tenantId, tenantId),
          eq(posOpeningEntries.id, input.posOpeningEntryId),
        )
      )
      .limit(1)
      .for('update')

    const shift = rows[0]

    // A shift that does not exist, or that belongs to another company, is not
    // a shift of this collector: the request is refused, never redirected.
    // Ownership and branch scope are checked before shift status so foreign or
    // out-of-scope closed shifts return 400 OPEN_SHIFT_REQUIRED rather than
    // leaking 409 SHIFT_NOT_OPEN.
    if (!shift) return openShiftRequired()

    if (shift.userId !== input.userId) return openShiftRequired()

    try {
      requireBranchAccess(input.scope, shift.branchId)
    } catch {
      return openShiftRequired()
    }

    if (shift.status !== 'open') return shiftNotOpen()

    return { ok: true, shiftId: shift.id, branchId: shift.branchId }
  }

  // The request names no shift: the only open shift of the collector takes
  // the money. Several open shifts need a choice, never a guess.
  const rows = await tx
    .select({
      id: posOpeningEntries.id,
      branchId: posOpeningEntries.branchId,
    })
    .from(posOpeningEntries)
    .where(
      and(
        eq(posOpeningEntries.tenantId, tenantId),
        eq(posOpeningEntries.userId, input.userId),
        eq(posOpeningEntries.status, 'open'),
      )
    )
    .orderBy(asc(posOpeningEntries.openingTime), asc(posOpeningEntries.id))
    .for('update')

  const eligible = rows.filter((row: { branchId: string }) => {
    try {
      requireBranchAccess(input.scope, row.branchId)
      return true
    } catch {
      return false
    }
  })

  if (eligible.length === 0) return openShiftRequired()
  if (eligible.length > 1) return shiftSelectionRequired()

  return {
    ok: true,
    shiftId: eligible[0].id,
    branchId: eligible[0].branchId,
  }
}

/**
 * The HTTP answer of a refusal of the drawer rule, as the API/error contract
 * of the station describes it.
 */
export function layawayShiftErrorResponse(
  refusal: Extract<LayawayShiftResolution, { ok: false }>
): { error: string; code: string; status: number } {
  return {
    error: refusal.error,
    code: refusal.code,
    status: refusal.status,
  }
}
