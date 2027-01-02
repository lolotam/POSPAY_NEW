/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  setStock,
  tableCount,
  tableRows,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { accountingSettings, chartOfAccounts, fiscalYears } from '@/lib/db/schema'
import { UOM_ERROR_STATUS } from '@/lib/uom/errors'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => mockPool,
  getSharedPool: () => mockPool,
  closeSharedPool: async () => {},
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserId: jest.fn(async () => mockSession?.user?.id ?? null),
  resolveUserIdRequired: jest.fn(async (s?: CompanySession) => {
    const id = s?.user?.id ?? mockSession?.user?.id
    if (!id) throw new Error('No user in test session')
    return id
  }),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

// Keep the deferred activity transaction off the fixture's single client.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { GET as listLayawaysRoute, POST as createLayawayRoute } from '@/app/api/layaways/route'
import { GET as getLayawayRoute } from '@/app/api/layaways/[id]/route'
import { POST as addLayawayPaymentRoute } from '@/app/api/layaways/[id]/payments/route'
import { POST as completeLayawayRoute } from '@/app/api/layaways/[id]/complete/route'
import { PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'

jest.setTimeout(300000)

const SNAPSHOT_TABLES = [
  'layaways',
  'layaway_items',
  'layaway_payments',
  'warehouse_stock',
  'sales',
  'sale_items',
  'stock_movements',
  'gl_entries',
] as const

const SHARED_AVAILABILITY_TABLES = [
  ...SNAPSHOT_TABLES,
  'held_sales',
  'work_orders',
  'work_order_parts',
] as const

const SERIAL_SNAPSHOT_TABLES = [
  ...SNAPSHOT_TABLES,
  'item_serial_numbers',
  'serial_number_movements',
] as const

interface LedgerAccounts {
  cash: string
  bank: string
  receivable: string
  income: string
  advanceReceived: string
  cogs: string
  stock: string
  tax: string
}

interface StockRow {
  current: string
  reserved: string
}

interface LayawayRow {
  id: string
  layaway_no: string
  status: string
  subtotal: string
  tax_amount: string
  total: string
  deposit_amount: string
  paid_amount: string
  balance_due: string
}

interface LayawayItemRow {
  id: string
  item_id: string | null
  item_name: string
  quantity: string
  item_unit_id: string | null
  unit_code: string | null
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  base_quantity: string | null
  pricing_base_amount: string | null
  unit_price: string
  total: string
}

interface SaleRow {
  id: string
  invoice_no: string
  status: string
  subtotal: string
  tax_amount: string
  total: string
  paid_amount: string
}

interface SaleItemRow {
  id: string
  sale_id: string
  item_id: string | null
  item_name: string
  quantity: string
  item_unit_id: string | null
  unit_code: string | null
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  base_quantity: string | null
  pricing_base_amount: string | null
  unit_price: string
  total: string
  line_cogs: string | null
  returned_cogs: string | null
}

interface MovementRow {
  id: string
  item_id: string
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  sale_item_id: string | null
  warehouse_id: string | null
  branch_id: string
}

interface GlRow {
  account_id: string
  debit: string
  credit: string
  voucher_type: string
  voucher_id: string
}

interface SerialRow {
  id: string
  serial_number: string
  status: string
}

interface CounterRow {
  series: string
  last_value: string
}

interface ErrorBody {
  code?: unknown
  error?: unknown
}

function requireResponse<T extends { status: number; json(): Promise<unknown> }>(
  response: T | undefined,
  label: string,
): T {
  if (response === undefined) {
    throw new Error(`${label} returned undefined response`)
  }
  return response
}

function requireCartonMappingId(fixture: ReferenceFixture, label: string): string {
  if (!fixture.cartonMappingId) {
    throw new Error(`Missing cartonMappingId for ${label}`)
  }
  return fixture.cartonMappingId
}

function makeSession(
  tenant: UomTenantFixture,
  overrides: { id?: string; role?: 'owner' | 'manager' | 'cashier'; isOwner?: boolean } = {},
): CompanySession {
  const role = overrides.role ?? 'owner'
  const isOwner = overrides.isOwner ?? role === 'owner'
  return {
    user: {
      id: overrides.id ?? tenant.userId,
      accountId: null,
      email: tenant.slug + '-' + role + '@example.test',
      name: isOwner ? 'Owner' : 'Scoped Manager',
      role,
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner,
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, method: 'POST' | 'PUT', body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function getRequest(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function hasUsableError(body: ErrorBody): boolean {
  return typeof body.error === 'string' && body.error.trim().length > 0
}

function sumGl(rows: GlRow[], field: 'debit' | 'credit', accountId?: string): number {
  return rows
    .filter((row) => accountId === undefined || row.account_id === accountId)
    .reduce((acc, row) => acc + Number(row[field]), 0)
}

async function createLayaway(...args: Parameters<typeof createLayawayRoute>) {
  return requireResponse(await createLayawayRoute(...args), 'createLayaway')
}

async function listLayaways(...args: Parameters<typeof listLayawaysRoute>) {
  return requireResponse(await listLayawaysRoute(...args), 'listLayaways')
}

async function getLayaway(...args: Parameters<typeof getLayawayRoute>) {
  return requireResponse(await getLayawayRoute(...args), 'getLayaway')
}

async function addLayawayPayment(...args: Parameters<typeof addLayawayPaymentRoute>) {
  return requireResponse(await addLayawayPaymentRoute(...args), 'addLayawayPayment')
}

async function completeLayaway(...args: Parameters<typeof completeLayawayRoute>) {
  return requireResponse(await completeLayawayRoute(...args), 'completeLayaway')
}

async function voidSale(...args: Parameters<typeof voidSaleRoute>) {
  return requireResponse(await voidSaleRoute(...args), 'voidSale')
}

async function seedLedger(tenant: UomTenantFixture): Promise<LedgerAccounts> {
  const accounts: LedgerAccounts = {
    cash: randomUUID(),
    bank: randomUUID(),
    receivable: randomUUID(),
    income: randomUUID(),
    advanceReceived: randomUUID(),
    cogs: randomUUID(),
    stock: randomUUID(),
    tax: randomUUID(),
  }
  await withTenant(makeSession(tenant), async (tx) => {
    const fiscalYearId = randomUUID()
    await tx.insert(fiscalYears).values({
      id: fiscalYearId,
      tenantId: tenant.tenantId,
      name: 'FY 2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await tx.insert(chartOfAccounts).values([
      { id: accounts.cash, tenantId: tenant.tenantId, currency: 'KWD', name: 'Cash', accountNumber: '1010', rootType: 'asset', accountType: 'cash' },
      { id: accounts.bank, tenantId: tenant.tenantId, currency: 'KWD', name: 'Bank', accountNumber: '1020', rootType: 'asset', accountType: 'bank' },
      { id: accounts.receivable, tenantId: tenant.tenantId, currency: 'KWD', name: 'Receivable', accountNumber: '1200', rootType: 'asset', accountType: 'receivable' },
      { id: accounts.income, tenantId: tenant.tenantId, currency: 'KWD', name: 'Income', accountNumber: '4010', rootType: 'income', accountType: 'income_account' },
      { id: accounts.advanceReceived, tenantId: tenant.tenantId, currency: 'KWD', name: 'AdvanceReceived', accountNumber: '2100', rootType: 'liability', accountType: 'current_liability' },
      { id: accounts.cogs, tenantId: tenant.tenantId, currency: 'KWD', name: 'COGS', accountNumber: '5010', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: accounts.stock, tenantId: tenant.tenantId, currency: 'KWD', name: 'Stock', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: accounts.tax, tenantId: tenant.tenantId, currency: 'KWD', name: 'Tax', accountNumber: '2200', rootType: 'liability', accountType: 'tax' },
    ])
    await tx.insert(accountingSettings).values({
      tenantId: tenant.tenantId,
      defaultCashAccountId: accounts.cash,
      defaultBankAccountId: accounts.bank,
      defaultReceivableAccountId: accounts.receivable,
      defaultIncomeAccountId: accounts.income,
      defaultAdvanceReceivedAccountId: accounts.advanceReceived,
      defaultTaxAccountId: accounts.tax,
      defaultCOGSAccountId: accounts.cogs,
      defaultStockAccountId: accounts.stock,
      currentFiscalYearId: fiscalYearId,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  })
  return accounts
}

describe('layaways UOM snapshots, shared availability, completion and refusal contract (018 T065 / 035 T021 / 035 T033)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let ledgerA: LedgerAccounts
  let caseSeq = 0

  async function stockOf(tenant: UomTenantFixture, itemId: string): Promise<StockRow> {
    const res = await pg.query<StockRow>(
      `SELECT current_stock::text AS current, reserved_stock::text AS reserved
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [tenant.tenantId, tenant.warehouseId, itemId],
    )
    return res.rows[0]
  }

  async function serialsOf(tenantId: string, itemId: string): Promise<SerialRow[]> {
    const res = await pg.query<SerialRow>(
      `SELECT id, serial_number, status
       FROM item_serial_numbers
       WHERE tenant_id = $1 AND item_id = $2
       ORDER BY serial_number, id`,
      [tenantId, itemId],
    )
    return res.rows
  }

  async function layawayOf(tenantId: string, layawayId: string): Promise<LayawayRow> {
    const res = await pg.query<LayawayRow>(
      `SELECT id, layaway_no, status,
              subtotal::text AS subtotal, tax_amount::text AS tax_amount,
              total::text AS total, deposit_amount::text AS deposit_amount,
              paid_amount::text AS paid_amount, balance_due::text AS balance_due
       FROM layaways
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, layawayId],
    )
    return res.rows[0]
  }

  async function layawayItemsOf(tenantId: string, layawayId: string): Promise<LayawayItemRow[]> {
    const res = await pg.query<LayawayItemRow>(
      `SELECT id, item_id, item_name, quantity::text AS quantity,
              item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, base_quantity::text AS base_quantity,
              pricing_base_amount::text AS pricing_base_amount,
              unit_price::text AS unit_price, total::text AS total
       FROM layaway_items
       WHERE tenant_id = $1 AND layaway_id = $2
       ORDER BY item_name, id`,
      [tenantId, layawayId],
    )
    return res.rows
  }

  async function saleOf(tenantId: string, saleId: string): Promise<SaleRow> {
    const res = await pg.query<SaleRow>(
      `SELECT id, invoice_no, status,
              subtotal::text AS subtotal, tax_amount::text AS tax_amount,
              total::text AS total, paid_amount::text AS paid_amount
       FROM sales
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, saleId],
    )
    return res.rows[0]
  }

  async function saleItemsOf(tenantId: string, saleId: string): Promise<SaleItemRow[]> {
    const res = await pg.query<SaleItemRow>(
      `SELECT id, sale_id, item_id, item_name, quantity::text AS quantity,
              item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version, base_quantity::text AS base_quantity,
              pricing_base_amount::text AS pricing_base_amount,
              unit_price::text AS unit_price, total::text AS total,
              line_cogs::text AS line_cogs, returned_cogs::text AS returned_cogs
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY item_name, id`,
      [tenantId, saleId],
    )
    return res.rows
  }

  async function movementsOfSale(tenantId: string, saleId: string): Promise<MovementRow[]> {
    const res = await pg.query<MovementRow>(
      `SELECT id, item_id, type, quantity::text AS quantity,
              reference_type, reference_id, sale_item_id,
              warehouse_id, branch_id
       FROM stock_movements
       WHERE tenant_id = $1 AND reference_id = $2
       ORDER BY quantity::numeric DESC, id`,
      [tenantId, saleId],
    )
    return res.rows
  }

  async function glOfVoucher(tenantId: string, voucherType: string, voucherId: string): Promise<GlRow[]> {
    const res = await pg.query<GlRow>(
      `SELECT account_id, debit::text AS debit, credit::text AS credit,
              voucher_type, voucher_id
       FROM gl_entries
       WHERE tenant_id = $1 AND voucher_type = $2 AND voucher_id = $3
       ORDER BY id`,
      [tenantId, voucherType, voucherId],
    )
    return res.rows
  }

  async function seedCounter(tenantId: string, series: string, lastValue: bigint): Promise<void> {
    await pg.query(
      `INSERT INTO document_counters (tenant_id, series, last_value)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = EXCLUDED.last_value`,
      [tenantId, series, lastValue.toString()],
    )
  }

  async function countersOf(tenantId: string): Promise<CounterRow[]> {
    const res = await pg.query<CounterRow>(
      'SELECT series, last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 ORDER BY series',
      [tenantId],
    )
    return res.rows
  }

  async function seedScopedManager(tenant: UomTenantFixture): Promise<string> {
    const inserted = await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
       VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true)
       RETURNING id`,
      [tenant.tenantId, tenant.slug + '-scoped-' + caseSeq + '@example.test'],
    )
    const userId = inserted.rows[0].id
    await pg.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by)
       VALUES ($1, $2, $3, $4)`,
      [tenant.tenantId, userId, tenant.branchId, tenant.userId],
    )
    return userId
  }

  async function seedExtraMapping(
    tenantId: string,
    itemId: string,
    input: {
      code: string
      factor: string
      increment?: string
      allowPurchase?: boolean
      allowSale?: boolean
      allowConsumption?: boolean
      isActive?: boolean
      version?: number
    },
  ): Promise<string> {
    const unit = await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [tenantId, input.code, input.code],
    )
    const mapping = await pg.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, false, false, $9, $10)
       RETURNING id`,
      [
        tenantId,
        itemId,
        unit.rows[0].id,
        input.factor,
        input.increment ?? '1.0000',
        input.allowPurchase ?? true,
        input.allowSale ?? true,
        input.allowConsumption ?? false,
        input.isActive ?? true,
        input.version ?? 1,
      ],
    )
    return mapping.rows[0].id
  }

  async function seedHeldCarton(tenant: UomTenantFixture, fixture: ReferenceFixture): Promise<void> {
    const cartonId = requireCartonMappingId(fixture, tenant.slug)
    const cartItems = [{
      itemId: fixture.itemId,
      name: 'Fixture W Carton',
      quantity: '1.000',
      unitPrice: '8.400',
      total: '8.400',
      itemUnitId: cartonId,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      unitVersion: 1,
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      baseQuantity: '24.000',
    }]
    await pg.query(
      `INSERT INTO held_sales (
         tenant_id, hold_number, customer_id, warehouse_id, branch_id,
         customer_name, cart_items, subtotal, held_by, expires_at
       ) VALUES ($1, $2, $3, $4, $5, 'Customer', $6::jsonb, '8.400', $7, NOW() + INTERVAL '1 day')`,
      [
        tenant.tenantId,
        'HOLD-LAY-' + caseSeq,
        tenant.customerId,
        tenant.warehouseId,
        tenant.branchId,
        JSON.stringify(cartItems),
        tenant.userId,
      ],
    )
  }

  async function seedConfirmedWorkOrderPart(
    tenant: UomTenantFixture,
    itemId: string,
    quantity: string,
  ): Promise<void> {
    const vehicle = await pg.query<{ id: string }>(
      `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
       VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
      [tenant.tenantId, tenant.customerId, 'LAY-WO-' + caseSeq],
    )
    const total = (Number(quantity) * 0.35).toFixed(3)
    const wo = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (
         tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
         status, priority, odometer_in, subtotal, tax_amount, total, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', 'normal', 12000, $7, '0.000', $7, $8)
       RETURNING id`,
      [
        tenant.tenantId,
        'WO-LAY-' + caseSeq,
        tenant.customerId,
        vehicle.rows[0].id,
        tenant.warehouseId,
        tenant.branchId,
        total,
        tenant.userId,
      ],
    )
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, $4, '0.350', '0.000', $5)`,
      [tenant.tenantId, wo.rows[0].id, itemId, quantity, total],
    )
  }

  async function postTwoCartonLayaway(depositAmount: string): Promise<{ id: string; body: Record<string, unknown>; status: number }> {
    const cartonId = requireCartonMappingId(wA, 'W')
    mockSession = makeSession(a)
    const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount,
      taxAmount: '0.000',
      items: [{
        itemId: wA.itemId,
        itemName: 'Fixture W Carton',
        quantity: '2',
        unitPrice: '8.400',
        itemUnitId: cartonId,
        unitVersion: 1,
        conversionFactor: '24',
        baseQuantity: '48.000',
      }],
    }))
    const body = (await res.json()) as Record<string, unknown>
    return { status: res.status, body, id: typeof body.id === 'string' ? body.id : '' }
  }

  async function postPieceLayaway(quantity: string, depositAmount: string): Promise<string> {
    mockSession = makeSession(a)
    const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount,
      taxAmount: '0.000',
      items: [{
        itemId: wA.itemId,
        itemName: 'Fixture W Piece',
        quantity,
        unitPrice: '0.350',
        itemUnitId: wA.baseMappingId,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: Number(quantity).toFixed(3),
      }],
    }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id?: unknown }
    expect(typeof body.id).toBe('string')
    return body.id as string
  }

  async function payRemaining(layawayId: string, amount: string, paymentMethod = 'cash'): Promise<void> {
    mockSession = makeSession(a)
    const res = await addLayawayPayment(
      jsonRequest(`http://localhost/api/layaways/${layawayId}/payments`, 'POST', { amount, paymentMethod }),
      idParams(layawayId),
    )
    expect(res.status).toBe(200)
  }

  async function complete(layawayId: string, session: CompanySession = makeSession(a)) {
    mockSession = session
    return completeLayaway(
      jsonRequest(`http://localhost/api/layaways/${layawayId}/complete`, 'POST', { warehouseId: a.warehouseId }),
      idParams(layawayId),
    )
  }

  function leaksTenantB(raw: string): boolean {
    return raw.includes(b.tenantId)
      || raw.includes(b.slug)
      || raw.includes(wB.itemId)
      || (wB.cartonMappingId !== null && raw.includes(wB.cartonMappingId))
  }

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    a = await createUomTenant(pg, 'uom-lay-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-lay-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    ledgerA = await seedLedger(a)
    await seedLedger(b)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '72.000', '0.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '72.000', '0.000')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-046 AC-1 creates a 2-carton layaway storing UOM snapshot without reserving stock and exposes snapshot in GET detail', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const created = await postTwoCartonLayaway('1.680')
    expect(created.status).toBe(200)
    const layawayId = created.id
    expect(layawayId.length).toBeGreaterThan(0)

    expect({
      total: created.body.total,
      depositAmount: created.body.depositAmount,
      paidAmount: created.body.paidAmount,
      balanceDue: created.body.balanceDue,
      status: created.body.status,
    }).toEqual({
      total: '16.800',
      depositAmount: '1.680',
      paidAmount: '1.680',
      balanceDue: '15.120',
      status: 'active',
    })

    const storedItems = await layawayItemsOf(a.tenantId, layawayId)
    expect(storedItems.map(({ id: _id, ...rest }) => rest)).toEqual([{
      item_id: wA.itemId,
      item_name: 'Fixture W Carton',
      quantity: '2.000',
      item_unit_id: cartonId,
      unit_code: 'carton',
      base_unit_code: 'pcs',
      conversion_factor: '24.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '48.000',
      pricing_base_amount: null,
      unit_price: '8.400',
      total: '16.800',
    }])

    expect(await stockOf(a, wA.itemId)).toEqual({ current: '72.000', reserved: '0.000' })

    const depositGl = await glOfVoucher(a.tenantId, 'layaway_payment', layawayId)
    expect(sumGl(depositGl, 'debit', ledgerA.cash)).toBeCloseTo(1.68, 3)
    expect(sumGl(depositGl, 'credit', ledgerA.advanceReceived)).toBeCloseTo(1.68, 3)
    expect(sumGl(depositGl, 'debit')).toBeCloseTo(sumGl(depositGl, 'credit'), 3)

    mockSession = makeSession(a)
    const detailRes = await getLayaway(getRequest(`http://localhost/api/layaways/${layawayId}`), idParams(layawayId))
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as {
      id: string
      layawayNo: string
      items: Array<Record<string, unknown>>
      payments: Array<{ amount: string }>
    }
    expect(detail.id).toBe(layawayId)
    expect(detail.payments).toHaveLength(1)
    expect(detail.payments[0].amount).toBe('1.680')
    expect(detail.items).toHaveLength(1)
    expect(detail.items[0]).toMatchObject({
      itemId: wA.itemId,
      quantity: '2.000',
      unitPrice: '8.400',
      total: '16.800',
      itemUnitId: cartonId,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 1,
      baseQuantity: '48.000',
      pricingBaseAmount: null,
    })

    // Tenant B sees neither the layaway via RLS nor via GET detail.
    const visibleInB = await asAppUser(pg, b.tenantId, async () =>
      (await pg.query<{ id: string }>('SELECT id FROM layaways WHERE id = $1', [layawayId])).rows,
    )
    expect(visibleInB).toEqual([])
    mockSession = makeSession(b)
    const foreignGet = await getLayaway(getRequest(`http://localhost/api/layaways/${layawayId}`), idParams(layawayId))
    expect(foreignGet.status).toBe(404)
    const foreignBody = await foreignGet.json()
    expect(foreignBody).toEqual({ error: 'Layaway not found' })
    const foreignRaw = JSON.stringify(foreignBody)
    expect(foreignRaw).not.toContain(layawayId)
    expect(foreignRaw).not.toContain(detail.layawayNo)
    expect(foreignRaw).not.toContain('Fixture W Carton')
    expect(leaksTenantB(JSON.stringify(detail))).toBe(false)

    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-046 AC-2 / US5 AC-6 / FR-049 AC-4 completes after factor change 24 -> 20 preserving snapshot, COGS, movement link and balanced GL, and refuses replay', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const created = await postTwoCartonLayaway('1.680')
    expect(created.status).toBe(200)
    const layawayId = created.id

    await payRemaining(layawayId, '15.120')

    // Mutate live carton mapping factor 24 -> 20 and version 1 -> 2 after layaway acceptance.
    await pg.query(
      `UPDATE item_units
       SET conversion_factor = 20, selling_price = '7.000', version = 2
       WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, cartonId],
    )

    const completedRes = await complete(layawayId)
    expect(completedRes.status).toBe(200)
    const completedBody = (await completedRes.json()) as {
      layaway: { id: string; status: string }
      sale: { id: string; invoiceNo: string }
    }
    expect(completedBody.layaway).toMatchObject({ id: layawayId, status: 'completed' })
    const saleId = completedBody.sale.id

    expect(await layawayOf(a.tenantId, layawayId)).toMatchObject({
      status: 'completed',
      total: '16.800',
      paid_amount: '16.800',
      balance_due: '0.000',
    })
    expect(await saleOf(a.tenantId, saleId)).toMatchObject({
      id: saleId,
      subtotal: '16.800',
      tax_amount: '0.000',
      total: '16.800',
    })

    const storedSaleItems = await saleItemsOf(a.tenantId, saleId)
    expect(storedSaleItems).toHaveLength(1)
    const saleItem = storedSaleItems[0]
    expect({
      ...saleItem,
      id: undefined,
    }).toEqual({
      id: undefined,
      sale_id: saleId,
      item_id: wA.itemId,
      item_name: 'Fixture W Carton',
      quantity: '2.000',
      item_unit_id: cartonId,
      unit_code: 'carton',
      base_unit_code: 'pcs',
      conversion_factor: '24.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '48.000',
      pricing_base_amount: null,
      unit_price: '8.400',
      total: '16.800',
      line_cogs: '12.000',
      returned_cogs: null,
    })

    expect(await stockOf(a, wA.itemId)).toEqual({ current: '24.000', reserved: '0.000' })

    const movements = await movementsOfSale(a.tenantId, saleId)
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({
      item_id: wA.itemId,
      type: 'out',
      quantity: '48.000',
      reference_type: 'sale',
      reference_id: saleId,
      sale_item_id: saleItem.id,
      warehouse_id: a.warehouseId,
      branch_id: a.branchId,
    })

    const saleGl = await glOfVoucher(a.tenantId, 'sale', saleId)
    expect(sumGl(saleGl, 'debit')).toBeCloseTo(sumGl(saleGl, 'credit'), 3)
    expect(sumGl(saleGl, 'debit', ledgerA.advanceReceived)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.income)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.cogs)).toBeCloseTo(12.0, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.stock)).toBeCloseTo(12.0, 3)

    // Replay refusal: no duplicate sales, movements, GL entries or counter increment.
    const beforeReplayA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const countersBeforeReplay = await countersOf(a.tenantId)
    const replayRes = await complete(layawayId)
    expect(replayRes.status).toBe(400)
    expect(await countersOf(a.tenantId)).toEqual(countersBeforeReplay)
    await expectUnchanged(pg, a.tenantId, beforeReplayA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-046 refuses completion on shortage (47.000 on hand vs 48.000 needed) with full atomic rollback and unchanged INV counter', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '47.000', '0.000')
    await seedCounter(a.tenantId, 'INV', BigInt(7))

    const created = await postTwoCartonLayaway('1.680')
    expect(created.status).toBe(200)
    const layawayId = created.id
    await payRemaining(layawayId, '15.120')

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)

    const res = await complete(layawayId)
    const body = (await res.json()) as ErrorBody
    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      stock: await stockOf(a, wA.itemId),
      layawayStatus: (await layawayOf(a.tenantId, layawayId)).status,
      salesCount: await tableCount(pg, 'sales', a.tenantId),
      saleItemsCount: await tableCount(pg, 'sale_items', a.tenantId),
      movementsCount: await tableCount(pg, 'stock_movements', a.tenantId),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      stock: { current: '47.000', reserved: '0.000' },
      layawayStatus: 'fully_paid',
      salesCount: 0,
      saleItemsCount: 0,
      movementsCount: 0,
      counters: countersBeforeA,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('US5 FR-046 AC-4 refuses completion on reserved shortage (72.000 on hand, 25.000 reserved -> 47.000 available vs 48.000 needed) with full atomic rollback and unchanged INV counter', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '72.000', '25.000')
    await seedCounter(a.tenantId, 'INV', BigInt(8))

    const created = await postTwoCartonLayaway('1.680')
    expect(created.status).toBe(200)
    const layawayId = created.id
    await payRemaining(layawayId, '15.120')

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)

    const res = await complete(layawayId)
    const body = (await res.json()) as ErrorBody
    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      stock: await stockOf(a, wA.itemId),
      layawayStatus: (await layawayOf(a.tenantId, layawayId)).status,
      salesCount: await tableCount(pg, 'sales', a.tenantId),
      saleItemsCount: await tableCount(pg, 'sale_items', a.tenantId),
      movementsCount: await tableCount(pg, 'stock_movements', a.tenantId),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      stock: { current: '72.000', reserved: '25.000' },
      layawayStatus: 'fully_paid',
      salesCount: 0,
      saleItemsCount: 0,
      movementsCount: 0,
      counters: countersBeforeA,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it.each([
    { label: 'unexpired held_sales holding 1 carton (24.000 base pcs)', source: 'held_sales' },
    { label: 'persistent warehouse_stock.reserved_stock (24.000)', source: 'reserved_stock' },
    { label: 'confirmed work_orders part (24.000)', source: 'work_orders' },
  ] as const)(
    'US5 FR-044 AC-1 enforces shared physical availability across $label (blocks 7 pcs, allows 6 pcs)',
    async ({ source }) => {
      await setStock(
        pg,
        a.tenantId,
        a.warehouseId,
        wA.itemId,
        '30.000',
        source === 'reserved_stock' ? '24.000' : '0.000',
      )
      if (source === 'held_sales') await seedHeldCarton(a, wA)
      if (source === 'work_orders') await seedConfirmedWorkOrderPart(a, wA.itemId, '24.000')
      await seedCounter(a.tenantId, 'INV', BigInt(3))

      const sevenId = await postPieceLayaway('7', '2.450')
      const sixId = await postPieceLayaway('6', '2.100')

      const beforeShortA = await captureTenantSnapshot(pg, a.tenantId, SHARED_AVAILABILITY_TABLES)
      const beforeB = await captureTenantSnapshot(pg, b.tenantId, SHARED_AVAILABILITY_TABLES)
      const countersBefore = await countersOf(a.tenantId)

      const blockedRes = await complete(sevenId)
      const blockedBody = (await blockedRes.json()) as ErrorBody
      expect({
        status: blockedRes.status,
        code: blockedBody.code,
        usableError: hasUsableError(blockedBody),
        counters: await countersOf(a.tenantId),
      }).toEqual({
        status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
        code: 'INSUFFICIENT_STOCK',
        usableError: true,
        counters: countersBefore,
      })
      await expectUnchanged(pg, a.tenantId, beforeShortA)

      const heldSalesBefore = source === 'held_sales' ? await tableRows(pg, 'held_sales', a.tenantId) : []
      const workOrderPartsBefore = source === 'work_orders' ? await tableRows(pg, 'work_order_parts', a.tenantId) : []
      if (source === 'held_sales') expect(heldSalesBefore.length).toBeGreaterThan(0)
      if (source === 'work_orders') expect(workOrderPartsBefore.length).toBeGreaterThan(0)

      const allowedRes = await complete(sixId)
      expect(allowedRes.status).toBe(200)
      const allowedBody = (await allowedRes.json()) as { sale: { id: string } }
      const saleId = allowedBody.sale.id
      const [saleItem] = await saleItemsOf(a.tenantId, saleId)

      expect(saleItem).toMatchObject({
        quantity: '6.000',
        base_quantity: '6.000',
        line_cogs: '1.500',
      })
      expect(await stockOf(a, wA.itemId)).toEqual({
        current: '24.000',
        reserved: source === 'reserved_stock' ? '24.000' : '0.000',
      })
      if (source === 'held_sales') {
        expect(await tableRows(pg, 'held_sales', a.tenantId)).toEqual(heldSalesBefore)
      }
      if (source === 'work_orders') {
        expect(await tableRows(pg, 'work_order_parts', a.tenantId)).toEqual(workOrderPartsBefore)
      }
      await expectUnchanged(pg, b.tenantId, beforeB)
    },
  )

  it('US8 FR-091 AC-3 completes legacy null-metadata layaway as factor-1 base units and auto-snapshots legacy metadata-free POST', async () => {
    // Part A: directly seeded historical layaway without UOM metadata.
    const legacyId = randomUUID()
    await pg.query(
      `INSERT INTO layaways (
         id, tenant_id, layaway_no, customer_id,
         subtotal, tax_amount, total, deposit_amount, paid_amount, balance_due,
         status, created_by
       ) VALUES ($1, $2, 'LAY-LEGACY-1', $3, '12.000', '0.000', '12.000', '0.000', '0.000', '12.000', 'active', $4)`,
      [legacyId, a.tenantId, a.customerId, a.userId],
    )
    await pg.query(
      `INSERT INTO layaway_items (
         tenant_id, layaway_id, item_id, item_name,
         quantity, unit_price, tax_rate, tax_amount, total
       ) VALUES ($1, $2, $3, 'Legacy Piece Item', '4.000', '3.000', '0.00', '0.000', '12.000')`,
      [a.tenantId, legacyId, wA.itemId],
    )
    await payRemaining(legacyId, '12.000')

    const completedRes = await complete(legacyId)
    expect(completedRes.status).toBe(200)
    const completedBody = (await completedRes.json()) as { sale: { id: string } }
    const saleId = completedBody.sale.id

    expect(await saleOf(a.tenantId, saleId)).toMatchObject({ total: '12.000' })
    const [saleItem] = await saleItemsOf(a.tenantId, saleId)
    expect(saleItem).toMatchObject({
      quantity: '4.000',
      item_unit_id: null,
      unit_code: null,
      base_unit_code: null,
      conversion_factor: null,
      quantity_increment: null,
      unit_version: null,
      base_quantity: null,
      pricing_base_amount: null,
      line_cogs: '1.000',
      returned_cogs: null,
    })
    const [movement] = await movementsOfSale(a.tenantId, saleId)
    expect(movement).toMatchObject({
      item_id: wA.itemId,
      type: 'out',
      quantity: '4.000',
      sale_item_id: saleItem.id,
    })
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '68.000', reserved: '0.000' })

    // Part B: metadata-free POST /api/layaways persists active base factor-1 snapshot.
    mockSession = makeSession(a)
    const legacyPostRes = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      depositAmount: '0.700',
      taxAmount: '0.000',
      items: [{
        itemId: wA.itemId,
        itemName: 'Legacy Post Piece',
        quantity: '2',
        unitPrice: '0.350',
      }],
    }))
    expect(legacyPostRes.status).toBe(200)
    const legacyPostBody = (await legacyPostRes.json()) as { id: string }
    const [autoSnapshotItem] = await layawayItemsOf(a.tenantId, legacyPostBody.id)
    expect(autoSnapshotItem).toMatchObject({
      item_id: wA.itemId,
      quantity: '2.000',
      item_unit_id: wA.baseMappingId,
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '2.000',
      pricing_base_amount: null,
    })
  })

  it('groups repeated-item lines (1 carton + 10 pcs = 34 pcs) atomically refusing 33.000 and completing at 34.000 with separate sale_item_id movements', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '33.000', '0.000')
    await seedCounter(a.tenantId, 'INV', BigInt(10))

    mockSession = makeSession(a)
    const createRes = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount: '11.900',
      taxAmount: '0.000',
      items: [
        {
          itemId: wA.itemId,
          itemName: 'Grouped Carton',
          quantity: '1',
          unitPrice: '8.400',
          itemUnitId: cartonId,
          unitVersion: 1,
          conversionFactor: '24',
          baseQuantity: '24.000',
        },
        {
          itemId: wA.itemId,
          itemName: 'Grouped Pieces',
          quantity: '10',
          unitPrice: '0.350',
          itemUnitId: wA.baseMappingId,
          unitVersion: 1,
          conversionFactor: '1',
          baseQuantity: '10.000',
        },
      ],
    }))
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as { id: string; status: string; total: string }
    expect(created).toMatchObject({ status: 'fully_paid', total: '11.900' })
    const layawayId = created.id

    const beforeShortA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const countersBefore = await countersOf(a.tenantId)
    const shortRes = await complete(layawayId)
    const shortBody = (await shortRes.json()) as ErrorBody
    expect({
      status: shortRes.status,
      code: shortBody.code,
      usableError: hasUsableError(shortBody),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.INSUFFICIENT_STOCK,
      code: 'INSUFFICIENT_STOCK',
      usableError: true,
      counters: countersBefore,
    })
    await expectUnchanged(pg, a.tenantId, beforeShortA)

    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '34.000', '0.000')
    const okRes = await complete(layawayId)
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as { sale: { id: string } }
    const saleId = okBody.sale.id

    expect(await stockOf(a, wA.itemId)).toEqual({ current: '0.000', reserved: '0.000' })
    const saleItems = await saleItemsOf(a.tenantId, saleId)
    const cartonSaleItem = saleItems.find((row) => row.item_name === 'Grouped Carton')
    const pieceSaleItem = saleItems.find((row) => row.item_name === 'Grouped Pieces')
    expect(cartonSaleItem).toMatchObject({ base_quantity: '24.000', line_cogs: '6.000' })
    expect(pieceSaleItem).toMatchObject({ base_quantity: '10.000', line_cogs: '2.500' })

    const movements = await movementsOfSale(a.tenantId, saleId)
    expect(movements).toHaveLength(2)
    expect(movements[0]).toMatchObject({
      type: 'out',
      quantity: '24.000',
      sale_item_id: cartonSaleItem?.id,
    })
    expect(movements[1]).toMatchObject({
      type: 'out',
      quantity: '10.000',
      sale_item_id: pieceSaleItem?.id,
    })

    const saleGl = await glOfVoucher(a.tenantId, 'sale', saleId)
    expect(sumGl(saleGl, 'debit')).toBeCloseTo(sumGl(saleGl, 'credit'), 3)
    expect(sumGl(saleGl, 'debit', ledgerA.advanceReceived)).toBeCloseTo(11.9, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.income)).toBeCloseTo(11.9, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.cogs)).toBeCloseTo(8.5, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.stock)).toBeCloseTo(8.5, 3)
  })

  it('refuses invalid v1, legacy, owned-field, misplaced-version, whole-quantity and non-catalogue requests with exact status/code and zero writes', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const foreignCartonId = requireCartonMappingId(wB, 'W')
    const otherItem = await seedReferenceFixture(pg, a, 'WD')
    const wrongItemCartonId = requireCartonMappingId(otherItem, 'WD')
    const purchaseOnlyId = await seedExtraMapping(a.tenantId, wA.itemId, {
      code: 'case_po',
      factor: '12',
      allowPurchase: true,
      allowSale: false,
    })
    const inactiveId = await seedExtraMapping(a.tenantId, wA.itemId, {
      code: 'box_off',
      factor: '6',
      isActive: false,
    })
    const staleId = await seedExtraMapping(a.tenantId, wA.itemId, {
      code: 'pack_stale',
      factor: '4',
      version: 2,
    })
    const fracCartonId = await seedExtraMapping(a.tenantId, wA.itemId, {
      code: 'carton_frac',
      factor: '24',
      increment: '0.1000',
    })

    const baseLine = {
      itemId: wA.itemId,
      itemName: 'Fixture W Carton',
      quantity: '2',
      unitPrice: '8.400',
    }

    const cases: Array<{ name: string; code: keyof typeof UOM_ERROR_STATUS; body: Record<string, unknown> }> = [
      {
        name: 'v1 missing itemUnitId',
        code: 'UOM_UNIT_REQUIRED',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, unitVersion: 1 }] },
      },
      {
        name: 'v1 foreign tenantB itemUnitId',
        code: 'UOM_REFERENCE_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: foreignCartonId, unitVersion: 1 }] },
      },
      {
        name: 'v1 wrong-item itemUnitId',
        code: 'UOM_ITEM_MISMATCH',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: wrongItemCartonId, unitVersion: 1 }] },
      },
      {
        name: 'v1 purchase-only mapping',
        code: 'UOM_CONTEXT_NOT_ALLOWED',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: purchaseOnlyId, unitVersion: 1 }] },
      },
      {
        name: 'v1 inactive mapping',
        code: 'UOM_UNIT_INACTIVE',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: inactiveId, unitVersion: 1 }] },
      },
      {
        name: 'v1 stale unitVersion',
        code: 'UOM_CONFIG_STALE',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: staleId, unitVersion: 1 }] },
      },
      {
        name: 'v1 conversionFactor mismatch',
        code: 'UOM_FACTOR_MISMATCH',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, conversionFactor: '20' }] },
      },
      {
        name: 'v1 baseQuantity mismatch',
        code: 'UOM_BASE_QTY_MISMATCH',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, baseQuantity: '47.000' }] },
      },
      {
        name: 'unversioned with foreign itemUnitId',
        code: 'UOM_REFERENCE_INVALID',
        body: { customerId: a.customerId, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: foreignCartonId }] },
      },
      {
        name: 'unversioned with valid itemUnitId',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId }] },
      },
      {
        name: 'requiresWholeQuantity fractional base qty',
        code: 'UOM_QTY_NOT_DIVISIBLE',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '0.840', taxAmount: '0.000', items: [{ ...baseLine, quantity: '0.1', itemUnitId: fracCartonId, unitVersion: 1 }] },
      },
      {
        name: 'server-owned unitCode rejected',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, unitCode: 'carton' }] },
      },
      {
        name: 'server-owned baseUnitCode rejected',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, baseUnitCode: 'pcs' }] },
      },
      {
        name: 'server-owned quantityIncrement rejected',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, quantityIncrement: '1.0000' }] },
      },
      {
        name: 'server-owned pricingBaseAmount rejected',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1, pricingBaseAmount: '16.800' }] },
      },
      {
        name: 'misplaced uomContractVersion on line',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, uomContractVersion: 1, itemUnitId: cartonId, unitVersion: 1 }] },
      },
      {
        name: 'invalid root uomContractVersion value',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 2, depositAmount: '1.680', taxAmount: '0.000', items: [{ ...baseLine, itemUnitId: cartonId, unitVersion: 1 }] },
      },
      {
        name: 'non-catalogue line carrying UOM metadata',
        code: 'UOM_SNAPSHOT_INVALID',
        body: { customerId: a.customerId, uomContractVersion: 1, depositAmount: '1.000', taxAmount: '0.000', items: [{ itemName: 'Misc Fee', quantity: '1', unitPrice: '5.000', itemUnitId: cartonId, unitVersion: 1 }] },
      },
    ]

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    for (const testCase of cases) {
      mockSession = makeSession(a)
      const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', testCase.body))
      const rawText = await res.text()
      const parsed = JSON.parse(rawText) as ErrorBody
      expect({
        case: testCase.name,
        status: res.status,
        code: parsed.code,
        usableError: hasUsableError(parsed),
        leaksForeign: leaksTenantB(rawText),
      }).toEqual({
        case: testCase.name,
        status: UOM_ERROR_STATUS[testCase.code],
        code: testCase.code,
        usableError: true,
        leaksForeign: false,
      })
    }

    expect(await countersOf(a.tenantId)).toEqual(countersBeforeA)
    expect(await countersOf(b.tenantId)).toEqual(countersBeforeB)
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('refuses branch-scoped actors on POST /api/layaways and POST /api/layaways/[id]/complete with 403 and zero writes', async () => {
    const scopedUserId = await seedScopedManager(a)
    const scopedSession = makeSession(a, { id: scopedUserId, role: 'manager', isOwner: false })
    const cartonId = requireCartonMappingId(wA, 'W')

    const created = await postTwoCartonLayaway('16.800')
    expect(created.status).toBe(200)
    const layawayId = created.id

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)

    mockSession = scopedSession
    const scopedCreate = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount: '1.680',
      taxAmount: '0.000',
      items: [{
        itemId: wA.itemId,
        itemName: 'Scoped Attempt',
        quantity: '2',
        unitPrice: '8.400',
        itemUnitId: cartonId,
        unitVersion: 1,
      }],
    }))
    expect(scopedCreate.status).toBe(403)

    const scopedComplete = await complete(layawayId, scopedSession)
    expect(scopedComplete.status).toBe(403)

    mockSession = scopedSession
    const scopedList = await listLayaways(getRequest('http://localhost/api/layaways'))
    expect(scopedList.status).toBe(403)

    expect(await countersOf(a.tenantId)).toEqual(countersBeforeA)
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('refuses a corrupt layaway_items snapshot on completion with 400 UOM_SNAPSHOT_INVALID and zero writes', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    await seedCounter(a.tenantId, 'INV', BigInt(12))

    // PostgreSQL CHECK layaway_items_uom_snapshot_complete forbids partial NULL columns;
    // insert a complete snapshot whose base_quantity (47.000) conflicts with 2.000 * 24.000000000 (48.000).
    const corruptId = randomUUID()
    await pg.query(
      `INSERT INTO layaways (
         id, tenant_id, layaway_no, customer_id,
         subtotal, tax_amount, total, deposit_amount, paid_amount, balance_due,
         status, created_by
       ) VALUES ($1, $2, 'LAY-CORRUPT-1', $3, '16.800', '0.000', '16.800', '16.800', '16.800', '0.000', 'fully_paid', $4)`,
      [corruptId, a.tenantId, a.customerId, a.userId],
    )
    await pg.query(
      `INSERT INTO layaway_items (
         tenant_id, layaway_id, item_id, item_name,
         quantity, item_unit_id, unit_code, base_unit_code,
         conversion_factor, quantity_increment, unit_version, base_quantity,
         unit_price, tax_rate, tax_amount, total
       ) VALUES ($1, $2, $3, 'Corrupt Carton', '2.000', $4, 'carton', 'pcs', '24.000000000', '1.0000', 1, '47.000', '8.400', '0.00', '0.000', '16.800')`,
      [a.tenantId, corruptId, wA.itemId, cartonId],
    )

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)

    const res = await complete(corruptId)
    const body = (await res.json()) as ErrorBody
    expect({
      status: res.status,
      code: body.code,
      usableError: hasUsableError(body),
      layawayStatus: (await layawayOf(a.tenantId, corruptId)).status,
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_SNAPSHOT_INVALID,
      code: 'UOM_SNAPSHOT_INVALID',
      usableError: true,
      layawayStatus: 'fully_paid',
      counters: countersBeforeA,
    })

    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('voiding a completed 2-carton layaway invoice restores 48.000 base pcs (not 2.000) and nets sale GL entries to zero', async () => {
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const created = await postTwoCartonLayaway('1.680')
    expect(created.status).toBe(200)
    const layawayId = created.id
    await payRemaining(layawayId, '15.120')

    const completedRes = await complete(layawayId)
    expect(completedRes.status).toBe(200)
    const completedBody = (await completedRes.json()) as { sale: { id: string } }
    const saleId = completedBody.sale.id
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '24.000', reserved: '0.000' })

    mockSession = makeSession(a)
    const voidRes = await voidSale(
      jsonRequest(`http://localhost/api/sales/${saleId}`, 'PUT', { voidReason: 'Void completed layaway invoice' }),
      idParams(saleId),
    )
    expect(voidRes.status).toBe(200)
    expect((await saleOf(a.tenantId, saleId)).status).toBe('void')
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '72.000', reserved: '0.000' })

    const movements = await movementsOfSale(a.tenantId, saleId)
    const voidMovements = movements.filter((row) => row.reference_type === 'sale_void')
    expect(voidMovements).toHaveLength(1)
    expect(voidMovements[0]).toMatchObject({
      item_id: wA.itemId,
      type: 'in',
      quantity: '48.000',
      reference_type: 'sale_void',
      reference_id: saleId,
      warehouse_id: a.warehouseId,
      branch_id: a.branchId,
    })

    const saleGl = await glOfVoucher(a.tenantId, 'sale', saleId)
    expect(sumGl(saleGl, 'debit', ledgerA.advanceReceived)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.advanceReceived)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.income)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.income)).toBeCloseTo(16.8, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.cogs)).toBeCloseTo(12.0, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.cogs)).toBeCloseTo(12.0, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.stock)).toBeCloseTo(12.0, 3)
    expect(sumGl(saleGl, 'credit', ledgerA.stock)).toBeCloseTo(12.0, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.advanceReceived) - sumGl(saleGl, 'credit', ledgerA.advanceReceived)).toBeCloseTo(0, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.income) - sumGl(saleGl, 'credit', ledgerA.income)).toBeCloseTo(0, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.cogs) - sumGl(saleGl, 'credit', ledgerA.cogs)).toBeCloseTo(0, 3)
    expect(sumGl(saleGl, 'debit', ledgerA.stock) - sumGl(saleGl, 'credit', ledgerA.stock)).toBeCloseTo(0, 3)
    expect(sumGl(saleGl, 'debit') - sumGl(saleGl, 'credit')).toBeCloseTo(0, 3)

    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('guards serial-tracked items on POST /api/layaways (UOM_SERIAL_INVALID) and on completion after enabling tracking (UOM_SERIAL_COUNT_MISMATCH)', async () => {
    const serialA = await seedReferenceFixture(pg, a, 'S')
    const initialSerials = await serialsOf(a.tenantId, serialA.itemId)
    expect(initialSerials).toHaveLength(12)
    expect(initialSerials.every((row) => row.status === 'available')).toBe(true)
    expect(await stockOf(a, serialA.itemId)).toEqual({ current: '12.000', reserved: '0.000' })

    const beforeCreateA = await captureTenantSnapshot(pg, a.tenantId, SERIAL_SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SERIAL_SNAPSHOT_TABLES)
    const countersBeforeCreate = await countersOf(a.tenantId)

    mockSession = makeSession(a)
    const createSerialRes = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount: '1.200',
      taxAmount: '0.000',
      items: [{
        itemId: serialA.itemId,
        itemName: 'Fixture S Serial Item',
        quantity: '2',
        unitPrice: '6.000',
        itemUnitId: serialA.baseMappingId,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: '2.000',
      }],
    }))
    const createSerialBody = (await createSerialRes.json()) as ErrorBody
    expect({
      status: createSerialRes.status,
      code: createSerialBody.code,
      usableError: hasUsableError(createSerialBody),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_SERIAL_INVALID,
      code: 'UOM_SERIAL_INVALID',
      usableError: true,
      counters: countersBeforeCreate,
    })
    await expectUnchanged(pg, a.tenantId, beforeCreateA)
    await expectUnchanged(pg, b.tenantId, beforeB)

    // Create and fully pay while untracked, then flip tracking on before completion.
    await pg.query(
      'UPDATE items SET track_serial_numbers = false WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, serialA.itemId],
    )
    mockSession = makeSession(a)
    const acceptedRes = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount: '12.000',
      taxAmount: '0.000',
      items: [{
        itemId: serialA.itemId,
        itemName: 'Fixture S Serial Item',
        quantity: '2',
        unitPrice: '6.000',
        itemUnitId: serialA.baseMappingId,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: '2.000',
      }],
    }))
    expect(acceptedRes.status).toBe(200)
    const acceptedBody = (await acceptedRes.json()) as { id: string; status: string }
    expect(acceptedBody.status).toBe('fully_paid')

    await pg.query(
      'UPDATE items SET track_serial_numbers = true WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, serialA.itemId],
    )
    await seedCounter(a.tenantId, 'INV', BigInt(15))

    const beforeCompleteA = await captureTenantSnapshot(pg, a.tenantId, SERIAL_SNAPSHOT_TABLES)
    const countersBeforeComplete = await countersOf(a.tenantId)

    const completeSerialRes = await complete(acceptedBody.id)
    const completeSerialBody = (await completeSerialRes.json()) as ErrorBody
    const serialsAfter = await serialsOf(a.tenantId, serialA.itemId)

    expect({
      status: completeSerialRes.status,
      code: completeSerialBody.code,
      usableError: hasUsableError(completeSerialBody),
      stock: await stockOf(a, serialA.itemId),
      availableSerialsCount: serialsAfter.filter((row) => row.status === 'available').length,
      totalSerialsCount: serialsAfter.length,
      salesCount: await tableCount(pg, 'sales', a.tenantId),
      saleItemsCount: await tableCount(pg, 'sale_items', a.tenantId),
      movementsCount: await tableCount(pg, 'stock_movements', a.tenantId),
      counters: await countersOf(a.tenantId),
    }).toEqual({
      status: UOM_ERROR_STATUS.UOM_SERIAL_COUNT_MISMATCH,
      code: 'UOM_SERIAL_COUNT_MISMATCH',
      usableError: true,
      stock: { current: '12.000', reserved: '0.000' },
      availableSerialsCount: 12,
      totalSerialsCount: 12,
      salesCount: 0,
      saleItemsCount: 0,
      movementsCount: 0,
      counters: countersBeforeComplete,
    })

    await expectUnchanged(pg, a.tenantId, beforeCompleteA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('completes a paid 0.500 base-unit layaway after toggling requiresWholeQuantity from false to true', async () => {
    const fA = await seedReferenceFixture(pg, a, 'F')
    expect(await stockOf(a, fA.itemId)).toEqual({ current: '10.000', reserved: '0.000' })

    mockSession = makeSession(a)
    const createRes = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', {
      customerId: a.customerId,
      uomContractVersion: 1,
      depositAmount: '1.000',
      taxAmount: '0.000',
      items: [{
        itemId: fA.itemId,
        itemName: 'Fixture F Fractional Base',
        quantity: '0.500',
        unitPrice: '2.000',
        itemUnitId: fA.baseMappingId,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: '0.500',
      }],
    }))
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as { id: string; status: string; total: string }
    expect(created).toMatchObject({ status: 'fully_paid', total: '1.000' })

    await pg.query(
      'UPDATE items SET requires_whole_quantity = true WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, fA.itemId],
    )

    const completedRes = await complete(created.id)
    expect(completedRes.status).toBe(200)
    const completedBody = (await completedRes.json()) as {
      layaway: { id: string; status: string }
      sale: { id: string }
    }
    expect(completedBody.layaway).toMatchObject({ id: created.id, status: 'completed' })
    expect(await stockOf(a, fA.itemId)).toEqual({ current: '9.500', reserved: '0.000' })

    const [saleItem] = await saleItemsOf(a.tenantId, completedBody.sale.id)
    expect(saleItem).toMatchObject({
      quantity: '0.500',
      base_quantity: '0.500',
      line_cogs: '0.600',
    })
    const [movement] = await movementsOfSale(a.tenantId, completedBody.sale.id)
    expect(movement).toMatchObject({
      item_id: fA.itemId,
      type: 'out',
      quantity: '0.500',
      sale_item_id: saleItem.id,
    })
  })

  it('rejects excess precision on numeric money inputs (KWD) with 400, usable error and zero writes', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const baseLine = {
      itemId: wA.itemId,
      itemName: 'Fixture W Carton',
      quantity: '2',
      itemUnitId: cartonId,
      unitVersion: 1,
    }
    const cases: Array<{ name: string; body: Record<string, unknown> }> = [
      {
        name: 'numeric unitPrice 8.4000004',
        body: {
          customerId: a.customerId,
          uomContractVersion: 1,
          depositAmount: '1.680',
          taxAmount: '0.000',
          items: [{ ...baseLine, unitPrice: 8.4000004 }],
        },
      },
      {
        name: 'numeric depositAmount 1.6800004',
        body: {
          customerId: a.customerId,
          uomContractVersion: 1,
          depositAmount: 1.6800004,
          taxAmount: '0.000',
          items: [{ ...baseLine, unitPrice: '8.400' }],
        },
      },
      {
        name: 'numeric taxAmount 0.0000004',
        body: {
          customerId: a.customerId,
          uomContractVersion: 1,
          depositAmount: '1.680',
          taxAmount: 0.0000004,
          items: [{ ...baseLine, unitPrice: '8.400' }],
        },
      },
    ]

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    for (const testCase of cases) {
      mockSession = makeSession(a)
      const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', testCase.body))
      const rawText = await res.text()
      const parsed = JSON.parse(rawText) as ErrorBody
      expect({
        case: testCase.name,
        status: res.status,
        usableError: hasUsableError(parsed),
        leaksForeign: leaksTenantB(rawText),
      }).toEqual({
        case: testCase.name,
        status: 400,
        usableError: true,
        leaksForeign: false,
      })
    }

    expect(await countersOf(a.tenantId)).toEqual(countersBeforeA)
    expect(await countersOf(b.tenantId)).toEqual(countersBeforeB)
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('enforces plan.md section 4.3 validation precedence on non-catalogue bad refs and v1 missing itemUnitId', async () => {
    const cartonId = requireCartonMappingId(wA, 'W')
    const nonexistentUnitId = randomUUID()
    const cases: Array<{ name: string; code: keyof typeof UOM_ERROR_STATUS; body: Record<string, unknown> }> = [
      {
        name: 'unversioned non-catalogue line with nonexistent UUID itemUnitId',
        code: 'UOM_REFERENCE_INVALID',
        body: {
          customerId: a.customerId,
          depositAmount: '0.500',
          taxAmount: '0.000',
          items: [{
            itemId: null,
            itemName: 'Misc Non-Catalogue',
            quantity: '1',
            unitPrice: '5.000',
            itemUnitId: nonexistentUnitId,
          }],
        },
      },
      {
        name: 'v1 line 0 null unitVersion does not mask line 1 missing itemUnitId',
        code: 'UOM_UNIT_REQUIRED',
        body: {
          customerId: a.customerId,
          uomContractVersion: 1,
          depositAmount: '1.000',
          taxAmount: '0.000',
          items: [
            {
              itemId: wA.itemId,
              itemName: 'Line 0',
              quantity: '1.000',
              unitPrice: '8.400',
              itemUnitId: cartonId,
              unitVersion: null,
            },
            {
              itemId: wA.itemId,
              itemName: 'Line 1',
              quantity: '1.000',
              unitPrice: '0.350',
            },
          ],
        },
      },
    ]

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    for (const testCase of cases) {
      mockSession = makeSession(a)
      const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', testCase.body))
      const rawText = await res.text()
      const parsed = JSON.parse(rawText) as ErrorBody
      expect({
        case: testCase.name,
        status: res.status,
        code: parsed.code,
        usableError: hasUsableError(parsed),
        leaksForeign: leaksTenantB(rawText),
      }).toEqual({
        case: testCase.name,
        status: UOM_ERROR_STATUS[testCase.code],
        code: testCase.code,
        usableError: true,
        leaksForeign: false,
      })
    }

    expect(await countersOf(a.tenantId)).toEqual(countersBeforeA)
    expect(await countersOf(b.tenantId)).toEqual(countersBeforeB)
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('voiding a legacy completed sale with a negative quantity line skips the negative line and restores only the positive line (R1.2)', async () => {
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '10.000', '0.000')

    const insertedSale = await pg.query<{ id: string }>(
      `INSERT INTO sales (
         tenant_id, invoice_no, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount,
         status, is_return, created_by
       ) VALUES ($1, 'INV-NEG-VOID-1', $2, $3, '0.350', '0.000', '0.350', '0.350', 'completed', false, $4)
       RETURNING id`,
      [a.tenantId, a.warehouseId, a.branchId, a.userId],
    )
    const saleId = insertedSale.rows[0].id

    await pg.query(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name,
         quantity, unit_price, total,
         item_unit_id, base_quantity
       ) VALUES
         ($1, $2, $3, 'Legacy Positive Line', '2.000', '0.350', '0.700', NULL, NULL),
         ($1, $2, $3, 'Legacy Negative Line', '-1.000', '0.350', '-0.350', NULL, NULL)`,
      [a.tenantId, saleId, wA.itemId],
    )

    mockSession = makeSession(a)
    const voidRes = await voidSale(
      jsonRequest(`http://localhost/api/sales/${saleId}`, 'PUT', { voidReason: 'Void legacy sale with negative line' }),
      idParams(saleId),
    )
    expect(voidRes.status).toBe(200)
    expect((await saleOf(a.tenantId, saleId)).status).toBe('void')
    expect(await stockOf(a, wA.itemId)).toEqual({ current: '12.000', reserved: '0.000' })

    const voidMovements = (await movementsOfSale(a.tenantId, saleId))
      .filter((row) => row.reference_type === 'sale_void')
    expect(voidMovements).toHaveLength(1)
    expect(voidMovements[0]).toMatchObject({
      item_id: wA.itemId,
      type: 'in',
      quantity: '2.000',
      reference_type: 'sale_void',
      reference_id: saleId,
      warehouse_id: a.warehouseId,
      branch_id: a.branchId,
    })

    await expectUnchanged(pg, b.tenantId, beforeB)
  })

  it('preserves legacy explicit itemUnitId validation precedence over server-owned unitCode (R1.7)', async () => {
    const nonexistentUnitId = randomUUID()
    const nonexistentNonCatalogueUnitId = randomUUID()
    const cases: Array<{ name: string; code: 'UOM_REFERENCE_INVALID' | 'UOM_SNAPSHOT_INVALID'; body: Record<string, unknown> }> = [
      {
        name: 'unversioned line 0 unitCode with line 1 nonexistent UUID itemUnitId',
        code: 'UOM_REFERENCE_INVALID',
        body: {
          customerId: a.customerId,
          depositAmount: '0.100',
          taxAmount: '0.000',
          items: [
            {
              itemId: wA.itemId,
              itemName: 'Line 0',
              quantity: '1.000',
              unitPrice: '0.350',
              unitCode: 'pcs',
            },
            {
              itemId: wA.itemId,
              itemName: 'Line 1',
              quantity: '1.000',
              unitPrice: '0.350',
              itemUnitId: nonexistentUnitId,
            },
          ],
        },
      },
      {
        name: 'unversioned line 0 unitCode with line 1 valid tenantA itemUnitId',
        code: 'UOM_SNAPSHOT_INVALID',
        body: {
          customerId: a.customerId,
          depositAmount: '0.100',
          taxAmount: '0.000',
          items: [
            {
              itemId: wA.itemId,
              itemName: 'Line 0',
              quantity: '1.000',
              unitPrice: '0.350',
              unitCode: 'pcs',
            },
            {
              itemId: wA.itemId,
              itemName: 'Line 1',
              quantity: '1.000',
              unitPrice: '0.350',
              itemUnitId: wA.baseMappingId,
            },
          ],
        },
      },
      {
        name: 'unversioned line 0 unitCode with line 1 non-catalogue itemId null and nonexistent UUID itemUnitId',
        code: 'UOM_REFERENCE_INVALID',
        body: {
          customerId: a.customerId,
          depositAmount: '0.100',
          taxAmount: '0.000',
          items: [
            {
              itemId: wA.itemId,
              itemName: 'Line 0',
              quantity: '1.000',
              unitPrice: '0.350',
              unitCode: 'pcs',
            },
            {
              itemId: null,
              itemName: 'Line 1',
              quantity: '1.000',
              unitPrice: '0.350',
              itemUnitId: nonexistentNonCatalogueUnitId,
            },
          ],
        },
      },
    ]

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)
    const countersBeforeA = await countersOf(a.tenantId)
    const countersBeforeB = await countersOf(b.tenantId)

    for (const testCase of cases) {
      mockSession = makeSession(a)
      const res = await createLayaway(jsonRequest('http://localhost/api/layaways', 'POST', testCase.body))
      const rawText = await res.text()
      const parsed = JSON.parse(rawText) as ErrorBody
      expect({
        case: testCase.name,
        status: res.status,
        code: parsed.code,
        usableError: hasUsableError(parsed),
        leaksForeign: leaksTenantB(rawText),
      }).toEqual({
        case: testCase.name,
        status: 400,
        code: testCase.code,
        usableError: true,
        leaksForeign: false,
      })
    }

    expect(await countersOf(a.tenantId)).toEqual(countersBeforeA)
    expect(await countersOf(b.tenantId)).toEqual(countersBeforeB)
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
  })
})
