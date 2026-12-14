import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { itemSerialNumbers, warehouses } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'

// GET /api/serial-numbers/by-ids?ids=uuid1,uuid2,...
// Returns [{id, serialNumber}] for display on receipts
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const idsParam = request.nextUrl.searchParams.get('ids')
    if (!idsParam) {
      return NextResponse.json([])
    }

    const ids = idsParam.split(',').filter(Boolean).slice(0, 100) // Cap at 100
    if (ids.length === 0) {
      return NextResponse.json([])
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a scoped person sees only the serial numbers of the
      // stock locations of their own branches.
      const conditions = [eq(itemSerialNumbers.tenantId,session.user.tenantId),inArray(itemSerialNumbers.id, ids)]
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) conditions.push(scoped)

      const serials = await db.select({
        id: itemSerialNumbers.id,
        serialNumber: itemSerialNumbers.serialNumber,
      })
        .from(itemSerialNumbers)
        .leftJoin(warehouses, and(eq(warehouses.tenantId,session.user.tenantId),eq(itemSerialNumbers.warehouseId, warehouses.id)))
        .where(and(...conditions))

      return NextResponse.json(serials)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/serial-numbers/by-ids', error)
    return NextResponse.json({ error: 'Failed to fetch serial numbers' }, { status: 500 })
  }
}
