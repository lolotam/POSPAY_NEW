/**
 * The validation of the staff file of a salon (station 4.13, T027).
 *
 * The schemas of the station are strict: a field the client sends and the
 * station does not know is a refusal, and never a field that is ignored.
 *
 * The file of a document is checked by B3 (src/lib/uploads/file-signature.ts):
 * the content decides the type, the name of the file has to agree with it, and
 * the two refusals of B3 keep their names so the interface translates them.
 */

import { z } from 'zod'
import { checkUploadedFileType, type UploadedFile } from '@/lib/uploads/file-signature'
import { isValidGregorianDate } from '@/lib/staff-documents/expiry'
import {
  STAFF_DOCUMENT_ALLOWED_TYPES,
  STAFF_DOCUMENT_MAX_BYTES,
  STAFF_DOCUMENT_TYPES,
} from '@/lib/staff-documents/types'

/** The two types of document of the file. */
export const staffDocumentTypeSchema = z.enum(
  STAFF_DOCUMENT_TYPES as unknown as [string, ...string[]],
) as unknown as z.ZodType<(typeof STAFF_DOCUMENT_TYPES)[number]>

/** The day of the expiry: a Gregorian date of the years 0001 to 9999. */
export const staffDocumentExpirySchema = z
  .string()
  .refine(isValidGregorianDate, { message: 'The expiry date is not a Gregorian date.' })

/** The identity of a revision. */
export const staffDocumentIdSchema = z.string().uuid()

/**
 * The query of the selection of the staff.
 *
 * The query knows four parameters and nothing else: a parameter the station
 * does not know is a refusal.
 */
export const staffDocumentsListSchema = z
  .object({
    search: z.string().trim().max(100).optional().default(''),
    status: z.enum(['active', 'inactive', 'all']).optional().default('active'),
    page: z.coerce.number().int().min(1).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .strict()

/**
 * The form of an upload or of a replacement.
 *
 * The two fields of a replacement are optional in the form and required by
 * the route: the route refuses an incomplete replacement.
 */
export const staffDocumentUploadSchema = z
  .object({
    documentType: staffDocumentTypeSchema,
    expiresOn: staffDocumentExpirySchema,
    expectedDocumentId: staffDocumentIdSchema.optional(),
    confirmReplacement: z
      .union([z.literal('true'), z.literal(true), z.literal('false'), z.literal(false)])
      .optional(),
  })
  .strict()

/** The body of a removal: the confirmation of the person. */
export const staffDocumentDeleteSchema = z
  .object({
    confirm: z.literal(true),
  })
  .strict()

/**
 * The body of a removal as it arrives.
 *
 * The confirmation is read separately, so the route tells a body without a
 * confirmation (400 DELETE_CONFIRMATION_REQUIRED) from a body that carries a
 * field the station does not know (400 VALIDATION_ERROR).
 */
export const staffDocumentDeleteBodySchema = z
  .object({
    confirm: z.unknown().optional(),
  })
  .passthrough()

/** The refusal of a file of the station. */
export type StaffDocumentFileRefusal =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_FILE_TYPE'
  | 'FILE_TYPE_MISMATCH'

/** The answer of the check of a file. */
export type StaffDocumentFileCheck =
  | { ok: true; mimeType: string; extension: string; size: number }
  | { ok: false; code: StaffDocumentFileRefusal; error: string }

/**
 * The check of the file of a document.
 *
 * The order of the checks is the order of the contract: an empty file, then a
 * file that is too large, then the content itself.
 *
 * @param file - The file as it came from the client
 * @returns The detected type and the canonical extension, or the refusal
 */
export function validateStaffDocumentFile(file: UploadedFile): StaffDocumentFileCheck {
  const size = file.buffer?.length ?? 0

  if (size === 0) {
    return { ok: false, code: 'EMPTY_FILE', error: 'The file is empty.' }
  }

  if (size > STAFF_DOCUMENT_MAX_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      error: 'The file is larger than the largest file of the station.',
    }
  }

  const check = checkUploadedFileType(file, [...STAFF_DOCUMENT_ALLOWED_TYPES], {
    requireExtensionMatch: true,
  })

  if (!check.valid) {
    return { ok: false, code: check.code, error: check.error }
  }

  return { ok: true, mimeType: check.mime, extension: check.extension, size }
}
