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
 * The stable code of the refusal of a writer of the salon engine for a
 * company that left the salon.
 *
 * The code tells this refusal apart from the refusal of the switch away from
 * the salon (SALON_STATEMENTS_UNPAID) and from every other conflict of the
 * station, and it never changes meaning.
 */
export const SALON_ENGINE_INACTIVE = 'SALON_ENGINE_INACTIVE'

/**
 * The refusal of the approval of a statement of a company that is not a salon
 * anymore.
 *
 * The answer is 409 with the stable code, and it carries the sentence of the
 * reader in both languages of the product: the screen shows the sentence of
 * the language it reads, and the code lets it tell this refusal apart from
 * every other conflict.
 *
 * The refusal is written when the company left the salon WHILE the request
 * was running: the row of the company is the authority, and the request took
 * the lock of the cutover before it read it, so the request and the switch
 * cannot cross.
 */
export function salonEngineInactiveResponse(): NextResponse {
  return NextResponse.json(
    {
      error:
        'The salon commission engine of this company is no longer active. The statement was not approved.',
      code: SALON_ENGINE_INACTIVE,
      message: {
        en: 'The salon commission engine of this company is no longer active. The statement was not approved.',
        ar: 'لم يعد محرك عمولات الصالون في هذه الشركة نشطاً. لم تتم الموافقة على الكشف.',
      },
    },
    { status: 409 },
  )
}

/**
 * A refusal of the settlement with its stable code (contracts/api.md section 11).
 * No refusal of a failed settlement ever reports a paid statement.
 */
export function settlementRefusal(code: string, error: string, status: number): NextResponse {
  return NextResponse.json({ error, code }, { status })
}
