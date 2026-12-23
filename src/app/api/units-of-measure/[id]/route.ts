import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { unitVocabularyRequestSchema } from '@/lib/validation/schemas/uom'
import { deleteUnit, updateUnit, type UomActor } from '@/lib/uom/catalogue'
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

// PUT update the bilingual names or activation of a unit of measure
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { tenantId: string; id: string; data: { unit: unknown } }> => {
      requireCompanyScreen(scopeOf(session))
      const permError = uomPermissionError(requirePermission(session, 'manageItems'))
      if (permError) return { error: permError }
      const parsed = await validateBody(request, unitVocabularyRequestSchema, { strictBody: true })
      if (!parsed.success) return { error: parsed.response }
      const { id } = await params
      const unit = await updateUnit(asQueryable(client), actorOf(session), id, parsed.data)
      return { tenantId: session.user.tenantId, id, data: { unit } }
    })
    if (!result) return uomUnauthorizedResponse()
    if ('error' in result) return result.error
    broadcastChange(result.tenantId, 'unit-of-measure', 'updated', result.id)
    return NextResponse.json(result.data)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/units-of-measure/[id]', error)
    return NextResponse.json({ error: 'Failed to update unit of measure' }, { status: 500 })
  }
}

// DELETE an unreferenced unit of measure
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { tenantId: string; id: string; data: { deleted: true } }> => {
      requireCompanyScreen(scopeOf(session))
      const permError = uomPermissionError(requirePermission(session, 'manageItems'))
      if (permError) return { error: permError }
      const { id } = await params
      await deleteUnit(asQueryable(client), actorOf(session), id)
      return { tenantId: session.user.tenantId, id, data: { deleted: true } }
    })
    if (!result) return uomUnauthorizedResponse()
    if ('error' in result) return result.error
    broadcastChange(result.tenantId, 'unit-of-measure', 'deleted', result.id)
    return NextResponse.json(result.data)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/units-of-measure/[id]', error)
    return NextResponse.json({ error: 'Failed to delete unit of measure' }, { status: 500 })
  }
}
