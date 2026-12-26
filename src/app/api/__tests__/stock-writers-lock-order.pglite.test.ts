/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2Q (T090): deterministic T029 lock ordering and rollback
 * safety across the four non-sale stock writers:
 * - POST /api/stock-transfers
 * - PUT /api/stock-transfers/[id] (submit, approve, ship, receive, cancel)
 * - POST /api/stock-adjustments/bulk
 * - POST /api/stock-takes/[id]/complete
 *
 * Also verifies branch-scope isolation (`403 BRANCH_OUT_OF_SCOPE`) and
 * cross-tenant isolation across those endpoints.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

interface RecordedSql {
  text: string
  normalized: string
  values: unknown[]
}

const mockSqlLog: RecordedSql[] = []

function recordSql(
  queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
  values?: unknown[],
): void {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText?.text
  if (!text) return
  const boundValues =
    values ?? (typeof queryOrText === 'object' && queryOrText !== null ? queryOrText.values : undefined) ?? []
  mockSqlLog.push({
    text,
    normalized: text.replace(/\s+/g, ' ').trim().toLowerCase(),
    values: [...boundValues],
  })
}

let pglite: PGliteType
type QueryArg = string | { text: string; values?: unknown[]; rowMode?: 'array' }
type WrappedClient = {
  query: (queryOrText: QueryArg, values?: unknown[]) => Promise<unknown>
  release: () => void
}
type WrappedPool = {
  query: (queryOrText: QueryArg, values?: unknown[]) => Promise<unknown>
  connect: () => Promise<WrappedClient>
  end: () => Promise<void>
}
let testPool: WrappedPool

