/**
 * The lock of the row whose stored object a writer reuses.
 *
 * A row that names an object copied from another row (the de-duplication of
 * an upload, a copy, a version) races the release of that object: the removal
 * of the last row commits, the reference scan finds no row, and the object is
 * removed from the bucket while the copy commits a row that names it
 * (#243 review, P1). The writer re-reads its source row FOR SHARE inside its
 * own transaction before it writes:
 *
 *   - a removal that committed first leaves no row: the writer stores its own
 *     bytes (or refuses), and never names an object about to go;
 *   - a writer that locks first makes the removal of the row wait for its
 *     commit, so the reference scan that follows sees the new row and keeps
 *     the object.
 *
 * No object is ever REMOVED while one of these locks is held: removals run
 * after the commit. Some writers (versions, the privacy change, the diagram
 * upload, an upload whose candidate is the wrong privacy class) do hold the
 * lock while they STORE bytes; an abort there leaves an orphan object, never
 * a row naming a removed one.
 */

import { and, eq, sql } from 'drizzle-orm'
import { files } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockStorageKey, scanStorageKeyReferences, storageKeyOf, type StorageReference } from './storage-lifecycle'
import { canonicalStorageUrlOf } from './url-canonical'

/** The columns of a row that name stored objects. */
export interface ReusableFileRow {
  id: string
  fileUrl: string
  thumbnailUrl?: string | null
  privateFileUrl?: string | null
  contentHash?: string | null
}

/**
 * The source row of a de-duplication, locked FOR SHARE, or null.
 *
 * The lock never waits (SKIP LOCKED): reusing an object is an optimisation,
 * so a source another transaction holds, a source that is gone and a source
 * whose objects changed since the first read are not sources, and the caller
 * stores the bytes again.
 *
 * @param db - The tenant transaction of the writer
 * @param row - The candidate row of the first, unlocked read
 * @param tenantId - The tenant of the writer
 */
export async function lockRowForReuse<T extends ReusableFileRow>(
  db: TenantDb,
  row: T | null | undefined,
  tenantId: string,
): Promise<T | null> {
  if (!row) return null
  const [locked] = await db
    .select({
      fileUrl: files.fileUrl,
      thumbnailUrl: files.thumbnailUrl,
      privateFileUrl: files.privateFileUrl,
      contentHash: files.contentHash,
    })
    .from(files)
    .where(and(eq(files.id, row.id), eq(files.tenantId, tenantId)))
    .for('share', { skipLocked: true })
    .limit(1)
  if (!locked) return null
  const unchanged =
    locked.fileUrl === row.fileUrl &&
    (row.thumbnailUrl === undefined || locked.thumbnailUrl === row.thumbnailUrl) &&
    (row.privateFileUrl === undefined || locked.privateFileUrl === row.privateFileUrl) &&
    (row.contentHash === undefined || locked.contentHash === row.contentHash)
  return unchanged ? row : null
}

/**
 * The tables the reference scan reads, with the columns that can name a stored
 * object. The identifiers are constants of this module; the values of a query
 * are parameters.
 */
const NAMING_TABLES: Record<string, { table: string; columns: string[] }> = {
  file_versions: { table: 'file_versions', columns: ['file_url'] },
  inspection_photos: { table: 'inspection_photos', columns: ['photo_url', 'private_photo_url'] },
  insurance_estimate_attachments: { table: 'insurance_estimate_attachments', columns: ['file_path'] },
  vehicle_documents: { table: 'vehicle_documents', columns: ['file_url'] },
  vehicle_type_diagram_views: { table: 'vehicle_type_diagram_views', columns: ['image_url'] },
  items: { table: 'items', columns: ['image_url'] },
  tenants: { table: 'tenants', columns: ['logo_url'] },
  staff_documents: { table: 'staff_documents', columns: ['object_key'] },
}

/** The file row that names the key, locked with the lock of this module. */
async function lockFileRowNamingKey(
  db: TenantDb,
  tenantId: string,
  id: string,
  key: string,
): Promise<boolean> {
  const [candidate] = await db
    .select({
      id: files.id,
      fileUrl: files.fileUrl,
      thumbnailUrl: files.thumbnailUrl,
      privateFileUrl: files.privateFileUrl,
      contentHash: files.contentHash,
    })
    .from(files)
    .where(and(eq(files.id, id), eq(files.tenantId, tenantId)))
    .limit(1)

  // The lock of the module: a row that is gone, held by another transaction or
  // changed since the first read is not a source. The caller has no bytes to
  // store again, so it refuses the url.
  const locked = await lockRowForReuse(db, candidate ?? null, tenantId)
  if (!locked) return false

  // The row is held FOR SHARE until this transaction ends, so its committed
  // state cannot change any more: every column that can name the object is
  // read again, including the one lockRowForReuse does not compare.
  const [held] = await db
    .select({
      fileUrl: files.fileUrl,
      thumbnailUrl: files.thumbnailUrl,
      privateFileUrl: files.privateFileUrl,
      previewUrl: files.previewUrl,
    })
    .from(files)
    .where(and(eq(files.id, id), eq(files.tenantId, tenantId)))
    .limit(1)
  if (!held) return false
  return [held.fileUrl, held.thumbnailUrl, held.privateFileUrl, held.previewUrl]
    .some((value) => storageKeyOf(value) === key)
}

