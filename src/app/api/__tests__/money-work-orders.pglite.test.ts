/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * PR 5: a work order keeps every amount exact at the currency's decimals.
 *
 * A work order is the vehicle module's document: a part line, a labour line, the
 * document totals and the invoice that carries them. Every one of those amounts is
 * money, so the currency of the tenant decides the number of decimals: a KWD amount
 * keeps its fils, a SAR amount is rounded to its halalas before it is stored, and the
 * invoice repeats the stored work-order amounts without changing a digit
 * (spec User Story 5, FR-010 to FR-015, FR-019, SC-002 and SC-003).
 *
 * The assertions read the rows back from a real PostgreSQL (PGlite) database, so what
 * is checked is what the product stores and shows, not what the route answered.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

type TestQueryClient = {
  query<R = Record<string, unknown>>(
    queryOrText: string | PgQueryConfig,
    values?: unknown[]
  ): Promise<{
    rows: R[]
    rowCount: number
    fields: Array<{ name: string; dataTypeID: number }>
    command: string
  }>
  release(): void
}

let pglite: PGliteType
/** The DATABASE_APP_ROLE the environment carried before this suite overrode it. */
let oldAppRole: string | undefined
let testDb: ReturnType<typeof drizzle<typeof schema>>
let testClient: TestQueryClient
let beforeWorkOrderLock: (() => Promise<void>) | undefined
/**
 * WO-CANCEL-409-TEST: runs right before the FIRST statement that locks a row of
 * the invoice (`from "sales" ... for update`), which is the lock the validator
 * takes after the unlocked pre-read of the route.
 */
let beforeSaleLock: (() => Promise<void>) | undefined

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

function getTestClient(): TestQueryClient {
  if (!testClient) {
    throw new Error('PGlite testClient is not initialized yet')
  }
  return testClient
}

jest.mock('@/lib/db', () => {
  const { setRequestScope, loadBranchScope } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  // The scope of the request is loaded the production way (station 1.9, K12):
  // from the row of the user and its user_scopes grants, never from what the
  // session claims. Every person the fixtures seed is `role: 'owner'` in the
  // database, so every existing case keeps the company scope it always had,
  // and a case that seeds a scoped manager gets the real branch scope of that
  // manager (WO-CANCEL-BOOKS round 2, the scoped books below).
  async function setScopeOfPerson(session: { user: { tenantId: string; id: string } }) {
    setRequestScope(session, await loadBranchScope(getTestDb(), session.user.tenantId, session.user.id))
  }

  return {
    db: dbProxy,
    // The production `withTenant` runs its callback inside ONE transaction
    // (src/lib/db/tenant-context.ts), so the harness does the same: a write that fails
    // half way leaves nothing behind, exactly as it does in production.
    withTenant: jest.fn(async (session: object, cb: (tx: unknown) => Promise<unknown>) => {
      await setScopeOfPerson(session as { user: { tenantId: string; id: string } })
      return getTestDb().transaction((tx) => cb(tx) as never)
    }),
    withTenantTransaction: jest.fn(
      async (session: object, cb: (tx: unknown, client: TestQueryClient) => Promise<unknown>) => {
        await setScopeOfPerson(session as { user: { tenantId: string; id: string } })
        return getTestDb().transaction((tx) => cb(tx, getTestClient()) as never)
      }
    ),
    withAuthTenantTransaction: jest.fn(async (cb: (session: object, tx: unknown) => Promise<unknown>) => {
      const session = await mockAuthWithCompany()
      await setScopeOfPerson(session as { user: { tenantId: string; id: string } })
      return getTestDb().transaction((tx) => cb(session, tx) as never)
    }),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

// Sol R2 (P2): the pool of the REAL withTenant path, over the very PGlite
// instance the harness replays the migrations into. Only the two scoped
// cases reach it, through `jest.requireActual('@/lib/db')`, so the mock of
// `@/lib/db` above keeps answering every other case of this file unchanged.
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pglite)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/files/storage-lifecycle', () => ({
  ...jest.requireActual<typeof import('@/lib/files/storage-lifecycle')>('@/lib/files/storage-lifecycle'),
  deleteObjectIfUnreferenced: jest.fn(async () => undefined),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/file-cleanup')>('@/lib/utils/file-cleanup'),
  deleteWorkOrderInspectionFiles: jest.fn(async () => undefined),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { postWorkOrderPartsToGL } from '@/lib/accounting/auto-post'
import { sumMoney } from '@/lib/money'
import { workOrderScreenTotals } from '@/lib/work-orders/screen-totals'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { DELETE as deleteWorkOrder } from '@/app/api/work-orders/[id]/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'
import { PUT as updateWorkOrderPart } from '@/app/api/work-orders/[id]/parts/route'
import { PUT as updateWorkOrderService } from '@/app/api/work-orders/[id]/services/route'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { assertNoActiveAccountingAllocations } from '@/lib/accounting/void-sale-credit'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { scopeOf } from '@/lib/branches/scope'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_KWD = 'b0000000-0000-4000-8000-000000000001'
const BRANCH_SAR = 'b0000000-0000-4000-8000-000000000002'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

interface TenantFixture {
  tenantId: string
  slug: string
  name: string
  currency: 'KWD' | 'SAR'
  userId: string
  warehouseId: string
  customerId: string
  vehicleId: string
  itemId: string
  serviceTypeId: string
  branchId: string
  posProfileId: string
  shiftId: string
}

const KWD: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  branchId: BRANCH_KWD,
  slug: 'kwd-workshop',
  name: 'Kuwait Workshop',
  currency: 'KWD',
  userId: '11111111-1111-4111-8111-111111111101',
  warehouseId: '11111111-1111-4111-8111-111111111102',
  customerId: '11111111-1111-4111-8111-111111111103',
  vehicleId: '11111111-1111-4111-8111-111111111104',
  itemId: '11111111-1111-4111-8111-111111111105',
  serviceTypeId: '11111111-1111-4111-8111-111111111106',
  posProfileId: '11111111-1111-4111-8111-111111111107',
  shiftId: '11111111-1111-4111-8111-111111111108',
}

const SAR: TenantFixture = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  branchId: BRANCH_SAR,
  slug: 'sar-workshop',
  name: 'Riyadh Workshop',
  currency: 'SAR',
  userId: '22222222-2222-4222-8222-222222222201',
  warehouseId: '22222222-2222-4222-8222-222222222202',
  customerId: '22222222-2222-4222-8222-222222222203',
  vehicleId: '22222222-2222-4222-8222-222222222204',
  itemId: '22222222-2222-4222-8222-222222222205',
  serviceTypeId: '22222222-2222-4222-8222-222222222206',
  posProfileId: '22222222-2222-4222-8222-222222222207',
  shiftId: '22222222-2222-4222-8222-222222222208',
}

let activeTenant: TenantFixture = KWD

