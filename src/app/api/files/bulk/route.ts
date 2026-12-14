import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'
import { logFileAudit, getRequestMeta } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { bulkFileOperationSchema } from '@/lib/validation/schemas/files'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'

// POST bulk operations on files
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The objects the deleted rows named. They are released only AFTER the
    // transaction committed, and only when no row of the company still names
    // them: the private copy included, which the bulk delete used to leave
    // behind in the private bucket (#230 follow-up).
    const releasedUrls = new Set<string>()

    const response = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, bulkFileOperationSchema)
      if (!parsed.success) return parsed.response
      const { action, fileIds, targetFolderId, tags } = parsed.data

      // Permission check based on action type
      if (action === 'delete') {
        const permError = requirePermission(session, 'deleteFiles')
        if (permError) return permError
      } else if (action === 'move') {
        const permError = requirePermission(session, 'manageFiles')
        if (permError) return permError
      } else if (['star', 'unstar', 'addTags', 'removeTags'].includes(action)) {
        const permError = requirePermission(session, 'uploadFiles')
        if (permError) return permError
      } else {
        return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
      }

      const { ip, userAgent } = getRequestMeta(request)

      let affected = 0

      switch (action) {
        case 'delete': {
          // Get files to delete
          const filesToDelete = await db.query.files.findMany({
            where: inArray(files.id, fileIds),
          })

          if (filesToDelete.length === 0) {
            return NextResponse.json({ success: true, affected: 0 })
          }

          // A private object cannot be removed without the private bucket: the
          // request is refused (503) BEFORE the rows go, so no row is dropped
          // while its object stays behind.
          assertPrivateStorageForUrls(filesToDelete.flatMap((file) => [file.fileUrl, file.thumbnailUrl, file.privateFileUrl]))

          // Delete DB records. The objects to release are read from the rows
          // the DELETE removed, never from the earlier read: a version written
          // in between changed the urls the row carried.
          const deleted = await db.delete(files).where(inArray(files.id, fileIds)).returning({
            isFolder: files.isFolder,
            contentHash: files.contentHash,
            fileUrl: files.fileUrl,
            thumbnailUrl: files.thumbnailUrl,
            privateFileUrl: files.privateFileUrl,
          })

          // A row that is left with the same content still uses the object
          // and its thumbnail, whatever url form it carries (the check the
          // bulk delete always made): only the private copy is released then.
          const hashes = [...new Set(deleted.flatMap((row) => (row.contentHash ? [row.contentHash] : [])))]
          const hashesInUse = new Set(
            hashes.length === 0
              ? []
              : (await db.select({ contentHash: files.contentHash }).from(files).where(and(eq(files.tenantId, session.user.tenantId), inArray(files.contentHash, hashes))))
                .map((row) => row.contentHash)
          )
          for (const row of deleted) {
            if (row.isFolder) continue
            const shared = row.contentHash !== null && hashesInUse.has(row.contentHash)
            for (const url of shared ? [row.privateFileUrl] : [row.fileUrl, row.thumbnailUrl, row.privateFileUrl]) {
              if (url) releasedUrls.add(url)
            }
          }

          for (const file of filesToDelete) {

            // Log each deletion
            logFileAudit({
              tenantId: session.user.tenantId,
              fileId: null,
              userId: session.user.id,
              action: 'deleted',
              fileName: file.fileName,
              ipAddress: ip,
              userAgent,
              details: { bulkOperation: true },
            })
          }

          affected = filesToDelete.length
          invalidateStorageCache(session.user.tenantId)
          break
        }

        case 'move': {
          if (targetFolderId === undefined) {
            return NextResponse.json({ error: 'targetFolderId is required for move action' }, { status: 400 })
          }

          // Validate target folder exists (or null for root)
          if (targetFolderId) {
            const folder = await db.query.files.findFirst({
              where: eq(files.id, targetFolderId),
              columns: { id: true, isFolder: true },
            })
            if (!folder || !folder.isFolder) {
              return NextResponse.json({ error: 'Target folder not found' }, { status: 404 })
            }
          }

          const result = await db.update(files)
            .set({
              folderId: targetFolderId || null,
              updatedAt: new Date(),
            })
            .where(inArray(files.id, fileIds))
            .returning({ id: files.id })

          affected = result.length
          break
        }

        case 'star': {
          const result = await db.update(files)
            .set({
              isStarred: true,
              updatedAt: new Date(),
            })
            .where(inArray(files.id, fileIds))
            .returning({ id: files.id })

          affected = result.length
          break
        }

        case 'unstar': {
          const result = await db.update(files)
            .set({
              isStarred: false,
              updatedAt: new Date(),
            })
            .where(inArray(files.id, fileIds))
            .returning({ id: files.id })

          affected = result.length
          break
        }

        case 'addTags': {
          if (!tags || !Array.isArray(tags) || tags.length === 0) {
            return NextResponse.json({ error: 'tags array is required for addTags action' }, { status: 400 })
          }

          // Use PostgreSQL array_cat to merge tags, then remove duplicates with array_agg(distinct)
          const result = await db.update(files)
            .set({
              tags: sql`(
                SELECT array_agg(DISTINCT elem)
                FROM unnest(coalesce(${files.tags}, ARRAY[]::text[]) || ARRAY[${sql.join(tags.map(t => sql`${t}`), sql`, `)}]::text[]) AS elem
              )`,
              updatedAt: new Date(),
            })
            .where(inArray(files.id, fileIds))
            .returning({ id: files.id })

          affected = result.length
          break
        }

        case 'removeTags': {
          if (!tags || !Array.isArray(tags) || tags.length === 0) {
            return NextResponse.json({ error: 'tags array is required for removeTags action' }, { status: 400 })
          }

          // Remove specified tags from the array
          const result = await db.update(files)
            .set({
              tags: sql`(
                SELECT coalesce(array_agg(elem), ARRAY[]::text[])
                FROM unnest(coalesce(${files.tags}, ARRAY[]::text[])) AS elem
                WHERE elem != ALL(ARRAY[${sql.join(tags.map(t => sql`${t}`), sql`, `)}]::text[])
              )`,
              updatedAt: new Date(),
            })
            .where(inArray(files.id, fileIds))
            .returning({ id: files.id })

          affected = result.length
          break
        }
      }

      // Broadcast changes for each affected file
      for (const fileId of fileIds) {
        logAndBroadcast(session.user.tenantId, 'file', action === 'delete' ? 'deleted' : 'updated', fileId)
      }

      return NextResponse.json({ success: true, affected })
    })

    // The rows are gone (the transaction committed): each object goes only
    // when the reference scan of the company finds no row that still names
    // it. A failed scan or removal is logged as retryable by the helper and
    // never changes the answer of the delete that committed.
    for (const url of releasedUrls) {
      await deleteObjectIfUnreferenced(session.user.tenantId, url, session.user.tenantSlug, 'files.bulk_delete').catch(() => {})
    }

    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/bulk', error)
    return NextResponse.json({ error: 'Failed to perform bulk operation' }, { status: 500 })
  }
}
