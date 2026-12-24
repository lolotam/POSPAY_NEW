import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { z } from 'zod'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { unitVocabularyRequestSchema } from '@/lib/validation/schemas/uom'
import { createUnit, listUnits, type UomActor } from '@/lib/uom/catalogue'
import type { UomQueryable } from '@/lib/uom/resolve'
import { uomErrorResponse, uomPermissionError, uomUnauthorizedResponse } from '@/lib/uom/http'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import type { CompanySession } from '@/lib/auth'
import type { PoolClient } from 'pg'

function actorOf(session: CompanySession): UomActor {
  return { tenantId: session.user.tenantId, userId: session.user.id ?? null }
}

function asQueryable(client: PoolClient): UomQueryable {
  return client as unknown as UomQueryable
}

// GET list the unit vocabulary of the company
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client) => {
      const flag = z.enum(['true', 'false']).optional()
      const parsed = validateSearchParams(request, z.object({ active: flag, isActive: flag })
        .refine(q => !q.active || !q.isActive || q.active === q.isActive))
      if (!parsed.success) return parsed.response
      const active = parsed.data.isActive ?? parsed.data.active
      const units = await listUnits(asQueryable(client), actorOf(session),
        active === undefined ? undefined : active === 'true')
      return { units }
    })
    if (!result) return uomUnauthorizedResponse()
    if (result instanceof NextResponse) return result
    return NextResponse.json(result)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/units-of-measure', error)
    return NextResponse.json({ error: 'Failed to list units of measure' }, { status: 500 })
  }
}

// POST create a unit of measure in the vocabulary
export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { tenantId: string; id: string; data: { unit: unknown } }> => {
      requireCompanyScreen(scopeOf(session))
      const permError = uomPermissionError(requirePermission(session, 'manageItems'))
      if (permError) return { error: permError }
      const parsed = await validateBody(request, unitVocabularyRequestSchema, { strictBody: true })
      if (!parsed.success) return { error: parsed.response }
      const unit = await createUnit(asQueryable(client), actorOf(session), parsed.data)
      return { tenantId: session.user.tenantId, id: unit.id, data: { unit } }
    })
    if (!result) return uomUnauthorizedResponse()
    if ('error' in result) return result.error
    broadcastChange(result.tenantId, 'unit-of-measure', 'created', result.id)
    return NextResponse.json(result.data)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/units-of-measure', error)
    return NextResponse.json({ error: 'Failed to create unit of measure' }, { status: 500 })
  }
}
