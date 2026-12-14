/** @jest-environment node */

/**
 * QA P1 (stock transfers): the receipt of a transfer in transit credits the
 * destination, writes the movement of each line and completes the transfer.
 * The body the page sends is `receivedItems`, matched by the id of the line;
 * the old body (`items` without `quantity`) is refused by the validation and
 * leaves the transfer in transit.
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

jest.mock('@/lib/db/storage-quota', () => ({
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  ...jest.requireActual('@/lib/websocket/broadcast'),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { and, eq } from 'drizzle-orm'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PUT as updateTransfer } from '@/app/api/stock-transfers/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222a1'
const ACT_ID = '33333333-3333-4333-8333-3333333333a1'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444a1'
const WH_FROM = '55555555-5555-4555-8555-5555555555a1'
const WH_TO = '55555555-5555-4555-8555-5555555555a2'
const ITEM_1 = 'b0000000-0000-4000-8000-0000000000a1'
const ITEM_2 = 'b0000000-0000-4000-8000-0000000000a2'
const TRANSFER_ID = 'a0000000-0000-4000-8000-0000000000a1'
const LINE_1 = 'c0000000-0000-4000-8000-0000000000a1'
const LINE_2 = 'c0000000-0000-4000-8000-0000000000a2'
const PENDING_ID = 'a0000000-0000-4000-8000-0000000000a2'

function act(id: string, action: string, body: Record<string, unknown>) {
  return updateTransfer(
    new NextRequest(`http://localhost/api/stock-transfers/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ action, ...body }),
      headers: { 'content-type': 'application/json' },
    }),
    { params: Promise.resolve({ id }) },
  )
}

const receive = (body: Record<string, unknown>) => act(TRANSFER_ID, 'receive', body)

async function readPending() {
  return withoutTenant(async (tx) => {
    const [row] = await tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, PENDING_ID))
    return row
  })
}

async function readState() {
  return withoutTenant(async (tx) => {
    const [transfer] = await tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, TRANSFER_ID))
    const stock = await tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_TO))
    const movements = await tx
      .select()
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.referenceId, TRANSFER_ID), eq(schema.stockMovements.warehouseId, WH_TO)))
    const lines = await tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.transferId, TRANSFER_ID))
    return { transfer, stock, movements, lines }
  })
}

describe('the receipt of a stock transfer (PGlite)', () => {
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

    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: OWNER_ID, accountId: null, email: 'owner@receive.test', name: 'Owner', role: 'owner',
        tenantId: TENANT_ID, tenantSlug: 'receive-test', tenantName: 'Receive Co', businessType: 'retail',
        aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })
    ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(OWNER_ID)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Receive Co', slug: 'receive-test', email: 'owner@receive.test' })
      await tx.insert(schema.activities).values({ id: ACT_ID, tenantId: TENANT_ID, name: 'Main', businessType: 'retail', isDefault: true, isActive: true })
      await tx.insert(schema.branches).values({ id: BRANCH_ID, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Main', code: 'BR-M', isDefault: true, isActive: true })
      await tx.insert(schema.warehouses).values([
        { id: WH_FROM, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'From', code: 'WH-F', isDefault: true, isActive: true },
        { id: WH_TO, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'To', code: 'WH-T', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values({ id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@receive.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true })
      await tx.insert(schema.items).values([
        { id: ITEM_1, tenantId: TENANT_ID, name: 'Item One', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '0' },
        { id: ITEM_2, tenantId: TENANT_ID, name: 'Item Two', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '0' },
      ])
      // The destination already holds some of the first item, none of the second.
      await tx.insert(schema.warehouseStock).values({ tenantId: TENANT_ID, warehouseId: WH_TO, itemId: ITEM_1, currentStock: '2.000', minStock: '0' })
      await tx.insert(schema.stockTransfers).values({
        id: TRANSFER_ID, tenantId: TENANT_ID, transferNo: 'ST202600101', fromWarehouseId: WH_FROM, toWarehouseId: WH_TO,
        fromBranchId: BRANCH_ID, toBranchId: BRANCH_ID, status: 'in_transit',
      })
      await tx.insert(schema.stockTransfers).values({
        id: PENDING_ID, tenantId: TENANT_ID, transferNo: 'ST202600102', fromWarehouseId: WH_FROM, toWarehouseId: WH_TO,
        fromBranchId: BRANCH_ID, toBranchId: BRANCH_ID, status: 'pending_approval',
      })
      await tx.insert(schema.stockTransferItems).values([
        { id: LINE_1, tenantId: TENANT_ID, transferId: TRANSFER_ID, itemId: ITEM_1, quantity: '5.000' },
        { id: LINE_2, tenantId: TENANT_ID, transferId: TRANSFER_ID, itemId: ITEM_2, quantity: '4.000' },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('refuses the old body (items without quantity) and leaves the transfer in transit', async () => {
    const res = await receive({ items: [{ itemId: ITEM_1, receivedQuantity: 5 }] })

    expect(res.status).toBe(400)
    const state = await readState()
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
  })

  it('credits the destination by line, writes the movements and completes the transfer', async () => {
    const res = await receive({
      receivedItems: [
        { transferItemId: LINE_1, receivedQuantity: 5 },
        { transferItemId: LINE_2, receivedQuantity: 3 },
      ],
      shortfallReason: 'Damaged in transit',
    })

    expect(res.status).toBe(200)
    const state = await readState()
    expect(state.transfer.status).toBe('completed')
    expect(state.transfer.receivedBy).toBe(OWNER_ID)

    const stockOf = (itemId: string) => Number(state.stock.find((row) => row.itemId === itemId)?.currentStock)
    expect(stockOf(ITEM_1)).toBe(7) // 2 already there + 5
    expect(stockOf(ITEM_2)).toBe(3) // a new row for the item the destination did not hold

    const movementOf = (itemId: string) => state.movements.filter((row) => row.itemId === itemId)
    expect(movementOf(ITEM_1).map((row) => [row.type, Number(row.quantity)])).toEqual([['in', 5]])
    // The second line arrived one short: the shipped quantity in, the loss out.
    expect(movementOf(ITEM_2).map((row) => [row.type, Number(row.quantity)]).sort()).toEqual([['adjustment', -1], ['in', 4]])

    const receivedOf = (lineId: string) => Number(state.lines.find((row) => row.id === lineId)?.receivedQuantity)
    expect(receivedOf(LINE_1)).toBe(5)
    expect(receivedOf(LINE_2)).toBe(3)
  })

  it('a second receipt of the same transfer credits nothing more', async () => {
    const before = await readState()

    const res = await receive({
      receivedItems: [
        { transferItemId: LINE_1, receivedQuantity: 5 },
        { transferItemId: LINE_2, receivedQuantity: 3 },
      ],
      // With the reason, so the refusal can only come from the claim.
      shortfallReason: 'Damaged in transit',
    })

    expect(res.status).toBe(400)
    const after = await readState()
    expect(after.stock.map((row) => [row.itemId, row.currentStock]).sort()).toEqual(
      before.stock.map((row) => [row.itemId, row.currentStock]).sort(),
    )
    expect(after.movements).toHaveLength(before.movements.length)
  })

  it('refuses a rejection with no reason at all', async () => {
    const res = await act(PENDING_ID, 'reject', {})

    expect(res.status).toBe(400)
    const row = await readPending()
    expect(row.status).toBe('pending_approval')
    expect(row.rejectionReason).toBeNull()
  })

  it('refuses a rejection without a reason and leaves the transfer pending', async () => {
    const res = await act(PENDING_ID, 'reject', { cancellationReason: '   ' })

    expect(res.status).toBe(400)
    expect((await readPending()).status).toBe('pending_approval')
  })

  it('rejects with the reason the person gave', async () => {
    const res = await act(PENDING_ID, 'reject', { cancellationReason: 'Wrong warehouse' })

    expect(res.status).toBe(200)
    const row = await readPending()
    expect(row.status).toBe('rejected')
    expect(row.rejectionReason).toBe('Wrong warehouse')
    expect(row.rejectedBy).toBe(OWNER_ID)
  })
})
