/**
 * The lifecycle of a stored object (spec 007, review round 1, findings R1-02
 * and R1-10).
 *
 * A stored object is shared: two rows of the same tenant may point at the
 * same key, and a row may be written before the object it names is stored.
 * The rules of this module are the ones every writer of an object follows:
 *
 *   1. An object is removed only AFTER the transaction that released it has
 *      committed. A rollback restores the rows, and an object removed before
 *      the commit would leave those rows pointing at nothing.
 *   2. An object is removed only when no row of the tenant names its key
 *      any more. The scan reads EVERY column that can hold the key, not the
 *      hash of the bytes: two rows with the same bytes may hold two
 *      different objects, and one row may hold the key of an object another
 *      row shares.
 *   3. The scan is tenant wide. A row of another branch of the same company
 *      names the key as well, and the branch RLS of a scoped person would
 *      hide it, so the scan reads the rows with an explicit tenant
 *      predicate.
 *   4. A removal that fails is written down as one structured line, so the
 *      object can be removed again later. The orphan is never silent.
 */

import { and, eq, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  fileVersions,
  files,
  inspectionPhotos,
  insuranceEstimateAttachments,
  items,
  staffDocuments,
  tenants,
  vehicleDocuments,
  vehicleTypeDiagramViews,
} from '@/lib/db/schema'
import { keyFromUrl } from './r2'
import { deleteStoredFile, storageKeyBelongsToTenant } from './storage'

/** A row of the tenant that names the key of a stored object. */
export interface StorageReference {
  /** The table the row lives in. */
  table: string
  /** The identifier of the row. */
  id: string
}

/** What a failed removal writes down. */
export interface StorageDeletionFailure {
  /** The operation that tried to remove the object. */
  operation: string
  /** The tenant whose bucket holds the object. */
  tenantId: string
  /** The slug of the tenant. */
  tenantSlug: string
  /** The url the row carried. */
  url: string
  /** The key of the object, when it could be read. */
  key: string | null
  /** Why the removal failed. */
  reason: string
}

/**
 * The key of a stored object, whatever url form the row carries.
 *
 * The resolver of the bucket is asked first, because it knows the public url
 * of the deployment. The fallback covers the forms the resolver does not know:
 * a private path, a legacy upload path and a url of another host.
 */
export function storageKeyOf(url: string | null | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!trimmed) return null
  // The query string and the fragment are not part of a key: a row that
  // carries `?v=2` names the object of the url without it, so the scan and
  // keyFromUrl resolve the same key for both forms. The case is kept.
  const cut = trimmed.search(/[?#]/)
  const value = cut === -1 ? trimmed : trimmed.slice(0, cut)
  if (!value) return null

  const fromBucket = keyFromUrl(value)
  if (fromBucket) return fromBucket

  let path = value
  const absolute = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.*)$/i.exec(path)
  if (absolute) path = absolute[1]
  // The canonical key, as normalizeObjectKey reads it: slashes collapsed, no
  // leading slash, case kept. The rule is written here as well so the scan
  // stays the same for a caller that replaces the bucket module in a test.
  if (path.startsWith('/storage/private/')) return `private/${canonicalPath(path.slice('/storage/private/'.length))}`
  if (path.startsWith('/uploads/')) path = path.slice('/uploads/'.length)
  path = canonicalPath(path)
  return path || null
}

/** A path in canonical form: slashes collapsed, no leading slash, case kept. */
function canonicalPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+/, '')
}

/**
 * The advisory lock of one key of one company, taken for the rest of the
 * transaction of the caller.
 *
 * A reuse of a key (a writer that names an object a row of the company already
 * names) and the release of that key (the scan that decides whether the object
 * may be removed) both take this lock before they read anything. Without it,
 * the release reads its tables one statement at a time under READ COMMITTED
 * and can answer "no row names this key" while a writer adds one in between.
 *
 * The lock is namespaced (`pospay-storage-key:`) so it never collides with
 * another advisory lock of the project, and it is keyed by the company and the
 * canonical key. The order is the same for every caller: the key lock comes
 * before the row locks a writer takes with SKIP LOCKED, which never wait, so
 * the two sides cannot deadlock.
 *
 * @param db - The transaction of the caller
 * @param tenantId - The company whose key is locked
 * @param key - The canonical key of the object
 */
