/**
 * The staff file of a salon (station 4.13, T031).
 *
 * The domain of the station lives here: the selection of the staff, the file
 * of a member of the staff, the filing of a document, its replacement, its
 * removal and the read of its content.
 *
 * The rules that the module follows:
 *
 *   - the records of the file belong to ONE company and to ONE member of the
 *     staff of that company: every read carries the tenant of the request
 *     and the member of the staff, and nothing else;
 *   - a filing and a replacement LOCK the row of the member of the staff
 *     and the current slot, so two people cannot file two revisions of the
 *     same type at the same time;
 *   - the bytes that the file retains are counted against the quota of the
 *     company BEFORE the bytes are stored, and the counter of the company is
 *     read inside the transaction;
 *   - a failure leaves the previous revision, its bytes, its reminders and
 *     its charge exactly as they were.
 */

import { randomUUID } from 'node:crypto'
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm'
import { staffDocumentReminders, staffDocuments, tenantUsage, tenants, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { getFileStorageCapBytes } from '@/lib/billing/plan'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { writeStaffDocumentAudit } from './audit'
import {
  isStaffDocumentKey,
  readStaffDocumentObject,
  staffDocumentKeyTenantId,
} from './storage'
import { daysRemaining, documentStatus, formatCivilDate, tenantLocalDate, usableTimeZone } from './expiry'
import { evaluateRemindersForDocument, type ReminderNotificationPair } from './reminders'
import { releaseStaffDocumentFiles, type StaffDocumentReleaseAuthorizer } from './release'
import { StaffDocumentError } from './errors'
import { staffDocumentObjectKey } from './storage'
import {
  STAFF_DOCUMENT_FILENAME_BASE,
  STAFF_DOCUMENT_MAX_BYTES,
  STAFF_DOCUMENT_TYPES,
  type StaffDocumentProjection,
  type StaffDocumentSlot,
  type StaffDocumentTypeValue,
  type StaffFileProjection,
  type StaffSelectionRow,
} from './types'

/**
 * A refusal of the domain, with the stable code of the contract.
 *
 * The class lives in its own module, and it is re-exported here so that the
 * callers of the domain keep one import.
 */
export { StaffDocumentError }

/** What a filing or a replacement needs. */
export interface StaffDocumentFiling {
  /** The company of the document. */
  tenantId: string
  /** The person who files. */
  actorUserId: string
  /** The member of the staff whose file is filed. */
  userId: string
  /** The type of the document. */
  documentType: StaffDocumentTypeValue
  /** The day of the expiry. */
  expiresOn: string
  /** The key of the private object that was written. */
  objectKey: string
  /** The identity of the revision, when the caller already knows it. */
  revisionId?: string
  /** The detected content type of the bytes. */
  mimeType: string
  /** The canonical extension of the bytes. */
  extension: string
  /** The number of bytes of the object. */
  fileSize: number
  /** The revision the caller expects to replace, for a replacement. */
  expectedDocumentId?: string | null
  /** The instant of the request. */
  now: Date
  /**
   * The clock of the request, read after the locks of the transaction.
   *
   * A filing that waits for the lock of the company decides on the day of
   * the company at that moment.
   */
  clockNow?: () => Date
  /**
   * The authorizer of the rows of the general files that the replacement
   * releases: the screen of the company and the fresh permission of the
   * station.
   */
  authorizeFiles?: StaffDocumentReleaseAuthorizer
}

/** What a filing or a replacement answers. */
export interface StaffDocumentFilingResult {
  /** The operation that happened. */
  operation: 'created' | 'replaced'
  /** The revision that is now the current one. */
  document: StaffDocumentProjection
  /** The state of the slot. */
  status: ReturnType<typeof documentStatus>
  /** The revision that was replaced, for a replacement. */
  previousDocumentId: string | null
  /**
   * The key of the stored file of the revision that was replaced.
   *
   * The file is removed AFTER the commit, through the single seam of the
   * station (src/lib/staff-documents/release.ts).
   */
  supersededObjectKey: string | null
  /**
   * The locators of the rows that the guarded release gave back.
   *
   * They are removed AFTER the commit, through the same seam.
   */
  supersededLocators: string[]
  /** The reminders that were published during the filing. */
  remindersPublished: number
  /**
   * The inbox records that the filing published.
   *
   * Every pair names the account and the record of that account: an
   * account is never told about the record of another account.
   */
  publishedNotifications: ReminderNotificationPair[]
  /**
   * The inbox records that the filing erased.
   *
   * They are the records of the claims of the revision that goes away.
   */
  removedNotifications: ReminderNotificationPair[]
}

/**
 * Escapes the wildcards of a search, so a search never reaches the database
 * as a pattern that the caller did not ask for.
 */
function escapeLikePattern(value: string): string {
  return value.replace(/[%_]/g, (char) => '\\' + char)
}

/**
 * The selection of the members of the staff of the company.
 *
 * The selection never carries the mail, the telephone, the salary or any
 * other private data of the person: it carries the identity, the name and
 * the state of the member of the staff, and nothing else.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param options - The search, the state and the page of the selection
 */
export async function listStaffMembers(
  db: TenantDb,
  tenantId: string,
  options: { search: string; status: 'active' | 'inactive' | 'all'; page: number; pageSize: number },
): Promise<{ rows: StaffSelectionRow[]; total: number }> {
  const conditions = [eq(users.tenantId, tenantId)]

  if (options.status === 'active') conditions.push(eq(users.isActive, true))
  if (options.status === 'inactive') conditions.push(eq(users.isActive, false))

  if (options.search) {
    const pattern = `%${escapeLikePattern(options.search)}%`
    conditions.push(or(ilike(users.fullName, pattern), ilike(users.email, pattern))!)
  }

  const where = and(...conditions)

  const rows = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      isActive: users.isActive,
    })
    .from(users)
    .where(where)
    .orderBy(asc(users.fullName), asc(users.id))
    .limit(options.pageSize)
    .offset((options.page - 1) * options.pageSize)

  const [counter] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(where)

  return {
    rows: rows.map((row) => ({
      userId: row.userId,
      fullName: row.fullName,
      isActive: row.isActive,
    })),
    total: Number(counter?.count ?? 0),
  }
}

