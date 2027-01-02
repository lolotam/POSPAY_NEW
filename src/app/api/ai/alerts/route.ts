import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, type CompanySession } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { aiAlerts } from '@/lib/db/schema'
import { desc, eq, and, sql, isNull, type SQL } from 'drizzle-orm'
import { validateBody } from '@/lib/validation/helpers'
import { updateAlertSchema } from '@/lib/validation/schemas/ai'
import { requirePermission } from '@/lib/auth/roles'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

/**
 * T03 (S112): an alert that came out of a system audit is an audit result.
 * It is read and changed under the effective viewActivityLogs grant, the
 * grant of /api/audit; manageSettings never grants it. Only a positive grant
 * permits those rows. A person without the grant is not refused the route,
 * and neither is one whose grants cannot be read: SEC-PERM-2 fails closed
 * for the protected permission alone. The ordinary alerts stay, and the
 * audit rows are kept out of every predicate, so a row the person may not
 * see is never listed, counted or changed. /api/audit itself keeps its 503.
 */
function auditAlertVisibility(session: CompanySession): SQL | undefined {
  // The audit rows carry an audit id in their metadata: the discriminator of /api/audit, negated.
  return requirePermission(session, 'viewActivityLogs') === null ? undefined : isNull(sql`${aiAlerts.metadata}->>'auditId'`)
}

export async function GET(request: NextRequest) {
  try {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const auditVisibility = auditAlertVisibility(session)

  const { searchParams } = new URL(request.url)
  const page = parseInt(searchParams.get('page') || '1')
  const pageSize = Math.min(parseInt(searchParams.get('pageSize') || '20'), 100)
  const type = searchParams.get('type')
  const unreadOnly = searchParams.get('unread') === 'true'
  const all = searchParams.get('all') === 'true'

  return await withTenant(session, async (db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const conditions = []

    // Don't show dismissed alerts
    conditions.push(isNull(aiAlerts.dismissedAt))

    // T03 (S112): without a positive grant the audit rows are not there, in
    // the rows and in every count alike.
    conditions.push(auditVisibility)

    if (type) {
      conditions.push(eq(aiAlerts.type, type as 'anomaly' | 'insight' | 'error' | 'suggestion'))
    }

    if (unreadOnly) {
      conditions.push(isNull(aiAlerts.readAt))
    }

    const whereClause = and(...conditions)

    if (all) {
      const alerts = await db
        .select()
        .from(aiAlerts)
        .where(whereClause)
        .orderBy(desc(aiAlerts.createdAt))
        .limit(50)

      return NextResponse.json(alerts)
    }

    const [{ count: totalCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiAlerts)
      .where(whereClause)

    const alerts = await db
      .select()
      .from(aiAlerts)
      .where(whereClause)
      .orderBy(desc(aiAlerts.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize)

    // Also get unread count
    const [{ count: unreadCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiAlerts)
      .where(and(isNull(aiAlerts.dismissedAt), isNull(aiAlerts.readAt), auditVisibility))

    return NextResponse.json({
      data: alerts,
      unreadCount,
      pagination: {
        page,
        pageSize,
        total: totalCount,
        totalPages: Math.ceil(totalCount / pageSize),
      },
    })
  })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// Mark alerts as read/dismissed
export async function PUT(request: NextRequest) {
  try {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const auditVisibility = auditAlertVisibility(session)

  return await withTenant(session, async (db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))
    const parsed = await validateBody(request, updateAlertSchema)
    if (!parsed.success) return parsed.response
    const { id, ids, action } = parsed.data

    const targetIds = ids || (id ? [id] : [])

    // T03 (S112): a row the person may not see answers like a row that is
    // not there: the same statement, and the same success for an excluded
    // id as for a missing one.
    for (const alertId of targetIds) {
      if (action === 'read') {
        await db.update(aiAlerts)
          .set({ readAt: new Date() })
          .where(and(eq(aiAlerts.id, alertId), auditVisibility))
      } else if (action === 'dismiss') {
        await db.update(aiAlerts)
          .set({ dismissedAt: new Date() })
          .where(and(eq(aiAlerts.id, alertId), auditVisibility))
      }
    }

    return NextResponse.json({ success: true })
  })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
