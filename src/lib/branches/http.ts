// HTTP helpers for the hierarchy routes (station 1.7).
import { NextResponse } from 'next/server'
import { HierarchyConflictError, type HierarchyReason } from './errors'

/** A rule conflict: 409 with a stable reason the UI can translate. */
export function hierarchyConflictResponse(reason: HierarchyReason, message: string): NextResponse {
  return NextResponse.json({ error: message, reason }, { status: 409 })
}

/** Turns a hierarchy conflict into its 409 response; null for other errors. */
export function hierarchyErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof HierarchyConflictError) {
    return hierarchyConflictResponse(error.reason, error.message)
  }
  return null
}
