import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleDocuments, vehicleInventory, warehouses } from '@/lib/db/schema'
import { and, or, eq, lte, gte, sql, isNotNull, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { vehicleDocumentsExpiringSchema } from '@/lib/validation/schemas/vehicles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// GET documents expiring within N days (or already expired)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    const parsed = validateSearchParams(request, vehicleDocumentsExpiringSchema)
    if (!parsed.success) return parsed.response
    const { days } = parsed.data

    return await withTenant(session, async (db) => {
      const now = new Date()
      const futureDate = new Date()
      futureDate.setDate(futureDate.getDate() + days)

      const nowStr = now.toISOString().split('T')[0]
      const futureStr = futureDate.toISOString().split('T')[0]

      // Get documents that:
      // 1. Have an expiry date AND expiry date is within the range (now to now+days)
      // 2. OR are already expired (expiryDate < now OR isExpired = true)
      const conditions = [
        isNotNull(vehicleDocuments.expiryDate),
        or(
          // Expiring within N days (between now and future)
          and(
            gte(vehicleDocuments.expiryDate, nowStr),
            lte(vehicleDocuments.expiryDate, futureStr)
          ),
          // Already expired
          lte(vehicleDocuments.expiryDate, nowStr)
        ),
      ]

      // Station 1.9b, disposition W (B1a): a document belongs to the branch
      // of the stock location of its vehicle. A document without a vehicle
      // belongs to no branch, so only a company-wide person sees it. The
      // totals below are counted on the filtered rows (B10).
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(
          inArray(
            vehicleDocuments.id,
            db
              .select({ id: vehicleDocuments.id })
              .from(vehicleDocuments)
              .leftJoin(vehicleInventory, eq(vehicleDocuments.vehicleInventoryId, vehicleInventory.id))
              .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
              .where(scoped)
          )
        )
      }

      const result = await db.query.vehicleDocuments.findMany({
        where: and(...conditions),
        with: {
          vehicleInventory: true,
          vehicleImport: true,
          dealer: true,
          uploadedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [sql`${vehicleDocuments.expiryDate} ASC`],
      })

      return NextResponse.json({
        data: result,
        meta: {
          days,
          total: result.length,
          expired: result.filter(d => d.expiryDate && new Date(d.expiryDate) < now).length,
          expiringSoon: result.filter(d => d.expiryDate && new Date(d.expiryDate) >= now).length,
        },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-documents/expiring', error)
    return NextResponse.json({ error: 'Failed to fetch expiring documents' }, { status: 500 })
  }
}
