import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission, type Permission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { itemUnitsConfigurationRequestSchema } from '@/lib/validation/schemas/uom'
import { uomError } from '@/lib/uom/errors'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { configureItemUnits, getItemUnitsView, type UomActor } from '@/lib/uom/catalogue'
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

// The unit selection of a transaction follows the permission of that transaction;
// the configuration screen (no context) follows catalogue management.
function readPermissionFor(context: string | null): Permission {
  if (context === 'sale') return 'createSales'
  if (context === 'customer-return') return 'processReturns'
  if (context === 'purchase' || context === 'supplier-return') return 'managePurchases'
  if (context === 'consumption') return 'manageInventory'
  return 'manageItems'
}

// GET the unit configuration view of an item
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { data: Record<string, unknown> }> => {
      const context = new URL(request.url).searchParams.get('context')
      const permError = uomPermissionError(requirePermission(session, readPermissionFor(context)))
      if (permError) return { error: permError }
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) throw uomError('UOM_REFERENCE_INVALID')
      const view = await getItemUnitsView(asQueryable(client), actorOf(session), paramsParsed.data.id, context)
      return { data: view }
    })
    if (!result) return uomUnauthorizedResponse()
    if ('error' in result) return result.error
    return NextResponse.json(result.data)
  } catch (error) {
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/items/[id]/units', error)
    return NextResponse.json({ error: 'Failed to fetch item units' }, { status: 500 })
  }
}

// PUT save the complete unit configuration of an item atomically
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, _db, client): Promise<{ error: NextResponse } | { data: Record<string, unknown>; itemId: string; tenantId: string }> => {
      requireCompanyScreen(scopeOf(session))
      const permError = uomPermissionError(requirePermission(session, 'manageItems'))
      if (permError) return { error: permError }
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) throw uomError('UOM_REFERENCE_INVALID')
      const parsed = await validateBody(request, itemUnitsConfigurationRequestSchema, { strictBody: true })
      if (!parsed.success) return { error: parsed.response }
      const view = await configureItemUnits(asQueryable(client), actorOf(session), paramsParsed.data.id, parsed.data)
      return { data: view, itemId: paramsParsed.data.id, tenantId: session.user.tenantId }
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
    logError('api/items/[id]/units', error)
    return NextResponse.json({ error: 'Failed to save item units' }, { status: 500 })
  }
}
