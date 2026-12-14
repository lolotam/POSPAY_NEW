import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { recountAllTenantStorage } from '@/lib/db/recount-storage'
import { sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { isValidCronAuthorization } from '@/lib/security/internal-secret'
import {
  isStorageRecountDisabled,
  storageRecountDisableReason,
} from '@/lib/db/login-checks'
// POST /api/cron/calculate-storage
// Recalculates storage from scratch for all tenants (corrects any drift).
// With real-time triggers (migration 0076), this is now a consistency check
// rather than the primary source of truth.

export async function POST(request: NextRequest) {
  try {
    // Verify cron secret
    if (!isValidCronAuthorization(request.headers.get('authorization'))) {
      return NextResponse.json(
        { error: 'Unauthorized. Provide valid CRON_SECRET.' },
        { status: 401 }
      )
    }

    // Station 4.13, P2-1 (decision of the platform lead, 2026-12-14): the
    // startup check does NOT stop the application when the privileged login
    // cannot run the function of the job. It disables the recount of the
    // storage, and this route answers a clear error: the job is off, and
    // the reason is written down.
    if (isStorageRecountDisabled()) {
      return NextResponse.json(
        {
          success: false,
          error:
            'The recount of the storage is disabled: the privileged login cannot run update_tenant_storage(uuid).',
          reason: storageRecountDisableReason(),
        },
        { status: 503 },
      )
    }

    // Station 4.13, P2-4: the recount walks the companies one at a time, and
    // every company is recounted in its own short transaction. The recount of
    // one company never holds the counter of another one, and a company that
    // fails is written down and the walk goes on.
    const recount = await recountAllTenantStorage(db)

    // Station 4.13, P2-1: a company that failed keeps an old counter, and the
    // job is a correction of the counter of every company: a job that leaves a
    // counter behind is NOT a success. The answer says so, and the status is
    // not 200, so the monitoring of the job sees the failure.
    if (recount.failed.length > 0) {
      logError('api/cron/calculate-storage', new Error(`${recount.failed.length} company(ies) failed the recount`), {
        tenantsFailed: recount.failed.map((failure) => failure.tenantId),
      })
      return NextResponse.json(
        {
          success: false,
          message: 'Storage calculation failed for some companies',
          tenantsUpdated: recount.recounted.length,
          tenantsFailed: recount.failed.length,
          failed: recount.failed,
          calculatedAt: new Date().toISOString(),
        },
        { status: 500 },
      )
    }

    // Get summary
    const summary = await db.execute(sql`
      SELECT
        COUNT(*) as tenant_count,
        SUM(storage_bytes) as total_bytes,
        AVG(storage_bytes) as avg_bytes,
        MAX(storage_bytes) as max_bytes
      FROM tenant_usage
    `)
    const summaryRows = summary.rows as Record<string, unknown>[]

    // Clear all in-memory storage caches so next quota check reads fresh data
    invalidateAllStorageCache()

    return NextResponse.json({
      success: true,
      message: 'Storage calculation completed',
      tenantsUpdated: recount.recounted.length,
      tenantsFailed: recount.failed.length,
      failed: [],
      summary: summaryRows[0] || null,
      calculatedAt: new Date().toISOString(),
    })
  } catch (error) {
    logError('api/cron/calculate-storage', error)
    return NextResponse.json(
      { error: 'Failed to calculate storage' },
      { status: 500 }
    )
  }
}

// GET - Check last calculation time (requires CRON_SECRET)
export async function GET(request: NextRequest) {
  try {
    if (!isValidCronAuthorization(request.headers.get('authorization'))) {
      return NextResponse.json(
        { error: 'Unauthorized. Provide valid CRON_SECRET.' },
        { status: 401 }
      )
    }

    const result = await db.execute(sql`
      SELECT
        COUNT(*) as tenant_count,
        SUM(storage_bytes) as total_bytes,
        MIN(updated_at) as oldest_update,
        MAX(updated_at) as newest_update
      FROM tenant_usage
    `)
    const rows = result.rows as Record<string, unknown>[]

    return NextResponse.json({
      summary: rows[0] || null,
    })
  } catch (error) {
    logError('api/cron/calculate-storage', error)
    return NextResponse.json(
      { error: 'Failed to fetch storage stats' },
      { status: 500 }
    )
  }
}
