import { NextResponse } from 'next/server'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { requirePermission, type Permission } from '@/lib/auth/roles'
import { isServiceCapableBusinessType } from '@/lib/business-type'

/** The permission that opens the module of the service center. */
export const SERVICE_CENTER_PERMISSION: Permission = 'manageAppointments'

/**
 * The refusal of a route of the module of the service center for a company
 * that does not own the module.
 *
 * The answer is 404 and not 403: a company of another business type does not
 * learn that the route exists, and nothing of the company is read before the
 * refusal.
 *
 * @param businessType - The business type of the company of the request
 * @returns The refusal, or null when the company owns the module
 */
export function requireServiceCenterBusinessType(
  businessType?: string | null,
): NextResponse | null {
  if (isServiceCapableBusinessType(businessType)) return null
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}

/**
 * The refusal of a route of the module of the service center, read from the
 * session of the request.
 *
 * The order of the refusals is the order of the house (station 4.13, the
 * staff file): the session is read first and a request without a session is
 * refused with 401, then the permission of the module is read and a person
 * that does not hold it is refused with 403, and only then the business type
 * of the company is read: a company that does not own the module is refused
 * with 404, so the route does not disclose that it exists.
 *
 * @param permission - The permission that opens the module
 * @returns The refusal, or null when the company owns the module
 */
export async function requireServiceCenterSession(
  permission: Permission = SERVICE_CENTER_PERMISSION,
): Promise<NextResponse | null> {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, permission)
  if (permError) return permError

  return requireServiceCenterBusinessType(session.user.businessType)
}

/**
 * The session of the request and the refusal of the module of the service
 * center, in ONE read of the session.
 *
 * A handler that writes has to use the SAME session as the one the guard read:
 * a second read of the session is a second answer of the server, and the
 * business type of the company may have changed between the two answers
 * (TOCTOU). The handler therefore takes the session from the guard and runs
 * its transaction on it.
 *
 * The refusals keep the order of the house: the session (401), the permission
 * of the module (403), and the business type of the company (404).
 */
export async function openServiceCenterSession(
  permission: Permission = SERVICE_CENTER_PERMISSION,
): Promise<{ session: CompanySession | null; refusal: NextResponse | null }> {
  const session = await authWithCompany()
  if (!session) {
    return {
      session: null,
      refusal: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }

  const permError = requirePermission(session, permission)
  if (permError) return { session: null, refusal: permError }

  const businessRefusal = requireServiceCenterBusinessType(session.user.businessType)
  if (businessRefusal) return { session: null, refusal: businessRefusal }

  return { session, refusal: null }
}
