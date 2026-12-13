/**
 * File cleanup utilities for handling file deletion from R2
 * when parent documents are deleted (estimates, inspections, work orders).
 *
 * Spec 007, review round 1, finding R1-02: a stored object is shared, so it
 * is removed only after the transaction that released it has committed, and
 * only after a scan of the whole tenant proved that no row names its key
 * any more. The scan lives in `@/lib/files/storage-lifecycle`; the helpers
 * of this module call it.
 *
 * Spec 007, review round 3, finding CB-R3-05: the rows of the files table
 * are removed INSIDE the transaction that released them, in the tenant
 * transaction of the caller, with the tenant in the predicate of the delete.
 * The unscoped connection bypasses the row level security of the table, and
 * a delete by the identifier alone is not bounded by the company: a row of
 * another company that happened to carry the same identifier would be
 * removed with it.
 *
 * Every helper of this module is meant to run AFTER the commit of the
 * transaction that released the rows. A caller that removes an object before
 * the commit removes an object the rolled back rows still need.
 */

import { db } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import type { TenantDb } from '@/lib/db/tenant-context'
import { hasForeignFileDependencies } from '@/lib/validation/ownership-checks'

interface AttachmentInfo {
  filePath: string
  fileHash: string | null
  /**
   * The private copy of the object of the attachment (station 1.9c.iv).
   *
   * Spec 007, review round 3, finding CB-R3-07: the private copy is an
   * object of its own in the bucket, and the copy script of station 1.9c.iv
   * writes it. A removal that ignores it leaves the private copy in the
   * bucket for ever.
   */
  privateFileUrl?: string | null
}

interface InspectionPhotoInfo {
  photoUrl: string
  /**
   * The private copy of the object of the photo (station 1.9c.iv).
   *
   * Spec 007, review round 3, finding CB-R3-07): see `AttachmentInfo`.
   */
  privatePhotoUrl?: string | null
}

/**
 * The types a document may have carried in its attachments.
 *
 * The unified files table writes `work_order`, with an underscore
 * (migration 0159). The rows written before the unification carry
 * `work-order`, with a hyphen, and both name the same document: a removal
 * that only knows one of them leaves the rows of the other one behind, with
 * their objects in the bucket.
 */
const ATTACHED_TO_TYPE_VARIANTS: Record<string, string[]> = {
  work_order: ['work_order', 'work-order'],
  'work-order': ['work_order', 'work-order'],
}

/**
 * The rows of the files table of a document, and their objects.
 *
 * The rows are removed by the transaction of the caller, so the removal of a
 * row and the release of its object happen in one place: a row that is
 * removed by another transaction cannot release an object that this one
 * still owns.
 *
 * @param db - The tenant transaction of the caller
 * @param tenantId - The tenant whose rows are removed
 * @param attachedToType - The type of the document
 * @param attachedToId - The identifier of the document
 */
export async function releaseDocumentFiles(
  db: Pick<TenantDb, 'select' | 'delete' | 'execute'>,
  tenantId: string,
  attachedToType: string,
  attachedToId: string,
  authorize: (row: ReleasableFileRow) => Promise<void>,
): Promise<string[]> {
  const types = ATTACHED_TO_TYPE_VARIANTS[attachedToType] ?? [attachedToType]

  // Locked in id order, so two removals never wait on each other in turns.
  const fileRecords = await db
    .select({
      id: files.id,
      tenantId: files.tenantId,
      fileUrl: files.fileUrl,
      privateFileUrl: files.privateFileUrl,
      isFolder: files.isFolder,
      attachedToType: files.attachedToType,
      attachedToId: files.attachedToId,
      branchId: files.branchId,
      linkSourceBranchId: files.linkSourceBranchId,
    })
    .from(files)
    .where(and(
      eq(files.tenantId, tenantId),
      inArray(files.attachedToType, types),
      eq(files.attachedToId, attachedToId),
    ))
    .orderBy(files.id)
    .for('update')

  // Spec 007, verify pass (R4V-01): every row is authorized and guarded
  // against a reference of another company before the first row is removed.
  for (const fileRecord of fileRecords) {
    await authorize(fileRecord)
    if (await hasForeignFileDependencies(db, fileRecord.id)) {
      throw new Error('FOREIGN_FILE_DEPENDENCIES')
    }
  }

  const released: string[] = []
  for (const fileRecord of fileRecords) {
    // The tenant is in the predicate of the delete (spec 007, CB-R3-05): the
    // row of another company is never removed by this request.
    await db
      .delete(files)
      .where(and(eq(files.id, fileRecord.id), eq(files.tenantId, tenantId)))
    if (fileRecord.isFolder) continue
    if (fileRecord.fileUrl) released.push(fileRecord.fileUrl)
    if (fileRecord.privateFileUrl) released.push(fileRecord.privateFileUrl)
  }
  return released
}

/** A row of the files table as releaseDocumentFiles hands it to its authorizer. */
export interface ReleasableFileRow {
  id: string
  tenantId: string
  fileUrl: string
  privateFileUrl: string | null
  isFolder: boolean | null
  attachedToType: string | null
  attachedToId: string | null
  branchId: string | null
  linkSourceBranchId: string | null
}

