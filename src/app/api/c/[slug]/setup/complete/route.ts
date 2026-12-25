import { NextRequest, NextResponse } from 'next/server'
import * as crypto from 'crypto'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { tenants, staffInvites, users } from '@/lib/db/schema'
import { eq, and, isNull, gt } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import { createSeedData } from '@/lib/setup/create-seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { logError } from '@/lib/ai/error-logger'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { resolveRecipientLocale, savedLocaleOfAccountEmail } from '@/lib/notifications/recipient-locale'
import { savedLocaleOfAccountId } from '@/lib/notifications/account-locale'
import { DEFAULT_LOCALE, toAppLocale } from '@/i18n/config'
import { validateBody } from '@/lib/validation/helpers'
import { setupCompleteSchema } from '@/lib/validation/schemas/settings'
import { requireQuota } from '@/lib/db/storage-quota'
import { hierarchyErrorResponse, lockHierarchy } from '@/lib/branches'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockKeysOfUrls } from '@/lib/files/reuse-lock'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { slug } = await params

    const parsed = await validateBody(request, setupCompleteSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // The language of the setup screen decides the language of the
    // initial values of the new company (the letter head, the print
    // templates and the footer). A screen that sends no language, or one
    // that sends a language the product does not offer, falls back to the
    // language of the account that runs the setup, and then to the
    // default of the product.
    const screenLocale = toAppLocale(body.locale)
    const accountLocale = screenLocale
      ? null
      : await savedLocaleOfAccountId(session.user.accountId)
    const locale = screenLocale ?? accountLocale ?? DEFAULT_LOCALE

    // Execute everything in a transaction with FOR NO KEY UPDATE lock to prevent double-submission
    const transactionResult = await db.transaction(async (tx) => {
      // Set tenant context for RLS
      await tx.execute(
        sql`SELECT set_config('app.tenant_id', '', true)`
      )
      // K2: the branch scope of the transaction, next to the tenant scope.
      await tx.execute(
        sql`SELECT set_config('app.branch_ids', '*', true)`
      )

      // The tenant id keys the hierarchy lock, so it is read first without a
      // row lock. The id never changes, and the row itself is re-read FOR NO
      // KEY UPDATE under the hierarchy lock below.
      const [tenantRef] = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .limit(1)

      if (!tenantRef) {
        throw new Error('NOT_FOUND')
      }

      // The hierarchy lock is always the first lock (K3), setup included: the
      // tenant row lock comes after it, so setup and a default-activity change
      // (which updates the tenant row) can never wait for each other.
      await lockHierarchy(tx as unknown as TenantDb, tenantRef.id)

      // The logo of the body names an object of the bucket: the lock of its
      // key comes before the lock of the row of the company (round-2 review of
      // fix/body-url-lock). A view created from the same key takes the lock of
      // the key and then the row of the company through its foreign key, so a
      // setup that locked the row first would wait for that view while the
      // view waits for the row.
      await lockKeysOfUrls(tx as unknown as TenantDb, tenantRef.id, [body.logoUrl])

      // Lock the tenant row to prevent concurrent setup, and re-read it under
      // both locks: every decision below (the owner, setupCompletedAt) is
      // made on the row as it is now.
      const [tenant] = await tx
        .select()
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .for('no key update')

      if (!tenant) {
        throw new Error('NOT_FOUND')
      }

      // Set the actual tenant context for RLS before querying tenant-scoped tables
      await tx.execute(
        sql`SELECT set_config('app.tenant_id', ${tenant.id}, true)`
      )
      // K2: the branch scope of the transaction, next to the tenant scope.
      await tx.execute(
        sql`SELECT set_config('app.branch_ids', '*', true)`
      )

      // Verify the user is an owner of this tenant
      const ownerUser = await tx.query.users.findFirst({
        where: and(
          eq(users.id, session.user.id),
          eq(users.tenantId, tenant.id),
          eq(users.isActive, true)
        ),
      })

      if (!ownerUser || ownerUser.role !== 'owner') {
        throw new Error('FORBIDDEN')
      }

      // Check if setup is already completed (inside transaction with lock)
      if (tenant.setupCompletedAt) {
        throw new Error('ALREADY_COMPLETED')
      }

      // Check storage quota before creating seed data
      const quotaError = await requireQuota(tenant.id, 'essential', undefined, tx as unknown as TenantDb)
      if (quotaError) throw new Error('QUOTA_EXCEEDED')

      // Build wizard data from the validated body. The schema bounds every
      // list and every string the request carries, so the seed writes what
      // fits its columns, and the seed keeps the names it writes unique.
      const wizardData: SetupWizardData = {
        taxRate: body.taxRate,
        taxInclusive: body.taxInclusive,
        logoUrl: body.logoUrl || '',
        timezone: body.timezone,
        coaTemplate: body.coaTemplate || 'numbered',
        fiscalYearStart: body.fiscalYearStart,
        fiscalYearEnd: body.fiscalYearEnd,
        fiscalYearName: body.fiscalYearName,
        selectedCategories: (body.selectedCategories || []) as string[],
        numberOfTables: body.numberOfTables,
        tableAreas: body.tableAreas,
        selectedServiceGroups: body.selectedServiceGroups,
        defaultLaborRate: body.defaultLaborRate,
        warehouses: body.warehouses?.map(warehouse => ({
          name: warehouse.name || '',
          code: warehouse.code || '',
          address: warehouse.address,
          phone: warehouse.phone,
          email: warehouse.email,
          isDefault: warehouse.isDefault || false,
        })),
        warehouseName: body.warehouseName || 'Main Warehouse',
        costCenters: body.costCenters,
        defaultCostCenter: body.defaultCostCenter,
        bankAccounts: body.bankAccounts
          ?.filter(ba => ba.accountName) // Skip entries with no account name
          .map(ba => ({
            accountName: ba.accountName || '',
            bankName: ba.bankName || '',
            accountNumber: ba.accountNumber || '',
            branchCode: ba.branchCode,
            isDefault: ba.isDefault || false,
          })),
        accountOverrides: body.accountOverrides,
        paymentMethods: body.paymentMethods || ['cash'],
        posProfileName: body.posProfileName || 'Default POS',
        receiptFormat: body.receiptFormat || '80mm',
        posWarehouseName: body.posWarehouseName,
        posCostCenter: body.posCostCenter,
      }

      const seedResult = await createSeedData(
        tx,
        tenant.id,
        tenant.businessType, // Always use tenant's actual business type
        wizardData,
        tenant.currency,
        ownerUser.id,
        locale, // The language of the screen that provisioned the company
      )

      // Process user invitations after setup data is created.
      // Every email goes through the invite flow (no direct add for existing
      // accounts), so nobody joins a tenant without accepting an invite.
      // The invited emails are kept in a map keyed by the normalised address, so
      // a repeated address is looked up in constant time and the map is walked
      // once when the invitation emails are sent. Only the addresses that were
      // really invited are in the map.
      const invitedEmails = new Map<string, string>()
      if (body.users) {
        const usersData = body.users

        for (const userData of usersData) {
          const email = userData.email?.toLowerCase().trim()
          if (!email) continue
          // The same address twice in one request is one person: the first
          // occurrence is the one that is invited. The map holds only the
          // addresses that were really invited, so an entry without an
          // invitation does not reserve the address.
          if (invitedEmails.has(email)) continue
          const userRole = userData.role || 'cashier' // Default role if missing

          // Check if user already exists in this tenant
          const existingUser = await tx.query.users.findFirst({
            where: and(eq(users.email, email), eq(users.tenantId, tenant.id)),
          })

          if (existingUser) {
            // User already exists in this tenant, skip
            continue
          }

          if (userData.sendInvite !== false) {
            invitedEmails.set(email, userRole)
            // Invites are per-tenant: skip if this tenant already has a pending
            // invite for the email (never merge tenants into another tenant's token)
            const existingInvite = await tx.query.staffInvites.findFirst({
              where: and(
                eq(staffInvites.email, email),
                isNull(staffInvites.acceptedAt),
                gt(staffInvites.expiresAt, new Date()),
                sql`${staffInvites.tenantAssignments} @> ${JSON.stringify([{ tenantId: tenant.id }])}::jsonb`
              ),
            })

            if (existingInvite) {
              continue // Already invited
            }

            // Generate new invite token
            const token = crypto.randomBytes(32).toString('hex')
            const expiresAt = new Date()
            expiresAt.setDate(expiresAt.getDate() + 7)

            await tx.insert(staffInvites).values({
              email: email,
              token,
              tenantAssignments: [{ tenantId: tenant.id, role: userRole }],
              invitedBy: session.user.accountId || session.user.id,
              expiresAt,
            })
          }
        }
      }

      return { seedResult, tenant, invitedEmails }
    })

    // Post-transaction: send invitation emails
    const failedInvites: string[] = []
    // Only the email addresses that were put through the invite flow above are
    // emailed, and each of them exactly once: the map holds the first
    // occurrence of every invited address.
    for (const [email, role] of transactionResult.invitedEmails) {
      // Find the latest invite for this email
      const invite = await db.query.staffInvites.findFirst({
        where: and(
          eq(staffInvites.email, email),
          isNull(staffInvites.acceptedAt),
          gt(staffInvites.expiresAt, new Date()),
          sql`${staffInvites.tenantAssignments} @> ${JSON.stringify([{ tenantId: transactionResult.tenant.id }])}::jsonb`
        ),
        orderBy: (staffInvites, { desc }) => [desc(staffInvites.createdAt)],
      })

      if (invite) {
        const inviteUrl = `${process.env.NEXTAUTH_URL || ''}/invite/${invite.token}`
        try {
          await sendStaffInviteEmail({
            email: email,
            inviterName: session.user?.name || 'A team member',
            companyName: transactionResult.tenant?.name || 'the company',
            role: role || 'cashier',
            inviteUrl,
            // The invitation of the setup is written in the language of the
            // person it invites, when an account that owns that address has
            // saved one. The setup may run in English and the invitation is
            // still Arabic.
            locale: resolveRecipientLocale({
              saved: await savedLocaleOfAccountEmail(email),
            }),
          })
        } catch (emailError) {
          logError('api/c/[slug]/setup/complete/invite-email', emailError)
          failedInvites.push(email)
          // Don't fail the setup if email fails
        }
      }
    }

    return NextResponse.json({
      success: true,
      warehouseId: transactionResult.seedResult.warehouseId,
      posProfileId: transactionResult.seedResult.posProfileId,
      ...(failedInvites.length > 0 && { failedInvites }),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Company not found' }, { status: 404 })
    }
    if (message === 'FORBIDDEN') {
      return NextResponse.json({ error: 'Only the business owner can complete setup' }, { status: 403 })
    }
    if (message === 'ALREADY_COMPLETED') {
      return NextResponse.json({ error: 'Setup already completed' }, { status: 400 })
    }
    if (message === 'QUOTA_EXCEEDED') {
      return NextResponse.json({ error: 'Storage quota exceeded. Please upgrade your plan.' }, { status: 402 })
    }
    // The logo of the body is not an address this company stores: the owner
    // uploads it again, or completes the setup without it.
    if (message === 'INVALID_LOGO_URL') {
      return NextResponse.json(
        { error: 'The logo is not stored by this company. Upload the logo again.', code: 'INVALID_LOGO_URL' },
        { status: 400 },
      )
    }

    // A hierarchy conflict (no active default branch, a stock location
    // without a branch) is a 409 with its reason, not a 500: the transaction
    // rolled back, and the owner can fix the hierarchy and try again.
    const hierarchyConflict = hierarchyErrorResponse(error)
    if (hierarchyConflict) return hierarchyConflict

    logError('api/c/[slug]/setup/complete', error)
    return NextResponse.json(
      { error: 'Setup failed. Please try again. Details have been logged.' },
      { status: 500 }
    )
  }
}
