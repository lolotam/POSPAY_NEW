/**
 * The scheduler of the expiry of the staff file (station 4.13, T055).
 *
 * The scheduler walks the companies one at a time, inside the tenant context
 * of each one of them, and it never reads the documents or the recipients of
 * another company. The rules of the run (data-model.md section 10):
 *
 *   - the request is authenticated BEFORE any work;
 *   - the companies are enumerated in ascending order, and every one of them
 *     is visited in its OWN tenant context;
 *   - the documents of a company are read in ascending id order, in pages of
 *     at most 500 rows, and every page is one transaction of its own;
 *   - the position of the last COMMITTED page is persisted, and the next run
 *     continues from it;
 *   - a company that fails keeps its own retry position, and the run goes on
 *     with the companies that follow it;
 *   - the scan of the objects of the reserved namespace has its own
 *     continuation, and it is bounded to one page of 500 objects;
 *   - the answer carries counters only: no company, no person, no key.
 *
 * The dependencies of the run are injected, so the rules can be proven
 * without a database and without a network.
 */

import { and, asc, eq, gte, gt, sql } from 'drizzle-orm'
import { staffDocuments, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { evaluateRemindersForDocument } from './reminders'
import { formatCivilDate, tenantLocalDate, usableTimeZone } from './expiry'
import type { ReconciliationResult } from './cleanup'

/** The reserved record of the progress of the evaluation. */
export const STAFF_EXPIRY_CURSOR_KEY = 'staff_documents.expiry.cursor'

/**
 * The ONE statement that writes the progress of the evaluation.
 *
 * Station 4.13, P3-3: the order of the positions is EXPLICIT. A position
 * that names no document (the page of a company was empty) is the position
 * BEFORE the first document of that company, and not an unknown position:
 * the comparison of PostgreSQL between a document and NULL answers NULL,
 * and the update of the row was then skipped, so the page that was
 * committed was never written and the run served it again.
 *
 * The empty document is therefore read as the empty text, and the empty text
 * is smaller than every identifier.
 */
export const EXPIRY_CURSOR_UPSERT_SQL = `INSERT INTO public.system_settings (key, value)
  VALUES ($1, $2::jsonb)
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = now()
  WHERE (system_settings.value->>'sweepStartedAt')::timestamptz
          <= (EXCLUDED.value->>'sweepStartedAt')::timestamptz
    AND (
      COALESCE(EXCLUDED.value->>'lastTenantId', '') = ''
      OR COALESCE(system_settings.value->>'lastTenantId', '') = ''
      OR (COALESCE(EXCLUDED.value->>'lastTenantId', ''), COALESCE(EXCLUDED.value->>'lastDocumentId', ''))
         >= (COALESCE(system_settings.value->>'lastTenantId', ''), COALESCE(system_settings.value->>'lastDocumentId', ''))
    )`

/** The reserved record of the progress of the reconciliation. */
export const STAFF_CLEANUP_CURSOR_KEY = 'staff_documents.cleanup.cursor'

/** The largest number of documents of one page. */
export const STAFF_DOCUMENT_BATCH_SIZE = 500

/** The largest number of pages of one run. */
export const STAFF_DOCUMENT_MAX_BATCHES_PER_RUN = 20

/** The canonical form of an identifier. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The progress of the evaluation. */
export interface ExpiryCursor {
  version: 1
  /** The company of the last committed position. */
  lastTenantId: string | null
  /** The document of the last committed position. */
  lastDocumentId: string | null
  /** The instant the sweep started. */
  sweepStartedAt: string
  /** The companies that failed, with their own position. */
  retryTenants: Array<{ tenantId: string; lastDocumentId: string | null }>
}

/** The progress of the reconciliation. */
export interface CleanupCursor {
  version: 1
  /** The continuation of the provider, or null at the start of the scan. */
  continuationToken: string | null
  /** The instant the sweep started. */
  sweepStartedAt: string
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

/**
 * Reads the progress of the evaluation, and refuses a record that is not the
 * shape the scheduler writes.
 *
 * @param value - The stored record
 */
export function parseExpiryCursor(value: unknown): ExpiryCursor | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>

  if (record.version !== 1) return null
  if (!isInstant(record.sweepStartedAt)) return null

  if (record.lastTenantId !== null && !isUuid(record.lastTenantId)) return null
  if (record.lastDocumentId !== null && !isUuid(record.lastDocumentId)) return null

  if (!Array.isArray(record.retryTenants)) return null

  const retryTenants: Array<{ tenantId: string; lastDocumentId: string | null }> = []
  for (const entry of record.retryTenants) {
    if (typeof entry !== 'object' || entry === null) return null
    const position = entry as Record<string, unknown>
    if (!isUuid(position.tenantId)) return null
    if (position.lastDocumentId !== null && !isUuid(position.lastDocumentId)) return null
    if (retryTenants.some((known) => known.tenantId === position.tenantId)) return null
    retryTenants.push({
      tenantId: position.tenantId,
      lastDocumentId: (position.lastDocumentId as string | null) ?? null,
    })
  }

  return {
    version: 1,
    lastTenantId: (record.lastTenantId as string | null) ?? null,
    lastDocumentId: (record.lastDocumentId as string | null) ?? null,
    sweepStartedAt: record.sweepStartedAt,
    retryTenants,
  }
}

/**
 * Reads the progress of the reconciliation.
 *
 * @param value - The stored record
 */
export function parseCleanupCursor(value: unknown): CleanupCursor | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>

  if (record.version !== 1) return null
  if (!isInstant(record.sweepStartedAt)) return null
  if (record.continuationToken !== null && typeof record.continuationToken !== 'string') {
    return null
  }

  return {
    version: 1,
    continuationToken: (record.continuationToken as string | null) ?? null,
    sweepStartedAt: record.sweepStartedAt,
  }
}

