/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2R (T079, the sale side): the serial numbers of a unit-aware
 * sale through the real `POST /api/sales` handler, on a migrated PGlite
 * database, with the application role set so the row security of the company
 * applies to the handler.
 *
 * A carton of twelve devices is ONE commercial line and TWELVE physical
 * devices: every device is a serial number the line names, and the sale sells
 * each of them once.
 *
 * - a carton sold with its twelve serial numbers sells the twelve, writes one
 *   serial movement per device and takes twelve devices out of the stock (T079);
 * - a number of serial numbers that differs from the physical quantity is
 *   refused (UOM_SERIAL_COUNT_MISMATCH);
 * - a serial named twice, in one line or on two lines, and a serial that cannot
 *   be sold (already sold, of another item, in another stock location, of
 *   another company) are refused (UOM_SERIAL_INVALID);
 * - a quantity that is not a whole number of devices of a serialised item is
 *   refused before any serial is read (UOM_QTY_NOT_DIVISIBLE);
 * - a refused sale writes nothing: no document number, no sale, no stock
 *   movement, no serial movement, and every serial keeps its status.
 *
 * SCOPE: T079 covers the sale side only in this suite. The return side of T079
 * (the serial numbers a return puts back, and its refusals) is deferred to
 * Phase 8 by the owner decision recorded under T096, and is not exercised here.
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
  createLegacyItem,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  setStock,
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
const GUARDED_TABLES = ['warehouse_stock', 'item_units', 'units_of_measure', 'item_serial_numbers'] as const

/** The tables a sale writes, in the order `readWrittenCounts()` counts them. */
const WRITTEN_TABLES = [
  'sales', 'sale_items', 'payments', 'stock_movements', 'gl_entries', 'serial_number_movements', 'idempotency_keys',
] as const

interface RefusalBody {
  code?: string
  error?: string
  raw?: string
}

interface SerialRow {
  id: string
  serial_number: string
  status: string
  warehouse_id: string | null
  item_id: string
}

interface SerialMovementRow {
  serial_number_id: string
  from_status: string | null
  to_status: string
  from_warehouse_id: string | null
  to_warehouse_id: string | null
  reference_type: string | null
  reference_id: string | null
  changed_by: string | null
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
  serial_number_ids: string[] | null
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
let s: ReferenceFixture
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

/** A register that allows the price and the discount to change, and an open shift of the owner on it. */
async function seedOpenShift(): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
       allow_rate_change, allow_discount_change, max_discount_percent)
     VALUES ($1, $2, 'Register', $3, $4, 'active', true, true, '100')`,
    [profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId],
  )
  await pglite.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, profileId, tenant.userId],
  )
  await pglite.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
    [openingEntryId, tenant.tenantId, 'OPEN-' + caseSeq, profileId, tenant.userId, tenant.warehouseId, tenant.branchId],
  )
  await pglite.query(
    `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
     VALUES ($1, $2, 'cash', '100.000')`,
    [tenant.tenantId, openingEntryId],
  )
  return openingEntryId
}

/** One more available serial number of an item, in a stock location of the company. */
async function insertSerial(itemId: string, serialNumber: string, warehouseId = tenant.warehouseId): Promise<string> {
  const result = await pglite.query<{ id: string }>(
    `INSERT INTO item_serial_numbers (tenant_id, item_id, warehouse_id, serial_number)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [tenant.tenantId, itemId, warehouseId, serialNumber],
  )
  return result.rows[0].id
}

/** The carton mapping of the S fixture: twelve devices at the explicit price of 120.000. */
function cartonMapping(): string {
  if (!s.cartonMappingId) throw new Error('The S fixture has no carton mapping')
  return s.cartonMappingId
}

/** A v1 cart line: the unit is named by its mapping and the money is exact decimal text. */
function unitLine(fields: Record<string, unknown>): Record<string, unknown> {
  return { itemId: s.itemId, name: 'Fixture S', itemUnitId: cartonMapping(), unitVersion: 1, ...fields }
}

/** One carton of twelve devices: the commercial quantity is 1, the serials are the devices. */
function cartonOf(serialNumberIds: string[]): Record<string, unknown> {
  return unitLine({
    quantity: '1', unitPrice: '120.000', total: '120.000',
    conversionFactor: '12', baseQuantity: '12', serialNumberIds,
  })
}