/**
 * The file of one member of the staff.
 *
 * The file always carries one slot per type of document, and a slot without a
 * document is a slot that is MISSING, not an absent one.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param userId - The member of the staff
 * @param now - The instant of the request
 * @returns The file, or null when the member of the staff does not exist
 */
export async function loadStaffFile(
  db: TenantDb,
  tenantId: string,
  userId: string,
  now: Date,
): Promise<StaffFileProjection | null> {
  const [member] = await db
    .select({ id: users.id, fullName: users.fullName, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .limit(1)

  if (!member) return null

  const [company] = await db
    .select({ timeZone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  const timeZone = usableTimeZone(company?.timeZone)
  const today = tenantLocalDate(timeZone, now)

  const documents = await db
    .select({
      id: staffDocuments.id,
      documentType: staffDocuments.documentType,
      expiresOn: staffDocuments.expiresOn,
      uploadedAt: staffDocuments.uploadedAt,
      mimeType: staffDocuments.mimeType,
      fileSize: staffDocuments.fileSize,
    })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, tenantId),
        eq(staffDocuments.userId, userId),
      ),
    )

  const slots: StaffDocumentSlot[] = STAFF_DOCUMENT_TYPES.map((documentType) => {
    const row = documents.find((document) => document.documentType === documentType)
    if (!row) return { documentType, status: 'missing', document: null }

    const remaining = daysRemaining(String(row.expiresOn), today)

    const document: StaffDocumentProjection = {
      id: row.id,
      expiresOn: String(row.expiresOn),
      uploadedAt: new Date(row.uploadedAt).toISOString(),
      mimeType: row.mimeType,
      fileSize: row.fileSize,
    }

    return {
      documentType,
      status: documentStatus(remaining ?? -1),
      document,
    }
  })

  return {
    staff: { userId: member.id, fullName: member.fullName, isActive: member.isActive },
    asOfDate: formatCivilDate(today),
    timeZone,
    documents: slots,
  }
}

/**
 * The current revision of one document, with its object.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param userId - The member of the staff
 * @param documentId - The revision
 */
export async function readCurrentDocument(
  db: TenantDb,
  tenantId: string,
  userId: string,
  documentId: string,
): Promise<{
  id: string
  documentType: StaffDocumentTypeValue
  expiresOn: string
  objectKey: string
  mimeType: string
  extension: string
  fileSize: number
} | null> {
  const [row] = await db
    .select({
      id: staffDocuments.id,
      documentType: staffDocuments.documentType,
      expiresOn: staffDocuments.expiresOn,
      objectKey: staffDocuments.objectKey,
      mimeType: staffDocuments.mimeType,
      extension: staffDocuments.extension,
      fileSize: staffDocuments.fileSize,
    })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, tenantId),
        eq(staffDocuments.userId, userId),
        eq(staffDocuments.id, documentId),
      ),
    )
    .limit(1)

  if (!row) return null

  return {
    id: row.id,
    documentType: row.documentType,
    expiresOn: String(row.expiresOn),
    objectKey: row.objectKey,
    mimeType: row.mimeType,
    extension: row.extension,
    fileSize: row.fileSize,
  }
}

