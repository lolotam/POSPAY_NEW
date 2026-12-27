import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { activityLogs, users } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { z } from 'zod'
import { scopeOf } from '@/lib/branches/scope'
import { documentBranches, documentInScope } from '@/lib/branches/document-scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { freshDeliveryPlatformAuthority, redactPlatformClearingAuditMetadata } from '@/lib/pos/delivery-platform-access'

const getActivitySchema = z.object({
  entityType: z.string().min(1).max(50), // e.g., 'purchase_order', 'work_order'
  entityId: z.string().uuid(),
})

// GET /api/document-activity?entityType=purchase_order&entityId=xxx
export async function GET(request: NextRequest) {
  try {
    const paramsParsed = validateSearchParams(request, getActivitySchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { entityType, entityId } = paramsParsed.data

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition P: the activity rows carry no branch, so the
      // document is loaded first and a scoped person who may not see it gets
      // the answer of a missing id (Carbon finding 1).
      if (!documentInScope(scopeOf(session), await documentBranches(db, entityType, entityId))) {
        return { error: NextResponse.json({ error: 'Document not found' }, { status: 404 }) }
      }

      const logs = await db
        .select({
          id: activityLogs.id,
          action: activityLogs.action,
          description: activityLogs.description,
          metadata: activityLogs.metadata,
          createdAt: activityLogs.createdAt,
          user: {
            fullName: users.fullName,
          },
        })
        .from(activityLogs)
        .leftJoin(users, eq(activityLogs.userId, users.id))
        .where(
          and(
            eq(activityLogs.entityType, entityType),
            eq(activityLogs.entityId, entityId)
          )
        )
        .orderBy(desc(activityLogs.createdAt))
        .limit(50)

      // The query restricts every row to this entity type. Platform metadata
      // includes the commission terms recorded before and after each change;
      // an accounting_settings audit carries the platform clearing mapping in
      // its before/after metadata — the field itself, even a null value,
      // discloses the mapping. Each is withheld per its own fresh authority:
      // commercial reporting for platform rows, genuine-owner configuration
      // for the settings audit.
      if (entityType === 'delivery_platform' && logs.length > 0) {
        const commercial = await freshDeliveryPlatformAuthority(db, session, 'viewCommercialReports')
        if (commercial.kind !== 'granted') {
          return { data: logs.map((log) => ({ ...log, metadata: null })) }
        }
      }
      if (entityType === 'accounting_settings' && logs.length > 0) {
        const clearing = await freshDeliveryPlatformAuthority(db, session, 'configure')
        if (clearing.kind !== 'granted') {
          return {
            data: logs.map((log) => ({ ...log, metadata: redactPlatformClearingAuditMetadata(log.metadata) })),
          }
        }
      }
      return { data: logs }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error instanceof NextResponse ? result.error : NextResponse.json({ error: 'Failed' }, { status: 500 })
    }

    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    // Station 1.9b, B14: the refusal of the branch scope and the missing
    // document are mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/document-activity/GET', error)
    return NextResponse.json({ error: 'Failed to fetch activity' }, { status: 500 })
  }
}
