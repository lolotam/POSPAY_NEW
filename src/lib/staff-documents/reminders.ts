/**
 * The reminders of the expiry of the staff file (station 4.13, T053).
 *
 * The evaluator is ONE transactional routine: the scheduled run and the
 * filing of a document use the same recipient rules, the same thresholds and
 * the same publication, so a late filing and the hourly run can never
 * disagree.
 *
 * The rules (data-model.md section 7):
 *
 *   - a threshold is eligible when 1 <= D <= threshold, and the two
 *     thresholds are counted INDEPENDENTLY of each other;
 *   - the recipients are the distinct accounts of the company that hold the
 *     permission of the station with their own scope, with an active
 *     membership, an active member of the staff and an open HR module;
 *   - the claim is written once: the uniqueness of the database is the
 *     authority, and a repeated, an overlapping or a restarted evaluation
 *     publishes nothing twice;
 *   - the publication happens in the transaction of the claim: a failure of
 *     the publication rolls the claim back with it.
 */

import { and, asc, eq, exists, gt, isNotNull, sql } from 'drizzle-orm'
import { accountTenants, staffDocumentReminders, tenants, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { authorizeStaffDocuments } from './access'
import {
  daysRemaining,
  formatCivilDate,
  eligibleThresholds,
  outstandingThresholds,
  usableTimeZone,
  type CivilDate,
} from './expiry'
import {
  STAFF_DOCUMENT_REMINDER_KEY,
  type StaffDocumentThreshold,
} from './types'

/** The largest number of members of the staff the evaluator reads. */
const MAX_CANDIDATE_RECIPIENTS = 50

/** What the evaluator publishes. */
export interface ReminderNotificationPair {
  /** The account that received the reminder. */
  accountId: string
  /** The inbox record of the reminder. */
  notificationId: string
}

export interface ReminderEvaluationResult {
  /** The claims that were written by this evaluation. */
  claimsCreated: number
  /** The claims that were already delivered for the revision. */
  claimsSkipped: number
  /** The accounts that have to be refreshed after the commit. */
  accountIds: string[]
  /** The inbox records that were published by this evaluation. */
  notificationIds: string[]
  /**
   * The pairs of the accounts and of the inbox records of THIS evaluation.
   *
   * The pair is the answer of the interface: every account is told about
   * the inbox records it received, and about no other.
   */
  published: ReminderNotificationPair[]
}

/**
 * The accounts that may receive a reminder of the company.
 *
 * The candidates are the members of the staff of the company that carry an
 * account, and every one of them is decided with the SAME fresh read of the
 * permission that a person of the interface uses, with the scope of the
 * recipient and not the scope of the person who filed the document.
 *
 * @param tx - The tenant transaction of the evaluation
 * @param tenantId - The company of the evaluation
 */
export async function resolveReminderRecipients(
  tx: TenantDb,
  tenantId: string,
): Promise<string[]> {
  const accounts: string[] = []

  // Station 4.13, P2-6: the page of the candidates never decides who is a
  // recipient. The conditions that the database can answer are part of the
  // query, and the candidates are read page by page in a stable order, so a
  // member of the staff that is beyond the first page is never skipped.
  let afterUserId: string | null = null

  for (;;) {
    const conditions = [
      eq(users.tenantId, tenantId),
      eq(users.isActive, true),
      // A person that is limited to some branches is not a recipient: the
      // file of the staff is a company screen.
      eq(users.accessMode, 'company'),
      isNotNull(users.accountId),
      // The membership of the account is active.
      exists(
        tx
          .select({ one: sql`1` })
          .from(accountTenants)
          .where(
            and(
              eq(accountTenants.tenantId, tenantId),
              eq(accountTenants.accountId, users.accountId),
              eq(accountTenants.isActive, true),
            ),
          ),
      ),
    ]

    if (afterUserId) conditions.push(gt(users.id, afterUserId))

    const candidates = await tx
      .select({
        userId: users.id,
        accountId: users.accountId,
      })
      .from(users)
      .where(and(...conditions))
      .orderBy(asc(users.id))
      .limit(MAX_CANDIDATE_RECIPIENTS)

    if (candidates.length === 0) break

    for (const candidate of candidates) {
      afterUserId = candidate.userId
      if (!candidate.accountId) continue

      const access = await authorizeStaffDocuments(tx, {
        tenantId,
        userId: candidate.userId,
        accountId: candidate.accountId,
      })

      if (access.kind !== 'granted') continue

      if (!accounts.includes(candidate.accountId)) accounts.push(candidate.accountId)
    }

    if (candidates.length < MAX_CANDIDATE_RECIPIENTS) break
  }

  return accounts
}

/**
 * The parameters of a published reminder.
 *
 * @param threshold - The window of the reminder
 */
export function reminderMessageParams(threshold: StaffDocumentThreshold): {
  thresholdDays: string
} {
  return { thresholdDays: String(threshold) }
}

/**
 * Evaluates the reminders of one revision and publishes the ones that are
 * missing.
 *
 * @param tx - The tenant transaction of the evaluation
 * @param document - The revision to evaluate
 * @param today - The day of the company
 * @returns What the evaluation published
 */
export async function evaluateRemindersForDocument(
  tx: TenantDb,
  document: {
    id: string
    tenantId: string
    userId: string
    expiresOn: string
  },
  today: CivilDate,
  options?: {
    /**
     * The clock of the evaluation.
     *
     * Station 4.13, P2-6: the day of the company is read again inside the
     * claim, and the clock is what reads it. Without a clock the day of the
     * evaluation is the day of the claim.
     */
    now?: () => Date
  },
): Promise<ReminderEvaluationResult> {
  // The company has to be available for the station: a company that is not
  // a salon, that is suspended or that is cancelled publishes nothing.
  const [company] = await tx
    .select({
      businessType: tenants.businessType,
      status: tenants.status,
      timezone: tenants.timezone,
    })
    .from(tenants)
    .where(eq(tenants.id, document.tenantId))
    .limit(1)

  if (!company || company.businessType !== 'salon' || company.status !== 'active') {
    return { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }
  }

  // The member of the staff of the document has to be active: the file of a
  // person who left the company is kept and is not reminded any more.
  const [subject] = await tx
    .select({ isActive: users.isActive })
    .from(users)
    .where(and(eq(users.tenantId, document.tenantId), eq(users.id, document.userId)))
    .limit(1)

  if (!subject || subject.isActive !== true) {
    return { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }
  }

  const remaining = daysRemaining(document.expiresOn, today)

  // Never an advance reminder on the expiry day or after it.
  if (remaining === null || remaining < 1) {
    return { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }
  }

  // The windows of the revision that the days that are left make eligible.
  const eligible = eligibleThresholds(remaining)
  if (eligible.length === 0) {
    return { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }
  }

  // The windows that were already delivered are not outstanding any more.
  // Station 4.13, P2-5: the windows are counted for EVERY ACCOUNT on its
  // own. A claim of one account never takes the window of another account:
  // the owner that received the window of 30 days does not silence the
  // window of 30 days of a manager that became eligible later.
  const delivered = await tx
    .select({
      accountId: staffDocumentReminders.recipientAccountId,
      thresholdDays: staffDocumentReminders.thresholdDays,
    })
    .from(staffDocumentReminders)
    .where(
      and(
        eq(staffDocumentReminders.tenantId, document.tenantId),
        eq(staffDocumentReminders.documentId, document.id),
      ),
    )

  const deliveredByAccount = new Map<string, StaffDocumentThreshold[]>()
  for (const row of delivered) {
    if (row.thresholdDays !== 30 && row.thresholdDays !== 7) continue
    const list = deliveredByAccount.get(row.accountId) ?? []
    list.push(row.thresholdDays)
    deliveredByAccount.set(row.accountId, list)
  }

  const recipients = await resolveReminderRecipients(tx, document.tenantId)
  if (recipients.length === 0) {
    return { claimsCreated: 0, claimsSkipped: 0, accountIds: [], notificationIds: [], published: [] }
  }

  // The pairs of the windows and of the recipients that this evaluation had
  // to consider: the ones that were already delivered are counted as skipped.
  const consideredPairs = eligible.length * recipients.length

  // The outstanding windows of every account.
  const outstandingByAccount = new Map<string, StaffDocumentThreshold[]>()
  for (const accountId of recipients) {
    const outstanding = outstandingThresholds(
      remaining,
      deliveredByAccount.get(accountId) ?? [],
    )
    if (outstanding.length > 0) outstandingByAccount.set(accountId, outstanding)
  }

  if (outstandingByAccount.size === 0) {
    // Every window that the days that are left make eligible was already
    // delivered for every recipient: the evaluation published nothing.
    return {
      claimsCreated: 0,
      claimsSkipped: consideredPairs,
      accountIds: [],
      notificationIds: [],
      published: [],
    }
  }

  const accountIds: string[] = []
  const notificationIds: string[] = []
  const published: ReminderNotificationPair[] = []
  let claimsCreated = 0

  for (const [accountId, thresholds] of outstandingByAccount) {
    for (const threshold of thresholds) {
      // Station 4.13, P2-6 (decision of the platform lead, 2026-12-14): the
      // eligibility of the ACCOUNT is decided by its own members of the
      // staff. An account that has TWO rows in the table of the members of
      // the staff keeps its eligibility while ONE of them holds the
      // permission: the account is never dropped because the first row of
      // the account is not the one that holds it.
      const candidates = await tx
        .select({ userId: users.id })
        .from(users)
        .where(
          and(
            eq(users.tenantId, document.tenantId),
            eq(users.accountId, accountId),
            eq(users.isActive, true),
            // A person that is limited to some branches is not a recipient:
            // the file of the staff is a company screen.
            eq(users.accessMode, 'company'),
            // The membership of the account in the company is active.
            exists(
              tx
                .select({ one: sql`1` })
                .from(accountTenants)
                .where(
                  and(
                    eq(accountTenants.tenantId, document.tenantId),
                    eq(accountTenants.accountId, accountId),
                    eq(accountTenants.isActive, true),
                  ),
                ),
            ),
          ),
        )

      let authorizedUserId: string | null = null
      for (const candidate of candidates) {
        const access = await authorizeStaffDocuments(tx, {
          tenantId: document.tenantId,
          userId: candidate.userId,
          accountId,
        })
        if (access.kind !== 'granted') continue
        authorizedUserId = candidate.userId
        break
      }

      if (!authorizedUserId) continue

      // Station 4.13, P2-6 (decision of the platform lead, 2026-12-14): the
      // claim is written by ONE statement, and that statement carries the
      // eligibility of the recipient and the day of the company:
      //
      //   - the day of the claim is read from the clock INSIDE the statement
      //     that writes the claim. The evaluation may cross midnight: the day
      //     that is read at the beginning of the evaluation is not the day of
      //     the claim, and a claim of the day that is over is never written;
      //   - the scope and the membership of the recipient are checked by the
      //     database in the same statement, so a membership that was revoked
      //     between the read of the candidates and the claim stops the claim;
      //   - the uniqueness of the database is the authority: a repeated, an
      //     overlapping or a restarted evaluation publishes nothing twice.
      //
      // The clock of the claim is the clock of the evaluation when it has
      // one, and the day of the evaluation when it has none.
      const claimClock = options?.now ? options.now().toISOString() : ''
      const claimTimezone = usableTimeZone(company.timezone)
      const result = (await tx.execute(sql`INSERT INTO public.staff_document_reminders
        (tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, message_key, message_params)
      SELECT ${document.tenantId}::uuid, ${document.id}::uuid, u.id, ${accountId}::uuid, t.threshold,
             ${STAFF_DOCUMENT_REMINDER_KEY}, ${JSON.stringify(reminderMessageParams(threshold))}::jsonb
        FROM (VALUES (${threshold}::int)) AS t(threshold)
        JOIN public.users u
          ON u.tenant_id = ${document.tenantId}::uuid
         AND u.id = ${authorizedUserId}::uuid
         AND u.account_id = ${accountId}::uuid
         AND u.is_active
         AND u.access_mode = 'company'
       WHERE EXISTS (
               SELECT 1 FROM public.account_tenants at
                WHERE at.account_id = u.account_id
                  AND at.tenant_id = u.tenant_id
                  AND at.is_active
             )
         AND (${document.expiresOn}::date
              - COALESCE(
                  (SELECT CASE WHEN ${claimClock} = '' THEN NULL
                               ELSE (((${claimClock}::text)::timestamptz AT TIME ZONE ${claimTimezone}::text))::date
                          END),
                  ${formatCivilDate(today)}::date
                ))
             BETWEEN 1 AND t.threshold
      ON CONFLICT DO NOTHING
      RETURNING id, notification_id`)) as unknown

      const inserted = (Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] } | null)?.rows ?? [])) as Array<{
        id: string
        notification_id: string
      }>

      if (inserted.length > 0) {
        claimsCreated += inserted.length
        if (!accountIds.includes(accountId)) accountIds.push(accountId)
        for (const claim of inserted) {
          notificationIds.push(claim.notification_id)
          published.push({ accountId, notificationId: claim.notification_id })
        }
      }
    }
  }

  const claimsSkipped = Math.max(0, consideredPairs - claimsCreated)

  return { claimsCreated, claimsSkipped, accountIds, notificationIds, published }
}