/**
 * Locks the key of the object of a revision for the rest of the transaction.
 *
 * Station 4.13, P2-3 (decision of the platform lead, 2026-12-14): the lock
 * of the key of the object is an advisory lock of the TRANSACTION, and it is
 * taken INSIDE the transaction of the filing:
 *
 *   - it is released by the commit or the rollback of the filing, so the
 *     reconciliation of the namespace never removes the object of an upload
 *     that is running;
 *   - it is never held across a call to the network: a lock that is held
 *     while the bytes are stored holds a connection of the pool for the time
 *     of that call, and the transaction of the filing waits for a connection
 *     of its own. The pool of the platform runs out, and the sweep of the
 *     storage never runs.
 *
 * The key of the lock is the SAME one the reconciliation of the namespace
 * takes (src/lib/staff-documents/object-lock.ts): the two paths wait for
 * each other, and the key of an object is written once and never twice.
 *
 * @param db - The tenant transaction of the request
 * @param objectKey - The key of the object of the revision
 */
export async function lockStaffDocumentObject(
  db: TenantDb,
  objectKey: string,
): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${objectKey}, 0))`)
}

/**
 * Locks the storage of the company for the rest of the transaction.
 *
 * The counter of the bytes of the company is ONE row, and two filings that
 * run at the same time would both read it before the other one writes it: the
 * second one would accept a document that does not fit. The advisory lock of
 * the company makes the check of the quota and the write of the revision ONE
 * serialized step, and it is released by the commit of the transaction.
 *
 * The lock is an advisory lock of the company and not a row lock of the
 * counter: the counter of the platform is written by privileged functions and
 * by triggers that the application may not lock.
 *
 * Station 4.13, P2-4 (decision of the platform lead, 2026-12-14): the lock
 * of the company is the lock of the counter of the company, and the recount
 * of the platform takes the SAME lock before it reads the counter. The
 * filing waits for a recount that runs now, and a recount waits for a filing
 * that runs now: the sum that the filing reads is the sum of the state after
 * the other one, and the sum that the recount writes is the sum of the state
 * after the filing.
 *
 * The lock is an advisory lock and not a lock of the row of the counter: the
 * role of the application has no UPDATE privilege on tenant_usage (migration
 * 0138 revoked INSERT, UPDATE and DELETE on it), and every lock of a row of
 * that table needs that privilege. The recount of the platform takes the
 * advisory lock of the company as well (update_tenant_storage), and the two
 * paths therefore wait for each other.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 */
export async function lockCompanyStorage(
  db: TenantDb,
  tenantId: string,
): Promise<void> {
  // Station 4.13, P2-4: the key of the lock comes from the ONE helper of the
  // platform (public.tenant_storage_lock_key), the same one that the recount
  // of the platform uses inside update_tenant_storage. The two paths wait for
  // each other, and the ticket of the platform about /api/files reuses the
  // same helper.
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(public.tenant_storage_lock_key(${tenantId}::uuid))`,
  )
}

/**
 * The bytes that the company retains, and the largest number of bytes it may
 * retain.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 */
