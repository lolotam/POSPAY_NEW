import { db } from '@/lib/db'
import { sql } from 'drizzle-orm'
import { listByPrefix, keyFromUrl, isPrivateKey } from '@/lib/files/r2'
import {
  EXTRA_STORAGE_REFERENCE_COLUMNS,
  isStorageReferenceColumn,
} from '@/lib/files/r2-reference-columns'
import { isReservedKeySpace } from '@/lib/files/reserved-key-spaces'

// Strict allowlist for SQL identifiers read from information_schema (defence in depth on top of sql.identifier)
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

interface ReferenceColumn {
  table: string
  column: string
  dataType: string
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  return (result as { rows?: T[] } | null)?.rows ?? []
}

/**
 * True when the error is a TypeError, whatever the realm it was created in.
 *
 * The parser of the platform throws its errors in the realm of the platform,
 * and the realm of the test is another one: `instanceof` alone would let a
 * plain string abort the scan of the references.
 */
function isTypeError(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'TypeError'
  )
}

function decodeOrNull(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
}

function httpUrlPathname(value: string): string | null {
  // Only an absolute url is parsed. A plain path is not a url, and the
  // parser of the platform throws an error that belongs to another realm:
  // the check of the type of the error cannot be trusted here, and the scan
  // of the references must never abort on a plain string.
  if (!/^https?:\/\//i.test(value)) return null

  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    if (isTypeError(error)) return null
    throw error
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  // URL.pathname already excludes the query string and fragment
  return url.pathname.replace(/^\/+/, '')
}

// Every suffix at "/" boundaries, so a CDN path prefix (e.g. /media/<key>) still matches the bare key
function addPathSuffixes(keys: Set<string>, path: string): void {
  const segments = path.split('/')
  for (let i = 0; i < segments.length; i++) {
    const suffix = segments.slice(i).join('/')
    if (suffix) keys.add(suffix)
  }
}

/**
 * Keep-set only: deliberately broader than keyFromUrl, which guards per-tenant deletes and must stay strict.
 * Over-keeping an object is the safe direction, so URLs stored under a different or former CDN host still
 * protect their objects.
 */
function addKeepCandidates(keys: Set<string>, value: unknown): void {
  if (typeof value !== 'string' || value.length === 0) return
  const key = keyFromUrl(value)
  if (key) keys.add(key)
  // Plain storage paths (e.g. file_path columns) are kept verbatim too
  keys.add(value.replace(/^\/+/, ''))

  const pathname = httpUrlPathname(value)
  if (pathname === null) return
  addPathSuffixes(keys, pathname)
  const decoded = decodeOrNull(pathname)
  if (decoded !== null) addPathSuffixes(keys, decoded)
}

/**
 * Collect every R2 key still referenced by the database.
 *
 * Scans every text/varchar column in the public schema whose name ends in `_url` or `_path`
 * (items.image_url, files.thumbnail_url, tenants.logo_url, accounts.avatar_url, ...), plus json/jsonb
 * columns whose name suggests stored media (photos, attachments, ...), plus the columns whose name
 * says nothing about the bucket and that hold a reference all the same (letter_heads.header_image,
 * letter_heads.footer_image). The rule of the scan lives in `isStorageReferenceColumn`
 * (src/lib/files/r2-reference-columns.ts), and the test of the rule reads the schema of the database: a
 * column that holds a key of the bucket and that the scan does not read is refused there. Fails closed:
 * an identifier that does not match the allowlist, or any query error, aborts the run so a partial
 * keep-set is never used.
 */
export async function collectReferencedKeys(): Promise<{ keys: Set<string>; columnsScanned: number }> {
  // The columns whose name says nothing about the bucket are asked for by name: the
  // rule of the scan does not find them.
  const extraColumnConditions =
    EXTRA_STORAGE_REFERENCE_COLUMNS.length === 0
      ? sql``
      : sql` OR ${sql.join(
          EXTRA_STORAGE_REFERENCE_COLUMNS.map(
            entry => sql`(c.table_name = ${entry.table} AND c.column_name = ${entry.column})`,
          ),
          sql` OR `,
        )}`


  const columnsResult = await db.execute(sql`
    SELECT c.table_name AS "table", c.column_name AS "column", c.data_type AS "dataType"
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND (
        (c.data_type IN ('text', 'character varying')
          AND (c.column_name LIKE '%!_url' ESCAPE '!' OR c.column_name LIKE '%!_path' ESCAPE '!'))
        OR c.data_type IN ('json', 'jsonb')
        ${extraColumnConditions}
      )
  `)

  const columns = rowsOf<ReferenceColumn>(columnsResult).filter(col =>
    isStorageReferenceColumn(col.table, col.column, col.dataType)
  )

  const keys = new Set<string>()
  for (const col of columns) {
    if (!SAFE_IDENTIFIER.test(col.table) || !SAFE_IDENTIFIER.test(col.column)) {
      throw new Error(`Unsafe identifier in R2 reference scan: ${col.table}.${col.column}`)
    }

    const isJson = col.dataType === 'json' || col.dataType === 'jsonb'
    const table = sql.identifier(col.table)
    const column = sql.identifier(col.column)
    const valuesResult = isJson
      ? await db.execute(sql`SELECT DISTINCT ${column}::text AS value FROM ${table} WHERE ${column} IS NOT NULL`)
      : await db.execute(sql`SELECT DISTINCT ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`)

    for (const row of rowsOf<{ value: string | null }>(valuesResult)) {
      if (!row.value) continue
      if (isJson) {
        // Treat every string literal inside the JSON text as a candidate reference
        for (const match of row.value.matchAll(/"((?:[^"\\]|\\.)*)"/g)) addKeepCandidates(keys, match[1])
      } else {
        addKeepCandidates(keys, row.value)
      }
    }
  }

  return { keys, columnsScanned: columns.length }
}

