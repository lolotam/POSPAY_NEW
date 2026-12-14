/**
 * Data Migration Script: Migrate to Multi-Company Support
 *
 * Run this AFTER the schema migration (0009_tough_micromacro.sql) is applied.
 *
 * Usage: npx tsx scripts/migrate-to-multi-company.ts
 *
 * This script:
 * 1. Creates `accounts` from unique user emails (using most recent password)
 * 2. Links `users.accountId` to matching accounts
 * 3. Creates `accountTenants` records from existing users
 * 4. Sets `tenants.primaryOwnerId` from owner users
 * 5. Creates subscriptions on the standard plan for existing tenants
 */

import 'dotenv/config'
import { db } from '../src/lib/db'
import {
  accounts,
  users,
  tenants,
  accountTenants,
  subscriptionPlans,
  subscriptions
} from '../src/lib/db/schema'
import { eq, sql, desc } from 'drizzle-orm'
import { notifySessionsEnded, raiseSessionVersion } from '../src/lib/auth/session-bump'

async function migrateToMultiCompany() {
  console.log('Starting multi-company migration...\n')

  // Step 1: Get all existing users grouped by email
  console.log('Step 1: Creating accounts from users...')

  // Get unique emails with the most recent user data
  const uniqueEmails = await db.execute(sql`
    SELECT DISTINCT ON (LOWER(email))
      id, email, password_hash, full_name, tenant_id, role, created_at
    FROM users
    WHERE is_active = true
    ORDER BY LOWER(email), created_at DESC
  `)

  let accountsCreated = 0
  const emailToAccountId: Record<string, string> = {}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const user of uniqueEmails.rows as any[]) {
    const email = user.email.toLowerCase()

    // Check if account already exists
    const existingAccount = await db.query.accounts.findFirst({
      where: eq(accounts.email, email)
    })

    if (existingAccount) {
      emailToAccountId[email] = existingAccount.id
      continue
    }

    // Create new account
    const [newAccount] = await db.insert(accounts).values({
      email: email,
      passwordHash: user.password_hash,
      fullName: user.full_name,
      phone: user.phone || `MIGRATE_${email}`,
    }).returning()

    emailToAccountId[email] = newAccount.id
    accountsCreated++
  }

  console.log(`  Created ${accountsCreated} new accounts`)

  // Step 3: Link users to accounts
  console.log('\nStep 2: Linking users to accounts...')

  const allUsers = await db.select().from(users)
  let usersLinked = 0

  for (const user of allUsers) {
    const accountId = emailToAccountId[user.email.toLowerCase()]
    if (accountId && !user.accountId) {
      // The row now signs in with the account, so the version of its sessions
      // rises in the same statement: a session opened before the link cannot
      // outlive it. The copy of the password the row carried is dropped in the
      // same statement (S-14): only the account holds one.
      const ended = await db.update(users)
        .set({ accountId, passwordHash: '', sessionVersion: raiseSessionVersion })
        .where(eq(users.id, user.id))
        .returning({ tenantId: users.tenantId, userId: users.id })
      notifySessionsEnded(ended)
      usersLinked++
    }
  }

  console.log(`  Linked ${usersLinked} users to accounts`)

  // Step 4: Create accountTenants records
  console.log('\nStep 3: Creating account-tenant memberships...')

  const usersWithAccounts = await db.select().from(users).where(sql`account_id IS NOT NULL`)
  let membershipsCreated = 0

  for (const user of usersWithAccounts) {
    // Check if membership already exists
    const existingMembership = await db.query.accountTenants.findFirst({
      where: sql`account_id = ${user.accountId} AND tenant_id = ${user.tenantId}`
    })

    if (!existingMembership) {
      await db.insert(accountTenants).values({
        accountId: user.accountId!,
        tenantId: user.tenantId,
        role: user.role,
        isOwner: user.role === 'owner',
        isActive: user.isActive,
        acceptedAt: user.createdAt,
      })
      membershipsCreated++
    }
  }

  console.log(`  Created ${membershipsCreated} account-tenant memberships`)

  // Step 5: Set tenant primaryOwnerId
  console.log('\nStep 4: Setting tenant primary owners...')

  const allTenants = await db.select().from(tenants)
  let ownersSet = 0

  for (const tenant of allTenants) {
    if (tenant.primaryOwnerId) continue

    // Find the owner user for this tenant
    const ownerUser = await db.query.users.findFirst({
      where: sql`tenant_id = ${tenant.id} AND role = 'owner' AND account_id IS NOT NULL`,
      orderBy: [desc(users.createdAt)]
    })

    if (ownerUser?.accountId) {
      await db.update(tenants)
        .set({ primaryOwnerId: ownerUser.accountId })
        .where(eq(tenants.id, tenant.id))
      ownersSet++
    }
  }

  console.log(`  Set primary owner for ${ownersSet} tenants`)

  // Step 6: Create subscriptions for existing tenants
  console.log('\nStep 5: Creating subscriptions for existing tenants...')

  const standardPlan = await db.query.subscriptionPlans.findFirst({
    where: eq(subscriptionPlans.code, 'standard')
  })

  if (standardPlan) {
    let subscriptionsCreated = 0

    for (const tenant of allTenants) {
      // Check if subscription already exists
      const existingSub = await db.query.subscriptions.findFirst({
        where: eq(subscriptions.tenantId, tenant.id)
      })

      if (!existingSub && tenant.primaryOwnerId) {
        const trialEnds = new Date()
        trialEnds.setDate(trialEnds.getDate() + 14) // 14-day trial

        await db.insert(subscriptions).values({
          tenantId: tenant.id,
          billingAccountId: tenant.primaryOwnerId,
          planId: standardPlan.id,
          status: 'trial',
          trialEndsAt: trialEnds,
          billingCycle: 'yearly',
        })
        subscriptionsCreated++
      }
    }

    console.log(`  Created ${subscriptionsCreated} subscriptions`)
  }

  console.log('\n✅ Migration completed successfully!')
  console.log('\nSummary:')
  console.log(`  - Accounts created: ${accountsCreated}`)
  console.log(`  - Users linked: ${usersLinked}`)
  console.log(`  - Memberships created: ${membershipsCreated}`)
  console.log(`  - Primary owners set: ${ownersSet}`)
}

// Run migration
migrateToMultiCompany()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Migration failed:', error)
    process.exit(1)
  })
