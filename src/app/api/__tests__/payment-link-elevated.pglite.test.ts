/** @jest-environment node */

/**
 * Station 1.9c.ii, Part B (R-B5): the payment link of a sale.
 *
 * The link is created for the money that is really still due on the sale. A
 * person whose scope is branch A may create a link for a sale of branch A, and
 * the money another branch already settled (a return that was posted in branch
 * B) has to be out of the amount of the link: a link that asked the customer
 * for money that was already taken would collect it twice.
 *
 * The fixture:
 *
 *   total of the sale            100.000
 *   payment of branch A           40.000
 *   voucher allocated here        10.000
 *   return posted in branch B    -30.000
 *
 * The real amount that is still due is 20.000.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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
  auth: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

// The provider is never called by a test: the checkout of the provider is a
// seam, so the amount the route asked the provider for can be read.
const checkoutCalls: Array<{ amountMinor: bigint | number; currency: string; orderRef: string }> = []

jest.mock('@/lib/payments/gateways/index', () => {
  const actual = jest.requireActual('@/lib/payments/gateways/index')
  return {
    ...actual,
    createGateway: jest.fn(() => ({
      createCheckout: jest.fn(async (input: { amountMinor: bigint | number; currency: string; orderRef: string }) => {
        checkoutCalls.push(input)
        return {
          redirectUrl: 'https://provider.test/checkout/1',
          providerRef: 'PROVIDER-REF-1',
          currency: input.currency,
        }
      }),
    })),
  }
})

// The secrets of a connection are encrypted at rest and are read with the
// privileged client; the connection itself is not what this test is about.
jest.mock('@/lib/payments/gateways/db-connection-source', () => {
  const actual = jest.requireActual('@/lib/payments/gateways/db-connection-source')
  return {
    ...actual,
    loadTenantConnection: jest.fn(async () => ({
      id: 'connection-1:sandbox',
      ownerScope: 'tenant' as const,
      tenantId: '11111111-1111-4111-8111-1111111111c1',
      provider: 'myfatoorah' as const,
      mode: 'sandbox' as const,
      baseCurrency: 'KWD',
      credentials: { apiKey: 'test-key', webhookSecret: 'test-secret' },
      webhookUrl: 'https://app.test/api/webhooks/myfatoorah',
    })),
  }
})

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createPaymentLink } from '@/app/api/sales/[id]/payment-link/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const USER_A = '22222222-2222-4222-8222-2222222222c2'
const ACT_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444c1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444c2'
const WH_A = '55555555-5555-4555-8555-5555555555c1'
const WH_B = '55555555-5555-4555-8555-5555555555c2'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666c1'
const SALE_A = '77777777-7777-4777-8777-7777777777c1'
const RETURN_B = '77777777-7777-4777-8777-7777777777c2'
const PAYMENT_ENTRY = '88888888-8888-4888-8888-8888888888c1'
const CONNECTION_ID = '99999999-9999-4999-8999-9999999999c1'

function actAs(userId: string, role: 'owner' | 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@link-scope.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'link-scope',
      tenantName: 'Link Scope',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function postReq(id: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${id}/payment-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('Station 1.9c.ii: the payment link of a sale (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.test'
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
        name: 'Link Scope',
        slug: 'link-scope',
        email: 'owner@link-scope.test',
        currency: 'KWD',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@link-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@link-scope.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Customer',
        balance: '0.000',
      })

      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          warehouseId: WH_A,
          invoiceNo: 'INV-L-1',
          subtotal: '100.000',
          total: '100.000',
          paidAmount: '40.000',
          status: 'partial',
          customerId: CUSTOMER_ID,
        },
        {
          id: RETURN_B,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          warehouseId: WH_B,
          invoiceNo: 'RET-L-1',
          subtotal: '-30.000',
          total: '-30.000',
          paidAmount: '0.000',
          status: 'completed',
          isReturn: true,
          returnAgainst: SALE_A,
          originalBranchId: BRANCH_A,
          customerId: CUSTOMER_ID,
        },
      ])

      await tx.insert(schema.payments).values({
        tenantId: TENANT_ID,
        saleId: SALE_A,
        branchId: BRANCH_A,
        amount: '40.000',
        method: 'cash',
        receivedBy: USER_A,
      })

      await tx.insert(schema.paymentEntries).values({
        id: PAYMENT_ENTRY,
        tenantId: TENANT_ID,
        entryNumber: 'PE-L-1',
        paymentType: 'receive',
        postingDate: '2026-12-10',
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        paidAmount: '10.000',
        receivedAmount: '10.000',
        totalAllocatedAmount: '10.000',
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.paymentEntryReferences).values({
        tenantId: TENANT_ID,
        paymentEntryId: PAYMENT_ENTRY,
        referenceType: 'sale',
        referenceId: SALE_A,
        totalAmount: '10.000',
        outstandingAmount: '0.000',
        allocatedAmount: '10.000',
      })

      await tx.insert(schema.paymentConnections).values({
        id: CONNECTION_ID,
        tenantId: TENANT_ID,
        provider: 'myfatoorah',
        mode: 'sandbox',
        label: 'Test connection',
        baseCurrency: 'KWD',
        createdBy: OWNER_ID,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    checkoutCalls.length = 0
    // Every case starts without a link of its own, so no case depends on the
    // link another case created: the open link of a sale is what the route
    // hands out again instead of starting a second checkout.
    await withoutTenant(async (tx) => {
      await tx.delete(schema.gatewayTransactions)
    })
  })

  it('creates the link of a scoped person for the money that is really still due', async () => {
    actAs(USER_A, 'manager')

    const res = await createPaymentLink(postReq(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(res.status).toBe(200)

    const body = (await res.json()) as { amount: string; url: string; orderRef: string }
    // The return that was posted in branch B already took 30.000 of the
    // receivable down: the link asks the customer for 20.000 and not for the
    // 50.000 the money of branch A alone would leave.
    expect(body.amount).toBe('20.000')
    expect(body.url).toBe('https://provider.test/checkout/1')

    // The provider was asked for the same money.
    expect(checkoutCalls).toHaveLength(1)
    expect(Number(checkoutCalls[0].amountMinor)).toBe(20000)
    expect(checkoutCalls[0].currency).toBe('KWD')

    const [row] = await withoutTenant(async (tx) =>
      tx.select().from(schema.gatewayTransactions).where(eq(schema.gatewayTransactions.orderRef, body.orderRef)),
    )
    expect(row.amount).toBe('20.000')
    expect(row.status).toBe('pending')
  })

  it('refuses an amount that is over the real outstanding of the sale', async () => {
    actAs(USER_A, 'manager')

    const res = await createPaymentLink(postReq(SALE_A, { provider: 'myfatoorah', amount: 30 }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(res.status).toBe(400)

    const body = (await res.json()) as { code?: string; outstanding?: string }
    expect(body.code).toBe('AMOUNT_OVER_OUTSTANDING')
    expect(body.outstanding).toBe('20.000')

    // The refused request asked no provider for a checkout and wrote no link.
    expect(checkoutCalls).toHaveLength(0)
    const rows = await withoutTenant(async (tx) =>
      tx.select().from(schema.gatewayTransactions).where(eq(schema.gatewayTransactions.saleId, SALE_A)),
    )
    expect(rows).toHaveLength(0)
  })

  it('creates the link of a company person for the money that is really still due', async () => {
    // The case of the company person creates its own link: it does not read
    // the link another case left on the sale.
    actAs(OWNER_ID, 'owner')

    const res = await createPaymentLink(postReq(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(res.status).toBe(200)

    const body = (await res.json()) as { amount: string; url: string; orderRef: string }
    expect(body.amount).toBe('20.000')
    expect(body.url).toBe('https://provider.test/checkout/1')

    expect(checkoutCalls).toHaveLength(1)
    expect(Number(checkoutCalls[0].amountMinor)).toBe(20000)

    const [row] = await withoutTenant(async (tx) =>
      tx.select().from(schema.gatewayTransactions).where(eq(schema.gatewayTransactions.orderRef, body.orderRef)),
    )
    expect(row.amount).toBe('20.000')
    expect(row.status).toBe('pending')
  })

  it('hands the open link out again instead of starting a second checkout', async () => {
    actAs(USER_A, 'manager')

    const first = await createPaymentLink(postReq(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(first.status).toBe(200)

    const second = await createPaymentLink(postReq(SALE_A, { provider: 'myfatoorah' }), {
      params: Promise.resolve({ id: SALE_A }),
    })
    expect(second.status).toBe(409)
    const body = (await second.json()) as { code?: string }
    expect(body.code).toBe('PAYMENT_IN_PROGRESS')

    // The second request asked no provider for a checkout.
    expect(checkoutCalls).toHaveLength(1)
  })
})
