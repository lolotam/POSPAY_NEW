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
import { files, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockStorageKey, lockStorageKeys, scanStorageKeyReferences, storageKeyOf, type StorageReference } from './storage-lifecycle'
import { storageKeyBelongsToTenant } from './storage'
import { isReservedKeySpace } from './reserved-key-spaces'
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

/**
 * The tables of the staff file: a row of one of them names a confidential
 * object and is never a proof for a URL a request body carries (round-3
 * review of fix/body-url-lock). The scan of a release still reads them: an
 * object a document of the staff file names is never removed.
 */
const STAFF_FILE_TABLES: ReadonlySet<string> = new Set(['staff_documents'])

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
 * The advisory locks of the keys of `urls`, taken before any row lock.
 *
 * Every transaction that names an object of the bucket takes the lock of its
 * key FIRST (round-2 review of fix/body-url-lock): a writer that locks a row
 * (or writes a row a foreign key checks) before the key and a release that
 * locks the key before it reads can wait for each other. The keys of a
 * transaction are taken in one order, so two of them never wait for each other
 * either.
 *
 * @param db - The tenant transaction of the writer
 * @param tenantId - The tenant of the writer
 * @param urls - The values whose keys the transaction touches
 */
export async function lockKeysOfUrls(
  db: TenantDb,
  tenantId: string,
  urls: Array<string | null | undefined>,
): Promise<void> {
  await lockStorageKeys(db, tenantId, urls.map((url) => storageKeyOf(url)))
}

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
 *   - the key belongs to this company: a row of the files table names it (the
 *     trusted upload record), or the key is under the prefix the company
 *     writes. A row of another table that names the object of another company
 *     proves nothing.
 *   - the object is not one of the staff file: a row of the staff file names a
 *     confidential object, and neither the row nor the key is a proof for a
 *     URL a public body carries.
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
  // The key of the url the row stores, read by the ONE function every reader
  // of a stored value uses (round-3 review of fix/body-url-lock): the lock,
  // the scan and the proof below name the object of the stored address, and a
  // canonical value whose key is not the key of that address proves nothing.
  const key = storageKeyOf(canonical.url)
  if (!key || key !== canonical.key) return null

  // The objects of the staff file are confidential: a body url that names one
  // is refused, and a row of the staff file is never a row that names the
  // object of a public body url (round-3 review of fix/body-url-lock).
  if (isReservedKeySpace(key)) return null

  // The reuse and the release of this key serialize on the lock of the key,
  // so the release cannot answer "no row names it" while this writer adds one.
  await lockStorageKey(db, tenantId, key)

  const references = (await scanStorageKeyReferences(db, tenantId, canonical.url))
    .filter((reference) => !STAFF_FILE_TABLES.has(reference.table))
  if (references.length === 0) return null

  // A naming row proves the key only when the key belongs to this company
  // (round-2 review of fix/body-url-lock): a row of the files table is the
  // trusted upload record, and a key under the prefix of the company is an
  // object the company wrote (`{slug}/`, `private/{slug}/`, `thumbnails/…`,
  // `logos/{tenantId}`, `items/{tenantId}/`). A row of any other table may
  // name the object of another company: those tables took a url from a body
  // before this proof existed, and such a row proves nothing.
  const [tenant] = await db
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  const proven = references.some((reference) => reference.table === 'files')
    || storageKeyBelongsToTenant(key, tenant?.slug ?? '', tenantId)
  if (!proven) return null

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
