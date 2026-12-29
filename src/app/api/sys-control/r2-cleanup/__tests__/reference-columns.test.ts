/**
 * The columns of the database that hold a reference to an object of the bucket.
 *
 * The cleanup job of the bucket removes the objects that no row points at. It
 * reads the columns that can hold such a reference: the text columns whose
 * name ends in `_url` or `_path`, and the json columns whose name suggests
 * stored media.
 *
 * A column that holds the key of an object and that the scan does not read is
 * a live object waiting to be removed by the next cleanup. This suite reads the
 * schema of the database and refuses such a column: a new column that holds a
 * key of the bucket has to be read by the scan, or it has to be listed below
 * with the reason why it holds no reference at all.
 */

import fs from 'node:fs'
import path from 'node:path'
import { isStorageReferenceColumn } from '@/lib/files/r2-reference-columns'

interface SchemaColumn {
  table: string
  property: string
  column: string
  dataType: string
  comment: string
}

const SCHEMA_FILE = path.join(process.cwd(), 'src/lib/db/schema.ts')

/**
 * The name (or the comment) of a column that may hold the key, the url or the
 * path of an object of the bucket.
 */
const STORAGE_NAME = /(url|path|key|object|file|photo|image|logo|avatar|attachment|document)/i

/**
 * The columns that never hold a reference to an object of the bucket.
 *
 * Every entry names the column and the reason why it holds no reference. The
 * key of a column that is renamed is an error the last test of this suite
 * reports.
 */
const NON_STORAGE_COLUMNS: Record<string, string> = {
  // The name of the file, its type and its hash: they describe the file, they
  // never say where the file is.
  'files.file_name': 'the name of the file, not its location',
  'files.file_type': 'the mime type of the file, not its location',
  'file_audit_logs.file_name': 'the name of the file at the time of the action',
  'insurance_estimate_attachments.file_name': 'the name of the file, not its location',
  'insurance_estimate_attachments.file_type': 'the mime type of the file, not its location',
  'insurance_estimate_attachments.file_hash': 'the hash of the content, for the duplicate detection',
  // The kind of a document, and its number: they are not the document.
  'vehicle_documents.document_type': 'the kind of the document, not the document',
  'vehicle_documents.file_type': 'the mime type of the file, not its location',
  'vehicle_documents.document_no': 'the number of the document, not the document',
  'document_comments.document_type': 'the kind of the document the comment is on',
  'print_templates.document_type': 'the kind of the document the template prints',
  'mobile_print_destinations.document_kind': 'the destination routing category, constrained to receipt or kitchen',
  'mobile_print_jobs.document_kind': 'the job category, constrained to receipt or kitchen',
  'cancellation_reasons.document_type': 'the kind of a document a cancellation is about',
  // The keys of the product, and of the providers: never a key of the bucket.
  'pos_offline_devices.public_key': 'the inline P-256 public verification key of the installation',
  'pos_offline_devices.key_thumbprint': 'the SHA-256 digest of the installation public key',
  'pos_offline_grants.signing_key_id': 'the identifier of the historical grant signing key',
  'module_access.module_key': 'the key of the module of the screen',
  'role_permission_overrides.permission_key': 'the key of the permission',
  'settings.key': 'the key of a setting of the company',
  // The keys of the waitlist and of the delivery of a message: they identify
  // a person (a customer id, or the digest of a phone number or of an
  // address), never an object of the bucket.
  'service_waitlist_entries.identity_key': 'the key of the waiting person (a customer id, or the digest of a phone number or of an address)',
  'service_deposit_work.recipient_key': 'the digest of the address of the message, never the key of an object',
  // The key of the translated message of a reminder: it names the wording of
  // the message, never an object of the bucket.
  'staff_document_reminders.message_key': 'the key of the translated message, not the key of an object',
  'system_settings.key': 'the key of a setting of the platform',
  'rate_limit_attempts.key': 'the key of the attempt of the rate limit',
  'attendance_window_consumptions.signing_key_id': 'the kid of the attendance QR signing key, not a key of the bucket',
  'admin_rate_limits.bucket_key': 'the bucket of the rate limit',
  'workspace_configs.workspace_key': 'the key of the workspace',
  'modes_of_payment.method_key': 'the key of the method of payment',
  'sms_settings.websms_api_key': 'the api key of the provider of the messages',
  'email_settings.sendgrid_api_key': 'the api key of the provider of the messages',
  'email_settings.resend_api_key': 'the api key of the provider of the messages',
  // The columns that only look like a reference because of their comment.
  'staff_chat_conversations.avatar_color': 'the colour of the avatar of a member, not an image',
  'storage_alerts.alert_type': 'the kind of the alert (the names of the thresholds mention the files)',
  'insurance_estimate_attachments.category': 'the category of the attachment (the values mention the documents)',
  'sms_settings.generic_auth_type': 'the kind of the authentication of the provider',
  'sms_settings.generic_static_params': 'the parameters sent to the provider',
  'files.metadata': 'the properties of the file (EXIF, document properties), not a reference of an object',
  'files.search_content': 'the text read out of the documents, not a reference of an object',
  'ai_error_logs.context': 'the context of the error (the request), not a reference of an object',
  'ai_error_logs.source': 'the source of the error (a route path), not a reference of an object',
}

