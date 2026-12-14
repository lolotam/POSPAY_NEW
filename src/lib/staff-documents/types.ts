/**
 * The types of the staff file of a salon (station 4.13).
 *
 * The module carries the shapes that the routes, the interface and the
 * messages of the station share, so a change of a shape is a change of one
 * file and not of five.
 */

/** The two types of document the file carries (owner decision of 2026-12-13). */
export type StaffDocumentTypeValue = 'residence_permit' | 'health_certificate'

/** The types of document, in the order the interface shows them. */
export const STAFF_DOCUMENT_TYPES: readonly StaffDocumentTypeValue[] = [
  'residence_permit',
  'health_certificate',
]

/** The base name of the file that is downloaded for each type. */
export const STAFF_DOCUMENT_FILENAME_BASE: Record<StaffDocumentTypeValue, string> = {
  residence_permit: 'residence-permit',
  health_certificate: 'health-certificate',
}

/** The five states of a slot of the file. */
export type StaffDocumentStatus =
  | 'missing'
  | 'valid'
  | 'expiring_soon'
  | 'expires_today'
  | 'expired'

/** The two thresholds of the reminder, in days. */
export const STAFF_DOCUMENT_THRESHOLDS = [30, 7] as const

export type StaffDocumentThreshold = (typeof STAFF_DOCUMENT_THRESHOLDS)[number]

/** The key of the message that a reminder carries. */
export const STAFF_DOCUMENT_REMINDER_KEY = 'staff.documents.expiryReminder'

/** The type of the inbox record that a reminder publishes. */
export const STAFF_DOCUMENT_NOTIFICATION_TYPE = 'staff_document_expiry'

/** The largest file the station accepts, in bytes. */
export const STAFF_DOCUMENT_MAX_BYTES = 10_485_760

/** The content the station accepts, and the extension each type is stored with. */
export const STAFF_DOCUMENT_ALLOWED_TYPES: readonly string[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
]

/** The current revision of a document, as the interface reads it. */
export interface StaffDocumentProjection {
  id: string
  expiresOn: string
  uploadedAt: string
  mimeType: string
  fileSize: number
}

/** One slot of the file of a member of the staff. */
export interface StaffDocumentSlot {
  documentType: StaffDocumentTypeValue
  status: StaffDocumentStatus
  document: StaffDocumentProjection | null
}

/** The file of one member of the staff. */
export interface StaffFileProjection {
  staff: {
    userId: string
    fullName: string
    isActive: boolean
  }
  asOfDate: string
  timeZone: string
  documents: StaffDocumentSlot[]
}

/** One member of the staff of the selection list. */
export interface StaffSelectionRow {
  userId: string
  fullName: string
  isActive: boolean
}
