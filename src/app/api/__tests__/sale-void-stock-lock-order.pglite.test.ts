/** @jest-environment node */

/**
 * SALE-VOID-STOCK-LOOP-ORDER: the void of an invoice takes one `warehouse_stock`
 * row per line with FOR UPDATE, and the warehouse is the one of the invoice, so
 * the row a line locks is keyed by its `item_id`. The lines used to come back in
 * whatever order the database returned them, so two voids of invoices that share
 * two items could meet on those rows in the opposite order (40P01). They are now
 * read in the order of that key (`src/app/api/sales/[id]/route.ts`).
 *
 * The suite is a real run of the route on PGlite: the invoice is written with its
 * lines inserted in the REVERSE order of their items (the higher `item_id` first),
 * so the physical order of the rows is the descending one, and the locks the void
 * takes are recorded from the statements the route ran.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

/**
 * Every statement a route ran, in order, with its parameters. The order of the
 * statements is the order of the locks.
 */
interface RecordedStatement {
  text: string
  values: unknown[]
}
const mockSqlLog: RecordedStatement[] = []

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const record = (
      q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      v?: unknown[],
    ) => {
      const text = typeof q === 'string' ? q : q?.text
      const values = v ?? (typeof q === 'object' ? q?.values : undefined) ?? []
      if (text) mockSqlLog.push({ text, values: [...values] })
    }
    return {
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => {
        record(q, v)
        return (await pool.connect()).query(q, v)
      },
      // The tenant transaction runs on a checked-out client: its statements are
      // recorded as well.
      connect: async () => {
        const client = await pool.connect()
        return {
          query: async (
            q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            v?: unknown[],
          ) => {
            record(q, v)
            return client.query(q, v)
          },
          release: () => {},
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const SALE_ID = '44444444-4444-4444-8444-444444444444'

/** The item whose id sorts first: its line is inserted SECOND. */
const ITEM_LOW = '77777777-7777-4777-8777-777777777771'
/** The item whose id sorts last: its line is inserted FIRST. */
const ITEM_HIGH = '77777777-7777-4777-8777-777777777772'
const ITEM_IDS = [ITEM_LOW, ITEM_HIGH]

/**
 * The id of the line of the item that sorts LAST is the smaller one, and that
 * line is inserted first: the physical order of the rows and the order of their
 * ids are both the descending order of the items, so a regression to an order
 * by the id of the line alone fails here.
 */
const LINE_HIGH_ID = '55555555-5555-4555-8555-555555555551'
const LINE_LOW_ID = '55555555-5555-4555-8555-555555555552'

/** The stock of the two items before the void. */
const STOCK_BEFORE = '10.000'
/** The quantity of the line of the item that sorts first. */
const QTY_LOW = '3.000'
/** The quantity of the line of the item that sorts last. */
const QTY_HIGH = '2.000'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'lock-order-store',
      tenantName: 'Lock Order Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seed() {
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Lock Order Store',
    slug: 'lock-order-store',
    email: 'lock-order@example.com',
    currency: 'KWD',
  })
  await db.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    activityId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.users).values({
    id: USER_ID,
    tenantId: TENANT_ID,
    email: 'cashier@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Cashier',
    role: 'owner',
  })
  await db.insert(schema.warehouses).values({
    id: WAREHOUSE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
  })
  await db.insert(schema.items).values([
    {
      id: ITEM_LOW,
      tenantId: TENANT_ID,
      name: 'Low item',
      sku: 'LOW-1',
      sellingPrice: '1.000',
      costPrice: '0.500',
      trackStock: true,
      trackSerialNumbers: false,
    },
    {
      id: ITEM_HIGH,
      tenantId: TENANT_ID,
      name: 'High item',
      sku: 'HIGH-1',
      sellingPrice: '2.000',
      costPrice: '1.000',
      trackStock: true,
      trackSerialNumbers: false,
    },
  ])
  await db.insert(schema.warehouseStock).values([
    {
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_LOW,
      currentStock: STOCK_BEFORE,
      minStock: '0',
    },
    {
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_HIGH,
      currentStock: STOCK_BEFORE,
      minStock: '0',
    },
  ])
  await db.insert(schema.sales).values({
    id: SALE_ID,
    tenantId: TENANT_ID,
    invoiceNo: 'INV-000001',
    branchId: BRANCH_ID,
    warehouseId: WAREHOUSE_ID,
    subtotal: '7.000',
    taxAmount: '0.000',
    total: '7.000',
    paidAmount: '7.000',
    paymentMethod: 'cash',
    status: 'completed',
    createdBy: USER_ID,
  })
  // The lines are inserted in the REVERSE order of their items: the physical
  // order of the rows is the descending one.
  await db.insert(schema.saleItems).values({
    id: LINE_HIGH_ID,
    tenantId: TENANT_ID,
    saleId: SALE_ID,
    itemId: ITEM_HIGH,
    itemName: 'High item',
    quantity: QTY_HIGH,
    unitPrice: '2.000',
    total: '4.000',
  })
  await db.insert(schema.saleItems).values({
    id: LINE_LOW_ID,
    tenantId: TENANT_ID,
    saleId: SALE_ID,
    itemId: ITEM_LOW,
    itemName: 'Low item',
    quantity: QTY_LOW,
    unitPrice: '1.000',
    total: '3.000',
  })
}

const isStockLock = (statement: RecordedStatement) =>
  statement.text.includes('from "warehouse_stock"') && /for update/i.test(statement.text)

