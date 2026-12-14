import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files, fileVersions } from '@/lib/db/schema'
import { and, eq, desc } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateFile, storeFile, computeFileHash, generateThumbnail } from '@/lib/files'
import { logFileAudit, getRequestMeta } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota, invalidateStorageCache } from '@/lib/db/storage-quota'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { checkUploadedFileType, MANAGED_FILE_TYPES } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isBranchParentedAttachmentType } from '@/lib/files/attachment-access'
import { isPrivateStoredUrl } from '@/lib/files/attachment-storage'
import { serializeFileManagerRow, serializeFileVersionRow } from '@/lib/files/attachment-serialize'
import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'

// GET list all versions of a file
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // Verify the file exists
      const file = await db.query.files.findFirst({
        where: eq(files.id, id),
        columns: {
          id: true,
          fileName: true,
          versionNumber: true,
          attachedToType: true,
          fileUrl: true,
          privateFileUrl: true,
        },
      })

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      // Station 1.9c.iv (review round 2, finding 4): the stored url of a
      // version is the url of an object. An attachment of a branch document —
      // and a row whose object lives under `private/` — never answers it.
      const guarded =
        isBranchParentedAttachmentType(file.attachedToType) ||
        isPrivateStoredUrl(file.fileUrl) ||
        isPrivateStoredUrl(file.privateFileUrl)

      // Station 1.9c.v (review round 1, finding 3): the decision is PER VERSION.
      // A file that was private when a version was archived and that is public
      // today still has that version under `private/`, so the stored url of
      // the version is read on its own and a raw private key is never answered.

      // Get all versions ordered by version number descending
      const versions = await db.query.fileVersions.findMany({
        where: eq(fileVersions.fileId, id),
        with: {
          uploadedByUser: { columns: { id: true, fullName: true } },
        },
        orderBy: [desc(fileVersions.versionNumber)],
      })

      return NextResponse.json({
        file: {
          id: file.id,
          fileName: file.fileName,
          currentVersion: file.versionNumber,
        },
        versions: versions.map((version) =>
          serializeFileVersionRow(version, guarded || isPrivateStoredUrl(version.fileUrl))
        ),
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/[id]/versions', error)
    return NextResponse.json({ error: 'Failed to list file versions' }, { status: 500 })
  }
}

