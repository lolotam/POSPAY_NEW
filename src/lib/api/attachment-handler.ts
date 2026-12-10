import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission, Permission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { broadcastChange } from '@/lib/websocket/broadcast'
import type { EntityType } from '@/lib/websocket/events'
import { validateFile, storeFile, computeFileHash, deleteStoredFile } from '@/lib/files'
import { invalidateStorageCache, requireQuota } from '@/lib/db/storage-quota'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { BranchScopeError } from '@/lib/branches/errors'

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

        return NextResponse.json(fileRecords.map(f => ({
          id: f.id,
          fileName: f.fileName,
          fileType: f.fileType,
          fileSize: f.fileSize,
          filePath: f.fileUrl,
          category: f.category,
          description: f.description,
          createdAt: f.createdAt,
          uploadedByUser: f.uploadedByUser,
        })))
      })
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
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
        const existingFile = await db.query.files.findFirst({
          where: eq(files.contentHash, contentHash),
        })

        let fileUrl: string
        if (existingFile) {
          fileUrl = existingFile.fileUrl
        } else {
          // The stored name carries the detected extension: the client file name is a label.
          const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
            tenantSlug: session.user.tenantSlug,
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
          isPrivate: false,
          isFolder: false,
          attachedToType: options.entityType,
          attachedToId: id,
          uploadedBy: session.user.id,
        }).returning()

        // The event carries the branch of the parent, so the listeners of that
        // branch see the attachment (B16).
        broadcastChange(session.user.tenantId, options.broadcastEntityType, 'updated', id, undefined, {
          branchIds: branchIdsOf(parent),
        })
        invalidateStorageCache(session.user.tenantId)

        return NextResponse.json({
          id: newFile.id,
          fileName: newFile.fileName,
          fileType: newFile.fileType,
          fileSize: newFile.fileSize,
          filePath: newFile.fileUrl,
          createdAt: newFile.createdAt,
        })
      })
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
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

        if (attachment.contentHash) {
          const otherReference = await db.query.files.findFirst({
            where: eq(files.contentHash, attachment.contentHash),
          })
          if (!otherReference) {
            await deleteStoredFile(attachment.fileUrl, session.user.tenantSlug)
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
      console.error(`Error deleting ${options.entityType} attachment:`, error)
      return NextResponse.json({ error: 'Failed to delete attachment' }, { status: 500 })
    }
  }

  return { GET, POST, DELETE }
}
