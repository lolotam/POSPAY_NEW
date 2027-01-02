import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { getChartKeys, fetchChartData } from '@/lib/workspace/metrics'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { LOCALE_COOKIE, toAppLocale, type AppLocale } from '@/i18n/config'
import { createFormatting, resolveDateFormat, resolveTimeFormat, resolveTimeZone } from '@/i18n/formatting'
import { loadNamespace } from '@/i18n/messages'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'

/**
 * The language of a chart that names none.
 *
 * The labels of the charts were built in English before the station, so a
 * request that carries no language keeps the labels it always had.
 */
const LEGACY_CHART_LOCALE: AppLocale = 'en'

/**
 * The language of a chart request.
 *
 * The cookie of the screen decides, because the cookie is the choice the
 * user made. The screen states its own language as well, for the request
 * that carries no cookie: the language of the account is the one the screen
 * is written in.
 */
function resolveChartLocale(request: NextRequest): AppLocale {
  const cookie = request.cookies.get(LOCALE_COOKIE)?.value
  const asked = request.nextUrl.searchParams.get('locale')

  return toAppLocale(cookie) ?? toAppLocale(asked) ?? LEGACY_CHART_LOCALE
}

/**
 * A word of the workspace namespace, by its path.
 *
 * A path the language does not name is the path itself, so the caller can
 * tell a missing word from a real one.
 */
function wordOf(messages: unknown, path: string): string {
  const value = path.split('.').reduce<unknown>(
    (node, key) => (node as Record<string, unknown> | undefined)?.[key],
    messages,
  )

  return typeof value === 'string' ? value : path
}

// GET chart data for a given chart key
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the workspace screens have no branch
      // dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const key = request.nextUrl.searchParams.get('key')
      if (!key) {
        return NextResponse.json({ error: 'key parameter is required' }, { status: 400 })
      }

      if (key === 'purchase_orders_by_status') {
        const permissionError = requirePermission(session, 'managePurchases')
        if (permissionError) return permissionError
      }

      const allowedKeys = getChartKeys()
      if (!allowedKeys.includes(key)) {
        return NextResponse.json({ error: 'Invalid chart key' }, { status: 400 })
      }

      // The presentation of the chart is resolved once, before the chart
      // runs: the settings of the tenant are read with one query and the
      // formatters of the language are built once, so the points of the
      // chart never read a setting of their own.
      const locale = resolveChartLocale(request)
      const settings = await getTenantPresentationSettings(db, session.user.tenantId)
      const formatting = createFormatting({
        locale,
        channel: 'screen',
        dateFormat: resolveDateFormat(settings.dateFormat, locale),
        timeFormat: resolveTimeFormat(settings.timeFormat),
        timeZone: resolveTimeZone({ tenantTimeZone: settings.timezone }),
        currency: settings.currency,
        referenceTime: new Date(),
      })
      const workspace = await loadNamespace(locale, 'workspace')

      // The scope comes first, the tenant id last (station 1.9b and
      // station 3.4): the scope narrows the branches of the chart and the
      // tenant id decides the currency of the amounts.
      const data = await fetchChartData(scopeOf(session), db, key, session.user.tenantId, {
        formatting,
        t: (path: string) => wordOf(workspace, path),
      })
      if (!data) {
        return NextResponse.json({ error: 'Chart data not found' }, { status: 404 })
      }
      return NextResponse.json(data)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/workspace/chart-data', error)
    return NextResponse.json({ error: 'Failed to fetch chart data' }, { status: 500 })
  }
}
