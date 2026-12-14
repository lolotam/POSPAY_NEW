import { asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getSharedPool } from '@/lib/db/pool'
import { systemSettings, tenants } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import { withTenant } from '@/lib/db/tenant-context'
import { isPlanPastGrace } from '@/lib/billing/plan-expiry'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { reconcileStaffDocumentObjects, staffObjectOwner } from './cleanup'
import { EXPIRY_CURSOR_UPSERT_SQL } from './scheduler'
import type { SchedulerPorts } from './scheduler'
import { listStaffDocumentObjects, staffDocumentInternalLocator } from './storage'
import { withStaffDocumentObjectLock } from './object-lock'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

/** The advisory lock of the run: two runs never overlap. */
const COORDINATION_LOCK_KEY = 4_130_001

/** The connection that holds the ownership of the run. */
let coordinationClient: { release: () => void; query: (text: string, values?: unknown[]) => Promise<unknown> } | null = null

/**
 * True when the periodic cleanup of the namespace may touch the objects of
 * this company.
 *
 * Station 4.13, P1 (Codex, round 4): the periodic cleanup removes the
 * objects that no row names any more, and it may ONLY touch the objects of
 * a company that EXISTS and is ACTIVE:
 *
 *   - the erasure of a company with the keep-files path leaves its files in
 *     the bucket ON PURPOSE, and the cleanup may not take them back;
 *   - a company that is suspended, cancelled or locked, and a company whose
 *     plan ran out, KEEP their files: that is the decision of the owner.
 *
 * The absence of the row of the company is never a proof that its files are
 * garbage: a company that does not exist any more is RETAINED as well.
 *
 * @param tenantId - The company that owns the object
 */
async function mayCleanupCompany(tenantId: string): Promise<boolean> {
  const [company] = await db
    .select({ status: tenants.status, planExpiresAt: tenants.planExpiresAt })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  if (!company) return false
  if (company.status !== 'active') return false
  if (isPlanPastGrace(company.planExpiresAt, new Date())) return false
  return true
}

/**
 * Builds the ports of the run for the application.
 */
export function createSchedulerPorts(): SchedulerPorts {
  return {
    listTenantIds: async () => {
      const rows = await db.select({ id: tenants.id }).from(tenants).orderBy(asc(tenants.id))
      return rows.map((row) => row.id)
    },

    withTenant: <T>(tenantId: string, callback: (tx: never) => Promise<T>): Promise<T> =>
      withTenant(
        systemTenant(tenantId, 'the scheduler of the expiry of the staff file'),
        callback as never,
      ),

    readCheckpoint: async (key: string) => {
      const [row] = await db
        .select({ value: systemSettings.value })
        .from(systemSettings)
        .where(eq(systemSettings.key, key))
        .limit(1)
      return row?.value ?? null
    },

    writeCheckpoint: async (key: string, value: unknown) => {
      // The record of the progress is written by ONE statement, so two
      // writers that overlap never lose the progress of the sweep that runs
      // now: a stale sweep and a position that is behind never win.
      //
      // Station 4.13, P3-3: the statement is the one of the module of the
      // scheduler, and the order of the positions is explicit in it: a
      // position that names no document is the position before the first
      // document of its company, and not an unknown position.
      await getSharedPool().query(EXPIRY_CURSOR_UPSERT_SQL, [
        key,
        JSON.stringify(value),
      ])
    },

    tryAcquireCoordination: async () => {
      const client = await getSharedPool().connect()
      const result = (await client.query('SELECT pg_try_advisory_lock($1) AS locked', [
        COORDINATION_LOCK_KEY,
      ])) as { rows: Array<{ locked: boolean }> }

      if (!result.rows[0]?.locked) {
        client.release()
        return false
      }

      coordinationClient = client
      return true
    },

    releaseCoordination: async () => {
      if (!coordinationClient) return
      try {
        await coordinationClient.query('SELECT pg_advisory_unlock($1)', [COORDINATION_LOCK_KEY])
      } finally {
        coordinationClient.release()
        coordinationClient = null
      }
    },

    now: () => new Date(),

    broadcastAccount: (accountId: string, notificationId: string) => {
      broadcastAccountChange(accountId, 'account-notification', 'created', notificationId)
    },

    reconcileObjects: async (continuationToken: string | null) =>
      reconcileStaffDocumentObjects(
        {
          listObjects: listStaffDocumentObjects,
          // Station 4.13, P2-1: the sweep removes an object through the
          // SHARED lifecycle of the platform: the scan of the references
          // reads every column of the company that can hold the key, and the
          // company of the request is the company the key names.
          removeIfUnreferenced: async (key: string) => {
            const owner = staffObjectOwner(key)
            if (!owner) return 'failed'

            // Station 4.13, P1: the objects of a company that does not exist,
            // or that is not active any more, are KEPT. The cleanup of the
            // namespace never takes back what the erasure of a company left
            // on purpose, and it never touches the files of a company that
            // the owner decided to keep.
            if (!(await mayCleanupCompany(owner.tenantId))) return 'retained'

            const outcome = await deleteObjectIfUnreferenced(
              owner.tenantId,
              staffDocumentInternalLocator(key),
              '',
              'staff_documents.sweep',
              // The station owns the reserved namespace: it removes the
              // objects of the namespace, and no other path does.
              { allowReservedKeySpace: true },
            )
            if (outcome.deleted) return 'removed'
            // Station 4.13, P2-8: a scan of the references that FAILED is
            // not a proof that the object is unreferenced. The outcome is
            // failed, and the object stays eligible for the next sweep.
            if (outcome.failed) return 'failed'
            if (outcome.kept) return 'referenced'
            return 'failed'
          },
          // The lock of the key is held through the check of the references
          // and through the removal of the object.
          withKeyLock: (key, work) => withStaffDocumentObjectLock(key, work),
        },
        { continuationToken: continuationToken ?? undefined },
      ),
  }
}
