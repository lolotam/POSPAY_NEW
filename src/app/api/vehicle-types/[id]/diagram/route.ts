import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { vehicleTypes, vehicleTypeDiagramViews, files, fileVersions } from '@/lib/db/schema'
import { eq, and, or, isNull, sql, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateFile, storeFile, computeFileHash } from '@/lib/files'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota, invalidateStorageCache } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'
import { assertPrivateStorageForUrls } from '@/lib/files/r2'
import { lockRowForReuse } from '@/lib/files/reuse-lock'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

// GET diagram for a vehicle type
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
      const vehicleType = await db.query.vehicleTypes.findFirst({
        where: and(
          eq(vehicleTypes.id, id),
          or(
            isNull(vehicleTypes.tenantId),
            eq(vehicleTypes.tenantId, session.user.tenantId)
          )
        ),
        with: {
          diagramViews: true,
        },
      })

      if (!vehicleType) {
        return NextResponse.json({ error: 'Vehicle type not found' }, { status: 404 })
      }

      const diagram = vehicleType.diagramViews?.[0] || null

      return NextResponse.json({
        vehicleTypeId: id,
        hasDiagram: !!diagram?.imageUrl,
        diagram: diagram ? {
          id: diagram.id,
          imageUrl: diagram.imageUrl,
          imageWidth: diagram.imageWidth,
          imageHeight: diagram.imageHeight,
        } : null,
      })
    })
  } catch (error) {
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/vehicle-types/[id]/diagram', error)
    return NextResponse.json({ error: 'Failed to fetch diagram' }, { status: 500 })
  }
}