function getTestPool(): WrappedPool {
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
import * as schema from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createStockTransfer } from '@/app/api/stock-transfers/route'
import { GET as getStockTransfer, PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { POST as bulkAdjustStock } from '@/app/api/stock-adjustments/bulk/route'
import { POST as completeStockTake } from '@/app/api/stock-takes/[id]/complete/route'

const TENANT_A = '11111111-1111-4111-8111-1111111111a1'
const TENANT_B = '11111111-1111-4111-8111-1111111111b1'

const OWNER_A = '22222222-2222-4222-8222-2222222222a1'
const SCOPED_USER_A = '22222222-2222-4222-8222-2222222222a2'
const OWNER_B = '22222222-2222-4222-8222-2222222222b1'

const ACT_A = '33333333-3333-4333-8333-3333333333a1'
const BRANCH_A1 = '44444444-4444-4444-8444-4444444444a1'
const BRANCH_A2 = '44444444-4444-4444-8444-4444444444a2'
const WH_FROM = '55555555-5555-4555-8555-5555555555a1'
const WH_TO = '55555555-5555-4555-8555-5555555555a2'

const ACT_B = '33333333-3333-4333-8333-3333333333b1'
const BRANCH_B1 = '44444444-4444-4444-8444-4444444444b1'
const WH_B = '55555555-5555-4555-8555-5555555555b1'

// Strictly ordered UUIDs: ITEM_A < ITEM_B < SERIAL_ITEM < SERVICE_ITEM.
// Requests submit [ITEM_B, ITEM_A] to prove queries sort independently of payload order.
const ITEM_A = '70000000-0000-4000-8000-000000000001'
const ITEM_B = '70000000-0000-4000-8000-000000000002'
const SERIAL_ITEM = '70000000-0000-4000-8000-000000000003'
const SERVICE_ITEM = '70000000-0000-4000-8000-000000000004'

const FISCAL_YEAR_A = 'ffffffff-ffff-4fff-8fff-fffffffffff1'
const STOCK_ACCOUNT_A = '99999999-9999-4999-8999-9999999999a1'
const ADJUSTMENT_ACCOUNT_A = '99999999-9999-4999-8999-9999999999a2'

const STOCK_TAKE_ID = '88888888-8888-4888-8888-8888888888a1'
const SERIAL_IDS = [
  '60000000-0000-4000-8000-000000000003',
  '60000000-0000-4000-8000-000000000001',
  '60000000-0000-4000-8000-000000000002',
] as const
const SERIAL_IDS_SORTED = [...SERIAL_IDS].sort()

type SessionRole = 'owner' | 'manager'
interface MockSession {
  user: {
    id: string
    accountId: null
    email: string
    name: string
    role: SessionRole
    tenantId: string
    tenantSlug: string
    tenantName: string
    businessType: string
    aiEnabled: false
    isSuperAdmin: false
    isOwner: boolean
    mode: 'company'
  }
}

function makeSession(params: {
  id: string
  tenantId: string
  slug: string
  name: string
  email: string
  role: SessionRole
}): MockSession {
  return {
    user: {
      id: params.id,
      accountId: null,
      email: params.email,
      name: params.name,
      role: params.role,
      tenantId: params.tenantId,
      tenantSlug: params.slug,
      tenantName: params.name,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: params.role === 'owner',
      mode: 'company',
    },
  }
}

function useSession(session: MockSession): void {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
  ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(session.user.id)
}

function ownerASession(): MockSession {
  return makeSession({
    id: OWNER_A,
    tenantId: TENANT_A,
    slug: 'lock-order-a',
    name: 'Lock Order Co A',
    email: 'owner-a@lock.test',
    role: 'owner',
  })
}

function scopedASession(): MockSession {
  return makeSession({
    id: SCOPED_USER_A,
    tenantId: TENANT_A,
    slug: 'lock-order-a',
    name: 'Lock Order Co A',
    email: 'scoped-a@lock.test',
    role: 'manager',
  })
}

function ownerBSession(): MockSession {
  return makeSession({
    id: OWNER_B,
    tenantId: TENANT_B,
    slug: 'lock-order-b',
    name: 'Lock Order Co B',
    email: 'owner-b@lock.test',
    role: 'owner',
  })
}

// ─── SQL Recorder Assertion Helpers ──────────────────────────────────────────

function findSqlIndex(predicate: (entry: RecordedSql) => boolean, fromIndex = 0): number {
  for (let i = fromIndex; i < mockSqlLog.length; i += 1) {
    if (predicate(mockSqlLog[i])) return i
  }
  return -1
}

function findAllSqlIndices(predicate: (entry: RecordedSql) => boolean): number[] {
  const indices: number[] = []
  for (let i = 0; i < mockSqlLog.length; i += 1) {
    if (predicate(mockSqlLog[i])) indices.push(i)
  }
  return indices
}

const isWarehouseShareLock = (e: RecordedSql): boolean =>
  e.normalized.includes('from "warehouses"') && /\bfor share\b/.test(e.normalized)

const isAccountingSettingsShareLock = (e: RecordedSql): boolean =>
  e.normalized.includes('from "accounting_settings"') && /\bfor share\b/.test(e.normalized)

const isCounterLockOrUpsert = (e: RecordedSql): boolean =>
  e.normalized.includes('pg_advisory_xact_lock') || e.normalized.includes('insert into document_counters')

const isTransferRowLock = (e: RecordedSql): boolean =>
  e.normalized.includes('from "stock_transfers"') && /\bfor update\b/.test(e.normalized)

const isStockTakeRowLock = (e: RecordedSql): boolean =>
  e.normalized.includes('from "stock_takes"') && /\bfor update\b/.test(e.normalized)

const isItemsForUpdateSorted = (e: RecordedSql): boolean =>
  e.normalized.includes('from "items"') &&
  /\bfor update\b/.test(e.normalized) &&
  !/\bfor key share\b/.test(e.normalized) &&
  /order by\s+(?:"items"\.)?"id"/.test(e.normalized)

const isWarehouseStockForUpdateSorted = (e: RecordedSql): boolean =>
  e.normalized.includes('from "warehouse_stock"') &&
  /\bfor update\b/.test(e.normalized) &&
  /order by\s+(?:"warehouse_stock"\.)?"item_id"/.test(e.normalized)

const isWarehouseStockDualWarehouseSorted = (e: RecordedSql): boolean =>
  e.normalized.includes('from "warehouse_stock"') &&
  /\bfor update\b/.test(e.normalized) &&
  /order by\s+(?:"warehouse_stock"\.)?"item_id"(?:\s+asc)?\s*,\s*(?:"warehouse_stock"\.)?"warehouse_id"/.test(e.normalized)

const isSerialsForUpdateSorted = (e: RecordedSql): boolean =>
  e.normalized.includes('from "item_serial_numbers"') &&
  /\bfor update\b/.test(e.normalized) &&
  /order by\s+(?:"item_serial_numbers"\.)?"id"/.test(e.normalized)

const isStockTransferInsert = (e: RecordedSql): boolean =>
  e.normalized.startsWith('insert into "stock_transfers"')

const isStockMovementInsert = (e: RecordedSql): boolean =>
  e.normalized.startsWith('insert into "stock_movements"')

const isGlEntryInsert = (e: RecordedSql): boolean =>
  e.normalized.startsWith('insert into "gl_entries"')

// ─── Seed & Reset Helpers ────────────────────────────────────────────────────

async function resetMutableState(): Promise<void> {
  mockSqlLog.length = 0
  await withoutTenant(async (tx) => {
    await tx.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_A))
    await tx.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_A))
    await tx.delete(schema.serialNumberMovements).where(eq(schema.serialNumberMovements.tenantId, TENANT_A))
    await tx.delete(schema.stockTransferItems).where(eq(schema.stockTransferItems.tenantId, TENANT_A))
    await tx.delete(schema.stockTransfers).where(eq(schema.stockTransfers.tenantId, TENANT_A))
    await tx.delete(schema.stockTakeItems).where(eq(schema.stockTakeItems.tenantId, TENANT_A))
    await tx.delete(schema.stockTakes).where(eq(schema.stockTakes.tenantId, TENANT_A))
    await tx.delete(schema.warehouseStock).where(eq(schema.warehouseStock.tenantId, TENANT_A))
    await tx.delete(schema.itemSerialNumbers).where(eq(schema.itemSerialNumbers.tenantId, TENANT_A))

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_A, warehouseId: WH_FROM, itemId: ITEM_A, currentStock: '20.000', reservedStock: '0.000', minStock: '0.000' },
      { tenantId: TENANT_A, warehouseId: WH_FROM, itemId: ITEM_B, currentStock: '20.000', reservedStock: '0.000', minStock: '0.000' },
      { tenantId: TENANT_A, warehouseId: WH_FROM, itemId: SERIAL_ITEM, currentStock: '3.000', reservedStock: '0.000', minStock: '0.000' },
      { tenantId: TENANT_A, warehouseId: WH_TO, itemId: ITEM_A, currentStock: '5.000', reservedStock: '0.000', minStock: '0.000' },
      { tenantId: TENANT_A, warehouseId: WH_TO, itemId: ITEM_B, currentStock: '5.000', reservedStock: '0.000', minStock: '0.000' },
      { tenantId: TENANT_A, warehouseId: WH_TO, itemId: SERIAL_ITEM, currentStock: '0.000', reservedStock: '0.000', minStock: '0.000' },
    ])

    await tx.insert(schema.itemSerialNumbers).values(
      SERIAL_IDS.map((id, idx) => ({
        id,
        tenantId: TENANT_A,
        itemId: SERIAL_ITEM,
        warehouseId: WH_FROM,
        serialNumber: `SN-LOCK-${idx + 1}`,
        status: 'available' as const,
      })),
    )
  })
}

