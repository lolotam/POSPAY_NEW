import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleInspections, inspectionPhotos, workOrders, files } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateFile, storeFile, computeFileHash, deleteStoredFile } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota, invalidateStorageCache } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateParams } from '@/lib/validation/helpers'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import {
  serializeInspectionPhoto,
  serializeInspectionPhotos,
} from '@/lib/files/attachment-serialize'

const MAX_PHOTOS_PER_INSPECTION = 20
const MAX_FILE_SIZE = 5 * 1024 * 1024 // 5MB

// GET photos for an inspection
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      // Station 1.9, K9: the photos of a work order of another branch are
      // answered like the photos of a work order that does not exist.
      if (!visibleRow(scopeOf(session), workOrder)) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      const photos = await db.query.inspectionPhotos.findMany({
        where: and(eq(inspectionPhotos.inspectionId, inspectionId), eq(inspectionPhotos.tenantId, session.user.tenantId)),
        with: {
          damageMark: true,
          response: true,
        },
        orderBy: (photos, { asc }) => [asc(photos.createdAt)],
      })

      // Station 1.9c.iv, R-A7: the photo is read through the route that
      // streams the object, never through the public URL of the object. The
      // raw `photoUrl` of the row is not answered: it is the URL of the
      // object, and that URL never leaves the server.
      return NextResponse.json(
        serializeInspectionPhotos(photos, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/photos', error)
    return NextResponse.json({ error: 'Failed to fetch photos' }, { status: 500 })
  }
}

// POST upload photo
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  // Spec 007, T049: the object this request stores, so a rejected transaction
  // can remove it in a compensating step. An object another row already
  // references is never recorded here and is never removed.
  let storedObjectUrl: string | null = null
  let storedObjectTenantSlug: string | null = null

  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    storedObjectTenantSlug = session.user.tenantSlug

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the photo is a child of the work order, so the branch
      // of that work order has to be inside the scope of the person before the
      // photo is written.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const formData = await request.formData()
      const file = formData.get('file') as File | null
      const damageMarkId = formData.get('damageMarkId') as string | null
      const responseId = formData.get('responseId') as string | null
      const caption = formData.get('caption') as string | null

      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 })
      }

      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
      const validation = validateFile(file, { maxSize: MAX_FILE_SIZE })
      if (!validation.valid) {
        return NextResponse.json({ error: validation.error }, { status: 400 })
      }

      // The quota is checked against the uploaded file's own size, so a file bigger than the
      // remaining space is refused before anything is stored.
      const quotaError = await requireQuota(session.user.tenantId, 'file', file.size)
      if (quotaError) return quotaError

      // The real type comes from the bytes, never from the MIME type the client sent.
      const bytes = await file.arrayBuffer()
      const buffer = Buffer.from(bytes)
      const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, allowedTypes)
      if (!typeCheck.valid) {
        return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
      }
      const contentHash = computeFileHash(buffer)

      // Spec 007, T049: the path inspection, the multipart damage mark and the
      // multipart response are relationships under the primary work order. They
      // are validated before any object is written.
      const supplied: TenantReference[] = [{ kind: 'inspection', id: inspectionId, workOrderId }]
      if (damageMarkId) supplied.push({ kind: 'damageMark', id: damageMarkId, inspectionId })
      if (responseId) supplied.push({ kind: 'inspectionResponse', id: responseId, inspectionId })
      await assertReferencesAvailable(db, session, supplied)

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      if (inspection.status === 'completed') {
        return NextResponse.json({ error: 'Cannot modify completed inspection' }, { status: 400 })
      }

      // Check photo count limit
      const existingPhotos = await db.query.inspectionPhotos.findMany({
        where: and(eq(inspectionPhotos.inspectionId, inspectionId), eq(inspectionPhotos.tenantId, session.user.tenantId)),
      })

      if (existingPhotos.length >= MAX_PHOTOS_PER_INSPECTION) {
        return NextResponse.json(
          { error: `Maximum ${MAX_PHOTOS_PER_INSPECTION} photos allowed per inspection` },
          { status: 400 }
        )
      }

      // Check dedup
      const existingFile = await db.query.files.findFirst({
        where: and(eq(files.contentHash, contentHash), eq(files.tenantId, session.user.tenantId)),
      })

      // Station 1.9c.iv, R-A3: a photo of an inspection is an attachment of
      // a branch document (the work order), so it is stored under the
      // `private/` prefix and carries the branch of that work order.
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

      let fileUrl: string

      // The object of another row with the same bytes is reused only when
      // that object is in the class this row needs (review round 1, finding
      // 5): a private row never points at an object the CDN serves, and a
      // public row never points at an object under `private/`. Otherwise the
      // bytes are stored again, so the object of the new row is private.
      if (canReuseStoredObject(existingFile, privateMode)) {
        fileUrl = existingFile.fileUrl
      } else {
        // The stored name carries the detected extension: the client file name is a label.
        const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
          tenantSlug: session.user.tenantSlug,
          isPrivate: privateMode,
        })
        fileUrl = stored.fileUrl
        storedObjectUrl = stored.fileUrl
      }

      // Insert into unified files table
      const [newFile] = await db.insert(files).values({
        tenantId: session.user.tenantId,
        fileName: file.name,
        fileUrl,
        fileSize: file.size,
        fileType: typeCheck.mime,
        contentHash,
        isPrivate: privateMode,
        isFolder: false,
        attachedToType: 'inspection',
        attachedToId: inspectionId,
        // The branch of the work order of the inspection (R-A3).
        branchId: workOrder.branchId ?? null,
        uploadedBy: session.user.id,
      }).returning()

      // Insert into inspectionPhotos junction table (preserves FK linkage)
      const [newPhoto] = await db.insert(inspectionPhotos).values({
        tenantId: session.user.tenantId,
        inspectionId,
        damageMarkId: damageMarkId || null,
        responseId: responseId || null,
        photoUrl: fileUrl,
        caption: caption || null,
        fileId: newFile.id,
      }).returning()

      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })
      invalidateStorageCache(session.user.tenantId)

      // R-A7: the answer carries the route that streams the object, never
      // the URL of the object.
      return NextResponse.json(
        serializeInspectionPhoto(
          { ...newPhoto, fileId: newPhoto.fileId ?? newFile.id },
          privateMode
        )
      )
    })
  } catch (error) {
    // Spec 007, T049: the transaction was rejected after this request stored an
    // object, so the object is removed again. A reused object is never removed.
    if (storedObjectUrl && storedObjectTenantSlug) {
      try {
        await deleteStoredFile(storedObjectUrl, storedObjectTenantSlug)
      } catch {
        // The object may already be gone; the answer of the request does not change.
      }
    }

    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/photos', error)
    return NextResponse.json({ error: 'Failed to upload photo' }, { status: 500 })
  }
}

