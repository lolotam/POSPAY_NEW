/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2R (T078, T094): the unit-aware checkout of `POST /api/sales`
 * on a migrated PGlite database, with the application role set so the row
 * security of the company applies to the handler.
 *
 * Every request goes through the real handler with the v1 unit contract
 * (`uomContractVersion: 1`), unless a test says it is the metadata-free request
 * of the legacy register:
 *
 * - one item sold in two units keeps two commercial lines, each with its own
 *   unit snapshot and its own cost of the goods sold, and the pieces of both
 *   leave the stock (T078);
 * - a mapping that may not be sold, a forged conversion, a stale version and a
 *   mapping of another item or of another company are refused, and a sale that
 *   is refused, for whatever reason, writes nothing at all (T078);
 * - the request matrix of plan section 4.3 on a cart of several lines: the
 *   marker of the contract, the fields the server owns, a line without its unit
 *   or without a usable version, and an unversioned request that names a
 *   mapping (US8.AC-8);
 * - the request without any unit metadata keeps the path it always had, at a
 *   factor of 1, and now carries the snapshot of the base unit;
 * - the cost of the goods sold is frozen when the line is written, and a stock
 *   movement keeps the line of the sale it comes from (section 1.6);
 * - a structured hold reserves its pieces for every other checkout, is left out
 *   of the stock of its own sale once, and is resumed at the factor and the
 *   price it was held at (T094);
 * - the regressions of review round 2: a role that may not sell or return is
 *   answered by its permission before any mapping is read, so a mapping cannot
 *   be probed (US8.AC-8); a structured hold is resumed only by the lines it was
 *   held with (T094); and a commercial quantity with a fourth decimal is
 *   refused before anything is written.
 *
 * One company is seeded per test with a ledger that covers today and an open
 * shift, so a sale paid in cash can be written. The database is one session:
 * every statement is awaited before the next one starts.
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
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'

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
import { POST as createHold } from '@/app/api/held-sales/route'

jest.setTimeout(300000)

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type LedgerAccount =
  | 'receivable' | 'income' | 'cash' | 'card' | 'stock'
  | 'cogs' | 'tax' | 'payable' | 'advance' | 'expense'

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
  fiscalYearId: string
  accounts: Record<LedgerAccount, string>
}

interface LedgerSide {
  debit: string
  credit: string
}

type LedgerPosition = Record<LedgerAccount, LedgerSide>

/** The tables a refused sale must leave exactly as it found them. */
const GUARDED_TABLES = ['warehouse_stock', 'item_units', 'units_of_measure'] as const

/** Roles of the real table that may neither create a sale nor process a return. */
const SALELESS_ROLES = ['stock_manager', 'report_user'] as const

/** The tables a sale writes, in the order `readWrittenCounts()` counts them. */
const WRITTEN_TABLES = [
  'sales', 'sale_items', 'payments', 'stock_movements', 'gl_entries', 'serial_number_movements', 'idempotency_keys',
] as const

interface RefusalBody {
  code?: string
  error?: string
  raw?: string
}

interface SaleRow {
  id: string
  invoice_no: string
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
  paid_amount: string
  payment_method: string
  status: string
  is_return: boolean
  warehouse_id: string | null
  branch_id: string
  pos_opening_entry_id: string | null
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
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  base_quantity: string | null
  pricing_base_amount: string | null
}

interface StockMovementRow {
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

interface PaymentRow {
  method: string
  amount: string
  applied_amount: string | null
  pos_opening_entry_id: string | null
  branch_id: string
  sort_order: number
}

interface GlEntryRow {
  account_id: string
  debit: string
  credit: string
  voucher_type: string
  voucher_id: string
  voucher_number: string | null
  remarks: string | null
  fiscal_year_id: string | null
}

interface HoldLineResponse {
  itemId: string
  itemUnitId?: string
  unitCode?: string
  unitVersion?: number
  conversionFactor?: string
  quantityIncrement?: string
  baseQuantity?: string
  pricingBaseAmount?: string | null
  quantity: string | number
  unitPrice: string
  total: string
}

interface HoldResponseBody {
  id: string
  holdNumber: string
  expiresAt: string
  subtotal: string
  warehouseId: string | null
  posOpeningEntryId: string | null
  cartItems: HoldLineResponse[]
}

let pglite: PGlite
let previousAppRole: string | undefined
let tenant: UomTenantFixture
let w: ReferenceFixture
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

/** The same person carrying another role of the company: the role is all the route reads. */
function makeSessionOfRole(company: UomTenantFixture, role: string): CompanySession {
  const owner = makeSession(company)
  return { ...owner, user: { ...owner.user, role, isOwner: false } }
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
  return { fiscalYearId, accounts }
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

/** The active base mapping of an item (migration 0183 creates it with the item). */
async function baseMappingOf(itemId: string): Promise<string> {
  const result = await pglite.query<{ id: string }>(
    'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
    [tenant.tenantId, itemId],
  )
  const [row] = result.rows
  if (!row) throw new Error('The item has no base unit mapping: ' + itemId)
  return row.id
}

function mappingId(fixture: ReferenceFixture, unit: 'base' | 'carton'): string {
  const id = unit === 'base' ? fixture.baseMappingId : fixture.cartonMappingId
  if (!id) throw new Error('The fixture has no ' + unit + ' mapping')
  return id
}

/** A v1 cart line: the unit is named by its mapping and the money is exact decimal text. */
function unitLine(itemId: string, itemUnitId: string, fields: Record<string, unknown>): Record<string, unknown> {
  return { itemId, name: 'Fixture', itemUnitId, unitVersion: 1, ...fields }
}

/** One carton of the W fixture, at its derived price of 24 x 0.350. */
function cartonLine(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return unitLine(w.itemId, mappingId(w, 'carton'), { quantity: '1', unitPrice: '8.400', total: '8.400', ...fields })
}

/** A whole number of pieces of the W fixture, at 0.350 each. */
function pieceLine(quantity: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  const total = fromMinor(350 * quantity)
  return unitLine(w.itemId, mappingId(w, 'base'), { quantity: String(quantity), unitPrice: '0.350', total, ...fields })
}

function saleBody(
  lines: Record<string, unknown>[],
  totals: { subtotal: string; total: string },
  root: Record<string, unknown> = {},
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
    ...root,
  }
}

/** The same request without the marker of the contract. */
function withoutMarker(body: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...body }
  delete copy.uomContractVersion
  return copy
}

