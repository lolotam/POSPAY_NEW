import { NextResponse } from 'next/server'
import { isSalonBusinessType } from '@/lib/business-type'

/**
 * The refusal of a route of a salon feature for a company that is not a salon.
 *
 * The answer is 404 and not 403: a company of another business type does not
 * learn that the route exists, and nothing of the company is read before the
 * refusal.
 *
 * @param businessType - The business type of the company of the request
 * @returns The refusal, or null when the company is a salon
 */
export function requireSalonBusinessType(businessType?: string | null): NextResponse | null {
  if (isSalonBusinessType(businessType)) return null
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}

/**
 * The refusal of a route of the LEGACY commission engine for a company that
 * is a salon.
 *
 * The legacy engine (the rates of the workshop, the matrix, the payouts) and
 * the engine of the salon (the plans and the statements) are two different
 * engines, and a company runs exactly one of them. A salon runs the engine of
 * the plans, so the routes of the legacy engine answer 404 to a salon, the
 * way the routes of the plans answer 404 to a company that is not a salon.
 *
 * The answer is 404 and not 403: a salon does not learn that the route
 * exists, and nothing of the company is read before the refusal.
 *
 * The refusal keys ONLY on the business type of the company. It never looks at
 * the rows of the activation table: a company of another business type that
 * carries such a row still does not own the legacy engine.
 *
 * @param businessType - The business type of the company of the request
 * @returns The refusal, or null when the company does not run the salon engine
 */
export function requireNonSalonBusinessType(businessType?: string | null): NextResponse | null {
  if (!isSalonBusinessType(businessType)) return null
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}