// DELETE remove photo
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; inspectionId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), inspectionId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId, inspectionId } = paramsParsed.data
    return await withTenant(session, async (db) => {
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })

      if (!workOrder) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      // Station 1.9, K9: the photo is a child of the work order, so the branch
      // of that work order has to be inside the scope of the person before the
      // photo is deleted.
      assertRowFoundInScope(scopeOf(session), workOrder)

      const { searchParams } = new URL(request.url)
      const photoId = searchParams.get('photoId')

      if (!photoId) {
        return NextResponse.json({ error: 'Photo ID is required' }, { status: 400 })
      }

      // Spec 007, T049: the path inspection and the query photoId are relationships
      // under the primary work order; they are validated before any deletion.
      // The photo is deleted by this request, and the inspection it hangs on is
      // locked with it: the parent first, so no two requests of the inspection
      // tree ever meet on a lock upgrade.
      const supplied: TenantReference[] = [
        { kind: 'inspection', id: inspectionId, workOrderId, lock: 'update' },
        { kind: 'inspectionPhoto', id: photoId, inspectionId, lock: 'update' },
      ]
      await assertReferencesAvailable(db, session, supplied)

      const inspection = await db.query.vehicleInspections.findFirst({
        where: and(
          eq(vehicleInspections.tenantId, session.user.tenantId),
          eq(vehicleInspections.id, inspectionId),
          eq(vehicleInspections.workOrderId, workOrderId)
        ),
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      if (inspection.status === 'completed') {
        return NextResponse.json({ error: 'Cannot modify completed inspection' }, { status: 400 })
      }

      const photo = await db.query.inspectionPhotos.findFirst({
        where: and(
          eq(inspectionPhotos.tenantId, session.user.tenantId),
          eq(inspectionPhotos.id, photoId),
          eq(inspectionPhotos.inspectionId, inspectionId)
        ),
      })

      if (!photo) {
        return NextResponse.json({ error: 'Photo not found' }, { status: 404 })
      }

      // Delete from inspectionPhotos junction table
      await db.delete(inspectionPhotos).where(and(eq(inspectionPhotos.id, photoId), eq(inspectionPhotos.inspectionId, inspectionId), eq(inspectionPhotos.tenantId, session.user.tenantId)))

      // Delete from files table if linked
      if (photo.fileId) {
        const fileRecord = await db.query.files.findFirst({
          where: and(eq(files.id, photo.fileId), eq(files.tenantId, session.user.tenantId)),
        })

        if (fileRecord) {
          await db.delete(files).where(and(eq(files.id, photo.fileId), eq(files.tenantId, session.user.tenantId)))

          // Only delete physical file if no other records reference the same hash
          if (fileRecord.contentHash) {
            const otherRef = await db.query.files.findFirst({
              where: and(eq(files.contentHash, fileRecord.contentHash), eq(files.tenantId, session.user.tenantId)),
            })

            if (!otherRef) {
              await deleteStoredFile(fileRecord.fileUrl, session.user.tenantSlug)
            }
          }
        }
      } else if (photo.photoUrl) {
        // Legacy photo without file record - try to delete from R2
        try {
          const { deleteStoredFile } = await import('@/lib/files')
          await deleteStoredFile(photo.photoUrl, session.user.tenantSlug)
        } catch {
          // File may not exist
        }
      }

      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, {
        branchIds: [workOrder.branchId],
      })
      invalidateStorageCache(session.user.tenantId)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the one generic refusal.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]/inspections/[inspectionId]/photos', error)
    return NextResponse.json({ error: 'Failed to delete photo' }, { status: 500 })
  }
}
