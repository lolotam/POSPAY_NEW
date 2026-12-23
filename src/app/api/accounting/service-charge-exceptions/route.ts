import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter, requireCompanyScreen, scopeOf } from '@/lib/branches'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { resolveTimeZone } from '@/i18n/formatting'
import { validateSearchParams } from '@/lib/validation/helpers'
import { serviceChargeExceptionsQuerySchema } from '@/lib/validation/schemas/accounting'
import { getServiceChargeExceptions } from '@/lib/accounting/service-charge-exceptions'
import { logError } from '@/lib/ai/error-logger'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The report belongs to the accounting screens: the effective
    // manageAccounting permission is enough. The default accounts_manager
    // holder reaches it without an extra viewReports grant.
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, serviceChargeExceptionsQuerySchema)
    if (!parsed.success) return parsed.response
    const fromDate = parsed.data.fromDate || undefined
    const toDate = parsed.data.toDate || undefined

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const scope = scopeOf(session)
      const branch = await resolveBranchFilter(db, session.user.tenantId, parsed.data.branchId ?? null, scope)
      if (!branch.ok) {
        return NextResponse.json(
          { error: branch.error, reason: branch.reason },
          { status: branch.status ?? 400 }
        )
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const settings = await getTenantPresentationSettings(db, session.user.tenantId)
      const timeZone = resolveTimeZone({ tenantTimeZone: settings.timezone })

      const report = await getServiceChargeExceptions(db, session.user.tenantId, {
        fromDate,
        toDate,
        branchId: branch.branchId,
        currency,
        timeZone,
      })

      return NextResponse.json({
        ...report,
        filters: { fromDate: fromDate ?? null, toDate: toDate ?? null, branchId: branch.branchId },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/service-charge-exceptions', error)
    return NextResponse.json({ error: 'Failed to fetch service charge exceptions' }, { status: 500 })
  }
}
