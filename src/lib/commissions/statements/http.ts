/**
 * Station 4.6: the answers of the routes of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md section 11).
 *
 * The shared validation helpers answer with a body of their own; the station
 * adds the stable code a screen reads, and nothing else changes.
 */

import { NextResponse } from 'next/server'

/**
 * The refusal of a malformed request: the answer of the shared validation,
 * with the stable code of the station.
 */
export async function invalidRequest(response: NextResponse): Promise<NextResponse> {
  if (response.status !== 400) return response

  let body: Record<string, unknown> = {}
  try {
    body = (await response.json()) as Record<string, unknown>
  } catch {
    body = {}
  }

  return NextResponse.json({ ...body, code: 'INVALID_REQUEST' }, { status: 400 })
}

/**
 * An unknown statement, a statement of another company and a statement of
 * another origin: one answer, so a foreign identifier never discloses that the
 * record exists.
 */
export function statementNotFound(): NextResponse {
  return NextResponse.json(
    { error: 'Statement not found', code: 'STATEMENT_NOT_FOUND' },
    { status: 404 },
  )
}

/** An exact or rounded amount that leaves the supported range of the station. */
export function moneyRangeExceeded(): NextResponse {
  return NextResponse.json(
    {
      error: 'An amount of this statement exceeds the supported range',
      code: 'MONEY_RANGE_EXCEEDED',
    },
    { status: 422 },
  )
}

/**
 * A refusal of the settlement with its stable code (contracts/api.md section 11).
 * No refusal of a failed settlement ever reports a paid statement.
 */
export function settlementRefusal(code: string, error: string, status: number): NextResponse {
  return NextResponse.json({ error, code }, { status })
}