function buildSession(tenant: TenantFixture) {
  return {
    user: {
      id: tenant.userId,
      email: `owner@${tenant.slug}.example.com`,
      name: 'Workshop Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedTenant(tenant: TenantFixture) {
  await testDb.insert(schema.tenants).values({
    id: tenant.tenantId,
    name: tenant.name,
    slug: tenant.slug,
    email: `owner@${tenant.slug}.example.com`,
    currency: tenant.currency,
    businessType: 'auto_service',
  })
  // Station 1.8: every operational row carries a branch stamp, so the
  // fixture seeds the default hierarchy of the company first.
  await testDb.insert(schema.activities).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.branches).values({
    id: tenant.branchId,
    tenantId: tenant.tenantId,
    activityId: tenant.branchId,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await testDb.insert(schema.users).values({
    id: tenant.userId,
    tenantId: tenant.tenantId,
    email: `owner@${tenant.slug}.example.com`,
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Workshop Owner',
    role: 'owner',
  })
  await testDb.insert(schema.warehouses).values({
    id: tenant.warehouseId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    name: 'Main Workshop',
    code: 'MAIN',
    isDefault: true,
  })
  await testDb.insert(schema.customers).values({
    id: tenant.customerId,
    tenantId: tenant.tenantId,
    name: 'Khalid Auto Owner',
    balance: '0.000',
  })
  await testDb.insert(schema.vehicles).values({
    id: tenant.vehicleId,
    tenantId: tenant.tenantId,
    customerId: tenant.customerId,
    make: 'Toyota',
    model: 'Corolla',
    year: 2020,
    licensePlate: 'KW-1234',
  })
  await testDb.insert(schema.items).values({
    id: tenant.itemId,
    tenantId: tenant.tenantId,
    name: 'Oil Filter',
    sku: 'FILTER-1',
    costPrice: '0.500',
    sellingPrice: '1.235',
    trackStock: true,
    trackSerialNumbers: false,
  })
  await testDb.insert(schema.warehouseStock).values({
    tenantId: tenant.tenantId,
    warehouseId: tenant.warehouseId,
    itemId: tenant.itemId,
    currentStock: '100.000',
  })
  await testDb.insert(schema.posProfiles).values({
    id: tenant.posProfileId,
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    name: 'Main POS',
    code: 'MAIN-POS',
    warehouseId: tenant.warehouseId,
  })
  // The cashier of the shift is assigned to the register of that shift.
  await testDb.insert(schema.posProfileUsers).values({
    tenantId: tenant.tenantId,
    posProfileId: tenant.posProfileId,
    userId: tenant.userId,
    isDefault: true,
  })
  await testDb.insert(schema.serviceTypes).values({
    id: tenant.serviceTypeId,
    tenantId: tenant.tenantId,
    name: 'Diagnostics',
    defaultHours: '1.00',
    defaultRate: '0.005',
  })
}

async function configureLedger(tenant: TenantFixture) {
  const [year] = await testDb.insert(schema.fiscalYears).values({
    tenantId: tenant.tenantId,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
  }).returning()
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { name: 'Work In Progress', accountNumber: '1300', rootType: 'asset', accountType: 'current_asset' },
    { name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    { name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
  ]
  const [receivable, income, cash, advance, wip, cogs, stock] = await testDb.insert(schema.chartOfAccounts)
    .values(accounts.map(account => ({ ...account, tenantId: tenant.tenantId, currency: tenant.currency })))
    .returning()
  await testDb.insert(schema.accountingSettings).values({
    tenantId: tenant.tenantId,
    defaultReceivableAccountId: receivable.id,
    defaultIncomeAccountId: income.id,
    defaultCashAccountId: cash.id,
    defaultAdvanceReceivedAccountId: advance.id,
    defaultWipAccountId: wip.id,
    defaultCOGSAccountId: cogs.id,
    defaultStockAccountId: stock.id,
    currentFiscalYearId: year.id,
    autoPostSales: true,
  })
  return advance.id
}

async function invoiceState() {
  return {
    orders: await testDb.select().from(schema.workOrders).orderBy(schema.workOrders.id),
    sales: await testDb.select().from(schema.sales).orderBy(schema.sales.id),
    saleItems: await testDb.select().from(schema.saleItems).orderBy(schema.saleItems.id),
    payments: await testDb.select().from(schema.payments).orderBy(schema.payments.id),
    customers: await testDb.select().from(schema.customers).orderBy(schema.customers.id),
    credits: await testDb.select().from(schema.customerCreditTransactions).orderBy(schema.customerCreditTransactions.id),
    loyalty: await testDb.select().from(schema.loyaltyTransactions).orderBy(schema.loyaltyTransactions.id),
    gl: await testDb.select().from(schema.glEntries).orderBy(schema.glEntries.id),
    accounts: await testDb.select().from(schema.chartOfAccounts).orderBy(schema.chartOfAccounts.id),
    stock: await testDb.select().from(schema.warehouseStock).orderBy(schema.warehouseStock.id),
    movements: await testDb.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
    counters: await testDb.select().from(schema.documentCounters).orderBy(schema.documentCounters.tenantId, schema.documentCounters.series),
  }
}

interface WorkOrderBody {
  services?: Array<{
    serviceTypeId?: string
    hours?: number
    rate?: number | string
    description?: string
  }>
  parts?: Array<{
    itemId?: string
    quantity?: number
    unitPrice?: string
    discount?: string
  }>
}

/** A create request for the tenant that is active in this test. */
function workOrderRequest(tenant: TenantFixture, lines: WorkOrderBody = {}) {
  return new NextRequest('http://localhost/api/work-orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      customerId: tenant.customerId,
      vehicleId: tenant.vehicleId,
      warehouseId: tenant.warehouseId,
      odometerIn: 1000,
      ...lines,
    }),
  })
}

function invoiceRequest(workOrderId: string, body: Record<string, unknown> = {}) {
  return new NextRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The single work order the request created, read back from the database. */
async function readWorkOrder(tenant: TenantFixture) {
  const rows = await testDb
    .select()
    .from(schema.workOrders)
    .where(eq(schema.workOrders.tenantId, tenant.tenantId))
  if (rows.length !== 1) {
    throw new Error(`Expected exactly one work order, found ${rows.length}`)
  }
  return rows[0]
}

async function readPartLines(tenant: TenantFixture) {
  return testDb
    .select()
    .from(schema.workOrderParts)
    .where(eq(schema.workOrderParts.tenantId, tenant.tenantId))
    .orderBy(asc(schema.workOrderParts.unitPrice))
}

async function readServiceLines(tenant: TenantFixture) {
  return testDb
    .select()
    .from(schema.workOrderServices)
    .where(eq(schema.workOrderServices.tenantId, tenant.tenantId))
}

/** How many work orders the tenant has, read back from the database. */
async function countWorkOrders(tenant: TenantFixture) {
  const rows = await testDb
    .select({ id: schema.workOrders.id })
    .from(schema.workOrders)
    .where(eq(schema.workOrders.tenantId, tenant.tenantId))
  return rows.length
}

async function countRows(table: 'workOrderParts' | 'workOrderServices', tenant: TenantFixture) {
  const rows = await testDb
    .select({ id: schema[table].id })
    .from(schema[table])
    .where(eq(schema[table].tenantId, tenant.tenantId))
  return rows.length
}

describe('work order money at the currency decimals (PGlite)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient: TestQueryClient = {
      async query<R = Record<string, unknown>>(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        if (beforeWorkOrderLock && /from "work_orders".*for update/i.test(text)) {
          const changeWorkOrder = beforeWorkOrderLock
          beforeWorkOrderLock = undefined
          await changeWorkOrder()
        }

        if (beforeSaleLock && /from "sales"[\s\S]*for update/i.test(text)) {
          const changeSaleCustomer = beforeSaleLock
          beforeSaleLock = undefined
          await changeSaleCustomer()
        }

        const res = await pglite.query<R>(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testClient = fakeClient
    testDb = drizzle(fakeClient as never, { schema })

    await seedTenant(KWD)
    await seedTenant(SAR)
    // Sol R2 (P2): the scoped cases run the allocation guard through the REAL
    // withTenant path, so the pool client switches to the role the migrations
    // created (NOLOGIN, no BYPASSRLS) and the RLS policies really filter.
    oldAppRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
  }, 240_000)

  afterAll(async () => {
    if (oldAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = oldAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    activeTenant = KWD
    mockAuthWithCompany.mockImplementation(async () => buildSession(activeTenant))
    mockResolveUserIdRequired.mockImplementation(async () => activeTenant.userId)

    // The tables are cleared in foreign key order, so the next test starts from a
    // workshop with no work order, no invoice and untouched stock.
    await testDb.delete(schema.documentCounters)
    await testDb.delete(schema.glEntries)
    // The accounting books of the allocation guard (WO-CANCEL-BOOKS below):
    // the payment entries reference the chart of accounts, so they are
    // cleared before the ledger tables of the next test.
    await testDb.delete(schema.paymentEntryReferences)
    await testDb.delete(schema.paymentLedger)
    await testDb.delete(schema.paymentEntries)
    await testDb.delete(schema.accountingSettings)
    await testDb.delete(schema.taxTemplates)
    await testDb.delete(schema.chartOfAccounts)
    await testDb.delete(schema.fiscalYears)
    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.loyaltyTransactions)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.posOpeningEntries)
    await testDb.delete(schema.workOrderParts)
    await testDb.delete(schema.workOrderServices)
    await testDb.delete(schema.workOrders)
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '100.000' })
    await testDb.update(schema.customers).set({ balance: '0.000', loyaltyPoints: 0 })

    // Fix round 2, P1-2: the cash of an invoice is taken in the open shift of
    // the cashier in the branch of the work order, so every tenant of this
    // fixture works in an open shift.
    for (const tenant of [KWD, SAR]) {
      await testDb.insert(schema.posOpeningEntries).values({
        id: tenant.shiftId,
        tenantId: tenant.tenantId,
        branchId: tenant.branchId,
        entryNumber: `OPEN-${tenant.slug}`,
        posProfileId: tenant.posProfileId,
        userId: tenant.userId,
        warehouseId: tenant.warehouseId,
        status: 'open',
        openingTime: new Date('2026-12-01T08:00:00Z'),
      })
    }
  })

  it('stores a KWD work order with a fil-priced part and fil-priced labour at three decimals', async () => {
    activeTenant = KWD

    const res = await createWorkOrder(
      workOrderRequest(KWD, {
        services: [{ serviceTypeId: KWD.serviceTypeId, hours: 3, rate: 0.005 }],
        parts: [{ itemId: KWD.itemId, quantity: 2, unitPrice: '1.235' }],
      }),
    )

    expect(res.status).toBe(200)

    const workOrder = await readWorkOrder(KWD)
    const [service] = await readServiceLines(KWD)
    const [part] = await readPartLines(KWD)

    // The labour line: 3 hours at 0.005 KWD is 0.015 KWD, kept to the fils.
    expect(service.hours).toBe('3.00')
    expect(service.rate).toBe('0.005')
    expect(service.amount).toBe('0.015')

    // The part line: 2 units at 1.235 KWD is 2.470 KWD, kept to the fils.
    expect(part.quantity).toBe('2.000')
    expect(part.unitPrice).toBe('1.235')
    expect(part.discount).toBe('0.000')
    expect(part.total).toBe('2.470')

    // The document total is the sum of the stored lines, to the fils.
    expect(workOrder.subtotal).toBe('2.485')
    expect(workOrder.taxAmount).toBe('0.000')
    expect(workOrder.total).toBe('2.485')
    expect(sumMoney([service.amount, part.total], 'KWD')).toBe(workOrder.total)
  })

  it.each(['1.235', '-1.235'])('A cancels a work order with stored invoice credit use of %s', async (storedAmount) => {
    await testDb.update(schema.customers).set({ balance: '5.000' }).where(eq(schema.customers.id, KWD.customerId))
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '1.235' }],
    }))
    expect(created.status).toBe(200)
    const workOrder = await readWorkOrder(KWD)
    const params = Promise.resolve({ id: workOrder.id })
    const invoiced = await invoiceWorkOrder(invoiceRequest(workOrder.id, {
      paymentMethod: 'cash',
      paidAmount: 0,
      creditAmount: 1.235,
    }), { params })
    expect(invoiced.status).toBe(200)

    const [use] = await testDb.select().from(schema.customerCreditTransactions)
    expect(use).toMatchObject({ type: 'use', amount: '1.235', balanceAfter: '3.765' })
    if (storedAmount.startsWith('-')) {
      await testDb.update(schema.customerCreditTransactions).set({ amount: storedAmount })
        .where(eq(schema.customerCreditTransactions.id, use.id))
    }

    const cancelled = await updateWorkOrder(new NextRequest('http://localhost/api/work-orders', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' }),
    }), { params })
    expect(cancelled.status).toBe(200)
    const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, KWD.customerId))
    expect(customer.balance).toBe('5.000')
    const [sale] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, use.referenceId!))
    expect(sale.status).toBe('void')
  })

  it('invoices a fil-priced work order without changing a digit', async () => {
    activeTenant = KWD

    const created = await createWorkOrder(
      workOrderRequest(KWD, {
        services: [{ serviceTypeId: KWD.serviceTypeId, hours: 3, rate: 0.005 }],
        parts: [{ itemId: KWD.itemId, quantity: 2, unitPrice: '1.235' }],
      }),
    )
    expect(created.status).toBe(200)

    const workOrder = await readWorkOrder(KWD)
    const invoiced = await invoiceWorkOrder(invoiceRequest(workOrder.id, {
      paymentMethod: 'cash',
      paidAmount: 2.485,
    }), { params: Promise.resolve({ id: workOrder.id }) })

    expect(invoiced.status).toBe(200)

    const [sale] = await testDb
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.tenantId, KWD.tenantId))
    const saleLines = await testDb
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.tenantId, KWD.tenantId))
      .orderBy(asc(schema.saleItems.itemName))
    const [payment] = await testDb
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.tenantId, KWD.tenantId))

    // The invoice equals the work order.
    expect(sale.subtotal).toBe(workOrder.subtotal)
    expect(sale.taxAmount).toBe(workOrder.taxAmount)
    expect(sale.total).toBe('2.485')
    expect(sale.total).toBe(workOrder.total)
    expect(sale.paidAmount).toBe('2.485')
    expect(sale.status).toBe('completed')
    expect(payment.amount).toBe('2.485')

    // The invoice lines carry the stored labour and part amounts unchanged.
    expect(
      saleLines.map((line) => [line.itemName, line.quantity, line.unitPrice, line.total]),
    ).toEqual([
      ['Labor: Diagnostics', '3.000', '0.005', '0.015'],
      ['Oil Filter', '2.000', '1.235', '2.470'],
    ])
    expect(sumMoney(saleLines.map((line) => line.total), 'KWD')).toBe(sale.total)

    // The work order is invoiced and points at the invoice.
    const invoicedWorkOrder = await readWorkOrder(KWD)
    expect(invoicedWorkOrder.status).toBe('invoiced')
    expect(invoicedWorkOrder.saleId).toBe(sale.id)
  })

  it('returns a conflict without invoice writes when the work order changes before locking', async () => {
    await configureLedger(KWD)
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const before = await invoiceState()
    const [workOrder] = before.orders

    // Apply a real update on the PGlite connection just before the locking SELECT.
    beforeWorkOrderLock = async () => {
      await testDb.update(schema.workOrders)
        .set({ updatedAt: sql`${schema.workOrders.updatedAt} + interval '1 second'` })
        .where(eq(schema.workOrders.id, workOrder.id))
    }

    try {
      const response = await invoiceWorkOrder(invoiceRequest(workOrder.id, {
        paymentMethod: 'cash', paidAmount: 10.236, addOverpaymentToCredit: true,
      }), { params: Promise.resolve({ id: workOrder.id }) })
      expect(response.status).toBe(409)
      await expect(response.json()).resolves.toEqual({
        error: 'Work order changed. Please refresh and try again.',
        code: 'CONFLICT',
      })
      const after = await invoiceState()
      const [{ updatedAt: storedUpdatedAt }] = after.orders
      expect(storedUpdatedAt.getTime()).toBe(workOrder.updatedAt.getTime() + 1000)
      expect(after).toEqual({ ...before, orders: [{ ...workOrder, updatedAt: storedUpdatedAt }] })
    } finally {
      beforeWorkOrderLock = undefined
    }
  })

  it.each([
    { currency: 'KWD', tenant: KWD, credit: 0, cash: 11.236, spent: 0.001, short: '1.235', exact: '1.236' },
    { currency: 'SAR', tenant: SAR, credit: 1.20, cash: 10.80, spent: 1.21, short: '0.790', exact: '0.800' },
  ])('refuses a $currency work-order void after credit is spent and allows the exact net take-back', async ({
    tenant, credit, cash, spent, short, exact,
  }) => {
    activeTenant = tenant
    const advanceId = await configureLedger(tenant)
    await testDb.update(schema.customers).set({ balance: String(credit) }).where(eq(schema.customers.id, tenant.customerId))
    const created = await createWorkOrder(workOrderRequest(tenant, {
      parts: [{ itemId: tenant.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id } = await readWorkOrder(tenant)
    const params = { params: Promise.resolve({ id }) }
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: cash, creditAmount: credit, addOverpaymentToCredit: true,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json()
    const spend = await createSale(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customerId: tenant.customerId,
        warehouseId: tenant.warehouseId,
        cartItems: [{ itemId: tenant.itemId, name: 'Oil Filter', quantity: 1, unitPrice: spent }],
        subtotal: spent, tax: 0, total: spent, paymentMethod: 'cash', amountPaid: 0, creditAmount: spent,
      }),
    }))
    expect(spend.status).toBe(200)
    const cancel = () => updateWorkOrder(new NextRequest('http://localhost/api/work-orders/' + id, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Test void' }),
    }), params)

    const before = await invoiceState()
    expect(before.customers.find(row => row.id === tenant.customerId)?.balance).toBe(short)
    expect(before.stock.find(row => row.itemId === tenant.itemId)?.currentStock).toBe('98.000')
    expect(before.gl).toContainEqual(expect.objectContaining({
      voucherId: saleId, accountId: advanceId, credit: credit ? '2.000' : '1.236',
    }))
    const refused = await cancel()
    expect(refused.status).toBe(409)
    await expect(refused.json()).resolves.toMatchObject({ error: expect.stringContaining('already spent') })
    expect(await invoiceState()).toEqual(before)

    await testDb.update(schema.customers).set({ balance: exact }).where(eq(schema.customers.id, tenant.customerId))
    expect((await cancel()).status).toBe(200)
    const after = await invoiceState()
    expect(after.orders[0].status).toBe('cancelled')
    expect(after.sales.find(row => row.id === saleId)?.status).toBe('void')
    expect(after.payments.filter(row => row.saleId === saleId).every(row => row.voidedAt)).toBe(true)
    expect(after.customers.find(row => row.id === tenant.customerId)?.balance).toBe('0.000')
    expect(after.stock.find(row => row.itemId === tenant.itemId)?.currentStock).toBe('99.000')
    const reversed = after.gl.filter(row => row.voucherId === saleId)
    expect(reversed.length).toBeGreaterThan(before.gl.filter(row => row.voucherId === saleId).length)
  })

  it('cancels a work order after the sales route voids its invoice without reversing the sale again', async () => {
    await configureLedger(KWD)
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id, orderNo } = await readWorkOrder(KWD)
    await testDb.transaction((tx) => postWorkOrderPartsToGL(tx, KWD.tenantId, {
      workOrderId: id, workOrderNo: orderNo, itemName: 'Oil Filter', quantity: 1, costPrice: 0.5,
    }))
    const params = { params: Promise.resolve({ id }) }
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 11.236, addOverpaymentToCredit: true,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json()

    const beforeVoid = await invoiceState()
    expect(beforeVoid.customers.find(row => row.id === KWD.customerId)?.balance).toBe('1.236')
    expect(beforeVoid.stock.find(row => row.itemId === KWD.itemId)?.currentStock).toBe('99.000')
    const voided = await voidSale(new NextRequest(`http://localhost/api/sales/${saleId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voidReason: 'Test sale void' }),
    }), { params: Promise.resolve({ id: saleId }) })
    expect(voided.status).toBe(200)

    const { orders, ...afterSaleVoid } = await invoiceState()
    expect(orders[0].status).toBe('invoiced')
    expect(afterSaleVoid.sales.find(row => row.id === saleId)?.status).toBe('void')
    expect(afterSaleVoid.customers.find(row => row.id === KWD.customerId)?.balance).toBe('0.000')
    expect(afterSaleVoid.stock.find(row => row.itemId === KWD.itemId)?.currentStock).toBe('100.000')
    expect(afterSaleVoid.credits.length).toBeGreaterThan(beforeVoid.credits.length)
    expect(afterSaleVoid.gl.length).toBeGreaterThan(beforeVoid.gl.length)

    const cancelled = await updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Test work order cancellation' }),
    }), params)
    expect(cancelled.status).toBe(200)

    const { orders: cancelledOrders, gl, accounts, ...afterCancellation } = await invoiceState()
    expect(cancelledOrders[0].status).toBe('cancelled')
    const { gl: glAfterVoid, accounts: accountsAfterVoid, ...stateAfterVoid } = afterSaleVoid
    expect(afterCancellation).toEqual(stateAfterVoid)

    const partEntries = glAfterVoid.filter(row => row.voucherType === 'work_order_part')
    expect(partEntries).toHaveLength(2)
    expect(partEntries.every(row => row.voucherNumber === orderNo)).toBe(true)
    const reversals = gl.filter(row => row.voucherType === 'work_order_part' && row.voucherNumber === `REV-${orderNo}`)
    expect(reversals).toHaveLength(partEntries.length)
    for (const entry of partEntries) {
      expect(reversals).toContainEqual(expect.objectContaining({
        voucherId: id, accountId: entry.accountId, debit: entry.credit, credit: entry.debit,
      }))
    }
    expect(gl.filter(row => !reversals.includes(row))).toEqual(glAfterVoid)
    const partAccountIds = partEntries.map(row => row.accountId)
    expect(accounts.filter(account => partAccountIds.includes(account.id)).map(account => account.balance))
      .toEqual(['0.000', '0.000'])
    expect(accounts.filter(account => !partAccountIds.includes(account.id)))
      .toEqual(accountsAfterVoid.filter(account => !partAccountIds.includes(account.id)))
  })

  it('work-order invoicing requires Customer Advances only for a credited overpayment with auto-posting on', async () => {
    const advanceId = await configureLedger(KWD)
    const setAccounting = (autoPostSales: boolean, advanceAccountId: string | null) => testDb.update(schema.accountingSettings)
      .set({ autoPostSales, defaultAdvanceReceivedAccountId: advanceAccountId })
      .where(eq(schema.accountingSettings.tenantId, KWD.tenantId))
    const createInvoiceableOrder = async () => {
      const response = await createWorkOrder(workOrderRequest(KWD, {
        parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
      }))
      expect(response.status).toBe(200)
      const orders = await testDb.select().from(schema.workOrders).where(and(
        eq(schema.workOrders.tenantId, KWD.tenantId), eq(schema.workOrders.status, 'draft'),
      ))
      expect(orders).toHaveLength(1)
      return orders[0].id
    }
    const invoice = (id: string) => invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 10.236, addOverpaymentToCredit: true,
    }), { params: Promise.resolve({ id }) })

    const id = await createInvoiceableOrder()
    await setAccounting(true, null)
    const before = await invoiceState()
    const refused = await invoice(id)
    expect(refused.status).toBe(400)
    await expect(refused.json()).resolves.toMatchObject({
      error: expect.stringContaining('Customer Advances'), code: 'GL_ACCOUNTS_MISSING',
    })
    expect(await invoiceState()).toEqual(before)

    await setAccounting(false, null)
    expect((await invoice(id)).status).toBe(200)
    const withoutPosting = await invoiceState()
    expect(withoutPosting.gl).toEqual([])
    expect(withoutPosting.credits).toContainEqual(expect.objectContaining({ type: 'overpayment', amount: '0.236' }))

    const secondId = await createInvoiceableOrder()
    await setAccounting(true, null)
    const beforeExistingCounter = await invoiceState()
    expect(beforeExistingCounter.counters).toHaveLength(2)
    expect(beforeExistingCounter.counters).toEqual(
      expect.arrayContaining([
        { tenantId: KWD.tenantId, series: 'INV', lastValue: BigInt(1) },
        { tenantId: KWD.tenantId, series: 'WO', lastValue: BigInt(2) },
      ])
    )
    const refusedWithExistingCounter = await invoice(secondId)
    expect(refusedWithExistingCounter.status).toBe(400)
    await expect(refusedWithExistingCounter.json()).resolves.toMatchObject({
      error: expect.stringContaining('Customer Advances'), code: 'GL_ACCOUNTS_MISSING',
    })
    expect(await invoiceState()).toEqual(beforeExistingCounter)

    await setAccounting(true, advanceId)
    expect((await invoice(secondId)).status).toBe(200)
    const posted = await invoiceState()
    expect(posted.gl).toContainEqual(expect.objectContaining({ accountId: advanceId, credit: '0.236' }))
    expect(posted.customers.find(row => row.id === KWD.customerId)?.balance).toBe('0.472')
  })

  it.each([
    { mode: 'exclusive', includedInPrice: false, tax: '7.000', total: '127.000' },
    { mode: 'inclusive', includedInPrice: true, tax: '6.580', total: '120.000' },
  ])('stores the screen total on create and edit with $mode tax templates', async ({ includedInPrice, tax, total }) => {
    const [companyTemplate, itemTemplate] = await testDb.insert(schema.taxTemplates).values([
      { tenantId: KWD.tenantId, name: 'Workshop VAT' },
      { tenantId: KWD.tenantId, name: 'Parts VAT' },
    ]).returning()
    const [companyComponent, itemComponent] = await testDb.insert(schema.taxTemplateItems).values([
      { tenantId: KWD.tenantId, taxTemplateId: companyTemplate.id, taxName: 'VAT', rate: '5', includedInPrice },
      { tenantId: KWD.tenantId, taxTemplateId: itemTemplate.id, taxName: 'VAT', rate: '10', includedInPrice },
      // The test connection bypasses RLS. Even here, a foreign component must not affect totals.
      { tenantId: SAR.tenantId, taxTemplateId: itemTemplate.id, taxName: 'Foreign VAT', rate: '25', includedInPrice },
    ]).returning()
    await testDb.insert(schema.accountingSettings).values({
      tenantId: KWD.tenantId,
      defaultTaxTemplateId: companyTemplate.id,
    })
    await testDb.update(schema.items).set({ taxTemplateId: itemTemplate.id }).where(eq(schema.items.id, KWD.itemId))

    const services = [{ serviceTypeId: KWD.serviceTypeId, hours: 1, rate: 100 }]
    const parts = [{ itemId: KWD.itemId, quantity: 1, unitPrice: '22', discount: '2', taxTemplateId: itemTemplate.id }]
    const screenTemplate = (template: typeof companyTemplate, component: typeof companyComponent) => ({
      id: template.id,
      name: template.name,
      items: [{ ...component, taxComponentId: component.id, rate: Number(component.rate) }],
    })
    const screenInput = {
      services,
      parts,
      currency: KWD.currency,
      defaultTemplate: screenTemplate(companyTemplate, companyComponent),
      templates: new Map([[itemTemplate.id, screenTemplate(itemTemplate, itemComponent)]]),
    }
    const screen = workOrderScreenTotals(screenInput)
    expect(screen.total).toBe(total)
    expect(screen.tax).toBe(tax)

    const response = await createWorkOrder(workOrderRequest(KWD, { services, parts }))
    expect(response.status).toBe(200)
    const stored = await readWorkOrder(KWD)
    expect(stored).toMatchObject({
      subtotal: screen.subtotal,
      total: screen.total,
      taxAmount: screen.tax,
      taxBreakdown: [{ amount: String(Number(tax)), includedInPrice }],
    })

    const [service] = await readServiceLines(KWD)
    const [part] = await readPartLines(KWD)
    const params = { params: Promise.resolve({ id: stored.id }) }
    const editRequest = (kind: 'services' | 'parts', body: Record<string, unknown>) =>
      new NextRequest(`http://localhost/api/work-orders/${stored.id}/${kind}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    const editedServices = [{ ...services[0], rate: 105 }]
    const serviceEdit = await updateWorkOrderService(editRequest('services', {
      serviceId: service.id, hours: 1, rate: 105,
    }), params)
    expect(serviceEdit?.status).toBe(200)
    expect((await readWorkOrder(KWD)).total).toBe(workOrderScreenTotals({
      ...screenInput, services: editedServices,
    }).total)

    const partEdit = await updateWorkOrderPart(editRequest('parts', {
      partId: part.id, quantity: 1, unitPrice: 24,
    }), params)
    expect(partEdit?.status).toBe(200)
    const editedScreen = workOrderScreenTotals({
      ...screenInput, services: editedServices, parts: [{ ...parts[0], unitPrice: '24' }],
    })
    expect(await readWorkOrder(KWD)).toMatchObject({
      subtotal: editedScreen.subtotal,
      total: editedScreen.total,
      taxAmount: editedScreen.tax,
    })
  })

  it('subtracts the discount from the rounded product and sums the stored lines', async () => {
    activeTenant = KWD

    const res = await createWorkOrder(
      workOrderRequest(KWD, {
        services: [{ serviceTypeId: KWD.serviceTypeId, hours: 1, rate: 0.005 }],
        parts: [
          { itemId: KWD.itemId, quantity: 2, unitPrice: '1.235', discount: '0.005' },
          { itemId: KWD.itemId, quantity: 1, unitPrice: '10.999', discount: '0' },
        ],
      }),
    )

    expect(res.status).toBe(200)

    const workOrder = await readWorkOrder(KWD)
    const [service] = await readServiceLines(KWD)
    const parts = await readPartLines(KWD)

    // 2 x 1.235 = 2.470, less the 0.005 discount, rounded once at three decimals.
    expect(parts[0].unitPrice).toBe('1.235')
    expect(parts[0].discount).toBe('0.005')
    expect(parts[0].total).toBe('2.465')
    // 1 x 10.999 keeps its third decimal.
    expect(parts[1].unitPrice).toBe('10.999')
    expect(parts[1].discount).toBe('0.000')
    expect(parts[1].total).toBe('10.999')
    expect(service.amount).toBe('0.005')

    // The subtotal is the sum of the stored line totals.
    expect(workOrder.subtotal).toBe('13.469')
    expect(workOrder.total).toBe('13.469')
    expect(
      sumMoney([service.amount, ...parts.map((part) => part.total)], 'KWD'),
    ).toBe(workOrder.subtotal)
  })

  it('rounds a sub-fils labour rate once, after the multiplication', async () => {
    activeTenant = KWD

    const res = await createWorkOrder(
      workOrderRequest(KWD, {
        services: [{ serviceTypeId: KWD.serviceTypeId, hours: 0.5, rate: 1.235 }],
        parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '1.235' }],
      }),
    )

    expect(res.status).toBe(200)

    const workOrder = await readWorkOrder(KWD)
    const [service] = await readServiceLines(KWD)
    const [part] = await readPartLines(KWD)

    // 0.5 x 1.235 is 0.6175, rounded once at three decimals: 0.618, never 0.617.
    expect(service.hours).toBe('0.50')
    expect(service.rate).toBe('1.235')
    expect(service.amount).toBe('0.618')
    expect(part.total).toBe('1.235')

    expect(workOrder.subtotal).toBe('1.853')
    expect(workOrder.total).toBe('1.853')
    expect(sumMoney([service.amount, part.total], 'KWD')).toBe(workOrder.total)
  })

  it('stores every amount of a two-decimal tenant with a zero third decimal', async () => {
    activeTenant = SAR

    const res = await createWorkOrder(
      workOrderRequest(SAR, {
        services: [{ serviceTypeId: SAR.serviceTypeId, hours: 0.5, rate: '1.23' }],
        parts: [
          { itemId: SAR.itemId, quantity: 0.5, unitPrice: '1.23', discount: '0.00' },
          { itemId: SAR.itemId, quantity: 2, unitPrice: '1.24', discount: '0.00' },
        ],
      }),
    )

    expect(res.status).toBe(200)

    const workOrder = await readWorkOrder(SAR)
    const [service] = await readServiceLines(SAR)
    const parts = await readPartLines(SAR)

    // A SAR amount is rounded half-up to two decimals before it is stored, so the
    // third decimal is always zero: 0.5 x 1.23 is 0.615 and becomes 0.62.
    expect(parts[0].unitPrice).toBe('1.230')
    expect(parts[0].discount).toBe('0.000')
    expect(parts[0].total).toBe('0.620')
    expect(parts[1].unitPrice).toBe('1.240')
    expect(parts[1].discount).toBe('0.000')
    expect(parts[1].total).toBe('2.480')
    // 0.5 x 1.23 is 0.615, rounded once at two decimals: 0.62.
    expect(service.rate).toBe('1.230')
    expect(service.amount).toBe('0.620')

    expect(workOrder.subtotal).toBe('3.720')
    expect(workOrder.taxAmount).toBe('0.000')
    expect(workOrder.total).toBe('3.720')

    // Every stored amount of a two-decimal tenant ends in a zero third decimal.
    const storedAmounts = [
      workOrder.subtotal,
      workOrder.taxAmount,
      workOrder.total,
      service.rate,
      service.amount,
      ...parts.flatMap((part) => [part.unitPrice, part.discount, part.total]),
    ]
    for (const amount of storedAmounts) {
      expect(amount).toMatch(/^-?\d+\.\d{2}0$/)
    }
  })

  it('refuses a part price with more decimals than the currency and writes nothing', async () => {
    activeTenant = SAR

    const res = await createWorkOrder(
      workOrderRequest(SAR, {
        parts: [{ itemId: SAR.itemId, quantity: 1, unitPrice: '1.235' }],
      }),
    )

    // FR-017: the submitted price carries more decimals than the currency has, so it
    // is refused instead of being rounded to 1.24 behind the cashier's back.
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Unit price is not valid for SAR: too_many_decimals')

    expect(await countWorkOrders(SAR)).toBe(0)
    expect(await countRows('workOrderParts', SAR)).toBe(0)
  })

  it('refuses a fil-priced labour rate for a two-decimal tenant and writes nothing', async () => {
    activeTenant = SAR

    const res = await createWorkOrder(
      workOrderRequest(SAR, {
        services: [{ serviceTypeId: SAR.serviceTypeId, hours: 3, rate: 0.015 }],
        parts: [{ itemId: SAR.itemId, quantity: 1, unitPrice: '1.235' }],
      }),
    )

    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Rate is not valid for SAR: too_many_decimals')

    expect(await countWorkOrders(SAR)).toBe(0)
    expect(await countRows('workOrderServices', SAR)).toBe(0)
    expect(await countRows('workOrderParts', SAR)).toBe(0)
  })

  it('refuses a unit price that does not fit the money column and writes nothing', async () => {
    activeTenant = KWD

    const res = await createWorkOrder(
      workOrderRequest(KWD, {
        parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '999999999999.999' }],
      }),
    )

    // The amount does not fit numeric(14,3): it is refused, never truncated, and
    // nothing is written.
    expect(await countWorkOrders(KWD)).toBe(0)
    expect(await countRows('workOrderParts', KWD)).toBe(0)

    // FR-004 wants the amount refused with a clear error, the way every other
    // work-order route refuses it (POST /api/work-orders/[id]/invoice answers 400 with
    // the money error message).
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('does not fit')
  })

  // WO-CANCEL-LOYALTY: the cancellation of an invoiced work order voids the
  // invoice and reverses the credit of its customer; it now reverses the loyalty
  // points of that invoice as well, the way the void of the invoice does
  // (PUT /api/sales/[id], src/lib/accounting/void-sale-loyalty.ts).
  /** An invoiced work order of the tenant, paid in cash. */
  async function invoiceCashWorkOrder(tenant: TenantFixture) {
    activeTenant = tenant
    await configureLedger(tenant)
    const created = await createWorkOrder(workOrderRequest(tenant, {
      parts: [{ itemId: tenant.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id } = await readWorkOrder(tenant)
    const params = { params: Promise.resolve({ id }) }
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 10,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json()
    return { id, saleId, params }
  }

  describe('the loyalty of the invoice a work-order cancellation voids', () => {
    /** A loyalty row of the invoice of a work order, and the points of its customer. */
    async function seedLoyalty(
      tenant: TenantFixture,
      saleId: string,
      row: { type: string; points: number; balanceAfter: number },
    ) {
      await testDb.insert(schema.loyaltyTransactions).values({
        tenantId: tenant.tenantId,
        customerId: tenant.customerId,
        type: row.type,
        points: row.points,
        balanceAfter: row.balanceAfter,
        saleId,
      })
      await testDb.update(schema.customers)
        .set({ loyaltyPoints: row.balanceAfter })
        .where(eq(schema.customers.id, tenant.customerId))
    }

    it.each([
      { label: 'earned', type: 'earn', points: 50, before: 50, net: -50, after: 0 },
      { label: 'redeemed', type: 'redeem', points: -30, before: 20, net: 30, after: 50 },
    ])('takes the points back when the invoice $label them', async ({ type, points, before, net, after }) => {
      const order = await invoiceCashWorkOrder(KWD)
      await seedLoyalty(KWD, order.saleId, { type, points, balanceAfter: before })

      const cancelled = await updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Loyalty reversal' }),
      }), order.params)
      expect(cancelled.status).toBe(200)

      const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, KWD.customerId))
      expect(customer.loyaltyPoints).toBe(after)

      const adjustments = await testDb.select().from(schema.loyaltyTransactions).where(and(
        eq(schema.loyaltyTransactions.tenantId, KWD.tenantId),
        eq(schema.loyaltyTransactions.type, 'adjustment'),
      ))
      expect(adjustments).toHaveLength(1)
      expect(adjustments[0]).toMatchObject({
        customerId: KWD.customerId,
        saleId: order.saleId,
        type: 'adjustment',
        points: net,
        balanceAfter: after,
      })
      expect(adjustments[0].notes).toContain('Loyalty points reversed')

      // The row of the sale itself is untouched: only the adjustment is added.
      const originals = await testDb.select().from(schema.loyaltyTransactions).where(and(
        eq(schema.loyaltyTransactions.tenantId, KWD.tenantId),
        eq(schema.loyaltyTransactions.type, type),
      ))
      expect(originals).toHaveLength(1)
      expect(originals[0]).toMatchObject({ points, balanceAfter: before, saleId: order.saleId })
    })

    it.each([
      { label: 'earned', type: 'earn', points: 50, before: 50 },
      { label: 'redeemed', type: 'redeem', points: -30, before: 20 },
    ])('reverses the points an invoice $label exactly as the void of that invoice does', async ({ type, points, before }) => {
      /** The loyalty a cancellation leaves behind, and the loyalty a void leaves behind. */
      const outcome = async (tenant: TenantFixture, mode: 'cancel' | 'void') => {
        const order = await invoiceCashWorkOrder(tenant)
        await seedLoyalty(tenant, order.saleId, { type, points, balanceAfter: before })

        const response = mode === 'cancel'
          ? await updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${order.id}`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Loyalty reversal' }),
            }), order.params)
          : await voidSale(new NextRequest(`http://localhost/api/sales/${order.saleId}`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ voidReason: 'Loyalty reversal' }),
            }), { params: Promise.resolve({ id: order.saleId }) })
        expect(response.status).toBe(200)

        const [customer] = await testDb.select().from(schema.customers).where(eq(schema.customers.id, tenant.customerId))
        const rows = await testDb.select().from(schema.loyaltyTransactions)
          .where(eq(schema.loyaltyTransactions.tenantId, tenant.tenantId))
          .orderBy(schema.loyaltyTransactions.type)
        return {
          points: customer.loyaltyPoints,
          rows: rows.map((row) => ({ type: row.type, points: row.points, balanceAfter: row.balanceAfter })),
        }
      }

      expect(await outcome(KWD, 'cancel')).toEqual(await outcome(SAR, 'void'))
    })
  })

  // WO-CANCEL-409-TEST: the customer of the invoice changes between the
  // unlocked pre-read of the route and the lock it takes on the row of the
  // invoice. The request is refused with the conflict answer (409) and nothing
  // is written: the whole transaction rolls back, the change included.
  it('refuses a cancellation whose invoice customer changed between the pre-read and the lock', async () => {
    const order = await invoiceCashWorkOrder(KWD)
    const otherCustomerId = '11111111-1111-4111-8111-1111111111ff'
    await testDb.insert(schema.customers).values({
      id: otherCustomerId,
      tenantId: KWD.tenantId,
      name: 'Second Customer',
      balance: '0.000',
    })

    const before = await invoiceState()

    beforeSaleLock = async () => {
      await testDb.update(schema.sales)
        .set({ customerId: otherCustomerId })
        .where(eq(schema.sales.id, order.saleId))
    }

    try {
      const cancelled = await updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${order.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Customer changed' }),
      }), order.params)
      expect(cancelled.status).toBe(409)
      await expect(cancelled.json()).resolves.toMatchObject({ code: 'CONFLICT' })
    } finally {
      beforeSaleLock = undefined
    }

    // The work order, the invoice, its payments and every balance are what they
    // were, and the invoice still belongs to the customer it was read with.
    const after = await invoiceState()
    expect(after.sales.find((row) => row.id === order.saleId)?.customerId).toBe(KWD.customerId)
    expect(after).toEqual(before)
  })

  // WO-CANCEL-BOOKS: the cancellation of an invoiced work order voids its
  // invoice, and the void of a sale behind a LIVE accounting allocation is
  // forbidden until the accountant unapplies it (the alternative path of the
  // owner decision that PUT /api/sales/[id] already honours). A submitted
  // customer receipt stays allocated against the invoice of the work order,
  // so the cancellation is refused with 409 SALE_HAS_ACCOUNTING_ALLOCATIONS
  // and every original row keeps its place: the invoice, the work order, the
  // active reference, the receipt and the balances.
  it('refuses to cancel an invoiced work order while a submitted payment-entry allocation stays on its invoice', async () => {
    activeTenant = KWD
    await configureLedger(KWD)
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id } = await readWorkOrder(KWD)
    const params = { params: Promise.resolve({ id }) }

    // The invoice of the work order is only PART paid: 6.000 of its 10.000
    // stay outstanding, so the accountant has something real to reconcile.
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 4,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json()
    const [partial] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(partial.status).toBe('partial')
    expect(partial.paidAmount).toBe('4.000')

    // The accountant receives the outstanding rest as a submitted receipt,
    // from the receivable account into the cash account of the ledger.
    const [receivable, cash] = await testDb.select().from(schema.chartOfAccounts)
      .where(and(
        eq(schema.chartOfAccounts.tenantId, KWD.tenantId),
        inArray(schema.chartOfAccounts.accountNumber, ['1100', '1200']),
      ))
      .orderBy(schema.chartOfAccounts.accountNumber)
    const [receipt] = await testDb.insert(schema.paymentEntries).values({
      tenantId: KWD.tenantId,
      entryNumber: 'PE-WO-CANCEL-LIVE',
      paymentType: 'receive',
      postingDate: '2026-12-28',
      partyType: 'customer',
      partyId: KWD.customerId,
      partyName: 'Khalid Auto Owner',
      paidFromAccountId: receivable.id,
      paidToAccountId: cash.id,
      paidAmount: '6.000',
      receivedAmount: '6.000',
      unallocatedAmount: '6.000',
      totalAllocatedAmount: '0.000',
      status: 'submitted',
      createdBy: KWD.userId,
    }).returning()

    // The receipt is reconciled against the invoice with the REAL
    // reconciliation route, so the allocation that blocks the cancellation is
    // a live row of payment_entry_references, not a hand-written stand-in.
    const settled = await reconcilePayments(new NextRequest(
      'http://localhost/api/accounting/payment-reconciliation/reconcile', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          allocations: [{
            paymentEntryId: receipt.id, referenceType: 'sale', referenceId: saleId,
            allocatedAmount: '6.000',
          }],
        }),
      }))
    expect(settled.status).toBe(200)
    await expect(settled.json()).resolves.toMatchObject({ success: true, reconciled: 1 })

    // The live allocation is in place: the invoice is complete, the receipt is
    // drained and one reference carries the sale.
    const [allocated] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(allocated.status).toBe('completed')
    expect(allocated.paidAmount).toBe('10.000')
    const [reference] = await testDb.select().from(schema.paymentEntryReferences)
      .where(eq(schema.paymentEntryReferences.referenceId, saleId))
    expect(reference).toMatchObject({
      paymentEntryId: receipt.id, referenceType: 'sale', allocatedAmount: '6.000',
    })

    const before = await invoiceState()
    const allocationBefore = {
      entries: await testDb.select().from(schema.paymentEntries),
      references: await testDb.select().from(schema.paymentEntryReferences),
      ledger: await testDb.select().from(schema.paymentLedger),
    }

    const cancelled = await updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Owner cancelled the order' }),
    }), params)
    expect(cancelled.status).toBe(409)
    await expect(cancelled.json()).resolves.toMatchObject({
      code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS',
    })

    // Nothing moved: the invoice stays completed at 10.000 paid, the work
    // order stays invoiced, the reference, the receipt and the ledger of the
    // allocation are untouched, and every balance is what it was.
    const [invoiceAfter] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(invoiceAfter.status).toBe('completed')
    expect(invoiceAfter.paidAmount).toBe('10.000')
    const [orderAfter] = await testDb.select().from(schema.workOrders).where(eq(schema.workOrders.id, id))
    expect(orderAfter.status).toBe('invoiced')
    expect(await testDb.select().from(schema.paymentEntries)).toEqual(allocationBefore.entries)
    expect(await testDb.select().from(schema.paymentEntryReferences)).toEqual(allocationBefore.references)
    expect(await testDb.select().from(schema.paymentLedger)).toEqual(allocationBefore.ledger)
    expect(await invoiceState()).toEqual(before)
  }, 120_000)

  // WO-CANCEL-BOOKS, round 2: the scoped books, the payment-branch constraint
  // and the release of the accountant.
  /** The request of the real reconciliation route. */
  function reconcileRequest(allocations: unknown[]) {
    return new NextRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allocations }),
    })
  }

  /**
   * The blocked state of WO-CANCEL-BOOKS: an invoiced work order of 10.000,
   * 4.000 paid in cash, whose outstanding 6.000 a SUBMITTED receipt of the
   * accountant settled through the real reconciliation route. The invoice is
   * completed at 10.000 and one live reference carries it.
   */
  async function invoicedWorkOrderWithLiveAllocation() {
    activeTenant = KWD
    await configureLedger(KWD)
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id } = await readWorkOrder(KWD)
    const params = { params: Promise.resolve({ id }) }
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 4,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json()
    const [partial] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(partial.status).toBe('partial')
    expect(partial.paidAmount).toBe('4.000')

    const [receivable, cash] = await testDb.select().from(schema.chartOfAccounts)
      .where(and(
        eq(schema.chartOfAccounts.tenantId, KWD.tenantId),
        inArray(schema.chartOfAccounts.accountNumber, ['1100', '1200']),
      ))
      .orderBy(schema.chartOfAccounts.accountNumber)
    const [receipt] = await testDb.insert(schema.paymentEntries).values({
      tenantId: KWD.tenantId,
      entryNumber: 'PE-WO-CANCEL-LIVE',
      paymentType: 'receive',
      postingDate: '2026-12-28',
      partyType: 'customer',
      partyId: KWD.customerId,
      partyName: 'Khalid Auto Owner',
      paidFromAccountId: receivable.id,
      paidToAccountId: cash.id,
      paidAmount: '6.000',
      receivedAmount: '6.000',
      unallocatedAmount: '6.000',
      totalAllocatedAmount: '0.000',
      status: 'submitted',
      createdBy: KWD.userId,
    }).returning()
    const settled = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '6.000' },
    ]))
    expect(settled.status).toBe(200)
    await expect(settled.json()).resolves.toMatchObject({ success: true, reconciled: 1 })
    const [invoice] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    expect(invoice.status).toBe('completed')
    expect(invoice.paidAmount).toBe('10.000')
    return { id, saleId, params, receiptId: receipt.id }
  }

  /** The stillness of every blocked cancellation: the invoice, the work
   *  order, the allocation and every balance are what the snapshots say. */
  async function expectAllocationStillness(
    order: { id: string; saleId: string },
    before: Awaited<ReturnType<typeof invoiceState>>,
    allocationBefore: { entries: unknown[]; references: unknown[]; ledger: unknown[] },
  ) {
    const [invoiceAfter] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, order.saleId))
    expect(invoiceAfter.status).toBe('completed')
    expect(invoiceAfter.paidAmount).toBe('10.000')
    const [orderAfter] = await testDb.select().from(schema.workOrders).where(eq(schema.workOrders.id, order.id))
    expect(orderAfter.status).toBe('invoiced')
    expect(await testDb.select().from(schema.paymentEntries)).toEqual(allocationBefore.entries)
    expect(await testDb.select().from(schema.paymentEntryReferences)).toEqual(allocationBefore.references)
    expect(await testDb.select().from(schema.paymentLedger)).toEqual(allocationBefore.ledger)
    expect(await invoiceState()).toEqual(before)
  }

  /** The snapshots of the blocked state. */
  async function allocationSnapshots() {
    return {
      before: await invoiceState(),
      allocationBefore: {
        entries: await testDb.select().from(schema.paymentEntries),
        references: await testDb.select().from(schema.paymentEntryReferences),
        ledger: await testDb.select().from(schema.paymentLedger),
      },
    }
  }

  /** The cancellation request of one work order. */
  function cancelRequest(id: string, reason: string) {
    return new NextRequest(`http://localhost/api/work-orders/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
    })
  }

  /** A second branch of the KWD company, outside the grants of its managers.
   *  The branches are not part of the per-test cleanup, so every call seeds
   *  its own row behind a sequence number (the code of a branch is unique
   *  per company). */
  let annexBranchSeq = 0
  async function seedAnnexBranch() {
    const seq = ++annexBranchSeq
    const branchId = `33333333-3333-4333-8333-${String(seq).padStart(12, '0')}`
    await testDb.insert(schema.branches).values({
      id: branchId,
      tenantId: KWD.tenantId,
      activityId: KWD.branchId,
      name: `Annex Workshop ${seq}`,
      code: `ANNEX-${seq}`,
      isDefault: false,
      isActive: true,
    })
    return branchId
  }

  /** A scoped manager of the KWD company whose single grant names branchId.
   *  The scope loader reads the role and the grant from the database, so the
   *  scope of the request is the real scope of this person. */
  async function seedScopedManager(userId: string, email: string, branchId: string) {
    await testDb.insert(schema.users).values({
      id: userId,
      tenantId: KWD.tenantId,
      email,
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Branch Manager',
      role: 'manager',
      accessMode: 'scoped',
    })
    await testDb.insert(schema.userScopes).values({ tenantId: KWD.tenantId, userId, branchId })
    return userId
  }

  /** The company session of one seeded manager, for mockAuthWithCompany. */
  function managerSession(userId: string) {
    return {
      user: {
        id: userId,
        email: `manager@${activeTenant.slug}.example.com`,
        name: 'Branch Manager',
        role: 'manager',
        tenantId: activeTenant.tenantId,
        tenantSlug: activeTenant.slug,
        tenantName: activeTenant.name,
        businessType: 'auto_service',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: false,
        mode: 'company' as const,
      },
    }
  }

  // Scoped books, IN: the guard of the books carries no branch filter — the
  // receipts and the references of the accounting have no branch at all — so
  // a manager scoped to the branch of the invoice is blocked by the same live
  // allocation, with the contracted refusal.
  it('blocks a branch-scoped manager of the invoice branch behind the same live allocation', async () => {
    const order = await invoicedWorkOrderWithLiveAllocation()
    const managerId = await seedScopedManager(
      '11111111-1111-4111-8111-111111111201',
      'branch.manager@kwd-workshop.example.com',
      KWD.branchId,
    )
    mockAuthWithCompany.mockImplementation(async () => managerSession(managerId))

    const { before, allocationBefore } = await allocationSnapshots()
    const cancelled = await updateWorkOrder(cancelRequest(order.id, 'Branch manager cancelled'), order.params)
    expect(cancelled.status).toBe(409)
    await expect(cancelled.json()).resolves.toMatchObject({ code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' })

    await expectAllocationStillness(order, before, allocationBefore)

    // Sol R2 (P2): the same answer under the REAL app_user RLS path — the
    // scope is loaded from user_scopes by the real loader, the transaction
    // runs SET LOCAL ROLE app_user with the branch GUCs of the manager, and
    // the guard reads the company-level allocation WITHOUT withScopeElevated:
    // payment_entries and payment_entry_references carry tenant-isolation RLS
    // only (migration 0049), so the books of the whole company stay readable
    // to the guard and the EXISTS query finds the live allocation.
    const realDb = jest.requireActual('@/lib/db') as typeof import('@/lib/db')
    const realSession = managerSession(managerId)
    await realDb.withTenant(realSession, async (tx) => {
      expect(scopeOf(realSession)).toEqual({ mode: 'scoped', branchIds: [KWD.branchId] })

      // The books of the allocation are visible to the branch-scoped role.
      const entries = await tx.select({ id: schema.paymentEntries.id }).from(schema.paymentEntries)
      expect(entries.map((row) => row.id)).toContain(order.receiptId)

      // The guard therefore finds the live allocation under RLS: the guard's
      // refusal is the proof the read succeeded without an elevation.
      let guardRefusal: Error | undefined
      try {
        await assertNoActiveAccountingAllocations(tx, { id: order.saleId, tenantId: KWD.tenantId })
      } catch (error) {
        guardRefusal = error as Error
      }
      expect(guardRefusal?.message).toContain('active accounting allocations')
    })
  }, 120_000)

  // Scoped books, OUT: a manager of the annex cannot act on the work order at
  // all. The branch scope of the person answers before the books are read,
  // with the scope refusal of the route (403 BRANCH_OUT_OF_SCOPE), and the
  // allocation stays exactly as it was.
  it('answers a manager of another branch with the scope refusal and leaves the allocation intact', async () => {
    const order = await invoicedWorkOrderWithLiveAllocation()
    const annexBranchId = await seedAnnexBranch()
    const annexManagerId = await seedScopedManager(
      '11111111-1111-4111-8111-111111111202',
      'annex.manager@kwd-workshop.example.com',
      annexBranchId,
    )
    mockAuthWithCompany.mockImplementation(async () => managerSession(annexManagerId))

    const { before, allocationBefore } = await allocationSnapshots()
    const cancelled = await updateWorkOrder(cancelRequest(order.id, 'Annex manager cancelled'), order.params)
    expect(cancelled.status).toBe(403)
    await expect(cancelled.json()).resolves.toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

    await expectAllocationStillness(order, before, allocationBefore)

    // Sol R2 (P2): the premise of that 403 under the REAL app_user RLS path —
    // the RESTRICTIVE branch policy of work_orders (migration 0150) hides the
    // work order of another branch from the annex manager's transaction,
    // while the tenant-isolation-only books of the allocation (migration
    // 0049) stay readable. The 403 comes from the branch scope, never from
    // the books.
    const realDb = jest.requireActual('@/lib/db') as typeof import('@/lib/db')
    const realSession = managerSession(annexManagerId)
    await realDb.withTenant(realSession, async (tx) => {
      expect(scopeOf(realSession)).toEqual({ mode: 'scoped', branchIds: [annexBranchId] })

      const visibleWorkOrders = await tx.select({ id: schema.workOrders.id }).from(schema.workOrders)
      expect(visibleWorkOrders).toEqual([])

      const visibleEntries = await tx.select({ id: schema.paymentEntries.id }).from(schema.paymentEntries)
      expect(visibleEntries.map((row) => row.id)).toContain(order.receiptId)
    })
  }, 120_000)

  /**
   * The raw PG error behind a failed statement, captured instead of thrown:
   * the constraint probes below expect the refusal. Drizzle wraps the driver
   * error, so the code and the constraint name may sit on the cause.
   */
  async function capturePgError(probe: () => PromiseLike<unknown>):
    Promise<{ code: unknown; constraint: unknown; message: unknown }> {
    try {
      await probe()
    } catch (error) {
      const e = error as {
        code?: unknown; constraint?: unknown; message?: unknown
        cause?: { code?: unknown; constraint?: unknown; message?: unknown }
      }
      return {
        code: e.code ?? e.cause?.code,
        constraint: e.constraint ?? e.cause?.constraint,
        message: e.message ?? e.cause?.message,
      }
    }
    throw new Error('the probe was expected to be refused with a PG error, but it succeeded')
  }

  // Payment protection, corrected (R2): the composite key
  // payments_tenant_id_branch_id_sale_id_fkey (migration 0143, MATCH SIMPLE,
  // ON UPDATE no action) ties EVERY payment to the branch of its own sale, so
  // a payment of another branch on the SAME invoice cannot be constructed
  // behind the constraint — neither by re-stamping an existing row nor by a
  // new insert. The out-of-scope payment refusal
  // (INVOICE_PAYMENTS_OUT_OF_SCOPE, R1-09) therefore protects pre-constraint
  // legacy rows only, and the priority between that refusal and the
  // allocation guard is not reachable for constructable data: anyone who can
  // act on the work order holds the branch of the sale, and every payment of
  // that sale sits on exactly that branch. The probes below pin the
  // constraint itself as the evidence — each runs as its OWN statement, so
  // the refused write aborts nothing else — and the supported rejections
  // stay: the scoped manager of the invoice branch passes the payment
  // verification and is answered by the books, and so is the owner.
  it('keeps every payment of an invoice on the branch of its own sale, and answers the scoped manager and the owner by the allocation guard', async () => {
    const order = await invoicedWorkOrderWithLiveAllocation()
    const annexBranchId = await seedAnnexBranch()
    const managerId = await seedScopedManager(
      '11111111-1111-4111-8111-111111111203',
      'main.manager@kwd-workshop.example.com',
      KWD.branchId,
    )
    const [invoicePayment] = await testDb.select().from(schema.payments)
      .where(eq(schema.payments.saleId, order.saleId))
    expect(invoicePayment.branchId).toBe(KWD.branchId)

    // The re-stamp the first round tried is refused BY THE CONSTRAINT: the
    // composite key names the branch of the sale, the violation is the 23503
    // of payments_tenant_id_branch_id_sale_id_fkey, and the row keeps its
    // branch. The probe is its own statement, so no transaction of the route
    // is aborted by it.
    const restamp = await capturePgError(() => testDb.update(schema.payments)
      .set({ branchId: annexBranchId })
      .where(eq(schema.payments.saleId, order.saleId)))
    expect(restamp.code).toBe('23503')
    expect(`${String(restamp.constraint ?? '')} ${String(restamp.message ?? '')}`)
      .toContain('payments_tenant_id_branch_id_sale_id_fkey')

    // A NEW payment of this sale is bound by the same key: no branch may
    // carry the money of an invoice that lives on another one.
    const forged = await capturePgError(() => testDb.insert(schema.payments).values({
      id: '44444444-4444-4444-8444-444444444401',
      tenantId: KWD.tenantId,
      saleId: order.saleId,
      branchId: annexBranchId,
      amount: invoicePayment.amount,
      method: invoicePayment.method,
      receivedBy: KWD.userId,
    }))
    expect(forged.code).toBe('23503')
    expect(`${String(forged.constraint ?? '')} ${String(forged.message ?? '')}`)
      .toContain('payments_tenant_id_branch_id_sale_id_fkey')

    // Nothing of the probes moved: still one payment, on the branch of its
    // own sale.
    const paymentsAfter = await testDb.select().from(schema.payments)
      .where(eq(schema.payments.saleId, order.saleId))
    expect(paymentsAfter).toHaveLength(1)
    expect(paymentsAfter[0].id).toBe(invoicePayment.id)
    expect(paymentsAfter[0].branchId).toBe(KWD.branchId)

    const { before, allocationBefore } = await allocationSnapshots()

    // The supported scoped rejection: the manager of the invoice branch
    // passes the payment verification (every payment sits on the branch of
    // the sale, inside their scope) and is answered by the books, not by the
    // payment protection — the reachable order of the two steps.
    mockAuthWithCompany.mockImplementation(async () => managerSession(managerId))
    const scoped = await updateWorkOrder(cancelRequest(order.id, 'Main branch manager cancelled'), order.params)
    expect(scoped.status).toBe(409)
    await expect(scoped.json()).resolves.toMatchObject({ code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' })
    await expectAllocationStillness(order, before, allocationBefore)

    mockAuthWithCompany.mockImplementation(async () => buildSession(KWD))
    const owner = await updateWorkOrder(cancelRequest(order.id, 'Owner cancelled the order'), order.params)
    expect(owner.status).toBe(409)
    await expect(owner.json()).resolves.toMatchObject({ code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' })
    await expectAllocationStillness(order, before, allocationBefore)
  }, 120_000)

  // The release: the accountant unapplies the last allocation through the
  // REAL unreconcile route — the reference and its ledger row are swept, the
  // receipt holds its money again and the invoice header is restored — and
  // the ordinary cancellation then voids the invoice with every effect it
  // always had. The released batch stays released.
  it('cancels the work order after the accountant releases the allocation through the unreconcile route', async () => {
    const order = await invoicedWorkOrderWithLiveAllocation()
    const [reference] = await testDb.select().from(schema.paymentEntryReferences)
      .where(eq(schema.paymentEntryReferences.referenceId, order.saleId))

    // Blocked while the allocation is live, the answer of the first round.
    const refused = await updateWorkOrder(cancelRequest(order.id, 'Owner cancelled the order'), order.params)
    expect(refused.status).toBe(409)
    await expect(refused.json()).resolves.toMatchObject({ code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' })

    const released = await unreconcilePayments(new NextRequest(
      'http://localhost/api/accounting/payment-reconciliation/unreconcile', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paymentEntryReferenceIds: [reference.id] }),
      }))
    expect(released.status).toBe(200)
    await expect(released.json()).resolves.toMatchObject({ success: true, unreconciled: 1 })

    // The books are clean: the reference and its ledger row are gone, the
    // receipt holds the 6.000 again, and the invoice is partial at 4.000.
    expect(await testDb.select().from(schema.paymentEntryReferences)).toEqual([])
    expect(await testDb.select().from(schema.paymentLedger)).toEqual([])
    const [receipt] = await testDb.select().from(schema.paymentEntries)
      .where(eq(schema.paymentEntries.id, order.receiptId))
    expect(receipt).toMatchObject({
      unallocatedAmount: '6.000', totalAllocatedAmount: '0.000', status: 'submitted',
    })
    const [invoice] = await testDb.select().from(schema.sales).where(eq(schema.sales.id, order.saleId))
    expect(invoice.status).toBe('partial')
    expect(invoice.paidAmount).toBe('4.000')

    const beforeVoid = await invoiceState()
    const cancelled = await updateWorkOrder(cancelRequest(order.id, 'Owner cancelled the order'), order.params)
    expect(cancelled.status).toBe(200)

    // The ordinary cancellation, unchanged by the books: the work order is
    // cancelled, the invoice is voided with its payments, no balance and no
    // stock is left behind, the journal of the invoice is reversed, and the
    // accountant's receipt keeps its restored money.
    const after = await invoiceState()
    expect(after.orders[0].status).toBe('cancelled')
    expect(after.sales.find((row) => row.id === order.saleId)?.status).toBe('void')
    expect(after.payments.filter((row) => row.saleId === order.saleId).every((row) => row.voidedAt)).toBe(true)
    expect(after.customers.find((row) => row.id === KWD.customerId)?.balance).toBe('0.000')
    expect(after.stock.find((row) => row.itemId === KWD.itemId)?.currentStock).toBe('100.000')
    expect(after.gl.filter((row) => row.voucherId === order.saleId).length)
      .toBeGreaterThan(beforeVoid.gl.filter((row) => row.voucherId === order.saleId).length)
    expect(await testDb.select().from(schema.paymentEntryReferences)).toEqual([])
    const [receiptAfter] = await testDb.select().from(schema.paymentEntries)
      .where(eq(schema.paymentEntries.id, order.receiptId))
    expect(receiptAfter).toMatchObject({
      unallocatedAmount: '6.000', totalAllocatedAmount: '0.000', status: 'submitted',
    })
  }, 120_000)

  async function removeAddedActivity(before: readonly { id: string }[]) {
    const previousIds = new Set(before.map(row => row.id))
    const current = await testDb.select({ id: schema.activityLogs.id }).from(schema.activityLogs)
      .where(eq(schema.activityLogs.tenantId, KWD.tenantId))
    const addedIds = current.filter(row => !previousIds.has(row.id)).map(row => row.id)
    if (addedIds.length > 0) {
      await testDb.delete(schema.activityLogs).where(inArray(schema.activityLogs.id, addedIds))
    }
  }

  const iv07FixtureCleanups: Array<() => PromiseLike<unknown>> = []

  afterEach(async () => {
    for (const cleanup of iv07FixtureCleanups.splice(0).reverse()) await cleanup()
  })

  it('IV07-WORK rolls back a linked cancellation at outer commit without publishing and commits its retry once', async () => {
    await configureLedger(KWD)
    const created = await createWorkOrder(workOrderRequest(KWD, {
      parts: [{ itemId: KWD.itemId, quantity: 1, unitPrice: '10' }],
    }))
    expect(created.status).toBe(200)
    const { id, orderNo } = await readWorkOrder(KWD)
    await testDb.transaction((tx) => postWorkOrderPartsToGL(tx, KWD.tenantId, {
      workOrderId: id, workOrderNo: orderNo, itemName: 'Oil Filter', quantity: 1, costPrice: 0.5,
    }))
    const params = { params: Promise.resolve({ id }) }
    const invoiced = await invoiceWorkOrder(invoiceRequest(id, {
      paymentMethod: 'cash', paidAmount: 11.236, addOverpaymentToCredit: true,
    }), params)
    expect(invoiced.status).toBe(200)
    const { id: saleId } = await invoiced.json() as { id: string }
    await testDb.insert(schema.loyaltyTransactions).values({
      tenantId: KWD.tenantId, customerId: KWD.customerId, saleId, type: 'earn', points: 50, balanceAfter: 50,
    })
    await testDb.update(schema.customers).set({ loyaltyPoints: 50 }).where(eq(schema.customers.id, KWD.customerId))
    const [appointment] = await testDb.insert(schema.appointments).values({
      tenantId: KWD.tenantId, branchId: KWD.branchId, customerId: KWD.customerId, vehicleId: KWD.vehicleId,
      workOrderId: id, status: 'arrived', scheduledDate: '2026-12-28', scheduledTime: '10:00:00',
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.appointments).where(eq(schema.appointments.id, appointment.id)))
    const [estimate] = await testDb.insert(schema.insuranceEstimates).values({
      tenantId: KWD.tenantId, estimateNo: 'IV07-WORK', customerId: KWD.customerId, vehicleId: KWD.vehicleId,
      workOrderId: id, status: 'work_order_created',
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.insuranceEstimates).where(eq(schema.insuranceEstimates.id, estimate.id)))
    const [estimateLine] = await testDb.insert(schema.insuranceEstimateItems).values({
      tenantId: KWD.tenantId, estimateId: estimate.id, itemType: 'part', itemId: KWD.itemId,
      status: 'approved', originalAmount: '10.000', convertedToWorkOrderId: id,
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.insuranceEstimateItems).where(eq(schema.insuranceEstimateItems.id, estimateLine.id)))

    const snapshot = async () => ({
      invoice: await invoiceState(),
      parts: await testDb.select().from(schema.workOrderParts).orderBy(schema.workOrderParts.id),
      services: await testDb.select().from(schema.workOrderServices).orderBy(schema.workOrderServices.id),
      assignments: await testDb.select().from(schema.workOrderAssignmentHistory).orderBy(schema.workOrderAssignmentHistory.id),
      appointments: await testDb.select().from(schema.appointments).orderBy(schema.appointments.id),
      estimates: await testDb.select().from(schema.insuranceEstimates).orderBy(schema.insuranceEstimates.id),
      estimateLines: await testDb.select().from(schema.insuranceEstimateItems).orderBy(schema.insuranceEstimateItems.id),
      accounting: (await allocationSnapshots()).allocationBefore,
      usage: await testDb.select().from(schema.tenantUsage).orderBy(schema.tenantUsage.tenantId),
      statement: (await pglite.query<{ account_id: string; net: string }>(`
        SELECT account_id, SUM(debit - credit)::numeric(16, 3)::text AS net
        FROM gl_entries WHERE tenant_id = $1 GROUP BY account_id ORDER BY account_id
      `, [KWD.tenantId])).rows,
    })
    const readActivity = () => testDb.select().from(schema.activityLogs)
      .where(eq(schema.activityLogs.tenantId, KWD.tenantId)).orderBy(schema.activityLogs.id)
    const before = await snapshot()
    const activityBefore = await readActivity()
    expect(before.invoice.orders[0]).toMatchObject({ id, saleId, status: 'invoiced' })
    expect(before.invoice.sales[0]).toMatchObject({ id: saleId, status: 'completed', voidedAt: null })
    expect(before.invoice.payments).toHaveLength(1)
    expect(before.invoice.payments[0].voidedAt).toBeNull()
    expect(before.invoice.customers.find(row => row.id === KWD.customerId)).toMatchObject({ balance: '1.236', loyaltyPoints: 50 })
    expect(before.invoice.stock.find(row => row.itemId === KWD.itemId)?.currentStock).toBe('99.000')
    expect(before.statement.some(row => row.net !== '0.000')).toBe(true)

    const realDb = jest.requireActual<typeof import('@/lib/db')>('@/lib/db')
    const mockedDb = jest.requireMock<typeof import('@/lib/db')>('@/lib/db')
    const pool = jest.requireMock<typeof import('@/lib/db/pool')>('@/lib/db/pool')
    const realBroadcast = jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
    const mockedBroadcast = jest.requireMock<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
    const { logError } = jest.requireMock<typeof import('@/lib/ai/error-logger')>('@/lib/ai/error-logger')
    jest.mocked(logError).mockClear()
    const tenantWrapper = jest.mocked(mockedDb.withTenant)
    const originalWrapper = tenantWrapper.getMockImplementation()!
    const previousProcessor = globalThis.__broadcastProcessor
    const adapter = pgliteAsPool(pglite)
    const commitErrors: string[] = []
    const errorMessage = (error: unknown) => {
      if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
        return error.message.split(/\r?\n/, 1)[0]
      }
      return String(error)
    }
    let lastSqlCommand = '(none)'
    let failedSqlCommand = '(none)'
    let checkoutCount = 0
    let checkedOut = false
    let idle = Promise.resolve()
    const localPool = {
      async connect() {
        const firstCheckout = checkoutCount++ === 0
        const previous = idle
        let release!: () => void
        idle = new Promise<void>(resolve => { release = resolve })
        await previous
        const client = await adapter.connect()
        checkedOut = true
        return {
          async query(queryOrText: Parameters<typeof client.query>[0], values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const command = /^[a-z]+/i.exec(text.trim())?.[0].toLowerCase() ?? '(unknown)'
            if (firstCheckout) lastSqlCommand = command
            try {
              return await client.query(queryOrText, values)
            } catch (error) {
              if (firstCheckout) failedSqlCommand = command
              // PGlite is loaded outside Jest's VM; its DatabaseError is from another realm.
              if (command === 'commit') commitErrors.push(errorMessage(error))
              throw error
            }
          },
          release() {
            checkedOut = false
            client.release()
            release()
          },
        }
      },
    }
    const drainActivity = async () => {
      // The publisher starts the activity write from a fire-and-forget lazy import.
      await new Promise<void>(resolve => setImmediate(resolve))
      await idle
    }
    const deliveries: Array<{ tenantId: string; id: string; type: string; action: string; branchIds?: string[]; beforeRelease: boolean }> = []
    const restorePool = jest.spyOn(pool, 'getTenantPool').mockImplementation(
      () => localPool as unknown as ReturnType<typeof pool.getTenantPool>,
    )
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('IV07-WORK egress prohibited'))
    tenantWrapper.mockImplementation(realDb.withTenant)
    jest.mocked(mockedBroadcast.logAndBroadcast).mockImplementation(realBroadcast.logAndBroadcast)
    jest.mocked(mockedBroadcast.broadcastChange).mockImplementation(realBroadcast.broadcastChange)
    realBroadcast.registerBroadcastProcessor(msg => {
      deliveries.push({
        tenantId: msg.tenantId, id: msg.id, type: msg.entityType, action: msg.action,
        branchIds: msg.branchIds, beforeRelease: checkedOut,
      })
    })

    const reason = 'IV07-WORK cancellation'
    const dropTrigger = () => pglite.exec('DROP TRIGGER IF EXISTS iv07_work_fail_commit ON work_orders')
    try {
      // A deferred trigger does not fire when the route releases its savepoint.
      await pglite.exec(`
        CREATE FUNCTION iv07_work_fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'IV07-WORK outer commit rejected';
        END;
        $$;
        CREATE CONSTRAINT TRIGGER iv07_work_fail_commit AFTER UPDATE ON work_orders
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        WHEN (OLD.status = 'invoiced' AND NEW.status = 'cancelled')
        EXECUTE FUNCTION iv07_work_fail_commit();
      `)
      const failed = await updateWorkOrder(cancelRequest(id, reason), params)
      await drainActivity()
      const reportedErrors = jest.mocked(logError).mock.calls
        .filter(([scope]) => scope === 'api/work-orders/[id]')
        .map(([, error]) => {
          const cause = typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined
          return errorMessage(cause ?? error)
        })
      console.info('IV07-WORK failure probe', { lastSqlCommand, failedSqlCommand, reportedErrors })
      expect(failed.status).toBe(500)
      expect(commitErrors).toEqual(['IV07-WORK outer commit rejected'])
      expect(logError).toHaveBeenCalledWith('api/work-orders/[id]', expect.any(Error))
      const failedState = await snapshot()
      const failedActivity = await readActivity()
      const failedDeliveries = deliveries.splice(0)
      expect({ failedDeliveries, failedActivity, failedState }).toEqual({
        failedDeliveries: [], failedActivity: activityBefore, failedState: before,
      })
      expect(fetch).not.toHaveBeenCalled()

      await dropTrigger()
      const succeeded = await updateWorkOrder(cancelRequest(id, reason), params)
      await drainActivity()
      expect(succeeded.status).toBe(200)
      const result = await succeeded.json() as { id: string; cancelledAt: string }
      expect(result).toMatchObject({ id, cancelledAt: expect.any(String) })
      const after = await snapshot()
      const succeededActivity = (await readActivity()).filter(row => !failedActivity.some(old => old.id === row.id))
      const { invoice } = after
      expect(invoice.orders[0]).toMatchObject({ id, saleId, status: 'cancelled', cancellationReason: reason })
      expect(invoice.sales[0]).toMatchObject({ id: saleId, status: 'void', voidReason: reason })
      expect(invoice.payments).toHaveLength(1)
      expect(invoice.payments[0]).toMatchObject({ id: before.invoice.payments[0].id, saleId })
      expect(Number.isFinite(Date.prototype.getTime.call(invoice.sales[0].voidedAt))).toBe(true)
      expect(Number.isFinite(Date.prototype.getTime.call(invoice.payments[0].voidedAt))).toBe(true)
      // The unzoned SQL timestamps are UTC wall time, not the host's local time.
      const { rows: clocks } = await pglite.query<{
        sale_utc: Date; payment_utc: Date
      }>(`
        SELECT s.voided_at AT TIME ZONE 'UTC' AS sale_utc,
               p.voided_at AT TIME ZONE 'UTC' AS payment_utc
        FROM sales s JOIN payments p ON p.tenant_id = s.tenant_id AND p.sale_id = s.id
        WHERE s.tenant_id = $1 AND s.id = $2 AND p.id = $3
      `, [KWD.tenantId, saleId, before.invoice.payments[0].id])
      expect(clocks).toHaveLength(1)
      const saleInstant = Date.prototype.getTime.call(clocks[0].sale_utc)
      const paymentInstant = Date.prototype.getTime.call(clocks[0].payment_utc)
      expect(Number.isFinite(saleInstant)).toBe(true)
      expect(Number.isFinite(paymentInstant)).toBe(true)
      expect(paymentInstant).toBe(saleInstant)
      expect(new Date(saleInstant).toISOString()).toBe(result.cancelledAt)
      expect(invoice.customers.find(row => row.id === KWD.customerId)).toMatchObject({ balance: '0.000', loyaltyPoints: 0 })
      expect(invoice.credits.filter(row => row.referenceType === 'work_order_cancelled')).toEqual([
        expect.objectContaining({ referenceId: id, amount: '-1.236', balanceAfter: '0.000' }),
      ])
      expect(invoice.loyalty.filter(row => row.type === 'adjustment')).toEqual([
        expect.objectContaining({ saleId, points: -50, balanceAfter: 0 }),
      ])
      expect(invoice.stock.find(row => row.itemId === KWD.itemId)?.currentStock).toBe('100.000')
      expect(invoice.movements.filter(row => row.referenceType === 'work_order_cancelled')).toEqual([
        expect.objectContaining({ referenceId: id, itemId: KWD.itemId, type: 'in', quantity: '1.000' }),
      ])
      expect(invoice.gl).toHaveLength(before.invoice.gl.length * 2)
      expect(after.statement).toEqual(before.statement.map(row => ({ ...row, net: '0.000' })))
      expect(after.appointments.find(row => row.id === appointment.id)).toMatchObject({ workOrderId: null, status: 'arrived' })
      expect(after.estimates.find(row => row.id === estimate.id)).toMatchObject({ workOrderId: null, status: 'approved' })
      expect(after.estimateLines.find(row => row.id === estimateLine.id)).toMatchObject({ convertedToWorkOrderId: null })
      expect(after.accounting).toEqual(before.accounting)
      const keys = <T>(rows: readonly T[], key: (row: T) => string) => rows.map(key).sort()
      const ledgerKey = (row: typeof invoice.gl[number]) =>
        JSON.stringify([row.tenantId, row.voucherType, row.voucherId, row.accountId, row.debit, row.credit])
      const originalIds = new Set(before.invoice.gl.map(row => row.id))
      expect(invoice.gl.filter(row => originalIds.has(row.id))).toEqual(before.invoice.gl)
      const reversed = invoice.gl.filter(row => !originalIds.has(row.id))
      expect(keys(reversed, ledgerKey)).toEqual(keys(before.invoice.gl, row =>
        ledgerKey({ ...row, debit: row.credit, credit: row.debit }),
      ))

      const voucherKey = (row: typeof invoice.gl[number]) => JSON.stringify([row.voucherType, row.voucherId])
      const vouchers = new Map<string, typeof reversed>()
      for (const row of reversed) {
        const key = voucherKey(row)
        const batch = vouchers.get(key) ?? []
        batch.push(row)
        vouchers.set(key, batch)
      }
      expect([...vouchers.keys()].sort()).toEqual([
        JSON.stringify(['sale', saleId]), JSON.stringify(['work_order_part', id]), JSON.stringify(['work_order_invoice', id]),
      ].sort())
      const delivery = (entityId: string, type: string, action: string, branchIds?: string[]) =>
        ({ tenantId: KWD.tenantId, id: entityId, type, action, branchIds, beforeRelease: false })
      const linked = [
        delivery(id, 'work-order', 'updated', [KWD.branchId]),
        delivery(appointment.id, 'appointment', 'updated', [KWD.branchId]),
        delivery(estimate.id, 'estimate', 'updated'),
      ]
      // A voucher batch publishes by voucher ID, even when two types share that ID.
      const ledgerDeliveries = [...vouchers.values()].flatMap(batch => [
        delivery(batch[0].voucherId, 'gl-entry', 'created'),
        ...[...new Set(batch.filter(row => row.debit !== '0.000' || row.credit !== '0.000').map(row => row.accountId))]
          .map(accountId => delivery(accountId, 'account', 'updated')),
      ])
      const expected = [...linked, ...ledgerDeliveries]
      const deliveryKey = (event: typeof deliveries[number]) =>
        JSON.stringify([event.tenantId, event.id, event.type, event.action, event.branchIds, event.beforeRelease])
      expect(deliveries).toHaveLength(expected.length)
      expect(keys(deliveries, deliveryKey)).toEqual(keys(expected, deliveryKey))
      expect(succeededActivity).toHaveLength(expected.length)
      expect(keys(succeededActivity, row => JSON.stringify([row.tenantId, row.entityId, row.entityType, row.action])))
        .toEqual(keys(expected, event => JSON.stringify([
          event.tenantId, event.id, event.type.replace(/-/g, '_'),
          event.type === 'work-order' ? 'cancel' : event.action === 'created' ? 'create' : 'update',
        ])))
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      await drainActivity()
      globalThis.__broadcastProcessor = previousProcessor
      tenantWrapper.mockImplementation(originalWrapper)
      jest.mocked(mockedBroadcast.logAndBroadcast).mockReset()
      jest.mocked(mockedBroadcast.broadcastChange).mockReset()
      restorePool.mockRestore()
      fetch.mockRestore()
      jest.mocked(logError).mockClear()
      await dropTrigger()
      await pglite.exec('DROP FUNCTION IF EXISTS iv07_work_fail_commit()')
      await removeAddedActivity(activityBefore)
    }
  }, 120_000)

  it('IV07-DELETE retains draft rows and effects on rollback, then publishes only the committed deletion', async () => {
    const { deleteWorkOrderInspectionFiles } = jest.requireMock<typeof import('@/lib/utils/file-cleanup')>('@/lib/utils/file-cleanup')
    const { deleteObjectIfUnreferenced } = jest.requireMock<typeof import('@/lib/files/storage-lifecycle')>('@/lib/files/storage-lifecycle')
    const { triggerNotification } = jest.requireMock<typeof import('@/lib/notifications/auto-trigger')>('@/lib/notifications/auto-trigger')
    jest.mocked(deleteWorkOrderInspectionFiles).mockClear()
    const deleteObject = jest.mocked(deleteObjectIfUnreferenced)
    const previousDeleteObject = deleteObject.getMockImplementation()
    deleteObject.mockClear()
    jest.mocked(triggerNotification).mockClear()

    const [order] = await testDb.insert(schema.workOrders).values({
      tenantId: KWD.tenantId, branchId: KWD.branchId, customerId: KWD.customerId,
      vehicleId: KWD.vehicleId, warehouseId: KWD.warehouseId, createdBy: KWD.userId,
      orderNo: 'IV07-DELETE', status: 'draft', subtotal: '1.240', total: '1.240',
    }).returning()
    await testDb.insert(schema.workOrderParts).values({
      tenantId: KWD.tenantId, workOrderId: order.id, itemId: KWD.itemId,
      quantity: '1.000', unitPrice: '1.235', total: '1.235',
    })
    await testDb.insert(schema.workOrderServices).values({
      tenantId: KWD.tenantId, workOrderId: order.id, serviceTypeId: KWD.serviceTypeId,
      hours: '1.00', rate: '0.005', amount: '0.005',
    })
    const [appointment] = await testDb.insert(schema.appointments).values({
      tenantId: KWD.tenantId, branchId: KWD.branchId, workOrderId: order.id, status: 'confirmed',
      customerId: KWD.customerId, vehicleId: KWD.vehicleId, scheduledDate: '2026-12-28', scheduledTime: '10:00:00',
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.appointments).where(eq(schema.appointments.id, appointment.id)))
    const [estimate] = await testDb.insert(schema.insuranceEstimates).values({
      tenantId: KWD.tenantId, estimateNo: 'IV07-DELETE', customerId: KWD.customerId, vehicleId: KWD.vehicleId,
      workOrderId: order.id, workOrderIds: [order.id], status: 'work_order_created',
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.insuranceEstimates).where(eq(schema.insuranceEstimates.id, estimate.id)))
    const [estimateLine] = await testDb.insert(schema.insuranceEstimateItems).values({
      tenantId: KWD.tenantId, estimateId: estimate.id, itemType: 'part', itemId: KWD.itemId,
      status: 'approved', originalAmount: '1.235', convertedToWorkOrderId: order.id,
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.insuranceEstimateItems).where(eq(schema.insuranceEstimateItems.id, estimateLine.id)))

    const readFiles = () => testDb.select().from(schema.files)
      .where(and(eq(schema.files.tenantId, KWD.tenantId), eq(schema.files.attachedToId, order.id)))
    const filesBeforeAttachment = await readFiles()
    expect(filesBeforeAttachment).toEqual([])
    const [attachment] = await testDb.insert(schema.files).values({
      tenantId: KWD.tenantId, branchId: KWD.branchId, attachedToType: 'work_order', attachedToId: order.id,
      fileName: 'iv07-delete.pdf', fileUrl: 'https://storage.invalid/iv07-delete.pdf',
      fileSize: 1, fileType: 'application/pdf',
    }).returning()
    iv07FixtureCleanups.push(() => testDb.delete(schema.files).where(eq(schema.files.id, attachment.id)))

    const snapshot = async () => ({
      invoice: await invoiceState(),
      parts: await readPartLines(KWD),
      services: await readServiceLines(KWD),
      appointments: await testDb.select().from(schema.appointments).where(eq(schema.appointments.id, appointment.id)),
      estimates: await testDb.select().from(schema.insuranceEstimates).where(eq(schema.insuranceEstimates.id, estimate.id)),
      estimateLines: await testDb.select().from(schema.insuranceEstimateItems).where(eq(schema.insuranceEstimateItems.id, estimateLine.id)),
      inspections: await testDb.select().from(schema.vehicleInspections).where(eq(schema.vehicleInspections.workOrderId, order.id)),
      files: await readFiles(),
      usage: await testDb.select().from(schema.tenantUsage).orderBy(schema.tenantUsage.tenantId),
      statement: (await pglite.query<{ total: string; reserved_parts: string }>(`
        SELECT w.total::text AS total, SUM(p.quantity)::numeric(12,3)::text AS reserved_parts
        FROM work_orders w JOIN work_order_parts p ON p.tenant_id = w.tenant_id AND p.work_order_id = w.id
        WHERE w.tenant_id = $1 AND w.id = $2 GROUP BY w.id
      `, [KWD.tenantId, order.id])).rows,
    })
    const readActivity = () => testDb.select().from(schema.activityLogs)
      .where(eq(schema.activityLogs.tenantId, KWD.tenantId)).orderBy(schema.activityLogs.id)
    const before = await snapshot()
    const activityBefore = await readActivity()
    expect(before.invoice.orders[0]).toMatchObject({ id: order.id, status: 'draft', saleId: null })
    expect(before.statement).toEqual([{ total: '1.240', reserved_parts: '1.000' }])
    expect(before.files).toEqual([attachment])
    expect(before.inspections).toEqual([])

    const realDb = jest.requireActual<typeof import('@/lib/db')>('@/lib/db')
    const mockedDb = jest.requireMock<typeof import('@/lib/db')>('@/lib/db')
    const pool = jest.requireMock<typeof import('@/lib/db/pool')>('@/lib/db/pool')
    type Broadcast = typeof import('@/lib/websocket/broadcast')
    const realBroadcast = jest.requireActual<Broadcast>('@/lib/websocket/broadcast')
    const mockedBroadcast = jest.requireMock<jest.Mocked<Broadcast>>('@/lib/websocket/broadcast')
    const wrapper = jest.mocked(mockedDb.withTenant)
    const previousWrapper = wrapper.getMockImplementation()
    const previousProcessor = globalThis.__broadcastProcessor
    const adapter = pgliteAsPool(pglite)
    const commitErrors: string[] = []
    type Delivery = { tenantId: string; type: string; action: string; id: string; branchIds?: string[]; committed: boolean }
    const delivered: Delivery[] = []
    let nextCheckoutIsDelete = false
    let deleteCommitted = false
    let successfulDeletes = 0
    let idle = Promise.resolve()
    const localPool = {
      async connect() {
        const isDelete = nextCheckoutIsDelete
        nextCheckoutIsDelete = false
        const previous = idle
        let release!: () => void
        idle = new Promise<void>(resolve => { release = resolve })
        await previous
        const client = await adapter.connect()
        return {
          async query(queryOrText: Parameters<typeof client.query>[0], values?: unknown[]) {
            const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
            const isDeleteCommit = isDelete && /^\s*commit\s*;?\s*$/i.test(text)
            try {
              const result = await client.query(queryOrText, values)
              if (isDeleteCommit) {
                deleteCommitted = true
                successfulDeletes += 1
              }
              return result
            } catch (error) {
              if (isDeleteCommit) {
                commitErrors.push(typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error))
              }
              throw error
            }
          },
          release() {
            client.release()
            release()
          },
        }
      },
    }
    const drainActivity = async () => {
      // The activity writer starts from a lazy import and takes the next PGlite checkout.
      await new Promise<void>(resolve => setImmediate(resolve))
      await idle
    }
    const restorePool = jest.spyOn(pool, 'getTenantPool').mockImplementation(
      () => localPool as unknown as ReturnType<typeof pool.getTenantPool>,
    )
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('IV07-DELETE network forbidden'))
    wrapper.mockImplementation(realDb.withTenant)
    mockedBroadcast.logAndBroadcast.mockImplementation(realBroadcast.logAndBroadcast)
    mockedBroadcast.broadcastChange.mockImplementation(realBroadcast.broadcastChange)
    realBroadcast.registerBroadcastProcessor(msg => {
      delivered.push({
        tenantId: msg.tenantId, type: msg.entityType, action: msg.action, id: msg.id,
        branchIds: msg.branchIds, committed: deleteCommitted,
      })
    })
    const remove = () => {
      nextCheckoutIsDelete = true
      deleteCommitted = false
      return deleteWorkOrder(new NextRequest(`http://localhost/api/work-orders/${order.id}`, {
        method: 'DELETE',
      }), { params: Promise.resolve({ id: order.id }) })
    }
    const expectNoOtherExternalCalls = () => {
      expect(deleteWorkOrderInspectionFiles).not.toHaveBeenCalled()
      expect(triggerNotification).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }
    const cleanupAtCommit: number[] = []
    const expectCommittedCleanup = () => {
      expect(deleteObject.mock.calls).toEqual([[KWD.tenantId, attachment.fileUrl, KWD.slug, 'work_orders.delete:file']])
      expect(cleanupAtCommit).toEqual([1])
      expectNoOtherExternalCalls()
    }
    const dropTrigger = () => pglite.exec('DROP TRIGGER IF EXISTS iv07_delete_fail_commit ON work_orders')
    try {
      deleteObject.mockImplementation(async () => {
        cleanupAtCommit.push(successfulDeletes)
        return { deleted: true, kept: false, referenceCount: 0, failed: false }
      })
      await pglite.exec(`
        CREATE FUNCTION iv07_delete_fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'IV07-DELETE outer commit rejected';
        END;
        $$;
        CREATE CONSTRAINT TRIGGER iv07_delete_fail_commit AFTER DELETE ON work_orders
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.status = 'draft' AND OLD.order_no = 'IV07-DELETE')
        EXECUTE FUNCTION iv07_delete_fail_commit();
      `)
      const failed = await remove()
      await drainActivity()
      expect(failed.status).toBe(500)
      await expect(failed.json()).resolves.toEqual({ error: 'Failed to delete work order' })
      expect(commitErrors).toEqual(['IV07-DELETE outer commit rejected'])
      expect(successfulDeletes).toBe(0)
      expect(deleteObject).not.toHaveBeenCalled()
      expectNoOtherExternalCalls()
      expect({ delivered, activity: await readActivity(), state: await snapshot() }).toEqual({
        delivered: [], activity: activityBefore, state: before,
      })

      await dropTrigger()
      const deleted = await remove()
      await drainActivity()
      expect(deleted.status).toBe(200)
      await expect(deleted.json()).resolves.toEqual({ success: true })
      expect(successfulDeletes).toBe(1)
      const committedState = await snapshot()
      expect(committedState.invoice).toEqual({ ...before.invoice, orders: [] })
      expect(committedState.parts).toEqual([])
      expect(committedState.services).toEqual([])
      expect(committedState.statement).toEqual([])
      expect(committedState.inspections).toEqual(before.inspections)
      expect(committedState.files).toEqual(filesBeforeAttachment)
      expect(committedState.appointments).toEqual([{ ...appointment, workOrderId: null, updatedAt: committedState.appointments[0].updatedAt }])
      expect(committedState.estimates).toEqual([{ ...estimate, workOrderId: null, workOrderIds: [], updatedAt: committedState.estimates[0].updatedAt }])
      expect(committedState.estimateLines).toEqual([{ ...estimateLine, convertedToWorkOrderId: null }])
      const signals: Delivery[] = [
        { tenantId: KWD.tenantId, type: 'work-order', action: 'deleted', id: order.id, branchIds: [KWD.branchId], committed: true },
        { tenantId: KWD.tenantId, type: 'appointment', action: 'updated', id: 'bulk', branchIds: [KWD.branchId], committed: true },
        { tenantId: KWD.tenantId, type: 'estimate', action: 'updated', id: 'bulk', branchIds: undefined, committed: true },
      ]
      expect(delivered).toEqual(signals)
      const committedActivity = await readActivity()
      const oldActivityIds = new Set(activityBefore.map(row => row.id))
      expect(committedActivity.filter(row => oldActivityIds.has(row.id))).toEqual(activityBefore)
      const newActivity = committedActivity.filter(row => !oldActivityIds.has(row.id))
      expect(newActivity).toHaveLength(3)
      expect(newActivity).toEqual(expect.arrayContaining([
        expect.objectContaining({ entityType: 'work_order', entityId: order.id, action: 'delete' }),
        expect.objectContaining({ entityType: 'appointment', entityId: null, action: 'update' }),
        expect.objectContaining({ entityType: 'estimate', entityId: null, action: 'update' }),
      ]))
      expectCommittedCleanup()

      const replay = await remove()
      await drainActivity()
      expect(replay.status).toBe(404)
      await expect(replay.json()).resolves.toMatchObject({ reason: 'ROW_NOT_FOUND' })
      expect(successfulDeletes).toBe(1)
      expect(delivered).toEqual(signals)
      expect(await readActivity()).toEqual(committedActivity)
      expect(await snapshot()).toEqual(committedState)
      expectCommittedCleanup()
    } finally {
      await drainActivity()
      globalThis.__broadcastProcessor = previousProcessor
      wrapper.mockImplementation(previousWrapper)
      mockedBroadcast.logAndBroadcast.mockReset()
      mockedBroadcast.broadcastChange.mockReset()
      restorePool.mockRestore()
      fetch.mockRestore()
      jest.mocked(deleteWorkOrderInspectionFiles).mockClear()
      deleteObject.mockReset().mockImplementation(previousDeleteObject)
      jest.mocked(triggerNotification).mockClear()
      await dropTrigger()
      await pglite.exec('DROP FUNCTION IF EXISTS iv07_delete_fail_commit()')
      await removeAddedActivity(activityBefore)
    }
  }, 120_000)

  it('IV07-HOOKS notifies only after a committed completion and does not notify again on replay', async () => {
    const createOrder = async (orderNo: string) => {
      const [order] = await testDb.insert(schema.workOrders).values({
        tenantId: KWD.tenantId, branchId: KWD.branchId, customerId: KWD.customerId,
        vehicleId: KWD.vehicleId, warehouseId: KWD.warehouseId, createdBy: KWD.userId,
        orderNo, status: 'in_progress', subtotal: '0.005', total: '0.005',
      }).returning()
      await testDb.insert(schema.workOrderServices).values({
        tenantId: KWD.tenantId, workOrderId: order.id, serviceTypeId: KWD.serviceTypeId,
        hours: '1.00', rate: '0.005', amount: '0.005',
      })
      return order
    }
    const order = await createOrder('IV07-HOOKS')
    const snapshot = async () => ({
      invoice: await invoiceState(),
      services: await readServiceLines(KWD),
      statement: (await pglite.query<{ total: string; labour: string }>(`
        SELECT w.total::text AS total, SUM(l.amount)::numeric(14,3)::text AS labour
        FROM work_orders w JOIN work_order_services l ON l.tenant_id = w.tenant_id AND l.work_order_id = w.id
        WHERE w.tenant_id = $1 AND w.id = $2 GROUP BY w.id
      `, [KWD.tenantId, order.id])).rows,
    })
    const before = await snapshot()
    expect(before.invoice.orders[0]).toMatchObject({ id: order.id, status: 'in_progress', saleId: null })
    expect(before.statement).toEqual([{ total: '0.005', labour: '0.005' }])
    const complete = (orderId = order.id) => updateWorkOrder(new NextRequest(`http://localhost/api/work-orders/${orderId}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'completed' }),
    }), { params: Promise.resolve({ id: orderId }) })

    const realDb = jest.requireActual<typeof import('@/lib/db')>('@/lib/db')
    const mockedDb = jest.requireMock<typeof import('@/lib/db')>('@/lib/db')
    const { triggerNotification } = jest.requireMock<typeof import('@/lib/notifications/auto-trigger')>('@/lib/notifications/auto-trigger')
    const wrapper = jest.mocked(mockedDb.withTenant)
    const previousWrapper = wrapper.getMockImplementation()
    const notification = jest.mocked(triggerNotification)
    const previousNotification = notification.getMockImplementation()
    const query = pglite.query.bind(pglite)
    const commitErrors: string[] = []
    const commitsAtCall: number[] = []
    let completedCommits = 0
    const marker = 'IV07-HOOKS completion commit rejected'
    const dropTrigger = () => pglite.exec('DROP TRIGGER IF EXISTS iv07_hooks_fail_commit ON work_orders')
    const probe = jest.spyOn(pglite, 'query').mockImplementation(async (text, params, options) => {
      if (!/^\s*commit\s*;?\s*$/i.test(text)) return query(text, params, options)
      try {
        const result = await query(text, params, options)
        completedCommits += 1
        return result
      } catch (error) {
        // The native PGlite DatabaseError does not inherit from Jest's Error.
        commitErrors.push(typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error))
        throw error
      }
    })
    wrapper.mockImplementation(realDb.withTenant)
    notification.mockClear().mockImplementation(async () => { commitsAtCall.push(completedCommits) })
    try {
      await pglite.exec(`
        CREATE FUNCTION iv07_hooks_fail_commit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'IV07-HOOKS completion commit rejected';
        END;
        $$;
        CREATE CONSTRAINT TRIGGER iv07_hooks_fail_commit AFTER UPDATE ON work_orders
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        WHEN (OLD.status = 'in_progress' AND NEW.status = 'completed')
        EXECUTE FUNCTION iv07_hooks_fail_commit();
      `)
      expect((await complete()).status).toBe(500)
      expect(commitErrors).toEqual([marker])
      expect(completedCommits).toBe(0)
      expect(await snapshot()).toEqual(before)
      expect(notification).not.toHaveBeenCalled()
      expect(commitsAtCall).toEqual([])

      await dropTrigger()
      const retried = await complete()
      expect(retried.status).toBe(200)
      await expect(retried.json()).resolves.toMatchObject({ id: order.id, status: 'completed', saleId: null })
      expect(completedCommits).toBe(1)
      expect(notification.mock.calls).toEqual([[KWD.tenantId, 'work_order_completed', {
        tenantId: KWD.tenantId, customerId: KWD.customerId, workOrderId: order.id, vehicleId: KWD.vehicleId,
      }]])
      expect(commitsAtCall).toEqual([1])
      const after = await snapshot()
      expect(after).toEqual({
        ...before,
        invoice: { ...before.invoice, orders: [
          { ...before.invoice.orders[0], status: 'completed', updatedAt: after.invoice.orders[0].updatedAt },
        ] },
      })

      const replay = await complete()
      expect(replay.status).toBe(200)
      await expect(replay.json()).resolves.toMatchObject({ id: order.id, status: 'completed', saleId: null })
      expect(notification).toHaveBeenCalledTimes(1)
      expect(commitsAtCall).toEqual([1])

      const anotherOrder = await createOrder('IV07-HOOKS-SECOND')
      const commitsBeforeSecondCompletion = completedCommits
      const secondCompletion = await complete(anotherOrder.id)
      expect(secondCompletion.status).toBe(200)
      await expect(secondCompletion.json()).resolves.toMatchObject({ id: anotherOrder.id, status: 'completed' })
      expect(notification).toHaveBeenCalledTimes(2)
      expect(notification).toHaveBeenLastCalledWith(KWD.tenantId, 'work_order_completed', {
        tenantId: KWD.tenantId, customerId: KWD.customerId, workOrderId: anotherOrder.id, vehicleId: KWD.vehicleId,
      })
      expect(commitsAtCall).toEqual([1, commitsBeforeSecondCompletion + 1])
    } finally {
      probe.mockRestore()
      wrapper.mockImplementation(previousWrapper)
      notification.mockReset().mockImplementation(previousNotification)
      await dropTrigger()
      await pglite.exec('DROP FUNCTION IF EXISTS iv07_hooks_fail_commit()')
    }
  }, 120_000)
})