export async function lockStorageKey(db: TenantDb, tenantId: string, key: string): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'pospay-storage-key:' + tenantId + ':' + key}, 0))`)
}

/**
 * The advisory locks of several keys of one company, taken in one order.
 *
 * A transaction that touches several keys (the file a row carries and the file
 * a request names) takes them sorted, so two transactions that lock the same
 * keys never wait for each other.
 *
 * @param db - The transaction of the caller
 * @param tenantId - The company whose keys are locked
 * @param keys - The canonical keys of the objects; a key that is not there is skipped
 */
export async function lockStorageKeys(
  db: TenantDb,
  tenantId: string,
  keys: Array<string | null | undefined>,
): Promise<void> {
  const ordered = [...new Set(keys.filter((key): key is string => Boolean(key)))].sort()
  for (const key of ordered) await lockStorageKey(db, tenantId, key)
}

/** Escapes the wildcards of a LIKE pattern, so a key is matched literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/**
 * The predicate that finds the rows whose column may hold the key.
 *
 * Spec 007, review round 3 (CB-R3-07): the pattern alone missed the rows
 * that store the key in its BARE form. The writers of the bucket store the
 * bare key (`{slug}/...`), and a pattern that looks for a key behind a
 * slash never matched such a row: the scan answered that nothing names this
 * key, and the object was removed from the bucket while a row of the tenant
 * still named it. The column is compared with the key itself as well.
 *
 * Round-2 review of fix/body-url-lock: the patterns are read on the RAW value
 * of the column, and a raw value that resolves to the key does not always
 * contain the key: a doubled slash (`{slug}//ab/file.png`), a backslash or the
 * path of a public base that carries a path all resolve to the same key
 * without containing it. The last segment of the key is the part every such
 * form keeps, so it is matched as well. The pre-filter stays a superset: the
 * exact comparison is made afterwards with the canonical key of the column.
 */
function keyMatch(column: SQLWrapper, key: string): SQL {
  const fileName = key.slice(key.lastIndexOf('/') + 1)
  const patterns = [key, fileName]
    .filter((pattern, index, all) => pattern.length > 0 && all.indexOf(pattern) === index)
    .map((pattern) => sql`${column} LIKE ${'%' + escapeLike(pattern) + '%'}`)
  return sql`(${column} = ${key} OR ${sql.join(patterns, sql` OR `)})`
}

/** The rows of one table whose columns may hold the key. */
function collectReferences(
  table: string,
  rows: Array<{ id: string } & Record<string, string | null>>,
  columns: string[],
  key: string,
): StorageReference[] {
  const references: StorageReference[] = []
  for (const row of rows) {
    for (const column of columns) {
      const value = row[column]
      if (!value) continue
      if (storageKeyOf(value) !== key) continue
      references.push({ table, id: row.id })
      break
    }
  }
  return references
}

/**
 * Every row of the tenant that names the key of the object of `url`.
 *
 * The scan reads the rows with an explicit tenant predicate and compares the
 * value of the column with the key, so the answer is the same for a scoped
 * person and for a company wide one.
 *
 * @param tenantId - The tenant whose rows are read
 * @param url - The url a row carried
 */
/**
 * The rows of the tenant that name the key of the object of `url`, read in the
 * transaction of the caller.
 *
 * Exported for the writers that take a URL from a request body: they need the
 * same answer the removal gets, inside their own transaction, so a URL they
 * accept is a URL the reference scan of a release would keep.
 */
