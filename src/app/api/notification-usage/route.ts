import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { eq, and, gte, sql } from 'drizzle-orm'
import { notificationLogs, smsSettings, emailSettings } from '@/lib/db/schema'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { errorResponse } from '@/lib/errors/response'

// GET - Get usage statistics for current tenant
export async function GET(request: Request) {
  try {
    const session = await authWithCompany()
    if (!session?.user?.tenantId) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const tenantId = session.user.tenantId
    const now = new Date()
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // Get settings for limits
      const [smsSettingsData] = await db
        .select()
        .from(smsSettings)
        .where(eq(smsSettings.tenantId, tenantId))

      const [emailSettingsData] = await db
        .select()
        .from(emailSettings)
        .where(eq(emailSettings.tenantId, tenantId))

      // Count SMS today
      const [smsTodayCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tenantId, tenantId),
            eq(notificationLogs.channel, 'sms'),
            gte(notificationLogs.createdAt, startOfDay)
          )
        )

      // Count SMS this month
      const [smsMonthCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tenantId, tenantId),
            eq(notificationLogs.channel, 'sms'),
            gte(notificationLogs.createdAt, startOfMonth)
          )
        )

      // Count Email today
      const [emailTodayCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tenantId, tenantId),
            eq(notificationLogs.channel, 'email'),
            gte(notificationLogs.createdAt, startOfDay)
          )
        )

      // Count Email this month
      const [emailMonthCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tenantId, tenantId),
            eq(notificationLogs.channel, 'email'),
            gte(notificationLogs.createdAt, startOfMonth)
          )
        )

      return NextResponse.json({
        sms: {
          sentToday: Number(smsTodayCount?.count) || 0,
          sentThisMonth: Number(smsMonthCount?.count) || 0,
          dailyLimit: smsSettingsData?.dailyLimit || 500,
          monthlyLimit: smsSettingsData?.monthlyLimit || 10000,
        },
        email: {
          sentToday: Number(emailTodayCount?.count) || 0,
          sentThisMonth: Number(emailMonthCount?.count) || 0,
          dailyLimit: emailSettingsData?.dailyLimit || 500,
          monthlyLimit: emailSettingsData?.monthlyLimit || 10000,
        },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/notification-usage', error)
    return errorResponse(
      request,
      { error: 'Failed to fetch usage' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}