// POST upload diagram image
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicleTypes')
    if (permError) return permError

    // The objects of the replaced diagram rows. They are released after the
    // commit, through the reference scan: a re-upload of the same image names
    // the same object in its new row, and the scan keeps it. Removing them in
    // the transaction deleted the object the new row then pointed at.
    const releasedUrls = new Set<string>()

    const response = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before the body is read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const formData = await request.formData()
      const file = formData.get('file') as File | null

      if (!file) {
        return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })
      }

      const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
      const validation = validateFile(file, { maxSize: 5 * 1024 * 1024 })
      if (!validation.valid) {
        return NextResponse.json({ error: validation.error }, { status: 400 })
      }

      const imageWidth = formData.get('width') ? parseInt(formData.get('width') as string, 10) : null
      const imageHeight = formData.get('height') ? parseInt(formData.get('height') as string, 10) : null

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

      const vehicleType = await db.query.vehicleTypes.findFirst({
        where: and(
          eq(vehicleTypes.id, id),
          or(
            eq(vehicleTypes.tenantId, session.user.tenantId),
            isNull(vehicleTypes.tenantId)
          )
        ),
      })

      if (!vehicleType) {
        return NextResponse.json(
          { error: 'Vehicle type not found or cannot be modified' },
          { status: 404 }
        )
      }

      if (vehicleType.isSystemDefault && (!session.user.role || !['owner', 'manager'].includes(session.user.role))) {
        return NextResponse.json(
          { error: 'Only owners and managers can modify system default vehicle types' },
          { status: 403 }
        )
      }

      // Check dedup
      // Two uploads of the diagram of one vehicle type run one after the
      // other: both would lock the old row FOR SHARE and then wait on each
      // other to delete it (#245 review, P2).
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'vehicle-type-diagram:' + id.toLowerCase()}, 0))`)

      // The rows this upload replaces are locked first, in id order (the
      // order of the bulk delete), before the reuse lock below: taking the
      // reuse lock first could wait in the other order (#262 review). Their
      // objects, those of their saved versions and of the view this upload
      // rewrites are gathered now: the versions go with the rows (cascade).
      const oldFiles = await db.select().from(files)
        .where(and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.attachedToType, 'vehicle-type'),
          eq(files.attachedToId, id),
          eq(files.attachedToField, 'diagram'),
        ))
        .orderBy(files.id)
        .for('update')
      // The view rewritten below is this locked row, by id, so the url checked
      // and released is the url replaced (#262 round 2).
      const [ownView] = await db.select({ id: vehicleTypeDiagramViews.id, imageUrl: vehicleTypeDiagramViews.imageUrl }).from(vehicleTypeDiagramViews)
        .where(and(eq(vehicleTypeDiagramViews.vehicleTypeId, id), eq(vehicleTypeDiagramViews.tenantId, session.user.tenantId)))
        .orderBy(vehicleTypeDiagramViews.sortOrder, vehicleTypeDiagramViews.id)
        .limit(1)
        .for('update')
      const replacedUrls = await diagramObjectUrls(db, session.user.tenantId, oldFiles, ownView ? [ownView.imageUrl] : [])
      // A private object cannot be removed without the private bucket: refused
      // (503) before anything is stored or deleted.
      assertPrivateStorageForUrls(replacedUrls)

      // The candidate is locked before its object is reused (#243 review, P1).
      const existingFile = await lockRowForReuse(db, await db.query.files.findFirst({
        where: eq(files.contentHash, contentHash),
      }), session.user.tenantId)

      let fileUrl: string

      // Station 1.9c.iv (review round 1, finding 5): a diagram of a vehicle
      // type is master data every branch renders (R-A6), so it is stored
      // under the public prefix. The object of another row with the same bytes
      // is reused only when it is a public object: reusing an object under
      // `private/` would give the diagram a path the CDN does not serve and
      // the diagram would disappear from every screen that renders it.
      if (canReuseStoredObject(existingFile, false)) {
        fileUrl = existingFile.fileUrl
      } else {
        // The stored name carries the detected extension: the client file name is a label.
        const stored = await storeFile(buffer, `upload.${typeCheck.extension}`, {
          tenantSlug: session.user.tenantSlug,
        })
        fileUrl = stored.fileUrl
      }

      // Delete the old diagram rows (locked above); their objects, those of
      // their versions and of the view rewritten below go after the commit.
      for (const url of replacedUrls) releasedUrls.add(url)
      for (const old of oldFiles) {
        await db.delete(files).where(eq(files.id, old.id))
      }

      // Insert new file record
      await db.insert(files).values({
        tenantId: session.user.tenantId,
        fileName: file.name,
        fileUrl,
        fileSize: file.size,
        fileType: typeCheck.mime,
        contentHash,
        isPrivate: false,
        isFolder: false,
        attachedToType: 'vehicle-type',
        attachedToId: id,
        attachedToField: 'diagram',
        imageWidth,
        imageHeight,
        uploadedBy: session.user.id,
      })

      // Update/create diagram view for backward compat.
      // Only this tenant's own view: shared (tenant_id IS NULL) views are never edited here.
      const existingView = ownView

      if (existingView) {
        await db.update(vehicleTypeDiagramViews)
          .set({ imageUrl: fileUrl, imageWidth, imageHeight })
          .where(eq(vehicleTypeDiagramViews.id, existingView.id))
      } else {
        await db.insert(vehicleTypeDiagramViews).values({
          tenantId: session.user.tenantId,
          vehicleTypeId: id,
          viewName: 'top',
          imageUrl: fileUrl,
          imageWidth,
          imageHeight,
          sortOrder: 0,
        })
      }

      logAndBroadcast(session.user.tenantId, 'vehicle-type', 'updated', id)
      invalidateStorageCache(session.user.tenantId)

      return NextResponse.json({
        success: true,
        imageUrl: fileUrl,
        imageWidth,
        imageHeight,
      })
    })

    for (const url of releasedUrls) {
      await deleteObjectIfUnreferenced(session.user.tenantId, url, session.user.tenantSlug, 'vehicle_types.diagram_replace').catch(() => {})
    }

    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/vehicle-types/[id]/diagram', error)
    return NextResponse.json({ error: 'Failed to upload diagram' }, { status: 500 })
  }
}

// DELETE remove diagram image
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const deleteReleased = new Set<string>()
    const response = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const vehicleType = await db.query.vehicleTypes.findFirst({
        where: and(
          eq(vehicleTypes.id, id),
          or(
            eq(vehicleTypes.tenantId, session.user.tenantId),
            isNull(vehicleTypes.tenantId)
          )
        ),
      })

      if (!vehicleType) {
        return NextResponse.json(
          { error: 'Vehicle type not found or cannot be modified' },
          { status: 404 }
        )
      }

      if (vehicleType.isSystemDefault && (!session.user.role || !['owner', 'manager'].includes(session.user.role))) {
        return NextResponse.json(
          { error: 'Only owners and managers can modify system default vehicle types' },
          { status: 403 }
        )
      }

      // The upload of a diagram of this type runs before or after this delete,
      // never across it: a replacement written meanwhile would escape the read
      // below and lose its view (#262 review).
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'vehicle-type-diagram:' + id.toLowerCase()}, 0))`)

      // Delete file records, locked in id order (see the POST above).
      const diagramFiles = await db.select().from(files)
        .where(and(
          eq(files.attachedToType, 'vehicle-type'),
          eq(files.attachedToId, id),
          eq(files.attachedToField, 'diagram'),
          eq(files.tenantId, session.user.tenantId),
        ))
        .orderBy(files.id)
        .for('update')
      const ownViews = await db.select({ id: vehicleTypeDiagramViews.id, imageUrl: vehicleTypeDiagramViews.imageUrl }).from(vehicleTypeDiagramViews)
        .where(and(eq(vehicleTypeDiagramViews.vehicleTypeId, id), eq(vehicleTypeDiagramViews.tenantId, session.user.tenantId)))
        .for('update')
      const removedUrls = await diagramObjectUrls(db, session.user.tenantId, diagramFiles, ownViews.map((view) => view.imageUrl))
      assertPrivateStorageForUrls(removedUrls)
      for (const url of removedUrls) deleteReleased.add(url)

      // The objects are released after the commit, through the reference scan
      // (#245 review round 3, P1): a removal inside the transaction lost the
      // object of a row that an abort (a detected deadlock) put back.
      for (const f of diagramFiles) {
        await db.delete(files).where(eq(files.id, f.id))
      }

      // Delete only this tenant's own diagram views, never shared (tenant_id IS NULL) ones
      // Only the views locked and checked above, by id: a view created after
      // that read (diagram-views) is not removed with an unchecked object.
      if (ownViews.length > 0) {
        await db.delete(vehicleTypeDiagramViews)
          .where(and(
            inArray(vehicleTypeDiagramViews.id, ownViews.map((view) => view.id)),
            eq(vehicleTypeDiagramViews.tenantId, session.user.tenantId)
          ))
      }

      logAndBroadcast(session.user.tenantId, 'vehicle-type', 'updated', id)
      invalidateStorageCache(session.user.tenantId)

      return NextResponse.json({ success: true })
    })
    for (const url of deleteReleased) {
      await deleteObjectIfUnreferenced(session.user.tenantId, url, session.user.tenantSlug, 'vehicle_types.diagram_delete').catch(() => {})
    }
    return response
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const storageUnavailable = privateStorageUnavailableResponse(error)
    if (storageUnavailable) return storageUnavailable
    logError('api/vehicle-types/[id]/diagram', error)
    return NextResponse.json({ error: 'Failed to delete diagram' }, { status: 500 })
  }
}

/**
 * The objects a diagram change releases: the urls of the locked rows (file,
 * thumbnail, private copy), of their saved versions (removed with the rows by
 * the cascade) and of the views it rewrites or removes. The rows are locked,
 * so no version is saved in between.
 */
async function diagramObjectUrls(
  db: TenantDb,
  tenantId: string,
  rows: Array<{ id: string; fileUrl: string | null; thumbnailUrl: string | null; privateFileUrl: string | null }>,
  viewUrls: Array<string | null>,
): Promise<string[]> {
  const urls = new Set<string>()
  for (const row of rows) for (const url of [row.fileUrl, row.thumbnailUrl, row.privateFileUrl]) if (url) urls.add(url)
  if (rows.length > 0) {
    const versions = await db.select({ fileUrl: fileVersions.fileUrl }).from(fileVersions)
      .where(and(eq(fileVersions.tenantId, tenantId), inArray(fileVersions.fileId, rows.map((row) => row.id))))
    for (const version of versions) if (version.fileUrl) urls.add(version.fileUrl)
  }
  for (const url of viewUrls) if (url) urls.add(url)
  return [...urls]
}