export async function readQuota(
  db: TenantDb,
  tenantId: string,
): Promise<{ used: number; cap: number | null }> {
  const [usage] = await db
    .select({ fileStorageBytes: tenantUsage.fileStorageBytes })
    .from(tenantUsage)
    .where(eq(tenantUsage.tenantId, tenantId))
    .limit(1)

  const cap = await getFileStorageCapBytes(tenantId, db as never)

  return { used: Number(usage?.fileStorageBytes ?? 0), cap: cap ?? null }
}

/**
 * Files a document, or replaces the current one.
 *
 * The function runs inside the transaction of the request: it locks the row
 * of the member of the staff and the current slot, it reads the counter of
 * the company inside the transaction, it writes the revision, the trace and
 * the reminders of a late filing, and it answers the conflict of a stale
 * revision.
 *
 * @param db - The tenant transaction of the request
 * @param filing - What the filing needs
 */
export async function fileStaffDocument(
  db: TenantDb,
  filing: StaffDocumentFiling,
): Promise<StaffDocumentFilingResult> {
  // Station 4.13, P2-5: the order of the locks of the station is the order
  // of the erasure of a company: the row of the company FIRST, the row of
  // the member of the staff after it, and the slot of the document last.
  //
  // The erasure of a company takes the row of the company FOR UPDATE before
  // it touches the rows of the staff file, and the publication of a reminder
  // takes a KEY SHARE lock on the row of the company (the foreign key of the
  // claim points at it). One order on the two sides is the only way they
  // never cancel each other: both of them wait at the FIRST lock, and
  // neither of them holds one lock while it waits for the other.
  await db.execute(
    sql`SELECT id FROM public.tenants WHERE id = ${filing.tenantId} FOR KEY SHARE`,
  )

  // The key of the object of the revision is known BEFORE the locks of the
  // filing: the lock of the key is taken with it.
  const revisionId = filing.revisionId ?? randomUUID()
  const objectKey = filing.objectKey
    ? filing.objectKey
    : staffDocumentObjectKey(filing.tenantId, revisionId, filing.extension)

  // The row of the member of the staff is locked: two filings of the same
  // person wait for each other.
  // Station 4.13, P2-3: the lock of the row of the member of the staff is
  // FOR NO KEY UPDATE. The publication of a reminder takes a KEY SHARE lock
  // on that row (the foreign key of the claim points at it), and a KEY
  // SHARE never waits for a NO KEY UPDATE: the two transactions never
  // cancel each other.
  const [member] = await db
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.tenantId, filing.tenantId), eq(users.id, filing.userId)))
    .for('no key update')

  if (!member) {
    throw new StaffDocumentError('STAFF_NOT_FOUND', 404, 'The staff member was not found.')
  }
  if (!member.isActive) {
    throw new StaffDocumentError('STAFF_INACTIVE', 409, 'The staff member is not active.')
  }

  const [current] = await db
    .select({
      id: staffDocuments.id,
      fileSize: staffDocuments.fileSize,
      objectKey: staffDocuments.objectKey,
    })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, filing.tenantId),
        eq(staffDocuments.userId, filing.userId),
        eq(staffDocuments.documentType, filing.documentType),
      ),
    )
    .for('update')

  const isReplacement = Boolean(filing.expectedDocumentId)

  if (isReplacement) {
    if (!current || current.id !== filing.expectedDocumentId) {
      throw new StaffDocumentError(
        'DOCUMENT_CONFLICT',
        409,
        'The document was changed by somebody else.',
      )
    }
  } else if (current) {
    throw new StaffDocumentError(
      'DOCUMENT_CONFLICT',
      409,
      'The slot of the file is already filled.',
    )
  }

  // The counter of the company is read inside the transaction, and the bytes
  // of the revision that is replaced are credited. The lock of the company
  // makes the check of the quota and the write of the revision ONE step: a
  // second filing that runs at the same time waits for this one and reads the
  // counter that this one has written.
  // Station 4.13, P2-3: the lock of the key of the object is taken INSIDE the
  // transaction of the filing, and it is released by its commit. The order of
  // the locks of the station is the order of the erasure of a company: the
  // row of the company first, the row of the member of the staff after it,
  // the slot of the document last, and the advisory locks of the station
  // after the rows.
  await lockStaffDocumentObject(db, objectKey)

  await lockCompanyStorage(db, filing.tenantId)
  const quota = await readQuota(db, filing.tenantId)
  const projected = quota.used + filing.fileSize - (current?.fileSize ?? 0)

  if (quota.cap !== null && projected > quota.cap) {
    throw new StaffDocumentError('STORAGE_LIMIT', 402, 'The storage of the company is full.')
  }

  // The accounts that were told about the revision that goes away have to
  // be refreshed after the commit: their inbox carries the record of the
  // reminder that the replacement or the removal erases.
  const previousClaims = current
    ? await readReminderClaims(db, filing.tenantId, current.id)
    : []

  // The guarded release of the rows that are associated with the revision
  // that goes away. A foreign dependency refuses it and the whole filing is
  // rolled back with it: the previous revision, its bytes and its reminders
  // stay exactly as they were.
  const supersededLocators = current
    ? await releaseStaffDocumentFiles(db, {
        tenantId: filing.tenantId,
        documentId: current.id,
        objectKey: current.objectKey,
        authorize: filing.authorizeFiles,
      })
    : []

  if (current) {
    await db
      .delete(staffDocuments)
      .where(and(eq(staffDocuments.tenantId, filing.tenantId), eq(staffDocuments.id, current.id)))
  }

  const inserted = await db
    .insert(staffDocuments)
    .values({
      id: revisionId,
      tenantId: filing.tenantId,
      userId: filing.userId,
      documentType: filing.documentType,
      expiresOn: filing.expiresOn,
      objectKey,
      mimeType: filing.mimeType,
      extension: filing.extension,
      fileSize: filing.fileSize,
      uploadedBy: filing.actorUserId,
    })
    .returning({
      id: staffDocuments.id,
      expiresOn: staffDocuments.expiresOn,
      uploadedAt: staffDocuments.uploadedAt,
      mimeType: staffDocuments.mimeType,
      fileSize: staffDocuments.fileSize,
    })

  const row = inserted[0]

  await writeStaffDocumentAudit(db, {
    tenantId: filing.tenantId,
    userId: filing.actorUserId,
    action: isReplacement ? 'staff_document_replaced' : 'staff_document_uploaded',
    documentId: revisionId,
    previousDocumentId: isReplacement ? current!.id : null,
  })

  // A late filing evaluates the reminders of the revision inside the SAME
  // transaction: a failure of the publication rolls the filing back.
  const [company] = await db
    .select({ timeZone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, filing.tenantId))
    .limit(1)

  // The day of the company is read AFTER the locks of the request: a filing
  // that waited for the lock of the company decides on the day of that
  // moment, and not on the day the request arrived.
  const now = filing.clockNow ? filing.clockNow() : filing.now
  const today = tenantLocalDate(usableTimeZone(company?.timeZone), now)
  const remaining = daysRemaining(filing.expiresOn, today)

  // Station 4.13, P3-3: the filing publishes the window of 7 days only. The
  // window of 30 days belongs to the scheduled evaluation, and a filing
  // never fails because of it.
  const evaluation =
    remaining !== null && remaining >= 1 && remaining <= 7
      ? await evaluateRemindersForDocument(
          db,
          {
            id: revisionId,
            tenantId: filing.tenantId,
            userId: filing.userId,
            expiresOn: filing.expiresOn,
          },
          today,
          // Station 4.13, P2-6: the claim reads the day again, with the clock
          // of the filing.
          { now: () => (filing.clockNow ? filing.clockNow() : filing.now) },
        )
      : { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }

  invalidateStorageCache(filing.tenantId)

  return {
    operation: isReplacement ? 'replaced' : 'created',
    document: {
      id: row.id,
      expiresOn: String(row.expiresOn),
      uploadedAt: new Date(row.uploadedAt).toISOString(),
      mimeType: row.mimeType,
      fileSize: row.fileSize,
    },
    status: documentStatus(remaining ?? -1),
    previousDocumentId: isReplacement ? current!.id : null,
    supersededObjectKey: current?.objectKey ?? null,
    supersededLocators,
    remindersPublished: evaluation.claimsCreated,
    publishedNotifications: evaluation.published,
    removedNotifications: previousClaims,
  }
}

