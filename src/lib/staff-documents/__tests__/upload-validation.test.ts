/** @jest-environment node */

/**
 * Station 4.13, T018: the validation of an upload of the staff file.
 *
 * The suite pins the matrix of the quickstart: every valid content is
 * accepted, every refusal is refused for its own reason, and the canonical
 * type and extension of the content are the ones that are stored.
 */

import {
  staffDocumentDeleteSchema,
  staffDocumentExpirySchema,
  staffDocumentTypeSchema,
  staffDocumentUploadSchema,
  staffDocumentsListSchema,
  validateStaffDocumentFile,
} from '@/lib/validation/schemas/staff-documents'
import {
  asciiBytes,
  concatBytes,
  jpegBytes,
  pdfBytes,
  pdfBytesOfSize,
  pngBytes,
} from '@/test-utils/file-fixtures'

describe('the validation of an upload of the staff file (station 4.13)', () => {
  describe('the type of the document', () => {
    it('accepts the two types of the station', () => {
      expect(staffDocumentTypeSchema.parse('residence_permit')).toBe('residence_permit')
      expect(staffDocumentTypeSchema.parse('health_certificate')).toBe('health_certificate')
    })

    it('refuses any other type', () => {
      expect(staffDocumentTypeSchema.safeParse('passport').success).toBe(false)
      expect(staffDocumentTypeSchema.safeParse('').success).toBe(false)
      expect(staffDocumentTypeSchema.safeParse('RESIDENCE_PERMIT').success).toBe(false)
    })
  })

  describe('the day of the expiry', () => {
    it('accepts a Gregorian date of the station', () => {
      expect(staffDocumentExpirySchema.safeParse('2027-01-12').success).toBe(true)
      expect(staffDocumentExpirySchema.safeParse('0001-01-01').success).toBe(true)
      expect(staffDocumentExpirySchema.safeParse('9999-12-31').success).toBe(true)
      expect(staffDocumentExpirySchema.safeParse('2026-12-13').success).toBe(true)
    })

    it('refuses an impossible or an out of range date', () => {
      expect(staffDocumentExpirySchema.safeParse('0000-01-01').success).toBe(false)
      expect(staffDocumentExpirySchema.safeParse('2027-02-29').success).toBe(false)
      expect(staffDocumentExpirySchema.safeParse('2027-13-01').success).toBe(false)
      expect(staffDocumentExpirySchema.safeParse('2027-1-1').success).toBe(false)
      expect(staffDocumentExpirySchema.safeParse('20270-01-01').success).toBe(false)
      expect(staffDocumentExpirySchema.safeParse('2027-01-01T00:00:00Z').success).toBe(false)
    })
  })

  describe('the form of the request', () => {
    it('accepts an upload and a replacement', () => {
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
        }).success,
      ).toBe(true)
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
          expectedDocumentId: '22222222-2222-4222-8222-222222222222',
          confirmReplacement: 'true',
        }).success,
      ).toBe(true)
    })

    it('refuses a field the station does not know', () => {
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
          tenantId: '11111111-1111-4111-8111-111111111111',
        }).success,
      ).toBe(false)
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
          objectKey: 'private/staff-documents/x/y.pdf',
        }).success,
      ).toBe(false)
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
          uploadedBy: '11111111-1111-4111-8111-111111111111',
        }).success,
      ).toBe(false)
      expect(
        staffDocumentUploadSchema.safeParse({
          documentType: 'residence_permit',
          expiresOn: '2027-01-12',
          isPrivate: 'true',
        }).success,
      ).toBe(false)
    })

    it('refuses a type or a date that are missing', () => {
      expect(staffDocumentUploadSchema.safeParse({ expiresOn: '2027-01-12' }).success).toBe(false)
      expect(staffDocumentUploadSchema.safeParse({ documentType: 'residence_permit' }).success).toBe(false)
    })
  })

  describe('the query of the selection', () => {
    it('accepts the four parameters of the contract', () => {
      const parsed = staffDocumentsListSchema.parse({
        search: 'ali',
        status: 'all',
        page: '2',
        pageSize: '50',
      })
      expect(parsed).toEqual({ search: 'ali', status: 'all', page: 2, pageSize: 50 })
    })

    it('answers the defaults of the contract', () => {
      expect(staffDocumentsListSchema.parse({})).toEqual({
        search: '',
        status: 'active',
        page: 1,
        pageSize: 25,
      })
    })

    it('refuses a parameter the station does not know', () => {
      expect(staffDocumentsListSchema.safeParse({ tenantId: 'x' }).success).toBe(false)
      expect(staffDocumentsListSchema.safeParse({ branchId: 'x' }).success).toBe(false)
      expect(staffDocumentsListSchema.safeParse({ status: 'pending' }).success).toBe(false)
      expect(staffDocumentsListSchema.safeParse({ page: '0' }).success).toBe(false)
      expect(staffDocumentsListSchema.safeParse({ pageSize: '101' }).success).toBe(false)
      expect(staffDocumentsListSchema.safeParse({ search: 'x'.repeat(101) }).success).toBe(false)
    })
  })

  describe('the confirmation of a removal', () => {
    it('accepts the confirmation and refuses everything else', () => {
      expect(staffDocumentDeleteSchema.safeParse({ confirm: true }).success).toBe(true)
      expect(staffDocumentDeleteSchema.safeParse({}).success).toBe(false)
      expect(staffDocumentDeleteSchema.safeParse({ confirm: false }).success).toBe(false)
      expect(staffDocumentDeleteSchema.safeParse({ confirm: 'true' }).success).toBe(false)
      expect(staffDocumentDeleteSchema.safeParse({ confirm: true, force: true }).success).toBe(false)
    })
  })

  describe('the file of the document', () => {
    it('accepts a PDF and stores the type and the extension of the content', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.pdf',
        type: 'application/pdf',
        buffer: pdfBytes(),
      })
      expect(result).toEqual({
        ok: true,
        mimeType: 'application/pdf',
        extension: 'pdf',
        size: expect.any(Number),
      })
    })

    it('accepts a JPEG and stores the canonical extension', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.jpeg',
        type: 'image/jpeg',
        buffer: jpegBytes(),
      })
      expect(result).toMatchObject({ ok: true, mimeType: 'image/jpeg', extension: 'jpg' })
    })

    it('accepts a PNG', () => {
      const result = validateStaffDocumentFile({
        name: 'certificate.png',
        type: 'image/png',
        buffer: pngBytes(),
      })
      expect(result).toMatchObject({ ok: true, mimeType: 'image/png', extension: 'png' })
    })

    it('refuses an empty file', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.pdf',
        type: 'application/pdf',
        buffer: new Uint8Array(0),
      })
      expect(result).toMatchObject({ ok: false, code: 'EMPTY_FILE' })
    })

    it('refuses a content the station does not know', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.txt',
        type: 'text/plain',
        buffer: concatBytes(asciiBytes('hello')),
      })
      expect(result).toMatchObject({ ok: false, code: 'INVALID_FILE_TYPE' })
    })

    it('refuses a declared type that contradicts the content', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.pdf',
        type: 'image/jpeg',
        buffer: pdfBytes(),
      })
      expect(result).toMatchObject({ ok: false, code: 'FILE_TYPE_MISMATCH' })
    })

    it('refuses an extension that contradicts the content', () => {
      const result = validateStaffDocumentFile({
        name: 'permit.png',
        type: 'application/pdf',
        buffer: pdfBytes(),
      })
      expect(result).toMatchObject({ ok: false, code: 'FILE_TYPE_MISMATCH' })
    })

    it('refuses a name without an extension', () => {
      const result = validateStaffDocumentFile({
        name: 'permit',
        type: 'application/pdf',
        buffer: pdfBytes(),
      })
      expect(result).toMatchObject({ ok: false, code: 'FILE_TYPE_MISMATCH' })
    })

    it('accepts the largest file of the station and refuses one byte more', () => {
      const largest = validateStaffDocumentFile({
        name: 'permit.pdf',
        type: 'application/pdf',
        buffer: pdfBytesOfSize(10_485_760),
      })
      expect(largest).toMatchObject({ ok: true, size: 10_485_760 })

      const tooLarge = validateStaffDocumentFile({
        name: 'permit.pdf',
        type: 'application/pdf',
        buffer: pdfBytesOfSize(10_485_761),
      })
      expect(tooLarge).toMatchObject({ ok: false, code: 'FILE_TOO_LARGE' })
    })
  })
})
