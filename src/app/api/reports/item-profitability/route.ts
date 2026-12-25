import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { getItemProfitability } from '@/lib/reports/inventory'
import { dateStringSchema } from '@/lib/validation/schemas/common'

const dateRangeSchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
})

export async function GET(request: NextRequest) {
  const session = await authWithCompany()
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'viewReports')
  if (permError) return permError

  const tenantId = session.user.tenantId
  const searchParams = request.nextUrl.searchParams

  const fromDateParam = searchParams.get('fromDate')
  const toDateParam = searchParams.get('toDate')

  if (!fromDateParam || !toDateParam) {
    return NextResponse.json(
      { error: 'fromDate and toDate are required' },
      { status: 400 }
    )
  }
  const dates = dateRangeSchema.safeParse({ fromDate: fromDateParam, toDate: toDateParam })
  if (!dates.success) {
    return NextResponse.json(
      {
        error: 'fromDate and toDate must be real calendar dates in YYYY-MM-DD format',
        details: dates.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 }
    )
  }
  const { fromDate, toDate } = dates.data

  const categoryId = searchParams.get('categoryId') || undefined

  // Validate UUID format for optional ID params
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (categoryId && !UUID_RE.test(categoryId)) {
    return NextResponse.json({ error: 'Invalid categoryId format' }, { status: 400 })
  }

  const result = await withTenant(session, async (db) => {
    // The scope of the person decides the branches of the report
    // (station 1.9b, B5 and B2).
    const scope = scopeOf(session)
    const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, tenantId)
    return getItemProfitability(db, tenantId, { fromDate, toDate, timeZone, categoryId }, currency, scope)
  })

  return NextResponse.json(result)
}
