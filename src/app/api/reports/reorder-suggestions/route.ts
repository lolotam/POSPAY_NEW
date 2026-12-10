import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getReorderSuggestions } from '@/lib/reports/inventory'

export async function GET(request: NextRequest) {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'viewReports')
  if (permError) return permError

  const { searchParams } = new URL(request.url)
  const warehouseId = searchParams.get('warehouseId') || undefined
  const supplierId = searchParams.get('supplierId') || undefined

  const result = await withTenant(session, async (db) => {
    // The scope of the person decides the branches of the report
    // (station 1.9b, B5 and B2).
    const scope = scopeOf(session)
    const currency = await getTenantCurrency(db, session.user.tenantId)
    return getReorderSuggestions(db, session.user.tenantId, { warehouseId, supplierId }, currency, scope)
  })

  return NextResponse.json(result)
}
