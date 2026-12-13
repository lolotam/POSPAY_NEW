/** @jest-environment node */

/**
 * Station 2.7d (T039): the money of a sale of two tenants.
 *
 * The suite runs against a real PGlite database with two tenants that have
 * their own settings, their own branches and their own invoices. It proves
 * that the amount of an invoice keeps every digit of its column, that the
 * branch of the invoice is the branch the scope of the person is read
 * against, and that the larger synthetic fixture stays outside the column of
 * the invoice.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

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

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getSale } from '@/app/api/sales/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333331'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_B = '33333333-3333-4333-8333-333333333332'

const ACT_A = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_B = 'bbbb1111-1111-4111-8111-111111111111'

const BRANCH_A = 'aaaa2222-2222-4222-8222-222222222221'
const BRANCH_A_OTHER = 'aaaa2222-2222-4222-8222-222222222222'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222221'

const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_OTHER = 'cccc1111-1111-4111-8111-111111111112'
const CUST_A = 'e2000000-0000-4000-8000-000000000001'
const ACCOUNT_A = 'e4000000-0000-4000-8000-000000000001'

/** The invoice of the first tenant, with an amount at the capacity of its column. */
const SALE_A = 'f2000000-0000-4000-8000-000000000001'
/** The invoice of the first tenant in a branch outside the scope of the person. */
const SALE_A_OTHER = 'f2000000-0000-4000-8000-000000000002'
/** The invoice of the second tenant. */
const SALE_B = 'f2000000-0000-4000-8000-000000000003'

/** The capacity of sales.total: eleven whole digits and three decimals. */
const MAX_TOTAL = '99999999999.999'
/** A wider fixture: it fits in a numeric(16,3) and not in sales.total. */
const WIDE_FIXTURE = '1234567890123.456'

function buildSession(
  tenantId: string,
  role: 'owner' | 'manager' = 'owner',
  userId: string = USER_A,
) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: 'user@example.com',
      name: 'User',
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'sales-a' : 'sales-b',
      tenantName: tenantId === TENANT_A ? 'Sales A' : 'Sales B',
      businessType: 'retail' as const,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function requestFor(saleId: string): NextRequest {
  return new NextRequest(`http://localhost/api/sales/${saleId}`, { method: 'GET' })
}

