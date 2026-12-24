import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { withPrivateNoStore } from '@/lib/payroll/transaction'
import {
  authorizeOwnSalarySlipRead,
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

    const permError = requirePermission(session, 'viewOwnPaySlips')
    if (permError) return withPrivateNoStore(permError)

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const { id } = paramsParsed.data

    const locale = parsePayslipLocale(request.nextUrl.searchParams.get('locale'))
    if (locale === null) {
      return privateJson({ error: 'Invalid locale', code: 'INVALID_LOCALE' }, 400)
    }

    return await withTenant(session, async (db) => {
      const auth = await authorizeOwnSalarySlipRead(db, session)
      if (!auth.ok) return auth.response

      const projection = await loadPayslipProjectionById(
        db,
        session.user.tenantId,
        id,
        { ownUserId: auth.actor.id },
      )
      if (!projection) {
        return privateJson({ error: 'Salary slip not found' }, 404)
      }

      let pdf: Buffer
      try {
        pdf = await payslipPdf.renderPayslipPdf(projection, locale)
      } catch (error) {
        logError('api/my/salary-slips/[id]/pdf', error)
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
    logError('api/my/salary-slips/[id]/pdf', error)
    return privateJson(
      { error: 'Failed to generate salary slip PDF', code: 'PDF_GENERATION_FAILED' },
      500,
    )
  }
}
