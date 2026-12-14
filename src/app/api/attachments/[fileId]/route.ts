import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { files, inspectionPhotos } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { validateParams } from '@/lib/validation/helpers'
import { uuidSchema } from '@/lib/validation/schemas/common'
import { getFromR2, getRequestMeta, keyFromUrl, logFileAudit } from '@/lib/files'
import {
  isBranchParentedAttachmentType,
  resolveAttachmentBranch,
} from '@/lib/files/attachment-access'
import { isReservedPathUrl } from '@/lib/files/reserved-key-spaces'
import { requireCompanyScreen, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { logError } from '@/lib/ai/error-logger'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'

/** The types the browser may render inline; every other type is downloaded. */
const SAFE_INLINE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf',
  'video/mp4', 'video/webm',
])

/** No answer of this route is kept by a shared cache (R-A2). */
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

const fileIdParamSchema = z.object({ fileId: uuidSchema })

/** The answer of a row that is missing or outside the scope of the person. */
function notFound() {
  return NextResponse.json(
    { error: 'File not found' },
    { status: 404, headers: NO_STORE_HEADERS }
  )
}

/** The answer of an object that is not in the bucket. */
function notFoundOnStorage() {
  return NextResponse.json(
    { error: 'File not found on storage' },
    { status: 404, headers: NO_STORE_HEADERS }
  )
}

/** A refusal keeps the same cache policy as the object itself. */
function withNoStore(response: Response): Response {
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

/** The entity-tags of an `If-None-Match` header, weak prefix included. */
const ENTITY_TAG_PATTERN = /(?:W\/)?"[^"]*"/g

/**
 * The opaque tag of an entity-tag (RFC 9110, section 8.8.3).
 *
 * The comparison of `If-None-Match` is the WEAK comparison function
 * (section 13.1.2): the `W/` prefix is not part of the opaque tag, so
 * `W/"abc"` and `"abc"` are the same validator.
 */
function opaqueTag(entityTag: string): string | null {
  const trimmed = entityTag.trim()
  const value = trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return null
  return value
}

/**
 * True when the client already holds the object (RFC 9110, section 13.1.2).
 *
 * The header is a single entity-tag, a list of entity-tags or `*`. Every
 * candidate is compared with the weak comparison function, so a weak validator
 * of the client matches the strong validator of the row.
 */
function clientHoldsObject(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  if (ifNoneMatch.trim() === '*') return true

  const current = opaqueTag(etag)
  if (!current) return false

  for (const candidate of ifNoneMatch.match(ENTITY_TAG_PATTERN) ?? []) {
    if (opaqueTag(candidate) === current) return true
  }
  return false
}

/** What the tenant transaction answers about the requested id. */
type Outcome =
  | { kind: 'missing' }
  | {
      kind: 'ok'
      objectUrl: string
      fileName: string
      fileType: string | null
      contentHash: string | null
      /** The files row to write in the audit log, null for a legacy photo. */
      auditFileId: string | null
    }

