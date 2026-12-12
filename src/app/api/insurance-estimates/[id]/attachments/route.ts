import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, files, warehouses } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateFile, storeFile, computeFileHash, deleteStoredFile } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota, invalidateStorageCache } from '@/lib/db/storage-quota'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { documentBranches, documentInScope } from '@/lib/branches/document-scope'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import { serializeAttachmentRow } from '@/lib/files/attachment-serialize'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'

// E23: Photo attachments API for estimates (backed by unified files table)

// GET all attachments for an estimate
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
      // Station 1.9b: an estimate belongs to the branch of its stock
      // location. A scoped person sees only the attachments of the estimates
      // of the stock locations of their own branches.
      const conditions = [eq(insuranceEstimates.id, id)]
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(inArray(
          insuranceEstimates.id,
          db.select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
            .where(scoped)
        ))
      }

      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(...conditions),
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      const fileRecords = await db.query.files.findMany({
        where: and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, id),
        ),
        with: {
          uploadedByUser: { columns: { fullName: true } },
        },
        orderBy: (f, { desc }) => [desc(f.createdAt)],
      })

      // Map to old response shape for backward compatibility.
      // Station 1.9c.iv, R-A1: the row carries the route that streams the
      // object; the legacy `filePath` is answered only while the private mode
      // is off (the rollback switch of section 2.6).
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

      const attachments = fileRecords.map(f => serializeAttachmentRow({
        id: f.id,
        tenantId: f.tenantId,
        estimateId: id,
        fileName: f.fileName,
        fileType: f.fileType,
        fileSize: f.fileSize,
        fileUrl: f.fileUrl,
        fileHash: f.contentHash,
        category: f.category,
        description: f.description,
        uploadedBy: f.uploadedBy,
        createdAt: f.createdAt,
        uploadedByUser: f.uploadedByUser,
      }, privateMode))

      return NextResponse.json(attachments)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/attachments', error)
    return NextResponse.json({ error: 'Failed to fetch attachments' }, { status: 500 })
  }
}

