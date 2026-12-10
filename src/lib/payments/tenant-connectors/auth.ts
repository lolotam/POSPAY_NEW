import { NextResponse } from 'next/server'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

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

/**
 * The refusal of a branch-limited person, or null when the person may use the
 * screen.
 *
 * The payment connectors are a company screen (station 1.9b, disposition C):
 * the row has no branch, so there is nothing to narrow. The refusal runs here,
 * before the permission and before the owner are checked, so every route of
 * the family answers the same 403 to a branch-limited person instead of
 * depending on the order of the checks of the route.
 *
 * The scope of a person is loaded inside a tenant transaction, so the refusal
 * opens a short transaction that loads the scope and nothing else.
 */
async function refuseBranchLimitedPerson(
  session: CompanySession
): Promise<NextResponse | null> {
  try {
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })
    return null
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

/** Refuses the request when the session is not the owner of the company. */
export async function requireConnectorOwner(): Promise<ConnectorOwnerCheck> {
  const session = await authWithCompany()
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }

  const scopeRefusal = await refuseBranchLimitedPerson(session)
  if (scopeRefusal) {
    return { ok: false, response: scopeRefusal }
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
