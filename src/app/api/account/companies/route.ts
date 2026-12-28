import { deleteServiceAppointments, UnresolvedServiceDeposits } from '@/lib/appointments/booking/cleanup'
import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import {
  accounts, tenants, accountTenants, subscriptions, users, tenantUsage, accountSubscriptionCredits,
  pendingCompanies,
} from '@/lib/db/schema'
import { eq, and, sql, isNull, desc } from 'drizzle-orm'
import { Pool } from 'pg'
import { utcPostgresConfig } from '@/lib/db/utc-postgres.cjs'
import { deleteLeave } from '@/lib/leave/cleanup'
import { deleteAttendance } from '@/lib/attendance/cleanup'
import bcrypt from 'bcryptjs'
import { logError } from '@/lib/ai/error-logger'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { detachBillingHistory } from '@/lib/billing/detach-billing-history'
import { collectTenantFileKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import { validateBody } from '@/lib/validation/helpers'
import { createCompanySchema, deleteCompanySchema } from '@/lib/validation/schemas/account'
import { computeDeletionCredit, isUsableCredit } from '@/lib/billing/deletion-credit'
import { getCurrentPlan } from '@/lib/billing/plan'
import { isFreeSubscription } from '@/lib/billing/pricing'
import { hasUsableCredit } from '@/lib/billing/usable-credit'
import { createCompanyForAccount } from '@/lib/billing/create-company'
import { setTenantContextOnClient } from '@/lib/db/tenant-context'
import {
  UNSETTLED_ONLINE_PAYMENT_SQL,
  countUnsettledOnlinePayments,
} from '@/lib/payments/gateways/tenant-online-payments'

// Admin pool for destructive operations (needs superuser for FK bypass)
let adminPool: Pool | null = null
function getAdminPool(): Pool {
  if (!adminPool) {
    const adminUrl = process.env.DATABASE_URL_ADMIN || process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_URL
    if (!adminUrl) throw new Error('DATABASE_URL_ADMIN not configured')
    adminPool = new Pool({
      ...utcPostgresConfig(adminUrl),
      max: 2,
      idleTimeoutMillis: 10000, // Close idle connections faster (10s)
      connectionTimeoutMillis: 10000,
    })
    // Auto-close pool when all clients are released and idle timeout expires
    adminPool.on('error', (err) => {
      console.error('[AdminPool] Unexpected error:', err.message)
    })
  }
  return adminPool
}

// GET /api/account/companies - List user's companies with usage data
export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Get all tenant memberships for this account with usage data
    // Using a try-catch to handle potential missing tables gracefully
    let memberships
    try {
      memberships = await db
        .select({
          membership: accountTenants,
          tenant: {
            id: tenants.id,
            name: tenants.name,
            slug: tenants.slug,
            businessType: tenants.businessType,
            logoUrl: tenants.logoUrl,
            status: tenants.status,
            planExpiresAt: tenants.planExpiresAt,
            phone: tenants.phone,
            address: tenants.address,
            email: tenants.email,
            currency: tenants.currency,
            createdAt: tenants.createdAt,
            setupCompletedAt: tenants.setupCompletedAt,
            fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
          },
          subscription: subscriptions,
          usage: tenantUsage,
        })
        .from(accountTenants)
        .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
        .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
        .leftJoin(tenantUsage, eq(tenantUsage.tenantId, tenants.id))
        .where(
          and(
            eq(accountTenants.accountId, session.user.accountId),
            eq(accountTenants.isActive, true)
          )
        )
    } catch (dbError) {
      // If tables don't exist, try a simpler query without usage/subscription data
      logError('api/account/companies', dbError)
      const simpleMemberships = await db
        .select({
          membership: accountTenants,
          tenant: tenants,
        })
        .from(accountTenants)
        .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
        .where(
          and(
            eq(accountTenants.accountId, session.user.accountId),
            eq(accountTenants.isActive, true)
          )
        )

      // Return simplified data
      const companies = simpleMemberships.map((m) => ({
        id: m.tenant.id,
        name: m.tenant.name,
        slug: m.tenant.slug,
        businessType: m.tenant.businessType,
        logoUrl: m.tenant.logoUrl,
        status: m.tenant.status,
        phone: m.tenant.phone,
        address: m.tenant.address,
        email: m.tenant.email,
        currency: m.tenant.currency,
        role: m.membership.role,
        isOwner: m.membership.isOwner,
        createdAt: m.tenant.createdAt,
        setupCompletedAt: m.tenant.setupCompletedAt,
        subscription: null,
        usage: null,
        limits: {
          maxFileStorageBytes: null,
        },
      }))

      return NextResponse.json(companies)
    }

    // The file storage cap: the tenant override if set, otherwise the standard plan's default
    const planFileStorageCapBytes = (await getCurrentPlan()).fileStorageCapBytes

    // Map memberships to company objects with storage data
    const companies = memberships.map((m) => {
      const fileStorageCapBytes = m.tenant.fileStorageCapOverrideBytes ?? planFileStorageCapBytes
      return {
        id: m.tenant.id,
        name: m.tenant.name,
        slug: m.tenant.slug,
        businessType: m.tenant.businessType,
        logoUrl: m.tenant.logoUrl,
        status: m.tenant.status,
        // The plan end the company login checks; the site list filters on it.
        planExpiresAt: m.tenant.planExpiresAt,
        phone: m.tenant.phone,
        address: m.tenant.address,
        email: m.tenant.email,
        currency: m.tenant.currency,
        role: m.membership.role,
        isOwner: m.membership.isOwner,
        createdAt: m.tenant.createdAt,
        setupCompletedAt: m.tenant.setupCompletedAt,
        subscription: m.subscription ? {
          status: m.subscription.status,
          trialEndsAt: m.subscription.trialEndsAt,
          currentPeriodEnd: m.subscription.currentPeriodEnd,
        } : null,
        // Storage usage (in bytes)
        usage: m.usage ? {
          databaseBytes: m.usage.storageBytes || 0,
          fileStorageBytes: m.usage.fileStorageBytes || 0,
          updatedAt: m.usage.updatedAt,
        } : null,
        // Storage limit: the tenant's file storage cap (in bytes)
        limits: {
          maxFileStorageBytes: fileStorageCapBytes,
        },
      }
    })

    return NextResponse.json(companies)
  } catch (error) {
    logError('api/account/companies', error)
    return NextResponse.json({ error: 'Failed to fetch companies' }, { status: 500 })
  }
}

