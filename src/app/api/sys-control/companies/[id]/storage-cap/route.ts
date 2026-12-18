import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { tenants } from '@/lib/db/schema'
import { adminAudit, withRateLimit, adminRateLimitKey, STRICT_LIMIT, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { sysUpdateCompanyStorageCapSchema } from '@/lib/validation/schemas/sys-control'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { invalidateStorageCache } from '@/lib/db/storage-quota'

const BYTES_PER_GB = 1024 ** 3

// PUT /api/sys-control/companies/[id]/storage-cap - Set or clear per-company file storage cap override
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(
      adminRateLimitKey(session.superAdminId),
      '/api/sys-control/companies/storage-cap',
      STRICT_LIMIT
    )
    if (rateLimited) return rateLimited

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const parsed = await validateBody(request, sysUpdateCompanyStorageCapSchema, { keepNulls: true })
    if (!parsed.success) return parsed.response
    const { fileStorageCapGb } = parsed.data

    const existing = await db.query.tenants.findFirst({
      where: eq(tenants.id, id),
      columns: { id: true, name: true, fileStorageCapOverrideBytes: true },
    })

    if (!existing) {
      return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
    }

    const overrideBytes =
      fileStorageCapGb === null ? null : Math.round(fileStorageCapGb * BYTES_PER_GB)

    const [updated] = await db
      .update(tenants)
      .set({
        fileStorageCapOverrideBytes: overrideBytes,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, id))
      .returning({
        id: tenants.id,
        fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
      })

    if (!updated) {
      return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
    }

    invalidateStorageCache(id)

    await adminAudit.update(session.superAdminId, 'tenant_storage_cap', id, {
      tenantName: existing.name,
      previousBytes: existing.fileStorageCapOverrideBytes,
      fileStorageCapOverrideBytes: overrideBytes,
    })

    return NextResponse.json(updated)
  } catch (error) {
    logError('api/sys-control/companies/[id]/storage-cap', error)
    return NextResponse.json({ error: 'Failed to update company file storage cap', code: 'STORAGE_CAP_UPDATE_FAILED' }, { status: 500 })
  }
}
