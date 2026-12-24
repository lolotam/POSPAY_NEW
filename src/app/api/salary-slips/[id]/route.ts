import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { salarySlips, salarySlipComponents, employeeProfiles, users, payrollRuns, tenants } from '@/lib/db/schema'
import { and, asc, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateSalarySlipSchema } from '@/lib/validation/schemas/hr'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { authorizeSalonPayrollRead, redactSlipEvidenceForViewer } from '@/lib/payroll/draft'
import { AbortWrite } from '@/lib/idempotency/server'
import { requireFreshPayrollAuthorityWithScope, withPrivateNoStore } from '@/lib/payroll/transaction'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'viewPayroll')
    if (permError) return withPrivateNoStore(permError)

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
      const { id } = paramsParsed.data
      const tenantId = session.user.tenantId

      const auth = await authorizeSalonPayrollRead(db, session)
      if (!auth.ok) return auth.response
      const { isSalon, canProcess } = auth

      if (!isSalon) {
        const slip = await db.query.salarySlips.findFirst({
          where: and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.id, id)),
          with: {
            components: { orderBy: (c, { asc }) => [asc(c.sortOrder)] },
            employeeProfile: { with: { user: { columns: { id: true, fullName: true, email: true, role: true } } } },
          },
        })

        if (!slip) {
          return withPrivateNoStore(NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }))
        }

        return withPrivateNoStore(NextResponse.json(slip))
      }

      // Salon: explicit tenant-bound queries so no bank, tax or other personal
      // profile column can ever reach the response.
      const [slip] = await db
        .select()
        .from(salarySlips)
        .where(and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.id, id)))
        .limit(1)
      if (!slip) {
        return withPrivateNoStore(NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }))
      }

      const components = await db
        .select()
        .from(salarySlipComponents)
        .where(and(
          eq(salarySlipComponents.tenantId, tenantId),
          eq(salarySlipComponents.salarySlipId, slip.id),
        ))
        .orderBy(asc(salarySlipComponents.sortOrder), asc(salarySlipComponents.id))

      const [profileRow] = await db
        .select({
          id: employeeProfiles.id,
          userId: employeeProfiles.userId,
          employeeCode: employeeProfiles.employeeCode,
          department: employeeProfiles.department,
          designation: employeeProfiles.designation,
          employmentType: employeeProfiles.employmentType,
          fullName: users.fullName,
          email: users.email,
          role: users.role,
        })
        .from(employeeProfiles)
        .innerJoin(users, and(eq(users.tenantId, tenantId), eq(users.id, employeeProfiles.userId)))
        .where(and(eq(employeeProfiles.tenantId, tenantId), eq(employeeProfiles.id, slip.employeeProfileId)))
        .limit(1)

      let payrollRun: {
        id: string
        runNo: string
        status: string
        reviewVersion: number | null
        totalEmployees: number
        posting: unknown
      } | null = null
      if (slip.payrollRunId !== null) {
        const [runRow] = await db
          .select({
            id: payrollRuns.id,
            runNo: payrollRuns.runNo,
            status: payrollRuns.status,
            reviewVersion: payrollRuns.reviewVersion,
            totalEmployees: payrollRuns.totalEmployees,
            posting: payrollRuns.posting,
          })
          .from(payrollRuns)
          .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, slip.payrollRunId)))
          .limit(1)
        payrollRun = runRow ?? null
      }

      return withPrivateNoStore(
        NextResponse.json({
          ...slip,
          evidence: redactSlipEvidenceForViewer(slip.evidence, canProcess),
          components,
          payrollRun,
          employeeProfile: profileRow
            ? {
                id: profileRow.id,
                userId: profileRow.userId,
                employeeCode: profileRow.employeeCode,
                department: profileRow.department,
                designation: profileRow.designation,
                employmentType: profileRow.employmentType,
                user: {
                  id: profileRow.userId,
                  fullName: profileRow.fullName,
                  email: profileRow.email,
                  role: profileRow.role,
                },
              }
            : null,
        }),
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/salary-slips/[id]', error)
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to fetch salary slip' }, { status: 500 }))
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withPrivateNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const permError = requirePermission(session, 'processPayroll')
    if (permError) return withPrivateNoStore(permError)

    return await withTenant(session, async (db) => {
      await lockPayrollPeriods(db, session.user.tenantId)
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const [tenant] = await db
        .select({ businessType: tenants.businessType, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('share')
        .limit(1)
      if (!tenant) {
        return withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
      }
      if (tenant.businessType === 'salon') {
        if (tenant.status !== 'active') {
          return withPrivateNoStore(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
        }
        await requireFreshPayrollAuthorityWithScope(db, session)
      }

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return withPrivateNoStore(paramsParsed.response)
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, updateSalarySlipSchema)
      if (!parsed.success) return withPrivateNoStore(parsed.response)
      const body = parsed.data

      const existing = await db.query.salarySlips.findFirst({
        where: and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)),
      })

      if (!existing) {
        return withPrivateNoStore(NextResponse.json({ error: 'Salary slip not found' }, { status: 404 }))
      }

      if (existing.evidence !== null) {
        return withPrivateNoStore(NextResponse.json(
          { error: 'Salon salary slips cannot be edited directly', code: 'SALON_PAYROLL_WORKFLOW_REQUIRED' },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
        ))
      }

      if (existing.status !== 'draft') {
        return withPrivateNoStore(NextResponse.json({ error: 'Only draft slips can be edited' }, { status: 400 }))
      }

      const updateData: Record<string, unknown> = { updatedAt: new Date() }
      if (body.totalWorkingDays !== undefined) updateData.totalWorkingDays = String(body.totalWorkingDays)
      if (body.paymentDays !== undefined) updateData.paymentDays = String(body.paymentDays)
      if (body.paymentMethod !== undefined) updateData.paymentMethod = body.paymentMethod
      if (body.paymentReference !== undefined) updateData.paymentReference = body.paymentReference

      const [updated] = await db
        .update(salarySlips)
        .set(updateData)
        .where(and(eq(salarySlips.tenantId, session.user.tenantId), eq(salarySlips.id, id)))
        .returning()

      logAndBroadcast(session.user.tenantId, 'salary-slip', 'updated', id)

      return withPrivateNoStore(NextResponse.json(updated))
    })
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withPrivateNoStore(refusal)

    logError('api/salary-slips/[id]', error)
    return withPrivateNoStore(NextResponse.json({ error: 'Failed to update salary slip' }, { status: 500 }))
  }
}
