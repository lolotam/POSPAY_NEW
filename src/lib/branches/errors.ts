// The stable conflict reasons of the activity/branch hierarchy (station 1.7).
//
// A rule conflict is reported as HTTP 409 with the reason code, so the UI can
// translate it. The codes never change meaning; new codes are added.

export type HierarchyReason =
  | 'ACTIVITY_IS_DEFAULT'
  | 'LAST_ACTIVE_ACTIVITY'
  | 'ACTIVITY_HAS_ACTIVE_BRANCHES'
  | 'ACTIVITY_NOT_FOUND'
  | 'ACTIVITY_INACTIVE'
  | 'BRANCH_IS_DEFAULT'
  | 'LAST_ACTIVE_BRANCH'
  | 'BRANCH_INACTIVE'
  | 'BRANCH_ACTIVITY_INACTIVE'
  | 'BRANCH_HAS_OPEN_SHIFT'
  | 'BRANCH_HAS_LIVE_BOOKINGS'
  | 'BRANCH_MISMATCH'
  | 'PROFILE_HAS_OPEN_SHIFT'
  | 'WAREHOUSE_HAS_OPEN_SHIFT'
  | 'PROFILE_NOT_FOUND'
  | 'PROFILE_MISMATCH'
  | 'RESOURCE_HAS_HISTORY'
  | 'RESOURCE_BUSY'
  | 'WAREHOUSE_MISMATCH'
  | 'WAREHOUSE_NOT_FOUND'
  | 'OPENING_ENTRY_NOT_FOUND'
  | 'HIERARCHY_NOT_READY'
  | 'ACTIVITY_NAME_TAKEN'
  | 'BRANCH_CODE_TAKEN'
  | 'SHIFT_NOT_OPEN'
  | 'HELD_SHIFT_MISMATCH'

/** A rule of the hierarchy was broken; the route turns it into a 409. */
export class HierarchyConflictError extends Error {
  readonly reason: HierarchyReason

  constructor(reason: HierarchyReason, message: string) {
    super(message)
    this.name = 'HierarchyConflictError'
    this.reason = reason
  }
}

/**
 * The reasons of the access checks of the operational resolver (station 1.8).
 *
 * These are not hierarchy conflicts: they are about the person that asks and
 * not about the shape of the hierarchy, and section 3 of the spec keeps them
 * on 401/403 instead of turning them into a 409.
 */
export type BranchAccessReason = 'CASHIER_NOT_OWNER' | 'PROFILE_USER_MISSING'

/**
 * The caller may not act here: the shift belongs to another cashier, or the
 * cashier has no assignment on the register of the shift.
 *
 * The route turns this into a 403, not into a hierarchy conflict.
 */
export class BranchAccessError extends Error {
  readonly reason: BranchAccessReason

  constructor(reason: BranchAccessReason, message: string) {
    super(message)
    this.name = 'BranchAccessError'
    this.reason = reason
  }
}

/**
 * The reasons of the branch scope check (station 1.9).
 *
 * A scoped person may not act on a branch outside their scope. The reason is stable,
 * so the UI can translate it; it is an access refusal (403), not a hierarchy conflict.
 */
export type BranchScopeReason =
  | 'BRANCH_OUT_OF_SCOPE'
  | 'RETURN_ORIGIN_NOT_ASSIGNED'
  | 'COMPANY_SCOPE_REQUIRED'

/**
 * The branch is outside the scope of the person: the write names a branch the person
 * may not work in.
 *
 * The second reason is the register proof of a cross-branch return: the actor has
 * no active assignment on an active register of the branch the original sale was
 * made in, so the return may not be posted (station 1.9, K7).
 */
export class BranchScopeError extends Error {
  readonly reason: BranchScopeReason

  constructor(reason: BranchScopeReason, message: string) {
    super(message)
    this.name = 'BranchScopeError'
    this.reason = reason
  }
}

/**
 * The row does not exist, or the RLS policies hide it.
 *
 * On the five money tables the rows of the other branches are invisible to a
 * scoped person, so a missing row and a hidden row are the same thing there.
 * The resolver answers such a row with its own not-found code (section 11, K4),
 * never with a 403 that would tell the reader that the row exists somewhere.
 */
export class BranchRowNotFoundError extends Error {
  readonly reason = 'ROW_NOT_FOUND'

  constructor(message: string) {
    super(message)
    this.name = 'BranchRowNotFoundError'
    this.reason = 'ROW_NOT_FOUND'
  }
}

/**
 * True when the row lock of another transaction is held (Postgres 55P03,
 * `lock_not_available`).
 *
 * The branch writers take the rows they move with `FOR UPDATE NOWAIT`, so a
 * competing writer shows up as this error instead of a deadlock, and the
 * caller can answer with a retryable conflict.
 */
export function isLockNotAvailable(error: unknown): boolean {
  if (!error) return false
  const candidate = error as { code?: unknown; message?: unknown }
  if (candidate.code === '55P03') return true
  const message = typeof candidate.message === 'string' ? candidate.message : ''
  return message.includes('55P03') || message.toLowerCase().includes('could not obtain lock')
}

/**
 * True when the error is a unique violation of the named constraint. The
 * database settles concurrent duplicates per tenant, so the constraint name
 * decides which reason the caller gets.
 *
 * The error of the driver is wrapped by the query layer, so the code and the
 * constraint are read from the whole chain of the error and not from its
 * first link only: a writer that reads the first link only never sees the
 * violation at all.
 */
export function isUniqueViolation(error: unknown, constraintName: string): boolean {
  for (const link of errorChain(error)) {
    const candidate = link as { code?: unknown; constraint?: unknown; message?: unknown }
    if (candidate.code !== '23505') continue
    if (typeof candidate.constraint === 'string') {
      if (candidate.constraint === constraintName) return true
      continue
    }
    const message = typeof candidate.message === 'string' ? candidate.message : ''
    if (message.includes(constraintName)) return true
  }
  return false
}

/**
 * The error and the errors it wraps, from the outside in.
 */
function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = []
  let current = error
  for (let depth = 0; depth < 5 && current; depth++) {
    chain.push(current)
    current = (current as { cause?: unknown }).cause
  }
  return chain
}
