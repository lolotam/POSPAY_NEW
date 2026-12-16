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
import { requireBranchAccess, scopeOf, visibleRow, warehouseBranchFilter } from '@/lib/branches/scope'
import { documentBranches, documentInScope } from '@/lib/branches/document-scope'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import { hasForeignFileDependencies } from '@/lib/validation/ownership-checks'
import { findReusableObject } from '@/lib/files/dedup-candidate'
import {
  deleteObjectIfUnreferenced,
  logStorageDeletionFailure,
  storageKeyOf,
} from '@/lib/files/storage-lifecycle'
import { serializeAttachmentRow } from '@/lib/files/attachment-serialize'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'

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
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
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
  let storedObjectTenantId = ''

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
      // Spec 007, review round 2 (CX-R2-04): the estimate this upload
      // writes on is locked before its scope is decided, and the stock
      // location that decides the branch is locked with it. The locked
      // values are the ones this request uses until the commit: a request
      // that removes the estimate cannot slip between the read of the scope
      // and the write of the row.
      const [estimate] = await db
        .select()
        .from(insuranceEstimates)
        .where(and(eq(insuranceEstimates.id, id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
        .for('update')

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person may attach a file only to the
      // estimates of the stock locations of their own branches.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .for('share')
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
      const quotaError = await requireQuota(session.user.tenantId, 'file', file.size, db)
      if (quotaError) return quotaError

      // The real type comes from the bytes, never from the MIME type the client sent.
      const bytes = await file.arrayBuffer()
      const buffer = Buffer.from(bytes)
      const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, allowedTypes)
      if (!typeCheck.valid) {
        return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
      }
      const contentHash = computeFileHash(buffer)

      // Check for duplicate in same estimate. The row is locked for
      // share: it cannot vanish while the answer of this request is built.
      const [duplicateInEstimate] = await db
        .select()
        .from(files)
        .where(and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, id),
          eq(files.contentHash, contentHash),
        ))
        .for('share')
        .limit(1)

      if (duplicateInEstimate) {
        // Spec 007, review round 1 (R1-03): the answer of the duplicate
        // carries the identity of the row only when that row is inside the
        // scope of the person. A row that stays stamped on another branch
        // (a linked row, or a row of an estimate that moved) discloses
        // nothing: the answer says that the file is already there, and
        // nothing more.
        const duplicateScope = await resolveAttachmentBranch(
          db,
          duplicateInEstimate,
          session.user.tenantId,
        )
        const duplicateVisible =
          duplicateScope.kind === 'tenant-wide'
            ? true
            : duplicateScope.kind === 'branch'
              ? visibleRow(scopeOf(session), { branchId: duplicateScope.branchId })
              : scopeOf(session).mode === 'company'

        return NextResponse.json({
          error: 'This file has already been uploaded to this estimate',
          duplicate: true,
          ...(duplicateVisible
            ? {
                existingAttachment: {
                  id: duplicateInEstimate.id,
                  fileName: duplicateInEstimate.fileName,
                  uploadedAt: duplicateInEstimate.createdAt,
                },
              }
            : {}),
        }, { status: 409 })
      }

      // Check for existing files with same hash in tenant (for file reuse)
      const dedupCandidates = await db.query.files.findMany({
        where: and(eq(files.contentHash, contentHash), eq(files.tenantId, session.user.tenantId)),
        orderBy: (f, { asc }) => [asc(f.createdAt)],
      })

      let fileUrl: string
      let linkedFrom: string | null = null
      let linkedFromFileId: string | null = null
      let linkSourceBranchId: string | null = null

      // Station 1.9c.iv, R-A3: an attachment of an estimate is an attachment of
      // a branch document (the estimate reaches its branch through its stock
      // location), so it is stored under the `private/` prefix.
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

      // Spec 007, review round 1, finding R1-03: the candidate of the
      // de-duplication has to be inside the scope of the person and in the
      // branch of the stock location of the estimate, so the reuse never
      // widens the scope of its source. A candidate of another branch is not
      // reused and is not a refusal either: the bytes are stored again, and
      // the answer of the upload discloses nothing.
      const targetBranchId = estimateWarehouse?.branchId ?? null
      const reusable = await findReusableObject(
        db,
        session,
        // The object of another row is reused only when it is in the class
        // this row needs (review round 1, finding 5): a private row never
        // points at an object the CDN serves, and a public row never points
        // at an object under `private/`.
        dedupCandidates.filter((candidate) => canReuseStoredObject(candidate, privateMode)),
        privateMode,
        targetBranchId,
        session.user.tenantId,
      )

      // Spec 007, T054: every relationship this upload consumes is checked
      // before an object is written: the stock location that decides the
      // branch stamp of the row, and the row whose object is reused.
      const consumed: TenantReference[] = []
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      if (reusable) {
        consumed.push({ kind: 'attachmentSource', id: reusable.candidate.id, targetEstimateId: id })
      }
      await assertReferencesAvailable(db, session, consumed)

      // The object of another row with the same bytes is reused only when
      // that object is in the class this row needs (review round 1, finding
      // 5): a private row never points at an object the CDN serves, so the
      // upload stores its own private copy of the bytes instead.
      if (reusable) {
        const source = reusable.candidate
        fileUrl = source.fileUrl as string
        // The row records the source of the object it reuses and the scope of
        // that source (R1-03): the object is read by exactly the people who
        // may read the source, even after the source is gone.
        linkedFromFileId = source.id
        linkSourceBranchId = reusable.sourceBranchId
        // Try to find what estimate it belongs to for the message.
        //
        // Station 1.9b, review round 2 (finding 2): the number of the source
        // estimate is revealed only when that estimate is inside the scope of
        // the person; otherwise the answer would name a document of another
        // branch to a person who may not see it.
        if (
          source.attachedToType === 'estimate' &&
          source.attachedToId &&
          documentInScope(scopeOf(session), await documentBranches(db, 'estimate', source.attachedToId))
        ) {
          const sourceEstimate = await db.query.insuranceEstimates.findFirst({
            where: and(eq(insuranceEstimates.id, source.attachedToId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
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
        storedObjectTenantId = session.user.tenantId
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
        // The source of a reused object (R1-03): the row keeps the scope of
        // its source, so a later move of the stock location never hands the
        // object of another branch to this one.
        linkedFromFileId,
        linkSourceBranchId,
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
    //
    // Spec 007, review round 1, finding R1-10: the removal removes the object
    // THIS request wrote, and only that one: the key of a new write is
    // unique, so the object of a concurrent upload is never touched. A
    // removal that fails is written down, so the orphan can be removed again.
    if (storedObjectUrl) {
      try {
        const removed = await deleteStoredFile(storedObjectUrl, storedObjectTenantSlug)
        if (!removed) {
          logStorageDeletionFailure({
            operation: 'insurance_estimates.attachments.post:compensation',
            tenantId: storedObjectTenantId,
            tenantSlug: storedObjectTenantSlug,
            url: storedObjectUrl,
            key: storageKeyOf(storedObjectUrl),
            reason: 'the bucket refused the removal',
          })
        }
      } catch (removalError) {
        logStorageDeletionFailure({
          operation: 'insurance_estimates.attachments.post:compensation',
          tenantId: storedObjectTenantId,
          tenantSlug: storedObjectTenantSlug,
          url: storedObjectUrl,
          key: storageKeyOf(storedObjectUrl),
          reason: removalError instanceof Error ? removalError.message : String(removalError),
        })
      }
    }
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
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

    // Spec 007, review round 1, finding R1-02: the object of the attachment
    // is removed AFTER the transaction that removed the row has committed,
    // and only when a scan of the whole tenant proved that no row names its
    // key any more.
    const removal = await withTenant(session, async (db) => {
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
      })

      if (!estimate) {
        return { response: NextResponse.json({ error: 'Estimate not found' }, { status: 404 }), urls: [] as string[] }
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
        return { response: NextResponse.json({ error: 'Attachment ID required' }, { status: 400 }), urls: [] as string[] }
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
        return { response: NextResponse.json({ error: 'Attachment not found' }, { status: 404 }), urls: [] as string[] }
      }

      // Spec 007, review round 3 (CX-R3-01): the delete of a file row crosses
      // the row level security of the tables that point at it, so a
      // reference of another company would be erased by it. The guard locks
      // the file row and refuses the delete while such a reference exists.
      if (await hasForeignFileDependencies(db, attachment.id)) {
        return { response: NextResponse.json({ error: 'This attachment cannot be deleted because a record of another company points at it.' }, { status: 409 }), urls: [] as string[] }
      }

      // The objects of a private attachment can be released only while the
      // private bucket is configured: refused (503) before the row goes.
      assertPrivateStorageForUrls([attachment.fileUrl, attachment.privateFileUrl, attachment.thumbnailUrl])

      // Delete from database
      await db.delete(files).where(and(eq(files.id, attachmentId), eq(files.attachedToType, 'estimate'), eq(files.attachedToId, estimateId), eq(files.tenantId, session.user.tenantId)))

      // Station 1.9b: the event carries the branch of the stock location of
      // the estimate, so the scoped listeners of that branch receive it (B16).
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, {
        branchIds: estimateWarehouse?.branchId ? [estimateWarehouse.branchId] : [],
      })
      invalidateStorageCache(session.user.tenantId)

      // The object is removed after the commit of the transaction above, and
      // only when no row of the tenant names its key any more (R1-02).
      //
      // Spec 007, review round 3, finding CB-R3-07: the private copy of
      // the object is an object of its own in the bucket, and it is released
      // with the public one.
      return {
        response: NextResponse.json({ success: true }),
        urls: [attachment.fileUrl, attachment.privateFileUrl].filter(
          (url): url is string => typeof url === 'string' && url.length > 0,
        ),
      }
    })

    for (const url of removal.urls) {
      await deleteObjectIfUnreferenced(
        session.user.tenantId,
        url,
        session.user.tenantSlug,
        'insurance_estimates.attachments.delete',
      )
    }

    return removal.response
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/insurance-estimates/[id]/attachments', error)
    return NextResponse.json({ error: 'Failed to delete attachment' }, { status: 500 })
  }
}