/**
 * The newer of two positions of the sweep.
 *
 * A writer that is late never moves the progress of the sweep that runs now:
 * a sweep that started earlier is stale, a position that is behind the
 * position that is persisted is behind, and the end of a sweep (a position of
 * nothing) always starts the next scan again.
 *
 * @param current - The position that is persisted
 * @param next - The position of the writer
 */
export function newerExpiryCursor(
  current: ExpiryCursor | null,
  next: ExpiryCursor,
): ExpiryCursor {
  if (!current) return next

  if (Date.parse(current.sweepStartedAt) > Date.parse(next.sweepStartedAt)) return current

  // The sweep completed: the next scan starts again from the first company.
  if (next.lastTenantId === null) return next
  if (current.lastTenantId === null) return current

  const currentKey = `${current.lastTenantId}|${current.lastDocumentId ?? ''}`
  const nextKey = `${next.lastTenantId}|${next.lastDocumentId ?? ''}`

  return nextKey >= currentKey ? next : current
}

/**
 * What the run needs from the outside.
 */
export interface SchedulerPorts {
  /** The identifiers of the companies, in ascending order. */
  listTenantIds(): Promise<string[]>
  /** Runs one callback inside the tenant context of ONE company. */
  withTenant<T>(tenantId: string, callback: (tx: TenantDb) => Promise<T>): Promise<T>
  /** Reads a reserved record of progress. */
  readCheckpoint(key: string): Promise<unknown>
  /** Writes a reserved record of progress. */
  writeCheckpoint(key: string, value: unknown): Promise<void>
  /** Tries to become the owner of the run. */
  tryAcquireCoordination(): Promise<boolean>
  /** Gives the ownership of the run back. */
  releaseCoordination(): Promise<void>
  /** The instant of the run. */
  now(): Date
  /** Refreshes the inbox of one account after the commit. */
  broadcastAccount?(accountId: string, notificationId: string): void
  /** Runs one bounded page of the reconciliation of the objects. */
  reconcileObjects?(continuationToken: string | null): Promise<ReconciliationResult>
}

/** What the run did. */
export interface StaffDocumentExpirySweepResult {
  /** True when the run completed its work. */
  success: boolean
  /** The companies the run evaluated. */
  tenantsEvaluated: number
  /** The companies the run skipped. */
  tenantsSkipped: number
  /** The companies the run could not evaluate. */
  tenantsFailed: number
  /** The documents the run evaluated. */
  documentsEvaluated: number
  /** The pages the run committed. */
  batchesCommitted: number
  /** The inbox records the run published. */
  notificationsCreated: number
  /** The claims the run found already delivered. */
  duplicateClaimsSkipped: number
  /** The objects the reconciliation removed. */
  objectsDeleted: number
  /** The objects the reconciliation could not remove. */
  cleanupPending: number
  /** True when the work of the run is not finished. */
  hasMore: boolean
}

