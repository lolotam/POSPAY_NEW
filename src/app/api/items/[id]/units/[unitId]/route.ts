import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { deleteItemUnit, type UomActor } from '@/lib/uom/catalogue'
import type { UomQueryable } from '@/lib/uom/resolve'
import { uomErrorResponse, uomPermissionError, uomUnauthorizedResponse } from '@/lib/uom/http'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import type { CompanySession } from '@/lib/auth'
import type { PoolClient } from 'pg'

function actorOf(session: CompanySession): UomActor {
  return { tenantId: session.user.tenantId, userId: session.user.id ?? null }
}

function asQueryable(client: PoolClient): UomQueryable {
  return client as unknown as UomQueryable
}

// DELETE an unreferenced alternative unit mapping of an item
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; unitId: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { data: { deleted: boolean; itemUnitId: string; unitId: string }; itemId: string; tenantId: string }> => {
      requireCompanyScreen(scopeOf(session))
      const permError = uomPermissionError(requirePermission(session, 'manageItems'))
      if (permError) return { error: permError }
      const { id, unitId } = await params
      const deleted = await deleteItemUnit(asQueryable(client), actorOf(session), id, unitId)
      return { data: deleted, itemId: id, tenantId: session.user.tenantId }
    })
    if (!result) return uomUnauthorizedResponse()
    if ('error' in result) return result.error
    broadcastChange(result.tenantId, 'item', 'updated', result.itemId)
    return NextResponse.json(result.data)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items/[id]/units/[unitId]', error)
    return NextResponse.json({ error: 'Failed to delete item unit' }, { status: 500 })
  }
}