// POST create a new version (upload a new file as the next version)
export async function POST(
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

    // Station 1.9b: a company screen refuses a branch-limited person before the
    // request is read and before the quota is consumed (B7). The file is read
    // and the quota is checked outside the tenant transaction, so the refusal
    // opens a short transaction that loads the scope and nothing else.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    const changeDescription = formData.get('changeDescription') as string | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const validation = validateFile(file)
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 })
    }

    // The quota is checked against the uploaded file's own size, so a file bigger than the
    // remaining space is refused before anything is stored.
    const quotaError = await requireQuota(session.user.tenantId, 'file', file.size)
    if (quotaError) return quotaError

    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)
    // The real type comes from the bytes, never from the MIME type the client sent.
    const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, MANAGED_FILE_TYPES)
    if (!typeCheck.valid) {
      return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
    }
    const contentHash = computeFileHash(buffer)

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      // Get the original file
      // The row is locked before its object is archived on a version (#243
      // review, P1): the version names the object the row carried, so the
      // removal of the row waits for this commit and its reference scan sees
      // the version. The row is rewritten below in any case. FOR NO KEY
      // UPDATE, not FOR UPDATE: the audit of the version writes its row on
      // another connection before this commit, and the check of its foreign
      // key to this row takes FOR KEY SHARE, which FOR UPDATE would block.
      const [originalFile] = await db.select().from(files)
        .where(and(eq(files.id, id), eq(files.tenantId, session.user.tenantId)))
        .for('no key update')
        .limit(1)

      if (!originalFile) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      if (originalFile.isFolder) {
        return NextResponse.json({ error: 'Cannot version a folder' }, { status: 400 })
      }

      // Store the current version in the fileVersions table
      await db.insert(fileVersions).values({
        tenantId: session.user.tenantId,
        fileId: id,
        versionNumber: originalFile.versionNumber || 1,
        // Station 1.9c.iv (review round 3, finding 3): the archived version
        // records the object the reads actually served — the private copy when
        // the copy script wrote one — and not the public original the row
        // keeps for the rollback.
        fileUrl: originalFile.privateFileUrl ?? originalFile.fileUrl,
        fileSize: originalFile.fileSize,
        contentHash: originalFile.contentHash,
        changeDescription: changeDescription || null,
        uploadedBy: session.user.id,
      })

      // Station 1.9c.iv (review round 4, finding 1): the privacy of the new
      // version follows the storage state of the row and the rollout policy,
      // never `isPrivate` alone.
      //
      // An attachment uploaded while the rollout was off keeps
      // `isPrivate = false` even after the copy script filled
      // `private_file_url` with the private copy of its object. Storing the
      // new version by the flag alone moved such an attachment back to the
      // public prefix, and clearing `private_file_url` afterwards left the row
      // reading a public object. The row therefore stays private when it
      // already holds a private copy, when its own object already lives under
      // `private/`, when it says it is private, or when the rollout policy
      // makes an attachment of a branch document private.
      const privateMode = attachmentsPrivateEnabled(session.user.tenantSlug)
      const storePrivate =
        Boolean(originalFile.isPrivate) ||
        Boolean(originalFile.privateFileUrl) ||
        isPrivateStoredUrl(originalFile.fileUrl) ||
        (privateMode && isBranchParentedAttachmentType(originalFile.attachedToType))

      // Upload the new file to R2
      // The stored name carries the detected extension: the client file name is a label.
      const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
        tenantSlug: session.user.tenantSlug,
        isPrivate: storePrivate,
      })

      // The thumbnail belongs to the content: it is regenerated for the new version and
      // dropped when the new version is not an image.
      const r2KeyBase = storePrivate
        ? `private/${session.user.tenantSlug}/${contentHash.substring(0, 2)}/${contentHash.substring(0, 12)}-${Date.now()}`
        : `${session.user.tenantSlug}/${contentHash.substring(0, 2)}/${contentHash.substring(0, 12)}-${Date.now()}`
      const thumb = await generateThumbnail(
        buffer,
        typeCheck.mime,
        r2KeyBase,
        storePrivate,
        session.user.tenantSlug
      )

      // Update the files record with new version info
      const newVersionNumber = (originalFile.versionNumber || 1) + 1
      const [updated] = await db.update(files)
        .set({
          fileUrl: stored.fileUrl,
          // Station 1.9c.iv (review round 3, finding 3): the content of the
          // row is replaced, so the private copy of the PREVIOUS content is no
          // longer the object of this row. The object of the previous version
          // is archived in the version row written above.
          //
          // Station 1.9c.iv (review round 4, finding 1): the column is never
          // cleared into a fallback on a public object. The new version is
          // stored privately and this column points at the NEW private object,
          // so the read answers the bytes of the new version from the private
          // prefix. A row whose new content is public keeps null.
          privateFileUrl: storePrivate ? stored.fileUrl : null,
          // The moment of the previous copy belongs to the previous object,
          // and this route verified no copy: no date is claimed for the new
          // object, so the purge never reads it as an old verified copy.
          privateCopiedAt: null,
          // The flag of the row follows the object it now points at.
          isPrivate: storePrivate,
          fileSize: stored.fileSize,
          contentHash,
          fileType: typeCheck.mime,
          versionNumber: newVersionNumber,
          thumbnailUrl: thumb?.thumbnailUrl ?? null,
          imageWidth: thumb?.imageWidth ?? null,
          imageHeight: thumb?.imageHeight ?? null,
          updatedAt: new Date(),
        })
        .where(eq(files.id, id))
        .returning()

      // Log audit event
      const { ip, userAgent } = getRequestMeta(request)
      await logFileAudit({
        tenantId: session.user.tenantId,
        fileId: id,
        userId: session.user.id,
        action: 'version_created',
        fileName: originalFile.fileName,
        ipAddress: ip,
        userAgent,
        details: { versionNumber: newVersionNumber, changeDescription },
      })

      logAndBroadcast(session.user.tenantId, 'file', 'updated', id)
      invalidateStorageCache(session.user.tenantId)

      // Station 1.9c.iv (review round 2, finding 4): the answer of the new
      // version goes through the serializer of the file manager, so the stored
      // url of an attachment of a branch document never leaves the server.
      return NextResponse.json(
        serializeFileManagerRow({ ...updated }, attachmentsPrivateEnabled(session.user.tenantSlug))
      )
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/files/[id]/versions', error)
    return NextResponse.json({ error: 'Failed to create file version' }, { status: 500 })
  }
}