/**
 * The revision that occupies the slot of a type of document, without a lock.
 *
 * The read is the pre-check of the quota: it answers the bytes that a
 * replacement credits, before the bytes are stored.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param userId - The member of the staff
 * @param documentType - The type of the document
 */
export async function readCurrentSlot(
  db: TenantDb,
  tenantId: string,
  userId: string,
  documentType: StaffDocumentTypeValue,
): Promise<{ id: string; fileSize: number } | null> {
  const [row] = await db
    .select({ id: staffDocuments.id, fileSize: staffDocuments.fileSize })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, tenantId),
        eq(staffDocuments.userId, userId),
        eq(staffDocuments.documentType, documentType),
      ),
    )
    .limit(1)

  if (!row) return null
  return { id: row.id, fileSize: row.fileSize }
}

/**
 * The first lookup of a revision of the file (station 4.13, T070).
 *
 * The lookup carries the company, the member of the staff and the revision
 * together: a revision of another company, a revision of another member of the
 * staff and a revision that does not exist are the same answer.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param userId - The member of the staff
 * @param documentId - The revision
 * @returns The type of the document of the revision, or null when it is gone
 */
export async function locateStaffDocument(
  db: TenantDb,
  tenantId: string,
  userId: string,
  documentId: string,
): Promise<{ documentType: StaffDocumentTypeValue } | null> {
  const [row] = await db
    .select({ documentType: staffDocuments.documentType })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, tenantId),
        eq(staffDocuments.userId, userId),
        eq(staffDocuments.id, documentId),
      ),
    )
    .limit(1)

  if (!row) return null
  return { documentType: row.documentType }
}

