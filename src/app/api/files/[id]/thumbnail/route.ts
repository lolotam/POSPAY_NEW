import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { getFromR2, keyFromUrl, cdnUrl } from '@/lib/files'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isBranchParentedAttachmentType } from '@/lib/files/attachment-access'
import { isReservedPathUrl } from '@/lib/files/reserved-key-spaces'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'

const SAFE_INLINE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
])

/**
 * Only safe raster images are served inline; anything else (including SVG) is sent as an
 * attachment, and the content type is never guessed by the browser (nosniff). Mirrors
 * SAFE_INLINE_TYPES in the view route.
 */
function dispositionFor(contentType: string, fileName: string): string {
  const mime = contentType.split(';')[0].trim().toLowerCase()
  if (SAFE_INLINE_IMAGE_TYPES.has(mime)) return 'inline'
  return `attachment; filename="${encodeURIComponent(fileName)}"`
}

// GET lightweight thumbnail endpoint — no audit logging, aggressive caching
// Serves pre-generated thumbnail when available, falls back to original file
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
        columns: {
          id: true,
          fileName: true,
          fileUrl: true,
          fileType: true,
          isPrivate: true,
          isFolder: true,
          contentHash: true,
          thumbnailUrl: true,
          attachedToType: true,
        },
      })

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      if (file.isFolder) {
        return NextResponse.json({ error: 'Cannot view a folder' }, { status: 400 })
      }
      // Station 4.13, P3-6: the objects of the reserved namespace of the
      // staff file are served by the station alone, with its own
      // permission. The general path of the platform never streams them
      // and never hands out a public url of the CDN for them.
      //
      // Station 4.13, P1-2: this path serves a VARIANT of the bytes of a
      // file, so the whole reserved space is refused, by its prefix: a
      // thumbnail of a document of the staff file is not a key of the staff
      // file, and it is still the bytes of the staff file.
      if (isReservedPathUrl(file.fileUrl) ||
        isReservedPathUrl(file.thumbnailUrl)) {
        return NextResponse.json({ error: 'File not found on storage' }, { status: 404 })
      }

      // A private object is served only while the private bucket is
      // configured: the check runs before a conditional answer too, so a
      // missing configuration is a 503, never a 304. Only the object this
      // path serves is checked: a public thumbnail of a private original is
      // still served.
      assertPrivateStorageForUrls([file.thumbnailUrl || file.fileUrl])

      // ETag support — skip re-download if browser already has this version
      const etag = file.contentHash ? `"thumb-${file.contentHash}"` : null
      if (etag) {
        const ifNoneMatch = request.headers.get('if-none-match')
        if (ifNoneMatch === etag) {
          // The cached copy may be the private original (the thumbnail
          // fallback): a conditional answer needs every object it could stand
          // for to be reachable.
          assertPrivateStorageForUrls([file.thumbnailUrl, file.fileUrl])
          return new NextResponse(null, { status: 304, headers: { ETag: etag } })
        }
      }

      // Determine which URL to serve: thumbnail (small) or original (fallback)
      const serveUrl = file.thumbnailUrl || file.fileUrl
      const serveMime = (file.thumbnailUrl ? 'image/jpeg' : file.fileType || '')
        .split(';')[0]
        .trim()
        .toLowerCase()
      const canRedirect = SAFE_INLINE_IMAGE_TYPES.has(serveMime)

      // Station 1.9c.iv, R-A4: a row of a branch document is never redirected
      // to a CDN URL, here as in the download route: the object behind that
      // URL is readable by anyone who has it.
      const branchParented = isBranchParentedAttachmentType(file.attachedToType)

      // For public safe images with CDN URL, redirect (browser caches the redirect target)
      if (!branchParented && !file.isPrivate && canRedirect && serveUrl.startsWith('http')) {
        const headers: Record<string, string> = {
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        }
        if (etag) headers['ETag'] = etag
        return NextResponse.redirect(serveUrl, { headers })
      }

      // For public safe images with legacy local path
      if (!branchParented && !file.isPrivate && canRedirect && serveUrl.startsWith('/uploads/')) {
        const key = keyFromUrl(serveUrl)
        if (key) {
          return NextResponse.redirect(cdnUrl(key))
        }
      }

      // For private files, stream from R2
      const key = keyFromUrl(serveUrl)
      if (!key) {
        return NextResponse.json({ error: 'File not found on storage' }, { status: 404 })
      }

      const r2File = await getFromR2(key)
      if (!r2File) {
        // If thumbnail not found in R2, fall back to original
        if (file.thumbnailUrl && serveUrl === file.thumbnailUrl) {
          const origKey = keyFromUrl(file.fileUrl)
          if (origKey) {
            const origFile = await getFromR2(origKey)
            if (origFile) {
              const contentType = file.fileType || origFile.contentType
              const headers: Record<string, string> = {
                'Content-Type': contentType,
                'Content-Disposition': dispositionFor(contentType, file.fileName),
                'Content-Length': String(origFile.buffer.length),
                'Cache-Control': 'private, max-age=86400, stale-while-revalidate=604800',
                'X-Content-Type-Options': 'nosniff',
              }
              if (etag) headers['ETag'] = etag
              return new NextResponse(new Uint8Array(origFile.buffer), { headers })
            }
          }
        }
        return NextResponse.json({ error: 'File not found on storage' }, { status: 404 })
      }

      const contentType = file.thumbnailUrl ? 'image/jpeg' : (file.fileType || r2File.contentType)
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Disposition': dispositionFor(contentType, file.fileName),
        'Content-Length': String(r2File.buffer.length),
        // A branch document is never kept by a shared cache.
        'Cache-Control': branchParented
          ? 'private, no-store'
          : 'private, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
      }
      if (etag) headers['ETag'] = etag

      return new NextResponse(new Uint8Array(r2File.buffer), { headers })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    return NextResponse.json({ error: 'Failed to load thumbnail' }, { status: 500 })
  }
}
