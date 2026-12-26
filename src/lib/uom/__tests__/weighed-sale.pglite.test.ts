/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2R (T080): a weighed item sold through the real
 * `POST /api/sales` handler on a migrated PGlite database, with the application
 * role set so the row security of the company applies to the handler.
 *
 * A weighed line is ONE commercial unit: the quantity is 1, the reading of the
 * scale is the measured quantity, and the charge is the exact rate of the
 * catalogue multiplied by the reading.
 *
 * - 0.350 kg (sold in kg at 2.400 KWD/kg) and 350 g (sold in g at 0.001 kg per
 *   gram) are the same sale: quantity 1, unit price 0.840, total 0.840, base
 *   quantity 0.350 kg, cost of the goods sold 0.420, 0.350 kg out of the stock;
 * - the exact rate survives storage: the pricing basis stays 2.400 KWD per kg,
 *   the factor of the gram is stored unrounded, and the displayed rate of the
 *   gram (0.002) is accepted while the total stays the exact 0.840;
 * - a total computed from a rate that was rounded too early (0.700), or a total
 *   that multiplied the weight twice (0.294), is refused (UOM_TOTAL_MISMATCH);
 * - a price the register does not allow to change is refused
 *   (403 RATE_CHANGE_NOT_ALLOWED);
 * - the scale of an item that is not weighed is refused (UOM_NOT_WEIGHABLE);
 * - a measurement that is missing, zero, negative, without its unit, or in a
 *   unit the item does not map, and a measured line whose commercial quantity is
 *   not 1, are refused (UOM_MEASUREMENT_INVALID);
 * - a refused sale writes nothing: no document number, no sale, no stock
 *   movement, no voucher.
 *
 * One company is seeded per test with a ledger that covers today and an open
 * shift. The database is one session: every statement is awaited before the
 * next one starts.
 */

import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { UOM_ERROR_STATUS, type UomErrorCode } from '@/lib/uom/errors'
import {
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'

type QueryArg = string | { text: string; values?: unknown[]; rowMode?: 'array' }

interface PoolClientLike {
  query(queryOrText: QueryArg, values?: unknown[]): Promise<unknown>
  release(): void
}

interface PoolLike {
  connect(): Promise<PoolClientLike>
  query(queryOrText: QueryArg, values?: unknown[]): Promise<unknown>
}

let mockPool: PoolLike | null = null
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => mockPool,
  getSharedPool: () => mockPool,
  closeSharedPool: async () => {},
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserIdRequired: jest.fn(async (session: CompanySession) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))

import { POST as createSale } from '@/app/api/sales/route'

jest.setTimeout(300000)

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type LedgerAccount = 'receivable' | 'income' | 'cash' | 'card' | 'stock' | 'cogs' | 'tax' | 'payable' | 'advance' | 'expense'

