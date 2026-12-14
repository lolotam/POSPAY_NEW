import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { storeFile, generateThumbnail } from '@/lib/files'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'
import { getFromR2, keyFromUrl } from '@/lib/files'
import { logFileAudit, getRequestMeta } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateFileSchema } from '@/lib/validation/schemas/files'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { extensionForFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { serializeFileManagerRow } from '@/lib/files/attachment-serialize'
import { isBranchParentedAttachmentType } from '@/lib/files/attachment-access'
import { isReservedPathUrl } from '@/lib/files/reserved-key-spaces'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

// GET single file metadata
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
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const file = await db.query.files.findFirst({
        where: eq(files.id, id),
        with: {
          uploadedByUser: { columns: { fullName: true } },
          parentFolder: { columns: { id: true, fileName: true } },
        },
      })

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      // Station 1.9c.iv (review round 1, finding 2): the detail of a row of a
      // branch document carries the route that streams the object, never the
      // URL of the object.
      return NextResponse.json(
        serializeFileManagerRow({ ...file }, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch file' }, { status: 500 })
  }
}

// PUT update file metadata (rename, move, update description/category, toggle private)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageFiles')
    if (permError) return permError

    // The old objects of a privacy change are released after the commit,
    // through the reference scan (#245 review round 2, P1): a removal inside the
    // transaction lost the object of a row that a later abort left in place.
    const releasedUrls: string[] = []
    const response = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateFileSchema)
      if (!parsed.success) return parsed.response
      const { fileName, folderId, description, category, isPrivate } = parsed.data

      const existing = await db.query.files.findFirst({
        where: eq(files.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      // Station 4.13, P1-2: the change of the privacy of a row COPIES the
      // bytes of its object to another place of the bucket. A row that names
      // the reserved space of the staff file is refused: the bytes of the
      // staff file are served by the station alone, with its own
      // permission, and they never leave their namespace through the general
      // path of the platform.
      if (
        isReservedPathUrl(existing.fileUrl) ||
        isReservedPathUrl(existing.privateFileUrl) ||
        isReservedPathUrl(existing.thumbnailUrl)
      ) {
        return NextResponse.json(
          {
            error: 'The object of this file belongs to a reserved space of the platform',
            reason: 'RESERVED_KEY_SPACE_LOCKED',
          },
          { status: 400 },
        )
      }

      // Station 1.9c.iv (review round 1, finding 2): the privacy of an
      // attachment of a branch document is decided by the document screen and
      // by the rollout, never by the generic route of the file manager: a flip
      // to public would copy the object to the CDN and hand a branch document
      // to anyone who has the URL.
      if (
        isBranchParentedAttachmentType(existing.attachedToType) &&
        isPrivate !== undefined &&
        isPrivate !== existing.isPrivate
      ) {
        return NextResponse.json({
          error: 'The privacy of an attachment of a branch document cannot be changed here',
          reason: 'BRANCH_ATTACHMENT_PRIVACY_LOCKED',
        }, { status: 400 })
      }

      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      if (fileName !== undefined) updateData.fileName = fileName
      if (folderId !== undefined) updateData.folderId = folderId || null
      if (description !== undefined) updateData.description = description || null
      if (category !== undefined) updateData.category = category || null

      // Handle private/public toggle - re-upload to new R2 path
      if (isPrivate !== undefined && isPrivate !== existing.isPrivate && !existing.isFolder) {
        // The row is locked before the reference check and the removal of its
        // old object (#245 review, P1): a copy that holds the row FOR SHARE
        // commits first, and the check below then sees it and keeps the object.
        const [lockedRow] = await db.select({ fileUrl: files.fileUrl }).from(files)
          .where(and(eq(files.id, id), eq(files.tenantId, session.user.tenantId)))
          .for('no key update')
        if (!lockedRow || lockedRow.fileUrl !== existing.fileUrl) {
          return NextResponse.json({ error: 'The file changed meanwhile, try again' }, { status: 409 })
        }
        try {
          const oldKey = keyFromUrl(existing.fileUrl)
          if (!oldKey) {
            return NextResponse.json({ error: 'Cannot resolve file location' }, { status: 500 })
          }

          const r2File = await getFromR2(oldKey)
          if (!r2File) {
            return NextResponse.json({ error: 'File not found on storage' }, { status: 500 })
          }

          // The extension comes from the stored type of the file, never from the display
          // name: the user can rename the file, the content cannot change.
          const extension = extensionForFileType(existing.fileType)
          const stored = await storeFile(r2File.buffer, `upload.${extension}`, {
            tenantSlug: session.user.tenantSlug,
            isPrivate,
          })

          for (const url of [existing.fileUrl, existing.thumbnailUrl, existing.privateFileUrl]) {
            if (url) releasedUrls.push(url)
          }

          updateData.fileUrl = stored.fileUrl
          updateData.isPrivate = isPrivate

          // Station 1.9c.iv (review round 5, finding 2): the private pointer of
          // the row follows the object it points at now, in the SAME update as
          // the storage change. Going public clears it: a pointer left behind
          // made the protected read answer the object of the previous version
          // (or an object this route just deleted) and made the next version
          // private again against the choice of the user. Going private records
          // the private object this route stored. The moment of the previous
          // copy belongs to the previous object and this route verified no
          // copy: it is cleared in both directions, so the purge never reads
          // the new object as an old verified copy.
          updateData.privateFileUrl = isPrivate ? stored.fileUrl : null
          updateData.privateCopiedAt = null

          // Regenerate thumbnail for the new privacy setting
          if (existing.fileType?.startsWith('image/') && existing.fileType !== 'image/svg+xml') {
            const r2KeyBase = isPrivate
              ? `private/${session.user.tenantSlug}/${existing.contentHash?.substring(0, 2) || 'xx'}/${existing.contentHash?.substring(0, 12) || 'file'}-${Date.now()}`
              : `${session.user.tenantSlug}/${existing.contentHash?.substring(0, 2) || 'xx'}/${existing.contentHash?.substring(0, 12) || 'file'}-${Date.now()}`
            const thumb = await generateThumbnail(r2File.buffer, existing.fileType, r2KeyBase, isPrivate, session.user.tenantSlug)
            if (thumb) {
              updateData.thumbnailUrl = thumb.thumbnailUrl
              updateData.imageWidth = thumb.imageWidth
              updateData.imageHeight = thumb.imageHeight
            } else {
              updateData.thumbnailUrl = null
            }
          }
        } catch (err) {
          const storageUnavailable = privateStorageUnavailableResponse(err)
          if (storageUnavailable) return storageUnavailable
          logError('api/files/[id]', err)
          return NextResponse.json({ error: 'Failed to move file' }, { status: 500 })
        }
      }

      const [updated] = await db.update(files)
        .set(updateData)
        .where(eq(files.id, id))
        .returning()

      logAndBroadcast(session.user.tenantId, 'file', 'updated', id)

      // Audit logging (fire and forget)
      const { ip, userAgent } = getRequestMeta(request)
      if (fileName !== undefined && fileName !== existing.fileName) {
        logFileAudit({
          tenantId: session.user.tenantId,
          fileId: id,
          userId: session.user.id,
          action: 'renamed',
          fileName: fileName,
          ipAddress: ip,
          userAgent,
          details: { oldName: existing.fileName, newName: fileName },
        })
      }
      if (folderId !== undefined && folderId !== existing.folderId) {
        logFileAudit({
          tenantId: session.user.tenantId,
          fileId: id,
          userId: session.user.id,
          action: 'moved',
          fileName: existing.fileName,
          ipAddress: ip,
          userAgent,
          details: { oldFolderId: existing.folderId, newFolderId: folderId || null },
        })
      }

      return NextResponse.json(
        serializeFileManagerRow({ ...updated }, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
    for (const url of new Set(releasedUrls)) {
      await deleteObjectIfUnreferenced(session.user.tenantId, url, session.user.tenantSlug, 'files.privacy_change').catch(() => {})
    }
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/[id]', error)
    return NextResponse.json({ error: 'Failed to update file' }, { status: 500 })
  }
}

// DELETE file
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'deleteFiles')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const releasedUrls: string[] = []
    const response = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The row is locked, as the bulk delete locks its rows, so a writer
      // reusing its object waits and the release below sees its row.
      const [file] = await db.select().from(files)
        .where(and(eq(files.id, id), eq(files.tenantId, session.user.tenantId)))
        .for('update')

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      // A private object cannot be removed without the private bucket: refused
      // (503) before the row goes, as the bulk delete does.
      if (!file.isFolder) assertPrivateStorageForUrls([file.fileUrl, file.thumbnailUrl, file.privateFileUrl])

      await db.delete(files).where(and(eq(files.id, id), eq(files.tenantId, session.user.tenantId)))

      // The objects go after the commit, through the reference scan of the
      // company: a match by content hash on files alone missed a saved version
      // that still names the object (PR #245 round 4).
      if (!file.isFolder) {
        for (const url of [file.fileUrl, file.thumbnailUrl, file.privateFileUrl]) {
          if (url) releasedUrls.push(url)
        }
      }

      logAndBroadcast(session.user.tenantId, 'file', 'deleted', id)
      invalidateStorageCache(session.user.tenantId)

      // Audit log (fire and forget)
      const { ip, userAgent } = getRequestMeta(request)
      logFileAudit({
        tenantId: session.user.tenantId,
        fileId: null, // File record already deleted
        userId: session.user.id,
        action: 'deleted',
        fileName: file.fileName,
        ipAddress: ip,
        userAgent,
      })

      return NextResponse.json({ success: true })
    })

    for (const url of releasedUrls) {
      await deleteObjectIfUnreferenced(session.user.tenantId, url, session.user.tenantSlug, 'files.delete').catch(() => {})
    }

    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/[id]', error)
    return NextResponse.json({ error: 'Failed to delete file' }, { status: 500 })
  }
}
