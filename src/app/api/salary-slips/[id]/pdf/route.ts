import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { localUser } from '@/lib/attendance/access'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { loadBranchScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { salarySlips, tenants } from '@/lib/db/schema'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { withPrivateNoStore } from '@/lib/payroll/transaction'
import {
  loadPayslipProjectionById,
  parsePayslipLocale,
  sanitizePayslipFilename,
} from '@/lib/payroll/payslip'
import * as payslipPdf from '@/lib/payroll/pdf'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const privateJson = (body: Record<string, unknown>, status: number): NextResponse =>
  withPrivateNoStore(NextResponse.json(body, { status }))

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return privateJson({ error: 'Unauthorized' }, 401)
    }

    const permError = requirePermission(session, 'viewPayroll')
    if (permError) return withPrivateNoStore(permError)

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema, request)
      if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
      const { id } = paramsParsed.data

      const locale = parsePayslipLocale(request.nextUrl.searchParams.get('locale'))
      if (locale === null) {
        return privateJson({ error: 'Invalid locale', code: 'INVALID_LOCALE' }, 400)
      }

      const tenantId = session.user.tenantId

      const [tenant] = await db
        .select({ id: tenants.id, status: tenants.status, businessType: tenants.businessType })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1)
      if (!tenant || (tenant.businessType === 'salon' && tenant.status !== 'active')) {
        return privateJson({ error: 'Forbidden' }, 403)
      }

      const actor = await localUser(db, tenantId, session.user.id, session.user.accountId)
      if (!actor || (actor.accountId !== null && actor.membershipId === null)) {
        return privateJson({ error: 'Forbidden' }, 403)
      }

      const decision = await requireFreshPermission(db, {
        userId: actor.id,
        accountId: actor.accountId,
        permission: 'viewPayroll',
      })
      if (decision.kind !== 'granted') {
        return privateJson({ error: 'Forbidden' }, 403)
      }

      const freshScope = await loadBranchScope(db, tenantId, actor.id)
      requireCompanyScreen(freshScope)

      const [slipRow] = await db
        .select({ id: salarySlips.id, status: salarySlips.status })
        .from(salarySlips)
        .where(and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.id, id)))
        .limit(1)
      if (!slipRow) {
        return privateJson({ error: 'Salary slip not found' }, 404)
      }
      if (slipRow.status !== 'submitted') {
        return privateJson(
          {
            error: 'Only submitted salary slips can be downloaded as PDF',
            code: 'SALARY_SLIP_NOT_SUBMITTED',
          },
          409,
        )
      }

      const projection = await loadPayslipProjectionById(db, tenantId, id)
      if (!projection) {
        return privateJson({ error: 'Salary slip not found' }, 404)
      }

      let pdf: Buffer
      try {
        pdf = await payslipPdf.renderPayslipPdf(projection, locale)
      } catch (error) {
        logError('api/salary-slips/[id]/pdf', error)
        return privateJson(
          { error: 'Failed to generate salary slip PDF', code: 'PDF_GENERATION_FAILED' },
          500,
        )
      }

      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${sanitizePayslipFilename(projection.slipNo, locale)}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)
    logError('api/salary-slips/[id]/pdf', error)
    return privateJson(
      { error: 'Failed to generate salary slip PDF', code: 'PDF_GENERATION_FAILED' },
      500,
    )
  }
}
