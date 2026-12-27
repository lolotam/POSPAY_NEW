import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { activityLogs, users } from '@/lib/db/schema'
import { eq, and, desc, gte, lte, sql, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation'
import { activityLogsListSchema } from '@/lib/validation/schemas/users'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { freshDeliveryPlatformAuthority, redactPlatformClearingAuditMetadata } from '@/lib/pos/delivery-platform-access'

// X4: GET activity logs with pagination and filters
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewActivityLogs')
    if (permError) return permError

    const parsed = validateSearchParams(request, activityLogsListSchema)
    if (!parsed.success) return parsed.response
    const { page, limit: parsedLimit, pageSize, entityType, action, userId, startDate, endDate } = parsed.data
    const limit = parsedLimit ?? pageSize ?? 50
    const offset = (page - 1) * limit

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // Build where conditions; the explicit tenant predicate stays alongside RLS (WSR-012).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const conditions: any[] = [eq(activityLogs.tenantId, session.user.tenantId)]

      if (entityType) {
        conditions.push(eq(activityLogs.entityType, entityType))
      }
      if (action) {
        if (action.includes(',')) {
          const actions = action.split(',').map(a => a.trim()) as (typeof activityLogs.action.enumValues[number])[]
          conditions.push(inArray(activityLogs.action, actions))
        } else {
          conditions.push(eq(activityLogs.action, action as typeof activityLogs.action.enumValues[number]))
        }
      }
      if (userId) {
        conditions.push(eq(activityLogs.userId, userId))
      }
      if (startDate) {
        conditions.push(gte(activityLogs.createdAt, new Date(startDate)))
      }
      if (endDate) {
        conditions.push(lte(activityLogs.createdAt, new Date(endDate + 'T23:59:59')))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count
      const [{ count }] = await db.select({ count: sql<number>`count(*)` })
        .from(activityLogs)
        .where(whereClause)

      // Get paginated results. The user of a row is joined with its tenant
      // predicate as well, so no relationship lookup crosses the company.
      const rows = await db.select({
        id: activityLogs.id,
        tenantId: activityLogs.tenantId,
        userId: activityLogs.userId,
        action: activityLogs.action,
        entityType: activityLogs.entityType,
        entityId: activityLogs.entityId,
        entityName: activityLogs.entityName,
        description: activityLogs.description,
        metadata: activityLogs.metadata,
        ipAddress: activityLogs.ipAddress,
        userAgent: activityLogs.userAgent,
        createdAt: activityLogs.createdAt,
        userFullName: users.fullName,
        userEmail: users.email,
      }).from(activityLogs)
        .leftJoin(users, and(
          eq(users.id, activityLogs.userId),
          eq(users.tenantId, session.user.tenantId),
        ))
        .where(whereClause)
        .orderBy(desc(activityLogs.createdAt))
        .limit(limit)
        .offset(offset)
      const logs = rows.map((row) => {
        const { userFullName, userEmail, ...log } = row
        return {
          ...log,
          user: log.userId && userFullName !== null
            ? { id: log.userId, fullName: userFullName, email: userEmail }
            : null,
        }
      })

      // 023 T023 (server-side projection, plan §5.9): two commercial
      // boundaries on this page. A delivery platform row carries the
      // commercial terms the owner saved — the accepted `commissionBps` of
      // every branch — readable only with the fresh commercial reporting
      // authority (owner or manager with `viewReports`, per Q1). An
      // `accounting_settings` audit row carries the platform clearing
      // mapping in its before/after metadata — readable only by the fresh
      // genuine owner (`configure`). Every other `viewActivityLogs` holder —
      // a `system_manager` included — receives those rows with the metadata
      // withheld or the clearing entries stripped. Each authority is read
      // only when the page actually has such a row, and the projection
      // happens here, before the answer is serialized, exactly like the rest
      // of the station's boundaries.
      const hasPlatformRows = logs.some((log) => log.entityType === 'delivery_platform')
      const hasSettingsAuditRows = logs.some((log) => log.entityType === 'accounting_settings')
      let projected = logs
      if (hasPlatformRows || hasSettingsAuditRows) {
        let platformCommercialGranted = true
        if (hasPlatformRows) {
          const decision = await freshDeliveryPlatformAuthority(db, session, 'viewCommercialReports')
          platformCommercialGranted = decision.kind === 'granted'
        }
        let settingsOwnerGranted = true
        if (hasSettingsAuditRows) {
          const decision = await freshDeliveryPlatformAuthority(db, session, 'configure')
          settingsOwnerGranted = decision.kind === 'granted'
        }
        projected = logs.map((log) => {
          if (log.entityType === 'delivery_platform' && !platformCommercialGranted) {
            return { ...log, metadata: null }
          }
          if (log.entityType === 'accounting_settings' && !settingsOwnerGranted) {
            return { ...log, metadata: redactPlatformClearingAuditMetadata(log.metadata) }
          }
          return log
        })
      }

      return NextResponse.json({
        logs: projected,
        pagination: {
          page,
          limit,
          total: Number(count),
          totalPages: Math.ceil(Number(count) / limit),
        },
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/activity-logs', error)
    return NextResponse.json({ error: 'Failed to fetch activity logs' }, { status: 500 })
  }
}
