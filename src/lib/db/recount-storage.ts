/**
 * The recount of the storage of every company (station 4.13, P2-4).
 *
 * The recount walks the companies one at a time, and every company is
 * recounted in its OWN short transaction:
 *
 *   - the recount of one company never holds the counter of another one, so
 *     an upload of one company never waits for the recount of another one;
 *   - the sum that is written is the sum of the state of the company after
 *     the upload that held its counter (the lock of the counter is taken
 *     inside `update_tenant_storage`, before the sum is read).
 *
 * A company that fails is written down (logError) and the walk goes on: the
 * failure of one company never stops the recount of the others.
 *
 * The global function `update_all_tenant_storage()` of the platform is NOT
 * called here: it rewrites the counters of every company in ONE statement,
 * and it holds every counter of the platform while it does so.
 */

import { sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import type { TenantDb } from './tenant-context'

/** What the recount of the storage did. */
export interface TenantStorageRecount {
  /** The companies whose counter was rewritten, in the order of the walk. */
  recounted: string[]
  /** The companies whose recount failed, with the reason of the failure. */
  failed: Array<{ tenantId: string; message: string }>
}

/**
 * Recounts the storage of every company, one company at a time.
 *
 * The identifiers of the companies are read in a stable order, and every
 * company is recounted in its own transaction. A company that fails is
 * written down and the walk goes on.
 *
 * @param db - The privileged connection of the platform
 * @returns The companies that were recounted and the ones that failed
 */
export async function recountAllTenantStorage(db: TenantDb): Promise<TenantStorageRecount> {
  // The companies that hold a counter, in a stable order: two recounts never
  // walk the companies in a different order.
  const rows = await db.execute(
    sql`SELECT tenant_id FROM public.tenant_usage ORDER BY tenant_id ASC`,
  )
  const tenantIds = (rows.rows as Array<{ tenant_id: string }>).map((row) => row.tenant_id)

  const recounted: string[] = []
  const failed: Array<{ tenantId: string; message: string }> = []

  for (const tenantId of tenantIds) {
    try {
      // Every company is recounted in its OWN transaction: the transaction of
      // a company never holds the counter of another one.
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT public.update_tenant_storage(${tenantId})`)
      })
      recounted.push(tenantId)
    } catch (error) {
      // A company that fails never stops the walk: the failure is written
      // down, and the other companies are recounted.
      const message = error instanceof Error ? error.message : String(error)
      failed.push({ tenantId, message })
      logError('db/recount-storage', error, { tenantId })
    }
  }

  return { recounted, failed }
}
