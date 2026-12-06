// HTTP helpers for the hierarchy routes (station 1.7).
import { NextResponse } from 'next/server'
import { BranchAccessError, HierarchyConflictError, type HierarchyReason } from './errors'

/** A rule conflict: 409 with a stable reason the UI can translate. */
export function hierarchyConflictResponse(reason: HierarchyReason, message: string): NextResponse {
  return NextResponse.json({ error: message, reason }, { status: 409 })
}

/**
 * An access refusal of the operational resolver: 403 with a stable reason.
 *
 * The shift of another cashier and a missing register assignment are about the
 * person that asks, not about the shape of the hierarchy, so they stay on
 * 401/403 and never become a 409 (section 3 of the spec).
 */
export function branchAccessResponse(reason: string, message: string): NextResponse {
  return NextResponse.json({ error: message, reason }, { status: 403 })
}

/**
 * Turns a hierarchy conflict into its 409 response, and an access refusal of
 * the operational resolver into its 403 response; null for other errors.
 */
export function hierarchyErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof HierarchyConflictError) {
    return hierarchyConflictResponse(error.reason, error.message)
  }
  if (error instanceof BranchAccessError) {
    return branchAccessResponse(error.reason, error.message)
  }
  return null
}