function saleRequest(body: Record<string, unknown>, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function queryRows<Row>(text: string, values: unknown[] = []): Promise<Row[]> {
  return (await pglite.query<Row>(text, values)).rows
}

function readSales(): Promise<SaleRow[]> {
  return queryRows<SaleRow>(
    `SELECT id, invoice_no, subtotal::text AS subtotal, discount_amount::text AS discount_amount,
       tax_amount::text AS tax_amount, total::text AS total, paid_amount::text AS paid_amount,
       payment_method::text AS payment_method, status::text AS status, is_return, warehouse_id, branch_id,
       pos_opening_entry_id
     FROM sales WHERE tenant_id = $1 ORDER BY invoice_no`,
    [tenant.tenantId],
  )
}

function readSaleItems(): Promise<SaleItemRow[]> {
  return queryRows<SaleItemRow>(
    `SELECT id, sale_id, item_id, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total,
       line_cogs::text AS line_cogs, item_unit_id, unit_code, base_unit_code, conversion_factor::text AS conversion_factor,
       quantity_increment::text AS quantity_increment, unit_version, base_quantity::text AS base_quantity,
       pricing_base_amount::text AS pricing_base_amount
     FROM sale_items WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

function readStockMovements(): Promise<StockMovementRow[]> {
  return queryRows<StockMovementRow>(
    `SELECT id, item_id, type::text AS type, quantity::text AS quantity, reference_type, reference_id, sale_item_id,
       warehouse_id, branch_id
     FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

function readPayments(saleId: string): Promise<PaymentRow[]> {
  return queryRows<PaymentRow>(
    `SELECT method::text AS method, amount::text AS amount, applied_amount::text AS applied_amount,
       pos_opening_entry_id, branch_id, sort_order
     FROM payments WHERE tenant_id = $1 AND sale_id = $2 ORDER BY sort_order`,
    [tenant.tenantId, saleId],
  )
}

function readGlEntries(): Promise<GlEntryRow[]> {
  return queryRows<GlEntryRow>(
    `SELECT account_id, debit::text AS debit, credit::text AS credit, voucher_type, voucher_id, voucher_number,
       remarks, fiscal_year_id
     FROM gl_entries WHERE tenant_id = $1 ORDER BY id`,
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

function readHoldIds(): Promise<string[]> {
  return queryRows<{ id: string }>('SELECT id FROM held_sales WHERE tenant_id = $1 ORDER BY id', [tenant.tenantId])
    .then(rows => rows.map(row => row.id))
}

interface HeldRow {
  id: string
  /** The revision of the hold: the moment it expires, as the database stores it. */
  revision: string
  cart_items: unknown
}

/** The identity, the revision and the stored cart of one hold. */
async function readHeldSale(holdId: string): Promise<HeldRow> {
  const [row] = await queryRows<HeldRow>(
    'SELECT id, expires_at::text AS revision, cart_items FROM held_sales WHERE tenant_id = $1 AND id = $2',
    [tenant.tenantId, holdId],
  )
  return row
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

function side(debit: string, credit: string): LedgerSide {
  return { debit, credit }
}

function ledgerPosition(overrides: Partial<Record<LedgerAccount, LedgerSide>>): LedgerPosition {
  const untouched: LedgerSide = { debit: '0.000', credit: '0.000' }
  const position = {} as Record<LedgerAccount, LedgerSide>
  for (const definition of LEDGER_DEFINITIONS) position[definition.key] = overrides[definition.key] ?? untouched
  return position
}

/** The voucher of the company per account: what was debited and what was credited. */
async function readLedgerPosition(): Promise<LedgerPosition> {
  const keyOfAccount = new Map<string, LedgerAccount>()
  for (const definition of LEDGER_DEFINITIONS) keyOfAccount.set(ledger.accounts[definition.key], definition.key)
  const minor = {} as Record<LedgerAccount, { debit: number; credit: number }>
  for (const definition of LEDGER_DEFINITIONS) minor[definition.key] = { debit: 0, credit: 0 }
  for (const entry of await readGlEntries()) {
    const key = keyOfAccount.get(entry.account_id)
    if (!key) throw new Error('A ledger entry names an account outside the fixture: ' + entry.account_id)
    minor[key].debit += toMinor(entry.debit)
    minor[key].credit += toMinor(entry.credit)
  }
  const position = {} as Record<LedgerAccount, LedgerSide>
  for (const definition of LEDGER_DEFINITIONS) {
    position[definition.key] = side(fromMinor(minor[definition.key].debit), fromMinor(minor[definition.key].credit))
  }
  return position
}

function expectBalanced(position: LedgerPosition): void {
  let debit = 0
  let credit = 0
  for (const account of Object.values(position)) {
    debit += toMinor(account.debit)
    credit += toMinor(account.credit)
  }
  expect(fromMinor(debit)).toBe(fromMinor(credit))
  expect(debit).toBeGreaterThan(0)
}

/** Every entry of the voucher of a sale names the sale, its invoice and the year of the fixture. */
async function expectVoucherOf(saleId: string, invoiceNo: string): Promise<void> {
  const entries = await readGlEntries()
  expect(entries.length).toBeGreaterThan(0)
  for (const entry of entries) {
    expect(entry).toMatchObject({
      voucher_type: 'sale', voucher_id: saleId, voucher_number: invoiceNo, fiscal_year_id: ledger.fiscalYearId,
    })
  }
}

async function createStructuredHold(
  cartItems: Record<string, unknown>[],
  subtotal: string,
): Promise<HoldResponseBody> {
  const response = await createHold(new NextRequest('http://localhost/api/held-sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uomContractVersion: 1, warehouseId: tenant.warehouseId, subtotal, cartItems }),
  }))
  const text = await response.text()
  if (response.status !== 200) {
    throw new Error('POST /api/held-sales answered ' + response.status + ': ' + text.slice(0, 400))
  }
  return JSON.parse(text) as HoldResponseBody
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
  tenant = await createUomTenant(pglite, 'uom-co-a-' + caseSeq)
  w = await seedReferenceFixture(pglite, tenant, 'W')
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

describe('POST /api/sales with selected units (018 T078, T094)', () => {
  it('sells one carton and five pieces of one item as two commercial lines and takes 29 pieces out of the stock (T078)', async () => {
    // WD: the carton of 24 has an explicit price of 7.800, the piece is sold at 0.350.
    const wd = await seedReferenceFixture(pglite, tenant, 'WD')
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, wd.itemId, '30.000')
    const cartonMapping = mappingId(wd, 'carton')
    const baseMapping = mappingId(wd, 'base')

    const response = await createSale(saleRequest(saleBody([
      unitLine(wd.itemId, cartonMapping, {
        name: 'Fixture WD', conversionFactor: '24', baseQuantity: '24', quantity: '1', unitPrice: '7.800', total: '7.800',
      }),
      unitLine(wd.itemId, baseMapping, {
        name: 'Fixture WD', conversionFactor: '1', baseQuantity: '5', quantity: '5', unitPrice: '0.350', total: '1.750',
      }),
    ], { subtotal: '9.550', total: '9.550' })))
    const saleId = await expectSaleCreated(response)

    expect(await readSales()).toEqual([expect.objectContaining({
      id: saleId,
      invoice_no: 'INV-000001',
      subtotal: '9.550',
      discount_amount: '0.000',
      tax_amount: '0.000',
      total: '9.550',
      paid_amount: '9.550',
      payment_method: 'cash',
      status: 'completed',
      is_return: false,
      warehouse_id: tenant.warehouseId,
      branch_id: tenant.branchId,
      pos_opening_entry_id: shiftId,
    })])

    // Two commercial lines of one item, each with the snapshot of its own unit.
    const saleItems = await readSaleItems()
    expect(saleItems).toHaveLength(2)
    expect(new Set(saleItems.map(row => row.item_unit_id)).size).toBe(2)
    const cartonItem = saleItems.find(row => row.unit_code === 'carton')
    const pieceItem = saleItems.find(row => row.unit_code === 'pcs')
    expect(cartonItem).toMatchObject({
      sale_id: saleId,
      item_id: wd.itemId,
      item_unit_id: cartonMapping,
      base_unit_code: 'pcs',
      conversion_factor: '24.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '24.000',
      // The price of the carton is the explicit price of its mapping.
      pricing_base_amount: null,
      quantity: '1.000',
      unit_price: '7.800',
      total: '7.800',
      line_cogs: '6.000',
    })
    expect(pieceItem).toMatchObject({
      sale_id: saleId,
      item_id: wd.itemId,
      item_unit_id: baseMapping,
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '5.000',
      pricing_base_amount: '0.350',
      quantity: '5.000',
      unit_price: '0.350',
      total: '1.750',
      line_cogs: '1.250',
    })

    // 30 pieces - 24 - 5 = 1.
    expect(await readStock(wd.itemId)).toBe('1.000')

    // One movement per line, and each keeps the line of the sale it comes from.
    const movements = await readStockMovements()
    expect(movements).toHaveLength(2)
    expect(movements.map(movement => movement.quantity).sort()).toEqual(['24.000', '5.000'])
    for (const movement of movements) {
      expect(movement).toMatchObject({
        item_id: wd.itemId,
        type: 'out',
        reference_type: 'sale',
        reference_id: saleId,
        warehouse_id: tenant.warehouseId,
        branch_id: tenant.branchId,
      })
      const ownLine = movement.quantity === '24.000' ? cartonItem : pieceItem
      expect(movement.sale_item_id).toBe(ownLine?.id)
    }

    expect(await readPayments(saleId)).toEqual([{
      method: 'cash', amount: '9.550', applied_amount: '9.550', pos_opening_entry_id: shiftId,
      branch_id: tenant.branchId, sort_order: 0,
    }])

    const position = await readLedgerPosition()
    expect(position).toEqual(ledgerPosition({
      receivable: side('9.550', '9.550'),
      income: side('0.000', '9.550'),
      cash: side('9.550', '0.000'),
      stock: side('0.000', '7.250'),
      cogs: side('7.250', '0.000'),
    }))
    expectBalanced(position)
    await expectVoucherOf(saleId, 'INV-000001')
    expect(await readCounters()).toEqual(['INV:1'])
  })

  it('refuses a carton the stock cannot cover and writes nothing at all (INSUFFICIENT_STOCK, T078)', async () => {
    const wd = await seedReferenceFixture(pglite, tenant, 'WD')
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, wd.itemId, '28.000')
    const cart = [
      unitLine(wd.itemId, mappingId(wd, 'carton'), {
        conversionFactor: '24', baseQuantity: '24', quantity: '1', unitPrice: '7.800', total: '7.800',
      }),
      unitLine(wd.itemId, mappingId(wd, 'base'), {
        conversionFactor: '1', baseQuantity: '5', quantity: '5', unitPrice: '0.350', total: '1.750',
      }),
    ]

    // 29 pieces are needed and 28 are on the shelf: the carton alone fits.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(cart, { subtotal: '9.550', total: '9.550' }))),
      'INSUFFICIENT_STOCK',
    )

    expect(await readWrittenCounts()).toEqual(WRITTEN_TABLES.map(() => 0))
    expect(await readCounters()).toEqual([])
    expect(await readStock(wd.itemId)).toBe('28.000')
    expect(await readSales()).toEqual([])
    expect(await readSaleItems()).toEqual([])
    expect(await readStockMovements()).toEqual([])
    expect(await readGlEntries()).toEqual([])
  })

  it('refuses the carton of an inactive mapping and writes nothing (UOM_UNIT_INACTIVE)', async () => {
    // The carton is the default unit of purchase: a default unit must stay active.
    await pglite.query(
      'UPDATE item_units SET is_active = false, is_default_purchase = false WHERE id = $1',
      [mappingId(w, 'carton')],
    )
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '8.400' }))),
      'UOM_UNIT_INACTIVE',
    )
  })

  it('refuses a mapping that may be purchased but not sold and writes nothing (UOM_CONTEXT_NOT_ALLOWED)', async () => {
    await pglite.query('UPDATE item_units SET allow_sale = false WHERE id = $1', [mappingId(w, 'carton')])
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '8.400' }))),
      'UOM_CONTEXT_NOT_ALLOWED',
    )
  })

  it('refuses a forged conversion factor and writes nothing (UOM_FACTOR_MISMATCH)', async () => {
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        [cartonLine({ conversionFactor: '12', baseQuantity: '24' })],
        { subtotal: '8.400', total: '8.400' },
      ))),
      'UOM_FACTOR_MISMATCH',
    )
  })

  it('refuses a forged base quantity and writes nothing (UOM_BASE_QTY_MISMATCH)', async () => {
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        [cartonLine({ conversionFactor: '24', baseQuantity: '20' })],
        { subtotal: '8.400', total: '8.400' },
      ))),
      'UOM_BASE_QTY_MISMATCH',
    )
  })

  it('refuses a stale unit version and writes nothing (409 UOM_CONFIG_STALE)', async () => {
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine({ unitVersion: 2 })], { subtotal: '8.400', total: '8.400' }))),
      'UOM_CONFIG_STALE',
    )
  })

  it('refuses the mapping of another item and writes nothing (UOM_ITEM_MISMATCH)', async () => {
    const w12 = await seedReferenceFixture(pglite, tenant, 'W12')
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        [unitLine(w.itemId, mappingId(w12, 'carton'), { quantity: '1', unitPrice: '8.400', total: '8.400' })],
        { subtotal: '8.400', total: '8.400' },
      ))),
      'UOM_ITEM_MISMATCH',
    )
  })

  it('refuses the mapping of another company and writes nothing (UOM_REFERENCE_INVALID)', async () => {
    const other = await createUomTenant(pglite, 'uom-co-b-' + caseSeq)
    const otherW = await seedReferenceFixture(pglite, other, 'W')
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(
        [unitLine(w.itemId, mappingId(otherW, 'carton'), { quantity: '1', unitPrice: '8.400', total: '8.400' })],
        { subtotal: '8.400', total: '8.400' },
      ))),
      'UOM_REFERENCE_INVALID',
    )
  })

  it('sells at an explicit zero price and at an authorised override, and keeps the cost of the goods (T078)', async () => {
    // The register of the shift allows the price to change.
    const response = await createSale(saleRequest(saleBody([
      cartonLine({ name: 'Fixture W free', unitPrice: '0.000', total: '0.000' }),
      cartonLine({ name: 'Fixture W override', unitPrice: '7.000', total: '7.000' }),
    ], { subtotal: '7.000', total: '7.000' })))
    const saleId = await expectSaleCreated(response)

    const saleItems = await readSaleItems()
    expect(saleItems).toHaveLength(2)
    expect(saleItems.find(row => row.unit_price === '0.000')).toMatchObject({
      sale_id: saleId,
      item_unit_id: mappingId(w, 'carton'),
      pricing_base_amount: null,
      total: '0.000',
      line_cogs: '6.000',
    })
    expect(saleItems.find(row => row.unit_price === '7.000')).toMatchObject({
      sale_id: saleId,
      item_unit_id: mappingId(w, 'carton'),
      pricing_base_amount: null,
      total: '7.000',
      line_cogs: '6.000',
    })

    // A free carton leaves the stock and keeps its cost, like any other.
    expect(await readStock(w.itemId)).toBe('0.000')
    expect((await readStockMovements()).map(movement => movement.quantity).sort()).toEqual(['24.000', '24.000'])

    const position = await readLedgerPosition()
    expect(position).toEqual(ledgerPosition({
      receivable: side('7.000', '7.000'),
      income: side('0.000', '7.000'),
      cash: side('7.000', '0.000'),
      stock: side('0.000', '12.000'),
      cogs: side('12.000', '0.000'),
    }))
    expectBalanced(position)
  })

  it('sells a service that keeps no stock at a cost of zero, with no stock movement (T078)', async () => {
    const service = await pglite.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, kind, selling_price, cost_price, track_stock,
         track_serial_numbers, track_batches, duration_minutes, is_active)
       VALUES ($1, 'Haircut', 'SVC-HAIR', 'pcs', 'service', '5.000', '0.000', false, false, false, 30, true)
       RETURNING id`,
      [tenant.tenantId],
    )
    const serviceItemId = service.rows[0].id
    const serviceMapping = await baseMappingOf(serviceItemId)

    const response = await createSale(saleRequest(saleBody([
      cartonLine(),
      unitLine(serviceItemId, serviceMapping, { name: 'Haircut', quantity: '2', unitPrice: '5.000', total: '10.000' }),
    ], { subtotal: '18.400', total: '18.400' })))
    const saleId = await expectSaleCreated(response)

    const serviceLine = (await readSaleItems()).find(row => row.item_id === serviceItemId)
    expect(serviceLine).toMatchObject({
      sale_id: saleId,
      item_unit_id: serviceMapping,
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      unit_version: 1,
      base_quantity: '2.000',
      quantity: '2.000',
      unit_price: '5.000',
      total: '10.000',
      line_cogs: '0.000',
    })

    // Only the carton moves the stock.
    const movements = await readStockMovements()
    expect(movements.map(movement => movement.item_id)).toEqual([w.itemId])
    expect(movements[0]?.quantity).toBe('24.000')
    expect(await readStock(w.itemId)).toBe('24.000')
    expect(await readStock(serviceItemId)).toBeNull()

    // The cost of the goods sold is the cost of the carton alone.
    const position = await readLedgerPosition()
    expect(position.cogs).toEqual(side('6.000', '0.000'))
    expect(position.stock).toEqual(side('0.000', '6.000'))
    expect(position.income).toEqual(side('0.000', '18.400'))
    expectBalanced(position)
  })

  it('refuses every marker of the contract but the integer 1, on a cart of two lines (UOM_SNAPSHOT_INVALID)', async () => {
    const cart = [cartonLine(), pieceLine(2)]
    const totals = { subtotal: '9.100', total: '9.100' }
    for (const uomContractVersion of [2, 0, 1.5, null, '1', true]) {
      await expectRefusedAndUntouched(
        () => createSale(saleRequest(saleBody(cart, totals, { uomContractVersion }))),
        'UOM_SNAPSHOT_INVALID',
      )
    }
  })

  it('refuses the marker of the contract on a line instead of the root (UOM_SNAPSHOT_INVALID)', async () => {
    const markedLine = pieceLine(2, { uomContractVersion: 1 })
    // With the marker at the root, and without any marker at all.
    for (const body of [
      saleBody([cartonLine(), markedLine], { subtotal: '9.100', total: '9.100' }),
      withoutMarker(saleBody([cartonLine(), markedLine], { subtotal: '9.100', total: '9.100' })),
    ]) {
      await expectRefusedAndUntouched(() => createSale(saleRequest(body)), 'UOM_SNAPSHOT_INVALID')
    }
  })

  it('refuses the unit metadata of a line when it is sent at the root of the request', async () => {
    const cart = [cartonLine(), pieceLine(2)]
    const totals = { subtotal: '9.100', total: '9.100' }
    // A mapping is named on a line, never on the request.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody(cart, totals, { itemUnitId: mappingId(w, 'carton') }))),
      'UOM_REFERENCE_INVALID',
    )
    for (const metadata of [{ unitVersion: 1 }, { unitCode: 'carton' }, { conversionFactor: '24' }, { baseQuantity: '24' }]) {
      await expectRefusedAndUntouched(
        () => createSale(saleRequest(saleBody(cart, totals, metadata))),
        'UOM_SNAPSHOT_INVALID',
      )
    }
  })

  it('refuses the fields the server owns when a line sends them (UOM_SNAPSHOT_INVALID)', async () => {
    const totals = { subtotal: '9.100', total: '9.100' }
    for (const owned of [
      { unitCode: 'pcs' },
      { baseUnitCode: 'pcs' },
      { quantityIncrement: '1.0000' },
      { pricingBaseAmount: '0.350' },
    ]) {
      await expectRefusedAndUntouched(
        () => createSale(saleRequest(saleBody([cartonLine(), pieceLine(2, owned)], totals))),
        'UOM_SNAPSHOT_INVALID',
      )
    }
  })

  it('refuses a v1 cart in which a line of an item names no unit (UOM_UNIT_REQUIRED)', async () => {
    const lineWithoutUnit: Record<string, unknown> = {
      itemId: w.itemId, name: 'Fixture W', quantity: '2', unitPrice: '0.350', total: '0.700',
    }
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine(), lineWithoutUnit], { subtotal: '9.100', total: '9.100' }))),
      'UOM_UNIT_REQUIRED',
    )
  })

  it('refuses a selected unit without a usable version (UOM_SNAPSHOT_INVALID)', async () => {
    const totals = { subtotal: '8.400', total: '8.400' }
    const withoutVersion: Record<string, unknown> = {
      itemId: w.itemId, name: 'Fixture W', itemUnitId: mappingId(w, 'carton'), quantity: '1', unitPrice: '8.400', total: '8.400',
    }
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([withoutVersion], totals))),
      'UOM_SNAPSHOT_INVALID',
    )
    for (const unitVersion of [null, 0, -1, 1.5, '1']) {
      await expectRefusedAndUntouched(
        () => createSale(saleRequest(saleBody([cartonLine({ unitVersion })], totals))),
        'UOM_SNAPSHOT_INVALID',
      )
    }
  })

  it('checks the mapping of an unversioned request that names one before anything else (US8.AC-8)', async () => {
    const cartonMapping = mappingId(w, 'carton')
    const named = (itemUnitId: unknown, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
      itemId: w.itemId, name: 'Fixture W', itemUnitId, quantity: '1', unitPrice: '8.400', total: '8.400', ...fields,
    })
    const other = await createUomTenant(pglite, 'uom-co-b-' + caseSeq)
    const otherW = await seedReferenceFixture(pglite, other, 'W')

    // A mapping nobody knows is refused as a reference.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(withoutMarker(saleBody([named(randomUUID())], { subtotal: '8.400', total: '8.400' })))),
      'UOM_REFERENCE_INVALID',
    )
    // So is a mapping of another company.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(withoutMarker(saleBody(
        [named(mappingId(otherW, 'carton'))], { subtotal: '8.400', total: '8.400' },
      )))),
      'UOM_REFERENCE_INVALID',
    )
    // A mapping of the company is a unit selection: it needs the marker of the contract.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(withoutMarker(saleBody([named(cartonMapping)], { subtotal: '8.400', total: '8.400' })))),
      'UOM_SNAPSHOT_INVALID',
    )
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(withoutMarker(saleBody(
        [named(cartonMapping, { unitVersion: 1 })], { subtotal: '8.400', total: '8.400' },
      )))),
      'UOM_SNAPSHOT_INVALID',
    )
    // A reference that cannot be used is never hidden by the metadata of another line.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(withoutMarker(saleBody(
        [named('not-a-uuid'), { itemId: w.itemId, name: 'Fixture W', quantity: '2', unitPrice: '0.350', total: '0.700', unitCode: 'pcs' }],
        { subtotal: '9.100', total: '9.100' },
      )))),
      'UOM_REFERENCE_INVALID',
    )
  })

  it('keeps selling the metadata-free request of the legacy register at factor 1, with the snapshot of the base unit', async () => {
    const response = await createSale(saleRequest({
      customerId: tenant.customerId,
      warehouseId: tenant.warehouseId,
      posOpeningEntryId: shiftId,
      cartItems: [{ itemId: w.itemId, name: 'Fixture W', quantity: 2, unitPrice: 0.35, discount: 0 }],
      subtotal: 0.7,
      discount: 0,
      tax: 0,
      total: 0.7,
      amountPaid: 0.7,
      creditAmount: 0,
      paymentMethod: 'cash',
    }))
    const saleId = await expectSaleCreated(response)

    expect(await readSaleItems()).toEqual([expect.objectContaining({
      sale_id: saleId,
      item_id: w.itemId,
      item_unit_id: mappingId(w, 'base'),
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '2.000',
      pricing_base_amount: null,
      quantity: '2.000',
      unit_price: '0.350',
      line_cogs: '0.500',
    })])
    expect(await readStock(w.itemId)).toBe('46.000')
    const movements = await readStockMovements()
    expect(movements).toHaveLength(1)
    expect(movements[0]?.quantity).toBe('2.000')
    expect(movements[0]?.sale_item_id).toBe((await readSaleItems())[0]?.id)

    // The cost of a legacy line is frozen like the cost of any other line.
    await expect(
      pglite.query('UPDATE sale_items SET line_cogs = $1 WHERE id = $2', ['99.999', movements[0]?.sale_item_id]),
    ).rejects.toThrow(/UOM_SNAPSHOT_IMMUTABLE/)
  })

  it('freezes the cost of the goods sold of every line and keeps the line of every stock movement (section 1.6)', async () => {
    const giveAway = await createLegacyItem(pglite, tenant.tenantId, {
      name: 'Gift wrap', sku: 'GW-1', unit: 'pcs', sellingPrice: '1.000', costPrice: '0.000',
    })
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, giveAway, '10.000')

    const response = await createSale(saleRequest(saleBody([
      cartonLine(),
      pieceLine(5),
      unitLine(giveAway, await baseMappingOf(giveAway), { name: 'Gift wrap', quantity: '1', unitPrice: '1.000', total: '1.000' }),
    ], { subtotal: '11.150', total: '11.150' })))
    const saleId = await expectSaleCreated(response)

    // The cost is the cost of the item at the moment the line is issued: 24 x 0.250, 5 x 0.250 and 0.
    const saleItems = await readSaleItems()
    expect(saleItems).toHaveLength(3)
    const byItem = new Map(saleItems.map(row => [row.id, row]))
    for (const row of saleItems) expect(row.sale_id).toBe(saleId)
    const cartonItem = saleItems.find(row => row.unit_code === 'carton')
    const pieceItem = saleItems.find(row => row.unit_code === 'pcs' && row.item_id === w.itemId)
    const giftItem = saleItems.find(row => row.item_id === giveAway)
    expect(cartonItem?.line_cogs).toBe('6.000')
    expect(pieceItem?.line_cogs).toBe('1.250')
    expect(giftItem?.line_cogs).toBe('0.000')

    // The movement of a line names that line.
    const movements = await readStockMovements()
    expect(movements).toHaveLength(3)
    for (const movement of movements) {
      expect(movement).toMatchObject({ type: 'out', reference_type: 'sale', reference_id: saleId, sale_item_id: expect.any(String) })
      const ownLine = byItem.get(movement.sale_item_id as string)
      expect(ownLine).toBeDefined()
      expect(ownLine?.item_id).toBe(movement.item_id)
    }
    expect(movements.map(movement => movement.quantity).sort()).toEqual(['1.000', '24.000', '5.000'])

    // A later change of the cost of the item changes nothing in the sale, and nobody edits the line.
    await pglite.query('UPDATE items SET cost_price = $1 WHERE id = $2', ['9.000', w.itemId])
    expect((await readSaleItems()).map(row => row.line_cogs).sort()).toEqual(['0.000', '1.250', '6.000'])
    await expect(
      pglite.query('UPDATE sale_items SET line_cogs = $1 WHERE id = $2', ['99.999', cartonItem?.id]),
    ).rejects.toThrow(/UOM_SNAPSHOT_IMMUTABLE/)

    const position = await readLedgerPosition()
    expect(position.cogs).toEqual(side('7.250', '0.000'))
    expectBalanced(position)
  })

  it('lets only its own sale resume a structured hold, at the factor and the price it was held at (T094)', async () => {
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '30.000')
    const heldLine = cartonLine()
    const hold = await createStructuredHold([heldLine], '8.400')
    expect(hold.holdNumber).toMatch(/^HOLD-\d{4}$/)
    expect(hold.warehouseId).toBe(tenant.warehouseId)
    expect(hold.cartItems).toHaveLength(1)
    expect(hold.cartItems[0]).toMatchObject({
      itemId: w.itemId,
      itemUnitId: mappingId(w, 'carton'),
      unitCode: 'carton',
      unitVersion: 1,
      conversionFactor: '24.000000000',
      baseQuantity: '24.000',
      unitPrice: '8.400',
      total: '8.400',
      pricingBaseAmount: '0.350',
    })

    // The hold takes 24 of the 30 pieces: every other checkout sees 6.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([pieceLine(7)], { subtotal: '2.450', total: '2.450' }))),
      'INSUFFICIENT_STOCK',
    )
    const competing = await createSale(saleRequest(saleBody([pieceLine(6)], { subtotal: '2.100', total: '2.100' })))
    await expectSaleCreated(competing)
    expect(await readStock(w.itemId)).toBe('24.000')
    expect(await readHoldIds()).toEqual([hold.id])

    // The carton is redefined after the hold was taken: it now holds 12 pieces at 6.000.
    await pglite.query(
      'UPDATE item_units SET conversion_factor = 12, selling_price = $1 WHERE id = $2',
      ['6.000', mappingId(w, 'carton')],
    )
    const redefined = await pglite.query<{ conversion_factor: string; version: number; selling_price: string }>(
      `SELECT conversion_factor::text AS conversion_factor, version, selling_price::text AS selling_price
       FROM item_units WHERE id = $1`,
      [mappingId(w, 'carton')],
    )
    expect(redefined.rows[0]).toEqual({ conversion_factor: '12.000000000', version: 2, selling_price: '6.000' })

    // The stock left is exactly the 24 pieces of the hold: the sale of the hold does not count its own reservation.
    const resume = () => saleBody([heldLine], { subtotal: '8.400', total: '8.400' }, {
      heldSaleId: hold.id, heldSaleRevision: hold.expiresAt,
    })
    const saleId = await expectSaleCreated(await createSale(saleRequest(resume())), 'INV-000002')

    expect(await readStock(w.itemId)).toBe('0.000')
    expect(await readHoldIds()).toEqual([])
    expect(await readSaleItems().then(rows => rows.filter(row => row.sale_id === saleId))).toEqual([expect.objectContaining({
      item_unit_id: mappingId(w, 'carton'),
      unit_code: 'carton',
      conversion_factor: '24.000000000',
      unit_version: 1,
      base_quantity: '24.000',
      unit_price: '8.400',
      total: '8.400',
      pricing_base_amount: '0.350',
      line_cogs: '6.000',
    })])
    const movements = await readStockMovements()
    expect(movements.map(movement => movement.quantity).sort()).toEqual(['24.000', '6.000'])
  })

  it('keeps the hold of a resume that is refused and deletes it once when the sale is written (T094)', async () => {
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '24.000')
    const heldLine = cartonLine()
    const hold = await createStructuredHold([heldLine], '8.400')
    const resume = (idempotencyKey?: string) => saleRequest(
      saleBody([heldLine], { subtotal: '8.400', total: '8.400' }, { heldSaleId: hold.id, heldSaleRevision: hold.expiresAt }),
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    )

    // One piece leaves the shelf after the hold was taken: 23 pieces cannot fill a carton of 24.
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '23.000')
    await expectRefusedAndUntouched(() => createSale(resume()), 'INSUFFICIENT_STOCK')
    expect(await readHoldIds()).toEqual([hold.id])

    // The piece is back: the sale is written and consumes the hold.
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '24.000')
    const idempotencyKey = randomUUID()
    const saleId = await expectSaleCreated(await createSale(resume(idempotencyKey)))
    expect(await readHoldIds()).toEqual([])
    expect(await readStock(w.itemId)).toBe('0.000')

    // The same submission again is the same sale: the hold is gone and nothing is written twice.
    const replay = await createSale(resume(idempotencyKey))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    const replayed = JSON.parse(await replay.text()) as { id?: string; invoiceNo?: string }
    expect(replayed).toMatchObject({ id: saleId, invoiceNo: 'INV-000001' })
    expect(await readSales()).toHaveLength(1)
    expect(await readStockMovements()).toHaveLength(1)
    expect(await readStock(w.itemId)).toBe('0.000')
    expect(await readHoldIds()).toEqual([])
    expect(await readCounters()).toEqual(['HOLD:1', 'INV:1'])
  })

  it('answers a role that may neither sell nor return with its permission before any mapping is read, so no mapping can be probed (US8.AC-8)', async () => {
    const namesMapping = (itemUnitId: string): Record<string, unknown> => ({
      itemId: w.itemId, name: 'Fixture W', itemUnitId, quantity: '1', unitPrice: '8.400', total: '8.400',
    })
    const guarded = await captureTenantSnapshot(pglite, tenant.tenantId, GUARDED_TABLES)

    for (const role of SALELESS_ROLES) {
      // The roles are those of the real table: a role that was granted either permission is no longer a probe.
      expect(ROLE_PERMISSIONS.createSales).not.toContain(role)
      expect(ROLE_PERMISSIONS.processReturns).not.toContain(role)
      mockSession = makeSessionOfRole(tenant, role)
      // The request names a mapping on its line and carries no marker of the contract.
      for (const isReturn of [false, true]) {
        const answers: Array<{ status: number; body: RefusalBody }> = []
        // A mapping of the company, then a mapping nobody knows.
        for (const itemUnitId of [mappingId(w, 'carton'), randomUUID()]) {
          const response = await createSale(saleRequest(withoutMarker(saleBody(
            [namesMapping(itemUnitId)], { subtotal: '8.400', total: '8.400' }, { isReturn },
          ))))
          answers.push({ status: response.status, body: await readBody(response) })
        }
        // The permission is the whole answer, and it is the same one whether the mapping exists or not.
        expect(answers[1]).toEqual(answers[0])
        for (const answer of answers) {
          expect(answer.status).toBe(403)
          expect(answer.body.code).not.toBe('UOM_SNAPSHOT_INVALID')
          expect(answer.body.code).not.toBe('UOM_REFERENCE_INVALID')
        }
      }
    }

    // Nothing was sold, nothing was returned and nothing moved.
    expect(await readWrittenCounts()).toEqual(WRITTEN_TABLES.map(() => 0))
    expect(await readCounters()).toEqual([])
    await expectUnchanged(pglite, tenant.tenantId, guarded)
    expect(await readSales()).toEqual([])
    expect(await readStockMovements()).toEqual([])
  })

  it('refuses to resume a structured hold with the request of the legacy register or with another unit, and keeps the hold (UOM_SNAPSHOT_INVALID, T094)', async () => {
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '30.000')
    const hold = await createStructuredHold([cartonLine()], '8.400')
    const held = await readHeldSale(hold.id)
    const heldRows = await captureTenantSnapshot(pglite, tenant.tenantId, ['held_sales'])
    const guarded = await captureTenantSnapshot(pglite, tenant.tenantId, GUARDED_TABLES)
    const counters = await readCounters()
    const recall = { heldSaleId: hold.id, heldSaleRevision: hold.expiresAt }
    // The hold is a structured one: its line is locked to a carton of 24 pieces.
    expect(held.cart_items).toEqual([expect.objectContaining({
      itemId: w.itemId, itemUnitId: mappingId(w, 'carton'), unitVersion: 1, baseQuantity: '24.000',
    })])

    // The request of the legacy register: the held carton with no unit named at all.
    const legacyRecall: Record<string, unknown> = {
      warehouseId: tenant.warehouseId,
      posOpeningEntryId: shiftId,
      cartItems: [{ itemId: w.itemId, name: 'Fixture W', quantity: 1, unitPrice: 8.4, discount: 0 }],
      subtotal: 8.4,
      discount: 0,
      tax: 0,
      total: 8.4,
      amountPaid: 8.4,
      creditAmount: 0,
      paymentMethod: 'cash',
      ...recall,
    }
    await expectUomRefusal(await createSale(saleRequest(legacyRecall)), 'UOM_SNAPSHOT_INVALID')
    expect(await readHeldSale(hold.id)).toEqual(held)
    await expectUnchanged(pglite, tenant.tenantId, heldRows)

    // The v1 contract, with the carton of the hold replaced by one piece.
    const otherUnit = saleBody([pieceLine(1)], { subtotal: '0.350', total: '0.350' }, recall)
    await expectUomRefusal(await createSale(saleRequest(otherUnit)), 'UOM_SNAPSHOT_INVALID')
    expect(await readHeldSale(hold.id)).toEqual(held)
    await expectUnchanged(pglite, tenant.tenantId, heldRows)

    // Nothing was sold and nothing moved: the hold is still the one that was taken.
    expect(await readWrittenCounts()).toEqual(WRITTEN_TABLES.map(() => 0))
    expect(await readCounters()).toEqual(counters)
    await expectUnchanged(pglite, tenant.tenantId, guarded)
    expect(await readSales()).toEqual([])
    expect(await readSaleItems()).toEqual([])
    expect(await readStockMovements()).toEqual([])
    expect(await readStock(w.itemId)).toBe('30.000')
  })

  it('refuses a commercial quantity with a fourth decimal that the line cannot store, and writes nothing (UOM_QTY_NOT_REPRESENTABLE)', async () => {
    // An item that may be sold in a fraction of a piece, in a pack of four that may be sold in ten-thousandths of a pack.
    const bulk = await createLegacyItem(pglite, tenant.tenantId, {
      name: 'Bulk pack', sku: 'BULK-4', unit: 'pcs', sellingPrice: '1.000', costPrice: '1.000',
    })
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, bulk, '10.000')
    const pack = await pglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'pack4', 'Pack of four', 'Pack of four (ar)') RETURNING id`,
      [tenant.tenantId],
    )
    const mapping = await pglite.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, 4, 0.0001, false, true, true, false, false, false, true, 1)
       RETURNING id`,
      [tenant.tenantId, bulk, pack.rows[0].id],
    )
    const packMapping = mapping.rows[0].id
    // The mapping is the one the request needs: four pieces to a pack, sold in steps of 0.0001, on an item that is not sold whole.
    expect(await queryRows<{ conversion_factor: string; quantity_increment: string }>(
      'SELECT conversion_factor::text AS conversion_factor, quantity_increment::text AS quantity_increment FROM item_units WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, packMapping],
    )).toEqual([{ conversion_factor: '4.000000000', quantity_increment: '0.0001' }])
    expect(await queryRows<{ requires_whole_quantity: boolean }>(
      'SELECT requires_whole_quantity FROM items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, bulk],
    )).toEqual([{ requires_whole_quantity: false }])

    // 0.0025 of a pack is 0.010 of a piece: the pieces fit the three decimals of the stock, the pack does not fit the line.
    const line = unitLine(bulk, packMapping, {
      name: 'Bulk pack', conversionFactor: '4', baseQuantity: '0.010',
      quantity: '0.0025', unitPrice: '4.000', total: '0.010',
    })
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([line], { subtotal: '0.010', total: '0.010' }))),
      'UOM_QTY_NOT_REPRESENTABLE',
    )

    expect(await readWrittenCounts()).toEqual(WRITTEN_TABLES.map(() => 0))
    expect(await readCounters()).toEqual([])
    expect(await readSales()).toEqual([])
    expect(await readSaleItems()).toEqual([])
    expect(await readStockMovements()).toEqual([])
    expect(await readStock(bulk)).toBe('10.000')
  })
})