/**
 * Delete all file records for a specific document.
 *
 * The rows of the files table are removed first, and the objects of the
 * removed rows are removed afterwards, one by one, and only when no row of
 * the tenant names their key any more.
 *
 * Call this AFTER the transaction that removed the document has committed.
 */
export async function deleteFilesByDocument(
  tenantId: string,
  attachedToType: string,
  attachedToId: string,
  tenantSlug: string,
): Promise<{ deleted: number; skipped: number; errors: string[] }> {
  // Invalidate storage cache since we're about to delete file records
  invalidateStorageCache(tenantId)
  const result = { deleted: 0, skipped: 0, errors: [] as string[] }
  const types = ATTACHED_TO_TYPE_VARIANTS[attachedToType] ?? [attachedToType]

  try {
    // Find all file records for this document
    const fileRecords = await db.query.files.findMany({
      where: and(
        eq(files.tenantId, tenantId),
        inArray(files.attachedToType, types),
        eq(files.attachedToId, attachedToId),
      ),
    })

    for (const fileRecord of fileRecords) {
      try {
        // The row goes first: the scan that decides about the object has to
        // see the rows that still name its key, and this row is one of them
        // while it exists.
        //
        // Spec 007, review round 3, finding CB-R3-05: the tenant is in the
        // predicate of the delete. The unscoped connection bypasses the row
        // level security of the table, and a delete by the identifier alone
        // is not bounded by the company.
        await db
          .delete(files)
          .where(and(eq(files.id, fileRecord.id), eq(files.tenantId, tenantId)))

        if (fileRecord.isFolder) continue

        for (const url of [fileRecord.fileUrl, fileRecord.privateFileUrl]) {
          if (!url) continue
          const outcome = await deleteObjectIfUnreferenced(
            tenantId,
            url,
            tenantSlug,
            `files.delete_document:${attachedToType}`,
          )
          if (outcome.deleted) result.deleted++
          else if (outcome.kept) result.skipped++
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        result.errors.push(`${fileRecord.fileUrl}: ${message}`)
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    result.errors.push(`Query error: ${message}`)
  }

  return result
}

/**
 * Delete the objects of the estimate attachments that were removed.
 *
 * The rows of the attachments are removed by the transaction of the estimate
 * itself. The objects are removed here, after the commit, and only when no
 * row of the tenant names their key any more.
 *
 * Call this AFTER the database records have been deleted AND the transaction
 * has committed.
 */
export async function deleteEstimateAttachmentFiles(
  tenantId: string,
  attachments: AttachmentInfo[],
  tenantSlug: string = '',
): Promise<{ deleted: number; skipped: number; errors: string[] }> {
  const result = { deleted: 0, skipped: 0, errors: [] as string[] }

  for (const attachment of attachments) {
    for (const url of [attachment.filePath, attachment.privateFileUrl]) {
      if (!url) continue
      try {
        const outcome = await deleteObjectIfUnreferenced(
          tenantId,
          url,
          tenantSlug,
          'insurance_estimates.delete:attachment',
        )
        if (outcome.deleted) result.deleted++
        else if (outcome.kept) result.skipped++
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        result.errors.push(`${url}: ${message}`)
      }
    }
  }

  return result
}

/**
 * Delete the objects of the inspection photos that were removed.
 *
 * The rows of the photos are removed by the transaction of the inspection
 * itself. The objects are removed here, after the commit, and only when no
 * row of the tenant names their key any more.
 *
 * Call this AFTER the database records have been deleted AND the transaction
 * has committed.
 */
export async function deleteInspectionPhotoFiles(
  tenantId: string,
  photos: InspectionPhotoInfo[],
  tenantSlug: string = '',
  operation: string = 'inspections.delete:photo',
): Promise<{ deleted: number; skipped: number; errors: string[] }> {
  const result = { deleted: 0, skipped: 0, errors: [] as string[] }

  for (const photo of photos) {
    for (const url of [photo.photoUrl, photo.privatePhotoUrl]) {
      if (!url) continue
      try {
        const outcome = await deleteObjectIfUnreferenced(
          tenantId,
          url,
          tenantSlug,
          operation,
        )
        if (outcome.deleted) result.deleted++
        else if (outcome.kept) result.skipped++
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        result.errors.push(`${url}: ${message}`)
      }
    }
  }

  // No directory cleanup needed for R2 (flat object store)

  return result
}

interface InspectionWithPhotos {
  id: string
  photos: InspectionPhotoInfo[]
}

/**
 * Delete all inspection photo files of a work order.
 *
 * Call this AFTER the database records have been deleted AND the transaction
 * has committed.
 */
export async function deleteWorkOrderInspectionFiles(
  tenantId: string,
  inspections: InspectionWithPhotos[],
  tenantSlug: string = '',
): Promise<{ totalDeleted: number; totalErrors: string[] }> {
  const totalResult = { totalDeleted: 0, totalErrors: [] as string[] }

  for (const inspection of inspections) {
    const result = await deleteInspectionPhotoFiles(
      tenantId,
      inspection.photos,
      tenantSlug,
      `work_orders.delete:inspection:${inspection.id}`,
    )
    totalResult.totalDeleted += result.deleted
    totalResult.totalErrors.push(...result.errors)
  }

  return totalResult
}
