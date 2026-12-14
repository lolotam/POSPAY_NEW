import { NextResponse } from 'next/server'

/**
 * The answer of a route that reached a private object while the private
 * bucket is not configured: a 503, never a fallback to the public bucket.
 *
 * The error is recognised by its name (PrivateStorageUnavailableError in
 * ./r2), so this module needs no import of the storage client.
 */
export function privateStorageUnavailableResponse(error: unknown): NextResponse | null {
  if (!(error instanceof Error) || error.name !== 'PrivateStorageUnavailableError') return null
  return NextResponse.json(
    { error: 'Private file storage is not available. Please try again later.' },
    { status: 503 },
  )
}
