import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { inArray, eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logFileAudit, getRequestMeta } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { bulkCopySchema } from '@/lib/validation/schemas/files'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isBranchParentedAttachmentType } from '@/lib/files/attachment-access'
import { isReservedUrl } from '@/lib/files/reserved-key-spaces'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'

// POST: Copy files to a target folder (duplicate DB records, reuse R2 objects via contentHash)
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageFiles')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const quotaError = await requireQuota(session.user.tenantId, 'standard')
      if (quotaError) return quotaError

      const parsed = await validateBody(request, bulkCopySchema)
      if (!parsed.success) return parsed.response
      const { fileIds, targetFolderId } = parsed.data

      const { ip, userAgent } = getRequestMeta(request)

      // Validate target folder if provided
      if (targetFolderId) {
        // The folder is locked before the sources, in the order of its removal
        // (folder, then its files), so a removal of the folder and this copy
        // never wait on each other (#245 review, P2).
        const [folder] = await db.select({ id: files.id }).from(files)
          .where(and(eq(files.tenantId, session.user.tenantId), eq(files.id, targetFolderId), eq(files.isFolder, true)))
          .for('key share')
        if (!folder) {
          return NextResponse.json({ error: 'Target folder not found' }, { status: 404 })
        }
      }

      // Get source files (skip folders - only copy files)
      // The sources are locked FOR SHARE, in the order of their ids, before
      // their objects are shared (#243 review, P1): a removal of a source
      // that committed first leaves no row to copy, and a removal that comes
      // after waits for this commit, so its reference scan sees the copy and
      // keeps the object.
      const sourceFiles = await db.select().from(files)
        .where(and(eq(files.tenantId, session.user.tenantId), inArray(files.id, fileIds), eq(files.isFolder, false)))
        .orderBy(files.id)
        .for('share')

      if (sourceFiles.length === 0) {
        return NextResponse.json({ success: true, affected: 0 })
      }

      // Station 1.9c.iv (review round 2, finding 4): the copy of the file
      // manager shares the object of the source and drops `attachedToType`,
      // `branchId` and the privacy of the row, so a copy of an attachment of a
      // branch document would leave the guards of the attachments (R-A1, R-A3)
      // and would be answered as a row of the file manager. Such a row is
      // refused: it is copied by the link route of its document, which keeps
      // every guard.
      const branchAttachment = sourceFiles.find((src) =>
        isBranchParentedAttachmentType(src.attachedToType)
      )
      if (branchAttachment) {
        return NextResponse.json({
          error: 'An attachment of a branch document cannot be copied from the file manager',
          reason: 'BRANCH_ATTACHMENT_COPY_NOT_ALLOWED',
        }, { status: 400 })
      }
      // Station 4.13, P3-6: a row that names an object of the reserved
      // namespace of the staff file is never copied: the copy would put the
      // object of the document of a company in the file manager of another
      // one, and the general path would serve it.
      const reservedSource = sourceFiles.find(
        (src) => isReservedUrl(src.fileUrl) || isReservedUrl(src.privateFileUrl),
      )
      if (reservedSource) {
        return NextResponse.json(
          {
            error:
              'A document of the staff file cannot be copied from the file manager',
            reason: 'RESERVED_KEY_SPACE_COPY_NOT_ALLOWED',
          },
          { status: 400 },
        )
      }

      // Check for name conflicts in target folder to append " (copy)"
      const existingNames = new Set<string>()
      const existingInTarget = await db.query.files.findMany({
        where: targetFolderId
          ? eq(files.folderId, targetFolderId)
          : eq(files.folderId, '00000000-0000-0000-0000-000000000000'), // won't match - use isNull below
        columns: { fileName: true },
      })

      // If targeting root, fetch root files
      if (!targetFolderId) {
        const rootFiles = await db.query.files.findMany({
          where: and(
            eq(files.isFolder, false),
            // RLS handles tenant filtering
          ),
          columns: { fileName: true, folderId: true },
        })
        for (const f of rootFiles) {
          if (!f.folderId) existingNames.add(f.fileName)
        }
      } else {
        for (const f of existingInTarget) {
          existingNames.add(f.fileName)
        }
      }

      // Create copies
      const newFiles = []
      for (const src of sourceFiles) {
        let newName = src.fileName
        // If same folder or name exists, add " (copy)" suffix
        if (existingNames.has(newName)) {
          const ext = newName.lastIndexOf('.')
          if (ext > 0) {
            const base = newName.substring(0, ext)
            const extension = newName.substring(ext)
            newName = `${base} (copy)${extension}`
          } else {
            newName = `${newName} (copy)`
          }
          // Handle multiple copies
          let counter = 2
          while (existingNames.has(newName)) {
            if (ext > 0) {
              const base = src.fileName.substring(0, ext)
              const extension = src.fileName.substring(ext)
              newName = `${base} (copy ${counter})${extension}`
            } else {
              newName = `${src.fileName} (copy ${counter})`
            }
            counter++
          }
        }
        existingNames.add(newName)

        const [copied] = await db.insert(files).values({
          tenantId: session.user.tenantId,
          fileName: newName,
          fileUrl: src.fileUrl, // Reuse same R2 object
          fileSize: src.fileSize,
          fileType: src.fileType,
          contentHash: src.contentHash, // Same hash = dedup on delete
          isPrivate: src.isPrivate,
          isFolder: false,
          folderId: targetFolderId || null,
          category: src.category,
          description: src.description,
          tags: src.tags,
          uploadedBy: session.user.id,
        }).returning()

        newFiles.push(copied)

        logFileAudit({
          tenantId: session.user.tenantId,
          fileId: copied.id,
          userId: session.user.id,
          action: 'copied',
          fileName: newName,
          ipAddress: ip,
          userAgent,
          details: { sourceFileId: src.id, bulkOperation: true },
        })
      }

      // Broadcast for each new file
      for (const f of newFiles) {
        logAndBroadcast(session.user.tenantId, 'file', 'created', f.id)
      }

      return NextResponse.json({ success: true, affected: newFiles.length })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/bulk-copy', error)
    return NextResponse.json({ error: 'Failed to copy files' }, { status: 500 })
  }
}
