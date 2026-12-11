import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'

/**
 * The branch scope of the caller (station 1.9c, part C, R-C1).
 *
 * The client cannot learn its own scope today: `users/[id]/scope` is
 * company-only and the JWT carries no scope. This route answers for the
 * CALLER ONLY, with no permission beyond the session, and returns nothing but
 * the mode and the branch ids the caller already acts in: no user id, no name
 * and no grant row.
 *
 * The scope is the one the tenant transaction runs with (`scopeOf` reads the
 * scope `withTenant` loaded), so the answer can never disagree with what the
 * API allows the caller to do.
 */
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async () => {
      const scope = scopeOf(session)
      if (scope.mode === 'company') {
        return NextResponse.json({ mode: 'company' })
      }
      return NextResponse.json({ mode: 'scoped', branchIds: [...scope.branchIds] })
    })
  } catch (error) {
    logError('api/my/scope', error)
    return NextResponse.json({ error: 'Failed to read the scope' }, { status: 500 })
  }
}
