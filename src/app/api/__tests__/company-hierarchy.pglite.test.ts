/** @jest-environment node */

/**
 * Station 1.7 run 4: Company creation creates the default activity and branch
 * in the same transaction (spec §3 "Company creation", §10 K5).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let failNextBranchInsert = false

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(async () => []),
  deleteTenantFileKeys: jest.fn(async () => 0),
}))

import { accountAuth } from '@/lib/auth/account-auth'
import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { activateCompanyFromPending, ActivationError } from '@/lib/billing/activate-company'
import { POST as createWarehouse } from '@/app/api/warehouses/route'
import { POST as createPosProfile } from '@/app/api/pos-profiles/route'

const mockAccountAuth = accountAuth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockBroadcastAccountChange = broadcastAccountChange as jest.Mock

const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'
let accountSeq = 0

function makeRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function seedAccount(overrides: Partial<typeof schema.accounts.$inferInsert> = {}) {
  accountSeq += 1
  const id = `aaaaaaaa-0000-4000-8000-${String(accountSeq).padStart(12, '0')}`
  const email = overrides.email ?? `owner-${accountSeq}@example.com`
  const [account] = await withoutTenant(async (tx) =>
    tx
      .insert(schema.accounts)
      .values({
        id,
        email,
        passwordHash: PASSWORD_HASH,
        fullName: `Owner ${accountSeq}`,
        phone: `+9655000${String(accountSeq).padStart(4, '0')}`,
        ...overrides,
      })
      .returning()
  )
  mockAccountAuth.mockResolvedValue({
    user: {
      accountId: account.id,
      email: account.email,
    },
  })
  return account
}

function buildCompanyPayload(
  slug: string,
  overrides: Partial<{
    name: string
    businessType: 'retail' | 'restaurant' | 'supermarket' | 'auto_service' | 'dealership'
    country: string
  }> = {}
) {
  return {
    name: overrides.name ?? `Company ${slug}`,
    slug,
    businessType: overrides.businessType ?? 'retail',
    country: overrides.country ?? 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
  }
}

describe('Station 1.7 run 4: company creation default hierarchy (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)

    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (failNextBranchInsert && /^\s*insert\s+into\s+"?branches"?\b/i.test(text)) {
              failNextBranchInsert = false
              throw new Error('Injected branch insert failure')
            }
            return client.query(queryOrText, values)
          },
        }
      },
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await testPool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    failNextBranchInsert = false
    process.env.DATABASE_APP_ROLE = 'app_user'

    await withoutTenant(async (tx) => {
      await tx.execute(sql`TRUNCATE TABLE tenants, accounts CASCADE`)
    })
  })

  it('immediate company POST creates one default active activity and one default active MAIN branch for the new tenant', async () => {
    const account = await seedAccount()

    const res = await createCompany(
      makeRequest(
        'http://localhost/api/account/companies',
        buildCompanyPayload('gulf-motors', {
          name: '  Gulf Motors Co  ',
          businessType: 'auto_service',
        })
      )
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { id: string; slug: string; name: string; isPending: boolean }
    expect(body.isPending).toBe(false)
    expect(body.slug).toBe('gulf-motors')
    expect(body.name).toBe('Gulf Motors Co')

    const state = await withoutTenant(async (tx) => {
      const tenantRows = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, body.id))
      const activityRows = await tx
        .select()
        .from(schema.activities)
        .where(eq(schema.activities.tenantId, body.id))
      const branchRows = await tx
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.tenantId, body.id))
      const membershipRows = await tx
        .select()
        .from(schema.accountTenants)
        .where(eq(schema.accountTenants.tenantId, body.id))
      const subscriptionRows = await tx
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.tenantId, body.id))
      const userRows = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.tenantId, body.id))

      return {
        tenantRows,
        activityRows,
        branchRows,
        membershipRows,
        subscriptionRows,
        userRows,
      }
    })

    expect(state.tenantRows).toHaveLength(1)
    expect(state.activityRows).toHaveLength(1)
    expect(state.activityRows[0]).toMatchObject({
      tenantId: body.id,
      name: 'auto_service',
      businessType: 'auto_service',
      isDefault: true,
      isActive: true,
    })

    expect(state.branchRows).toHaveLength(1)
    expect(state.branchRows[0]).toMatchObject({
      tenantId: body.id,
      activityId: state.activityRows[0].id,
      name: 'Gulf Motors Co',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    expect(state.membershipRows).toHaveLength(1)
    expect(state.membershipRows[0].accountId).toBe(account.id)
    expect(state.subscriptionRows).toHaveLength(1)
    expect(state.userRows).toHaveLength(1)
  })

  it('payment-pending signup creates no activity or branch, activation creates one pair, and repeated activation keeps one pair', async () => {
    const account = await seedAccount()

    // First company consumes the immediate free-trial path so the second enters payment-pending signup.
    const firstRes = await createCompany(
      makeRequest(
        'http://localhost/api/account/companies',
        buildCompanyPayload('first-company', { name: 'First Company', businessType: 'retail' })
      )
    )
    expect(firstRes.status).toBe(201)
    const firstBody = (await firstRes.json()) as { id: string; isPending: boolean }
    expect(firstBody.isPending).toBe(false)

    const pendingRes = await createCompany(
      makeRequest(
        'http://localhost/api/account/companies',
        buildCompanyPayload('second-bistro', { name: 'Second Bistro', businessType: 'restaurant' })
      )
    )
    expect(pendingRes.status).toBe(201)
    const pendingBody = (await pendingRes.json()) as { id: string; slug: string; isPending: boolean }
    expect(pendingBody.isPending).toBe(true)

    const beforeActivation = await withoutTenant(async (tx) => {
      const secondTenant = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.slug, 'second-bistro'))
      const pendingRow = await tx.query.pendingCompanies.findFirst({
        where: eq(schema.pendingCompanies.id, pendingBody.id),
      })
      const allActivities = await tx.select().from(schema.activities)
      const allBranches = await tx.select().from(schema.branches)
      return { secondTenant, pendingRow, allActivities, allBranches }
    })

    expect(beforeActivation.secondTenant).toHaveLength(0)
    expect(beforeActivation.pendingRow).toBeDefined()
    expect(beforeActivation.pendingRow?.status).toBe('pending_payment')
    // Only the first company's single pair exists; pending signup created no activity or branch.
    expect(beforeActivation.allActivities).toHaveLength(1)
    expect(beforeActivation.allActivities[0].tenantId).toBe(firstBody.id)
    expect(beforeActivation.allBranches).toHaveLength(1)
    expect(beforeActivation.allBranches[0].tenantId).toBe(firstBody.id)

    const pendingInput = {
      id: beforeActivation.pendingRow!.id,
      accountId: account.id,
      name: beforeActivation.pendingRow!.name,
      slug: beforeActivation.pendingRow!.slug,
      email: beforeActivation.pendingRow!.email,
      phone: beforeActivation.pendingRow!.phone,
      address: beforeActivation.pendingRow!.address,
      businessType: beforeActivation.pendingRow!.businessType,
      country: beforeActivation.pendingRow!.country,
      dateFormat: beforeActivation.pendingRow!.dateFormat,
      timeFormat: beforeActivation.pendingRow!.timeFormat,
      expiresAt: beforeActivation.pendingRow!.expiresAt,
    }

    const activated = await activateCompanyFromPending(pendingInput)
    expect(activated.tenantSlug).toBe('second-bistro')
    expect(activated.tenantName).toBe('Second Bistro')

    const afterFirstActivation = await withoutTenant(async (tx) => {
      const activityRows = await tx
        .select()
        .from(schema.activities)
        .where(eq(schema.activities.tenantId, activated.tenantId))
      const branchRows = await tx
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.tenantId, activated.tenantId))
      return { activityRows, branchRows }
    })

    expect(afterFirstActivation.activityRows).toHaveLength(1)
    expect(afterFirstActivation.activityRows[0]).toMatchObject({
      tenantId: activated.tenantId,
      name: 'restaurant',
      businessType: 'restaurant',
      isDefault: true,
      isActive: true,
    })
    expect(afterFirstActivation.branchRows).toHaveLength(1)
    expect(afterFirstActivation.branchRows[0]).toMatchObject({
      tenantId: activated.tenantId,
      activityId: afterFirstActivation.activityRows[0].id,
      name: 'Second Bistro',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    // Repeated activation hits the already-processed guard and creates no extra rows.
    await expect(activateCompanyFromPending(pendingInput)).rejects.toMatchObject({
      name: ActivationError.name,
      code: 'ALREADY_PROCESSED',
    })

    const afterSecondActivation = await withoutTenant(async (tx) => {
      const tenantRows = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.slug, 'second-bistro'))
      const activityRows = await tx
        .select()
        .from(schema.activities)
        .where(eq(schema.activities.tenantId, activated.tenantId))
      const branchRows = await tx
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.tenantId, activated.tenantId))
      return { tenantRows, activityRows, branchRows }
    })

    expect(afterSecondActivation.tenantRows).toHaveLength(1)
    expect(afterSecondActivation.activityRows).toHaveLength(1)
    expect(afterSecondActivation.branchRows).toHaveLength(1)
  })

  it('rolls back tenant, activity, membership, and billing rows when branch creation fails in immediate company POST', async () => {
    const account = await seedAccount()

    failNextBranchInsert = true
    let res: Response
    try {
      res = await createCompany(
        makeRequest(
          'http://localhost/api/account/companies',
          buildCompanyPayload('rollback-immediate', {
            name: 'Rollback Immediate Co',
            businessType: 'supermarket',
          })
        )
      )
    } finally {
      failNextBranchInsert = false
    }

    expect(res.status).toBe(500)

    const leftover = await withoutTenant(async (tx) => ({
      tenants: await tx.select().from(schema.tenants),
      activities: await tx.select().from(schema.activities),
      branches: await tx.select().from(schema.branches),
      subscriptions: await tx.select().from(schema.subscriptions),
      accountTenants: await tx.select().from(schema.accountTenants),
      users: await tx.select().from(schema.users),
      tenantUsage: await tx.select().from(schema.tenantUsage),
      account: await tx.query.accounts.findFirst({
        where: eq(schema.accounts.id, account.id),
      }),
    }))

    expect(leftover.tenants).toHaveLength(0)
    expect(leftover.activities).toHaveLength(0)
    expect(leftover.branches).toHaveLength(0)
    expect(leftover.subscriptions).toHaveLength(0)
    expect(leftover.accountTenants).toHaveLength(0)
    expect(leftover.users).toHaveLength(0)
    expect(leftover.tenantUsage).toHaveLength(0)
    expect(leftover.account?.trialUsedAt).toBeNull()
    expect(mockBroadcastAccountChange).not.toHaveBeenCalled()
  })

  it('rolls back tenant, activity, membership, and billing rows when branch creation fails in pending company activation', async () => {
    const account = await seedAccount({ trialUsedAt: new Date() })

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    const [pending] = await withoutTenant(async (tx) =>
      tx
        .insert(schema.pendingCompanies)
        .values({
          accountId: account.id,
          name: 'Rollback Pending Co',
          slug: 'rollback-pending',
          email: account.email,
          phone: null,
          address: null,
          businessType: 'dealership',
          country: 'KW',
          dateFormat: 'YYYY-MM-DD',
          timeFormat: '12h',
          billingCycle: 'yearly',
          status: 'pending_payment',
          expiresAt,
        })
        .returning()
    )

    failNextBranchInsert = true
    try {
      await expect(
        activateCompanyFromPending({
          id: pending.id,
          accountId: account.id,
          name: pending.name,
          slug: pending.slug,
          email: pending.email,
          phone: pending.phone,
          address: pending.address,
          businessType: pending.businessType,
          country: pending.country,
          dateFormat: pending.dateFormat,
          timeFormat: pending.timeFormat,
          expiresAt: pending.expiresAt,
        })
      ).rejects.toMatchObject({
        cause: expect.objectContaining({ message: 'Injected branch insert failure' }),
      })
    } finally {
      failNextBranchInsert = false
    }

    const leftover = await withoutTenant(async (tx) => ({
      tenants: await tx.select().from(schema.tenants),
      activities: await tx.select().from(schema.activities),
      branches: await tx.select().from(schema.branches),
      subscriptions: await tx.select().from(schema.subscriptions),
      accountTenants: await tx.select().from(schema.accountTenants),
      users: await tx.select().from(schema.users),
      tenantUsage: await tx.select().from(schema.tenantUsage),
      accountNotifications: await tx.select().from(schema.accountNotifications),
      pendingRow: await tx.query.pendingCompanies.findFirst({
        where: eq(schema.pendingCompanies.id, pending.id),
      }),
    }))

    expect(leftover.tenants).toHaveLength(0)
    expect(leftover.activities).toHaveLength(0)
    expect(leftover.branches).toHaveLength(0)
    expect(leftover.subscriptions).toHaveLength(0)
    expect(leftover.accountTenants).toHaveLength(0)
    expect(leftover.users).toHaveLength(0)
    expect(leftover.tenantUsage).toHaveLength(0)
    expect(leftover.accountNotifications).toHaveLength(0)
    expect(leftover.pendingRow?.status).toBe('pending_payment')
    expect(mockBroadcastAccountChange).not.toHaveBeenCalled()
  })

  it('assigns the new company default branch to a warehouse and POS profile created afterwards', async () => {
    const account = await seedAccount()

    const companyRes = await createCompany(
      makeRequest(
        'http://localhost/api/account/companies',
        buildCompanyPayload('fresh-store', { name: 'Fresh Store', businessType: 'retail' })
      )
    )
    expect(companyRes.status).toBe(201)
    const company = (await companyRes.json()) as { id: string; slug: string; name: string }

    const setup = await withoutTenant(async (tx) => {
      const [defaultBranch] = await tx
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.tenantId, company.id))
      const [ownerUser] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.tenantId, company.id))
      const [costCenter] = await tx
        .insert(schema.costCenters)
        .values({
          tenantId: company.id,
          name: 'Main Cost Center',
        })
        .returning()
      return { defaultBranch, ownerUser, costCenter }
    })

    expect(setup.defaultBranch).toBeDefined()
    expect(setup.ownerUser).toBeDefined()

    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: setup.ownerUser.id,
        accountId: account.id,
        email: setup.ownerUser.email,
        name: setup.ownerUser.fullName,
        role: 'owner',
        tenantId: company.id,
        tenantSlug: company.slug,
        tenantName: company.name,
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    })

    const warehouseRes = await createWarehouse(
      makeRequest('http://localhost/api/warehouses', {
        name: 'Primary Warehouse',
        code: 'WH01',
        isDefault: true,
      })
    )
    expect(warehouseRes.status).toBe(200)
    const warehouseBody = (await warehouseRes.json()) as { id: string; branchId: string | null }
    expect(warehouseBody.branchId).toBe(setup.defaultBranch.id)

    const profileRes = await createPosProfile(
      makeRequest('http://localhost/api/pos-profiles', {
        name: 'Front Register',
        warehouseId: warehouseBody.id,
        costCenterId: setup.costCenter.id,
        userIds: [setup.ownerUser.id],
      })
    )
    expect(profileRes.status).toBe(200)
    const profileBody = (await profileRes.json()) as { id: string; branchId: string | null }
    expect(profileBody.branchId).toBe(setup.defaultBranch.id)

    const persisted = await withoutTenant(async (tx) => {
      const [warehouseRow] = await tx
        .select()
        .from(schema.warehouses)
        .where(eq(schema.warehouses.id, warehouseBody.id))
      const [profileRow] = await tx
        .select()
        .from(schema.posProfiles)
        .where(eq(schema.posProfiles.id, profileBody.id))
      return { warehouseRow, profileRow }
    })

    expect(persisted.warehouseRow?.branchId).toBe(setup.defaultBranch.id)
    expect(persisted.profileRow?.branchId).toBe(setup.defaultBranch.id)
  })
})
