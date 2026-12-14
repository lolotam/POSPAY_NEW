/** @jest-environment node */

/**
 * QA #226: a line of a receipt that arrives short is a transit loss. It needs
 * a reason; it is written as a negative adjustment at the destination and
 * written off in the books (Dr stock adjustment, Cr stock) at the unit cost the
 * transfer posting uses, so stock, the stock account and the adjustment account
 * agree.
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

/** The write-off call that throws (1 = the first), or 0 for none. */
let mockFailWriteOffAt = 0
let mockWriteOffCalls = 0
jest.mock('@/lib/accounting/auto-post', () => {
  const actual = jest.requireActual('@/lib/accounting/auto-post')
  return {
    ...actual,
    postStockAdjustmentToGL: jest.fn((...args: unknown[]) => {
      mockWriteOffCalls += 1
      if (mockFailWriteOffAt === mockWriteOffCalls) throw new Error('GL_ACCOUNTS_MISSING: simulated')
      return actual.postStockAdjustmentToGL(...args)
    }),
  }
})

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))


import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { withoutTenant } from '@/lib/db'
import { and, eq, inArray } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getTransfer, PUT as updateTransfer } from '@/app/api/stock-transfers/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-1111111111b1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222b1'
const ACT_ID = '33333333-3333-4333-8333-3333333333b1'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444b1'
const WH_FROM = '55555555-5555-4555-8555-5555555555b1'
const WH_TO = '55555555-5555-4555-8555-5555555555b2'
const ITEM = 'b0000000-0000-4000-8000-0000000000b1'
const SERIAL_ITEM = 'b0000000-0000-4000-8000-0000000000b2'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-fffffffffff1'
const STOCK_ACCOUNT = '99999999-9999-4999-8999-9999999999b1'
const ADJUSTMENT_ACCOUNT = '99999999-9999-4999-8999-9999999999b2'

let seq = 0
async function newTransfer(shipped: string, options: { itemId?: string; secondLine?: string } = {}) {
  seq += 1
  const id = `a0000000-0000-4000-8000-00000000b0${String(seq).padStart(2, '0')}`
  const line = `c0000000-0000-4000-8000-00000000b0${String(seq).padStart(2, '0')}`
  const itemId = options.itemId ?? ITEM
  await withoutTenant(async (tx) => {
    await tx.insert(schema.stockTransfers).values({
      id, tenantId: TENANT_ID, transferNo: `ST2026009${String(seq).padStart(2, '0')}`, fromWarehouseId: WH_FROM, toWarehouseId: WH_TO,
      fromBranchId: BRANCH_ID, toBranchId: BRANCH_ID, status: 'in_transit',
    })
    await tx.insert(schema.stockTransferItems).values({ id: line, tenantId: TENANT_ID, transferId: id, itemId, quantity: shipped })
    if (options.secondLine) {
      await tx.insert(schema.stockTransferItems).values({ tenantId: TENANT_ID, transferId: id, itemId, quantity: options.secondLine })
    }
  })
  return { id, line }
}

