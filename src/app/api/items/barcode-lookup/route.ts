import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouses } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { resolveExactBarcodeLookup } from '@/lib/uom/barcode'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse, uomPermissionError } from '@/lib/uom/http'
import { isValidUuid } from '@/lib/uom/snapshot'
import { validateSearchParams } from '@/lib/validation/helpers'
import { barcodeLookupSchema } from '@/lib/validation/schemas/items'

// GET /api/items/barcode-lookup?barcode=xxx&warehouseId=yyy&context=sale
// Exact barcode/PLU/unit-mapping lookup (station 6.1, plan 4.5): one
// authorised mapping or the specified refusal — never a fallback, never a
// write. `context=purchase` prices from the supplier document line, the
// supplier cost history or the item base cost.
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // An invalid warehouse identifier is an unavailable reference (plan 4.5),
    // not a generic query-parameter refusal, so it is checked before the
    // schema refusal of the remaining parameters.
    for (const [param, label] of [
      ['warehouseId', 'warehouse'],
      ['supplierId', 'supplier'],
      ['sourceLineId', 'source line'],
    ] as const) {
      const value = request.nextUrl.searchParams.get(param)
      if (value !== null && !isValidUuid(value)) {
        throw uomError('UOM_REFERENCE_INVALID', `The requested ${label} is not a valid identifier`)
      }
    }

    const parsed = validateSearchParams(request, barcodeLookupSchema)
    if (!parsed.success) return parsed.response
    const { barcode, warehouseId, context, supplierId, sourceLineId } = parsed.data

    // Purchase entry prices and sources are purchasing data: the person needs
    // the purchases permission before any of it is disclosed (FR-076).
    if (context === 'purchase') {
      const denied = uomPermissionError(requirePermission(session, 'managePurchases'))
      if (denied) return denied
    }

    return await withTenant(session, async (db) => {
      if (warehouseId) {
        // Station 1.9b: the stock that is read belongs to the stock location
        // of the request, so that location has to be inside the scope of the
        // person. A location of another branch is a 400 reference refusal
        // (FR-075), not a 403.
        const scope = scopeOf(session)
        const [warehouse] = await db
          .select({ id: warehouses.id, branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(
            eq(warehouses.id, warehouseId),
            eq(warehouses.tenantId, session.user.tenantId),
            warehouseBranchFilter(scope, warehouses.branchId),
          ))
          .limit(1)
        if (!warehouse) {
          throw uomError('UOM_REFERENCE_INVALID', 'The requested warehouse is unavailable or outside your scope')
        }
        // The row the scoped filter matched is re-checked directly, so the
        // refusal never depends on the filter alone.
        requireBranchAccess(scope, warehouse.branchId)
      }

      const result = await resolveExactBarcodeLookup(db, {
        tenantId: session.user.tenantId,
        barcode,
        warehouseId: warehouseId ?? null,
        context,
        supplierId: supplierId ?? null,
        sourceLineId: sourceLineId ?? null,
        scope: scopeOf(session),
      })
      return NextResponse.json(result)
    })
  } catch (error) {
    // The stable refusal contract of station 6.1 comes before every generic
    // handler: UOM_BARCODE_NOT_FOUND, UOM_BARCODE_AMBIGUOUS, UOM_UNIT_INACTIVE,
    // UOM_CONTEXT_NOT_ALLOWED and UOM_REFERENCE_INVALID reach the client with
    // their binding status and code.
    const refusal = uomErrorResponse(error)
    if (refusal) return refusal
    // A refusal of the branch scope is a 403 with a stable reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    console.error('Barcode lookup error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
