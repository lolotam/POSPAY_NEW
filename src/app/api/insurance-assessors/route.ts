import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceAssessors, insuranceCompanies } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { insuranceAssessorsListSchema, createInsuranceAssessorSchema } from '@/lib/validation/schemas/insurance'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET all insurance assessors for the tenant
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, insuranceAssessorsListSchema)
    if (!parsed.success) return parsed.response
    const { insuranceCompanyId } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const result = await db.query.insuranceAssessors.findMany({
        with: {
          insuranceCompany: true,
        },
        orderBy: (assessors, { asc }) => [asc(assessors.name)],
      })

      // Filter by insurance company if provided
      const filteredResult = insuranceCompanyId
        ? result.filter(a => a.insuranceCompanyId === insuranceCompanyId)
        : result

      return NextResponse.json(filteredResult)
    })
  } catch (error) {
    logError('api/insurance-assessors', error)
    return NextResponse.json({ error: 'Failed to fetch insurance assessors' }, { status: 500 })
  }
}

// POST create new insurance assessor
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check permission
    const permError = requirePermission(session, 'manageInsuranceCompanies')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, createInsuranceAssessorSchema)
      if (!parsed.success) return parsed.response
      const { insuranceCompanyId, name, phone, email } = parsed.data

      // Validate insuranceCompanyId belongs to tenant (RLS scopes the query)
      if (insuranceCompanyId) {
        const company = await db.query.insuranceCompanies.findFirst({
          where: eq(insuranceCompanies.id, insuranceCompanyId),
        })
        if (!company) {
          return NextResponse.json({ error: 'Invalid insurance company' }, { status: 400 })
        }
      }

      const [newAssessor] = await db.insert(insuranceAssessors).values({
        tenantId: session.user.tenantId,
        insuranceCompanyId: insuranceCompanyId || null,
        name,
        phone: phone || null,
        email: email || null,
      }).returning()

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'insurance-assessor', 'created', newAssessor.id)

      return NextResponse.json(newAssessor)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/insurance-assessors', error)
    return NextResponse.json({ error: 'Failed to create insurance assessor' }, { status: 500 })
  }
}
