import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleDocuments, vehicleInventory, warehouses } from '@/lib/db/schema'
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleDocumentSchema } from '@/lib/validation/schemas/vehicles'
import { deleteFromR2, keyFromUrl } from '@/lib/files'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { lockKeysOfUrls, lockRowsNamingUrl } from '@/lib/files/reuse-lock'

// The branch of a vehicle document is the branch of the stock location of
// its vehicle. A document without a vehicle (a document of an import or of
// a dealer) belongs to no branch, so the answer is null and only a
// company-wide person may write the document.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function vehicleBranchId(db: any, vehicleInventoryId: string | null): Promise<string | null> {
  if (!vehicleInventoryId) return null

  const [vehicleWarehouse] = await db
    .select({ branchId: warehouses.branchId })
    .from(vehicleInventory)
    .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
    .where(eq(vehicleInventory.id, vehicleInventoryId))
    .limit(1)

  return vehicleWarehouse?.branchId ?? null
}

// GET single vehicle document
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

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition W (B1a): a document belongs to the branch
      // of the stock location of its vehicle. A document of another branch
      // (and a document without a vehicle) is answered like a document that
      // does not exist.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const conditions = [eq(vehicleDocuments.id, id)]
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

      const document = await db.query.vehicleDocuments.findFirst({
        where: and(...conditions),
        with: {
          vehicleInventory: true,
          vehicleImport: true,
          dealer: true,
          uploadedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      if (!document) {
        return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      }

      return NextResponse.json(document)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-documents/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle document' }, { status: 500 })
  }
}

// PUT update vehicle document
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    const userId = await resolveUserIdRequired(session)
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateVehicleDocumentSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session, async (db) => {
      // The document is read with the tenant in the predicate and WITHOUT a row
      // lock: the keys this transaction touches are locked before any row.
      const existing = await db.query.vehicleDocuments.findFirst({
        where: and(
          eq(vehicleDocuments.id, id),
          eq(vehicleDocuments.tenantId, session.user.tenantId)
        ),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: the document belongs to the branch of
      // the stock location of its vehicle, so that branch has to be inside
      // the scope of the person before the write (B15). A document without a
      // vehicle belongs to no branch, so only a company-wide person may
      // change it.
      requireBranchAccess(scopeOf(session), await vehicleBranchId(db, existing.vehicleInventoryId))

      // The keys this transaction touches: the file of the body and the file
      // the document carries. They are locked in one order, before any row
      // (round-2 review of fix/body-url-lock): two requests that swap the
      // files of two documents would otherwise each lock the row of the other
      // document and then wait for their own row.
      await lockKeysOfUrls(db, session.user.tenantId, [body.fileUrl, existing.fileUrl])

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: Record<string, any> = {
        updatedAt: new Date(),
      }
      // The write of a file url and the write of the metadata of a file are
      // guarded by the url the read returned: a request that read one file and
      // writes after a concurrent change is refused instead of rewriting a
      // value it never saw, or describing a file it never saw.
      let guardedByFileUrl = false

      if (body.documentType !== undefined) updateData.documentType = body.documentType
      if (body.name !== undefined) updateData.name = body.name
      if (body.description !== undefined) updateData.description = body.description
      // A file URL of the body is proven before it is written: it has to be an
      // address of the storage of this deployment that a row of this company
      // names, and every row that names it is locked. The URL the document
      // already carries is not checked and not written: nothing changes.
      if (body.fileUrl !== undefined && body.fileUrl !== existing.fileUrl) {
        if (body.fileUrl) {
          const proven = await lockRowsNamingUrl(db, session.user.tenantId, body.fileUrl)
          if (!proven) {
            return NextResponse.json(
              { error: 'The file is not stored by this company. Upload the file again.', code: 'INVALID_FILE_URL' },
              { status: 400 },
            )
          }
          updateData.fileUrl = proven
        } else {
          updateData.fileUrl = body.fileUrl
        }
        guardedByFileUrl = true
      }
      if (body.fileType !== undefined) updateData.fileType = body.fileType
      if (body.fileSize !== undefined) updateData.fileSize = body.fileSize ?? null
      // The type and the size describe the file the read returned, so a write
      // of them is guarded like a write of the url (round-3 review of
      // fix/body-url-lock).
      const writesFileMetadata = body.fileType !== undefined || body.fileSize !== undefined
      if (body.issueDate !== undefined) updateData.issueDate = body.issueDate
      if (body.expiryDate !== undefined) {
        updateData.expiryDate = body.expiryDate
        updateData.isExpired = body.expiryDate ? new Date(body.expiryDate) < new Date() : false
      }
      if (body.alertBeforeDays !== undefined) updateData.alertBeforeDays = body.alertBeforeDays ?? 30
      if (body.documentNo !== undefined) updateData.documentNo = body.documentNo
      if (body.issuedBy !== undefined) updateData.issuedBy = body.issuedBy
      if (body.status !== undefined) updateData.status = body.status
      if (body.notes !== undefined) updateData.notes = body.notes

      const conditions: SQL[] = [
        eq(vehicleDocuments.id, id),
        eq(vehicleDocuments.tenantId, session.user.tenantId),
      ]
      if (guardedByFileUrl || writesFileMetadata) {
        conditions.push(existing.fileUrl === null
          ? isNull(vehicleDocuments.fileUrl)
          : eq(vehicleDocuments.fileUrl, existing.fileUrl))
      }

      const [updated] = await db.update(vehicleDocuments)
        .set(updateData)
        .where(and(...conditions))
        .returning()

      if (!updated) {
        return NextResponse.json(
          {
            error: 'The document changed while it was being updated. Reload it and try again.',
            code: 'DOCUMENT_CHANGED',
          },
          { status: 409 },
        )
      }

      logAndBroadcast(session.user.tenantId, 'vehicle-document', 'updated', updated.id, {
        userId,
        entityName: updated.name,
        description: `Updated document: ${updated.name}`,
      })

      return NextResponse.json(updated)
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
    logError('api/vehicle-documents/[id]', error)
    return NextResponse.json({ error: 'Failed to update vehicle document' }, { status: 500 })
  }
}

// DELETE vehicle document
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    const userId = await resolveUserIdRequired(session)
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const existing = await db.query.vehicleDocuments.findFirst({
        where: eq(vehicleDocuments.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: the document belongs to the branch of
      // the stock location of its vehicle, so that branch has to be inside
      // the scope of the person before the write (B15). A document without a
      // vehicle belongs to no branch, so only a company-wide person may
      // delete it.
      requireBranchAccess(scopeOf(session), await vehicleBranchId(db, existing.vehicleInventoryId))

      await db.delete(vehicleDocuments)
        .where(eq(vehicleDocuments.id, id))

      // Clean up file from R2
      if (existing.fileUrl) {
        const key = keyFromUrl(existing.fileUrl)
        if (key) {
          try { await deleteFromR2(key) } catch { /* ignore */ }
        }
      }

      logAndBroadcast(session.user.tenantId, 'vehicle-document', 'deleted', id, {
        userId,
        entityName: existing.name,
        description: `Deleted document: ${existing.name}`,
      })

      return NextResponse.json({ success: true })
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
    logError('api/vehicle-documents/[id]', error)
    return NextResponse.json({ error: 'Failed to delete vehicle document' }, { status: 500 })
  }
}
