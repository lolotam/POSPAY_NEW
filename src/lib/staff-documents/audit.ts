/**
 * The audit of the staff file (station 4.13, T030).
 *
 * Every operation of the file that a person performs leaves a trace of the
 * company: the tenant, the person who acted, the operation, the revision that
 * was acted upon and the time of the database.
 *
 * The trace never carries a file name, a storage key, the content of a
 * document or anything about the member of the staff (data-model.md section
 * 5). A replacement carries the previous revision as well, and no other
 * operation does: the previous revision of an operation that is not a
 * replacement is not known.
 *
 * The write is TRANSACTION aware and it never swallows a failure: an
 * operation whose trace cannot be written does not happen.
 */

import { fileAuditLogs } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The operations of the file that leave a trace. */
export type StaffDocumentAuditAction =
  | 'staff_document_uploaded'
  | 'staff_document_downloaded'
  | 'staff_document_replaced'
  | 'staff_document_deleted'

/** What the trace of one operation carries. */
export interface StaffDocumentAuditEvent {
  /** The company of the operation. */
  tenantId: string
  /** The person who acted. */
  userId: string
  /** The operation. */
  action: StaffDocumentAuditAction
  /** The revision that was acted upon. */
  documentId: string
  /** The revision that was replaced, for a replacement only. */
  previousDocumentId?: string | null
}

/**
 * Writes the trace of one operation, inside the transaction of the operation.
 *
 * @param tx - The tenant transaction of the operation
 * @param event - The operation and the revisions it touched
 */
export async function writeStaffDocumentAudit(
  tx: TenantDb,
  event: StaffDocumentAuditEvent,
): Promise<void> {
  const details: Record<string, string> = { documentId: event.documentId }
  if (event.action === 'staff_document_replaced' && event.previousDocumentId) {
    details.previousDocumentId = event.previousDocumentId
  }

  await tx.insert(fileAuditLogs).values({
    tenantId: event.tenantId,
    userId: event.userId,
    // The document of the staff file is not a row of the general files: it has
    // no file identity and no file name.
    fileId: null,
    fileName: null,
    action: event.action,
    details,
  })
}