const LEDGER_DEFINITIONS: ReadonlyArray<{
  key: LedgerAccount
  name: string
  number: string
  rootType: string
  accountType: string
}> = [
  { key: 'receivable', name: 'Accounts Receivable', number: '1100', rootType: 'asset', accountType: 'receivable' },
  { key: 'income', name: 'Sales Revenue', number: '4100', rootType: 'income', accountType: 'income_account' },
  { key: 'cash', name: 'Cash', number: '1200', rootType: 'asset', accountType: 'cash' },
  { key: 'card', name: 'Card Bank', number: '1210', rootType: 'asset', accountType: 'bank' },
  { key: 'stock', name: 'Stock', number: '1400', rootType: 'asset', accountType: 'stock' },
  { key: 'cogs', name: 'Cost of Goods Sold', number: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
  { key: 'tax', name: 'Sales Tax Payable', number: '2110', rootType: 'liability', accountType: 'tax' },
  { key: 'payable', name: 'Accounts Payable', number: '2100', rootType: 'liability', accountType: 'payable' },
  { key: 'advance', name: 'Customer Advances', number: '2300', rootType: 'liability', accountType: 'current_liability' },
  { key: 'expense', name: 'General Expenses', number: '5200', rootType: 'expense', accountType: 'expense_account' },
]

interface LedgerFixture {
  accounts: Record<LedgerAccount, string>
}

/** The tables a refused sale must leave exactly as it found them. */
const GUARDED_TABLES = ['warehouse_stock', 'item_units', 'units_of_measure'] as const

/** The tables a sale writes, in the order `readWrittenCounts()` counts them. */
const WRITTEN_TABLES = [
  'sales', 'sale_items', 'payments', 'stock_movements', 'gl_entries', 'serial_number_movements', 'idempotency_keys',
] as const

interface RefusalBody {
  code?: string
  error?: string
  raw?: string
}

interface SaleItemRow {
  id: string
  sale_id: string
  item_id: string | null
  quantity: string
  unit_price: string
  total: string
  line_cogs: string | null
  item_unit_id: string | null
  unit_code: string | null
  conversion_factor: string | null
  unit_version: number | null
  base_quantity: string | null
  pricing_base_amount: string | null
  measured_quantity: string | null
  measurement_unit_code: string | null
}

interface StockMovementRow {
  item_id: string
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  sale_item_id: string | null
}

interface GlEntryRow {
  account_id: string
  debit: string
  credit: string
  voucher_type: string
  voucher_id: string
}

let pglite: PGlite
let previousAppRole: string | undefined
let tenant: UomTenantFixture
let m: ReferenceFixture
let ledger: LedgerFixture
let shiftId: string
let caseSeq = 0

function makeSession(company: UomTenantFixture): CompanySession {
  return {
    user: {
      id: company.userId,
      accountId: null,
      email: company.slug + '-owner@example.test',
      name: 'Owner',
      role: 'owner',
      tenantId: company.tenantId,
      tenantSlug: company.slug,
      tenantName: company.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

async function seedLedger(): Promise<LedgerFixture> {
  const fiscalYearId = randomUUID()
  // The year covers today: a voucher of the sale is posted inside it.
  await pglite.query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenant.tenantId],
  )
  const accounts = {} as Record<LedgerAccount, string>
  for (const definition of LEDGER_DEFINITIONS) {
    const accountId = randomUUID()
    await pglite.query(
      `INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, currency)
       VALUES ($1, $2, $3, $4, $5, $6, 'KWD')`,
      [accountId, tenant.tenantId, definition.name, definition.number, definition.rootType, definition.accountType],
    )
    accounts[definition.key] = accountId
  }
  await pglite.query(
    `INSERT INTO accounting_settings (
       tenant_id, default_receivable_account_id, default_payable_account_id, default_income_account_id,
       default_expense_account_id, default_cash_account_id, default_bank_account_id, default_tax_account_id,
       default_cogs_account_id, default_stock_account_id, default_advance_received_account_id,
       current_fiscal_year_id, auto_post_sales
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
    [
      tenant.tenantId, accounts.receivable, accounts.payable, accounts.income, accounts.expense,
      accounts.cash, accounts.card, accounts.tax, accounts.cogs, accounts.stock, accounts.advance, fiscalYearId,
    ],
  )
  await pglite.query(
    `INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
     VALUES ($1, 'Cash', 'cash', 'cash', $2, true, 1), ($1, 'Card', 'bank', 'card', $3, true, 2)`,
    [tenant.tenantId, accounts.cash, accounts.card],
  )
  return { accounts }
}

/** A register and an open shift of the owner on it; by default the price and the discount may change. */
async function seedOpenShift(rules: { allowRateChange?: boolean } = {}): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
       allow_rate_change, allow_discount_change, max_discount_percent)
     VALUES ($1, $2, 'Register', $3, $4, 'active', $5, true, '100')`,
    [profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId, rules.allowRateChange ?? true],
  )
  await pglite.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, profileId, tenant.userId],
  )
  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
    [openingEntryId, tenant.tenantId, 'OPEN-' + openingEntryId.slice(0, 8), profileId, tenant.userId,
      tenant.warehouseId, tenant.branchId],
  )
  await pglite.query(
    `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
     VALUES ($1, $2, 'cash', '100.000')`,
    [tenant.tenantId, openingEntryId],
  )
  return openingEntryId
}