/** A row of another table that names the key, locked FOR SHARE. */
async function lockNamingRow(
  db: TenantDb,
  tenantId: string,
  reference: StorageReference,
  key: string,
): Promise<boolean> {
  const known = NAMING_TABLES[reference.table]
  // Fail closed: a table this lock does not know is not a source.
  if (!known) return false

  const owner = reference.table === 'tenants'
    ? sql`"id" = ${tenantId}::uuid`
    : sql`"id" = ${reference.id}::uuid AND "tenant_id" = ${tenantId}::uuid`
  const columns = sql.join(known.columns.map((column) => sql.raw(`"${column}"`)), sql`, `)

  const result = await db.execute<Record<string, string | null>>(sql`
    SELECT ${columns} FROM ${sql.raw(`"${known.table}"`)} WHERE ${owner} FOR SHARE SKIP LOCKED
  `)
  const row = result.rows[0]
  if (!row) return false
  return known.columns.some((column) => storageKeyOf(row[column]) === key)
}

/**
 * The tables whose rows PROVE that the company stores an object.
 *
 * A row of the files table is the trusted upload record: only an upload route
 * writes it. The other tables are the ones whose every writer either uploads
 * the bytes itself (the image of an item, the logo of the company, the diagram
 * of a vehicle type, a saved version) or proves the URL with this function
 * before it writes (the items, the vehicle documents, the diagram views, the
 * logo of the setup). A row of any other table the scan reads is NOT a proof:
 * a writer this module does not audit must never be able to plant one.
 */
const TRUSTED_PROOF_TABLES: ReadonlySet<string> = new Set([
  'files',
  'file_versions',
  'items',
  'tenants',
  'vehicle_documents',
  'vehicle_type_diagram_views',
])

/**
 * The rows of the tenant that name the object of `url`, locked FOR SHARE
 * inside the transaction of the writer, or false when the url is not a source.
 *
 * A writer that stores a URL taken from a request body (the image of an item,
 * the image of a diagram view) names an object it did not store itself. Two
 * things have to hold before the row is written, and both are checked here, in
 * the transaction of the writer:
 *
 *   - a row of THIS company names the object. A URL no row of the company
 *     names is refused: the object of another company and a URL the client
 *     made up never reach a row of this company. The answer is the answer of
 *     the reference scan of a release (scanStorageKeyReferences), which reads
 *     every table that can hold a key with the tenant in the predicate.
 *   - every row that names it is locked FOR SHARE, so a release that removes
 *     such a row waits for the commit of this writer, and the scan that
 *     follows sees the new row and keeps the object. That is the lock of
 *     lockRowForReuse, taken on the row whose object the writer reuses.
 *
 * The lock never waits (SKIP LOCKED) and it is all or nothing: a naming row
 * that is gone, held by another transaction or changed since the scan is not a
 * source, and the caller refuses the url instead of racing the release. The
 * locks are taken in one order (table, then id) for every writer.
 *
 * @param db - The tenant transaction of the writer
 * @param tenantId - The tenant of the writer
 * @param url - The URL the request body carried
 * @returns The canonical URL to store, or null when the url is not proven
 */
export async function lockRowsNamingUrl(
  db: TenantDb,
  tenantId: string,
  url: string,
): Promise<string | null> {
  // The address has to be one of the storage of this deployment, and the row
  // stores its canonical form.
  const canonical = canonicalStorageUrlOf(url)
  if (!canonical) return null
  const key = canonical.key

  // The reuse and the release of this key serialize on the lock of the key,
  // so the release cannot answer "no row names it" while this writer adds one.
  await lockStorageKey(db, tenantId, key)

  const references = await scanStorageKeyReferences(db, tenantId, canonical.url)
  if (references.length === 0) return null
  // A proof is a trusted row; every other naming row is still locked below.
  if (!references.some((reference) => TRUSTED_PROOF_TABLES.has(reference.table))) return null

  const ordered = [...references].sort((a, b) => (
    a.table === b.table ? a.id.localeCompare(b.id) : a.table.localeCompare(b.table)
  ))

  for (const reference of ordered) {
    const locked = reference.table === 'files'
      ? await lockFileRowNamingKey(db, tenantId, reference.id, key)
      : await lockNamingRow(db, tenantId, reference, key)
    if (!locked) return null
  }
  return canonical.url
}
