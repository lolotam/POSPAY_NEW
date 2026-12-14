/**
 * The lifecycle of a legacy payout (the payout of the legacy engine).
 *
 * The states of a payout and the states it may reach live here, and the
 * change of a state is a COMPARE AND SET: the write itself carries the
 * state the row must be in. A payout that is paid can therefore never be
 * re-opened, whatever two people do at the same time.
 */

import { NextResponse } from 'next/server'

/**
 * The stable code of a conflict of the state of a legacy payout.
 *
 * The code is what a client reads: it tells this conflict apart from every
 * other conflict of the product, and it never changes meaning.
 */
export const PAYOUT_STATUS_CHANGED = 'PAYOUT_STATUS_CHANGED'

/** The states of a legacy payout. */
export type LegacyPayoutStatus = 'draft' | 'approved' | 'paid' | 'cancelled'

/**
 * The states a legacy payout may leave, and the states it may reach.
 */
export const PAYOUT_STATUS_TRANSITIONS: Readonly<Record<LegacyPayoutStatus, readonly LegacyPayoutStatus[]>> = {
  draft: ['approved', 'cancelled'],
  approved: ['paid', 'cancelled'],
  paid: [], // A paid payout is closed.
  cancelled: [], // A cancelled payout is closed.
}

/**
 * The states a legacy payout may be in to reach the given state.
 *
 * These are the states the write of the payout compares against: the
 * update of a payout carries the state its row must be in, so a row that
 * changed in the meantime is never written.
 *
 * @param target - The state the payout reaches
 * @returns The states the payout may leave
 */
export function payoutStatusesBefore(target: LegacyPayoutStatus): readonly LegacyPayoutStatus[] {
  const before: LegacyPayoutStatus[] = []
  for (const state of Object.keys(PAYOUT_STATUS_TRANSITIONS) as LegacyPayoutStatus[]) {
    if (PAYOUT_STATUS_TRANSITIONS[state].includes(target)) before.push(state)
  }
  return before
}

/**
 * The conflict of the state of a legacy payout.
 *
 * The error is thrown by the write of the payout when the row is not in the
 * state the write expected, so the route answers 409 and the row is left
 * exactly as it was.
 */
export class PayoutStatusConflictError extends Error {
  constructor() {
    super(PAYOUT_STATUS_CHANGED)
    this.name = 'PayoutStatusConflictError'
  }
}

/**
 * The answer of a conflict of the state of a legacy payout.
 */
export function payoutStatusConflictResponse(): NextResponse {
  return NextResponse.json(
    {
      error:
        'The payout changed before the update was written. Reload it and try again.',
      code: PAYOUT_STATUS_CHANGED,
    },
    { status: 409 },
  )
}
