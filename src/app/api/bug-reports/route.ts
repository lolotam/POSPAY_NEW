import { sanitizeErrorMessage, sanitizeUrl } from '@/lib/ai/error-sanitize'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { aiErrorLogs } from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { bugReportSchema } from '@/lib/validation/schemas/public'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const parsed = await validateBody(request, bugReportSchema)
      if (!parsed.success) return parsed.response
      const { title, description, severity, url, userAgent } = parsed.data
      const level = severity === 'critical' || severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'info'

      const [entry] = await db.insert(aiErrorLogs).values({
        tenantId: session.user.tenantId,
        level: level as 'error' | 'warning' | 'info',
        source: 'user-report',
        // SEC-AILOG (M5): a report is stored with its text passed through the
        // sanitizer: no query string of a url, no token in a path, no SQL, no
        // Postgres value.
        message: sanitizeErrorMessage(title),
        errorSource: 'user_report',
        reportedByUserId: session.user.id,
        userDescription: description ? sanitizeErrorMessage(description) : null,
        reportedUrl: sanitizeUrl(url),
        userAgent: userAgent || null,
        resolutionStatus: 'open',
        occurrenceCount: 1,
        lastOccurredAt: new Date(),
      }).returning()

      return NextResponse.json({ success: true, id: entry.id })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/bug-reports', error)
    return NextResponse.json({ error: 'Failed to submit bug report' }, { status: 500 })
  }
}

export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const reports = await db
        .select({
          id: aiErrorLogs.id,
          title: aiErrorLogs.message,
          description: aiErrorLogs.userDescription,
          severity: aiErrorLogs.level,
          url: aiErrorLogs.reportedUrl,
          status: aiErrorLogs.resolutionStatus,
          resolutionNotes: aiErrorLogs.resolutionNotes,
          createdAt: aiErrorLogs.createdAt,
        })
        .from(aiErrorLogs)
        .where(and(
          eq(aiErrorLogs.reportedByUserId, session.user.id),
          eq(aiErrorLogs.errorSource, 'user_report'),
        ))
        .orderBy(desc(aiErrorLogs.createdAt))
        .limit(50)

      return NextResponse.json(reports)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/bug-reports', error)
    return NextResponse.json({ error: 'Failed to fetch bug reports' }, { status: 500 })
  }
}