/**
 * Removes the current revision of one document (station 4.13, T069/T070).
 *
 * The removal runs inside the transaction of the request:
 *
 *   - the row of the member of the staff is locked, so a filing that runs at
 *     the same time waits for the removal;
 *   - the slot of the document is locked and the revision that was found is
 *     checked again: a revision that changed in between is a conflict and the
 *     removal refuses it;
 *   - the guarded release of the associated rows refuses a foreign dependency
 *     and rolls the whole removal back;
 *   - the revision, its reminders and its inbox records go away together, and
 *     the trace of the removal is written before the commit.
 *
 * @param db - The tenant transaction of the request
 * @param options - The company, the person who removes, the member of the
 *   staff, the revision and the type of the document of the first lookup
 */
export async function removeStaffDocument(
  db: TenantDb,
  options: {
    tenantId: string
    actorUserId: string
    userId: string
    documentId: string
    documentType: StaffDocumentTypeValue
    /**
     * The authorizer of the rows of the general files that the removal
     * releases: the screen of the company and the fresh permission of the
     * station.
     */
    authorizeFiles?: StaffDocumentReleaseAuthorizer
  },
): Promise<{
  objectKey: string
  fileSize: number
  /** The inbox records that the removal erased. */
  removedNotifications: ReminderNotificationPair[]
  releasedLocators: string[]
}> {
  const { tenantId, actorUserId, userId, documentId, documentType } = options

  // The row of the member of the staff is locked first: the order of the
  // locks is the order of the filing, so the two operations never deadlock.
  // Station 4.13, P2-3: the lock of the row of the member of the staff is
  // FOR NO KEY UPDATE, like the lock of the filing: the publication of a
  // reminder takes a KEY SHARE lock on that row, and the two locks never
  // wait for each other.
  const [member] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .for('no key update')

  if (!member) {
    throw new StaffDocumentError('STAFF_NOT_FOUND', 404, 'The staff member was not found.')
  }

  // The slot of the document is locked, and the revision of the first lookup
  // is checked again under the lock: another revision that took the slot in
  // between is a conflict, and the removal never removes it instead.
  const [current] = await db
    .select({
      id: staffDocuments.id,
      objectKey: staffDocuments.objectKey,
      fileSize: staffDocuments.fileSize,
    })
    .from(staffDocuments)
    .where(
      and(
        eq(staffDocuments.tenantId, tenantId),
        eq(staffDocuments.userId, userId),
        eq(staffDocuments.documentType, documentType),
      ),
    )
    .for('update')

  if (!current || current.id !== documentId) {
    throw new StaffDocumentError(
      'DOCUMENT_CONFLICT',
      409,
      'The document was changed by somebody else.',
    )
  }

  // The accounts that were told about the revision are refreshed after the
  // commit: their inbox carries the record that the removal erases. Every
  // account is told about its own record, and about no other.
  const removedNotifications = await readReminderClaims(db, tenantId, current.id)

  // The guarded release of the associated rows: a foreign dependency refuses
  // it and the whole removal is rolled back with it.
  const releasedLocators = await releaseStaffDocumentFiles(db, {
    tenantId,
    documentId: current.id,
    objectKey: current.objectKey,
    authorize: options.authorizeFiles,
  })

  await db
    .delete(staffDocuments)
    .where(and(eq(staffDocuments.tenantId, tenantId), eq(staffDocuments.id, current.id)))

  await writeStaffDocumentAudit(db, {
    tenantId,
    userId: actorUserId,
    action: 'staff_document_deleted',
    documentId: current.id,
  })

  invalidateStorageCache(tenantId)

  return {
    objectKey: current.objectKey,
    fileSize: current.fileSize,
    removedNotifications,
    releasedLocators,
  }
}


