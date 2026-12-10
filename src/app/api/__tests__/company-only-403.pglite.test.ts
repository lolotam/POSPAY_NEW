/** @jest-environment node */

/**
 * Station 1.9b, review round 2b: the generic company-only refusal.
 *
 * Every handler the manifest classifies C has to answer 403
 * COMPANY_SCOPE_REQUIRED to a branch-limited person, before the request is
 * parsed and before any id is looked up. The test is driven by
 * HANDLER_DISPOSITIONS, so a handler that is added to the manifest as C is
 * tested without touching this file, and a C handler without the guard fails
 * here.
 *
 * The existence oracle: a handler whose route carries a dynamic segment is
 * called with three ids — a row of the person's own branch, a row of another
 * branch and an id that does not exist — and the three answers have to be the
 * same body. A difference would mean the guard runs after a lookup, and a
 * scoped person could tell whether a row of another branch exists.
 *
 * The two existing rows live in `sales`, the branch-stamped table the review
 * of round 2 looked at. A handler of another table that read its id first
 * would answer 404 for the missing id instead of the refusal, so the oracle
 * catches it as well. The ids are valid uuids on purpose: the validation of
 * the shape of an id says nothing about the scope of the person and may stay
 * in front of the guard.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'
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
  auth: jest.fn(),
}))

// The permission layer is not what this test proves: a handler that checks the
// permission before the company guard would answer a different 403 and hide
// whether the guard exists.
jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return {
    ...actual,
    requirePermission: jest.fn(() => null),
    hasPermission: jest.fn(() => true),
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/gemini', () => ({
  generateJSON: jest.fn(async () => ({})),
  generateText: jest.fn(async () => ''),
  isAIEnabledForTenant: jest.fn(() => true),
  getLastError: jest.fn(() => null),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postPurchaseToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
  postStockTransferToGL: jest.fn(async () => null),
  postVoidToGL: jest.fn(async () => null),
  postCustomerCreditToGL: jest.fn(async () => null),
  postWorkOrderInvoiceWipToGL: jest.fn(async () => null),
  postPaymentToGL: jest.fn(async () => null),
  postGiftCardRedemptionToGL: jest.fn(async () => null),
  postPosShiftVarianceToGL: jest.fn(async () => null),
  reverseGLEntries: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditPurchaseIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files')
  return {
    ...actual,
    storeFile: jest.fn(async () => ({ fileUrl: 'https://files.test/stored' })),
    deleteStoredFile: jest.fn(async () => {}),
  }
})

import { auth, authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const mockAuth = auth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const SCOPED_ID = '22222222-2222-4222-8222-2222222222c2'
const ACT_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444c1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444c2'
const WH_A = '55555555-5555-4555-8555-5555555555c1'
const WH_B = '55555555-5555-4555-8555-5555555555c2'
const ROW_IN_SCOPE = '77777777-7777-4777-8777-7777777777c1'
const ROW_OTHER_BRANCH = '77777777-7777-4777-8777-7777777777c2'
const ROW_MISSING = '99999999-9999-4999-8999-9999999999c9'

type RouteModule = Record<string, unknown>

/** The keys of every handler the manifest classifies C. */
const C_KEYS = Object.entries(HANDLER_DISPOSITIONS)
  .filter(([, entry]) => entry.d === 'C')
  .map(([key]) => key)
  .sort()

/** True when the route of the key carries a dynamic segment. */
function hasDynamicSegment(key: string): boolean {
  return /\[[^\]]+\]/.test(key.split('#')[0])
}

function routePathOf(key: string): string {
  return key.split('#')[0].slice('src/app/api/'.length).replace(/\/route\.ts$/, '')
}

function modulePathOf(key: string): string {
  // The module of a route is the `route` file of its directory.
  return '@/app/api/' + routePathOf(key) + '/route'
}

function paramsOf(routePath: string, id: string): Record<string, string> {
  const params: Record<string, string> = {}
  for (const match of routePath.matchAll(/\[([^\]]+)\]/g)) params[match[1]] = id
  return params
}

async function callHandler(
  mod: RouteModule,
  key: string,
  id: string
): Promise<Response> {
  const method = key.split('#')[1]
  const handler = mod[method]
  if (typeof handler !== 'function') {
    throw new Error(`${key}: the module exports no ${method} function`)
  }
  const routePath = routePathOf(key)
  const url = `http://localhost/api/${routePath.replace(/\[[^\]]+\]/g, id)}`
  const sendsBody = method === 'POST' || method === 'PUT' || method === 'PATCH'
  const request = new NextRequest(url, {
    method,
    headers: sendsBody ? { 'Content-Type': 'application/json' } : undefined,
    body: sendsBody ? JSON.stringify({}) : undefined,
  })
  const context = { params: Promise.resolve(paramsOf(routePath, id)) }
  const call = handler as (req: NextRequest, ctx: unknown) => Promise<Response | undefined>
  const response = await call(request, context)
  if (!response) throw new Error(`${key}: the handler answered nothing`)
  return response
}

function actAs(userId: string, role: 'owner' | 'manager') {
  const session = {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@company-only.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'company-only-generic',
      tenantName: 'Company Only Generic',
      businessType: 'auto_service',
      aiEnabled: true,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
  mockAuthWithCompany.mockImplementation(async () => session)
  mockAuth.mockImplementation(async () => session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('Station 1.9b, round 2b: every C handler refuses a branch-limited person with 403 COMPANY_SCOPE_REQUIRED (PGlite)', () => {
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
        name: 'CompanyOnly Generic Co',
        slug: 'company-only-generic',
        email: 'owner@company-only.test',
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
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, name: 'Warehouse A', code: 'WH-A', branchId: BRANCH_A, isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, name: 'Warehouse B', code: 'WH-B', branchId: BRANCH_B, isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@company-only.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_ID, tenantId: TENANT_ID, email: 'scoped@company-only.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      // The two rows of the existence oracle: one inside the scope of the
      // person, one in another branch.
      await tx.insert(schema.sales).values([
        { id: ROW_IN_SCOPE, tenantId: TENANT_ID, invoiceNo: 'INV-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: ROW_OTHER_BRANCH, tenantId: TENANT_ID, invoiceNo: 'INV-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
      ])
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
    actAs(SCOPED_ID, 'manager')
  })

  it('the manifest still carries C handlers', () => {
    expect(C_KEYS.length).toBeGreaterThan(0)
  })

  it.each(C_KEYS)('%s answers 403 COMPANY_SCOPE_REQUIRED before any id lookup', async (key) => {
    let mod: RouteModule
    try {
      mod = (await import(modulePathOf(key))) as RouteModule
    } catch (error) {
      throw new Error(`${key}: the route module could not be imported: ${(error as Error).message}`)
    }

    const ids = hasDynamicSegment(key)
      ? [ROW_IN_SCOPE, ROW_OTHER_BRANCH, ROW_MISSING]
      : [ROW_MISSING]

    const bodies: unknown[] = []
    for (const id of ids) {
      let response: Response
      try {
        response = await callHandler(mod, key, id)
      } catch (error) {
        throw new Error(`${key}: the handler threw instead of refusing: ${(error as Error).message}`)
      }
      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      bodies.push(body)
    }

    // The existence oracle: the guard runs before any lookup, so the answers
    // are the same body whatever the id names.
    for (const body of bodies.slice(1)) expect(body).toEqual(bodies[0])
  })
})
