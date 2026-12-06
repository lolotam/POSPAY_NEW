import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { withoutTenant } from '@/lib/db/tenant-context'
import { idempotencyKeys } from '@/lib/db/schema'
import { logError } from '@/lib/ai/error-logger'
import { isValidCronAuthorization } from '@/lib/security/internal-secret'

// POST /api/cron/cleanup-idempotency-keys
// Deletes the idempotency keys of finished writes that are older than 7 days (runs via cron).
// The keys of a week ago can no longer be replayed by a POS retry, so they are only noise.
// The delete runs on the privileged login: the tenant role may not delete rows, and the table
// carries the row level security of the tenants.

export async function POST(request: NextRequest) {
  try {
    // Verify cron secret before any database access
    if (!isValidCronAuthorization(request.headers.get('authorization'))) {
      return NextResponse.json(
        { error: 'Unauthorized. Provide valid CRON_SECRET.' },
        { status: 401 }
      )
    }

    const deleted = await withoutTenant(async (db) =>
      db
        .delete(idempotencyKeys)
        .where(sql`${idempotencyKeys.createdAt} < now() - interval '7 days'`)
        .returning({ key: idempotencyKeys.key })
    )

    const deletedCount = deleted.length

    console.log(`[Cron] Cleaned up ${deletedCount} idempotency keys older than 7 days`)

    return NextResponse.json({
      success: true,
      deletedCount,
      cleanedAt: new Date().toISOString(),
    })
  } catch (error) {
    logError('api/cron/cleanup-idempotency-keys', error)
    return NextResponse.json(
      { error: 'Failed to clean up idempotency keys' },
      { status: 500 }
    )
  }
}