/** The gram of the M fixture: 0.001 kg per gram, without a price of its own. */
async function seedGramMapping(itemId: string): Promise<string> {
  const gram = await pglite.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'g', 'Gram', 'Gram (ar)') RETURNING id`,
    [tenant.tenantId],
  )
  const mapping = await pglite.query<{ id: string }>(
    `INSERT INTO item_units (
       tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
       is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version
     ) VALUES ($1, $2, $3, 0.001, 0.0010, false, true, true, true, false, false, true, 1)
     RETURNING id`,
    [tenant.tenantId, itemId, gram.rows[0].id],
  )
  return mapping.rows[0].id
}

function kilogramMapping(): string {
  // The kilogram is the base unit of the M fixture.
  return m.baseMappingId
}

/** A weighed line of the M fixture: ONE commercial unit at the charge of the reading, 0.840. */
function weighedLine(
  itemUnitId: string,
  measuredQuantity: string,
  measurementUnitCode: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    itemId: m.itemId,
    name: 'Fixture M',
    itemUnitId,
    unitVersion: 1,
    quantity: '1',
    unitPrice: '0.840',
    total: '0.840',
    measuredQuantity,
    measurementUnitCode,
    ...fields,
  }
}

function saleBody(line: Record<string, unknown>, totals: { subtotal: string; total: string }): Record<string, unknown> {
  return {
    uomContractVersion: 1,
    warehouseId: tenant.warehouseId,
    posOpeningEntryId: shiftId,
    cartItems: [line],
    subtotal: totals.subtotal,
    discount: '0',
    tax: '0',
    total: totals.total,
    payments: [{ method: 'cash', amount: totals.total }],
  }
}

function saleRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function queryRows<Row>(text: string, values: unknown[] = []): Promise<Row[]> {
  return (await pglite.query<Row>(text, values)).rows
}

function readSaleItems(): Promise<SaleItemRow[]> {
  return queryRows<SaleItemRow>(
    `SELECT id, sale_id, item_id, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total,
       line_cogs::text AS line_cogs, item_unit_id, unit_code, conversion_factor::text AS conversion_factor,
       unit_version, base_quantity::text AS base_quantity, pricing_base_amount::text AS pricing_base_amount,
       measured_quantity::text AS measured_quantity, measurement_unit_code
     FROM sale_items WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