function saleBody(
  lines: Record<string, unknown>[],
  totals: { subtotal: string; total: string },
): Record<string, unknown> {
  return {
    uomContractVersion: 1,
    warehouseId: tenant.warehouseId,
    posOpeningEntryId: shiftId,
    cartItems: lines,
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

function readSerials(itemId = s.itemId): Promise<SerialRow[]> {
  return queryRows<SerialRow>(
    `SELECT id, item_id, serial_number, status::text AS status, warehouse_id
     FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 ORDER BY serial_number`,
    [tenant.tenantId, itemId],
  )
}

function readSerialMovements(): Promise<SerialMovementRow[]> {
  return queryRows<SerialMovementRow>(
    `SELECT serial_number_id, from_status::text AS from_status, to_status::text AS to_status, from_warehouse_id,
       to_warehouse_id, reference_type, reference_id, changed_by
     FROM serial_number_movements WHERE tenant_id = $1 ORDER BY serial_number_id`,
    [tenant.tenantId],
  )
}

function readSaleItems(): Promise<SaleItemRow[]> {
  return queryRows<SaleItemRow>(
    `SELECT id, sale_id, item_id, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total,
       line_cogs::text AS line_cogs, item_unit_id, unit_code, conversion_factor::text AS conversion_factor,
       unit_version, base_quantity::text AS base_quantity, serial_number_ids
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

/** Nothing is written for a refused sale: no document number, no row, and the stock, the units and the serials are as they were. */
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
  // S: a serialised item of twelve devices on the shelf, each with its serial number.
  tenant = await createUomTenant(pglite, 'uom-ser-a-' + caseSeq)
  s = await seedReferenceFixture(pglite, tenant, 'S')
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

describe('serialised devices sold in a selected unit through POST /api/sales (018 T079, sale side)', () => {
  it('sells a carton of twelve devices with the twelve serials it names, once each (T079)', async () => {
    expect(s.serialIds).toHaveLength(12)
    expect((await readSerials()).map(row => row.status)).toEqual(s.serialIds.map(() => 'available'))
    // The serials are named in the order of the shelf, not the order of their ids.
    const named = [...s.serialIds].reverse()

    const response = await createSale(saleRequest(saleBody([cartonOf(named)], { subtotal: '120.000', total: '120.000' })))
    const saleId = await expectSaleCreated(response)

    // Every device is sold, and no other serial is touched.
    const serials = await readSerials()
    expect(serials).toHaveLength(12)
    expect(serials.filter(row => row.status === 'sold')).toHaveLength(12)
    expect([...serials.map(row => row.id)].sort()).toEqual([...s.serialIds].sort())

    // One movement per device, from the shelf to the sale.
    const movements = await readSerialMovements()
    expect(movements).toHaveLength(12)
    expect([...movements.map(movement => movement.serial_number_id)].sort()).toEqual([...s.serialIds].sort())
    for (const movement of movements) {
      expect(movement).toEqual({
        serial_number_id: expect.any(String),
        from_status: 'available',
        to_status: 'sold',
        from_warehouse_id: tenant.warehouseId,
        to_warehouse_id: tenant.warehouseId,
        reference_type: 'sale',
        reference_id: saleId,
        changed_by: tenant.userId,
      })
    }

    // Twelve devices leave the stock: 12 - 12 = 0.
    expect(await readStock(s.itemId)).toBe('0.000')

    // ONE commercial line of ONE carton, whose cost is the cost of its twelve devices.
    const saleItems = await readSaleItems()
    expect(saleItems).toHaveLength(1)
    expect(saleItems[0]).toMatchObject({
      sale_id: saleId,
      item_id: s.itemId,
      item_unit_id: cartonMapping(),
      unit_code: 'carton',
      conversion_factor: '12.000000000',
      unit_version: 1,
      base_quantity: '12.000',
      quantity: '1.000',
      unit_price: '120.000',
      total: '120.000',
      line_cogs: '72.000',
    })
    expect([...(saleItems[0]?.serial_number_ids ?? [])].sort()).toEqual([...s.serialIds].sort())

    // The stock movement of the line keeps the line of the sale.
    const stockMovements = await readStockMovements()
    expect(stockMovements).toHaveLength(1)
    expect(stockMovements[0]).toMatchObject({
      item_id: s.itemId,
      type: 'out',
      quantity: '12.000',
      reference_type: 'sale',
      reference_id: saleId,
      sale_item_id: saleItems[0]?.id,
    })

    // The cost of the goods sold of the voucher is the cost of the line.
    expect(await readAccountSides('cogs')).toEqual({ debit: '72.000', credit: '0.000' })
    expect(await readAccountSides('stock')).toEqual({ debit: '0.000', credit: '72.000' })
    expect(await readAccountSides('income')).toEqual({ debit: '0.000', credit: '120.000' })
    expect(await readCounters()).toEqual(['INV:1'])
  })

  it('refuses a carton of twelve devices named with eleven serials and writes nothing (UOM_SERIAL_COUNT_MISMATCH)', async () => {
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf(s.serialIds.slice(0, 11))], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_COUNT_MISMATCH',
    )
    expect((await readSerials()).map(row => row.status)).toEqual(s.serialIds.map(() => 'available'))
    expect(await readStock(s.itemId)).toBe('12.000')
  })

  it('refuses a serial named twice, in one line and on two lines, and writes nothing (UOM_SERIAL_INVALID)', async () => {
    // Twelve names for twelve devices, but one device is named twice.
    const repeatedInOneLine = [...s.serialIds.slice(0, 11), s.serialIds[0]]
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf(repeatedInOneLine)], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_INVALID',
    )

    // Two cartons on a shelf of thirty devices: the second carton names a device of the first.
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, s.itemId, '30.000')
    const extraSerials: string[] = []
    for (let index = 13; index <= 24; index += 1) {
      extraSerials.push(await insertSerial(s.itemId, 'S-' + String(index).padStart(2, '0')))
    }
    const secondCarton = { ...cartonOf([s.serialIds[0], ...extraSerials.slice(0, 11)]) }
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        [cartonOf(s.serialIds), secondCarton],
        { subtotal: '240.000', total: '240.000' },
      ))),
      'UOM_SERIAL_INVALID',
    )
    expect((await readSerials()).filter(row => row.status === 'sold')).toEqual([])
    expect(await readSerialMovements()).toEqual([])
    expect(await readStock(s.itemId)).toBe('30.000')
  })

  it('refuses a serial that is sold, of another item, in another stock location or of another company (UOM_SERIAL_INVALID)', async () => {
    const eleven = s.serialIds.slice(0, 11)

    // A device that was sold before.
    await pglite.query('UPDATE item_serial_numbers SET status = $1 WHERE id = $2', ['sold', s.serialIds[11]])
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf(s.serialIds)], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_INVALID',
    )

    // A serial number of another item of the company, on the same shelf.
    const otherItem = await createLegacyItem(pglite, tenant.tenantId, {
      name: 'Other device', sku: 'S-OTHER', unit: 'pcs', sellingPrice: '6.000', costPrice: '6.000', trackSerialNumbers: true,
    })
    const otherItemSerial = await insertSerial(otherItem, 'OTHER-1')
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf([...eleven, otherItemSerial])], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_INVALID',
    )

    // A device of the item that lies in another stock location.
    const otherWarehouse = await pglite.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, tenant.branchId],
    )
    const elsewhere = await insertSerial(s.itemId, 'S-ELSEWHERE', otherWarehouse.rows[0].id)
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf([...eleven, elsewhere])], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_INVALID',
    )

    // A device of another company.
    const other = await createUomTenant(pglite, 'uom-ser-b-' + caseSeq)
    const otherS = await seedReferenceFixture(pglite, other, 'S')
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonOf([...eleven, otherS.serialIds[0]])], { subtotal: '120.000', total: '120.000' }))),
      'UOM_SERIAL_INVALID',
    )

    // Nothing was sold anywhere.
    expect((await readSerials()).filter(row => row.status === 'sold')).toHaveLength(1)
    expect(await readSerialMovements()).toEqual([])
    expect(await readStock(s.itemId)).toBe('12.000')
    expect(await readStockMovements()).toEqual([])
  })

  it('refuses half a pack of five devices, a fraction of a device, before any serial is read (UOM_QTY_NOT_DIVISIBLE)', async () => {
    // A pack of five devices may be sold in tenths of a pack.
    const pack = await pglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'pack5', 'Pack of five', 'Pack of five (ar)') RETURNING id`,
      [tenant.tenantId],
    )
    const packMapping = await pglite.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, 5, 0.1000, false, true, true, false, false, false, true, 1)
       RETURNING id`,
      [tenant.tenantId, s.itemId, pack.rows[0].id],
    )
    const halfPack = {
      itemId: s.itemId, name: 'Fixture S', itemUnitId: packMapping.rows[0].id, unitVersion: 1,
      quantity: '0.5', unitPrice: '30.000', total: '15.000',
    }

    // 0.5 x 5 = 2.5 devices: a serialised item is sold in whole devices only.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([halfPack], { subtotal: '15.000', total: '15.000' }))),
      'UOM_QTY_NOT_DIVISIBLE',
    )

    // The same pack sold whole is a sale of five devices.
    const wholePack = { ...halfPack, quantity: '1', total: '30.000', serialNumberIds: s.serialIds.slice(0, 5) }
    await expectSaleCreated(await createSale(saleRequest(saleBody([wholePack], { subtotal: '30.000', total: '30.000' }))))
    expect(await readStock(s.itemId)).toBe('7.000')
    expect((await readSerials()).filter(row => row.status === 'sold')).toHaveLength(5)
  })
})
