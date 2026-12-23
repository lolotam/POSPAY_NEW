/** @jest-environment node */

/**
 * Station 1.9b, review round 1 — the findings that touch the serial numbers and
 * the branch switcher (PGlite):
 * - Carbon 2: the reversal of the serial numbers of a cancelled transfer in
 *   transit runs with the scope of the two ends of the transfer, and a partial
 *   move is refused instead of silently leaving serial numbers behind.
 * - Carbon 6: a serial number that already exists for the item in another
 *   branch is a duplicate (400), never a server fault (500).
 * - Carbon 8: the branch switcher lists only the branches of the person.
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
  notifyUserScopeChanged: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant, withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { transferSerials } from '@/lib/inventory/serial-numbers'
import { GET as getBranchOptions } from '@/app/api/branches/options/route'
import { POST as createSerialNumbers } from '@/app/api/items/[id]/serial-numbers/route'
import { PUT as updateTransfer } from '@/app/api/stock-transfers/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'

const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'

const ITEM_ID = '66666666-6666-4666-8666-666666666661'
const SERIAL_IN_A = '77777777-7777-4777-8777-777777777771'
const SERIAL_IN_B = '77777777-7777-4777-8777-777777777772'

const ST_AB = 'a0000000-0000-4000-8000-000000000001'
const ST_ITEM = 'a1000000-0000-4000-8000-000000000001'

type TestRole = 'owner' | 'manager'

function buildSession(userId: string, role: TestRole) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@serials.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'serials-test',
      tenantName: 'Serials Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function actAs(userId: string, role: TestRole = 'manager') {
  // A fresh session object per request, like authWithCompany() in production:
  // the scope of a request is kept on the session object.
  mockAuthWithCompany.mockImplementation(async () => buildSession(userId, role))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function warehouseOfSerial(serialId: string): Promise<string | null> {
  const rows = await withoutTenant(async (tx) =>
    tx
      .select({ warehouseId: schema.itemSerialNumbers.warehouseId })
      .from(schema.itemSerialNumbers)
      .where(eq(schema.itemSerialNumbers.id, serialId))
  )
  return rows[0]?.warehouseId ?? null
}

describe('Station 1.9b review round 1: serial numbers and branch switcher (PGlite)', () => {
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
        name: 'Serials Co',
        slug: 'serials-test',
        email: 'owner@serials.test',
        businessType: 'retail',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@serials.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@serials.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Serial Item',
        sellingPrice: '100.000',
        costPrice: '40.000',
        trackStock: true,
        trackSerialNumbers: true,
        kind: 'product',
      })
      await tx.insert(schema.warehouseStock).values([
        { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '1.000', minStock: '0' },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_ID, currentStock: '1.000', minStock: '0' },
      ])
      await tx.insert(schema.itemSerialNumbers).values([
        { id: SERIAL_IN_A, tenantId: TENANT_ID, itemId: ITEM_ID, serialNumber: 'SN-A-1', status: 'available', warehouseId: WH_A },
        { id: SERIAL_IN_B, tenantId: TENANT_ID, itemId: ITEM_ID, serialNumber: 'SN-B-1', status: 'available', warehouseId: WH_B },
      ])
      // A transfer A -> B that is in transit: the goods and the serial number
      // sit in the stock location of branch B while the person who cancels may
      // be scoped to branch A only.
      await tx.insert(schema.stockTransfers).values({
        id: ST_AB,
        tenantId: TENANT_ID,
        transferNo: 'ST202600001',
        fromWarehouseId: WH_A,
        toWarehouseId: WH_B,
        fromBranchId: BRANCH_A,
        toBranchId: BRANCH_B,
        status: 'in_transit',
      })
      await tx.insert(schema.stockTransferItems).values({
        id: ST_ITEM,
        tenantId: TENANT_ID,
        transferId: ST_AB,
        itemId: ITEM_ID,
        quantity: '1.000',
        serialNumberIds: [SERIAL_IN_B],
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  it('transferSerials refuses a partial move instead of leaving serial numbers behind (Carbon 2)', async () => {
    const session = buildSession(USER_A, 'manager')

    await expect(
      withTenant(session, async (db) =>
        transferSerials({ mode: 'scoped', branchIds: [BRANCH_A] }, db, {
          tenantId: TENANT_ID,
          serialNumberIds: [SERIAL_IN_B],
          toWarehouseId: WH_A,
          referenceType: 'stock_transfer_cancelled',
          referenceId: ST_AB,
          changedBy: USER_A,
        })
      )
    ).rejects.toThrow(/SERIAL_NUMBERS_NOT_MOVED/)

    // Nothing moved: the serial number is still in the stock location of B.
    expect(await warehouseOfSerial(SERIAL_IN_B)).toBe(WH_B)
  })

  it('cancelling an in-transit transfer returns the serial numbers to the source warehouse for a person scoped to the source branch (Carbon 2)', async () => {
    actAs(USER_A, 'manager')

    const res = await updateTransfer(
      makeRequest(`http://localhost/api/stock-transfers/${ST_AB}`, 'PUT', {
        action: 'cancel',
        cancellationReason: 'Review round 1 reversal',
      }),
      { params: Promise.resolve({ id: ST_AB }) }
    )

    expect(res.status).toBe(200)
    // The person is scoped to branch A only, and the serial number sat in the
    // stock location of branch B: the reversal still moves it back.
    expect(await warehouseOfSerial(SERIAL_IN_B)).toBe(WH_A)
  })

  it('a serial number that already exists for the item in another branch is a duplicate (400), never a 500 (Carbon 6)', async () => {
    actAs(USER_A, 'manager')

    const res = await createSerialNumbers(
      makeRequest(`http://localhost/api/items/${ITEM_ID}/serial-numbers`, 'POST', {
        serialNumbers: 'SN-B-1',
        warehouseId: WH_A,
      }),
      { params: Promise.resolve({ id: ITEM_ID }) }
    )

    expect(res.status).toBe(400)
    const body = (await res.json()) as { error?: string; duplicates?: string[] }
    expect(body.duplicates).toEqual(['SN-B-1'])

    // The number was not created a second time.
    const rows = await withoutTenant(async (tx) =>
      tx
        .select({ id: schema.itemSerialNumbers.id })
        .from(schema.itemSerialNumbers)
        .where(eq(schema.itemSerialNumbers.serialNumber, 'SN-B-1'))
    )
    expect(rows).toHaveLength(1)
  })

  it('GET /api/branches/options lists only the branches of the person (Carbon 8)', async () => {
    actAs(USER_A, 'manager')
    const scoped = await getBranchOptions(makeRequest('http://localhost/api/branches/options', 'GET'))
    expect(scoped.status).toBe(200)
    expect(((await scoped.json()) as Array<{ id: string }>).map((b) => b.id)).toEqual([BRANCH_A])

    actAs(OWNER_ID, 'owner')
    const company = await getBranchOptions(makeRequest('http://localhost/api/branches/options', 'GET'))
    expect(company.status).toBe(200)
    expect(((await company.json()) as Array<{ id: string }>).map((b) => b.id).sort()).toEqual([BRANCH_A, BRANCH_B].sort())
  })
})