/** The type of a column in the database, as the schema writes it. */
function databaseTypeOf(columnType: string): string {
  if (columnType === 'varchar') return 'character varying'
  return columnType
}

/** The columns of the schema, with the table they belong to. */
function readSchemaColumns(): SchemaColumn[] {
  const source = fs.readFileSync(SCHEMA_FILE, 'utf8')

  const tables: Array<{ table: string; start: number }> = []
  const tablePattern = /pgTable\(\s*'([a-z0-9_]+)'/g
  let tableMatch: RegExpExecArray | null
  while ((tableMatch = tablePattern.exec(source)) !== null) {
    tables.push({ table: tableMatch[1], start: tableMatch.index })
  }

  const columns: SchemaColumn[] = []
  const columnPattern = /^[ \t]*(\w+):[ \t]*(text|varchar|jsonb|json)\(\s*'([a-z0-9_]+)'/gm

  for (let index = 0; index < tables.length; index++) {
    const from = tables[index].start
    const to = index + 1 < tables.length ? tables[index + 1].start : source.length
    const block = source.slice(from, to)

    columnPattern.lastIndex = 0
    let columnMatch: RegExpExecArray | null
    while ((columnMatch = columnPattern.exec(block)) !== null) {
      const lineEnd = block.indexOf('\n', columnMatch.index)
      const line = block.slice(columnMatch.index, lineEnd === -1 ? block.length : lineEnd)
      const commentMark = line.indexOf('//')
      const trailing = commentMark === -1 ? '' : line.slice(commentMark)

      // The comment lines right above the column describe it.
      const above = block.slice(0, columnMatch.index).split('\n')
      const leading: string[] = []
      for (let lineIndex = above.length - 1; lineIndex >= 0; lineIndex--) {
        const text = above[lineIndex].trim()
        if (!text.startsWith('//')) break
        leading.unshift(text)
      }

      columns.push({
        table: tables[index].table,
        property: columnMatch[1],
        column: columnMatch[3],
        dataType: databaseTypeOf(columnMatch[2]),
        comment: [...leading, trailing].join(' ').trim(),
      })
    }
  }

  return columns
}

const columns = readSchemaColumns()

/** The columns that may hold a reference to an object of the bucket. */
const candidates = columns.filter(
  (column) => STORAGE_NAME.test(column.column) || STORAGE_NAME.test(column.comment),
)

describe('the columns the cleanup of the bucket reads', () => {
  it('reads the columns of the schema', () => {
    expect(columns.length).toBeGreaterThan(100)
    expect(candidates.length).toBeGreaterThan(10)
  })

  it('reads every column that may hold a reference to an object of the bucket', () => {
    const unread = candidates
      .filter((column) => !(`${column.table}.${column.column}` in NON_STORAGE_COLUMNS))
      .filter((column) => !isStorageReferenceColumn(column.table, column.column, column.dataType))
      .map((column) => `${column.table}.${column.column}`)

    expect(unread).toEqual([])
  })

  it('names no column of the allowlist that the schema does not have', () => {
    const known = new Set(columns.map((column) => `${column.table}.${column.column}`))
    const unknown = Object.keys(NON_STORAGE_COLUMNS).filter((name) => !known.has(name))

    expect(unknown).toEqual([])
  })

  it('reads a new column that holds a key of the bucket only when the scan reads it', () => {
    // A column that holds the key of an object is read by the scan only when
    // it is named in the list of the scan: the object it names is removed by
    // the next cleanup when no row points at it any more.
    //
    // Station 4.13: the key of a document of the staff file lives in
    // 'staff_documents.object_key', and the column is named in the list.
    expect(isStorageReferenceColumn('staff_documents', 'object_key', 'text')).toBe(true)
    expect(isStorageReferenceColumn('staff_documents', 'object_url', 'text')).toBe(true)
  })

  it('reads the columns whose name says nothing about the bucket', () => {
    // The image of the header and of the footer of a letter head is uploaded to
    // the bucket, and its url is written in the settings of the letter head.
    // The name of the column says nothing about the bucket: the column is
    // named in the list of the scan.
    expect(isStorageReferenceColumn('letter_heads', 'header_image', 'text')).toBe(true)
    expect(isStorageReferenceColumn('letter_heads', 'footer_image', 'text')).toBe(true)
    // The column of another table that carries the same name is not read.
    expect(isStorageReferenceColumn('print_templates', 'header_image', 'text')).toBe(false)
  })
})