export async function scanStorageKeyReferences(db: TenantDb, tenantId: string, url: string): Promise<StorageReference[]> {
  const key = storageKeyOf(url)
  if (!key) return []

  const references: StorageReference[] = []

  const fileRows = await db
    .select({
      id: files.id,
      fileUrl: files.fileUrl,
      privateFileUrl: files.privateFileUrl,
      thumbnailUrl: files.thumbnailUrl,
      previewUrl: files.previewUrl,
    })
    .from(files)
    .where(and(
      eq(files.tenantId, tenantId),
      sql`(${keyMatch(files.fileUrl, key)} OR ${keyMatch(files.privateFileUrl, key)} OR ${keyMatch(files.thumbnailUrl, key)} OR ${keyMatch(files.previewUrl, key)})`,
    ))
  references.push(
    ...collectReferences('files', fileRows, ['fileUrl', 'privateFileUrl', 'thumbnailUrl', 'previewUrl'], key),
  )

  const versionRows = await db
    .select({ id: fileVersions.id, fileUrl: fileVersions.fileUrl })
    .from(fileVersions)
    .where(and(eq(fileVersions.tenantId, tenantId), keyMatch(fileVersions.fileUrl, key)))
  references.push(...collectReferences('file_versions', versionRows, ['fileUrl'], key))

  const photoRows = await db
    .select({
      id: inspectionPhotos.id,
      photoUrl: inspectionPhotos.photoUrl,
      privatePhotoUrl: inspectionPhotos.privatePhotoUrl,
    })
    .from(inspectionPhotos)
    .where(and(
      eq(inspectionPhotos.tenantId, tenantId),
      sql`(${keyMatch(inspectionPhotos.photoUrl, key)} OR ${keyMatch(inspectionPhotos.privatePhotoUrl, key)})`,
    ))
  references.push(
    ...collectReferences('inspection_photos', photoRows, ['photoUrl', 'privatePhotoUrl'], key),
  )

  const attachmentRows = await db
    .select({ id: insuranceEstimateAttachments.id, filePath: insuranceEstimateAttachments.filePath })
    .from(insuranceEstimateAttachments)
    .where(
      and(
        eq(insuranceEstimateAttachments.tenantId, tenantId),
        keyMatch(insuranceEstimateAttachments.filePath, key),
      ),
    )
  references.push(
    ...collectReferences('insurance_estimate_attachments', attachmentRows, ['filePath'], key),
  )

  const documentRows = await db
    .select({ id: vehicleDocuments.id, fileUrl: vehicleDocuments.fileUrl })
    .from(vehicleDocuments)
    .where(and(eq(vehicleDocuments.tenantId, tenantId), keyMatch(vehicleDocuments.fileUrl, key)))
  references.push(...collectReferences('vehicle_documents', documentRows, ['fileUrl'], key))

  const diagramRows = await db
    .select({ id: vehicleTypeDiagramViews.id, imageUrl: vehicleTypeDiagramViews.imageUrl })
    .from(vehicleTypeDiagramViews)
    .where(
      and(
        eq(vehicleTypeDiagramViews.tenantId, tenantId),
        keyMatch(vehicleTypeDiagramViews.imageUrl, key),
      ),
    )
  references.push(
    ...collectReferences('vehicle_type_diagram_views', diagramRows, ['imageUrl'], key),
  )

  const itemRows = await db
    .select({ id: items.id, imageUrl: items.imageUrl })
    .from(items)
    .where(and(eq(items.tenantId, tenantId), keyMatch(items.imageUrl, key)))
  references.push(...collectReferences('items', itemRows, ['imageUrl'], key))

  // The logo of the company (PR #250 review): an item image or another row
  // can name the same object, and releasing it must not take the logo.
  const tenantRows = await db
    .select({ id: tenants.id, logoUrl: tenants.logoUrl })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), keyMatch(tenants.logoUrl, key)))
  references.push(...collectReferences('tenants', tenantRows, ['logoUrl'], key))

  // Station 4.13, T086: a document of the staff file names its object in the
  // staff_documents table, and the scan reads EVERY column that can hold the
  // key. The rows are read with the tenant in the predicate, so the answer is
  // the same for a scoped person and for a company wide one.
  const staffDocumentRows = await db
    .select({ id: staffDocuments.id, objectKey: staffDocuments.objectKey })
    .from(staffDocuments)
    .where(and(eq(staffDocuments.tenantId, tenantId), keyMatch(staffDocuments.objectKey, key)))
  references.push(...collectReferences('staff_documents', staffDocumentRows, ['objectKey'], key))

  return references
}