const isItemsLock = (statement: RecordedStatement) =>
  statement.text.includes('from "items"') && /for update/i.test(statement.text)

/**
 * The item of every `warehouse_stock` row the void locked, in the order of the
 * FIRST lock of that row. One statement may lock several rows (the pass that
 * takes the whole set), so the items of a statement are read from its parameters
 * in order, and a row that is locked again by a later line is not counted twice.
 */
function firstStockLockOrder() {
  const order: string[] = []
  for (const statement of mockSqlLog) {
    if (!isStockLock(statement)) continue
    for (const value of statement.values) {
      if (typeof value === 'string' && ITEM_IDS.includes(value) && !order.includes(value)) {
        order.push(value)
      }
    }
  }
  return order
}

/** The index of the statement that first locked the `warehouse_stock` row of an item. */
function firstStockLockIndex(itemId: string) {
  return mockSqlLog.findIndex(
    (statement) => isStockLock(statement) && statement.values.includes(itemId),
  )
}

/** The indexes of the statements that lock a row of `items`. */
function itemsLockIndexes() {
  return mockSqlLog.flatMap((statement, index) => (isItemsLock(statement) ? [index] : []))
}

/** The index of the first insert into `stock_movements`. */
function firstStockMovementInsertIndex() {
  return mockSqlLog.findIndex((statement) =>
    /insert into "stock_movements"/i.test(statement.text),
  )
}

describe('the order of the stock locks of the void of an invoice (PGlite)', () => {
  // The replay of every journaled migration into a fresh PGlite takes longer
  // than the default timeout of a hook.
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  }, 120_000)

  afterAll(async () => {
    await closeAllPools()
    await pglite?.close()
  })

  beforeEach(() => {
    mockSqlLog.length = 0
    mockCompanySession = buildSession()
  })

  it('locks the stock of the lines in ascending item order and restores both quantities exactly', async () => {
    // The lines were written in the reverse order of their items, and the id of
    // the line of the item that sorts last is the smaller one: both the physical
    // order of the rows and the order of their ids are the descending one.
    const physical = await pglite.query<{ item_id: string }>(
      'select item_id from sale_items where sale_id = $1 order by ctid',
      [SALE_ID],
    )
    expect(physical.rows.map((row) => row.item_id)).toEqual([ITEM_HIGH, ITEM_LOW])
    const byLineId = await pglite.query<{ item_id: string }>(
      'select item_id from sale_items where sale_id = $1 order by id',
      [SALE_ID],
    )
    expect(byLineId.rows.map((row) => row.item_id)).toEqual([ITEM_HIGH, ITEM_LOW])

    const response = await voidSale(
      new NextRequest(`http://localhost/api/sales/${SALE_ID}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voidReason: 'test' }),
      }),
      { params: Promise.resolve({ id: SALE_ID }) },
    )
    expect(response.status).toBe(200)

    // The row of the item that sorts first is locked first, whatever the order
    // the lines were written in.
    expect(firstStockLockOrder()).toEqual([ITEM_LOW, ITEM_HIGH])

    // Every row of the stock and of the items is locked BEFORE the first insert
    // into stock_movements: that insert fires the track_storage trigger, which
    // updates tenant_usage, and its foreign key takes FOR KEY SHARE on items
    // (docs/pospay/LOCK_ORDER.md, rules 11 and 12).
    const firstMovement = firstStockMovementInsertIndex()
    expect(firstMovement).toBeGreaterThanOrEqual(0)
    const itemsLocks = itemsLockIndexes()
    expect(itemsLocks.length).toBeGreaterThan(0)
    for (const itemId of ITEM_IDS) {
      const firstLock = firstStockLockIndex(itemId)
      expect(firstLock).toBeGreaterThanOrEqual(0)
      expect(firstLock).toBeLessThan(firstMovement)
    }
    for (const index of itemsLocks) {
      expect(index).toBeLessThan(firstMovement)
    }
    // The items come before the rows of the stock, as POST /api/sales takes them.
    expect(Math.max(...itemsLocks)).toBeLessThan(
      Math.min(...ITEM_IDS.map((itemId) => firstStockLockIndex(itemId))),
    )

    const stock = await db
      .select({ itemId: schema.warehouseStock.itemId, currentStock: schema.warehouseStock.currentStock })
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.tenantId, TENANT_ID))
      .orderBy(schema.warehouseStock.itemId)
    expect(stock.map((row) => [row.itemId, String(row.currentStock)])).toEqual([
      [ITEM_LOW, '13.000'],
      [ITEM_HIGH, '12.000'],
    ])

    const movements = await db
      .select({
        itemId: schema.stockMovements.itemId,
        type: schema.stockMovements.type,
        quantity: schema.stockMovements.quantity,
        referenceType: schema.stockMovements.referenceType,
      })
      .from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, TENANT_ID))
      .orderBy(schema.stockMovements.itemId)
    expect(movements.map((row) => [row.itemId, row.type, String(row.quantity), row.referenceType])).toEqual([
      [ITEM_LOW, 'in', QTY_LOW, 'sale_void'],
      [ITEM_HIGH, 'in', QTY_HIGH, 'sale_void'],
    ])

    const [sale] = await db
      .select({ status: schema.sales.status })
      .from(schema.sales)
      .where(eq(schema.sales.id, SALE_ID))
    expect(sale.status).toBe('void')
  })
})
