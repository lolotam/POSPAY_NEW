import { NextRequest, NextResponse } from 'next/server'
import { and, asc, eq } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { users, userRoleEnum } from '@/lib/db/schema'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'

/** The roles the `role` filter may name: the values of the `user_role` enum. */
type RoleValue = (typeof userRoleEnum.enumValues)[number]

/**
 * GET /api/users/directory — the staff directory of the company.
 *
 * The directory answers the pickers that only need to know WHO works in the
 * company: the id, the name and the role of every ACTIVE staff user of the
 * tenant, and nothing else. It never carries the email, the phone, the last
 * login or any other column of the user row.
 *
 * The read belongs to the tenant of the session: the query filters on that
 * tenant and runs inside the tenant transaction, so the staff of another
 * company never appears.
 *
 * Any signed-in staff user of the company may read it (Manage Users is not
 * needed): a cashier needs the names of the colleagues to talk to, not the
 * staff administration screen. A session without a staff user of the company
 * is answered with a 401.
 *
 * Query params:
 * - role: only the users of that role.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session?.user?.id || !session.user.tenantId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const roleFilter = new URL(request.url).searchParams.get('role')
    if (roleFilter && !(userRoleEnum.enumValues as readonly string[]).includes(roleFilter)) {
      return NextResponse.json({ error: 'Invalid role' }, { status: 400 })
    }

    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // The caller has to be a staff user of the company it asks for: a
      // session that carries no active user row of this tenant reads nothing.
      const [byId] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.tenantId, tenantId),
            eq(users.id, session.user.id),
            eq(users.isActive, true)
          )
        )
        .limit(1)

      // The session may carry the id of the account instead of the id of the
      // person of the company (src/lib/auth/resolve-user.ts), so the row is
      // looked up by the account when the id names no row of this company.
      let caller = byId
      if (!caller && session.user.accountId) {
        const [byAccount] = await db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.tenantId, tenantId),
              eq(users.accountId, session.user.accountId),
              eq(users.isActive, true)
            )
          )
          .limit(1)
        caller = byAccount
      }

      if (!caller) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }

      const conditions = [eq(users.tenantId, tenantId), eq(users.isActive, true)]
      if (roleFilter) conditions.push(eq(users.role, roleFilter as RoleValue))

      const directory = await db
        .select({ id: users.id, name: users.fullName, role: users.role })
        .from(users)
        .where(and(...conditions))
        .orderBy(asc(users.fullName))

      return NextResponse.json(directory)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/users/directory', error)
    return NextResponse.json({ error: 'Failed to fetch the staff directory' }, { status: 500 })
  }
}
