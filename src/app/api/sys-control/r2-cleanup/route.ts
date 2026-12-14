import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { tenants, files, adminAuditLogs } from '@/lib/db/schema'
import { sql } from 'drizzle-orm'
import { withRateLimit, adminRateLimitKey, validateAdminSession } from '@/lib/admin'
import { logAdminAction } from '@/lib/admin/audit'
import { logError } from '@/lib/ai/error-logger'
import { getClientIp } from '@/lib/http/client-ip'
import { listByPrefix, deleteManyFromR2, keyFromUrl, isR2PublicUrlConfigured, isPrivateKey } from '@/lib/files/r2'
import {
  EXTRA_STORAGE_REFERENCE_COLUMNS,
  isStorageReferenceColumn,
} from '@/lib/files/r2-reference-columns'
import { isReservedKeySpace } from '@/lib/files/reserved-key-spaces'
import { validateBody } from '@/lib/validation/helpers'
import { sysR2CleanupSchema } from '@/lib/validation/schemas/sys-control'

// A wrong keep-set must never be able to wipe the bucket in one request; operators re-run the dry run per batch
const MAX_DELETIONS_PER_RUN = 500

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


interface CleanupPlan {
  prefix: string
  keys: string[]
  count: number
  totalOrphansInScope: number
  cap: number
  digest: string
}

interface R2Analysis {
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

function digestOf(keys: string[]): string {
  return createHash('sha256').update(keys.join('\n')).digest('hex')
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

function buildPlan(orphanedKeys: string[], prefix: string): CleanupPlan {
  const inScope = orphanedKeys.filter(key => key.startsWith(prefix)).sort()
  const keys = inScope.slice(0, MAX_DELETIONS_PER_RUN)
  return {
    prefix,
    keys,
    count: keys.length,
    totalOrphansInScope: inScope.length,
    cap: MAX_DELETIONS_PER_RUN,
    digest: digestOf(keys),
  }
}

function countByTopLevelPrefix(keys: string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const key of keys) {
    const prefix = key.split('/')[0] || 'unknown'
    counts[prefix] = (counts[prefix] || 0) + 1
  }
  return counts
}

function refusalFor(analysis: R2Analysis): NextResponse | null {
  // Defensive: an empty keep-set means the DB read failed or returned nothing; never delete everything
  if (analysis.keepKeys.size === 0) {
    return NextResponse.json(
      { error: 'No database references found; refusing to delete R2 objects' },
      { status: 409 }
    )
  }
  if (!analysis.mappingHealthy) {
    return NextResponse.json(
      { error: 'No R2 object matches any database reference; check R2_PUBLIC_URL. Refusing to delete.' },
      { status: 409 }
    )
  }
  return null
}

function publicUrlMissingResponse(): NextResponse {
  return NextResponse.json(
    { error: 'R2_PUBLIC_URL is not configured; stored URLs cannot be mapped to R2 keys. Refusing to delete.' },
    { status: 503 }
  )
}

// Awaited and not best-effort: a deletion that cannot be recorded must not happen
async function recordPlannedCleanup(superAdminId: string, plan: CleanupPlan): Promise<void> {
  const headersList = await headers()
  await db.insert(adminAuditLogs).values({
    superAdminId,
    // adminAuditActionEnum has no dedicated value; 'delete' + resource 'r2_storage' identifies this event
    action: 'delete',
    resource: 'r2_storage',
    resourceId: null,
    details: {
      event: 'r2_cleanup_planned',
      prefix: plan.prefix,
      digest: plan.digest,
      count: plan.count,
      keys: plan.keys,
    },
    ipAddress: getClientIp(name => headersList.get(name)) || 'unknown',
    userAgent: headersList.get('user-agent') || undefined,
  })
}

// GET - Analyze orphaned R2 files (dry run); ?prefix= scopes the plan, not the safety checks
export async function GET(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/r2-cleanup')
    if (rateLimited) return rateLimited

    const prefixResult = sysR2CleanupSchema.shape.prefix.safeParse(
      request.nextUrl.searchParams.get('prefix') ?? undefined
    )
    if (!prefixResult.success) {
      return NextResponse.json({ error: 'Invalid prefix' }, { status: 400 })
    }

    const allTenants = await db.select({ id: tenants.id }).from(tenants)
    const [{ count: fileRecordCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(files)

    const analysis = await analyzeBucket()

    return NextResponse.json({
      summary: {
        totalR2Objects: analysis.allKeys.length,
        activeDbReferences: analysis.matchedKeys.length,
        orphanedObjects: analysis.orphanedKeys.length,
        knownTenants: allTenants.length,
        dbFileRecords: fileRecordCount,
        referenceColumnsScanned: analysis.columnsScanned,
      },
      config: {
        publicUrlConfigured: isR2PublicUrlConfigured(),
        mappingHealthy: analysis.mappingHealthy,
      },
      orphansByPrefix: countByTopLevelPrefix(analysis.orphanedKeys),
      plan: buildPlan(analysis.orphanedKeys, prefixResult.data ?? ''),
    })
  } catch (error) {
    logError('api/sys-control/r2-cleanup GET', error)
    return NextResponse.json({ error: 'Failed to analyze R2 storage' }, { status: 500 })
  }
}

// POST - Delete the orphaned R2 files of a previously reviewed plan
export async function POST(request: NextRequest) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/r2-cleanup')
    if (rateLimited) return rateLimited

    const parsed = await validateBody(request, sysR2CleanupSchema)
    if (!parsed.success) return parsed.response
    const prefix = parsed.data.prefix ?? ''

    if (!isR2PublicUrlConfigured()) return publicUrlMissingResponse()

    const analysis = await analyzeBucket()
    const refusal = refusalFor(analysis)
    if (refusal) return refusal

    const plan = buildPlan(analysis.orphanedKeys, prefix)
    if (plan.digest !== parsed.data.digest) {
      return NextResponse.json(
        { error: 'Cleanup plan changed; run the dry run again' },
        { status: 409 }
      )
    }

    if (plan.count === 0) {
      return NextResponse.json({
        message: 'No orphaned files found',
        deleted: 0,
        planned: 0,
        prefix,
        digest: plan.digest,
      })
    }

    await recordPlannedCleanup(session.superAdminId, plan)
    const deleted = await deleteManyFromR2(plan.keys)

    await logAdminAction({
      superAdminId: session.superAdminId,
      action: 'delete',
      resource: 'r2_storage',
      details: { event: 'r2_cleanup_completed', prefix, digest: plan.digest, planned: plan.count, deleted },
    })

    return NextResponse.json({
      message: `Deleted ${deleted} orphaned files from R2`,
      deleted,
      planned: plan.count,
      prefix,
      digest: plan.digest,
    })
  } catch (error) {
    logError('api/sys-control/r2-cleanup POST', error)
    return NextResponse.json({ error: 'Failed to clean up R2 storage' }, { status: 500 })
  }
}
