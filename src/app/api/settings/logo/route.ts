import { NextRequest, NextResponse } from 'next/server'
import { withTenant, withAuthTenant } from '@/lib/db'
import { authWithCompany } from '@/lib/auth'
import { tenants } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { uploadToR2, deleteFromR2, keyFromUrl } from '@/lib/files'
import { requireQuota, adjustFileStorage } from '@/lib/db/storage-quota'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requirePermission } from '@/lib/auth/roles'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const result = await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const formData = await request.formData()
      const file = formData.get('logo') as File | null

      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 })
      }

      // Validate file size (max 2MB)
      if (file.size > 2 * 1024 * 1024) {
        return NextResponse.json({ error: 'File too large. Maximum 2MB' }, { status: 400 })
      }

      // The quota is checked against the uploaded file's own size, so a file bigger than the
      // remaining space is refused before anything is stored.
      const quotaError = await requireQuota(session.user.tenantId, 'file', file.size, db)
      if (quotaError) return quotaError

      // The real type comes from the bytes, never from the MIME type the client sent.
      const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
      const bytes = await file.arrayBuffer()
      const buffer = Buffer.from(bytes)
      const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, allowedTypes)
      if (!typeCheck.valid) {
        return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
      }

      // Delete old logo from R2 if exists
      const oldLogo = await db.query.tenants.findFirst({
        where: eq(tenants.id, session.user.tenantId),
        columns: { logoUrl: true, logoSize: true }
      })

      const oldSize = oldLogo?.logoSize || 0
      if (oldLogo?.logoUrl) {
        const oldKey = keyFromUrl(oldLogo.logoUrl)
        if (oldKey) {
          try { await deleteFromR2(oldKey) } catch { /* ignore */ }
        }
      }

      const r2Key = `logos/${session.user.tenantId}.${typeCheck.extension}`
      const logoUrl = await uploadToR2(r2Key, buffer, typeCheck.mime)

      // Update tenant logoUrl and size
      await db.update(tenants)
        .set({ logoUrl, logoSize: buffer.length })
        .where(eq(tenants.id, session.user.tenantId))

      // Track file storage change (logos bypass files table) - delta = new - old
      adjustFileStorage(session.user.tenantId, buffer.length - oldSize).catch(() => {})

      logAndBroadcast(session.user.tenantId, 'settings', 'updated', session.user.tenantId, { userId: session.user.id })
      return { logoUrl }
    })

    if (result === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (result instanceof NextResponse) return result

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/settings/logo', error)
    return NextResponse.json({ error: 'Failed to upload logo' }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // Only settings managers can delete logo
      const permError = requirePermission(session, 'manageSettings')
      if (permError) return { error: permError }

      // Get current logo URL and size
      const tenant = await db.query.tenants.findFirst({
        where: eq(tenants.id, session.user.tenantId),
        columns: { logoUrl: true, logoSize: true }
      })

      if (tenant?.logoUrl) {
        const key = keyFromUrl(tenant.logoUrl)
        if (key) {
          try { await deleteFromR2(key) } catch { /* ignore */ }
        }
      }

      // Clear logoUrl and size in database
      await db.update(tenants)
        .set({ logoUrl: null, logoSize: null })
        .where(eq(tenants.id, session.user.tenantId))

      // Subtract logo from file storage counter
      if (tenant?.logoSize) {
        adjustFileStorage(session.user.tenantId, -tenant.logoSize).catch(() => {})
      }

      return { success: true }
    })

    if (result === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error // NextResponse from requirePermission
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/settings/logo', error)
    return NextResponse.json({ error: 'Failed to remove logo' }, { status: 500 })
  }
}