/** What one page of one company did. */
interface BatchOutcome {
  /** The company is not available for the station. */
  skipped: boolean
  /** The number of documents of the page. */
  documents: number
  /** The document of the last committed position. */
  lastDocumentId: string | null
  /** The inbox records the page published. */
  notifications: number
  /** The claims the page found already delivered. */
  duplicates: number
  /** The accounts to refresh after the commit. */
  published: Array<{ accountId: string; notificationId: string }>
}

function emptyCounters(): Omit<StaffDocumentExpirySweepResult, 'success' | 'hasMore'> {
  return {
    tenantsEvaluated: 0,
    tenantsSkipped: 0,
    tenantsFailed: 0,
    documentsEvaluated: 0,
    batchesCommitted: 0,
    notificationsCreated: 0,
    duplicateClaimsSkipped: 0,
    objectsDeleted: 0,
    cleanupPending: 0,
  }
}

/**
 * Runs one page of one company, inside the tenant context of that company.
 */
async function runBatch(
  ports: SchedulerPorts,
  tenantId: string,
  afterDocumentId: string | null,
  now: Date,
): Promise<BatchOutcome> {
  return ports.withTenant(tenantId, async (tx) => {
    const [company] = await tx
      .select({
        businessType: tenants.businessType,
        status: tenants.status,
        timezone: tenants.timezone,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)

    if (!company || company.businessType !== 'salon' || company.status !== 'active') {
      return {
        skipped: true,
        documents: 0,
        lastDocumentId: null,
        notifications: 0,
        duplicates: 0,
        published: [],
      }
    }

    // Station 4.13, P2-5: the order of the locks of the evaluation is the
    // order of the erasure of a company: the row of the company FIRST, the
    // row of the revision after it. The erasure takes the row of the
    // company FOR UPDATE before it touches the rows of the staff file, and
    // the publication of a reminder takes a KEY SHARE lock on the row of the
    // company: one order on the two sides is the only way they never cancel
    // each other.
    await tx.execute(
      sql`SELECT id FROM public.tenants WHERE id = ${tenantId} FOR KEY SHARE`,
    )

    const today = tenantLocalDate(usableTimeZone(company.timezone), now)

    const conditions = [
      eq(staffDocuments.tenantId, tenantId),
      gte(staffDocuments.expiresOn, formatCivilDate(today)),
    ]
    if (afterDocumentId) {
      conditions.push(gt(staffDocuments.id, afterDocumentId))
    }

    const rows = await tx
      .select({
        id: staffDocuments.id,
        userId: staffDocuments.userId,
        expiresOn: staffDocuments.expiresOn,
      })
      .from(staffDocuments)
      .where(and(...conditions))
      .orderBy(asc(staffDocuments.id))
      .limit(STAFF_DOCUMENT_BATCH_SIZE)

    let notifications = 0
    let duplicates = 0
    const published: Array<{ accountId: string; notificationId: string }> = []

    for (const row of rows) {
      // Station 4.13, P2-7: the revision is locked and read again under the
      // lock. A revision that was replaced or removed in between is not
      // evaluated, and the day of the company is recomputed for the moment
      // of the evaluation: a run that crosses midnight never publishes a
      // reminder of the day that is over.
      const [current] = await tx
        .select({
          id: staffDocuments.id,
          userId: staffDocuments.userId,
          expiresOn: staffDocuments.expiresOn,
        })
        .from(staffDocuments)
        .where(
          and(
            eq(staffDocuments.tenantId, tenantId),
            eq(staffDocuments.id, row.id),
          ),
        )
        .for('no key update')

      if (!current) continue

      const documentToday = tenantLocalDate(
        usableTimeZone(company.timezone),
        ports.now(),
      )

      const evaluation = await evaluateRemindersForDocument(
        tx,
        {
          id: current.id,
          tenantId,
          userId: current.userId,
          expiresOn: String(current.expiresOn),
        },
        documentToday,
        // Station 4.13, P2-6: the claim reads the day again, with the clock
        // of the run.
        { now: () => ports.now() },
      )

      notifications += evaluation.claimsCreated
      duplicates += evaluation.claimsSkipped

      // Station 4.13, P2-11: the pair is the answer of the interface: every
      // account is told about the inbox records it received, and about no
      // other.
      for (const pair of evaluation.published) {
        published.push(pair)
      }
    }

    return {
      skipped: false,
      documents: rows.length,
      lastDocumentId: rows.length > 0 ? rows[rows.length - 1].id : afterDocumentId,
      notifications,
      duplicates,
      published,
    }
  })
}

/**
 * Runs the evaluation of the expiry of the staff file.
 *
 * @param ports - What the run needs from the outside
 * @param options - The budget of the run
 * @returns What the run did
 */
export async function runStaffDocumentExpirySweep(
  ports: SchedulerPorts,
  options: { maxBatches?: number } = {},
): Promise<StaffDocumentExpirySweepResult> {
  const maxBatches = Math.max(1, options.maxBatches ?? STAFF_DOCUMENT_MAX_BATCHES_PER_RUN)
  const now = ports.now()
  const counters = emptyCounters()

  // The ownership of the run: two runs that overlap never write one another's
  // progress, and the run that does not own the work reports it as unfinished.
  const owned = await ports.tryAcquireCoordination()
  if (!owned) {
    return { success: false, ...counters, hasMore: true }
  }

  try {
    const stored = await ports.readCheckpoint(STAFF_EXPIRY_CURSOR_KEY)
    const cursor: ExpiryCursor = parseExpiryCursor(stored) ?? {
      version: 1,
      lastTenantId: null,
      lastDocumentId: null,
      sweepStartedAt: now.toISOString(),
      retryTenants: [],
    }

    const retryTenants = [...cursor.retryTenants]
    let hasMore = false
    let tenantsComplete = false
    let batches = 0

    // The companies are counted ONCE each, whatever the number of the pages
    // of the company and whatever the number of the attempts it had.
    const evaluatedTenants = new Set<string>()
    const skippedTenants = new Set<string>()
    const failedTenants = new Set<string>()

    /** The companies that are still waiting for a second chance. */
    const persist = async () => {
      await ports.writeCheckpoint(STAFF_EXPIRY_CURSOR_KEY, {
        version: 1,
        lastTenantId: cursor.lastTenantId,
        lastDocumentId: cursor.lastDocumentId,
        sweepStartedAt: cursor.sweepStartedAt,
        retryTenants,
      })
    }

    /**
     * Walks the pages of one company.
     */
    const visitTenant = async (
      tenantId: string,
      startAfter: string | null,
      isRetry: boolean,
    ): Promise<'done' | 'failed' | 'budget'> => {
      let position = startAfter
      let counted = false

      while (batches < maxBatches) {
        let outcome: BatchOutcome
        try {
          outcome = await runBatch(ports, tenantId, position, now)
        } catch {
          // The failure of one company never stops the run: the company keeps
          // its own position and the run goes on with the companies that
          // follow it.
          failedTenants.add(tenantId)
          const index = retryTenants.findIndex((entry) => entry.tenantId === tenantId)
          const retry = { tenantId, lastDocumentId: position }
          if (index >= 0) {
            retryTenants[index] = retry
          } else if (!isRetry) {
            retryTenants.push(retry)
          }
          await persist()
          return 'failed'
        }

        if (outcome.skipped) {
          skippedTenants.add(tenantId)
          await persist()
          return 'done'
        }

        batches += 1
        counters.batchesCommitted += 1
        if (!counted) {
          evaluatedTenants.add(tenantId)
          counted = true
        }
        counters.documentsEvaluated += outcome.documents
        counters.notificationsCreated += outcome.notifications
        counters.duplicateClaimsSkipped += outcome.duplicates

        position = outcome.lastDocumentId ?? position

        // The refresh of the inbox happens AFTER the commit of the page.
        for (const entry of outcome.published) {
          ports.broadcastAccount?.(entry.accountId, entry.notificationId)
        }

        if (!isRetry) {
          cursor.lastTenantId = tenantId
          cursor.lastDocumentId = position
        } else {
          // Station 4.13, P2-9: the position of the retry is written after
          // EVERY page: a company that keeps pages keeps its own position,
          // and the next run continues where this one stopped.
          const index = retryTenants.findIndex((entry) => entry.tenantId === tenantId)
          const retry = { tenantId, lastDocumentId: position }
          if (index >= 0) retryTenants[index] = retry
          else retryTenants.push(retry)
        }
        await persist()

        // The company is done when its page was not full. The retry of a
        // company is removed when the company is DONE: a company that still
        // has pages keeps its position for the next run.
        if (outcome.documents < STAFF_DOCUMENT_BATCH_SIZE) {
          if (isRetry) {
            const index = retryTenants.findIndex((entry) => entry.tenantId === tenantId)
            if (index >= 0) retryTenants.splice(index, 1)
          }
          return 'done'
        }
      }

      return 'budget'
    }

    // 1. the companies that failed in an earlier run
    for (const retry of [...retryTenants]) {
      const status = await visitTenant(retry.tenantId, retry.lastDocumentId, true)
      if (status === 'failed') continue
      if (status === 'budget') {
        hasMore = true
        break
      }
    }

    // 2. the ordered scan of the companies
    if (!hasMore) {
      const tenantIds = await ports.listTenantIds()

      for (const tenantId of tenantIds) {
        if (cursor.lastTenantId && tenantId < cursor.lastTenantId) continue

        const startAfter = cursor.lastTenantId === tenantId ? cursor.lastDocumentId : null
        const status = await visitTenant(tenantId, startAfter, false)

        if (status === 'failed') continue
        if (status === 'budget') {
          hasMore = true
          break
        }
      }

      // Station 4.13, P2-8: the scan of the companies is complete when the
      // budget of the run was not exhausted. The continuation of the
      // reconciliation of the objects is a different work: it never keeps
      // the pointer of the reminders from starting again.
      if (!hasMore) tenantsComplete = true
    }

    // 3. the scan of the objects of the reserved namespace, with its own
    //    continuation and its own bounded page.
    if (ports.reconcileObjects) {
      const cleanupStored = await ports.readCheckpoint(STAFF_CLEANUP_CURSOR_KEY)
      const cleanup: CleanupCursor = parseCleanupCursor(cleanupStored) ?? {
        version: 1,
        continuationToken: null,
        sweepStartedAt: now.toISOString(),
      }

      const reconciliation = await ports.reconcileObjects(cleanup.continuationToken)

      counters.objectsDeleted += reconciliation.removed
      counters.cleanupPending += reconciliation.failed

      // Station 4.13, P2-8: an object whose check of the references FAILED is
      // work that is still waiting: the run is not complete, and the next
      // run tries again.
      if (counters.cleanupPending > 0) hasMore = true

      // Station 4.13, P2-8 (decision of the platform lead, 2026-12-14): the
      // retry of a failed check of the references is DURABLE. The
      // continuation of the scan does not move past a page that carried a
      // failure: the next sweep reads the same page again, and the object
      // whose check failed is tried again with it.
      const nextContinuationToken = reconciliation.failed > 0
        ? cleanup.continuationToken
        : reconciliation.nextContinuationToken

      await ports.writeCheckpoint(STAFF_CLEANUP_CURSOR_KEY, {
        version: 1,
        continuationToken: nextContinuationToken,
        sweepStartedAt: cleanup.sweepStartedAt,
      })

      if (nextContinuationToken) hasMore = true
    }

    // 4. the scan of the companies starts again after a complete sweep.
    //    Station 4.13, P2-8: the pointer of the reminders is reset when the
    //    scan of the companies is complete, whatever the continuation of the
    //    reconciliation of the objects is.
    if (tenantsComplete) {
      cursor.lastTenantId = null
      cursor.lastDocumentId = null
    }
    await persist()

    counters.tenantsEvaluated = evaluatedTenants.size
    counters.tenantsSkipped = skippedTenants.size
    counters.tenantsFailed = failedTenants.size

    // Station 4.13, P2-9: the run is complete only when no work is left:
    // no company failed, no object of the reconciliation is pending, and the
    // scan of the companies is complete.
    const complete = !hasMore && failedTenants.size === 0 && counters.cleanupPending === 0

    return { success: complete, ...counters, hasMore }
  } finally {
    await ports.releaseCoordination()
  }
}