function receive(id: string, body: Record<string, unknown>) {
  return updateTransfer(
    new NextRequest(`http://localhost/api/stock-transfers/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ action: 'receive', ...body }),
      headers: { 'content-type': 'application/json' },
    }),
    { params: Promise.resolve({ id }) },
  )
}

async function readTransfer(id: string) {
  return withoutTenant(async (tx) => {
    const [transfer] = await tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, id))
    const movements = await tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.referenceId, id))
    return { transfer, movements }
  })
}

let serialSeq = 0

/** Serial numbers of the item, available at the destination (where the ship moved them). */
async function seedSerials(count: number, prefix = 'SN', itemId = SERIAL_ITEM): Promise<string[]> {
  return withoutTenant(async (tx) => {
    const rows = await tx.insert(schema.itemSerialNumbers).values(
      Array.from({ length: count }, () => ({
        tenantId: TENANT_ID, itemId, warehouseId: WH_TO, status: 'available' as const,
        serialNumber: `${prefix}-${++serialSeq}`,
      }))
    ).returning({ id: schema.itemSerialNumbers.id })
    return rows.map((row) => row.id)
  })
}

/** The serials the line shipped: moved to the destination and stored on the line. */
async function shipSerials(line: string, count: number, itemId = SERIAL_ITEM): Promise<string[]> {
  const ids = await seedSerials(count, 'SN', itemId)
  await withoutTenant((tx) => tx.update(schema.stockTransferItems)
    .set({ serialNumberIds: ids }).where(eq(schema.stockTransferItems.id, line)))
  return ids
}

async function serialState(ids: string[]): Promise<Map<string, string>> {
  const rows = await withoutTenant((tx) => tx.select({ id: schema.itemSerialNumbers.id, status: schema.itemSerialNumbers.status })
    .from(schema.itemSerialNumbers).where(inArray(schema.itemSerialNumbers.id, ids)))
  return new Map(ids.map((id) => [id, rows.find((row) => row.id === id)?.status ?? 'missing']))
}

async function stockAt(warehouseId: string) {
  return withoutTenant(async (tx) => {
    const [row] = await tx.select().from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.warehouseId, warehouseId), eq(schema.warehouseStock.itemId, ITEM)))
    return Number(row?.currentStock ?? 0)
  })
}

/** Debit minus credit of an account over the whole tenant. */
async function balanceOf(accountId: string) {
  return withoutTenant(async (tx) => {
    const rows = await tx.select().from(schema.glEntries).where(eq(schema.glEntries.accountId, accountId))
    return Math.round(rows.reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0) * 1000) / 1000
  })
}

describe('a short receipt of a stock transfer is a transit loss (PGlite)', () => {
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
        id: OWNER_ID, accountId: null, email: 'owner@loss.test', name: 'Owner', role: 'owner',
        tenantId: TENANT_ID, tenantSlug: 'loss-test', tenantName: 'Loss Co', businessType: 'retail',
        aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })
    ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(OWNER_ID)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({ id: TENANT_ID, name: 'Loss Co', slug: 'loss-test', email: 'owner@loss.test' })
      await tx.insert(schema.activities).values({ id: ACT_ID, tenantId: TENANT_ID, name: 'Main', businessType: 'retail', isDefault: true, isActive: true })
      await tx.insert(schema.branches).values({ id: BRANCH_ID, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Main', code: 'BR-M', isDefault: true, isActive: true })
      await tx.insert(schema.warehouses).values([
        { id: WH_FROM, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'From', code: 'WH-F', isDefault: true, isActive: true },
        { id: WH_TO, tenantId: TENANT_ID, branchId: BRANCH_ID, name: 'To', code: 'WH-T', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values({ id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@loss.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true })
      await tx.insert(schema.items).values([
        { id: ITEM, tenantId: TENANT_ID, name: 'Item', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '2.500' },
        { id: SERIAL_ITEM, tenantId: TENANT_ID, name: 'Phone', kind: 'product', trackStock: true, trackSerialNumbers: true, sellingPrice: '10.000', costPrice: '2.500' },
      ])
      await tx.insert(schema.tenants).values({ id: OTHER_TENANT_ID, name: 'Other Co', slug: 'loss-other', email: 'owner@other.test' })
      // What is left at the source after the shipments.
      await tx.insert(schema.warehouseStock).values({ tenantId: TENANT_ID, warehouseId: WH_FROM, itemId: ITEM, currentStock: '10.000', minStock: '0' })
      await tx.insert(schema.fiscalYears).values({ id: FISCAL_YEAR_ID, tenantId: TENANT_ID, name: '2020-2035', startDate: '2020-01-01', endDate: '2035-12-31', isClosed: false })
      await tx.insert(schema.chartOfAccounts).values([
        { id: STOCK_ACCOUNT, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
        { id: ADJUSTMENT_ACCOUNT, tenantId: TENANT_ID, currency: 'KWD', name: 'Stock Adjustment', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
      ])
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultStockAccountId: STOCK_ACCOUNT,
        defaultStockAdjustmentAccountId: ADJUSTMENT_ACCOUNT,
        currentFiscalYearId: FISCAL_YEAR_ID,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  it('refuses a short receipt without a reason and writes nothing', async () => {
    const { id, line } = await newTransfer('4.000')

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 3 }] })

    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('SHORTFALL_REASON_REQUIRED')
    const state = await readTransfer(id)
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
  })

  it('refuses a short receipt when the accounting configuration is refused, and writes nothing', async () => {
    const { id, line } = await newTransfer('4.000')
    ;(requireAccountingConfig as jest.Mock).mockResolvedValueOnce(
      NextResponse.json({ error: 'Accounting not configured' }, { status: 400 }),
    )

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 3 }], shortfallReason: 'Broken' })

    expect(res.status).toBe(400)
    expect(requireAccountingConfig).toHaveBeenCalledWith(expect.anything(), TENANT_ID, 'stock_adjustment', { readThroughHandle: true })
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('writes the loss, credits only what arrived and balances the books', async () => {
    const { id, line } = await newTransfer('4.000')
    const sourceBefore = await stockAt(WH_FROM)
    const destinationBefore = await stockAt(WH_TO)

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 3 }], shortfallReason: 'One box broken on the road' })

    expect(res.status).toBe(200)
    expect(await stockAt(WH_TO)).toBe(destinationBefore + 3)
    expect(await stockAt(WH_FROM)).toBe(sourceBefore)

    const state = await readTransfer(id)
    const atDestination = state.movements.filter((row) => row.warehouseId === WH_TO)
    expect(atDestination.map((row) => [row.type, Number(row.quantity)]).sort()).toEqual([['adjustment', -1], ['in', 4]])
    // The movements of the destination add up to what it actually received.
    expect(atDestination.reduce((sum, row) => sum + Number(row.quantity), 0)).toBe(3)
    const loss = atDestination.find((row) => row.type === 'adjustment')!
    expect(loss.referenceType).toBe('stock_transfer_loss')
    expect(loss.notes).toBe('One box broken on the road')

    // The transfer posting moved the shipped value stock to stock (net zero)...
    const transferEntries = await withoutTenant((tx) => tx.select().from(schema.glEntries)
      .where(and(eq(schema.glEntries.voucherType, 'stock_transfer'), eq(schema.glEntries.voucherId, id))))
    expect(transferEntries.length).toBeGreaterThan(0)
    // ...and one unit at 2.500 leaves the stock account into the adjustment account.
    expect(await balanceOf(ADJUSTMENT_ACCOUNT)).toBe(2.5)
    expect(await balanceOf(STOCK_ACCOUNT)).toBe(-2.5)

    const detail = await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${id}`), { params: Promise.resolve({ id }) })
    const body = await detail.json()
    expect(body.transitLosses).toEqual([expect.objectContaining({ itemId: ITEM, reason: 'One box broken on the road' })])
    expect(Number(body.transitLosses[0].quantity)).toBe(-1)
  })

  it('a full receipt needs no reason and writes no loss', async () => {
    const { id, line } = await newTransfer('2.000')
    const adjustmentBefore = await balanceOf(ADJUSTMENT_ACCOUNT)

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 2 }] })

    expect(res.status).toBe(200)
    const state = await readTransfer(id)
    expect(state.movements.map((row) => row.type)).toEqual(['in'])
    expect(await balanceOf(ADJUSTMENT_ACCOUNT)).toBe(adjustmentBefore)
  })

  it('keeps quantities exact to the thousandth', async () => {
    const { id, line } = await newTransfer('0.125')
    const destinationBefore = await stockAt(WH_TO)

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 0.062 }], shortfallReason: 'Spilled' })

    expect(res.status).toBe(200)
    const credited = Math.round((await stockAt(WH_TO) - destinationBefore) * 1000)
    const state = await readTransfer(id)
    const net = state.movements.filter((row) => row.warehouseId === WH_TO)
      .reduce((sum, row) => sum + Math.round(Number(row.quantity) * 1000), 0)
    expect(credited).toBe(62)
    expect(net).toBe(62)
    const loss = state.movements.find((row) => row.type === 'adjustment')!
    expect(Number(loss.quantity)).toBe(-0.063)
  })

  it('refuses a product id that matches two lines, and writes nothing', async () => {
    const { id } = await newTransfer('5.000', { secondLine: '5.000' })

    const res = await receive(id, { receivedItems: [{ itemId: ITEM, receivedQuantity: 4 }], shortfallReason: 'Broken' })

    expect(res.status).toBe(400)
    const state = await readTransfer(id)
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
  })

  it('marks the named missing serials lost, in the transaction of the loss', async () => {
    const { id, line } = await newTransfer('3.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 3)

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 2, missingSerialNumberIds: [serials[1]] }],
      shortfallReason: 'Lost in transit',
    })

    expect(res.status).toBe(200)
    const state = await serialState(serials)
    expect(state.get(serials[1])).toBe('lost')
    expect(state.get(serials[0])).toBe('available')
    expect(state.get(serials[2])).toBe('available')
    const history = await withoutTenant((tx) => tx.select().from(schema.serialNumberMovements)
      .where(eq(schema.serialNumberMovements.serialNumberId, serials[1])))
    expect(history.map((row) => [row.fromStatus, row.toStatus, row.referenceType]))
      .toEqual([['available', 'lost', 'stock_transfer_loss']])
  })

  it('leaves the named serials available when the write-off of the loss fails', async () => {
    const { id, line } = await newTransfer('2.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)
    mockWriteOffCalls = 0
    mockFailWriteOffAt = 1
    try {
      const res = await receive(id, {
        receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [serials[0]] }],
        shortfallReason: 'Lost',
      })
      expect(res.status).not.toBe(200)
    } finally {
      mockFailWriteOffAt = 0
    }

    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
    expect((await serialState(serials)).get(serials[0])).toBe('available')
    const history = await withoutTenant((tx) => tx.select().from(schema.serialNumberMovements)
      .where(eq(schema.serialNumberMovements.serialNumberId, serials[0])))
    expect(history).toHaveLength(0)
  })

  it('refuses, and writes nothing, when a named serial is no longer available at the destination', async () => {
    const { id, line } = await newTransfer('2.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)
    await withoutTenant((tx) => tx.update(schema.itemSerialNumbers)
      .set({ status: 'sold' }).where(eq(schema.itemSerialNumbers.id, serials[0])))

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [serials[0]] }],
      shortfallReason: 'Lost',
    })

    expect(res.status).toBe(400)
    const state = await readTransfer(id)
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
    expect((await serialState(serials)).get(serials[0])).toBe('sold')
  })

  it('accepts a range of named serials on a line shipped partly without serials', async () => {
    // 3 shipped, only 2 with a serial; 2 short: between 1 and 2 serials are missing.
    const { id, line } = await newTransfer('3.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)

    const none = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [] }], shortfallReason: 'Lost' })
    expect(none.status).toBe(400)
    expect((await none.json()).error).toContain('between 1 and 2')

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [serials[1]] }],
      shortfallReason: 'Lost',
    })
    expect(res.status).toBe(200)
    expect((await serialState(serials)).get(serials[1])).toBe('lost')
  })

  it('refuses a serial named twice and a fractional shortfall of a serial item', async () => {
    const { id, line } = await newTransfer('2.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)

    const twice = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 0, missingSerialNumberIds: [serials[0], serials[0]] }],
      shortfallReason: 'Lost',
    })
    expect((await twice.json()).code).toBe('SERIAL_SHORTFALL_MISMATCH')

    const fraction = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1.5, missingSerialNumberIds: [serials[0]] }],
      shortfallReason: 'Lost',
    })
    expect((await fraction.json()).code).toBe('SERIAL_SHORTFALL_MISMATCH')
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('refuses a mixed line without names even when an unserialized unit could explain the shortfall', async () => {
    // 3 shipped, 2 with a serial, 1 short: zero names would fit the count.
    const { id, line } = await newTransfer('3.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)

    const omitted = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 2 }], shortfallReason: 'Lost' })
    expect(omitted.status).toBe(400)
    expect((await omitted.json()).code).toBe('SERIAL_SHORTFALL_NAMES_REQUIRED')
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')

    // An explicit empty list says the lost unit was the unserialized one.
    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 2, missingSerialNumberIds: [] }],
      shortfallReason: 'Lost',
    })
    expect(res.status).toBe(200)
    expect([...(await serialState(serials)).values()]).toEqual(['available', 'available'])
  })

  it('refuses a fractional line that would keep more serials than the units received', async () => {
    // 2.500 shipped moves 3 serials; 1.500 arrives: at most 2 serials can remain.
    const { id, line } = await newTransfer('2.500', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 3)

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1.5, missingSerialNumberIds: [] }],
      shortfallReason: 'Lost',
    })
    expect(res.status).toBe(400)
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')

    const ok = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1.5, missingSerialNumberIds: [serials[2]] }],
      shortfallReason: 'Lost',
    })
    expect(ok.status).toBe(200)
  })

  it('refuses a received entry that names no line', async () => {
    const { id, line } = await newTransfer('3.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 3)

    const res = await receive(id, { receivedItems: [{ receivedQuantity: 2, missingSerialNumberIds: [serials[0]] }], shortfallReason: 'Lost' })

    expect(res.status).toBe(400)
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('refuses a short serial receipt that names no serial, and writes nothing', async () => {
    const { id, line } = await newTransfer('2.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 2)

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 1 }], shortfallReason: 'Lost' })

    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('SERIAL_SHORTFALL_NAMES_REQUIRED')
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
    expect([...(await serialState(serials)).values()]).toEqual(['available', 'available'])
  })

  it('refuses a count of missing serials that does not match the shortfall', async () => {
    const { id, line } = await newTransfer('3.000', { itemId: SERIAL_ITEM })
    const serials = await shipSerials(line, 3)

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 2, missingSerialNumberIds: [serials[0], serials[1]] }],
      shortfallReason: 'Lost',
    })

    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('SERIAL_SHORTFALL_MISMATCH')
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('refuses a missing serial the line did not ship', async () => {
    const { id, line } = await newTransfer('2.000', { itemId: SERIAL_ITEM })
    await shipSerials(line, 2)
    const [stranger] = await seedSerials(1, 'STRANGER')

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [stranger] }],
      shortfallReason: 'Lost',
    })

    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('SERIAL_SHORTFALL_MISMATCH')
    expect((await serialState([stranger])).get(stranger)).toBe('available')
  })

  it('rolls the whole receipt back when the second write-off fails', async () => {
    const { id, line } = await newTransfer('4.000', { secondLine: '3.000' })
    const lines = await withoutTenant((tx) => tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.transferId, id)))
    const second = lines.find((row) => row.id !== line)!
    const destinationBefore = await stockAt(WH_TO)
    const adjustmentBefore = await balanceOf(ADJUSTMENT_ACCOUNT)
    mockWriteOffCalls = 0
    mockFailWriteOffAt = 2
    try {
      const res = await receive(id, {
        receivedItems: [{ transferItemId: line, receivedQuantity: 3 }, { transferItemId: second.id, receivedQuantity: 2 }],
        shortfallReason: 'Broken',
      })
      expect(res.status).toBeGreaterThanOrEqual(400)
      // Both lines wrote their movements before the first write-off was posted.
      expect(mockWriteOffCalls).toBe(2)
    } finally {
      mockFailWriteOffAt = 0
    }

    const state = await readTransfer(id)
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
    expect(await stockAt(WH_TO)).toBe(destinationBefore)
    expect(await balanceOf(ADJUSTMENT_ACCOUNT)).toBe(adjustmentBefore)
  })

  it('another company sees neither the transfer nor its losses', async () => {
    const { id, line } = await newTransfer('4.000')
    await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 3 }], shortfallReason: 'Broken' })
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce({
      user: {
        id: OWNER_ID, accountId: null, email: 'owner@other.test', name: 'Other', role: 'owner',
        tenantId: OTHER_TENANT_ID, tenantSlug: 'loss-other', tenantName: 'Other Co', businessType: 'retail',
        aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })

    const res = await getTransfer(new NextRequest(`http://localhost/api/stock-transfers/${id}`), { params: Promise.resolve({ id }) })

    expect(res.status).toBe(404)
    expect(JSON.stringify(await res.json())).not.toContain('Broken')
  })

  it('refuses before writing when the transfer posting configuration is refused', async () => {
    const { id, line } = await newTransfer('4.000')
    ;(requireAccountingConfig as jest.Mock).mockImplementation(async (_db: unknown, _tenant: string, operation: string) =>
      operation === 'stock_transfer' ? NextResponse.json({ error: 'Transfer accounts missing' }, { status: 400 }) : null)
    try {
      const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 4 }] })
      expect(res.status).toBe(400)
    } finally {
      ;(requireAccountingConfig as jest.Mock).mockImplementation(async () => null)
    }
    const state = await readTransfer(id)
    expect(state.transfer.status).toBe('in_transit')
    expect(state.movements).toHaveLength(0)
  })

  it('refuses a line named by its id and again by its product', async () => {
    const { id, line } = await newTransfer('5.000')

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 5 }, { itemId: ITEM, receivedQuantity: 3 }] })

    expect(res.status).toBe(400)
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('refuses a line named twice', async () => {
    const { id, line } = await newTransfer('5.000')

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 3 }, { transferItemId: line, receivedQuantity: 5 }] })

    expect(res.status).toBe(400)
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('refuses a received quantity finer than a thousandth', async () => {
    const { id, line } = await newTransfer('0.501')

    const res = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 0.5005 }], shortfallReason: 'x' })

    expect(res.status).toBe(400)
    expect((await readTransfer(id)).transfer.status).toBe('in_transit')
  })

  it('names the missing serials of a line shipped with serials even if tracking was turned off', async () => {
    const { id, line } = await newTransfer('2.000')
    const serials = await shipSerials(line, 2, ITEM)

    const refused = await receive(id, { receivedItems: [{ transferItemId: line, receivedQuantity: 1 }], shortfallReason: 'Lost' })
    expect(refused.status).toBe(400)
    expect((await refused.json()).code).toBe('SERIAL_SHORTFALL_NAMES_REQUIRED')

    const res = await receive(id, {
      receivedItems: [{ transferItemId: line, receivedQuantity: 1, missingSerialNumberIds: [serials[0]] }],
      shortfallReason: 'Lost',
    })
    expect(res.status).toBe(200)
    expect((await serialState(serials)).get(serials[0])).toBe('lost')
  })
})
