/** @jest-environment node */

/**
 * The guards of the commission engine of the salon key ONLY on the business
 * type of the company.
 *
 * A company that is not a salon never owns the engine of the salon, not even
 * when its rows carry the activation of the engine: the guard of the routes
 * and of the pages reads the business type of the company and nothing else.
 * The activation table says that the engine is running in the company, and it
 * never opens a screen of the salon to a company that is not a salon.
 *
 * The company of this test is a supermarket WITH a row of the activation
 * table, and it gets 404 from the plans, from the statements and from the
 * pages of the module.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async () => '33333333-3333-4333-8333-3333333333c1'),
  resolveUserId: jest.fn(async () => '33333333-3333-4333-8333-3333333333c1'),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

// The pages answer "not found" with the helper of the router.
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  usePathname: () => '/c/acme/settings/commission-plans',
  useParams: () => ({ slug: 'acme' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

// The screens of the module are not the subject of this test.
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock('@/components/commissions/SalonStatementAccessGate', () => ({
  SalonStatementAccessGate: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock('@/components/commissions/CommissionSettlementsScreen', () => ({
  CommissionSettlementsScreen: () => null,
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listPlans } from '@/app/api/commission-plans/route'
import { GET as listPlanStaffOptions } from '@/app/api/commission-plans/staff-options/route'
import { GET as listStatements } from '@/app/api/salon-statements/route'
import { GET as listPayable } from '@/app/api/salon-statements/payable/route'
import CommissionPlansLayout from '@/app/c/[slug]/settings/commission-plans/layout'
import CommissionSettlementsPage from '@/app/c/[slug]/accounting/commission-settlements/page'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '33333333-3333-4333-8333-3333333333c1'
const ACT_ID = '44444444-4444-4444-8444-4444444444c1'
const BRANCH_ID = '55555555-5555-4555-8555-5555555555c1'

/** A session of a company of the given business type. */
function sessionOf(businessType: string) {
  return {
    user: {
      id: OWNER_ID,
      accountId: null,
      email: 'owner@supermarket.test',
      name: 'Owner',
      role: 'owner',
      customRoleId: null,
      tenantId: TENANT_ID,
      tenantSlug: 'supermarket',
      tenantName: 'Supermarket',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function request(url: string): NextRequest {
  return new NextRequest(new Request('http://localhost' + url, { method: 'GET' }))
}

describe('the commission engine of the salon belongs to a salon company only (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Supermarket Co',
        slug: 'supermarket',
        email: 'owner@supermarket.test',
        businessType: 'supermarket',
        aiEnabled: true,
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'supermarket',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values({
        id: OWNER_ID,
        tenantId: TENANT_ID,
        email: 'owner@supermarket.test',
        passwordHash: 'h',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })
      // The row of the activation of the engine of the salon: the company
      // carries it, and it still does not own the engine.
      await tx.insert(schema.salonCommissionActivations).values({
        tenantId: TENANT_ID,
        epoch: 1,
        activatedAt: new Date('2026-01-01T00:00:00.000Z'),
        writerVersion: 'salon-4-5/1',
        poolZone: 'Asia/Kuwait',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('supermarket'))
  })

  it('the company of the test is a supermarket with a row of the activation table', async () => {
    const rows = await withoutTenant((tx) =>
      tx
        .select({ businessType: schema.tenants.businessType })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, TENANT_ID)),
    )
    expect(rows).toEqual([{ businessType: 'supermarket' }])

    const activations = await withoutTenant((tx) =>
      tx
        .select({ tenantId: schema.salonCommissionActivations.tenantId })
        .from(schema.salonCommissionActivations),
    )
    expect(activations).toEqual([{ tenantId: TENANT_ID }])
  })

  it('answers 404 from the plans of the company', async () => {
    const response = await listPlans(request('/api/commission-plans'))
    expect(response.status).toBe(404)
  })

  it('answers 404 from the staff picker of the plans', async () => {
    const response = await listPlanStaffOptions()
    expect(response.status).toBe(404)
  })

  it('answers 404 from the statements of the company', async () => {
    const response = await listStatements(request('/api/salon-statements'))
    expect(response.status).toBe(404)
  })

  it('answers 404 from the payable queue of the settlements', async () => {
    const response = await listPayable(request('/api/salon-statements/payable?month=2026-11'))
    expect(response.status).toBe(404)
  })

  it('answers not found from the pages of the plans', async () => {
    await expect(CommissionPlansLayout({ children: 'the plans' })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('answers not found from the page of the settlements', async () => {
    await expect(CommissionSettlementsPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