async function readCounterValue(series: string): Promise<bigint> {
  return withoutTenant(async (tx) => {
    const [row] = await tx
      .select({ lastValue: schema.documentCounters.lastValue })
      .from(schema.documentCounters)
      .where(and(
        eq(schema.documentCounters.tenantId, TENANT_A),
        eq(schema.documentCounters.series, series),
      ))
    return row?.lastValue ?? BigInt(0)
  })
}

async function readStock(warehouseId: string, itemId: string): Promise<{ current: string; reserved: string }> {
  return withoutTenant(async (tx) => {
    const [row] = await tx
      .select({
        currentStock: schema.warehouseStock.currentStock,
        reservedStock: schema.warehouseStock.reservedStock,
      })
      .from(schema.warehouseStock)
      .where(and(
        eq(schema.warehouseStock.tenantId, TENANT_A),
        eq(schema.warehouseStock.warehouseId, warehouseId),
        eq(schema.warehouseStock.itemId, itemId),
      ))
    return {
      current: String(row?.currentStock ?? '0.000'),
      reserved: String(row?.reservedStock ?? '0.000'),
    }
  })
}

async function postTransfer(items: Array<{ itemId: string; quantity: number }>) {
  return createStockTransfer(
    new NextRequest('http://localhost/api/stock-transfers', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-PosPay-Error-Contract': '1',
      },
      body: JSON.stringify({
        fromWarehouseId: WH_FROM,
        toWarehouseId: WH_TO,
        items,
        notes: 'Slice 2Q lock-order transfer',
      }),
    }),
  )
}

