/** @jest-environment node */

/**
 * Station 4.5, step 5: the activation record of a company is provisioned inside
 * the transaction that creates the company (docs/pospay/specs/salon-4-5-plan.md,
 * section 2.4, item 4, and the activation fixtures of section 3).
 *
 * Both creation paths are exercised: the first-company flow of
 * POST /api/account/companies and activateCompanyFromPending, the latter in its
 * own transaction and in the transaction of its caller.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool, applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let failNextActivationInsert = false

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
}))

jest.mock('@/lib/files/storage', () => ({
  deleteTenantFiles: jest.fn(async () => 0),
}))

import { accountAuth } from '@/lib/auth/account-auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { activateCompanyFromPending } from '@/lib/billing/activate-company'
import { initializeSalonActivation } from '@/lib/commissions/activation'
import type { TenantDb } from '@/lib/db/tenant-context'

const mockAccountAuth = accountAuth as jest.Mock

const PASSWORD_HASH = '$2b$10$placeholderhashforseedonly0000000000000000000000'
let accountSeq = 0

function makeRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function seedAccount() {
  accountSeq += 1
  const id = `aaaaaaaa-0000-4000-8000-${String(accountSeq).padStart(12, '0')}`
  const [account] = await withoutTenant(async (tx) =>
    tx
      .insert(schema.accounts)
      .values({
        id,
        email: `owner-${accountSeq}@example.com`,
        passwordHash: PASSWORD_HASH,
        fullName: `Owner ${accountSeq}`,
        phone: `+9655000${String(accountSeq).padStart(4, '0')}`,
      })
      .returning(),
  )
  mockAccountAuth.mockResolvedValue({ user: { accountId: account.id, email: account.email } })
  return account
}

function buildCompanyPayload(slug: string, businessType = 'salon') {
  return {
    name: `Company ${slug}`,
    slug,
    businessType,
    country: 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
  }
}

async function activationsOf(tenantId: string) {
  return withoutTenant(async (tx) =>
    tx
      .select()
      .from(schema.salonCommissionActivations)
      .where(eq(schema.salonCommissionActivations.tenantId, tenantId)),
  )
}

describe('station 4.5 step 5: the activation record of a new company (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applySalon45Draft(pglite)
    const basePool = pgliteAsPool(pglite)

    testPool = {
      connect: async () => {
        const client = await basePool.connect()
        return {
          release: () => client.release(),
          async query(queryOrText: QueryConfig, values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            if (failNextActivationInsert && /insert\s+into\s+"?salon_commission_activations"?/i.test(text)) {
              failNextActivationInsert = false
              throw new Error('Injected activation insert failure')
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
    failNextActivationInsert = false
    process.env.DATABASE_APP_ROLE = 'app_user'

    await withoutTenant(async (tx) => {
      await tx.execute(sql`TRUNCATE TABLE tenants, accounts CASCADE`)
    })
  })

  it('provisions exactly one epoch-1 record in the transaction of the first-company route', async () => {
    const account = await seedAccount()

    const res = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('salon-first')),
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { id: string; isPending: boolean }
    expect(body.isPending).toBe(false)

    const [tenant] = await withoutTenant(async (tx) =>
      tx.select().from(schema.tenants).where(eq(schema.tenants.id, body.id)),
    )
    const records = await activationsOf(body.id)

    expect(records).toHaveLength(1)
    expect(records[0].epoch).toBe(1)
    expect(records[0].poolZone).toBe(tenant.timezone)
    expect(records[0].writerVersion.length).toBeGreaterThan(0)
    expect(typeof records[0].activatedAt.getTime()).toBe('number')
    expect(account.id).toBe(tenant.primaryOwnerId)

    // The record starts the pooled month at zero: nothing is accumulated yet.
    const periods = await withoutTenant(async (tx) =>
      tx.select().from(schema.salonCommissionPeriods).where(eq(schema.salonCommissionPeriods.tenantId, body.id)),
    )
    expect(periods).toEqual([])
  })

  it('provisions the record in the own transaction of activateCompanyFromPending', async () => {
    const account = await seedAccount()

    const firstRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('first-for-pending')),
    )
    expect(firstRes.status).toBe(201)

    const pendingRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('pending-salon')),
    )
    expect(pendingRes.status).toBe(201)
    const pendingBody = (await pendingRes.json()) as { id: string; isPending: boolean }
    expect(pendingBody.isPending).toBe(true)

    // A pending company without a created tenant carries no record yet.
    expect(await activationsOf(pendingBody.id)).toEqual([])

    const pendingRow = await withoutTenant(async (tx) =>
      tx.query.pendingCompanies.findFirst({ where: eq(schema.pendingCompanies.id, pendingBody.id) }),
    )

    const activated = await activateCompanyFromPending({
      id: pendingRow!.id,
      accountId: account.id,
      name: pendingRow!.name,
      slug: pendingRow!.slug,
      email: pendingRow!.email,
      phone: pendingRow!.phone,
      address: pendingRow!.address,
      businessType: pendingRow!.businessType,
      country: pendingRow!.country,
      dateFormat: pendingRow!.dateFormat,
      timeFormat: pendingRow!.timeFormat,
      expiresAt: pendingRow!.expiresAt,
    })

    const [tenant] = await withoutTenant(async (tx) =>
      tx.select().from(schema.tenants).where(eq(schema.tenants.id, activated.tenantId)),
    )
    const records = await activationsOf(activated.tenantId)

    expect(records).toHaveLength(1)
    expect(records[0].epoch).toBe(1)
    expect(records[0].poolZone).toBe(tenant.timezone)
  })

  it('provisions the record inside the caller-owned transaction of activateCompanyFromPending', async () => {
    const account = await seedAccount()

    await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('first-for-caller')),
    )
    const pendingRes = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('caller-salon')),
    )
    const pendingBody = (await pendingRes.json()) as { id: string }
    const pendingRow = await withoutTenant(async (tx) =>
      tx.query.pendingCompanies.findFirst({ where: eq(schema.pendingCompanies.id, pendingBody.id) }),
    )

    const seen = await withoutTenant(async (tx) => {
      const activated = await activateCompanyFromPending(
        {
          id: pendingRow!.id,
          accountId: account.id,
          name: pendingRow!.name,
          slug: pendingRow!.slug,
          email: pendingRow!.email,
          phone: pendingRow!.phone,
          address: pendingRow!.address,
          businessType: pendingRow!.businessType,
          country: pendingRow!.country,
          dateFormat: pendingRow!.dateFormat,
          timeFormat: pendingRow!.timeFormat,
          expiresAt: pendingRow!.expiresAt,
        },
        undefined,
        12,
        tx as unknown as Parameters<typeof activateCompanyFromPending>[3],
      )
      // The record is visible inside the transaction that is not committed yet.
      const inside = await tx
        .select()
        .from(schema.salonCommissionActivations)
        .where(eq(schema.salonCommissionActivations.tenantId, activated.tenantId))
      return inside
    })

    expect(seen).toHaveLength(1)
    expect(seen[0].epoch).toBe(1)
  })

  it('rolls the whole company creation back when the initializer fails', async () => {
    await seedAccount()
    failNextActivationInsert = true

    const res = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('salon-rollback')),
    )
    expect(res.status).toBe(500)

    const state = await withoutTenant(async (tx) => ({
      tenants: await tx.select().from(schema.tenants).where(eq(schema.tenants.slug, 'salon-rollback')),
      branches: await tx.select().from(schema.branches),
      activations: await tx.select().from(schema.salonCommissionActivations),
    }))

    expect(state.tenants).toEqual([])
    expect(state.branches).toEqual([])
    expect(state.activations).toEqual([])
  })

  it('never replaces the fixed pool zone of a record that already exists', async () => {
    const account = await seedAccount()

    const res = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('salon-fixed-zone')),
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { id: string }

    const [created] = await activationsOf(body.id)

    // The company changes its timezone after the record was fixed.
    await withoutTenant(async (tx) => {
      await tx.update(schema.tenants).set({ timezone: 'Asia/Dubai' }).where(eq(schema.tenants.id, body.id))
    })

    await withoutTenant(async (tx) => {
      await initializeSalonActivation(tx as unknown as TenantDb, body.id)
    })

    const after = await activationsOf(body.id)
    expect(after).toHaveLength(1)
    expect(after[0].poolZone).toBe(created.poolZone)
    expect(after[0].activatedAt.getTime()).toBe(created.activatedAt.getTime())
    expect(account.id).toBeDefined()
  })

  it('refuses to initialize a company whose persisted timezone is not an IANA zone', async () => {
    const account = await seedAccount()

    const res = await createCompany(
      makeRequest('http://localhost/api/account/companies', buildCompanyPayload('salon-bad-zone')),
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { id: string }

    await withoutTenant(async (tx) => {
      await tx.delete(schema.salonCommissionActivations).where(eq(schema.salonCommissionActivations.tenantId, body.id))
      await tx.update(schema.tenants).set({ timezone: 'Mars/Olympus' }).where(eq(schema.tenants.id, body.id))
    })

    await expect(
      withoutTenant(async (tx) => {
        await initializeSalonActivation(tx as unknown as TenantDb, body.id)
      }),
    ).rejects.toThrow()

    expect(await activationsOf(body.id)).toEqual([])
    expect(account.id).toBeDefined()
  })
})
