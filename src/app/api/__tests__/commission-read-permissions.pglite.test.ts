/** @jest-environment node */

/**
 * SEC-COMM-1: the legacy commission reads (payouts, rates, one commission)
 * answer only people who manage commissions. A cashier is refused with 403
 * before anything is read; staff read their own commissions through
 * /api/my/commissions. Another company sees none of these rows.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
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
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// The refusal must come before any read: every read of these routes opens the
// tenant context, so a refused request never calls withTenant.
jest.mock('@/lib/db', () => {
  const actual = jest.requireActual('@/lib/db')
  return { ...actual, withTenant: jest.fn(actual.withTenant) }
})

import { authWithCompany } from '@/lib/auth'
import { withTenant, withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listPayouts } from '@/app/api/commission-payouts/route'
import { GET as getPayout } from '@/app/api/commission-payouts/[id]/route'
import { GET as listRates } from '@/app/api/commission-rates/route'
import { GET as getRate } from '@/app/api/commission-rates/[id]/route'
import { GET as getCommission } from '@/app/api/commissions/[id]/route'

const TENANT_A = '11111111-1111-4111-8111-0000000000c1'
const TENANT_B = '11111111-1111-4111-8111-0000000000c2'
const MANAGER_ID = '22222222-2222-4222-8222-0000000000c1'
const CASHIER_ID = '22222222-2222-4222-8222-0000000000c2'
const OTHER_OWNER_ID = '22222222-2222-4222-8222-0000000000c3'
const RATE_ID = '33333333-3333-4333-8333-0000000000c1'
const COMMISSION_ID = '44444444-4444-4444-8444-0000000000c1'
const PAYOUT_ID = '55555555-5555-4555-8555-0000000000c1'

function sessionOf(userId: string, tenantId: string, role: string) {
  return {
    user: {
      id: userId, accountId: null, email: `${role}@commission-read.test`, name: role, role,
      tenantId, tenantSlug: tenantId === TENANT_A ? 'commission-a' : 'commission-b', tenantName: 'Co',
      businessType: 'retail', aiEnabled: false, isSuperAdmin: false, isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

const get = (url: string) => new NextRequest(`http://localhost${url}`)
const byId = (id: string) => ({ params: Promise.resolve({ id }) })

/**
 * Every read of the family, as the person currently signed in. One at a time:
 * PGlite has one connection, so each request gets a tenant context of its own.
 */
async function readAll() {
  return [
    await listPayouts(get('/api/commission-payouts')),
    await getPayout(get(`/api/commission-payouts/${PAYOUT_ID}`), byId(PAYOUT_ID)),
    await listRates(get('/api/commission-rates')),
    await getRate(get(`/api/commission-rates/${RATE_ID}`), byId(RATE_ID)),
    await getCommission(get(`/api/commissions/${COMMISSION_ID}`), byId(COMMISSION_ID)),
  ]
}

describe('legacy commission reads need manageCommissions (PGlite)', () => {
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
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Commission A', slug: 'commission-a', email: 'a@commission-read.test' },
        { id: TENANT_B, name: 'Commission B', slug: 'commission-b', email: 'b@commission-read.test' },
      ])
      await tx.insert(schema.users).values([
        { id: MANAGER_ID, tenantId: TENANT_A, email: 'manager@commission-read.test', passwordHash: 'h', fullName: 'Manager', role: 'manager', accessMode: 'company', isActive: true },
        { id: CASHIER_ID, tenantId: TENANT_A, email: 'cashier@commission-read.test', passwordHash: 'h', fullName: 'Cashier', role: 'cashier', accessMode: 'company', isActive: true },
        { id: OTHER_OWNER_ID, tenantId: TENANT_B, email: 'owner@commission-read.test', passwordHash: 'h', fullName: 'Other owner', role: 'owner', accessMode: 'company', isActive: true },
      ])
      await tx.insert(schema.commissionRates).values({ id: RATE_ID, tenantId: TENANT_A, userId: CASHIER_ID, rate: '5.000' })
      await tx.insert(schema.commissions).values({
        id: COMMISSION_ID, tenantId: TENANT_A, userId: CASHIER_ID, amount: '100.000', rate: '5.000', rateType: 'percentage', commissionAmount: '5.000',
      })
      await tx.insert(schema.commissionPayouts).values({
        id: PAYOUT_ID, tenantId: TENANT_A, payoutNo: 'CP-0001', userId: CASHIER_ID, totalAmount: '5.000', commissionsCount: 1,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('answers a manager', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(MANAGER_ID, TENANT_A, 'manager'))

    const responses = await readAll()

    expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 200])
    const [payouts, payout] = await Promise.all([responses[0].json(), responses[1].json()])
    expect(JSON.stringify(payouts)).toContain('CP-0001')
    expect(payout.payoutNo ?? payout.payout?.payoutNo).toBe('CP-0001')
  })

  it('refuses a cashier with 403 and returns none of the amounts', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(CASHIER_ID, TENANT_A, 'cashier'))
    ;(withTenant as jest.Mock).mockClear()

    const responses = await readAll()

    expect(withTenant).not.toHaveBeenCalled()

    expect(responses.map((res) => res.status)).toEqual([403, 403, 403, 403, 403])
    for (const res of responses) {
      const text = JSON.stringify(await res.json())
      expect(text).not.toContain('CP-0001')
      expect(text).not.toContain('5.000')
    }
  })

  it('shows another company none of the rows', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(OTHER_OWNER_ID, TENANT_B, 'owner'))

    const [payouts, payout, rates, rate, commission] = await readAll()

    expect([payouts.status, payout.status, rates.status, rate.status, commission.status]).toEqual([200, 404, 200, 404, 404])
    const [payoutList, rateList] = [await payouts.json(), await rates.json()]
    expect(payoutList.data ?? payoutList).toEqual([])
    expect(rateList.data ?? rateList).toEqual([])
  })
})
