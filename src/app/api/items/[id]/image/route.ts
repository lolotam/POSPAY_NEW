import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { items } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { uploadToR2, deleteFromR2, keyFromUrl } from '@/lib/files'
import { requireQuota, adjustFileStorage } from '@/lib/db/storage-quota'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
const MAX_SIZE = 5 * 1024 * 1024 // 5MB

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id: itemId } = paramsParsed.data
      const formData = await request.formData()
      const file = formData.get('image') as File | null

      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 })
      }

      if (file.size > MAX_SIZE) {
        return NextResponse.json({ error: 'File too large. Maximum 5MB' }, { status: 400 })
      }

      // The quota is checked against the uploaded file's own size, so a file bigger than the
      // remaining space is refused before anything is stored.
      const quotaError = await requireQuota(session!.user.tenantId, 'file', file.size, db)
      if (quotaError) return quotaError

      // The real type comes from the bytes, never from the MIME type the client sent.
      const bytes = await file.arrayBuffer()
      const buffer = Buffer.from(bytes)
      const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, ALLOWED_TYPES)
      if (!typeCheck.valid) {
        return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
      }

      // The row of the item is locked before the object is written: every image
      // of an item has one key, and the release of an update (PUT
      // /api/items/[id]) takes the same lock before it removes that key.
      const [item] = await db.select({ id: items.id, imageUrl: items.imageUrl, imageSize: items.imageSize })
        .from(items)
        .where(and(eq(items.id, itemId), eq(items.tenantId, session!.user.tenantId)))
        .for('update')

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Delete old image from R2 if exists
      const oldSize = item.imageSize || 0
      if (item.imageUrl) {
        const oldKey = keyFromUrl(item.imageUrl)
        if (oldKey) {
          try { await deleteFromR2(oldKey) } catch { /* ignore */ }
        }
      }

      const r2Key = `items/${session!.user.tenantId}/${itemId}.${typeCheck.extension}`
      const imageUrl = await uploadToR2(r2Key, buffer, typeCheck.mime)

      // Update item imageUrl
      await db.update(items)
        .set({ imageUrl, imageSize: buffer.length, updatedAt: new Date() })
        .where(eq(items.id, itemId))

      // Track file storage change (item images bypass files table)
      adjustFileStorage(session!.user.tenantId, buffer.length - oldSize).catch(() => {})

      logAndBroadcast(session!.user.tenantId, 'item', 'updated', itemId, { userId: session!.user.id })

      return NextResponse.json({ imageUrl })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/items/[id]/image', error)
    return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id: itemId } = paramsParsed.data

      // Locked like the upload and the release of an update, so two removals
      // never take the same size off the counter (PR #250 verify, P2).
      const [item] = await db.select({ id: items.id, imageUrl: items.imageUrl, imageSize: items.imageSize })
        .from(items)
        .where(and(eq(items.id, itemId), eq(items.tenantId, session!.user.tenantId)))
        .for('update')

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      if (item.imageUrl) {
        const key = keyFromUrl(item.imageUrl)
        if (key) {
          try { await deleteFromR2(key) } catch { /* ignore */ }
        }
      }

      await db.update(items)
        .set({ imageUrl: null, imageSize: null, updatedAt: new Date() })
        .where(eq(items.id, itemId))

      // Subtract file storage (item images bypass files table)
      if (item.imageSize) {
        adjustFileStorage(session!.user.tenantId, -item.imageSize).catch(() => {})
      }

      logAndBroadcast(session!.user.tenantId, 'item', 'updated', itemId, { userId: session!.user.id })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/items/[id]/image', error)
    return NextResponse.json({ error: 'Failed to remove image' }, { status: 500 })
  }
}
