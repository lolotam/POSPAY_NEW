import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleDocuments, vehicleInventory, warehouses } from '@/lib/db/schema'
import { eq, and, desc, sql, or, ilike, inArray } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { vehicleDocumentsListSchema, createVehicleDocumentSchema } from '@/lib/validation/schemas/vehicles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { lockRowsNamingUrl } from '@/lib/files/reuse-lock'

// GET all vehicle documents for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, vehicleDocumentsListSchema)
    if (!parsed.success) return parsed.response
    const { vehicleInventoryId, vehicleImportId, dealerId, documentType, status, search, page, pageSize, all } = parsed.data

    return await withTenant(session, async (db) => {
      const conditions = []

      // Station 1.9b, disposition W (B1a): a document belongs to the branch of
      // the stock location of its vehicle. A document without a vehicle (a
      // document of an import or of a dealer) belongs to no branch, so only
      // a company-wide person sees it. The count and the rows carry the same
      // filter (B10).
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

      if (vehicleInventoryId) {
        conditions.push(eq(vehicleDocuments.vehicleInventoryId, vehicleInventoryId))
      }
      if (vehicleImportId) {
        conditions.push(eq(vehicleDocuments.vehicleImportId, vehicleImportId))
      }
      if (dealerId) {
        conditions.push(eq(vehicleDocuments.dealerId, dealerId))
      }
      if (documentType) {
        conditions.push(eq(vehicleDocuments.documentType, documentType))
      }
      if (status) {
        conditions.push(eq(vehicleDocuments.status, status))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(vehicleDocuments.name, `%${escaped}%`),
            ilike(vehicleDocuments.documentNo, `%${escaped}%`),
            ilike(vehicleDocuments.description, `%${escaped}%`)
          )
        )
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vehicleDocuments)
        .where(whereClause)

      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.vehicleDocuments.findMany({
        where: whereClause,
        with: {
          vehicleInventory: true,
          vehicleImport: true,
          dealer: true,
          uploadedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [desc(vehicleDocuments.createdAt)],
        limit,
        offset,
      })

      if (all) {
        return NextResponse.json(result)
      }

      return NextResponse.json({
        data: result,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-documents', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle documents' }, { status: 500 })
  }
}

// POST create a new vehicle document
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError
    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const userId = await resolveUserIdRequired(session)
    const parsed = await validateBody(request, createVehicleDocumentSchema)
    if (!parsed.success) return parsed.response
    const {
      vehicleInventoryId: vehInvId,
      vehicleImportId: vehImpId,
      dealerId,
      documentType,
      name,
      description,
      fileUrl,
      fileType,
      fileSize,
      issueDate,
      expiryDate,
      alertBeforeDays,
      documentNo,
      issuedBy,
      status,
      notes,
    } = parsed.data

    return await withTenant(session, async (db) => {
      // Validate vehicleInventoryId if provided
      let vehicleWarehouseId: string | null = null
      if (vehInvId) {
        const vehicle = await db.query.vehicleInventory.findFirst({
          where: eq(vehicleInventory.id, vehInvId),
        })
        if (!vehicle) {
          return NextResponse.json({ error: 'Vehicle inventory not found' }, { status: 404 })
        }
        vehicleWarehouseId = vehicle.warehouseId
      }

      // Station 1.9b, disposition W: the document belongs to the branch of the
      // stock location of its vehicle, so that branch has to be inside the
      // scope of the person before the write (B15). A document without a
      // vehicle belongs to no branch, so only a company-wide person may write
      // it.
      const [vehicleWarehouse] = vehicleWarehouseId
        ? await db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(eq(warehouses.id, vehicleWarehouseId))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

      // The file of the document comes from the body, so it is proven before
      // the row is written: it has to be an address of the storage of this
      // deployment that a trusted row of this company names, and every row
      // that names it is locked. The row stores the canonical form of the URL.
      let storedFileUrl: string | null = null
      if (fileUrl) {
        const proven = await lockRowsNamingUrl(db, session.user.tenantId, fileUrl)
        if (!proven) {
          return NextResponse.json(
            { error: 'The file is not stored by this company. Upload the file again.', code: 'INVALID_FILE_URL' },
            { status: 400 },
          )
        }
        storedFileUrl = proven
      }

      // Calculate isExpired
      const isExpired = expiryDate ? new Date(expiryDate) < new Date() : false

      const [document] = await db.insert(vehicleDocuments).values({
        tenantId: session.user.tenantId,
        vehicleInventoryId: vehInvId || null,
        vehicleImportId: vehImpId || null,
        dealerId: dealerId || null,
        documentType,
        name,
        description: description || null,
        fileUrl: storedFileUrl,
        fileType: fileType || null,
        fileSize: fileSize ?? null,
        issueDate: issueDate || null,
        expiryDate: expiryDate || null,
        isExpired,
        alertBeforeDays,
        documentNo: documentNo || null,
        issuedBy: issuedBy || null,
        status,
        uploadedBy: userId,
        notes: notes || null,
      }).returning()

      logAndBroadcast(session.user.tenantId, 'vehicle-document', 'created', document.id, {
        userId,
        entityName: name,
        description: `Uploaded document: ${name}`,
      })

      return NextResponse.json(document)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/vehicle-documents', error)
    return NextResponse.json({ error: 'Failed to create vehicle document' }, { status: 500 })
  }
}