export interface R2Analysis {
  allKeys: string[]
  keepKeys: Set<string>
  columnsScanned: number
  orphanedKeys: string[]
  /**
   * The objects of the bucket that a row of the database names.
   *
   * Station 4.13, P1-1: this is the REAL intersection of the bucket and the
   * references of the database, and it is the only number of the summary
   * that answers how many objects of the bucket are alive.
   */
  matchedKeys: string[]
  mappingHealthy: boolean
}

// List R2 first, then read DB references, so objects uploaded mid-scan are not reported as orphans
export async function analyzeBucket(): Promise<R2Analysis> {
  const allKeys = await listByPrefix('')
  const { keys: keepKeys, columnsScanned } = await collectReferencedKeys()
  // Station 4.13, P1-1: the reserved key spaces are not a company, and the
  // key of a document of the staff file lives in a column the generic scan
  // does not read. The generic cleanup never plans an object of a reserved
  // space: the removal of those objects belongs to the dedicated path of the
  // station, which checks the references of the company under the lock of the
  // key.
  // A legacy `private/` key that still sits in the public bucket is never
  // planned: its prefix routes a removal to the private bucket, so the object
  // would stay where it is while the run counts it as removed. Such objects
  // are moved by scripts/relocate-private-objects.mjs.
  const orphanedKeys = allKeys.filter(key => !keepKeys.has(key) && !isReservedKeySpace(key) && !isPrivateKey(key))
  // Station 4.13, P1-1: the health of the mapping is the REAL intersection
  // between the objects of the bucket and the references of the database,
  // and the intersection is taken over the objects that are NOT of a
  // reserved key space.
  //
  // A reserved key is not a proof that the mapping works: the key of a
  // document of the staff file lives in a column the generic scan does not
  // read, and a bucket that holds that key and leftovers, and no object that
  // a row names, is a bucket whose mapping is broken. The cleanup of such a
  // bucket is refused.
  const regularKeys = allKeys.filter(key => !isReservedKeySpace(key))
  const matchedKeys = allKeys.filter(key => keepKeys.has(key))
  const regularMatchedKeys = regularKeys.filter(key => keepKeys.has(key))
  // A bucket with objects where none map to a DB reference means URL->key mapping is broken, not that everything is garbage
  const mappingHealthy = regularKeys.length === 0 || regularMatchedKeys.length > 0
  return { allKeys, keepKeys, columnsScanned, orphanedKeys, matchedKeys, mappingHealthy }
}
