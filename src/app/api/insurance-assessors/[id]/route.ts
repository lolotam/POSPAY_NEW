import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { insuranceAssessors } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateInsuranceAssessorSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET single insurance assessor
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const assessor = await db.query.insuranceAssessors.findFirst({
        where: eq(insuranceAssessors.id, id),
        with: {
          insuranceCompany: true,
        },
      })

      if (!assessor) {
        return NextResponse.json({ error: 'Assessor not found' }, { status: 404 })
      }

      return NextResponse.json(assessor)
    })
  } catch (error) {
    logError('api/insurance-assessors/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch insurance assessor' }, { status: 500 })
  }
}

// PUT update insurance assessor
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageInsuranceCompanies')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateInsuranceAssessorSchema)
      if (!parsed.success) return parsed.response
      const { insuranceCompanyId, name, phone, email, isActive } = parsed.data

      const [updated] = await db.update(insuranceAssessors)
        .set({
          insuranceCompanyId: insuranceCompanyId || null,
          name,
          phone: phone || null,
          email: email || null,
          isActive: isActive ?? true,
          updatedAt: new Date(),
        })
        .where(eq(insuranceAssessors.id, id))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Assessor not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'insurance-assessor', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/insurance-assessors/[id]', error)
    return NextResponse.json({ error: 'Failed to update insurance assessor' }, { status: 500 })
  }
}

// DELETE insurance assessor
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageInsuranceCompanies')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const [deleted] = await db.delete(insuranceAssessors)
        .where(eq(insuranceAssessors.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Assessor not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'insurance-assessor', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/insurance-assessors/[id]', error)
    return NextResponse.json({ error: 'Failed to delete insurance assessor' }, { status: 500 })
  }
}
