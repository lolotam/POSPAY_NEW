import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, files, warehouses } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { invalidateStorageCache, requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { linkAttachmentsSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { documentBranches, documentInScope } from '@/lib/branches/document-scope'

// POST link existing attachments to this estimate
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'file')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data
    const parsed = await validateBody(request, linkAttachmentsSchema)
    if (!parsed.success) return parsed.response
    const { attachmentIds } = parsed.data

    return await withTenant(session, async (db) => {
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: eq(insuranceEstimates.id, estimateId),
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person may link a file only to the estimates
      // of the stock locations of their own branches.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

      // Fetch source files
      const sourceFiles = await db.query.files.findMany({
        where: inArray(files.id, attachmentIds),
      })

      // Station 1.9b, review round 2 (finding 2): a source file may be linked
      // only when it is not private and when the document it is attached to is
      // inside the scope of the person. The `files` table is isolated by tenant
      // only, so without this check a scoped person copies the attachments of
      // the documents of another branch (and their download URLs) onto an
      // estimate of their own branch.
      //
      // An identifier that is missing, private or outside the scope is
      // refused like an identifier that does not exist, so the answer never
      // says which one it was.
      const scope = scopeOf(session)
      const linkableFiles: typeof sourceFiles = []
      for (const source of sourceFiles) {
        if (source.isPrivate || !source.attachedToId) continue
        const document = await documentBranches(db, source.attachedToType ?? '', source.attachedToId)
        if (!documentInScope(scope, document)) continue
        linkableFiles.push(source)
      }

      const requestedIds = new Set(attachmentIds)
      if (linkableFiles.length !== requestedIds.size) {
        return NextResponse.json({ error: 'No valid attachments found' }, { status: 404 })
      }

      // Get existing content hashes in this estimate to avoid duplicates
      const existingFiles = await db.query.files.findMany({
        where: and(
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, estimateId),
        ),
        columns: { contentHash: true },
      })
      const existingHashes = new Set(existingFiles.map(f => f.contentHash).filter(Boolean))

      const newFiles = []
      let skipped = 0

      for (const source of linkableFiles) {
        if (source.contentHash && existingHashes.has(source.contentHash)) {
          skipped++
          continue
        }

        newFiles.push({
          tenantId: session.user.tenantId,
          fileName: source.fileName,
          fileUrl: source.fileUrl,
          fileSize: source.fileSize,
          fileType: source.fileType,
          contentHash: source.contentHash,
          isPrivate: false,
          isFolder: false,
          attachedToType: 'estimate' as const,
          attachedToId: estimateId,
          category: source.category,
          description: source.description,
          uploadedBy: session.user.id,
        })

        if (source.contentHash) {
          existingHashes.add(source.contentHash)
        }
      }

      if (newFiles.length > 0) {
        await db.insert(files).values(newFiles)
        logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId)
        invalidateStorageCache(session.user.tenantId)
      }

      return NextResponse.json({
        linked: newFiles.length,
        skipped,
        message: newFiles.length > 0
          ? `Linked ${newFiles.length} attachment${newFiles.length !== 1 ? 's' : ''}${skipped > 0 ? ` (${skipped} already exist)` : ''}`
          : 'All selected files already exist in this estimate',
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/attachments/link', error)
    return NextResponse.json({ error: 'Failed to link attachments' }, { status: 500 })
  }
}
