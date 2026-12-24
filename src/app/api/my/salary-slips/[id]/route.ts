import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import {
  authorizeOwnSalarySlipRead,
  loadPayslipProjectionById,
} from '@/lib/payroll/payslip'
import { withPrivateNoStore } from '@/lib/payroll/transaction'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'viewOwnPaySlips')
    if (permError) return withPrivateNoStore(permError)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
    const { id } = paramsParsed.data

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
        return withPrivateNoStore(
          NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }),
        )
      }

      return withPrivateNoStore(NextResponse.json(projection))
    })
  } catch (error) {
    logError('api/my/salary-slips/[id]', error)
    return withPrivateNoStore(
      NextResponse.json({ error: 'Failed to fetch salary slip' }, { status: 500 }),
    )
  }
}