/**
 * The protected retrieval of one document of the file (station 4.13, T043).
 *
 * The bytes of a document are released only when everything is true: the
 * revision is the current one of the member of the staff of the company,
 * the key belongs to the reserved namespace of that company, the object is
 * there, and the trace of the download is written.
 *
 * The trace is written BEFORE the bytes leave the server: the function runs
 * inside the transaction of the request, and the route answers after the
 * transaction is committed.
 */
export async function readStaffDocumentForDownload(
  db: TenantDb,
  context: {
    tenantId: string
    actorUserId: string
    userId: string
    documentId: string
  },
): Promise<{
  buffer: Buffer
  mimeType: string
  fileName: string
  fileSize: number
}> {
  const revision = await readCurrentDocument(
    db,
    context.tenantId,
    context.userId,
    context.documentId,
  )

  if (!revision) {
    throw new StaffDocumentError(
      'DOCUMENT_NOT_FOUND',
      404,
      'The document was not found.',
    )
  }

  // The key belongs to the reserved namespace of the company of the
  // revision: a key of another company, a malformed key and a key of the
  // general files are all refused the same way.
  if (
    !isStaffDocumentKey(revision.objectKey) ||
    staffDocumentKeyTenantId(revision.objectKey) !== context.tenantId
  ) {
    throw new StaffDocumentError(
      'DOCUMENT_NOT_FOUND',
      404,
      'The document was not found.',
    )
  }

  const object = await readStaffDocumentObject(revision.objectKey)

  if (!object || object.buffer.length > STAFF_DOCUMENT_MAX_BYTES) {
    throw new StaffDocumentError(
      'DOCUMENT_UNAVAILABLE',
      503,
      'The document is not available.',
    )
  }

  await writeStaffDocumentAudit(db, {
    tenantId: context.tenantId,
    userId: context.actorUserId,
    action: 'staff_document_downloaded',
    documentId: revision.id,
  })

  return {
    buffer: object.buffer,
    mimeType: revision.mimeType,
    fileName:
      STAFF_DOCUMENT_FILENAME_BASE[revision.documentType] + '.' + revision.extension,
    fileSize: revision.fileSize,
  }
}
/**
 * The claims of one revision, with the accounts they belong to.
 *
 * @param db - The tenant transaction of the request
 * @param tenantId - The company of the request
 * @param documentId - The revision
 */
export async function readReminderClaims(
  db: TenantDb,
  tenantId: string,
  documentId: string,
): Promise<ReminderNotificationPair[]> {
  const rows = await db
    .select({
      accountId: staffDocumentReminders.recipientAccountId,
      notificationId: staffDocumentReminders.notificationId,
    })
    .from(staffDocumentReminders)
    .where(
      and(
        eq(staffDocumentReminders.tenantId, tenantId),
        eq(staffDocumentReminders.documentId, documentId),
      ),
    )

  return rows.map((row) => ({ accountId: row.accountId, notificationId: row.notificationId }))
}