async function putTransfer(id: string, body: Record<string, unknown>) {
  return updateStockTransfer(
    new NextRequest(`http://localhost/api/stock-transfers/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )
}

async function seedStockTake(status: 'in_progress' | 'pending_review' = 'in_progress'): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.stockTakes).values({
      id: STOCK_TAKE_ID,
      tenantId: TENANT_A,
      countNo: 'SC-20261226-001',
      warehouseId: WH_FROM,
      status,
      countType: 'partial',
      createdBy: OWNER_A,
    })
    // Insert items in reverse UUID order (ITEM_B before ITEM_A) plus a service item.
    await tx.insert(schema.stockTakeItems).values([
      {
        tenantId: TENANT_A,
        stockTakeId: STOCK_TAKE_ID,
        itemId: ITEM_B,
        itemName: 'Item B',
        expectedQuantity: '20.000',
        countedQuantity: '23.000',
        variance: '3.000',
        varianceValue: '15.000',
        costPrice: '5.000',
      },
      {
        tenantId: TENANT_A,
        stockTakeId: STOCK_TAKE_ID,
        itemId: SERVICE_ITEM,
        itemName: 'Labor Service',
        expectedQuantity: '0.000',
        countedQuantity: null,
        variance: '0.000',
        varianceValue: '0.000',
        costPrice: '0.000',
      },
      {
        tenantId: TENANT_A,
        stockTakeId: STOCK_TAKE_ID,
        itemId: ITEM_A,
        itemName: 'Item A',
        expectedQuantity: '20.000',
        countedQuantity: '18.000',
        variance: '-2.000',
        varianceValue: '-8.000',
        costPrice: '4.000',
      },
    ])
  })
}

describe('stock writers deterministic T029 lock order (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      async query(queryOrText, values) {
        recordSql(queryOrText, values)
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
      async connect() {
        const client = await basePool.connect()
        return {
          async query(queryOrText, values) {
            recordSql(queryOrText, values)
            return client.query(queryOrText, values)
          },
          release() {
            client.release()
          },
        }
      },
      async end() {
        // pglite is closed in afterAll
      },
    }
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Lock Order Co A', slug: 'lock-order-a', email: 'owner-a@lock.test', currency: 'KWD' },
        { id: TENANT_B, name: 'Lock Order Co B', slug: 'lock-order-b', email: 'owner-b@lock.test', currency: 'KWD' },
      ])
      await tx.insert(schema.activities).values([
        { id: ACT_A, tenantId: TENANT_A, name: 'Retail A', businessType: 'retail', isDefault: true, isActive: true },
        { id: ACT_B, tenantId: TENANT_B, name: 'Retail B', businessType: 'retail', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.branches).values([
        { id: BRANCH_A1, tenantId: TENANT_A, activityId: ACT_A, name: 'Branch A1', code: 'BR-A1', isDefault: true, isActive: true },
        { id: BRANCH_A2, tenantId: TENANT_A, activityId: ACT_A, name: 'Branch A2', code: 'BR-A2', isDefault: false, isActive: true },
        { id: BRANCH_B1, tenantId: TENANT_B, activityId: ACT_B, name: 'Branch B1', code: 'BR-B1', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_FROM, tenantId: TENANT_A, branchId: BRANCH_A1, name: 'Source WH', code: 'WH-FROM', isDefault: true, isActive: true },
        { id: WH_TO, tenantId: TENANT_A, branchId: BRANCH_A2, name: 'Dest WH', code: 'WH-TO', isDefault: false, isActive: true },
        { id: WH_B, tenantId: TENANT_B, branchId: BRANCH_B1, name: 'Tenant B WH', code: 'WH-B1', isDefault: true, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_A, tenantId: TENANT_A, email: 'owner-a@lock.test', passwordHash: 'h', fullName: 'Owner A', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_USER_A, tenantId: TENANT_A, email: 'scoped-a@lock.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: OWNER_B, tenantId: TENANT_B, email: 'owner-b@lock.test', passwordHash: 'h', fullName: 'Owner B', role: 'owner', accessMode: 'company', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_A,
        userId: SCOPED_USER_A,
        branchId: BRANCH_A2,
      })
      await tx.insert(schema.items).values([
        { id: ITEM_A, tenantId: TENANT_A, name: 'Item A', sku: 'LOCK-A', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '4.000' },
        { id: ITEM_B, tenantId: TENANT_A, name: 'Item B', sku: 'LOCK-B', kind: 'product', trackStock: true, sellingPrice: '12.000', costPrice: '5.000' },
        { id: SERIAL_ITEM, tenantId: TENANT_A, name: 'Serialized Device', sku: 'LOCK-SN', kind: 'product', trackStock: true, trackSerialNumbers: true, sellingPrice: '50.000', costPrice: '30.000' },
        { id: SERVICE_ITEM, tenantId: TENANT_A, name: 'Labor Service', sku: 'LOCK-SVC', kind: 'service', durationMinutes: 30, trackStock: false, sellingPrice: '15.000', costPrice: '0.000' },
      ])
      await tx.insert(schema.fiscalYears).values({
        id: FISCAL_YEAR_A,
        tenantId: TENANT_A,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })
      await tx.insert(schema.chartOfAccounts).values([
        { id: STOCK_ACCOUNT_A, tenantId: TENANT_A, currency: 'KWD', name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
        { id: ADJUSTMENT_ACCOUNT_A, tenantId: TENANT_A, currency: 'KWD', name: 'Stock Adjustment', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
      ])
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_A,
        defaultStockAccountId: STOCK_ACCOUNT_A,
        defaultStockAdjustmentAccountId: ADJUSTMENT_ACCOUNT_A,
        currentFiscalYearId: FISCAL_YEAR_A,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await pglite?.close()
  })

  beforeEach(async () => {
    useSession(ownerASession())
    await resetMutableState()
  })

  // ─── 1. POST /api/stock-transfers ──────────────────────────────────────────

  it('POST /api/stock-transfers locks 10 -> 11a -> 11c -> 12 for reverse-ID and duplicate lines', async () => {
    const res = await postTransfer([
      { itemId: ITEM_B, quantity: 2 },
      { itemId: ITEM_A, quantity: 1 },
      { itemId: ITEM_B, quantity: 3 },
    ])
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.status).toBe('draft')
    expect(body.items).toHaveLength(3)

    const counterIdx = findSqlIndex(isCounterLockOrUpsert)
    const itemsIdx = findSqlIndex(isItemsForUpdateSorted, counterIdx + 1)
    const stockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, itemsIdx + 1)
    const insertIdx = findSqlIndex(isStockTransferInsert, stockIdx + 1)

    expect(counterIdx).toBeGreaterThanOrEqual(0)
    expect(itemsIdx).toBeGreaterThan(counterIdx)
    expect(stockIdx).toBeGreaterThan(itemsIdx)
    expect(insertIdx).toBeGreaterThan(stockIdx)
  })

  it('POST /api/stock-transfers rolls back counter and writes 0 transfers on insufficient grouped demand', async () => {
    const counterSeries = `ST${new Date().getFullYear()}`
    const counterBefore = await readCounterValue(counterSeries)

    const res = await postTransfer([
      { itemId: ITEM_B, quantity: 12 },
      { itemId: ITEM_A, quantity: 1 },
      { itemId: ITEM_B, quantity: 12 },
    ])
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.issue?.code).toBe('STOCK_TRANSFER_INSUFFICIENT_STOCK')

    const transfers = await withoutTenant((tx) =>
      tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.tenantId, TENANT_A)),
    )
    expect(transfers).toHaveLength(0)
    expect(await readCounterValue(counterSeries)).toBe(counterBefore)
  })

  // ─── 2. PUT /api/stock-transfers/[id] full lifecycle ───────────────────────

  it('PUT /api/stock-transfers/[id] preserves T029 order across submit, approve, ship and short receive', async () => {
    const createdRes = await postTransfer([
      { itemId: ITEM_B, quantity: 2 },
      { itemId: SERIAL_ITEM, quantity: 2 },
      { itemId: ITEM_A, quantity: 3 },
      { itemId: ITEM_B, quantity: 1 },
    ])
    expect(createdRes.status).toBe(200)
    const created = await createdRes.json()
    const transferId = created.id as string
    const createdItems = created.items as Array<{ id: string; itemId: string; quantity: string }>
    const itemALine = createdItems.find((line) => line.itemId === ITEM_A)!
    const serialLine = createdItems.find((line) => line.itemId === SERIAL_ITEM)!

    // submit_for_approval: 4 -> 11a -> 11c
    mockSqlLog.length = 0
    const submitRes = await putTransfer(transferId, { action: 'submit_for_approval' })
    expect(submitRes.status).toBe(200)
    expect((await submitRes.json()).status).toBe('pending_approval')

    const submitTxIdx = findSqlIndex(isTransferRowLock)
    const submitItemsIdx = findSqlIndex(isItemsForUpdateSorted, submitTxIdx + 1)
    const submitStockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, submitItemsIdx + 1)
    expect(submitTxIdx).toBeGreaterThanOrEqual(0)
    expect(submitItemsIdx).toBeGreaterThan(submitTxIdx)
    expect(submitStockIdx).toBeGreaterThan(submitItemsIdx)

    // approve (reservation): 4 -> 11a -> 11c -> increments reserved_stock (summed for duplicate ITEM_B)
    mockSqlLog.length = 0
    const approveRes = await putTransfer(transferId, { action: 'approve' })
    expect(approveRes.status).toBe(200)
    expect((await approveRes.json()).status).toBe('approved')

    const approveTxIdx = findSqlIndex(isTransferRowLock)
    const approveItemsIdx = findSqlIndex(isItemsForUpdateSorted, approveTxIdx + 1)
    const approveStockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, approveItemsIdx + 1)
    expect(approveTxIdx).toBeGreaterThanOrEqual(0)
    expect(approveItemsIdx).toBeGreaterThan(approveTxIdx)
    expect(approveStockIdx).toBeGreaterThan(approveItemsIdx)

    expect((await readStock(WH_FROM, ITEM_B)).reserved).toBe('3.000')
    expect((await readStock(WH_FROM, ITEM_A)).reserved).toBe('3.000')
    expect((await readStock(WH_FROM, SERIAL_ITEM)).reserved).toBe('2.000')

    // ship (issue): 4 -> 11a -> 11c -> 11d BEFORE 12 (stock_movements)
    mockSqlLog.length = 0
    const shipRes = await putTransfer(transferId, { action: 'ship' })
    expect(shipRes.status).toBe(200)
    expect((await shipRes.json()).status).toBe('in_transit')

    const shipTxIdx = findSqlIndex(isTransferRowLock)
    const shipItemsIdx = findSqlIndex(isItemsForUpdateSorted, shipTxIdx + 1)
    const shipStockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, shipItemsIdx + 1)
    const shipSerialIdx = findSqlIndex(isSerialsForUpdateSorted, shipStockIdx + 1)
    const shipFirstMovementIdx = findSqlIndex(isStockMovementInsert)
    expect(shipTxIdx).toBeGreaterThanOrEqual(0)
    expect(shipItemsIdx).toBeGreaterThan(shipTxIdx)
    expect(shipStockIdx).toBeGreaterThan(shipItemsIdx)
    expect(shipSerialIdx).toBeGreaterThan(shipStockIdx)
    expect(shipFirstMovementIdx).toBeGreaterThan(shipSerialIdx)

    // Persisted serial IDs on the transfer line follow deterministic ascending UUID order.
    const [shippedSerialLine] = await withoutTenant((tx) =>
      tx.select({ serialNumberIds: schema.stockTransferItems.serialNumberIds })
        .from(schema.stockTransferItems)
        .where(eq(schema.stockTransferItems.id, serialLine.id)),
    )
    expect(shippedSerialLine.serialNumberIds).toEqual(SERIAL_IDS_SORTED.slice(0, 2))
    const pickedSerials = shippedSerialLine.serialNumberIds!

    // receive (short receipt + missing serial + GL cost > 0): 4 -> 11a -> 11c -> 11d BEFORE 12 BEFORE 13
    mockSqlLog.length = 0
    const receiveRes = await putTransfer(transferId, {
      action: 'receive',
      shortfallReason: 'One device and one unit lost in transit',
      receivedItems: [
        { transferItemId: itemALine.id, receivedQuantity: 2 },
        { transferItemId: serialLine.id, receivedQuantity: 1, missingSerialNumberIds: [pickedSerials[0]] },
      ],
    })
    expect(receiveRes.status).toBe(200)
    expect((await receiveRes.json()).status).toBe('completed')

    const recTxIdx = findSqlIndex(isTransferRowLock)
    const recItemsIdx = findSqlIndex(isItemsForUpdateSorted, recTxIdx + 1)
    const recStockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, recItemsIdx + 1)
    const recSerialIdx = findSqlIndex(isSerialsForUpdateSorted, recStockIdx + 1)
    const recMovementIndices = findAllSqlIndices(isStockMovementInsert)
    const recGlIndices = findAllSqlIndices(isGlEntryInsert)

    expect(recTxIdx).toBeGreaterThanOrEqual(0)
    expect(recItemsIdx).toBeGreaterThan(recTxIdx)
    expect(recStockIdx).toBeGreaterThan(recItemsIdx)
    expect(recSerialIdx).toBeGreaterThan(recStockIdx)
    expect(recMovementIndices.length).toBeGreaterThan(0)
    expect(recGlIndices.length).toBeGreaterThan(0)
    expect(Math.min(...recMovementIndices)).toBeGreaterThan(recSerialIdx)
    expect(Math.max(...recMovementIndices)).toBeLessThan(Math.min(...recGlIndices))

    const serialRows = await withoutTenant((tx) =>
      tx.select({ id: schema.itemSerialNumbers.id, status: schema.itemSerialNumbers.status })
        .from(schema.itemSerialNumbers)
        .where(inArray(schema.itemSerialNumbers.id, pickedSerials))
        .orderBy(asc(schema.itemSerialNumbers.id)),
    )
    expect(serialRows.find((r) => r.id === pickedSerials[0])?.status).toBe('lost')
    expect(serialRows.find((r) => r.id === pickedSerials[1])?.status).toBe('available')
  })

  it('PUT /api/stock-transfers/[id] cancel from approved releases reservation under 4 -> 11a -> 11c', async () => {
    const createdRes = await postTransfer([
      { itemId: ITEM_B, quantity: 4 },
      { itemId: ITEM_A, quantity: 2 },
    ])
    const transferId = (await createdRes.json()).id as string
    expect((await putTransfer(transferId, { action: 'submit_for_approval' })).status).toBe(200)
    expect((await putTransfer(transferId, { action: 'approve' })).status).toBe(200)
    expect((await readStock(WH_FROM, ITEM_A)).reserved).toBe('2.000')
    expect((await readStock(WH_FROM, ITEM_B)).reserved).toBe('4.000')

    mockSqlLog.length = 0
    const cancelRes = await putTransfer(transferId, { action: 'cancel', cancellationReason: 'Plan changed' })
    expect(cancelRes.status).toBe(200)
    expect((await cancelRes.json()).status).toBe('cancelled')

    const txIdx = findSqlIndex(isTransferRowLock)
    const itemsIdx = findSqlIndex(isItemsForUpdateSorted, txIdx + 1)
    const stockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, itemsIdx + 1)
    expect(txIdx).toBeGreaterThanOrEqual(0)
    expect(itemsIdx).toBeGreaterThan(txIdx)
    expect(stockIdx).toBeGreaterThan(itemsIdx)

    expect((await readStock(WH_FROM, ITEM_A)).reserved).toBe('0.000')
    expect((await readStock(WH_FROM, ITEM_B)).reserved).toBe('0.000')
  })

  it('PUT /api/stock-transfers/[id] cancel from in_transit locks both warehouses in ONE 11c pass + 11d before 12', async () => {
    const createdRes = await postTransfer([
      { itemId: ITEM_B, quantity: 2 },
      { itemId: SERIAL_ITEM, quantity: 2 },
      { itemId: ITEM_A, quantity: 3 },
    ])
    const created = await createdRes.json()
    const transferId = created.id as string
    const createdItems = created.items as Array<{ id: string; itemId: string }>
    const itemALine = createdItems.find((line) => line.itemId === ITEM_A)!
    const serialLine = createdItems.find((line) => line.itemId === SERIAL_ITEM)!

    expect((await putTransfer(transferId, { action: 'submit_for_approval' })).status).toBe(200)
    expect((await putTransfer(transferId, { action: 'approve' })).status).toBe(200)
    expect((await putTransfer(transferId, { action: 'ship' })).status).toBe(200)

    // Seed a partial receipt on ITEM_A so both destination reversal and source restore run.
    await withoutTenant((tx) =>
      tx.update(schema.stockTransferItems)
        .set({ receivedQuantity: '1.000' })
        .where(eq(schema.stockTransferItems.id, itemALine.id)),
    )

    const [shippedSerialLine] = await withoutTenant((tx) =>
      tx.select({ serialNumberIds: schema.stockTransferItems.serialNumberIds })
        .from(schema.stockTransferItems)
        .where(eq(schema.stockTransferItems.id, serialLine.id)),
    )
    const shippedSerialIds = shippedSerialLine.serialNumberIds ?? []
    expect(shippedSerialIds).toHaveLength(2)

    mockSqlLog.length = 0
    const cancelRes = await putTransfer(transferId, {
      action: 'cancel',
      cancellationReason: 'Returned before full delivery',
    })
    expect(cancelRes.status).toBe(200)
    expect((await cancelRes.json()).status).toBe('cancelled')

    const txIdx = findSqlIndex(isTransferRowLock)
    const itemsIdx = findSqlIndex(isItemsForUpdateSorted, txIdx + 1)
    const dualStockIndices = findAllSqlIndices(isWarehouseStockDualWarehouseSorted)
    const allStockForUpdate = findAllSqlIndices(
      (e) => e.normalized.includes('from "warehouse_stock"') && /\bfor update\b/.test(e.normalized),
    )
    const serialIdx = findSqlIndex(isSerialsForUpdateSorted, (dualStockIndices[0] ?? itemsIdx) + 1)
    const firstMovementIdx = findSqlIndex(isStockMovementInsert)

    expect(txIdx).toBeGreaterThanOrEqual(0)
    expect(itemsIdx).toBeGreaterThan(txIdx)
    expect(dualStockIndices).toHaveLength(1)
    expect(allStockForUpdate).toHaveLength(1)
    expect(dualStockIndices[0]).toBeGreaterThan(itemsIdx)
    expect(serialIdx).toBeGreaterThan(dualStockIndices[0])
    expect(firstMovementIdx).toBeGreaterThan(serialIdx)

    // Source stock restored, partial destination receipt reversed, serials returned to source.
    expect((await readStock(WH_FROM, ITEM_A)).current).toBe('20.000')
    expect((await readStock(WH_FROM, ITEM_B)).current).toBe('20.000')
    expect((await readStock(WH_TO, ITEM_A)).current).toBe('4.000')
    const returnedSerials = await withoutTenant((tx) =>
      tx.select({ id: schema.itemSerialNumbers.id, warehouseId: schema.itemSerialNumbers.warehouseId })
        .from(schema.itemSerialNumbers)
        .where(inArray(schema.itemSerialNumbers.id, shippedSerialIds)),
    )
    expect(returnedSerials.every((s) => s.warehouseId === WH_FROM)).toBe(true)
  })

  // ─── 3. POST /api/stock-adjustments/bulk ───────────────────────────────────

  it('POST /api/stock-adjustments/bulk locks warehouses -> accounting_settings -> 11a FOR UPDATE -> 11c -> all 12 before all 13', async () => {
    const res = await bulkAdjustStock(
      new NextRequest('http://localhost/api/stock-adjustments/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId: WH_FROM,
          adjustments: [
            { itemId: ITEM_B, newQuantity: 25, reason: 'Found extra box' },
            { itemId: SERVICE_ITEM, newQuantity: 5, reason: 'Service should skip' },
            { itemId: ITEM_A, newQuantity: 17, reason: 'Damaged units' },
          ],
        }),
      }),
    )
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.adjusted).toBe(2)
    expect(body.total).toBe(3)
    expect(body.errors.join(' ')).toContain('SERVICE_ITEM')

    const whIdx = findSqlIndex(isWarehouseShareLock)
    const acctIdx = findSqlIndex(isAccountingSettingsShareLock, whIdx + 1)
    const itemsIdx = findSqlIndex(isItemsForUpdateSorted, acctIdx + 1)
    const itemsKeyShareIdx = findSqlIndex(
      (e) => e.normalized.includes('from "items"') && /\bfor key share\b/.test(e.normalized),
    )
    const stockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, itemsIdx + 1)
    const movementIndices = findAllSqlIndices(isStockMovementInsert)
    const glIndices = findAllSqlIndices(isGlEntryInsert)

    expect(whIdx).toBeGreaterThanOrEqual(0)
    expect(acctIdx).toBeGreaterThan(whIdx)
    expect(itemsIdx).toBeGreaterThan(acctIdx)
    expect(itemsKeyShareIdx).toBe(-1)
    expect(stockIdx).toBeGreaterThan(itemsIdx)
    expect(movementIndices.length).toBe(2)
    expect(glIndices.length).toBeGreaterThan(0)
    expect(Math.min(...movementIndices)).toBeGreaterThan(stockIdx)
    expect(Math.max(...movementIndices)).toBeLessThan(Math.min(...glIndices))

    expect((await readStock(WH_FROM, ITEM_A)).current).toBe('17.000')
    expect((await readStock(WH_FROM, ITEM_B)).current).toBe('25.000')
  })

  // ─── 4. POST /api/stock-takes/[id]/complete ────────────────────────────────

  it('POST /api/stock-takes/[id]/complete locks 4 -> 11a -> 11c -> all 12 before all 13', async () => {
    await seedStockTake('in_progress')

    const res = await completeStockTake(
      new NextRequest(`http://localhost/api/stock-takes/${STOCK_TAKE_ID}/complete`, { method: 'POST' }),
      { params: Promise.resolve({ id: STOCK_TAKE_ID }) },
    )
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.adjustmentCount).toBe(2)
    expect(body.skippedServices).toBe(1)

    const takeIdx = findSqlIndex(isStockTakeRowLock)
    const itemsIdx = findSqlIndex(isItemsForUpdateSorted, takeIdx + 1)
    const stockIdx = findSqlIndex(isWarehouseStockForUpdateSorted, itemsIdx + 1)
    const movementIndices = findAllSqlIndices(isStockMovementInsert)
    const glIndices = findAllSqlIndices(isGlEntryInsert)

    expect(takeIdx).toBeGreaterThanOrEqual(0)
    expect(itemsIdx).toBeGreaterThan(takeIdx)
    expect(stockIdx).toBeGreaterThan(itemsIdx)
    expect(movementIndices.length).toBe(2)
    expect(glIndices.length).toBeGreaterThan(0)
    expect(Math.min(...movementIndices)).toBeGreaterThan(stockIdx)
    expect(Math.max(...movementIndices)).toBeLessThan(Math.min(...glIndices))

    expect((await readStock(WH_FROM, ITEM_A)).current).toBe('18.000')
    expect((await readStock(WH_FROM, ITEM_B)).current).toBe('23.000')
  })

  // ─── 5. Branch-scope and cross-tenant isolation ────────────────────────────

  it('refuses bulk adjustment and stock-take completion with 403 BRANCH_OUT_OF_SCOPE and changes nothing', async () => {
    await seedStockTake('in_progress')
    useSession(scopedASession())

    const bulkRes = await bulkAdjustStock(
      new NextRequest('http://localhost/api/stock-adjustments/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId: WH_FROM,
          adjustments: [{ itemId: ITEM_A, newQuantity: 1 }],
        }),
      }),
    )
    expect(bulkRes.status).toBe(403)
    expect((await bulkRes.json()).reason).toBe('BRANCH_OUT_OF_SCOPE')

    const takeRes = await completeStockTake(
      new NextRequest(`http://localhost/api/stock-takes/${STOCK_TAKE_ID}/complete`, { method: 'POST' }),
      { params: Promise.resolve({ id: STOCK_TAKE_ID }) },
    )
    expect(takeRes.status).toBe(403)
    expect((await takeRes.json()).reason).toBe('BRANCH_OUT_OF_SCOPE')

    expect((await readStock(WH_FROM, ITEM_A)).current).toBe('20.000')
    const movements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_A)),
    )
    expect(movements).toHaveLength(0)
    const [take] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTakes).where(eq(schema.stockTakes.id, STOCK_TAKE_ID)),
    )
    expect(take.status).toBe('in_progress')
  })

  it('isolates Tenant A transfers, stock takes and adjustments from Tenant B', async () => {
    const createdRes = await postTransfer([{ itemId: ITEM_A, quantity: 2 }])
    expect(createdRes.status).toBe(200)
    const transferId = (await createdRes.json()).id as string
    await seedStockTake('in_progress')

    useSession(ownerBSession())

    const getRes = await getStockTransfer(
      new NextRequest(`http://localhost/api/stock-transfers/${transferId}`),
      { params: Promise.resolve({ id: transferId }) },
    )
    expect(getRes.status).toBe(404)

    const putRes = await putTransfer(transferId, { action: 'submit_for_approval' })
    expect(putRes.status).toBe(404)

    const bulkRes = await bulkAdjustStock(
      new NextRequest('http://localhost/api/stock-adjustments/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId: WH_FROM,
          adjustments: [{ itemId: ITEM_A, newQuantity: 1 }],
        }),
      }),
    )
    expect([403, 404]).toContain(bulkRes.status)

    const takeRes = await completeStockTake(
      new NextRequest(`http://localhost/api/stock-takes/${STOCK_TAKE_ID}/complete`, { method: 'POST' }),
      { params: Promise.resolve({ id: STOCK_TAKE_ID }) },
    )
    expect(takeRes.status).toBe(404)

    expect((await readStock(WH_FROM, ITEM_A)).current).toBe('20.000')
    const [transfer] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, transferId)),
    )
    expect(transfer.status).toBe('draft')
    const [take] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTakes).where(eq(schema.stockTakes.id, STOCK_TAKE_ID)),
    )
    expect(take.status).toBe('in_progress')
  })
})
