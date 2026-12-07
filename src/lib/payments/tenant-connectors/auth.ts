import { NextResponse } from 'next/server'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'

/**
 * The check every route of the payment connectors of a company starts with.
 *
 * Two things have to hold, and they are two different things:
 *
 * - the session has to carry the permission `managePaymentConnectors`;
 * - the session has to be the owner of the company.
 *
 * The permission alone is not enough: a custom role may carry it, and the
 * credentials of the provider are the money of the company. The owner check
 * is written here and not left to the permission, so no route of this family
 * can forget it.
 */

/** The result of the check of the owner of a company. */
export type ConnectorOwnerCheck =
  | { ok: true; session: CompanySession }
  | { ok: false; response: NextResponse }

/** Refuses the request when the session is not the owner of the company. */
export async function requireConnectorOwner(): Promise<ConnectorOwnerCheck> {
  const session = await authWithCompany()
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }

  const permissionError = requirePermission(session, 'managePaymentConnectors')
  if (permissionError) {
    return { ok: false, response: permissionError }
  }

  if (session.user.role !== 'owner') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Insufficient permissions', code: 'OWNER_ONLY' },
        { status: 403 },
      ),
    }
  }

  return { ok: true, session }
}
