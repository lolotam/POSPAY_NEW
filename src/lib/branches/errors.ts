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
  | 'BRANCH_MISMATCH'
  | 'PROFILE_HAS_OPEN_SHIFT'
  | 'PROFILE_NOT_FOUND'
  | 'PROFILE_MISMATCH'
  | 'RESOURCE_HAS_HISTORY'
  | 'WAREHOUSE_MISMATCH'
  | 'WAREHOUSE_NOT_FOUND'
  | 'OPENING_ENTRY_NOT_FOUND'
  | 'HIERARCHY_NOT_READY'
  | 'ACTIVITY_NAME_TAKEN'
  | 'BRANCH_CODE_TAKEN'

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
 * True when the error is a unique violation of the named constraint. The
 * database settles concurrent duplicates per tenant, so the constraint name
 * decides which reason the caller gets.
 */
export function isUniqueViolation(error: unknown, constraintName: string): boolean {
  if (!error) return false
  const candidate = error as { code?: unknown; constraint?: unknown; message?: unknown }
  if (candidate.code !== '23505') return false
  if (typeof candidate.constraint === 'string') {
    return candidate.constraint === constraintName
  }
  const message = typeof candidate.message === 'string' ? candidate.message : ''
  return message.includes(constraintName)
}
