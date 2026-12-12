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
 * Every helper of this module is meant to run AFTER the commit of the
 * transaction that released the rows. A caller that removes an object before
 * the commit removes an object the rolled back rows still need.
 */

import { db } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { invalidateStorageCache } from '@/lib/db/storage-quota'

interface AttachmentInfo {
  filePath: string
  fileHash: string | null
}

interface InspectionPhotoInfo {
  photoUrl: string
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

  try {
    // Find all file records for this document
    const fileRecords = await db.query.files.findMany({
      where: and(
        eq(files.tenantId, tenantId),
        eq(files.attachedToType, attachedToType),
        eq(files.attachedToId, attachedToId),
      ),
    })

    for (const fileRecord of fileRecords) {
      try {
        // The row goes first: the scan that decides about the object has to
        // see the rows that still name its key, and this row is one of them
        // while it exists.
        await db.delete(files).where(eq(files.id, fileRecord.id))

        if (fileRecord.isFolder) continue

        const outcome = await deleteObjectIfUnreferenced(
          tenantId,
          fileRecord.fileUrl,
          tenantSlug,
          `files.delete_document:${attachedToType}`,
        )
        if (outcome.deleted) result.deleted++
        else if (outcome.kept) result.skipped++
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
  tenantSlug: string = ''
): Promise<{ deleted: number; skipped: number; errors: string[] }> {
  const result = { deleted: 0, skipped: 0, errors: [] as string[] }

  for (const attachment of attachments) {
    try {
      const outcome = await deleteObjectIfUnreferenced(
        tenantId,
        attachment.filePath,
        tenantSlug,
        'insurance_estimates.delete:attachment',
      )
      if (outcome.deleted) result.deleted++
      else if (outcome.kept) result.skipped++
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result.errors.push(`${attachment.filePath}: ${message}`)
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
    try {
      const outcome = await deleteObjectIfUnreferenced(
        tenantId,
        photo.photoUrl,
        tenantSlug,
        operation,
      )
      if (outcome.deleted) result.deleted++
      else if (outcome.kept) result.skipped++
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result.errors.push(`${photo.photoUrl}: ${message}`)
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
