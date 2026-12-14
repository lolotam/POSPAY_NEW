/**
 * The columns of the database that may hold a reference to an object of the bucket.
 *
 * The cleanup job of the bucket removes the objects that no row points at. It
 * reads every text column whose name ends in `_url` or `_path`
 * (items.image_url, files.thumbnail_url, tenants.logo_url, accounts.avatar_url,
 * ...), and every json column whose name suggests stored media (photos,
 * attachments, documents, ...).
 *
 * The rule lives here, and the job and the test of the job use it: a column
 * that holds the key of an object of the bucket cannot be added without the
 * job reading it, or the object it names is removed by the next cleanup.
 */

// json/jsonb column names that may hold stored media references (e.g. photos arrays)
export const JSON_REFERENCE_COLUMN = /(photo|image|file|attachment|document|url|logo|avatar|receipt)/

const TEXT_TYPES = new Set(['text', 'character varying', 'varchar'])
const JSON_TYPES = new Set(['json', 'jsonb'])

/**
 * The columns that hold a reference to an object of the bucket and whose name
 * does not tell it.
 *
 * The scan of the cleanup job reads the text columns whose name ends in
 * `_url` or `_path`, and the json columns whose name suggests stored media.
 * A column whose name says nothing about the bucket is not found by that rule,
 * and the object it names is removed by the next cleanup: every column of that
 * kind is named here.
 *
 * `letter_heads.header_image` and `letter_heads.footer_image` hold the url
 * of the image of the header and of the footer of a letter head. The image is
 * uploaded to the bucket, and its url is written in the settings of the letter
 * head; the name of the column says nothing about the bucket.
 *
 * A column that is added here is read by the scan, and the test of the rule
 * refuses a column of the schema that holds a key of the bucket and that the
 * scan does not read.
 */
export const EXTRA_STORAGE_REFERENCE_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'letter_heads', column: 'header_image' },
  { table: 'letter_heads', column: 'footer_image' },
  // Station 4.13: the key of a document of the staff file lives in
  // 'staff_documents.object_key'. The column is named neither '_url' nor
  // '_path', so the rule of the scan does not find it: the object of a live
  // document would be taken for a leftover by the next cleanup.
  { table: 'staff_documents', column: 'object_key' },
]

/**
 * True when the scan of the cleanup job reads this column.
 *
 * @param table - The name of the table the column belongs to
 * @param columnName - The name of the column in the database
 * @param dataType - The type of the column ('text', 'character varying', 'json', 'jsonb')
 */
export function isStorageReferenceColumn(
  table: string,
  columnName: string,
  dataType: string,
): boolean {
  // A column that is named in the list above is read whatever its name says.
  if (
    EXTRA_STORAGE_REFERENCE_COLUMNS.some(
      entry => entry.table === table && entry.column === columnName,
    )
  ) {
    return true
  }
  if (JSON_TYPES.has(dataType)) return JSON_REFERENCE_COLUMN.test(columnName)
  if (TEXT_TYPES.has(dataType)) return columnName.endsWith('_url') || columnName.endsWith('_path')
  return false
}