// POST /api/account/companies - Create a new company
export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await validateBody(request, createCompanySchema)
    if (!parsed.success) return parsed.response
    const result = await createCompanyForAccount(session.user.accountId, parsed.data)
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    logError('api/account/companies', error)
    return NextResponse.json({ error: 'Failed to create company. Please try again.' }, { status: 500 })
  }
}

// DELETE /api/account/companies - Delete a company (owner only)
export async function DELETE(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const accountId = session.user.accountId!

    const parsed = await validateBody(request, deleteCompanySchema)
    if (!parsed.success) return parsed.response
    const { tenantId, password } = parsed.data

    // Verify password
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found', code: 'ACCOUNT_NOT_FOUND' }, { status: 404 })
    }

    const passwordValid = await bcrypt.compare(password, account.passwordHash)
    if (!passwordValid) {
      return NextResponse.json({ error: 'Incorrect password', code: 'INCORRECT_PASSWORD' }, { status: 403 })
    }

    // Verify the user is the owner of this tenant
    const membership = await db.query.accountTenants.findFirst({
      where: and(
        eq(accountTenants.accountId, accountId),
        eq(accountTenants.tenantId, tenantId),
        eq(accountTenants.isOwner, true),
        eq(accountTenants.isActive, true)
      ),
    })

    if (!membership) {
      return NextResponse.json({ error: 'Only the owner can delete a company', code: 'NOT_OWNER' }, { status: 403 })
    }

    // Verify the tenant exists
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenantId),
    })
    if (!tenant) {
      return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
    }

    // A company that took money on the page of a provider and that could not
    // apply it to a sale is not deleted: the money of the customer would
    // disappear with the company.
    const unsettled = await countUnsettledOnlinePayments(db, tenantId)
    if (unsettled > 0) {
      return NextResponse.json(
        {
          error:
            'This company has online payments that are not settled yet. Settle them before deleting the company.',
          code: 'UNSETTLED_ONLINE_PAYMENTS',
          count: unsettled,
        },
        { status: 409 },
      )
    }

    // ── The files of the company are listed while it still holds its business code ──
    // The business code of a company is the name of its folder in the bucket,
    // and the code is freed when the transaction below commits. The listing is
    // made before that commit: a company that takes the code in between writes
    // its files under keys this listing never returns, and those files are
    // never removed.
    let tenantFileKeys: string[] = []
    try {
      tenantFileKeys = await collectTenantFileKeys(tenant.slug, tenantId)
    } catch (listError) {
      // The files of the company could not be listed (the private bucket is
      // not configured, its token is refused, or the bucket did not answer).
      // The company is not deleted: its private files would be left with
      // nothing naming them, and the admin cleanup of the bucket never plans
      // a private key. The owner can try again once storage answers.
      logError('api/account/companies DELETE', listError, { tenantId })
      return NextResponse.json(
        { error: 'File storage is not available. Please try again later.' },
        { status: 503 },
      )
    }

    // Use admin connection with FK constraint bypass for reliable deletion
    const adminClient = await getAdminPool().connect()
    try {
      await adminClient.query('BEGIN')
      await adminClient.query("SET LOCAL TIME ZONE 'UTC'")

      // Bypass ALL FK constraint triggers (superuser only, transaction-scoped)
      await adminClient.query("SET LOCAL session_replication_role = 'replica'")

      // The lock order of the billing paths is
      //   accounts -> subscriptions -> tenants -> pending_companies ->
      //   gateway_transactions -> payment_deposits
      // The subscription comes before the tenant, so the detach of the money
      // records below (the card payments and the deposits) cannot cross the
      // confirmation of a payment or the approval of a deposit.
      //
      // AC4: read the subscription and write the credit in the same transaction as the deletes,
      // so a failed delete rolls the credit back and the credit is computed from the locked row.
      const subRes = await adminClient.query(
        `SELECT s.id, s.status, s.billing_cycle,
                s.subscribed_price_yearly,
                s.is_paid,
                s.trial_ends_at AT TIME ZONE 'UTC' AS trial_ends_at,
                s.current_period_end AT TIME ZONE 'UTC' AS current_period_end
         FROM subscriptions s
         WHERE s.tenant_id = $1 FOR UPDATE OF s`,
        [tenantId]
      )

      // AC4: serialise concurrent deletes of the same company. The loser blocks here until the
      // winner commits, then finds no tenant row and gets a 404 instead of minting a second credit.
      const lockedTenant = await adminClient.query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [tenantId])
      if (lockedTenant.rowCount === 0) {
        await adminClient.query('ROLLBACK')
        return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
      }

      // The rows of the gateway of the company are locked before they are
      // counted: a payment that is applied while the company is being
      // deleted waits for this lock, and the count below is made on rows
      // that cannot change under it.
      await adminClient.query(
        `SELECT id FROM gateway_transactions WHERE tenant_id = $1 AND owner_scope = 'tenant' FOR UPDATE`,
        [tenantId],
      )

      // The rows that wait for a person block the deletion: the money of the
      // customer would disappear with the company.
      const unsettledRes = await adminClient.query(
        `SELECT count(*)::int AS count FROM gateway_transactions WHERE tenant_id = $1 AND owner_scope = 'tenant' AND (${UNSETTLED_ONLINE_PAYMENT_SQL})`,
        [tenantId],
      )
      const unsettledCount = Number(unsettledRes.rows[0]?.count ?? 0)
      if (unsettledCount > 0) {
        await adminClient.query('ROLLBACK')
        return NextResponse.json(
          {
            error:
              'This company has online payments that are not settled yet. Settle them before deleting the company.',
            code: 'UNSETTLED_ONLINE_PAYMENTS',
            count: unsettledCount,
          },
          { status: 409 },
        )
      }
      const subscriptionRow = subRes.rows[0] as {
        id: string
        status: string
        billing_cycle: string | null
        subscribed_price_yearly: string | null
        is_paid: boolean
        trial_ends_at: Date | null
        current_period_end: Date | null
      } | undefined

      if (subscriptionRow) {
        const credit = computeDeletionCredit({
          status: subscriptionRow.status,
          trialEndsAt: subscriptionRow.trial_ends_at,
          currentPeriodEnd: subscriptionRow.current_period_end,
          // Free means nothing was paid for this subscription: the paid flag decides
          // it, not the status alone.
          isFree: isFreeSubscription({
            status: subscriptionRow.status,
            isPaid: subscriptionRow.is_paid,
          }),
        }, new Date())

        if (credit) {
          // originalEnd goes in as an ISO string: node-pg would serialise a Date in server-local
          // time, which a timestamp-without-tz column would store shifted off UTC.
          await adminClient.query(
            `INSERT INTO account_subscription_credits (account_id, billing_cycle, type, remaining_days, original_end, paid_price_yearly)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              accountId,
              'yearly',
              credit.type,
              credit.remainingDays,
              credit.originalEnd.toISOString(),
              // The amount that was paid for the deleted company: a company rebuilt from
              // this credit keeps that price, not the plan price of the day.
              credit.type === 'paid' ? subscriptionRow.subscribed_price_yearly : null,
            ]
          )
        }
      }

      // ── Step 1: Detach account-level money records from the subscription ──
      // The wallet ledger, deposits and card payments belong to the account and must outlive the
      // company: deleting them would leave the wallet balance out of step with its ledger.
      if (subscriptionRow) {
        await detachBillingHistory(adminClient, subscriptionRow.id)
      }

      // ── Step 2: The staff file of the company (station 4.13, T073) ──
      //
      // The rows of the staff file are removed here, before the generic sweep,
      // and the inbox records of their reminders are removed with them: the
      // sweep of the next step switches the triggers of the database off, so
      // the cleanup trigger of the station would never run.
      //
      // The context of the company is set inside the transaction that is
      // already open, and the guard of the individual removal is never called:
      // the erasure of a company is not the removal of a document.
      await setTenantContextOnClient(adminClient, tenantId)

      // Enforce attendance constraints only for this cleanup, then resume the legacy sweep.
      await adminClient.query("SET LOCAL session_replication_role = 'origin'")
      for (const table of [
        'customer_source_reviews', 'customer_order_operations', 'pos_offline_policy_receipts',
        'customer_tag_links', 'customer_tags', 'customer_policy_events',
      ]) {
        const found = await adminClient.query('SELECT to_regclass($1) AS name', ['public.' + table])
        if (found.rows[0]?.name) await adminClient.query(`DELETE FROM public."${table}" WHERE tenant_id = $1`, [tenantId])
      }
      await deleteServiceAppointments(adminClient, tenantId)
      await deleteLeave(adminClient, tenantId)
      await deleteAttendance(adminClient, tenantId)
      await adminClient.query("SET LOCAL session_replication_role = 'replica'")

      // ── Step 2b: Remove account-tenant memberships and subscriptions ──
      await adminClient.query('DELETE FROM account_tenants WHERE tenant_id = $1', [tenantId])
      await adminClient.query('DELETE FROM subscriptions WHERE tenant_id = $1', [tenantId])

      const staffRemindersRes = await adminClient.query(
        'SELECT notification_id FROM public.staff_document_reminders WHERE tenant_id = $1',
        [tenantId],
      )

      const staffNotificationIds = staffRemindersRes.rows
        .map((row) => row.notification_id as string)
        .filter((id) => typeof id === 'string')

      if (staffNotificationIds.length > 0) {
        await adminClient.query(
          "DELETE FROM public.account_notifications WHERE id = ANY($1::uuid[]) AND type = 'staff_document_expiry'",
          [staffNotificationIds],
        )
      }

      await adminClient.query('DELETE FROM public.staff_document_reminders WHERE tenant_id = $1', [tenantId])
      await adminClient.query('DELETE FROM public.staff_documents WHERE tenant_id = $1', [tenantId])

      // ── Step 3: Delete non-tenant child tables that FK-reference tenant parents ──
      const childFKRes = await adminClient.query(`
        SELECT DISTINCT kcu.table_name AS child_table, kcu.column_name AS child_column, ccu.table_name AS parent_table
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
          AND kcu.table_name NOT IN (
            SELECT c2.table_name FROM information_schema.columns c2 WHERE c2.column_name = 'tenant_id' AND c2.table_schema = 'public'
          )
          AND ccu.table_name IN (
            SELECT c2.table_name FROM information_schema.columns c2 WHERE c2.column_name = 'tenant_id' AND c2.table_schema = 'public'
          )
          AND kcu.table_name NOT IN ('account_tenants', 'subscriptions')
      `)
      for (const child of childFKRes.rows) {
        await adminClient.query(
          `DELETE FROM "${child.child_table}" WHERE "${child.child_column}" IN (SELECT id FROM "${child.parent_table}" WHERE tenant_id = $1)`,
          [tenantId]
        )
      }

      // ── Step 4: Delete all tenant-scoped tables ──
      const tablesRes = await adminClient.query(`
        SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t ON c.table_name = t.table_name AND c.table_schema = t.table_schema
        WHERE c.column_name = 'tenant_id' AND c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND c.table_name NOT IN ('tenants', 'account_tenants', 'subscriptions')
        ORDER BY CASE c.table_name
          WHEN 'salon_payroll_allocations' THEN 1
          WHEN 'advance_recovery_records' THEN 2
          WHEN 'payroll_runs' THEN 3
          WHEN 'employee_profiles' THEN 5
          WHEN 'users' THEN 6
          ELSE 4
        END, c.table_name
      `)
      for (const row of tablesRes.rows) {
        await adminClient.query(`DELETE FROM "${row.table_name}" WHERE tenant_id = $1`, [tenantId])
      }

      // ── Step 5: Delete tenant_usage (triggers may have recreated rows) ──
      await adminClient.query('DELETE FROM tenant_usage WHERE tenant_id = $1', [tenantId])

      // ── Step 6: Delete the tenant record itself ──
      await adminClient.query('DELETE FROM tenants WHERE id = $1', [tenantId])

      await adminClient.query('COMMIT')
    } catch (txError) {
      await adminClient.query('ROLLBACK')
      throw txError
    } finally {
      adminClient.release()
    }

    // Clean up R2 storage AFTER the company is gone from the database: the
    // files of a company that still exists are never removed, and a company
    // that was refused keeps its files.
    //
    // Exactly the keys of the listing above are removed: a key written under
    // the business code after the listing (by a company that took the code in
    // the meantime) is not one of them, and stays in the bucket.
    //
    // Station 4.13: the objects of the staff file of the company are part of
    // that listing: they live under the identifier of the company
    // ('private/staff-documents/{tenantId}/'), and the listing takes only the
    // objects of THIS company. The removal of the objects of the staff file
    // is therefore the one of the platform, and no second path of the station
    // removes them.
    try {
      const deletedCount = await deleteTenantFileKeys(tenantFileKeys)
      if (deletedCount > 0) {
        console.log(`[DELETE company] Cleaned up ${deletedCount} R2 files for tenant ${tenant.slug}`)
      }
    } catch (r2Error) {
      console.error(`[DELETE company] R2 cleanup failed for tenant ${tenant.slug}:`, r2Error)
      // The company is already gone: the files are cleaned up later.
    }

    broadcastAccountChange(accountId, 'account-site', 'deleted', tenantId)

    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof UnresolvedServiceDeposits) {
      return NextResponse.json({ code: error.message, error: 'Resolve outstanding service deposits before deleting the company.' },
        { status: 409 })
    }
    const errorMessage = error instanceof Error ? error.message : String(error)
    logError('api/account/companies DELETE', error)

    // Handle FK violations with a user-friendly message (no raw DB details)
    if (errorMessage.includes('foreign_key_violation') || errorMessage.includes('violates foreign key')) {
      return NextResponse.json({
        error: 'Failed to delete company: related data could not be removed. Please contact support.',
        code: 'FK_VIOLATION',
      }, { status: 500 })
    }

    return NextResponse.json({ error: 'Failed to delete company. Please try again.', code: 'INTERNAL_ERROR' }, { status: 500 })
  }
}
