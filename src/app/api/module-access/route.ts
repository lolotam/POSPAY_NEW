import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { moduleAccess } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { updateModuleAccessSchema } from '@/lib/validation/schemas/settings'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { endSessionsWhere, notifySessionsEnded, peopleWithRole, type EndedSessions } from '@/lib/auth/session-bump'

export async function GET(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const result = await db.query.moduleAccess.findMany({
        orderBy: (m, { asc }) => [asc(m.moduleKey), asc(m.role)],
      })

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/module-access', error)
    return NextResponse.json({ error: 'Failed to fetch module access' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageModuleAccess')
    if (permError) return permError

    const outcome = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, updateModuleAccessSchema)
      if (!parsed.success) return parsed.response
      const { entries } = parsed.data

      // The roles whose row really changes: only those end the sessions of their
      // people (#6b). A row that was not there is a change of the matrix, whatever
      // it says.
      const changedRoles = new Set<string>()
      for (const entry of entries) {
        const existing = await db.query.moduleAccess.findFirst({
          where: and(
            eq(moduleAccess.moduleKey, entry.moduleKey),
            eq(moduleAccess.role, entry.role as typeof moduleAccess.role.enumValues[number]),
          ),
        })

        if (existing) {
          if (existing.isEnabled !== entry.isEnabled) changedRoles.add(entry.role)
          await db
            .update(moduleAccess)
            .set({
              isEnabled: entry.isEnabled,
              updatedBy: session.user.id,
              updatedAt: new Date(),
            })
            .where(eq(moduleAccess.id, existing.id))
        } else {
          changedRoles.add(entry.role)
          await db.insert(moduleAccess).values({
            tenantId: session.user.tenantId,
            moduleKey: entry.moduleKey,
            role: entry.role as typeof moduleAccess.role.enumValues[number],
            isEnabled: entry.isEnabled,
            updatedBy: session.user.id,
          })
        }
      }

      // The matrix of the modules is read with the role of the row, whatever
      // custom role the person holds: the sessions of the people of a changed
      // role end in the SAME transaction as the write.
      const ended: EndedSessions[] = []
      for (const role of changedRoles) {
        ended.push(...(await endSessionsWhere(db, peopleWithRole(session.user.tenantId, role))))
      }

      const result = await db.query.moduleAccess.findMany({
        orderBy: (m, { asc }) => [asc(m.moduleKey), asc(m.role)],
      })

      return { result, ended }
    })

    if (outcome instanceof NextResponse) return outcome

    // The live connections of the people whose sessions ended close after the commit.
    notifySessionsEnded(outcome.ended)
    logAndBroadcast(session.user.tenantId, 'module-access', 'updated', 'bulk')

    return NextResponse.json(outcome.result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/module-access', error)
    return NextResponse.json({ error: 'Failed to update module access' }, { status: 500 })
  }
}