function readStockMovements(): Promise<StockMovementRow[]> {
  return queryRows<StockMovementRow>(
    `SELECT item_id, type::text AS type, quantity::text AS quantity, reference_type, reference_id, sale_item_id
     FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

async function readStock(itemId: string): Promise<string | null> {
  const rows = await queryRows<{ current_stock: string }>(
    `SELECT current_stock::text AS current_stock FROM warehouse_stock
     WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3`,
    [tenant.tenantId, itemId, tenant.warehouseId],
  )
  return rows[0]?.current_stock ?? null
}

async function readCounters(): Promise<string[]> {
  const rows = await queryRows<{ series: string; last_value: string }>(
    'SELECT series, last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 ORDER BY series',
    [tenant.tenantId],
  )
  return rows.map(row => row.series + ':' + row.last_value)
}

async function readWrittenCounts(): Promise<number[]> {
  const counts: number[] = []
  for (const table of WRITTEN_TABLES) counts.push(await tableCount(pglite, table, tenant.tenantId))
  return counts
}

/** Reads the body of an answer, as JSON when it is JSON and as its text otherwise. */
async function readBody(response: Response): Promise<RefusalBody> {
  const text = await response.text()
  try {
    return JSON.parse(text) as RefusalBody
  } catch {
    return { raw: text.slice(0, 300) }
  }
}

async function expectUomRefusal(response: Response, code: UomErrorCode): Promise<void> {
  const body = await readBody(response)
  expect({ status: response.status, body }).toEqual({
    status: UOM_ERROR_STATUS[code],
    body: { code, error: expect.any(String) },
  })
}

/** Nothing is written for a refused sale: no document number, no row, and the stock and the units are as they were. */
async function expectRefusedAndUntouched(send: () => Promise<Response>, code: UomErrorCode): Promise<void> {
  const guarded = await captureTenantSnapshot(pglite, tenant.tenantId, GUARDED_TABLES)
  const written = await readWrittenCounts()
  const counters = await readCounters()
  await expectUomRefusal(await send(), code)
  expect(await readWrittenCounts()).toEqual(written)
  expect(await readCounters()).toEqual(counters)
  await expectUnchanged(pglite, tenant.tenantId, guarded)
}

async function expectSaleCreated(response: Response, invoiceNo = 'INV-000001'): Promise<string> {
  const text = await response.text()
  if (response.status !== 200) throw new Error('POST /api/sales answered ' + response.status + ': ' + text.slice(0, 400))
  const body = JSON.parse(text) as { id?: string; invoiceNo?: string }
  expect(body.invoiceNo).toBe(invoiceNo)
  expect(body.id).toMatch(UUID_PATTERN)
  return body.id as string
}

/** A money amount in thousandths of the dinar, as an integer. */
function toMinor(text: string): number {
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const minor = Number(whole) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return negative ? -minor : minor
}

function fromMinor(minor: number): string {
  const absolute = Math.abs(minor)
  return (minor < 0 ? '-' : '') + Math.floor(absolute / 1000) + '.' + String(absolute % 1000).padStart(3, '0')
}

/** What was debited and credited on one account of the fixture, as decimal text. */
async function readAccountSides(account: LedgerAccount): Promise<{ debit: string; credit: string }> {
  let debit = 0
  let credit = 0
  const entries = await queryRows<GlEntryRow>(
    `SELECT account_id, debit::text AS debit, credit::text AS credit, voucher_type, voucher_id
     FROM gl_entries WHERE tenant_id = $1 AND account_id = $2 ORDER BY id`,
    [tenant.tenantId, ledger.accounts[account]],
  )
  for (const entry of entries) {
    debit += toMinor(entry.debit)
    credit += toMinor(entry.credit)
  }
  return { debit: fromMinor(debit), credit: fromMinor(credit) }
}

beforeAll(async () => {
  previousAppRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pglite = await createMigratedPglite()
  const base = pgliteAsPool(pglite)
  mockPool = {
    connect: () => base.connect(),
    query: async (queryOrText, values) => (await base.connect()).query(queryOrText, values),
  }
}, 240_000)

beforeEach(async () => {
  caseSeq += 1
  jest.clearAllMocks()
  mockSession = null
  // M: a weighable item, sold in kg at 2.400 KWD/kg, costing 1.200 KWD/kg, 5 kg on the shelf.
  tenant = await createUomTenant(pglite, 'uom-wgh-a-' + caseSeq)
  m = await seedReferenceFixture(pglite, tenant, 'M')
  ledger = await seedLedger()
  shiftId = await seedOpenShift()
  mockSession = makeSession(tenant)
})

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  mockPool = null
  mockSession = null
  if (pglite) await pglite.close()
})

describe('a weighed item sold by its reading through POST /api/sales (018 T080)', () => {
  it('charges 0.350 kg and 350 g alike: one commercial unit at 0.840, and 0.350 kg leaves the stock (T080)', async () => {
    const gramMapping = await seedGramMapping(m.itemId)
    const charge = { subtotal: '0.840', total: '0.840' }

    const kilogram = await createSale(saleRequest(saleBody(
      weighedLine(kilogramMapping(), '0.350', 'kg', { conversionFactor: '1', baseQuantity: '0.350' }),
      charge,
    )))
    const kilogramSaleId = await expectSaleCreated(kilogram, 'INV-000001')
    const gram = await createSale(saleRequest(saleBody(
      weighedLine(gramMapping, '350', 'g', { conversionFactor: '0.001', baseQuantity: '0.350' }),
      charge,
    )))
    const gramSaleId = await expectSaleCreated(gram, 'INV-000002')

    // The same money and the same goods, whichever unit the scale spoke.
    const saleItems = await readSaleItems()
    expect(saleItems).toHaveLength(2)
    const sameLine = {
      item_id: m.itemId,
      quantity: '1.000',
      unit_price: '0.840',
      total: '0.840',
      line_cogs: '0.420',
      base_quantity: '0.350',
      unit_version: 1,
      pricing_base_amount: '2.400',
    }
    expect(saleItems.find(row => row.sale_id === kilogramSaleId)).toMatchObject({
      ...sameLine,
      item_unit_id: kilogramMapping(),
      unit_code: 'kg',
      conversion_factor: '1.000000000',
      measured_quantity: '0.3500',
      measurement_unit_code: 'kg',
    })
    expect(saleItems.find(row => row.sale_id === gramSaleId)).toMatchObject({
      ...sameLine,
      item_unit_id: gramMapping,
      unit_code: 'g',
      conversion_factor: '0.001000000',
      measured_quantity: '350.0000',
      measurement_unit_code: 'g',
    })

    // 5.000 kg - 0.350 kg - 0.350 kg: the weight is deducted once per sale.
    expect(await readStock(m.itemId)).toBe('4.300')
    const movements = await readStockMovements()
    expect(movements.map(movement => movement.quantity).sort()).toEqual(['0.350', '0.350'])
    for (const movement of movements) {
      expect(movement).toMatchObject({ item_id: m.itemId, type: 'out', reference_type: 'sale' })
      const ownLine = saleItems.find(row => row.sale_id === movement.reference_id)
      expect(movement.sale_item_id).toBe(ownLine?.id)
    }

    // The ledger carries the revenue and the cost of both sales.
    expect(await readAccountSides('income')).toEqual({ debit: '0.000', credit: '1.680' })
    expect(await readAccountSides('cogs')).toEqual({ debit: '0.840', credit: '0.000' })
    expect(await readAccountSides('stock')).toEqual({ debit: '0.000', credit: '0.840' })
    expect(await readCounters()).toEqual(['INV:2'])
  })

  it('keeps the exact rate of the gram under its displayed price (T080)', async () => {
    const gramMapping = await seedGramMapping(m.itemId)

    // 2.400 KWD/kg is 0.0024 KWD per gram: the screen shows 0.002, and 350 g still total 0.840.
    const response = await createSale(saleRequest(saleBody(
      weighedLine(gramMapping, '350', 'g', { unitPrice: '0.002', total: '0.840' }),
      { subtotal: '0.840', total: '0.840' },
    )))
    await expectSaleCreated(response)

    // The basis is stored unrounded: nothing of 0.0024 is lost on the way to the columns.
    expect(await readSaleItems()).toEqual([expect.objectContaining({
      item_unit_id: gramMapping,
      unit_code: 'g',
      conversion_factor: '0.001000000',
      unit_version: 1,
      base_quantity: '0.350',
      pricing_base_amount: '2.400',
      measured_quantity: '350.0000',
      measurement_unit_code: 'g',
      quantity: '1.000',
      unit_price: '0.840',
      total: '0.840',
      line_cogs: '0.420',
    })])
    expect(await readStock(m.itemId)).toBe('4.650')
    expect((await readStockMovements()).map(movement => movement.quantity)).toEqual(['0.350'])
    expect(await readAccountSides('income')).toEqual({ debit: '0.000', credit: '0.840' })
  })

  it('refuses the total of a rate that was rounded too early (UOM_TOTAL_MISMATCH)', async () => {
    const gramMapping = await seedGramMapping(m.itemId)

    // 0.350 kg at 2.400 is 0.840, never 0.700.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        weighedLine(kilogramMapping(), '0.350', 'kg', { total: '0.700' }),
        { subtotal: '0.700', total: '0.700' },
      ))),
      'UOM_TOTAL_MISMATCH',
    )

    // The displayed 0.002 a gram times 350 is 0.700 on a screen that rounds first.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        weighedLine(gramMapping, '350', 'g', { unitPrice: '0.002', total: '0.700' }),
        { subtotal: '0.700', total: '0.700' },
      ))),
      'UOM_TOTAL_MISMATCH',
    )

    expect(await readStock(m.itemId)).toBe('5.000')
    expect(await readSaleItems()).toEqual([])
  })

  it('refuses a total that multiplied the weight twice (UOM_TOTAL_MISMATCH)', async () => {
    // 0.840 is already the charge of 0.350 kg: 0.840 x 0.350 = 0.294 charges the weight again.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        weighedLine(kilogramMapping(), '0.350', 'kg', { total: '0.294' }),
        { subtotal: '0.294', total: '0.294' },
      ))),
      'UOM_TOTAL_MISMATCH',
    )
    expect(await readStock(m.itemId)).toBe('5.000')
  })

  it('refuses a price change at a register that does not allow it (403 RATE_CHANGE_NOT_ALLOWED)', async () => {
    shiftId = await seedOpenShift({ allowRateChange: false })

    // 0.700 for 0.350 kg is not the price of the catalogue, inside and outside the request.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        weighedLine(kilogramMapping(), '0.350', 'kg', { unitPrice: '0.700', total: '0.700' }),
        { subtotal: '0.700', total: '0.700' },
      ))),
      'RATE_CHANGE_NOT_ALLOWED',
    )
    expect(await readStock(m.itemId)).toBe('5.000')
  })

  it('refuses the scale on an item that is not weighed (UOM_NOT_WEIGHABLE)', async () => {
    // W: a piece of a stock item that is sold by the piece; it has no weight.
    const piece = await seedReferenceFixture(pglite, tenant, 'W')
    const measuredPiece = {
      itemId: piece.itemId,
      name: 'Fixture W',
      itemUnitId: piece.baseMappingId,
      unitVersion: 1,
      quantity: '1',
      unitPrice: '0.350',
      total: '0.350',
      measuredQuantity: '0.350',
      measurementUnitCode: 'kg',
    }
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(measuredPiece, { subtotal: '0.350', total: '0.350' }))),
      'UOM_NOT_WEIGHABLE',
    )
  })

  it('refuses a measurement that is missing, zero, negative, without its unit, or in an unmapped unit (UOM_MEASUREMENT_INVALID)', async () => {
    const kilogram = kilogramMapping()
    const charge = { subtotal: '0.840', total: '0.840' }
    const send = (line: Record<string, unknown>) => () => createSale(saleRequest(saleBody(line, charge)))

    // A weighed item of the v1 contract is sold by a reading: a line without one has no quantity.
    await expectRefusedAndUntouched(send({
      itemId: m.itemId, name: 'Fixture M', itemUnitId: kilogram, unitVersion: 1, quantity: '1', unitPrice: '0.840', total: '0.840',
    }), 'UOM_MEASUREMENT_INVALID')
    await expectRefusedAndUntouched(send(weighedLine(kilogram, '0', 'kg')), 'UOM_MEASUREMENT_INVALID')
    await expectRefusedAndUntouched(send(weighedLine(kilogram, '-1', 'kg')), 'UOM_MEASUREMENT_INVALID')
    // The unit of the scale without a reading.
    await expectRefusedAndUntouched(send(weighedLine(kilogram, '0.350', 'kg', { measuredQuantity: undefined })), 'UOM_MEASUREMENT_INVALID')
    // A unit the item has no mapping for.
    await expectRefusedAndUntouched(send(weighedLine(kilogram, '350', 'lb')), 'UOM_MEASUREMENT_INVALID')

    expect(await readStock(m.itemId)).toBe('5.000')
    expect(await readSaleItems()).toEqual([])
  })

  it('refuses a measured line whose commercial quantity is not one (UOM_MEASUREMENT_INVALID)', async () => {
    // A weighed line is one commercial unit: two of them cannot share one reading.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        weighedLine(kilogramMapping(), '0.350', 'kg', { quantity: '2', total: '1.680' }),
        { subtotal: '1.680', total: '1.680' },
      ))),
      'UOM_MEASUREMENT_INVALID',
    )
    expect(await readStock(m.itemId)).toBe('5.000')
  })
})
