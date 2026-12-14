import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission, Permission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import {
  files,
  fileVersions,
  inspectionPhotos,
  vehicleDocuments,
  insuranceEstimateAttachments,
} from '@/lib/db/schema'
import { eq, and, inArray, ne, or } from 'drizzle-orm'
import { broadcastChange } from '@/lib/websocket/broadcast'
import type { EntityType } from '@/lib/websocket/events'
import { validateFile, storeFile, computeFileHash, deleteStoredFile } from '@/lib/files'
import { invalidateStorageCache, requireQuota } from '@/lib/db/storage-quota'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { BranchScopeError } from '@/lib/branches/errors'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import { objectUrlsOfRow, storedUrlsOfKey } from '@/lib/files/attachment-refcount'
import { serializeAttachmentRow } from '@/lib/files/attachment-serialize'
import { isBranchParentedAttachmentType } from '@/lib/files/attachment-access'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { lockRowForReuse } from '@/lib/files/reuse-lock'

/**
 * What the validator of the parent answers.
 *
 * A validator that only knows whether the parent exists answers `true` or
 * `false`. A validator that also knows the branch of the parent answers it
 * with `branchId`, so the event of the attachment reaches the listeners of
 * that branch (B16). A parent with no branch answers no branch, and the event
 * carries no branch id (fail closed, as today).
 */
export interface AttachmentParent {
  /** False when the parent does not exist. */
  exists: boolean
  /** The branch of the parent, when it has one. */
  branchId?: string | null
}

interface AttachmentHandlerOptions {
  entityType: string // The attachedToType value in files table
  broadcastEntityType: EntityType
  permission: Permission
  /**
   * Confirms the parent entity exists and that the person may reach it.
   *
   * Returns false for an entity that does not exist, and throws a
   * BranchScopeError for one the person may not reach. Station 1.9b: the
   * parent carries the branch, so the check of the parent is the check of
   * the attachment.
   *
   * A validator that knows the branch of the parent answers it with
   * `branchId`, so the event of the attachment carries the branch of the row
   * it is about (B16).
   */
  validateEntity: (
    db: Parameters<Parameters<typeof withTenant>[1]>[0],
    entityId: string,
    scope: BranchScope
  ) => Promise<boolean | AttachmentParent>
  /**
   * What a parent the person may not reach answers on a read.
   *
   * A row hidden by the branch scope answers like a missing id (disposition
   * P); a screen with no branch dimension answers 403 (disposition C).
   */
  hiddenParentOnRead: 'not-found' | 'forbidden'
  /**
   * True when the screen has no branch dimension at all (disposition C).
   *
   * The person is then refused before the request is read: before the query
   * string, before the body and before the storage quota is touched. The
   * validator still refuses the person, so a caller that forgets the flag
   * stays refused; the flag only moves the refusal to the front of the
   * handler (B7).
   */
  companyOnly?: boolean
}

/** The parent a validator answered, in one shape. */
function parentOf(answer: boolean | AttachmentParent): AttachmentParent {
  return typeof answer === 'boolean' ? { exists: answer } : answer
}

/**
 * The branch ids of the event of an attachment: the branch of the parent, or
 * none when the parent has no branch (fail closed, as today).
 */
/**
 * The refusal of a company-only attachment route, or null when the person may
 * use the screen.
 *
 * The scope of a person is loaded inside a tenant transaction, so the refusal
 * opens a short transaction that loads the scope and nothing else. The scope
 * is then kept on the session, so the transaction of the handler itself does
 * not load it a second time.
 */
async function refuseCompanyOnly(
  session: NonNullable<Awaited<ReturnType<typeof authWithCompany>>>
): Promise<Response | null> {
  try {
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })
    return null
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

function branchIdsOf(parent: AttachmentParent): string[] | undefined {
  return parent.branchId ? [parent.branchId] : undefined
}