async function readSale(id: string) {
  return getSale(requestFor(id), { params: Promise.resolve({ id }) })
}

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7d: the money of a sale of two tenants (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async connect() {
        const client = await basePool.connect()
        return {
          async query(
            queryOrText: string | { text: string; values?: unknown[] },
            values?: unknown[],
          ) {
            return client.query(queryOrText, values)
          },
          release: () => client.release(),
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Sales A',
          slug: 'sales-a',
          email: 'a@example.com',
          businessType: 'retail',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '24h',
          timezone: 'Asia/Kuwait',
        },
        {
          id: TENANT_B,
          name: 'Sales B',
          slug: 'sales-b',
          email: 'b@example.com',
          businessType: 'retail',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
          dateFormat: 'MM/DD/YYYY',
          timeFormat: '12h',
          timezone: 'UTC',
        },
      ])
      await tx.insert(schema.users).values([
        { id: USER_A, tenantId: TENANT_A, email: 'a@example.com', passwordHash: 'hash', fullName: 'Owner A', role: 'owner' },
        { id: USER_C, tenantId: TENANT_A, email: 'c@example.com', passwordHash: 'hash', fullName: 'Scoped C', role: 'manager', accessMode: 'scoped' },
        { id: USER_B, tenantId: TENANT_B, email: 'b@example.com', passwordHash: 'hash', fullName: 'Owner B', role: 'owner' },
      ])
      await tx.insert(schema.activities).values([
        { id: ACT_A, tenantId: TENANT_A, name: 'Retail A', businessType: 'retail', isDefault: true, isActive: true },
        { id: ACT_B, tenantId: TENANT_B, name: 'Retail B', businessType: 'retail', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_A, activityId: ACT_A, name: 'Main', code: 'MAIN', timezone: 'Asia/Kuwait', isDefault: true, isActive: true },
        { id: BRANCH_A_OTHER, tenantId: TENANT_A, activityId: ACT_A, name: 'Other', code: 'OTHER', isDefault: false, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_B, activityId: ACT_B, name: 'Foreign', code: 'FOREIGN', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_A, branchId: BRANCH_A, name: 'WH A', code: 'WHA', isDefault: true, isActive: true },
        { id: WH_OTHER, tenantId: TENANT_A, branchId: BRANCH_A_OTHER, name: 'WH O', code: 'WHO', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.customers).values({
        id: CUST_A,
        tenantId: TENANT_A,
        name: 'Alice',
      })
      await tx.insert(schema.chartOfAccounts).values({
        id: ACCOUNT_A,
        tenantId: TENANT_A,
        accountNumber: '1110',
        name: 'Cash',
        rootType: 'asset',
        accountType: 'cash',
      })
      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_A,
          invoiceNo: 'INV-A1',
          customerId: CUST_A,
          warehouseId: WH_A,
          branchId: BRANCH_A,
          subtotal: MAX_TOTAL,
          taxAmount: '0.000',
          total: MAX_TOTAL,
          paidAmount: MAX_TOTAL,
          paymentMethod: 'cash',
          status: 'completed',
        },
        {
          id: SALE_A_OTHER,
          tenantId: TENANT_A,
          invoiceNo: 'INV-A2',
          warehouseId: WH_OTHER,
          branchId: BRANCH_A_OTHER,
          subtotal: '10.000',
          taxAmount: '0.000',
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          status: 'completed',
        },
        {
          id: SALE_B,
          tenantId: TENANT_B,
          invoiceNo: 'INV-B1',
          branchId: BRANCH_B,
          subtotal: '20.000',
          taxAmount: '0.000',
          total: '20.000',
          paidAmount: '20.000',
          paymentMethod: 'cash',
          status: 'completed',
        },
      ])
      await tx.insert(schema.glEntries).values({
        tenantId: TENANT_A,
        postingDate: '2026-06-15',
        accountId: ACCOUNT_A,
        debit: WIDE_FIXTURE,
        credit: '0.000',
        voucherType: 'sale',
        voucherId: SALE_A,
      })
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_A,
        userId: USER_C,
        branchId: BRANCH_A,
        createdBy: USER_A,
      })
    })
  }, 240_000)

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'owner'))
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('answers the invoice of its own tenant with the exact amount', async () => {
    const res = await readSale(SALE_A)

    expect(res.status).toBe(200)
    const body = (await res.json()) as { total: string; invoiceNo: string; branchId: string }
    // Every digit of the column survives: no float and no rounding.
    expect(body.total).toBe(MAX_TOTAL)
    expect(body.invoiceNo).toBe('INV-A1')
    expect(body.branchId).toBe(BRANCH_A)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBe('Asia/Kuwait')
  })

  it('keeps the stored amount exactly as it was written', async () => {
    const stored = await withoutTenant(async (tx) => {
      const rows = await tx
        .select({ total: schema.sales.total })
        .from(schema.sales)
        .where(eq(schema.sales.id, SALE_A))
      return rows[0].total
    })

    expect(stored).toBe(MAX_TOTAL)
  })

  it('keeps the wider fixture outside the column of the invoice', async () => {
    const wide = await withoutTenant(async (tx) => {
      const rows = await tx
        .select({ debit: schema.glEntries.debit })
        .from(schema.glEntries)
        .where(eq(schema.glEntries.voucherId, SALE_A))
      return rows[0].debit
    })

    // The fixture is wider than the column of the invoice: it lives in the
    // journal, and it keeps every digit there too.
    expect(wide).toBe(WIDE_FIXTURE)
    expect(WIDE_FIXTURE.length).toBeGreaterThan(MAX_TOTAL.length)
  })

  it('never answers the invoice of another tenant', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner', USER_B))

    const res = await readSale(SALE_A)

    expect(res.status).toBe(404)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('hides the invoice of a branch outside the scope of the person', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'manager', USER_C))

    const inScope = await readSale(SALE_A)
    expect(inScope.status).toBe(200)

    const outOfScope = await readSale(SALE_A_OTHER)
    expect(outOfScope.status).toBe(404)
    expect(outOfScope.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('answers the invoice of the other tenant to its own person', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner', USER_B))

    const res = await readSale(SALE_B)

    expect(res.status).toBe(200)
    const body = (await res.json()) as { total: string }
    expect(body.total).toBe('20.000')
  })
})
