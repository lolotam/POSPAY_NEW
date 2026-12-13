import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, files, warehouses } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { invalidateStorageCache, requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { linkAttachmentsSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import {
  lockReferences,
  normalizeReferenceId,
  referenceErrorResponse,
  ReferenceUnavailableError,
  type TenantReference,
} from '@/lib/validation/tenant-references'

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
    return await withTenant(session, async (db) => {
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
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

      const parsed = await validateBody(request, linkAttachmentsSchema)
      if (!parsed.success) return parsed.response
      const { attachmentIds: suppliedIds } = parsed.data

      // Review round 1, R1-14: the validator matches a supplied identifier in
      // its canonical form, so the link matches the same form in the execution
      // as well. One source named in two spellings is one source, not two
      // references: the set of the requested sources is built from the
      // normalized identifiers.
      const attachmentIds = suppliedIds.map((id) => normalizeReferenceId(id) ?? id)

      // Spec 007, T055: every supplied source is checked in one batch, before
      // anything is copied. The stock location of the target decides the branch
      // the copies would be readable from.
      const supplied: TenantReference[] = attachmentIds.map((attachmentId) => ({
        kind: 'attachmentSource' as const,
        id: attachmentId,
        targetEstimateId: estimateId,
      }))
      if (estimate.warehouseId) supplied.push({ kind: 'warehouse', id: estimate.warehouseId })
      const locked = await lockReferences(db, session, supplied)
      const sourceFiles = [...new Set(attachmentIds)].map((id) => {
        const source = locked.row('attachmentSource', id)
        if (!source) throw new ReferenceUnavailableError()
        return source
      })

      // Station 1.9b, review round 2 (finding 2): a source file may be linked
      // only when the document it is attached to is inside the scope of the
      // person. The `files` table is isolated by tenant only, so without this
      // check a scoped person copies the attachments of the documents of
      // another branch (and their download URLs) onto an estimate of their own
      // branch.
      //
      // Station 1.9c.iv, R-A5: the check now asks the resolver of the branch of
      // the parent, the same answer the serving route uses. The private flag of
      // the source no longer refuses the link: the copy keeps that flag, so the
      // object stays private (R-A5).
      //
      // An identifier that is missing or outside the scope is refused like an
      // identifier that does not exist, so the answer never says which one it
      // was.
      const scope = scopeOf(session)
      const targetBranchId = estimateWarehouse?.branchId ?? null
      const linkableFiles: Array<{
        source: (typeof sourceFiles)[number]
        sourceBranchId: string | null
      }> = []
      for (const source of sourceFiles) {
        // Spec 007, T055: a source that cannot be resolved for this target is
        // unavailable, exactly like one that does not exist.
        if (!source.attachedToId) throw new ReferenceUnavailableError()
        const resolution = await resolveAttachmentBranch(db, source, session.user.tenantId)
        if (resolution.kind === 'branch') {
          if (!visibleRow(scope, { branchId: resolution.branchId })) throw new ReferenceUnavailableError()
          // Station 1.9c.iv, review round 1 (finding 4): the copy may not
          // widen the scope of the source. A file of branch A linked to an
          // estimate of branch B would be readable by the people of B alone,
          // who may not read the source. The link is refused like an
          // identifier that does not exist.
          if (resolution.branchId !== targetBranchId) throw new ReferenceUnavailableError()
        } else if (resolution.kind === 'company-only') {
          // A company-only family, or a parent whose branch cannot be
          // resolved: only a company-wide person may copy it.
          if (scope.mode !== 'company') throw new ReferenceUnavailableError()
          // And only onto an estimate that belongs to no branch: a copy on an
          // estimate of a branch would be readable by that branch alone.
          if (targetBranchId) throw new ReferenceUnavailableError()
        }
        // A tenant-wide row is master data every branch may already read: the
        // copy widens nothing.
        linkableFiles.push({
          source,
          // Station 1.9c.iv (review round 3, finding 2): the scope of the source
          // is written on the linked row. It outlives the source: after the
          // source is deleted, the linked row is still read from the branch the
          // source stayed in and never follows the estimate.
          sourceBranchId: resolution.kind === 'branch' ? resolution.branchId : null,
        })
      }

      const requestedIds = new Set(attachmentIds)
      if (linkableFiles.length !== requestedIds.size) {
        // Spec 007, T055: a source that was not resolved is unavailable.
        throw new ReferenceUnavailableError()
      }

      // Get existing content hashes in this estimate to avoid duplicates
      const existingFiles = await db.query.files.findMany({
        where: and(
          eq(files.tenantId, session.user.tenantId),
          eq(files.attachedToType, 'estimate'),
          eq(files.attachedToId, estimateId),
        ),
        columns: { contentHash: true },
      })
      const existingHashes = new Set(existingFiles.map(f => f.contentHash).filter(Boolean))

      const newFiles = []
      let skipped = 0

      for (const { source, sourceBranchId } of linkableFiles) {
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
          // Station 1.9c.iv, R-A5: the copy keeps the private flag of the
          // source. The object behind `fileUrl` is the object of the source,
          // so a public source may not become a private row and the other way
          // round.
          isPrivate: source.isPrivate,
          isFolder: false,
          attachedToType: 'estimate' as const,
          attachedToId: estimateId,
          // Station 1.9c.iv, R-A5: the copy keeps the branch AND the private
          // flag of the source, so the copy is readable by exactly the people
          // who may read the source. The link is refused when the two scopes
          // differ (finding 4), so the stamp of the source and the branch of
          // the estimate always agree here.
          branchId: source.branchId,
          // Station 1.9c.iv (review round 2, finding 3): the row is marked as a
          // link of its source. A linked row is read from its OWN stamp, so a
          // later move of the stock location of this estimate to another branch
          // cannot hand the content of the source to the branch the estimate
          // arrived in, and the move never re-stamps the row.
          linkedFromFileId: source.id,
          // Station 1.9c.iv (review round 3, finding 2): the durable scope of
          // the source. `linked_from_file_id` is a mark without a foreign key,
          // and this column is what the read follows after the source is gone.
          linkSourceBranchId: sourceBranchId,
          // Station 1.9c.iv (review round 3, finding 6): the copy carries the
          // private copy of the source. After the purge the public original is
          // gone: a link that kept only `fileUrl` pointed at an object that no
          // longer exists while the source read its private copy, so the link
          // was a broken attachment. The date of the verified copy travels
          // with it, so the link never blocks the purge of the public object
          // for a copy nobody can prove the age of.
          privateFileUrl: source.privateFileUrl,
          privateCopiedAt: source.privateCopiedAt,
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
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/attachments/link', error)
    return NextResponse.json({ error: 'Failed to link attachments' }, { status: 500 })
  }
}