export function createAttachmentHandler(options: AttachmentHandlerOptions) {
  async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const session = await authWithCompany()
      if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

      const permError = requirePermission(session, options.permission)
      if (permError) return permError

      // Disposition C: a company-only screen refuses a branch-limited person
      // before the request is read, before the quota is consumed and before
      // anything is written (B7).
      if (options.companyOnly) {
        const refusal = await refuseCompanyOnly(session)
        if (refusal) return refusal
      }

      const { id } = await params

      return await withTenant(session, async (db) => {
        const scope = scopeOf(session)
        let parent: AttachmentParent
        try {
          parent = parentOf(await options.validateEntity(db, id, scope))
        } catch (error) {
          // A parent outside the scope answers like a missing id on a read.
          if (error instanceof BranchScopeError && options.hiddenParentOnRead === 'not-found') {
            return NextResponse.json({ error: 'Not found' }, { status: 404 })
          }
          throw error
        }
        if (!parent.exists) return NextResponse.json({ error: 'Not found' }, { status: 404 })

        const fileRecords = await db.query.files.findMany({
          where: and(
            eq(files.attachedToType, options.entityType),
            eq(files.attachedToId, id),
          ),
          with: {
            uploadedByUser: { columns: { fullName: true } },
          },
          orderBy: (f, { desc }) => [desc(f.createdAt)],
        })

        // Station 1.9c.iv, R-A1: the row carries the route that streams the
        // object, never the public URL of the object. The legacy `filePath` is
        // answered only while the private mode is off (the rollback switch of
        // section 2.6), because a CDN URL of a branch document is readable by
        // anyone who has it. The one serializer decides the shape, so no route
        // of the family can answer the URL of the object by forgetting it.
        const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)

        return NextResponse.json(fileRecords.map(f => serializeAttachmentRow({
          id: f.id,
          fileName: f.fileName,
          fileType: f.fileType,
          fileSize: f.fileSize,
          fileUrl: f.fileUrl,
          category: f.category,
          description: f.description,
          createdAt: f.createdAt,
          uploadedByUser: f.uploadedByUser,
        }, privateMode)))
      })
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
      const storageUnavailable = privateStorageUnavailableResponse(error)
      if (storageUnavailable) return storageUnavailable
      console.error(`Error fetching ${options.entityType} attachments:`, error)
      return NextResponse.json({ error: 'Failed to fetch attachments' }, { status: 500 })
    }
  }

  async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const session = await authWithCompany()
      if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

      const permError = requirePermission(session, options.permission)
      if (permError) return permError

      // Disposition C: a company-only screen refuses a branch-limited person
      // before the request is read, before the quota is consumed and before
      // anything is written (B7).
      if (options.companyOnly) {
        const refusal = await refuseCompanyOnly(session)
        if (refusal) return refusal
      }

      const { id } = await params

      // The file is read and the quota is checked before the tenant transaction opens:
      // the quota lookup reads the usage and the plan cap through the pool, and a second
      // checkout while the transaction already holds a connection can deadlock the request.
      const formData = await request.formData()
      const file = formData.get('file') as File | null
      if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

      // Only the size is checked here: the type of the file is decided by its content.
      const validation = validateFile(file, { maxSize: 10 * 1024 * 1024 })
      if (!validation.valid) return NextResponse.json({ error: validation.error }, { status: 400 })

      // The quota is checked against the uploaded file's own size, so a file bigger than
      // the remaining space is refused before anything is stored.
      const quotaError = await requireQuota(session.user.tenantId, 'file', file.size)
      if (quotaError) return quotaError

      const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf',
        'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/csv']

      // The real type comes from the bytes, never from the MIME type the client sent.
      const bytes = await file.arrayBuffer()
      const buffer = Buffer.from(bytes)
      const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, allowedTypes)
      if (!typeCheck.valid) {
        return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
      }

      return await withTenant(session, async (db) => {
        const scope = scopeOf(session)
        const parent = parentOf(await options.validateEntity(db, id, scope))
        if (!parent.exists) return NextResponse.json({ error: 'Not found' }, { status: 404 })

        const contentHash = computeFileHash(buffer)

        // Check for duplicate
        const duplicate = await db.query.files.findFirst({
          where: and(
            eq(files.attachedToType, options.entityType),
            eq(files.attachedToId, id),
            eq(files.contentHash, contentHash),
          ),
        })

        if (duplicate) {
          return NextResponse.json({ error: 'This file has already been uploaded' }, { status: 409 })
        }

        // Check for existing file with same hash for reuse
        // The candidate is locked before its object is reused (#243 review, P1).
        const existingFile = await lockRowForReuse(db, await db.query.files.findFirst({
          where: eq(files.contentHash, contentHash),
        }), session.user.tenantId)

        // Station 1.9c.iv, R-A3: an attachment of a branch document is stored
        // under the `private/` prefix of the bucket, so the object behind the
        // URL is not a public CDN object. The master data of R-A6 and the
        // company-only families keep the public prefix.
        const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)
        const storePrivate = privateMode && isBranchParentedAttachmentType(options.entityType)

        let fileUrl: string
        // The object of another row with the same bytes is reused only when
        // that object is in the class this row needs (review round 1, finding
        // 5): a private row never points at an object the CDN serves, so a
        // private upload of the bytes of a public file stores its own private
        // copy instead of inheriting the public object.
        if (canReuseStoredObject(existingFile, storePrivate)) {
          fileUrl = existingFile.fileUrl
        } else {
          // The stored name carries the detected extension: the client file name is a label.
          const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
            tenantSlug: session.user.tenantSlug,
            isPrivate: storePrivate,
          })
          fileUrl = stored.fileUrl
        }

        const [newFile] = await db.insert(files).values({
          tenantId: session.user.tenantId,
          fileName: file.name,
          fileUrl,
          fileSize: file.size,
          fileType: typeCheck.mime,
          contentHash,
          isPrivate: storePrivate,
          isFolder: false,
          attachedToType: options.entityType,
          attachedToId: id,
          // The branch of the parent, stamped in the same transaction as the
          // row (R-A3). The serving route reads the stamp first and falls
          // back to the parent for the rows written before the migration.
          branchId: parent.branchId ?? null,
          uploadedBy: session.user.id,
        }).returning()

        // The event carries the branch of the parent, so the listeners of that
        // branch see the attachment (B16).
        broadcastChange(session.user.tenantId, options.broadcastEntityType, 'updated', id, undefined, {
          branchIds: branchIdsOf(parent),
        })
        invalidateStorageCache(session.user.tenantId)

        return NextResponse.json(serializeAttachmentRow({
          id: newFile.id,
          fileName: newFile.fileName,
          fileType: newFile.fileType,
          fileSize: newFile.fileSize,
          fileUrl: newFile.fileUrl,
          createdAt: newFile.createdAt,
        }, privateMode))
      })
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
      const storageUnavailable = privateStorageUnavailableResponse(error)
      if (storageUnavailable) return storageUnavailable
      console.error(`Error uploading ${options.entityType} attachment:`, error)
      return NextResponse.json({ error: 'Failed to upload attachment' }, { status: 500 })
    }
  }

  async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const session = await authWithCompany()
      if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

      const permError = requirePermission(session, options.permission)
      if (permError) return permError

      // Disposition C: a company-only screen refuses a branch-limited person
      // before the request is read, before the quota is consumed and before
      // anything is written (B7).
      if (options.companyOnly) {
        const refusal = await refuseCompanyOnly(session)
        if (refusal) return refusal
      }

      const { id: entityId } = await params
      const { searchParams } = new URL(request.url)
      const attachmentId = searchParams.get('attachmentId')

      if (!attachmentId) return NextResponse.json({ error: 'Attachment ID required' }, { status: 400 })

      return await withTenant(session, async (db) => {
        // B15: the parent is checked before the attachment is read and before
        // any write, so a refusal leaves nothing behind.
        const scope = scopeOf(session)
        const parent = parentOf(await options.validateEntity(db, entityId, scope))
        if (!parent.exists) return NextResponse.json({ error: 'Not found' }, { status: 404 })

        const attachment = await db.query.files.findFirst({
          where: and(
            eq(files.id, attachmentId),
            eq(files.attachedToType, options.entityType),
            eq(files.attachedToId, entityId),
          ),
        })

        if (!attachment) return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })

        await db.delete(files).where(eq(files.id, attachmentId))

        // Station 1.9c.iv (review round 2, finding 7): an object is deleted
        // per STORAGE KEY and not per content hash. The same bytes may live
        // twice — a public object and its private copy — so a row that shares
        // the hash of this one does not share its object: counting by hash
        // leaves the object of this row orphaned, and would delete an object
        // another row still needs when the two rows point at different keys.
        //
        // The junction row of a photo keeps the url of the object after the
        // files row is gone (its `file_id` is set to NULL), and a saved version
        // keeps the url of its own object, so both are counted as references.
        // A vehicle document and a legacy estimate attachment may point at the
        // same object as well.
        for (const object of objectUrlsOfRow(attachment)) {
          const urls = storedUrlsOfKey(object.key)
          const otherRow = await db.query.files.findFirst({
            where: and(
              ne(files.id, attachmentId),
              or(inArray(files.fileUrl, urls), inArray(files.privateFileUrl, urls)),
            ),
            columns: { id: true },
          })
          const otherVersion = await db.query.fileVersions.findFirst({
            where: inArray(fileVersions.fileUrl, urls),
            columns: { id: true },
          })
          const otherPhoto = await db.query.inspectionPhotos.findFirst({
            where: or(
              inArray(inspectionPhotos.photoUrl, urls),
              inArray(inspectionPhotos.privatePhotoUrl, urls),
            ),
            columns: { id: true },
          })
          const otherDocument = await db.query.vehicleDocuments.findFirst({
            where: inArray(vehicleDocuments.fileUrl, urls),
            columns: { id: true },
          })
          const otherEstimateAttachment = await db.query.insuranceEstimateAttachments.findFirst({
            where: inArray(insuranceEstimateAttachments.filePath, urls),
            columns: { id: true },
          })

          if (!otherRow && !otherVersion && !otherPhoto && !otherDocument && !otherEstimateAttachment) {
            await deleteStoredFile(object.url, session.user.tenantSlug)
          }
        }

        // The event carries the branch of the parent, so the listeners of that
        // branch see the attachment (B16).
        broadcastChange(session.user.tenantId, options.broadcastEntityType, 'updated', entityId, undefined, {
          branchIds: branchIdsOf(parent),
        })
        invalidateStorageCache(session.user.tenantId)

        return NextResponse.json({ success: true })
      })
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
      const storageUnavailable = privateStorageUnavailableResponse(error)
      if (storageUnavailable) return storageUnavailable
      console.error(`Error deleting ${options.entityType} attachment:`, error)
      return NextResponse.json({ error: 'Failed to delete attachment' }, { status: 500 })
    }
  }

  return { GET, POST, DELETE }
}
