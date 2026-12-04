/** @jest-environment node */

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
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { asc, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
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

  return {
    db: dbProxy,
    // The production `withTenant` runs its callback inside ONE transaction
    // (src/lib/db/tenant-context.ts), so the harness does the same: a write that fails
    // half way leaves nothing behind, exactly as it does in production.
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction((tx) => cb(tx) as never),
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { sumMoney } from '@/lib/money'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'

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
}

const KWD: TenantFixture = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  slug: 'kwd-workshop',
  name: 'Kuwait Workshop',
  currency: 'KWD',
  userId: '11111111-1111-4111-8111-111111111101',
  warehouseId: '11111111-1111-4111-8111-111111111102',
  customerId: '11111111-1111-4111-8111-111111111103',
  vehicleId: '11111111-1111-4111-8111-111111111104',
  itemId: '11111111-1111-4111-8111-111111111105',
  serviceTypeId: '11111111-1111-4111-8111-111111111106',
}

const SAR: TenantFixture = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  slug: 'sar-workshop',
  name: 'Riyadh Workshop',
  currency: 'SAR',
  userId: '22222222-2222-4222-8222-222222222201',
  warehouseId: '22222222-2222-4222-8222-222222222202',
  customerId: '22222222-2222-4222-8222-222222222203',
  vehicleId: '22222222-2222-4222-8222-222222222204',
  itemId: '22222222-2222-4222-8222-222222222205',
  serviceTypeId: '22222222-2222-4222-8222-222222222206',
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
  await testDb.insert(schema.serviceTypes).values({
    id: tenant.serviceTypeId,
    tenantId: tenant.tenantId,
    name: 'Diagnostics',
    defaultHours: '1.00',
    defaultRate: '0.005',
  })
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
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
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

    testDb = drizzle(fakeClient as never, { schema })

    await seedTenant(KWD)
    await seedTenant(SAR)
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    activeTenant = KWD
    mockAuthWithCompany.mockImplementation(async () => buildSession(activeTenant))
    mockResolveUserIdRequired.mockImplementation(async () => activeTenant.userId)

    // The tables are cleared in foreign key order, so the next test starts from a
    // workshop with no work order, no invoice and untouched stock.
    await testDb.delete(schema.saleItems)
    await testDb.delete(schema.payments)
    await testDb.delete(schema.customerCreditTransactions)
    await testDb.delete(schema.sales)
    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.workOrderParts)
    await testDb.delete(schema.workOrderServices)
    await testDb.delete(schema.workOrders)
    await testDb
      .update(schema.warehouseStock)
      .set({ currentStock: '100.000' })
    await testDb.update(schema.customers).set({ balance: '0.000' })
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
})
