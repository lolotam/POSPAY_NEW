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
import { deleteManyFromR2, isR2PublicUrlConfigured } from '@/lib/files/r2'
import { analyzeBucket, type R2Analysis } from '@/lib/files/r2-cleanup'
import { validateBody } from '@/lib/validation/helpers'
import { sysR2CleanupSchema } from '@/lib/validation/schemas/sys-control'

// A wrong keep-set must never be able to wipe the bucket in one request; operators re-run the dry run per batch
const MAX_DELETIONS_PER_RUN = 500

interface CleanupPlan {
  prefix: string
  keys: string[]
  count: number
  totalOrphansInScope: number
  cap: number
  digest: string
}

function digestOf(keys: string[]): string {
  return createHash('sha256').update(keys.join('\n')).digest('hex')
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