/**
 * GET the object of an attachment (station 1.9c.iv, R-A2).
 *
 * The object is streamed through the app: there is no redirect to the CDN, so
 * the URL in the browser carries no right of its own. The session and the
 * branch scope of the person decide every answer.
 *
 * The id is the id of a `files` row, or the id of a photo of an inspection
 * written before the unified `files` table: such a photo has no row of its
 * own, and it is served here — behind the same session and the same branch
 * check — instead of a CDN URL (review round 1, finding 1).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return withNoStore(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    }

    const paramsParsed = validateParams(await params, fileIdParamSchema)
    if (!paramsParsed.success) return withNoStore(paramsParsed.response)
    const { fileId } = paramsParsed.data

    // The read of the row and the check of the scope happen in the tenant
    // transaction; the bytes are fetched after it, so the transaction is not
    // held open while the object is read from the bucket.
    const outcome: Outcome = await withTenant(session, async (db) => {
      const scope = scopeOf(session)

      // The tenant RLS of `files` applies: a row of another company is not
      // read.
      const file = await db.query.files.findFirst({
        where: eq(files.id, fileId),
      })

      if (file) {
        if (file.isFolder) return { kind: 'missing' } as const

        const resolution = await resolveAttachmentBranch(db, {
          attachedToType: file.attachedToType,
          attachedToId: file.attachedToId,
          branchId: file.branchId,
          linkedFromFileId: file.linkedFromFileId,
          linkSourceBranchId: file.linkSourceBranchId,
        })

        if (resolution.kind === 'branch') {
          // K4: a row of a branch outside the scope answers like a row that
          // does not exist, so the answer never says the object is there.
          if (!visibleRow(scope, { branchId: resolution.branchId })) {
            return { kind: 'missing' } as const
          }
        } else if (resolution.kind === 'company-only') {
          if (isBranchParentedAttachmentType(file.attachedToType) && scope.mode !== 'company') {
            // The branch of the parent could not be resolved (the parent is
            // gone, or it is hidden by the branch RLS of the person). A scoped
            // person gets the answer of a missing row, never a 403 that would
            // tell them the object exists.
            return { kind: 'missing' } as const
          }
          // A company-only family: the screen has no branch to filter (OD-3).
          requireCompanyScreen(scope)
        }
        // A tenant-wide row is master data every branch shares (R-A6).

        // The private copy is read first (review round 2, finding 2): the copy
        // script keeps the original url in `file_url` for the grace period, and
        // the public original is purged afterwards, so the object that
        // survives is the private one.
        const objectUrl = file.privateFileUrl ?? file.fileUrl

        // Station 4.13, P1-2: the general path of the attachments never
        // serves the bytes of the reserved space of the staff file. The
        // space is refused by its PREFIX, and not by the shape of its key:
        // a row may name a copy, a variant or a locator of the object of a
        // document, and the bytes are the bytes of the staff file. The row
        // answers like a row that does not exist.
        if (isReservedPathUrl(objectUrl)) {
          return { kind: 'missing' } as const
        }

        return {
          kind: 'ok',
          objectUrl,
          fileName: file.fileName,
          fileType: file.fileType,
          contentHash: file.contentHash,
          auditFileId: file.id,
        } as const
      }

      // A photo of an inspection written before the unified `files` table:
      // the object lives under the URL of the row, and the branch is the
      // branch of the work order of the inspection.
      const photo = await db.query.inspectionPhotos.findFirst({
        where: eq(inspectionPhotos.id, fileId),
      })
      if (!photo || photo.fileId) return { kind: 'missing' } as const

      const resolution = await resolveAttachmentBranch(db, {
        attachedToType: 'inspection',
        attachedToId: photo.inspectionId,
      })

      if (resolution.kind === 'branch') {
        if (!visibleRow(scope, { branchId: resolution.branchId })) {
          return { kind: 'missing' } as const
        }
      } else if (scope.mode !== 'company') {
        // The work order of the inspection could not be resolved: a scoped
        // person gets the answer of a missing row (K4).
        return { kind: 'missing' } as const
      }

      // A photo written before the unified `files` table: the copy script
      // records the private copy of its object in `private_photo_url`
      // (review round 2, finding 6), so the protected read keeps working after
      // the public original was purged.
      const photoUrl = photo.privatePhotoUrl ?? photo.photoUrl

      // Station 4.13, P1-2: the reserved space of the staff file is refused
      // here as well, by its prefix.
      if (isReservedPathUrl(photoUrl)) {
        return { kind: 'missing' } as const
      }

      return {
        kind: 'ok',
        objectUrl: photoUrl,
        fileName: photo.caption || 'photo',
        fileType: null,
        contentHash: null,
        auditFileId: null,
      } as const
    })

    if (outcome.kind === 'missing') return notFound()

    const { objectUrl, fileName, fileType, contentHash, auditFileId } = outcome
    const etag = contentHash ? `"${contentHash}"` : null

    // The authorized read is written to the audit log BEFORE the conditional
    // answer (review round 1, finding 9): a 304 is a read that was granted,
    // and a conditional answer that skipped the log would make the audit trail
    // lie about who read the object.
    const { ip, userAgent } = getRequestMeta(request)
    void logFileAudit({
      tenantId: session.user.tenantId,
      fileId: auditFileId,
      userId: session.user.id,
      action: 'downloaded',
      fileName,
      ipAddress: ip,
      userAgent,
    })

    // A private object is served only while the private bucket is
    // configured: checked before a conditional answer too (503, never 304).
    assertPrivateStorageForUrls([objectUrl])

    // ETag support: the browser does not download what it already holds.
    if (etag && clientHoldsObject(request.headers.get('if-none-match'), etag)) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: etag, ...NO_STORE_HEADERS },
      })
    }

    const key = keyFromUrl(objectUrl)
    if (!key) return notFoundOnStorage()

    const r2File = await getFromR2(key)
    if (!r2File) return notFoundOnStorage()

    const contentType = fileType || r2File.contentType
    const disposition = SAFE_INLINE_TYPES.has(contentType)
      ? 'inline'
      : `attachment; filename="${encodeURIComponent(fileName)}"`

    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Disposition': disposition,
      'Content-Length': String(r2File.buffer.length),
      'X-Content-Type-Options': 'nosniff',
      ...NO_STORE_HEADERS,
    }
    if (etag) headers.ETag = etag

    return new NextResponse(new Uint8Array(r2File.buffer), { headers })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is a 403, not a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return withNoStore(refusal)

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return withNoStore(storageUnavailable)
    logError('api/attachments/[fileId]', error)
    return withNoStore(
      NextResponse.json({ error: 'Failed to read attachment' }, { status: 500 })
    )
  }
}
