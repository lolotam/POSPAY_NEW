import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { sales } from '@/lib/db/schema'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { mulDivMoney, sumMoney } from '@/lib/money'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'dealership') {
      return NextResponse.json({ error: 'This report is only available for dealership businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('fromDate')
    const toDate = searchParams.get('toDate')

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report
      // (station 1.9b, B2).
      const scope = scopeOf(session)
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The sale carries the branch it was made at, so the scope of the person
      // is the filter of the rows (station 1.9b, B2). The condition is
      // always true for a company-wide person, so their answer is the same.
      const salesScope = branchFilter(scope, sales.branchId) ?? sql`true`

      // Query vehicle warranties with related vehicle and sale info
      const rows = await db.execute(sql`
        SELECT
          vw.id,
          vw.warranty_type AS "warrantyType",
          vw.provider,
          vw.policy_number AS "policyNumber",
          vw.start_date AS "startDate",
          vw.end_date AS "endDate",
          vw.mileage_limit AS "mileageLimit",
          vw.coverage_details AS "coverageDetails",
          CAST(vw.price AS numeric) AS "price",
          vw.status,
          vw.created_at AS "createdAt",
          sales.invoice_no AS "invoiceNo",
          sales.customer_name AS "customerName",
          COALESCE(vm.name, '') AS "vehicleMake",
          COALESCE(vmod.name, '') AS "vehicleModel",
          vi.year AS "vehicleYear",
          vi.vin
        FROM vehicle_warranties vw
        JOIN sales ON sales.id = vw.sale_id
        JOIN vehicle_inventory vi ON vi.id = vw.vehicle_inventory_id
        LEFT JOIN vehicle_makes vm ON vm.id = vi.make_id
        LEFT JOIN vehicle_models vmod ON vmod.id = vi.model_id
        WHERE vw.tenant_id = ${session.user.tenantId}
          AND vw.created_at >= ${fromDate}::date
          AND vw.created_at < (${toDate}::date + interval '1 day')
          AND ${salesScope}
        ORDER BY vw.created_at DESC
      `)

      const data = (rows.rows || []).map((r: Record<string, unknown>) => ({
        id: r.id,
        warrantyType: r.warrantyType || 'N/A',
        provider: r.provider || 'N/A',
        policyNumber: r.policyNumber || '',
        startDate: r.startDate,
        endDate: r.endDate,
        mileageLimit: r.mileageLimit,
        coverageDetails: r.coverageDetails,
        // Money.
        price: moneyNumber(Number(r.price) || 0, currency),
        status: r.status,
        createdAt: utcTimestampToIso(r.createdAt),
        invoiceNo: r.invoiceNo,
        customerName: r.customerName || 'Walk-in',
        vehicleInfo: [r.vehicleYear, r.vehicleMake, r.vehicleModel].filter(Boolean).join(' '),
        vin: r.vin || '',
      }))

      const totalClaims = data.length
      // Money: the total and the average per claim are exact, at the tenant's
      // currency decimals.
      const totalCost = moneyNumber(
        sumMoney(data.map((d: { price: number }) => toAmountText(d.price)), currency),
        currency,
      )
      const avgCost = totalClaims > 0
        ? moneyNumber(mulDivMoney(totalCost, 1, totalClaims, currency), currency)
        : 0

      const byType: Record<string, number> = {}
      for (const d of data) {
        const t = String(d.warrantyType)
        byType[t] = (byType[t] || 0) + 1
      }

      return NextResponse.json({
        summary: {
          totalClaims,
          totalCost,
          avgCostPerClaim: avgCost,
        },
        byType,
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/warranty-tracker', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
