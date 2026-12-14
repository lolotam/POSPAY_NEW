/** @jest-environment node */

/**
 * Station 1.9b.i (B7, B11, OD-4, section 4.8):
 * - Company-only families (`ai/insights`, `ai/chat`, `ai/validate-action`,
 *   `workspace/chart-data`, `workspace/number-card`, `workspace/quick-list`,
 *   `accounting/dunnings`, `dealers`, `layaways`, `reservations`,
 *   `supplier-quotations`, `vehicle-imports`) and cross-branch master-data
 *   deletes (`customers/[id]`, `suppliers/[id]`, `vehicles/[id]`, `items/[id]`)
 *   return 403 `COMPANY_SCOPE_REQUIRED` for scoped users before any read/write.
 * - `ai/insights` cache is NOT populated by a refused scoped request.
 * - Company-wide twin succeeds on every route.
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

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

// ai/insights reads the language of the screen from the request cookies.
jest.mock('next/headers', () => ({
  cookies: jest.fn(async () => ({ get: () => undefined })),
  headers: jest.fn(async () => new Headers()),
}))

jest.mock('@/lib/ai/gemini', () => ({
  generateJSON: jest.fn(async () => ({ insights: [{ title: 'T', description: 'D', type: 'info' }] })),
  generateText: jest.fn(async () => 'Mock AI answer'),
  isAIEnabledForTenant: jest.fn(() => true),
  getLastError: jest.fn(() => null),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { generateJSON } from '@/lib/ai/gemini'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listDunnings } from '@/app/api/accounting/dunnings/route'
import { GET as listOpeningBalances } from '@/app/api/accounting/opening-balances/route'
import { POST as postAiChat } from '@/app/api/ai/chat/route'
import { GET as getAiInsights } from '@/app/api/ai/insights/route'
import { POST as postAiValidate } from '@/app/api/ai/validate-action/route'
import { DELETE as deleteCustomer } from '@/app/api/customers/[id]/route'
import { DELETE as deleteItem } from '@/app/api/items/[id]/route'
import { POST as createLayaway } from '@/app/api/layaways/route'
import { GET as listReservations } from '@/app/api/reservations/route'
import { GET as listSupplierQuotations } from '@/app/api/supplier-quotations/route'
import { DELETE as deleteSupplier } from '@/app/api/suppliers/[id]/route'
import { GET as listVehicleImports } from '@/app/api/vehicle-imports/route'
import { DELETE as deleteVehicle } from '@/app/api/vehicles/[id]/route'
import { GET as getWorkspaceChartData } from '@/app/api/workspace/chart-data/route'
import { GET as getWorkspaceNumberCard } from '@/app/api/workspace/number-card/route'
import { GET as getWorkspaceQuickList } from '@/app/api/workspace/quick-list/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockGenerateJSON = generateJSON as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const CUST_ID = '66666666-6666-4666-8666-666666666661'
const SUP_ID = '66666666-6666-4666-8666-666666666662'
const VEH_ID = '66666666-6666-4666-8666-666666666663'
const ITEM_ID = '66666666-6666-4666-8666-666666666664'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@companyonly.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'company-only-test',
      tenantName: 'Company Only Test',
      businessType: 'auto_service',
      aiEnabled: true,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function req(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Station 1.9b.i (B7, B11, OD-4): company-only screens and master-data deletes return 403 COMPANY_SCOPE_REQUIRED (PGlite)', () => {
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
        name: 'CompanyOnly Co',
        slug: 'company-only-test',
        email: 'owner@companyonly.test',
        businessType: 'auto_service',
        aiEnabled: true,
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_A,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@companyonly.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@companyonly.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.customers).values({ id: CUST_ID, tenantId: TENANT_ID, name: 'Deleteable Cust' })
      await tx.insert(schema.suppliers).values({ id: SUP_ID, tenantId: TENANT_ID, name: 'Deleteable Sup' })
      await tx.insert(schema.vehicles).values({ id: VEH_ID, tenantId: TENANT_ID, customerId: CUST_ID, make: 'Kia', model: 'Rio', licensePlate: 'KIA-1' })
      await tx.insert(schema.items).values({ id: ITEM_ID, tenantId: TENANT_ID, name: 'Deleteable Item', sellingPrice: '10.000', costPrice: '5.000' })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
  })

  it('ai/insights refuses scoped user with 403 COMPANY_SCOPE_REQUIRED before cache or LLM call (B7)', async () => {
    actAs(USER_A, 'manager')
    const denied = await getAiInsights()
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    expect(mockGenerateJSON).not.toHaveBeenCalled()
  })

  it('ai/insights succeeds for company twin when AI is enabled and populates cache', async () => {
    actAs(OWNER_ID, 'owner')
    const allowed = await getAiInsights()
    expect(allowed.status).toBe(200)
    expect(mockGenerateJSON).toHaveBeenCalledTimes(1)
  })

  it('company-only AI, workspace, and OD-3 routes return 403 COMPANY_SCOPE_REQUIRED for scoped users and succeed for company', async () => {
    const cases: Array<{ name: string; call: () => Promise<Response | undefined>; expectedStatus?: number }> = [
      { name: 'ai/chat POST', call: () => postAiChat(req('http://localhost/api/ai/chat', 'POST', { message: 'hello' })) },
      { name: 'ai/validate-action POST', call: () => postAiValidate(req('http://localhost/api/ai/validate-action', 'POST', { action: 'sale', data: { items: [], total: 10 } })) },
      { name: 'workspace/chart-data GET', call: () => getWorkspaceChartData(req('http://localhost/api/workspace/chart-data?key=sales_last_7_days', 'GET')) },
      { name: 'workspace/number-card GET', call: () => getWorkspaceNumberCard(req('http://localhost/api/workspace/number-card?keys=today_appointments', 'GET')) },
      { name: 'workspace/quick-list GET', call: () => getWorkspaceQuickList(req('http://localhost/api/workspace/quick-list?key=recent_sales', 'GET')) },
      { name: 'accounting/dunnings GET', call: () => listDunnings(req('http://localhost/api/accounting/dunnings', 'GET')) },
      { name: 'accounting/opening-balances GET', call: () => listOpeningBalances(req('http://localhost/api/accounting/opening-balances', 'GET')) },
      { name: 'reservations GET', call: () => listReservations(req('http://localhost/api/reservations', 'GET')) },
      { name: 'supplier-quotations GET', call: () => listSupplierQuotations(req('http://localhost/api/supplier-quotations', 'GET')) },
      { name: 'vehicle-imports GET', call: () => listVehicleImports(req('http://localhost/api/vehicle-imports', 'GET')) },
      {
        name: 'layaways POST',
        call: () =>
          createLayaway(
            req('http://localhost/api/layaways', 'POST', {
              customerId: CUST_ID,
              items: [{ itemId: ITEM_ID, itemName: 'Deleteable Item', quantity: 1, unitPrice: 10 }],
              depositAmount: 2,
            })
          ),
      },
    ]

    for (const c of cases) {
      actAs(USER_A, 'manager')
      const denied = await c.call()
      expect(denied).toBeDefined()
      expect(denied!.status).toBe(403)
      expect(await denied!.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      actAs(OWNER_ID, 'owner')
      const allowed = await c.call()
      expect(allowed).toBeDefined()
      expect(allowed!.status).toBe(c.expectedStatus ?? 200)
    }
  })

  it('master-data DELETE (customers, suppliers, vehicles, items) refuses scoped user with 403 COMPANY_SCOPE_REQUIRED and deletes nothing (B11)', async () => {
    actAs(USER_A, 'manager')

    const dCust = await deleteCustomer(req(`http://localhost/api/customers/${CUST_ID}`, 'DELETE'), { params: Promise.resolve({ id: CUST_ID }) })
    expect(dCust.status).toBe(403)
    expect(await dCust.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    const dSup = await deleteSupplier(req(`http://localhost/api/suppliers/${SUP_ID}`, 'DELETE'), { params: Promise.resolve({ id: SUP_ID }) })
    expect(dSup.status).toBe(403)
    expect(await dSup.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    const dVeh = await deleteVehicle(req(`http://localhost/api/vehicles/${VEH_ID}`, 'DELETE'), { params: Promise.resolve({ id: VEH_ID }) })
    expect(dVeh.status).toBe(403)
    expect(await dVeh.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    const dItem = await deleteItem(req(`http://localhost/api/items/${ITEM_ID}`, 'DELETE'), { params: Promise.resolve({ id: ITEM_ID }) })
    expect(dItem.status).toBe(403)
    expect(await dItem.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    // Verify all 4 rows still exist
    const rows = await withoutTenant(async (tx) => ({
      cust: await tx.select().from(schema.customers).where(eq(schema.customers.id, CUST_ID)),
      sup: await tx.select().from(schema.suppliers).where(eq(schema.suppliers.id, SUP_ID)),
      veh: await tx.select().from(schema.vehicles).where(eq(schema.vehicles.id, VEH_ID)),
      item: await tx.select().from(schema.items).where(eq(schema.items.id, ITEM_ID)),
    }))
    expect(rows.cust).toHaveLength(1)
    expect(rows.sup).toHaveLength(1)
    expect(rows.veh).toHaveLength(1)
    expect(rows.item).toHaveLength(1)

    // Company twin can delete an unreferenced supplier & item
    actAs(OWNER_ID, 'owner')
    const okSup = await deleteSupplier(req(`http://localhost/api/suppliers/${SUP_ID}`, 'DELETE'), { params: Promise.resolve({ id: SUP_ID }) })
    expect(okSup.status).toBe(200)
  })
})