// POST upload a new attachment
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Spec 007, T054: the object this request writes itself, if any, and the
  // slug of the tenant whose bucket holds it. Both are declared here for the
  // compensating step of the catch, which runs after the rollback.
  let storedObjectUrl: string | null = null
  let storedObjectTenantSlug = ''

  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(eq(insuranceEstimates.id, id), eq(insuranceEstimates.tenantId, session.user.tenantId)),
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person may attach a file only to the
      // estimates of the stock locations of their own branches.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

      const formData = await request.formData()
      const file = formData.get('file') as File | null
      const category = formData.get('category') as string | null
      const description = formData.get('description') as string | null

      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 })
      }

      const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']
      const validation = validateFile(file, { maxSize: 10 * 1024 * 1024 })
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

      // Check for duplicate in same estimate
      const duplicateInEstimate = await db.query.files.findFirst({
        where: and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, id),
          eq(files.contentHash, contentHash),
        ),
      })

      if (duplicateInEstimate) {
        return NextResponse.json({
          error: 'This file has already been uploaded to this estimate',
          duplicate: true,
          existingAttachment: {
            id: duplicateInEstimate.id,
            fileName: duplicateInEstimate.fileName,
            uploadedAt: duplicateInEstimate.createdAt,
          }
        }, { status: 409 })
      }

      // Check for existing file with same hash in tenant (for file reuse)
      const existingFile = await db.query.files.findFirst({
        where: and(eq(files.contentHash, contentHash), eq(files.tenantId, session.user.tenantId)),
      })

      let fileUrl: string
      let linkedFrom: string | null = null

      // Station 1.9c.iv, R-A3: an attachment of an estimate is an attachment of
      // a branch document (the estimate reaches its branch through its stock
      // location), so it is stored under the `private/` prefix.
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

      // Spec 007, T054: every relationship this upload consumes is checked
      // before an object is written: the stock location that decides the
      // branch stamp of the row, and the row whose object is reused.
      const consumed: TenantReference[] = []
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      if (canReuseStoredObject(existingFile, privateMode)) {
        consumed.push({ kind: 'attachmentSource', id: existingFile.id, targetEstimateId: id })
      }
      await assertReferencesAvailable(db, session, consumed)

      // The object of another row with the same bytes is reused only when
      // that object is in the class this row needs (review round 1, finding
      // 5): a private row never points at an object the CDN serves, so the
      // upload stores its own private copy of the bytes instead.
      if (canReuseStoredObject(existingFile, privateMode)) {
        fileUrl = existingFile.fileUrl
        // Try to find what estimate it belongs to for the message.
        //
        // Station 1.9b, review round 2 (finding 2): the number of the source
        // estimate is revealed only when that estimate is inside the scope of
        // the person; otherwise the answer would name a document of another
        // branch to a person who may not see it.
        if (
          existingFile.attachedToType === 'estimate' &&
          existingFile.attachedToId &&
          documentInScope(scopeOf(session), await documentBranches(db, 'estimate', existingFile.attachedToId))
        ) {
          const sourceEstimate = await db.query.insuranceEstimates.findFirst({
            where: and(eq(insuranceEstimates.id, existingFile.attachedToId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
            columns: { estimateNo: true },
          })
          linkedFrom = sourceEstimate?.estimateNo || null
        }
      } else {
        // The stored name carries the detected extension: the client file name is a label.
        const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
          tenantSlug: session.user.tenantSlug,
          isPrivate: privateMode,
        })
        fileUrl = stored.fileUrl
        storedObjectUrl = stored.fileUrl
        storedObjectTenantSlug = session.user.tenantSlug
      }

      const [newFile] = await db.insert(files).values({
        tenantId: session.user.tenantId,
        fileName: file.name,
        fileUrl,
        fileSize: file.size,
        fileType: typeCheck.mime,
        contentHash,
        isPrivate: privateMode,
        isFolder: false,
        attachedToType: 'estimate',
        attachedToId: id,
        // The branch of the stock location of the estimate (R-A3). An estimate
        // without a stock location belongs to no branch: the stamp stays NULL
        // and the resolver answers the row as company-only (B1a).
        branchId: estimateWarehouse?.branchId ?? null,
        category: category || null,
        description: description || null,
        uploadedBy: session.user.id,
      }).returning()

      // Map to old response shape
      const response: Record<string, unknown> = serializeAttachmentRow({
        id: newFile.id,
        tenantId: newFile.tenantId,
        estimateId: id,
        fileName: newFile.fileName,
        fileType: newFile.fileType,
        fileSize: newFile.fileSize,
        fileUrl: newFile.fileUrl,
        fileHash: newFile.contentHash,
        category: newFile.category,
        description: newFile.description,
        uploadedBy: newFile.uploadedBy,
        createdAt: newFile.createdAt,
      }, privateMode)

      if (linkedFrom) {
        response.linkedFrom = linkedFrom
        response.message = `File linked from estimate ${linkedFrom} (no duplicate storage)`
      }

      // Station 1.9b: the event carries the branch of the stock location of
      // the estimate, so the scoped listeners of that branch receive it (B16).
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', id, {
        branchIds: estimateWarehouse?.branchId ? [estimateWarehouse.branchId] : [],
      })
      invalidateStorageCache(session.user.tenantId)

      return NextResponse.json(response)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Spec 007, T054: the transaction failed after this request wrote its own
    // object, so that object is removed again. An object another row still
    // references is never touched.
    if (storedObjectUrl) {
      await deleteStoredFile(storedObjectUrl, storedObjectTenantSlug).catch(() => false)
    }
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/attachments', error)
    return NextResponse.json({ error: 'Failed to upload attachment' }, { status: 500 })
  }
}

// DELETE an attachment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data
    return await withTenant(session, async (db) => {
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person may remove a file only from the
      // estimates of the stock locations of their own branches.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

      const { searchParams } = new URL(request.url)
      const attachmentId = searchParams.get('attachmentId')

      if (!attachmentId) {
        return NextResponse.json({ error: 'Attachment ID required' }, { status: 400 })
      }

      // Spec 007, T054: the removed row is an attachment of THIS estimate, and
      // the stock location of the estimate decides the branch of the event.
      // The attachment row is deleted by this request, so it is locked for
      // update at its first read.
      const consumed: TenantReference[] = [
        { kind: 'estimateAttachment', id: attachmentId, estimateId, lock: 'update' },
      ]
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      await assertReferencesAvailable(db, session, consumed)

      const attachment = await db.query.files.findFirst({
        where: and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.id, attachmentId),
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, estimateId),
        ),
      })

      if (!attachment) {
        return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })
      }

      // Delete from database
      await db.delete(files).where(and(eq(files.id, attachmentId), eq(files.attachedToType, 'estimate'), eq(files.attachedToId, estimateId), eq(files.tenantId, session.user.tenantId)))

      // Only delete file if no other records reference the same hash
      if (attachment.contentHash) {
        const otherReference = await db.query.files.findFirst({
          where: and(eq(files.contentHash, attachment.contentHash), eq(files.tenantId, session.user.tenantId)),
        })

        if (!otherReference) {
          await deleteStoredFile(attachment.fileUrl, session.user.tenantSlug)
        }
      }

      // Station 1.9b: the event carries the branch of the stock location of
      // the estimate, so the scoped listeners of that branch receive it (B16).
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, {
        branchIds: estimateWarehouse?.branchId ? [estimateWarehouse.branchId] : [],
      })
      invalidateStorageCache(session.user.tenantId)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/attachments', error)
    return NextResponse.json({ error: 'Failed to delete attachment' }, { status: 500 })
  }
}
