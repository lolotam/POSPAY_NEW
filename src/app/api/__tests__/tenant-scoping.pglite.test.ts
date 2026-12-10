/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})
import crypto from 'crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { requireQuota } from '@/lib/db/storage-quota'
import { GET as listTenantInvites } from '@/app/api/users/invites/route'
import { POST as createTenantUser } from '@/app/api/users/route'
import { GET as getCompanySubscription } from '@/app/api/company/subscription/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockSendStaffInviteEmail = sendStaffInviteEmail as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const PLAN_ID = '44444444-4444-4444-8444-44444444444a'

const MANAGER_A_ID = '55555555-5555-4555-8555-55555555555a'
const MANAGER_B_ID = '55555555-5555-4555-8555-55555555555b'

function buildManagerSession(tenantId: string, role: string = 'manager') {
  return {
    user: {
      // The routes read the row of the caller inside the transaction (QA-021,
      // fix round 2), so the session names a person that exists in the company.
      id: tenantId === TENANT_A_ID ? MANAGER_A_ID : MANAGER_B_ID,
      email: 'manager@example.com',
      name: 'Manager User',
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A_ID ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A_ID ? 'Tenant A' : 'Tenant B',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

describe('Explicit tenant scoping in routes (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    // Seed global account, pricing tiers, and two tenants A & B
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Primary Owner',
      phone: '+15550000001',
    })

    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '50.000',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Tenant A Store',
        slug: 'tenant-a-store',
        email: 'a@example.com',
        primaryOwnerId: ACCOUNT_ID,
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B Store',
        slug: 'tenant-b-store',
        email: 'b@example.com',
        primaryOwnerId: ACCOUNT_ID,
      },
    ])

    // The person the sessions of this suite act as: the routes read the row of
    // the caller inside the transaction (QA-021, fix round 2).
    await testDb.insert(schema.users).values([
      {
        id: MANAGER_A_ID,
        tenantId: TENANT_A_ID,
        email: 'manager-a@example.com',
        passwordHash: 'hash',
        fullName: 'Manager A',
        role: 'manager',
        isActive: true,
      },
      {
        id: MANAGER_B_ID,
        tenantId: TENANT_B_ID,
        email: 'manager-b@example.com',
        passwordHash: 'hash',
        fullName: 'Manager B',
        role: 'manager',
        isActive: true,
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockRequireQuota.mockResolvedValue(null)
    mockSendStaffInviteEmail.mockResolvedValue({ success: true })
    await testDb.delete(schema.staffInvites)
    await testDb.delete(schema.subscriptions)
  })

  // Regression: H1 GET /api/users/invites must filter by current tenant and omit secret token
  describe('H1: GET /api/users/invites tenant isolation and token redaction', () => {
    it('returns only invites assigned to tenant A, excludes tenant-B-only invites, and omits token', async () => {
      const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      await testDb.insert(schema.staffInvites).values([
        {
          email: 'only-a@example.com',
          token: 'secret-token-a',
          tenantAssignments: [{ tenantId: TENANT_A_ID, role: 'cashier' }],
          invitedBy: ACCOUNT_ID,
          expiresAt: future,
        },
        {
          email: 'only-b@example.com',
          token: 'secret-token-b',
          tenantAssignments: [{ tenantId: TENANT_B_ID, role: 'cashier' }],
          invitedBy: ACCOUNT_ID,
          expiresAt: future,
        },
        {
          email: 'both-ab@example.com',
          token: 'secret-token-ab',
          tenantAssignments: [
            { tenantId: TENANT_B_ID, role: 'manager' },
            { tenantId: TENANT_A_ID, role: 'technician' },
          ],
          invitedBy: ACCOUNT_ID,
          expiresAt: future,
        },
      ])

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID))

      const response = await listTenantInvites()
      expect(response.status).toBe(200)

      const body = (await response.json()) as Array<Record<string, unknown>>
      const emails = body.map((item) => item.email).sort()
      expect(emails).toEqual(['both-ab@example.com', 'only-a@example.com'])

      for (const item of body) {
        expect('token' in item).toBe(false)
      }
    })
  })

  // Regression: I-2 duplicate invite check must be scoped to the current tenant's assignments
  describe('I-2: POST /api/users duplicate invite check is tenant-scoped', () => {
    it('rejects when email already has a pending invite including tenant A (even alongside tenant B)', async () => {
      const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      await testDb.insert(schema.staffInvites).values({
        email: 'shared@example.com',
        token: 'token-b-and-a',
        tenantAssignments: [
          { tenantId: TENANT_B_ID, role: 'cashier' },
          { tenantId: TENANT_A_ID, role: 'cashier' },
        ],
        invitedBy: ACCOUNT_ID,
        expiresAt: future,
      })

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID))

      const request = new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'shared@example.com', role: 'cashier' }),
      })

      const response = await createTenantUser(request)
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'An invitation has already been sent to this email' })
    })

    it('succeeds when email only has a pending invite for tenant B and creates a separate invite for tenant A', async () => {
      const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      const [tenantBInvite] = await testDb
        .insert(schema.staffInvites)
        .values({
          email: 'cross-tenant@example.com',
          token: 'token-b-only',
          tenantAssignments: [{ tenantId: TENANT_B_ID, role: 'manager' }],
          invitedBy: ACCOUNT_ID,
          expiresAt: future,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID))

      const request = new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'cross-tenant@example.com', role: 'cashier' }),
      })

      const response = await createTenantUser(request)
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.mode).toBe('invited')

      const allInvites = await testDb
        .select()
        .from(schema.staffInvites)
        .where(eq(schema.staffInvites.email, 'cross-tenant@example.com'))

      expect(allInvites).toHaveLength(2)

      const untouchedB = allInvites.find((inv) => inv.id === tenantBInvite.id)
      expect(untouchedB?.tenantAssignments).toEqual([{ tenantId: TENANT_B_ID, role: 'manager' }])

      const newInviteA = allInvites.find((inv) => inv.id !== tenantBInvite.id)
      expect(newInviteA?.tenantAssignments).toEqual([{ tenantId: TENANT_A_ID, role: 'cashier' }])
    })
  })

  // Regression: F1 GET /api/company/subscription must explicitly filter subscriptions by session tenantId
  describe('F1: GET /api/company/subscription explicit tenant filter', () => {
    it("returns tenant A's subscription and never tenant B's when B is inserted first", async () => {
      // Insert B first so an unfiltered findFirst would return B
      await testDb.insert(schema.subscriptions).values({
        tenantId: TENANT_B_ID,
        billingAccountId: ACCOUNT_ID,
        planId: PLAN_ID,
        status: 'past_due',
        cancelAtPeriodEnd: true,
      })

      await testDb.insert(schema.subscriptions).values({
        tenantId: TENANT_A_ID,
        billingAccountId: ACCOUNT_ID,
        planId: PLAN_ID,
        status: 'active',
        cancelAtPeriodEnd: false,
      })

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID))

      const response = await getCompanySubscription()
      expect(response.status).toBe(200)

      const body = await response.json()
      expect(body.status).toBe('active')
      expect(body.planName).toBe('Standard')
      expect(body.cancelAtPeriodEnd).toBe(false)
    })
  })
})