/**
 * The reserved namespace of the staff file (station 4.13, P1 and T086).
 *
 * The objects of the namespace are confidential: a locator of the namespace
 * never reaches a log line.
 */
const STAFF_DOCUMENT_KEY_PREFIX = 'private/staff-documents/'

/**
 * The path of an object of the reserved namespace, in every form a
 * diagnostic may carry it.
 */
const STAFF_DOCUMENT_PATH_PATTERN = new RegExp(
  '(?:/storage/)?' +
    STAFF_DOCUMENT_KEY_PREFIX.replace(/\//g, '\\/') +
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' +
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' +
    '\\.(?:pdf|jpg|png)',
  'gi',
)

/**
 * Redacts every path of the reserved namespace that a text carries.
 *
 * The redaction works on the TEXT, not on the whole value: the reason of a
 * failure may name the object it is about, and the mark replaces the path
 * inside the sentence.
 *
 * @param value - The text of a diagnostic
 */
function redactStorageText(value: string): string {
  return value.replace(STAFF_DOCUMENT_PATH_PATTERN, '[staff-document]')
}

/**
 * Redacts every field of a diagnostic that may carry a path.
 *
 * The entry is spread into the line of the log, and every field of it is a
 * string an operator reads: the path of the object is redacted in all of
 * them, and not only in the url and in the key.
 *
 * @param entry - The entry of the diagnostic
 */
function redactDiagnosticEntry<T extends object>(entry: T): T {
  const redacted: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(entry)) {
    redacted[field] = typeof value === 'string' ? redactStorageText(value) : value
  }
  return redacted as T
}

/**
 * Writes down a removal that failed, so the object can be removed again.
 *
 * The line is one JSON object: an operator reads it without a parser, and a
 * retry job reads the same line.
 */
export function logStorageDeletionFailure(failure: StorageDeletionFailure): void {
  console.error(
    JSON.stringify({
      event: 'storage.object.delete_failed',
      at: new Date().toISOString(),
      ...redactDiagnosticEntry(failure),
    }),
  )
}

/** What a removal that was not carried out writes down. */
export interface StorageDeletionSkip {
  /** The operation that released the object. */
  operation: string
  /** The tenant whose bucket holds the object. */
  tenantId: string
  /** The slug of the tenant. */
  tenantSlug: string
  /** The url the row carried. */
  url: string
  /** The key of the object, when it could be read. */
  key: string | null
  /** Why the object was not removed. */
  reason: string
  /** True when the removal has to be tried again later. */
  retryable: boolean
}

/**
 * Writes down a removal that was not carried out.
 *
 * The line is one JSON object, like the line of a failed removal. A removal
 * that is marked as retryable is a task for the cleanup job: the object is
 * still in the bucket, and the rows that named it are already gone.
 */
export function logStorageDeletionSkipped(skip: StorageDeletionSkip): void {
  console.error(
    JSON.stringify({
      event: 'storage.object.delete_skipped',
      at: new Date().toISOString(),
      ...redactDiagnosticEntry(skip),
    }),
  )
}

/** What the removal of an object answered. */
export interface StorageDeletionOutcome {
  /** True when the object was removed from the bucket. */
  deleted: boolean
  /** True when a row of the tenant still names the key, so the object stays. */
  kept: boolean
  /** How many rows of the tenant still name the key; never which rows. */
  referenceCount: number
  /**
   * True when the scan of the references FAILED.
   *
   * Station 4.13, P2-8: a scan that failed proves nothing. The object is
   * not unreferenced, it is not removed, and the answer says that the check
   * has to be tried again.
   */
  failed: boolean
}

/**
 * Removes the object of `url` when no row of the tenant names its key.
 *
 * The caller runs this AFTER the transaction that released the object has
 * committed. A row that is written again between the commit and the scan
 * keeps the object: the scan is the last word, not the caller's intention.
 *
 * @param tenantId - The tenant whose rows are scanned
 * @param url - The url the row carried
 * @param tenantSlug - The slug of the tenant whose bucket holds the object
 * @param operation - The operation that released the object
 */
