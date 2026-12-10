import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files, fileVersions } from '@/lib/db/schema'
import { eq, desc } from 'drizzle-orm'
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
        columns: { id: true, fileName: true, versionNumber: true },
      })

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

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
        versions,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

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
      const originalFile = await db.query.files.findFirst({
        where: eq(files.id, id),
      })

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
        fileUrl: originalFile.fileUrl,
        fileSize: originalFile.fileSize,
        contentHash: originalFile.contentHash,
        changeDescription: changeDescription || null,
        uploadedBy: session.user.id,
      })

      // Upload the new file to R2
      // The stored name carries the detected extension: the client file name is a label.
      const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
        tenantSlug: session.user.tenantSlug,
        isPrivate: originalFile.isPrivate,
      })

      // The thumbnail belongs to the content: it is regenerated for the new version and
      // dropped when the new version is not an image.
      const r2KeyBase = originalFile.isPrivate
        ? `private/${session.user.tenantSlug}/${contentHash.substring(0, 2)}/${contentHash.substring(0, 12)}-${Date.now()}`
        : `${session.user.tenantSlug}/${contentHash.substring(0, 2)}/${contentHash.substring(0, 12)}-${Date.now()}`
      const thumb = await generateThumbnail(
        buffer,
        typeCheck.mime,
        r2KeyBase,
        originalFile.isPrivate,
        session.user.tenantSlug
      )

      // Update the files record with new version info
      const newVersionNumber = (originalFile.versionNumber || 1) + 1
      const [updated] = await db.update(files)
        .set({
          fileUrl: stored.fileUrl,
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

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/files/[id]/versions', error)
    return NextResponse.json({ error: 'Failed to create file version' }, { status: 500 })
  }
}