export async function deleteObjectIfUnreferenced(
  tenantId: string,
  url: string,
  tenantSlug: string,
  operation: string,
  // db: a transaction of the caller to run the reference scan in, so a caller
  // that holds a lock does not wait for a second connection of the pool
  // (PR #250 review). It must read every branch of the tenant.
  options?: { allowReservedKeySpace?: boolean; db?: TenantDb },
): Promise<StorageDeletionOutcome> {
  const key = storageKeyOf(url)

  // Spec 007, review round 2 (CX-R2-01): the bucket holds the objects of
  // every company, and the key of an object names the company that wrote
  // it. The ownership of the key is confirmed BEFORE the object is removed:
  // the object of another company stays in the bucket, and so does an object
  // whose owner the key does not name.
  if (key && !storageKeyBelongsToTenant(key, tenantSlug, tenantId)) {
    logStorageDeletionSkipped({
      operation,
      tenantId,
      tenantSlug,
      url,
      key,
      reason: 'the key names the object of another company',
      retryable: false,
    })
    return { deleted: false, kept: true, referenceCount: 0, failed: false }
  }

  // The scan and the removal run under the lock of the key: a writer that
  // reuses the key takes the same lock, so it either commits before the scan
  // (and the scan sees its row) or waits for this transaction to end.
  const run = async (db: TenantDb): Promise<StorageDeletionOutcome> => {
    let referenceCount = 0
    try {
      if (key) await lockStorageKey(db, tenantId, key)
      referenceCount = (await scanStorageKeyReferences(db, tenantId, url)).length
    } catch (error) {
      // Spec 007, review round 2 (CX-R2-06): the scan failed after the commit
      // of the transaction that released the object. The object stays, the
      // removal is written down as a task that has to be retried, and the
      // answer of the request is the answer of the delete that committed.
      logStorageDeletionSkipped({
        operation,
        tenantId,
        tenantSlug,
        url,
        key,
        reason: `the reference scan failed: ${error instanceof Error ? error.message : String(error)}`,
        retryable: true,
      })
      // Station 4.13, P2-8: the scan failed, so the object is NOT unreferenced.
      // The answer says that the check failed, and the caller keeps the object
      // eligible for the next sweep.
      return { deleted: false, kept: true, referenceCount: 0, failed: true }
    }

    if (referenceCount > 0) {
      return { deleted: false, kept: true, referenceCount, failed: false }
    }

    let deleted = false
    try {
      deleted = await deleteStoredFile(url, tenantSlug, null, tenantId, options)
    } catch (error) {
      logStorageDeletionFailure({
        operation,
        tenantId,
        tenantSlug,
        url,
        key: storageKeyOf(url),
        reason: error instanceof Error ? error.message : String(error),
      })
      // The private bucket is not configured: the object is still there and
      // the removal is owed, so the answer says it failed (never a quiet
      // "not deleted").
      const unavailable = error instanceof Error && error.name === 'PrivateStorageUnavailableError'
      return { deleted: false, kept: false, referenceCount, failed: unavailable }
    }

    if (!deleted) {
      logStorageDeletionFailure({
        operation,
        tenantId,
        tenantSlug,
        url,
        key: storageKeyOf(url),
        reason: 'the bucket refused the removal',
      })
    }

    return { deleted, kept: false, referenceCount, failed: false }
  }

  if (options?.db) return run(options.db)

  try {
    return await withTenant(
      systemTenant(tenantId, 'the storage-key re-scan before an object removal reads every branch'),
      (db) => run(db)
    )
  } catch (error) {
    // Station 4.13, P2-8: the transaction of the scan could not be opened at
    // all, so the scan proved nothing. The object stays in the bucket and the
    // answer says that the check has to be tried again.
    logStorageDeletionSkipped({
      operation,
      tenantId,
      tenantSlug,
      url,
      key,
      reason: `the reference scan failed: ${error instanceof Error ? error.message : String(error)}`,
      retryable: true,
    })
    return { deleted: false, kept: true, referenceCount: 0, failed: true }
  }
}
