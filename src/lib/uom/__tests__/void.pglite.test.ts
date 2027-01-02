/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2T (T101, contract of T110): the void of a sale through the
 * real `PUT /api/sales/[id]` handler on a migrated PGlite database, with the
 * application role set so the row security of the company applies.
 *
 * The suite proves, for every kind of sale the void has to undo:
 *
 * 1. the void restores the PHYSICAL base quantity the sale saved, never the
 *    live factor or the live cost: a carton redefined (24 -> 20), deactivated
 *    and an item whose cost changed (0.250 -> 0.400) still reverse exactly 24
 *    pieces and exactly 6.000 of cost of goods sold, and only once;
 * 2. a mixed-unit invoice restores one grouped movement per item, in ascending
 *    item order, and the locks of the stock are taken before the first write
 *    and before the ledger (items FOR KEY SHARE -> warehouse_stock FOR UPDATE
 *    -> stock_movements insert -> gl_entries);
 * 3. an invoice with an active return is refused (409) without a single write,
 *    and the same invoice is voided in full once the return is cancelled;
 * 4. the void of a sales-order invoice restores the order counters, and the
 *    reservation only while the order is still eligible (never for a cancelled
 *    order);
 * 5. the original serial numbers of a serialised carton come back as available
 *    after the carton was redefined, in the locked order of their ids;
 * 6. the void of a delivery part of a split bill locks the ancestry of the
 *    split (Slot 4) before the invoice (Slot 6), restores the stock (Slot 11),
 *    writes the replacement part (Slot 12) and only then reverses the ledger
 *    (Slot 13), so a late ledger refusal rolls back the void AND the
 *    replacement part together;
 * 7. a partial unit snapshot is refused (the database check and the route) and
 *    another company can neither see nor void the sale of this company.
 *
 * DEFERRED: the split cases that need the physical allocation of the split
 * lines (the T125 slice) are listed as todo tests at the end of the file. They
 * are not written here on purpose, so they cannot pass on a half contract.
 *
 * The database is one session: every statement is awaited before the next one
 * starts, and nothing in this file runs two requests at the same time.
 */

import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture, storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { errorContractHeaders } from '@/lib/errors/contract'
import { parseBaseQuantityText } from '@/lib/uom/quantity'
import {
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'

/** Every statement a route ran, in order, with its parameters. The order of the statements is the order of the locks. */
interface RecordedStatement {
  text: string
  values: unknown[]
}

type QueryInput = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let pg: PGlite
let mockSession: CompanySession | null = null
const mockSqlLog: RecordedStatement[] = []

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pg)
    const record = (q: QueryInput, v?: unknown[]): void => {
      const text = typeof q === 'string' ? q : q?.text
      const values = v ?? (typeof q === 'object' ? q?.values : undefined) ?? []
      if (!text) return
      mockSqlLog.push({ text, values: [...values] })
    }
    return {
      query: async (q: QueryInput, v?: unknown[]) => {
        record(q, v)
        return (await pool.connect()).query(q, v)
      },
      // The tenant transaction runs on a checked-out client: its statements are recorded as well.
      connect: async () => {
        const client = await pool.connect()
        return {
          query: async (q: QueryInput, v?: unknown[]) => {
            record(q, v)
            return client.query(q, v)
          },
          release: () => {},
        }
      },
    }
  }
  return { getSharedPool: makePool, getTenantPool: makePool, closeSharedPool: jest.fn() }
})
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
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))
// Only the deferred logger would open a second transaction on the PGlite client.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

import { POST as createSaleRoute } from '@/app/api/sales/route'
import { GET as readSaleRoute, PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'
import { POST as createSalesOrderRoute } from '@/app/api/sales-orders/route'
import { PUT as updateSalesOrderRoute } from '@/app/api/sales-orders/[id]/route'
import { POST as createSalesOrderInvoiceRoute } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { POST as splitOrderRoute } from '@/app/api/restaurant-orders/[id]/split/route'

jest.setTimeout(300000)

/** The tables a refused or repeated void must leave exactly as it found them. */
const VOID_GUARDED_TABLES = [
  'sales',
  'sale_items',
  'payments',
  'warehouse_stock',
  'stock_movements',
  'gl_entries',
  'item_serial_numbers',
] as const

/** The tables of the split bill that the void of a delivery part touches. */
const SPLIT_GUARDED_TABLES = [
  'sales',
  'sale_items',
  'payments',
  'warehouse_stock',
  'stock_movements',
  'gl_entries',
  'restaurant_orders',
  'restaurant_bill_parts',
  'restaurant_bill_part_lines',
] as const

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

interface Sides {
  debit: string
  credit: string
}

interface RetailContext {
  tenant: UomTenantFixture
  ledger: LedgerFixture
  shiftId: string
}

interface BareContext {
  tenant: UomTenantFixture
}

interface StockRow {
  current: string
  reserved: string
}

interface MovementRow {
  item_id: string
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  warehouse_id: string | null
  branch_id: string
}

interface SaleItemRow {
  id: string
  item_id: string | null
  item_unit_id: string | null
  unit_code: string | null
  conversion_factor: string | null
  unit_version: number | null
  quantity: string
  base_quantity: string | null
  line_cogs: string | null
  returned_cogs: string | null
}

interface MappingRow {
  conversion_factor: string
  is_active: boolean
  version: number
}

interface OrderLineRow {
  id: string
  quantity: string
  base_quantity: string | null
  fulfilled_quantity: string
  fulfilled_base_quantity: string | null
}

interface SerialMovementRow {
  serial_number_id: string
  from_status: string | null
  to_status: string
  reference_type: string | null
  reference_id: string | null
}

interface ErrorBody {
  error?: unknown
  code?: unknown
  issue?: { code?: unknown } | null
}

interface ReadSaleBody {
  returns?: Array<{
    id: string
    items: Array<{ originalSaleItemId: string | null; baseQuantity: string | null; quantity: string }>
  }>
}

interface SplitPartBody {
  id: string
  subtotal: string
  total: string
  lines: Array<{
    id: string
    restaurantOrderItemId: string
    grossAmount: string
    quantityNumerator: string
    quantityDenominator: string
  }>
}

interface SavedSplitBody {
  updatedAt: string
  split: { allocationDigest: string; parts: SplitPartBody[] }
}

type SplitFixture = Awaited<ReturnType<typeof seedSplitFixture>>

interface DeliverySource {
  id: string
  itemId: string | null
  itemName: string
  unitPrice: string
}

let prevRole: string | undefined
let caseSeq = 0
let splitFixture: SplitFixture

/** Narrows the answer of a route handler: a handler that answers nothing is a failure of the test. */
function mustRespond(response: Response | undefined, label: string): Response {
  if (response === undefined) {
    throw new Error(label + ' returned an undefined response')
  }
  return response
}

function requireId(value: string | null | undefined, label: string): string {
  if (!value) throw new Error('Missing ' + label)
  return value
}

function makeSession(tenant: UomTenantFixture): CompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.slug + '-owner@example.test',
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

function makeSplitSession(fixture: SplitFixture): CompanySession {
  return {
    user: {
      id: fixture.cashier,
      accountId: null,
      email: 'cashier@kitchen-a.test',
      name: 'Cashier',
      role: 'owner',
      tenantId: fixture.a.tenantId,
      tenantSlug: 'kitchen-a',
      tenantName: 'kitchen-a',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

/** A money amount in thousandths of the dinar, as an integer. */
function toMinor(text: string): number {
  const negative = text.startsWith('-')
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const minor = Number(whole) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return negative ? -minor : minor
}

async function sqlRows<Row extends object>(text: string, values: unknown[] = []): Promise<Row[]> {
  return (await pg.query<Row>(text, values)).rows
}

async function seedLedger(tenant: UomTenantFixture): Promise<LedgerFixture> {
  const fiscalYearId = randomUUID()
  // The year covers today: a voucher of the sale is posted inside it.
  await pg.query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenant.tenantId],
  )
  const accounts = {} as Record<LedgerAccount, string>
  for (const definition of LEDGER_DEFINITIONS) {
    const accountId = randomUUID()
    await pg.query(
      `INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, currency)
       VALUES ($1, $2, $3, $4, $5, $6, 'KWD')`,
      [accountId, tenant.tenantId, definition.name, definition.number, definition.rootType, definition.accountType],
    )
    accounts[definition.key] = accountId
  }
  await pg.query(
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
  await pg.query(
    `INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
     VALUES ($1, 'Cash', 'cash', 'cash', $2, true, 1), ($1, 'Card', 'bank', 'card', $3, true, 2)`,
    [tenant.tenantId, accounts.cash, accounts.card],
  )
  return { fiscalYearId, accounts }
}

/** A register and an open shift of the owner on it. */
async function seedOpenShift(tenant: UomTenantFixture): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await pg.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
       allow_rate_change, allow_discount_change, max_discount_percent)
     VALUES ($1, $2, 'Register', $3, $4, 'active', true, true, '100')`,
    [profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId],
  )
  await pg.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, profileId, tenant.userId],
  )
  await pg.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
    [openingEntryId, tenant.tenantId, 'OPEN-VOID-' + caseSeq, profileId, tenant.userId, tenant.warehouseId, tenant.branchId],
  )
  await pg.query(
    `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
     VALUES ($1, $2, 'cash', '100.000')`,
    [tenant.tenantId, openingEntryId],
  )
  return openingEntryId
}

/** One company with an active ledger and an open shift. */
async function newRetailContext(label: string): Promise<RetailContext> {
  caseSeq += 1
  mockSession = null
  const tenant = await createUomTenant(pg, 'uom-void-' + label + '-' + caseSeq)
  const ledger = await seedLedger(tenant)
  const shiftId = await seedOpenShift(tenant)
  return { tenant, ledger, shiftId }
}

/** One company without a ledger (the sales-order invoices of this suite post nothing). */
async function newBareContext(label: string): Promise<BareContext> {
  caseSeq += 1
  mockSession = null
  return { tenant: await createUomTenant(pg, 'uom-void-' + label + '-' + caseSeq) }
}

/** One v1 cart line that sells a carton (or another unit) of an item. */
function unitLine(itemId: string, itemUnitId: string, fields: Record<string, unknown>): Record<string, unknown> {
  return { itemId, name: 'Fixture', itemUnitId, unitVersion: 1, ...fields }
}

/** One carton of the W fixture, at its derived price of 24 x 0.350. */
function cartonOfW(w: ReferenceFixture, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return unitLine(w.itemId, requireId(w.cartonMappingId, 'W carton mapping'), {
    quantity: '1', unitPrice: '8.400', total: '8.400', ...fields,
  })
}

/** Sells the lines through the real checkout and answers the id of the invoice. */
async function sellRetail(
  ctx: RetailContext,
  lines: Record<string, unknown>[],
  totals: { subtotal: string; total: string },
): Promise<string> {
  mockSession = makeSession(ctx.tenant)
  const response = mustRespond(await createSaleRoute(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      uomContractVersion: 1,
      warehouseId: ctx.tenant.warehouseId,
      posOpeningEntryId: ctx.shiftId,
      cartItems: lines,
      subtotal: totals.subtotal,
      discount: '0',
      tax: '0',
      total: totals.total,
      payments: [{ method: 'cash', amount: totals.total }],
    }),
  })), 'createSale')
  const text = await response.text()
  if (response.status !== 200) throw new Error('POST /api/sales answered ' + response.status + ': ' + text.slice(0, 400))
  const body = JSON.parse(text) as { id?: unknown }
  if (typeof body.id !== 'string' || body.id.length === 0) throw new Error('POST /api/sales returned no sale id')
  return body.id
}

/** The void of a sale through the real handler, with the error contract asked for. */
async function voidSaleAs(session: CompanySession, saleId: string, voidReason = 'T101 void'): Promise<Response> {
  mockSession = session
  return mustRespond(await voidSaleRoute(new NextRequest('http://localhost/api/sales/' + saleId, {
    method: 'PUT',
    headers: { ...errorContractHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ voidReason }),
  }), { params: Promise.resolve({ id: saleId }) }), 'voidSale')
}

async function readSaleAs(session: CompanySession, saleId: string): Promise<{ status: number; body: ReadSaleBody }> {
  mockSession = session
  const response = mustRespond(await readSaleRoute(new NextRequest('http://localhost/api/sales/' + saleId), {
    params: Promise.resolve({ id: saleId }),
  }), 'readSale')
  const status = response.status
  return { status, body: (await response.json()) as ReadSaleBody }
}

async function readErrorBody(response: Response): Promise<ErrorBody> {
  const text = await response.text()
  try {
    return JSON.parse(text) as ErrorBody
  } catch {
    return { error: text.slice(0, 300) }
  }
}

function refusalCode(body: ErrorBody): unknown {
  return body.issue?.code ?? body.code
}

async function expectRefusal(response: Response, status: number, code: string): Promise<void> {
  const body = await readErrorBody(response)
  expect({
    status: response.status,
    code: refusalCode(body),
    usableError: typeof body.error === 'string' && body.error.trim().length > 0,
  }).toEqual({ status, code, usableError: true })
}

async function stockOf(tenant: UomTenantFixture, itemId: string): Promise<StockRow> {
  const result = await sqlRows<StockRow>(
    `SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock
     WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
    [tenant.tenantId, tenant.warehouseId, itemId],
  )
  return result[0]
}

async function movementsOfSale(tenantId: string, saleId: string): Promise<MovementRow[]> {
  return sqlRows<MovementRow>(
    `SELECT item_id, type::text AS type, quantity::text AS quantity, reference_type, reference_id,
            warehouse_id, branch_id
     FROM stock_movements WHERE tenant_id = $1 AND reference_id = $2
     ORDER BY reference_type ASC, item_id ASC, id ASC`,
    [tenantId, saleId],
  )
}

async function saleItemsOf(tenantId: string, saleId: string): Promise<SaleItemRow[]> {
  return sqlRows<SaleItemRow>(
    `SELECT id, item_id, item_unit_id, unit_code, conversion_factor::text AS conversion_factor, unit_version,
            quantity::text AS quantity, base_quantity::text AS base_quantity,
            line_cogs::text AS line_cogs, returned_cogs::text AS returned_cogs
     FROM sale_items WHERE tenant_id = $1 AND sale_id = $2 ORDER BY item_id ASC, id ASC`,
    [tenantId, saleId],
  )
}

async function saleStatusOf(tenantId: string, saleId: string): Promise<string | undefined> {
  const result = await sqlRows<{ status: string }>(
    'SELECT status::text AS status FROM sales WHERE tenant_id = $1 AND id = $2',
    [tenantId, saleId],
  )
  return result[0]?.status
}

/**
 * Redefines a carton (a new factor, a new version by the trigger of the
 * migration) and then deactivates it, the way an owner retires a unit after
 * invoices were written with it.
 */
async function redefineAndDeactivate(tenantId: string, mappingId: string, newFactor: string): Promise<MappingRow> {
  await pg.query(
    'UPDATE item_units SET conversion_factor = $1 WHERE tenant_id = $2 AND id = $3',
    [newFactor, tenantId, mappingId],
  )
  await pg.query(
    'UPDATE item_units SET is_active = false, is_default_purchase = false WHERE tenant_id = $1 AND id = $2',
    [tenantId, mappingId],
  )
  const after = await sqlRows<MappingRow>(
    'SELECT conversion_factor::text AS conversion_factor, is_active, version FROM item_units WHERE tenant_id = $1 AND id = $2',
    [tenantId, mappingId],
  )
  return after[0]
}

async function ledgerSides(ctx: RetailContext): Promise<Record<LedgerAccount, Sides>> {
  const sides = {} as Record<LedgerAccount, Sides>
  for (const definition of LEDGER_DEFINITIONS) {
    const result = await sqlRows<Sides>(
      `SELECT COALESCE(SUM(debit), 0)::numeric(18,3)::text AS debit,
              COALESCE(SUM(credit), 0)::numeric(18,3)::text AS credit
       FROM gl_entries WHERE tenant_id = $1 AND account_id = $2`,
      [ctx.tenant.tenantId, ctx.ledger.accounts[definition.key]],
    )
    sides[definition.key] = result[0]
  }
  return sides
}

/** The sides of the reversal rows alone ("Reversal:" remarks) of one account. */
async function reversalSides(ctx: RetailContext, account: LedgerAccount): Promise<Sides> {
  const result = await sqlRows<Sides>(
    `SELECT COALESCE(SUM(debit), 0)::numeric(18,3)::text AS debit,
            COALESCE(SUM(credit), 0)::numeric(18,3)::text AS credit
     FROM gl_entries WHERE tenant_id = $1 AND account_id = $2 AND remarks LIKE 'Reversal:%'`,
    [ctx.tenant.tenantId, ctx.ledger.accounts[account]],
  )
  return result[0]
}

function expectNetZero(sides: Record<LedgerAccount, Sides>, accounts: LedgerAccount[]): void {
  for (const account of accounts) {
    expect({ account, net: toMinor(sides[account].debit) - toMinor(sides[account].credit) })
      .toEqual({ account, net: 0 })
  }
}

/** Every voucher of the company debits exactly what it credits. */
async function expectEveryVoucherBalanced(tenantId: string): Promise<number> {
  const vouchers = await sqlRows<{ voucher_type: string; voucher_id: string; debit: string; credit: string }>(
    `SELECT voucher_type, voucher_id,
            SUM(debit)::numeric(18,3)::text AS debit, SUM(credit)::numeric(18,3)::text AS credit
     FROM gl_entries WHERE tenant_id = $1
     GROUP BY voucher_type, voucher_id ORDER BY voucher_type, voucher_id`,
    [tenantId],
  )
  expect(vouchers.length).toBeGreaterThan(0)
  for (const voucher of vouchers) {
    expect({
      voucherType: voucher.voucher_type,
      voucherId: voucher.voucher_id,
      balanced: toMinor(voucher.debit) === toMinor(voucher.credit),
    }).toEqual({ voucherType: voucher.voucher_type, voucherId: voucher.voucher_id, balanced: true })
  }
  return vouchers.length
}

async function glRowCount(tenantId: string): Promise<number> {
  return tableCount(pg, 'gl_entries', tenantId)
}

/** The statements of the SQL log that satisfy the predicate, as indexes of the log. */
function findStatements(predicate: (text: string) => boolean, from = 0): number[] {
  const indexes: number[] = []
  for (let index = from; index < mockSqlLog.length; index += 1) {
    if (predicate(mockSqlLog[index].text.toLowerCase())) indexes.push(index)
  }
  return indexes
}

function firstStatement(predicate: (text: string) => boolean, from = 0): number {
  const indexes = findStatements(predicate, from)
  return indexes.length > 0 ? indexes[0] : -1
}

/** Every point exists and the points come in the order given. */
function expectAscending(points: Array<{ label: string; index: number }>): void {
  for (const point of points) {
    expect({ label: point.label, found: point.index >= 0 }).toEqual({ label: point.label, found: true })
  }
  for (let position = 1; position < points.length; position += 1) {
    const before = points[position - 1]
    const after = points[position]
    expect({ before: before.label, after: after.label, ordered: before.index < after.index })
      .toEqual({ before: before.label, after: after.label, ordered: true })
  }
}

const isItemsKeyShare = (text: string): boolean => text.includes('from "items"') && /for key share/.test(text)
const isItemsLockPass = (text: string): boolean =>
  /^select "id" from "items"/.test(text) && /for key share/.test(text) && /order by "items"\."id" asc/.test(text)
const isStockLockPass = (text: string): boolean =>
  /^select "id" from "warehouse_stock"/.test(text) && /for update/.test(text)
  && /order by "warehouse_stock"\."item_id" asc/.test(text)
const isSerialLockPass = (text: string): boolean =>
  /^select "id" from "item_serial_numbers"/.test(text) && /for update/.test(text)
  && /order by "item_serial_numbers"\."id" asc/.test(text)
const isStockMovementInsert = (text: string): boolean => /^insert into "stock_movements"/.test(text)
const isLedgerStatement = (text: string): boolean => text.includes('"gl_entries"')
const isItemUnitRead = (text: string): boolean => text.includes('"item_units"')

/** The ids the statement carries as parameters, in the order they were bound. */
function boundIds(index: number, ids: string[]): string[] {
  return mockSqlLog[index].values.filter((value): value is string => typeof value === 'string' && ids.includes(value))
}

/** The items of the stock movements the void inserted, in the order they were written. */
function insertedMovementItems(ids: string[]): string[] {
  const written: string[] = []
  for (const index of findStatements(isStockMovementInsert)) {
    const bound = boundIds(index, ids)
    expect(bound).toHaveLength(1)
    written.push(bound[0])
  }
  return written
}

beforeAll(async () => {
  prevRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pg = await createMigratedPglite()
}, 300000)

afterAll(async () => {
  if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = prevRole
  __resetAppRoleCheckForTests()
  mockSession = null
  if (pg) await pg.close()
})

describe('T101 sale void: the physical restore of the saved base quantity (018 Slice 2T / T110)', () => {
  it('1. restores 24 pieces and 6.000 of cost after the factor, the mapping and the cost changed, and refuses a second void without a write', async () => {
    const ctx = await newRetailContext('hist')
    const w = await seedReferenceFixture(pg, ctx.tenant, 'W')
    const cartonId = requireId(w.cartonMappingId, 'W carton mapping')
    expect((await stockOf(ctx.tenant, w.itemId)).current).toBe('48.000')

    const saleId = await sellRetail(ctx, [cartonOfW(w)], { subtotal: '8.400', total: '8.400' })
    expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '24.000', reserved: '0.000' })
    expect(await saleItemsOf(ctx.tenant.tenantId, saleId)).toMatchObject([{
      item_id: w.itemId,
      item_unit_id: cartonId,
      unit_code: 'carton',
      conversion_factor: '24.000000000',
      unit_version: 1,
      quantity: '1.000',
      base_quantity: '24.000',
      line_cogs: '6.000',
    }])
    const glRowsAfterSale = await glRowCount(ctx.tenant.tenantId)
    expect(glRowsAfterSale).toBeGreaterThan(0)

    // The carton is redefined and retired, and the cost of the item rises: none of it may reach the void.
    const mapping = await redefineAndDeactivate(ctx.tenant.tenantId, cartonId, '20')
    expect(mapping).toMatchObject({ conversion_factor: '20.000000000', is_active: false })
    expect(mapping.version).toBeGreaterThan(1)
    await pg.query('UPDATE items SET cost_price = $1 WHERE tenant_id = $2 AND id = $3', ['0.400', ctx.tenant.tenantId, w.itemId])

    mockSqlLog.length = 0
    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId)
    expect(voided.status).toBe(200)
    expect(((await voided.json()) as { status?: unknown }).status).toBe('void')

    // 24 stored pieces come back (24 + 24 = 48), never 20 and never the new cost.
    expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '48.000', reserved: '0.000' })
    expect(await saleStatusOf(ctx.tenant.tenantId, saleId)).toBe('void')
    const movements = await movementsOfSale(ctx.tenant.tenantId, saleId)
    expect(movements.filter(row => row.reference_type === 'sale_void')).toEqual([{
      item_id: w.itemId,
      type: 'in',
      quantity: '24.000',
      reference_type: 'sale_void',
      reference_id: saleId,
      warehouse_id: ctx.tenant.warehouseId,
      branch_id: ctx.tenant.branchId,
    }])
    expect(movements.filter(row => row.reference_type === 'sale')).toHaveLength(1)

    // The line keeps the snapshot and the cost it was sold with.
    expect(await saleItemsOf(ctx.tenant.tenantId, saleId)).toMatchObject([{
      conversion_factor: '24.000000000', base_quantity: '24.000', line_cogs: '6.000',
    }])

    // The ledger reverses exactly the 6.000 the line froze, not 24 x 0.400 = 9.600.
    const sides = await ledgerSides(ctx)
    expect(sides.cogs).toEqual({ debit: '6.000', credit: '6.000' })
    expect(sides.stock).toEqual({ debit: '6.000', credit: '6.000' })
    expect(await reversalSides(ctx, 'cogs')).toEqual({ debit: '0.000', credit: '6.000' })
    expect(await reversalSides(ctx, 'stock')).toEqual({ debit: '6.000', credit: '0.000' })
    expectNetZero(sides, ['cogs', 'stock', 'income', 'cash', 'receivable'])
    await expectEveryVoucherBalanced(ctx.tenant.tenantId)
    expect(await glRowCount(ctx.tenant.tenantId)).toBe(glRowsAfterSale * 2)

    // The void never reads the live factor of a mapping.
    expect(mockSqlLog.filter(statement => isItemUnitRead(statement.text.toLowerCase())).map(statement => statement.text))
      .toEqual([])

    // The same void again is refused and writes nothing at all.
    const afterFirst = await captureTenantSnapshot(pg, ctx.tenant.tenantId, VOID_GUARDED_TABLES)
    const serialMovementsBefore = await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)
    const again = await voidSaleAs(makeSession(ctx.tenant), saleId)
    await expectRefusal(again, 400, 'SALE_ALREADY_VOIDED')
    await expectUnchanged(pg, ctx.tenant.tenantId, afterFirst)
    expect(await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)).toBe(serialMovementsBefore)
  })

  it('2. voids a mixed-unit invoice (one carton + five pieces of W, twelve pieces of W12) once per item, in item order, locking before writing and writing before the ledger', async () => {
    const ctx = await newRetailContext('mixed')
    const w = await seedReferenceFixture(pg, ctx.tenant, 'W')
    const w12 = await seedReferenceFixture(pg, ctx.tenant, 'W12')
    const wCartonId = requireId(w.cartonMappingId, 'W carton mapping')
    const w12CartonId = requireId(w12.cartonMappingId, 'W12 carton mapping')

    const saleId = await sellRetail(ctx, [
      cartonOfW(w),
      unitLine(w.itemId, w.baseMappingId, { quantity: '5', unitPrice: '0.350', total: '1.750' }),
      unitLine(w12.itemId, w12.baseMappingId, { quantity: '12', unitPrice: '0.350', total: '4.200' }),
    ], { subtotal: '14.350', total: '14.350' })
    // 48 - 24 - 5 = 19 and 24 - 12 = 12.
    expect((await stockOf(ctx.tenant, w.itemId)).current).toBe('19.000')
    expect((await stockOf(ctx.tenant, w12.itemId)).current).toBe('12.000')
    expect((await saleItemsOf(ctx.tenant.tenantId, saleId)).map(row => row.line_cogs).sort())
      .toEqual(['1.250', '3.000', '6.000'])

    await redefineAndDeactivate(ctx.tenant.tenantId, wCartonId, '20')
    await redefineAndDeactivate(ctx.tenant.tenantId, w12CartonId, '10')

    mockSqlLog.length = 0
    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId)
    expect(voided.status).toBe(200)

    // One grouped movement per item: 29 pieces of W (24 + 5) and 12 pieces of W12.
    expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '48.000', reserved: '0.000' })
    expect(await stockOf(ctx.tenant, w12.itemId)).toEqual({ current: '24.000', reserved: '0.000' })
    const restored = (await movementsOfSale(ctx.tenant.tenantId, saleId))
      .filter(row => row.reference_type === 'sale_void')
      .map(row => ({ item_id: row.item_id, type: row.type, quantity: row.quantity }))
    const expectedRestored = [
      { item_id: w.itemId, type: 'in', quantity: '29.000' },
      { item_id: w12.itemId, type: 'in', quantity: '12.000' },
    ].sort((left, right) => (left.item_id < right.item_id ? -1 : 1))
    expect(restored).toEqual(expectedRestored)

    // The movements are written in ascending item order, one statement per item.
    const itemIds = [w.itemId, w12.itemId]
    const sortedItemIds = [...itemIds].sort()
    expect(insertedMovementItems(itemIds)).toEqual(sortedItemIds)

    // The cost of the 41 pieces (10.250 = 7.250 + 3.000) is reversed from the saved lines.
    const sides = await ledgerSides(ctx)
    expect(sides.cogs).toEqual({ debit: '10.250', credit: '10.250' })
    expect(sides.stock).toEqual({ debit: '10.250', credit: '10.250' })
    expectNetZero(sides, ['cogs', 'stock', 'income', 'cash', 'receivable'])
    await expectEveryVoucherBalanced(ctx.tenant.tenantId)

    // Lock order: items FOR KEY SHARE -> warehouse_stock FOR UPDATE -> stock_movements insert -> ledger.
    const itemsPass = firstStatement(isItemsLockPass)
    const stockPass = firstStatement(isStockLockPass)
    const firstMovement = firstStatement(isStockMovementInsert)
    const firstLedger = firstStatement(isLedgerStatement)
    expectAscending([
      { label: 'items FOR KEY SHARE (11a)', index: itemsPass },
      { label: 'warehouse_stock FOR UPDATE (11c)', index: stockPass },
      { label: 'stock_movements insert (12)', index: firstMovement },
      { label: 'gl_entries (13)', index: firstLedger },
    ])
    // Both passes lock their rows in ascending item order, and no item lock comes after the first write.
    expect(boundIds(itemsPass, itemIds)).toEqual(sortedItemIds)
    expect(boundIds(stockPass, itemIds)).toEqual(sortedItemIds)
    for (const index of findStatements(isItemsKeyShare)) expect(index).toBeLessThan(firstMovement)
    // Every stock movement is written before the first ledger statement.
    for (const index of findStatements(isStockMovementInsert)) expect(index).toBeLessThan(firstLedger)
    expect(mockSqlLog.filter(statement => isItemUnitRead(statement.text.toLowerCase())).map(statement => statement.text))
      .toEqual([])
  })

  it('3. refuses the void while a 3-piece return is active, and voids the whole carton once the return is cancelled', async () => {
    const ctx = await newRetailContext('return')
    const w = await seedReferenceFixture(pg, ctx.tenant, 'W')
    const saleId = await sellRetail(ctx, [cartonOfW(w)], { subtotal: '8.400', total: '8.400' })
    const [originalLine] = await saleItemsOf(ctx.tenant.tenantId, saleId)
    expect(originalLine).toMatchObject({ base_quantity: '24.000', line_cogs: '6.000' })

    // A return of three pieces written directly, with the snapshot and the cost of a real return line (migration 0183).
    const header = await sqlRows<{ id: string }>(
      `INSERT INTO sales (
         tenant_id, invoice_no, warehouse_id, branch_id, original_branch_id,
         subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, return_against
       ) VALUES ($1, $2, $3, $4, $4, '-1.050', '0.000', '0.000', '-1.050', '-1.050', 'completed', true, $5)
       RETURNING id`,
      [ctx.tenant.tenantId, 'RET-VOID-' + caseSeq, ctx.tenant.warehouseId, ctx.tenant.branchId, saleId],
    )
    const returnId = header[0].id
    await pg.query(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
         item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture W', '-3.000', '0.350', '-1.050',
         '0.000', '0.000', '0.00', $4, NULL, '0.750',
         $5, 'pcs', 'pcs', '1', '1.0000', 1, '-3.000'
       )`,
      [ctx.tenant.tenantId, returnId, w.itemId, originalLine.id, w.baseMappingId],
    )

    const active = await readSaleAs(makeSession(ctx.tenant), saleId)
    expect(active.status).toBe(200)
    expect(active.body.returns).toHaveLength(1)
    const activeReturnItems = active.body.returns?.[0]?.items ?? []
    expect(activeReturnItems).toHaveLength(1)
    expect(activeReturnItems[0].originalSaleItemId).toBe(originalLine.id)
    expect(typeof activeReturnItems[0].baseQuantity).toBe('string')
    expect(parseBaseQuantityText(activeReturnItems[0].baseQuantity, { allowNegative: true }).mills).toBe(BigInt(-3000))

    // The void is refused before the first write, and nothing changes.
    const beforeRefusal = await captureTenantSnapshot(pg, ctx.tenant.tenantId, VOID_GUARDED_TABLES)
    const serialMovementsBefore = await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)
    const refused = await voidSaleAs(makeSession(ctx.tenant), saleId)
    await expectRefusal(refused, 409, 'SALE_HAS_ACTIVE_RETURN')
    await expectUnchanged(pg, ctx.tenant.tenantId, beforeRefusal)
    expect(await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)).toBe(serialMovementsBefore)
    expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '24.000', reserved: '0.000' })
    const glRowsBeforeVoid = await glRowCount(ctx.tenant.tenantId)

    // The return is cancelled: the allowance is rebuilt from the active returns only, which are none.
    await pg.query("UPDATE sales SET status = 'void' WHERE tenant_id = $1 AND id = $2", [ctx.tenant.tenantId, returnId])
    const rebuilt = await readSaleAs(makeSession(ctx.tenant), saleId)
    expect(rebuilt.status).toBe(200)
    expect(rebuilt.body.returns).toEqual([])

    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId)
    expect(voided.status).toBe(200)

    // The whole carton comes back (the three returned pieces were never put back), and the 6.000 is reversed once.
    expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '48.000', reserved: '0.000' })
    expect((await movementsOfSale(ctx.tenant.tenantId, saleId)).filter(row => row.reference_type === 'sale_void'))
      .toMatchObject([{ type: 'in', quantity: '24.000' }])
    const sides = await ledgerSides(ctx)
    expect(sides.cogs).toEqual({ debit: '6.000', credit: '6.000' })
    expect(sides.stock).toEqual({ debit: '6.000', credit: '6.000' })
    expect(await glRowCount(ctx.tenant.tenantId)).toBe(glRowsBeforeVoid * 2)
    await expectEveryVoucherBalanced(ctx.tenant.tenantId)
  })
})

describe('T101 sales-order invoice void: eligible and cancelled orders', () => {
  async function createAndConfirmOrder(tenant: UomTenantFixture, items: Array<Record<string, unknown>>): Promise<string> {
    mockSession = makeSession(tenant)
    const createRes = mustRespond(await createSalesOrderRoute(new NextRequest('http://localhost/api/sales-orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerId: tenant.customerId, warehouseId: tenant.warehouseId, uomContractVersion: 1, items }),
    })), 'createSalesOrder')
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as { id?: unknown }
    if (typeof created.id !== 'string') throw new Error('The sales order was created without an id')
    const orderId = created.id

    mockSession = makeSession(tenant)
    const confirmRes = mustRespond(await updateSalesOrderRoute(
      new NextRequest('http://localhost/api/sales-orders/' + orderId, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'confirmed' }),
      }),
      { params: Promise.resolve({ id: orderId }) },
    ), 'confirmSalesOrder')
    expect(confirmRes.status).toBe(200)
    return orderId
  }

  async function cancelOrder(tenant: UomTenantFixture, orderId: string): Promise<Response> {
    mockSession = makeSession(tenant)
    return mustRespond(await updateSalesOrderRoute(
      new NextRequest('http://localhost/api/sales-orders/' + orderId, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: 'Cancel the remaining carton' }),
      }),
      { params: Promise.resolve({ id: orderId }) },
    ), 'cancelSalesOrder')
  }

  async function invoiceOrder(tenant: UomTenantFixture, orderId: string, fulfilledQuantities: Record<string, number>): Promise<string> {
    mockSession = makeSession(tenant)
    const response = mustRespond(await createSalesOrderInvoiceRoute(
      new NextRequest('http://localhost/api/sales-orders/' + orderId + '/create-invoice', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fulfilledQuantities }),
      }),
      { params: Promise.resolve({ id: orderId }) },
    ), 'createSalesOrderInvoice')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { sale?: { id?: unknown } | null }
    if (typeof body.sale?.id !== 'string') throw new Error('The invoice response carries no sale id')
    return body.sale.id
  }

  async function orderLinesOf(tenantId: string, orderId: string): Promise<OrderLineRow[]> {
    return sqlRows<OrderLineRow>(
      `SELECT id, quantity::text AS quantity, base_quantity::text AS base_quantity,
              fulfilled_quantity::text AS fulfilled_quantity,
              fulfilled_base_quantity::text AS fulfilled_base_quantity
       FROM sales_order_items WHERE tenant_id = $1 AND sales_order_id = $2 ORDER BY id ASC`,
      [tenantId, orderId],
    )
  }

  async function orderStatusOf(tenantId: string, orderId: string): Promise<string | undefined> {
    const result = await sqlRows<{ status: string }>(
      'SELECT status::text AS status FROM sales_orders WHERE tenant_id = $1 AND id = $2',
      [tenantId, orderId],
    )
    return result[0]?.status
  }

  /** Two cartons of WD ordered and confirmed, one carton invoiced, and the carton redefined and retired afterwards. */
  async function orderWithOneInvoicedCarton(label: string) {
    const ctx = await newBareContext(label)
    const wd = await seedReferenceFixture(pg, ctx.tenant, 'WD')
    const cartonId = requireId(wd.cartonMappingId, 'WD carton mapping')
    await setStock(pg, ctx.tenant.tenantId, ctx.tenant.warehouseId, wd.itemId, '96.000', '0.000')

    const orderId = await createAndConfirmOrder(ctx.tenant, [
      { itemId: wd.itemId, itemName: 'WD Carton', quantity: 2, unitPrice: 7.8, itemUnitId: cartonId, unitVersion: 1 },
    ])
    const [line] = await orderLinesOf(ctx.tenant.tenantId, orderId)
    expect(line).toMatchObject({ base_quantity: '48.000', fulfilled_quantity: '0.000', fulfilled_base_quantity: '0.000' })
    expect(await stockOf(ctx.tenant, wd.itemId)).toEqual({ current: '96.000', reserved: '48.000' })

    const saleId = await invoiceOrder(ctx.tenant, orderId, { [line.id]: 1 })
    expect(await orderStatusOf(ctx.tenant.tenantId, orderId)).toBe('partially_fulfilled')
    expect(await stockOf(ctx.tenant, wd.itemId)).toEqual({ current: '72.000', reserved: '24.000' })
    expect((await orderLinesOf(ctx.tenant.tenantId, orderId))[0])
      .toMatchObject({ fulfilled_quantity: '1.000', fulfilled_base_quantity: '24.000' })

    // The live carton changes after the invoice: the void must still restore the 24 stored pieces.
    await redefineAndDeactivate(ctx.tenant.tenantId, cartonId, '20')
    return { ctx, wd, orderId, saleId, lineId: line.id }
  }

  it('4a. voids the invoice of an eligible (partially fulfilled) order: stock, reservation, counters and status are restored', async () => {
    const { ctx, wd, orderId, saleId, lineId } = await orderWithOneInvoicedCarton('so-eligible')

    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId, 'Void the invoiced carton')
    expect(voided.status).toBe(200)

    expect(await stockOf(ctx.tenant, wd.itemId)).toEqual({ current: '96.000', reserved: '48.000' })
    expect((await orderLinesOf(ctx.tenant.tenantId, orderId))[0]).toMatchObject({
      id: lineId, base_quantity: '48.000', fulfilled_quantity: '0.000', fulfilled_base_quantity: '0.000',
    })
    expect(await orderStatusOf(ctx.tenant.tenantId, orderId)).toBe('confirmed')
    expect(await saleStatusOf(ctx.tenant.tenantId, saleId)).toBe('void')
    expect((await movementsOfSale(ctx.tenant.tenantId, saleId)).filter(row => row.reference_type === 'sale_void'))
      .toMatchObject([{ item_id: wd.itemId, type: 'in', quantity: '24.000' }])

    const afterVoid = await captureTenantSnapshot(pg, ctx.tenant.tenantId, [
      'sales', 'sale_items', 'sales_orders', 'sales_order_items', 'warehouse_stock', 'stock_movements', 'gl_entries',
    ])
    const again = await voidSaleAs(makeSession(ctx.tenant), saleId, 'Void the invoiced carton')
    await expectRefusal(again, 400, 'SALE_ALREADY_VOIDED')
    await expectUnchanged(pg, ctx.tenant.tenantId, afterVoid)
  })

  it('4b. voids the invoice of a cancelled order: stock and counters come back, the reservation and the status do not', async () => {
    const { ctx, wd, orderId, saleId, lineId } = await orderWithOneInvoicedCarton('so-cancelled')

    // The remaining carton is cancelled: its reservation is released with the order.
    const cancelled = await cancelOrder(ctx.tenant, orderId)
    expect(cancelled.status).toBe(200)
    expect(await orderStatusOf(ctx.tenant.tenantId, orderId)).toBe('cancelled')
    expect(await stockOf(ctx.tenant, wd.itemId)).toEqual({ current: '72.000', reserved: '0.000' })

    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId, 'Void after the order was cancelled')
    expect(voided.status).toBe(200)

    // The 24 pieces return to the shelf, the counters of the source line return to zero,
    // and a cancelled order neither reserves again nor leaves its status.
    expect(await stockOf(ctx.tenant, wd.itemId)).toEqual({ current: '96.000', reserved: '0.000' })
    expect((await orderLinesOf(ctx.tenant.tenantId, orderId))[0]).toMatchObject({
      id: lineId, fulfilled_quantity: '0.000', fulfilled_base_quantity: '0.000',
    })
    expect(await orderStatusOf(ctx.tenant.tenantId, orderId)).toBe('cancelled')
    expect(await saleStatusOf(ctx.tenant.tenantId, saleId)).toBe('void')
    expect((await movementsOfSale(ctx.tenant.tenantId, saleId)).filter(row => row.reference_type === 'sale_void'))
      .toMatchObject([{ item_id: wd.itemId, type: 'in', quantity: '24.000' }])
  })
})

describe('T101 sale void: the original serial numbers', () => {
  it('5. gives back the twelve original serials of a carton in id order after the carton was redefined and retired, once', async () => {
    const ctx = await newRetailContext('serial')
    const s = await seedReferenceFixture(pg, ctx.tenant, 'S')
    const cartonId = requireId(s.cartonMappingId, 'S carton mapping')
    expect(s.serialIds).toHaveLength(12)

    const saleId = await sellRetail(ctx, [
      unitLine(s.itemId, cartonId, {
        quantity: '1', unitPrice: '120.000', total: '120.000',
        conversionFactor: '12', baseQuantity: '12', serialNumberIds: s.serialIds,
      }),
    ], { subtotal: '120.000', total: '120.000' })
    expect((await stockOf(ctx.tenant, s.itemId)).current).toBe('0.000')
    expect((await saleItemsOf(ctx.tenant.tenantId, saleId))[0]).toMatchObject({ base_quantity: '12.000', line_cogs: '72.000' })
    const sold = await sqlRows<{ id: string; status: string }>(
      'SELECT id, status::text AS status FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 ORDER BY id',
      [ctx.tenant.tenantId, s.itemId],
    )
    expect(sold.map(row => row.status)).toEqual(s.serialIds.map(() => 'sold'))

    await redefineAndDeactivate(ctx.tenant.tenantId, cartonId, '10')

    mockSqlLog.length = 0
    const voided = await voidSaleAs(makeSession(ctx.tenant), saleId)
    expect(voided.status).toBe(200)

    // The 12 stored pieces come back (not 10), and every original serial is available again.
    expect(await stockOf(ctx.tenant, s.itemId)).toEqual({ current: '12.000', reserved: '0.000' })
    const restoredSerials = await sqlRows<{ id: string; status: string }>(
      'SELECT id, status::text AS status FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 ORDER BY id',
      [ctx.tenant.tenantId, s.itemId],
    )
    expect(restoredSerials.map(row => row.id)).toEqual([...s.serialIds].sort())
    expect(restoredSerials.map(row => row.status)).toEqual(s.serialIds.map(() => 'available'))
    const serialMovements = await sqlRows<SerialMovementRow>(
      `SELECT serial_number_id, from_status::text AS from_status, to_status::text AS to_status, reference_type, reference_id
       FROM serial_number_movements WHERE tenant_id = $1 AND reference_type = 'sale_void' ORDER BY serial_number_id`,
      [ctx.tenant.tenantId],
    )
    expect(serialMovements).toEqual([...s.serialIds].sort().map(serialId => ({
      serial_number_id: serialId, from_status: 'sold', to_status: 'available',
      reference_type: 'sale_void', reference_id: saleId,
    })))
    expect((await movementsOfSale(ctx.tenant.tenantId, saleId)).filter(row => row.reference_type === 'sale_void'))
      .toMatchObject([{ item_id: s.itemId, type: 'in', quantity: '12.000' }])
    const sides = await ledgerSides(ctx)
    expect(sides.cogs).toEqual({ debit: '72.000', credit: '72.000' })
    expect(sides.stock).toEqual({ debit: '72.000', credit: '72.000' })
    await expectEveryVoucherBalanced(ctx.tenant.tenantId)

    // Lock order: items -> warehouse_stock -> serials (by id) -> the first write -> the ledger.
    const sortedSerialIds = [...s.serialIds].sort()
    const itemsPass = firstStatement(isItemsLockPass)
    const stockPass = firstStatement(isStockLockPass)
    const serialPass = firstStatement(isSerialLockPass)
    const firstMovement = firstStatement(isStockMovementInsert)
    const firstLedger = firstStatement(isLedgerStatement)
    expectAscending([
      { label: 'items FOR KEY SHARE (11a)', index: itemsPass },
      { label: 'warehouse_stock FOR UPDATE (11c)', index: stockPass },
      { label: 'item_serial_numbers FOR UPDATE (11d)', index: serialPass },
      { label: 'stock_movements insert (12)', index: firstMovement },
      { label: 'gl_entries (13)', index: firstLedger },
    ])
    expect(boundIds(serialPass, s.serialIds)).toEqual(sortedSerialIds)
    expect(mockSqlLog.filter(statement => isItemUnitRead(statement.text.toLowerCase())).map(statement => statement.text))
      .toEqual([])

    // A second void adds no serial movement, no stock movement and no ledger row.
    const afterFirst = await captureTenantSnapshot(pg, ctx.tenant.tenantId, VOID_GUARDED_TABLES)
    const serialMovementsAfterFirst = await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)
    expect(serialMovementsAfterFirst).toBe(24)
    const again = await voidSaleAs(makeSession(ctx.tenant), saleId)
    await expectRefusal(again, 400, 'SALE_ALREADY_VOIDED')
    await expectUnchanged(pg, ctx.tenant.tenantId, afterFirst)
    expect(await tableCount(pg, 'serial_number_movements', ctx.tenant.tenantId)).toBe(serialMovementsAfterFirst)
  })
})

describe('T101 delivery split bill void: lock and write order, and atomic rollback on a late ledger failure', () => {
  beforeAll(async () => {
    splitFixture = await seedSplitFixture(pg)
  }, 300000)

  /** A delivery bill of 2.000 with a fee of 0.500: one source line of two units. */
  async function freshDeliveryBill(): Promise<{ orderId: string; source: DeliverySource; updatedAt: Date }> {
    const { a, a1, t7 } = splitFixture
    const orderId = randomUUID()
    await pg.query(
      `INSERT INTO restaurant_orders (id, tenant_id, branch_id, table_id, order_no, status, order_type,
         subtotal, total, updated_at, delivery_fee)
       VALUES ($1, $2, $3, NULL, $4, 'open', 'delivery', 2.000, 2.000, now(), $5)`,
      [orderId, a.tenantId, a1.branchId, orderId, '0.500'],
    )
    await pg.query(
      `UPDATE restaurant_orders SET delivery_policy_state = 'manual', delivery_decision_revision = 1,
         delivery_accepted_at = now() WHERE id = $1`,
      [orderId],
    )
    const sourceId = randomUUID()
    const template = t7.sources[0]
    await pg.query(
      `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, $4, $5, 2, '1.000')`,
      [sourceId, a.tenantId, orderId, template.itemId, template.itemName],
    )
    const updatedAt = await storedOrderVersion(pg, orderId)
    return {
      orderId,
      source: { id: sourceId, itemId: template.itemId, itemName: template.itemName, unitPrice: '1.000' },
      updatedAt,
    }
  }

  async function callSplit(orderId: string, body: object): Promise<Response> {
    mockSession = makeSplitSession(splitFixture)
    return mustRespond(await splitOrderRoute(new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
      method: 'POST',
      headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ id: orderId }) }), 'splitOrder')
  }

  async function confirmEqualSplit(orderId: string, updatedAt: Date): Promise<SavedSplitBody> {
    const draft = { expectedUpdatedAt: updatedAt.toISOString(), mode: 'equal', partCount: 2 }
    const preview = await callSplit(orderId, { ...draft, action: 'preview' })
    expect(preview.status).toBe(200)
    const previewBody = (await preview.json()) as { previewDigest: string }
    const confirmed = await callSplit(orderId, { ...draft, action: 'confirm', previewDigest: previewBody.previewDigest })
    expect(confirmed.status).toBe(200)
    return (await confirmed.json()) as SavedSplitBody
  }

  function partRequestBody(
    orderId: string,
    source: DeliverySource,
    part: SplitPartBody,
    expectedUpdatedAt: string,
    allocationDigest: string,
  ): Record<string, unknown> {
    return {
      cartItems: part.lines.map(line => ({
        restaurantOrderItemId: source.id,
        itemId: source.itemId,
        name: source.itemName,
        unitPrice: source.unitPrice,
        restaurantBillPartLineId: line.id,
        total: line.grossAmount,
        quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
      })),
      restaurantOrderId: orderId,
      restaurantBillPartId: part.id,
      expectedUpdatedAt,
      allocationDigest,
      orderType: 'delivery',
      warehouseId: splitFixture.a1.warehouseId,
      posOpeningEntryId: splitFixture.openings[0].id,
      paymentMethod: 'cash',
      subtotal: part.subtotal,
      total: part.total,
      amountPaid: part.total,
    }
  }

  async function collectPart(body: Record<string, unknown>): Promise<string> {
    mockSession = makeSplitSession(splitFixture)
    const response = mustRespond(await createSaleRoute(new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body),
    })), 'collectPart')
    const text = await response.text()
    if (response.status !== 200) throw new Error('POST /api/sales (part) answered ' + response.status + ': ' + text.slice(0, 400))
    const invoice = JSON.parse(text) as { id?: unknown }
    if (typeof invoice.id !== 'string') throw new Error('The part invoice carries no id')
    return invoice.id
  }

  async function orderState(orderId: string): Promise<{ updatedAt: string; digest: string; status: string }> {
    const result = await sqlRows<{ updated_at: string; split_allocation_digest: string; status: string }>(
      `SELECT to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at, split_allocation_digest, status::text AS status
       FROM restaurant_orders WHERE id = $1`,
      [orderId],
    )
    return {
      updatedAt: new Date(String(result[0].updated_at)).toISOString(),
      digest: String(result[0].split_allocation_digest),
      status: result[0].status,
    }
  }

  async function countOf(table: 'restaurant_bill_parts' | 'restaurant_bill_part_lines', orderId: string): Promise<number> {
    const result = await sqlRows<{ count: string }>(
      'SELECT count(*)::text AS count FROM ' + table + ' WHERE order_id = $1',
      [orderId],
    )
    return Number(result[0].count)
  }

  it('6. locks the split ancestry before the invoice, writes the replacement before the ledger, and rolls everything back when the ledger refuses late', async () => {
    const { a } = splitFixture
    const { orderId, source, updatedAt } = await freshDeliveryBill()
    const saved = await confirmEqualSplit(orderId, updatedAt)
    const [first, second] = saved.split.parts

    // Both parts are collected: the order is settled, and the first part has real ledger entries.
    const firstInvoiceId = await collectPart(partRequestBody(orderId, source, first, saved.updatedAt, saved.split.allocationDigest))
    const afterFirst = await orderState(orderId)
    const secondInvoiceId = await collectPart(partRequestBody(orderId, source, second, afterFirst.updatedAt, afterFirst.digest))
    const settled = await orderState(orderId)
    expect(settled.status).toBe('completed')

    const firstVoucherRows = await sqlRows<{ count: string }>(
      `SELECT count(*)::text AS count FROM gl_entries WHERE tenant_id = $1 AND voucher_type = 'sale' AND voucher_id = $2`,
      [a.tenantId, firstInvoiceId],
    )
    expect(Number(firstVoucherRows[0].count)).toBeGreaterThan(0)
    const years = await sqlRows<{ is_closed: boolean }>('SELECT is_closed FROM fiscal_years WHERE tenant_id = $1', [a.tenantId])
    expect(years.length).toBeGreaterThan(0)
    expect(years.every(year => year.is_closed === false)).toBe(true)
    const firstPaymentIds = (await sqlRows<{ id: string }>('SELECT id FROM payments WHERE tenant_id = $1 AND sale_id = $2', [a.tenantId, firstInvoiceId]))
      .map(row => row.id)
    expect(firstPaymentIds.length).toBeGreaterThan(0)

    const partsBefore = await countOf('restaurant_bill_parts', orderId)
    const linesBefore = await countOf('restaurant_bill_part_lines', orderId)
    expect(partsBefore).toBe(2)
    const linesOfFirstPart = (await sqlRows<{ count: string }>(
      'SELECT count(*)::text AS count FROM restaurant_bill_part_lines WHERE part_id = $1', [first.id],
    ))[0].count
    const outBefore = await sqlRows<{ quantity: string }>(
      `SELECT quantity::text AS quantity FROM stock_movements
       WHERE tenant_id = $1 AND reference_id = $2 AND reference_type = 'sale' AND type = 'out'`,
      [a.tenantId, firstInvoiceId],
    )
    expect(outBefore).toHaveLength(1)

    // (a) The year is closed after the invoices were posted: the ledger refuses at the very end of the void.
    const beforeFailure = await captureTenantSnapshot(pg, a.tenantId, SPLIT_GUARDED_TABLES)
    await pg.query('UPDATE fiscal_years SET is_closed = true WHERE tenant_id = $1', [a.tenantId])
    mockSqlLog.length = 0
    const failed = await voidSaleAs(makeSplitSession(splitFixture), firstInvoiceId, 'The customer cancelled')
    expect(failed.status).toBeGreaterThanOrEqual(400)
    expect(failed.status).not.toBe(200)
    // The replacement part WAS written before the ledger refused (so the rollback below is a real rollback).
    const failedPartInsert = firstStatement(text => /^insert into "restaurant_bill_parts"/.test(text))
    const failedLedger = firstStatement(isLedgerStatement)
    expectAscending([
      { label: 'replacement part insert (12)', index: failedPartInsert },
      { label: 'gl_entries (13)', index: failedLedger },
    ])
    await pg.query('UPDATE fiscal_years SET is_closed = false WHERE tenant_id = $1', [a.tenantId])

    // Nothing of the void or of the replacement survived: not the invoice, the stock, the money, the parts, the digest or the ledger.
    await expectUnchanged(pg, a.tenantId, beforeFailure)
    expect(await saleStatusOf(a.tenantId, firstInvoiceId)).toBe('completed')
    expect(await countOf('restaurant_bill_parts', orderId)).toBe(partsBefore)
    expect(await countOf('restaurant_bill_part_lines', orderId)).toBe(linesBefore)
    expect(await orderState(orderId)).toEqual(settled)

    // (b) The year is open again: the retry succeeds and writes exactly one replacement and one reversal.
    const glRowsBeforeRetry = await glRowCount(a.tenantId)
    mockSqlLog.length = 0
    const retried = await voidSaleAs(makeSplitSession(splitFixture), firstInvoiceId, 'The customer cancelled')
    expect(retried.status).toBe(200)

    expect(await saleStatusOf(a.tenantId, firstInvoiceId)).toBe('void')
    expect(await saleStatusOf(a.tenantId, secondInvoiceId)).toBe('completed')
    expect(await countOf('restaurant_bill_parts', orderId)).toBe(partsBefore + 1)
    expect(await countOf('restaurant_bill_part_lines', orderId)).toBe(linesBefore + Number(linesOfFirstPart))
    const afterRetry = await orderState(orderId)
    expect(afterRetry.status).toBe('closed')
    expect(afterRetry.digest).not.toBe(settled.digest)
    const replacements = await sqlRows<{ id: string; mode: string; total: string }>(
      `SELECT id, mode::text AS mode, total::text AS total FROM restaurant_bill_parts
       WHERE order_id = $1 AND mode = 'remaining'`,
      [orderId],
    )
    expect(replacements).toHaveLength(1)
    expect(replacements[0].total).toBe(first.total)

    const restoredMovements = await sqlRows<{ type: string; quantity: string }>(
      `SELECT type::text AS type, quantity::text AS quantity FROM stock_movements
       WHERE tenant_id = $1 AND reference_id = $2 AND reference_type = 'sale_void'`,
      [a.tenantId, firstInvoiceId],
    )
    expect(restoredMovements).toEqual([{ type: 'in', quantity: outBefore[0].quantity }])
    const voidedPayments = await sqlRows<{ voided: boolean }>(
      'SELECT (voided_at IS NOT NULL) AS voided FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [a.tenantId, firstInvoiceId],
    )
    expect(voidedPayments.length).toBeGreaterThan(0)
    expect(voidedPayments.every(row => row.voided)).toBe(true)

    // The ledger reversed the voided part only, once, and every voucher is balanced.
    const allowedVouchers = [firstInvoiceId, ...firstPaymentIds]
    const reversals = await sqlRows<{ voucher_type: string; voucher_id: string; debit: string; credit: string }>(
      `SELECT voucher_type, voucher_id, SUM(debit)::numeric(18,3)::text AS debit, SUM(credit)::numeric(18,3)::text AS credit
       FROM gl_entries WHERE tenant_id = $1 AND remarks LIKE 'Reversal:%' GROUP BY voucher_type, voucher_id`,
      [a.tenantId],
    )
    expect(reversals.length).toBeGreaterThan(0)
    for (const reversal of reversals) {
      expect({ voucher: reversal.voucher_id, allowed: allowedVouchers.includes(reversal.voucher_id) })
        .toEqual({ voucher: reversal.voucher_id, allowed: true })
      expect(toMinor(reversal.debit)).toBe(toMinor(reversal.credit))
    }
    const glRowsAfterRetry = await glRowCount(a.tenantId)
    expect(glRowsAfterRetry).toBeGreaterThan(glRowsBeforeRetry)
    await expectEveryVoucherBalanced(a.tenantId)

    // The order of the locks and of the writes: Slot 4 < Slot 6 < Slot 11 < Slot 12 < Slot 13.
    const orderLock = firstStatement(text => text.includes('from "restaurant_orders"') && /for no key update/.test(text))
    const partsLockIndexes = findStatements(text =>
      text.includes('from "restaurant_bill_parts"') && /for no key update/.test(text)
      && /order by "restaurant_bill_parts"\."part_no" asc, "restaurant_bill_parts"\."id" asc/.test(text))
    const linesLockIndexes = findStatements(text =>
      text.includes('from "restaurant_bill_part_lines"') && /for update/.test(text)
      && /order by "restaurant_bill_part_lines"\."id" asc/.test(text))
    const salesLock = firstStatement(text => text.includes('from "sales"') && /for update/.test(text))
    const itemsLock = firstStatement(isItemsLockPass)
    const stockLock = firstStatement(isStockLockPass)
    const stockWrite = firstStatement(isStockMovementInsert)
    const partInsert = firstStatement(text => /^insert into "restaurant_bill_parts"/.test(text))
    const lineInsert = firstStatement(text => /^insert into "restaurant_bill_part_lines"/.test(text))
    const digestUpdate = firstStatement(text =>
      /^update "restaurant_orders"/.test(text) && text.includes('"split_allocation_digest"'), Math.max(lineInsert, 0))
    const ledgerStart = firstStatement(isLedgerStatement)
    expect(partsLockIndexes).toHaveLength(1)
    expect(linesLockIndexes).toHaveLength(1)
    expectAscending([
      { label: 'restaurant_orders FOR NO KEY UPDATE', index: orderLock },
      { label: 'restaurant_bill_parts FOR NO KEY UPDATE (Slot 4)', index: partsLockIndexes[0] ?? -1 },
      { label: 'restaurant_bill_part_lines FOR UPDATE (Slot 4)', index: linesLockIndexes[0] ?? -1 },
      { label: 'sales FOR UPDATE (Slot 6)', index: salesLock },
      { label: 'items FOR KEY SHARE (Slot 11)', index: itemsLock },
      { label: 'warehouse_stock FOR UPDATE (Slot 11)', index: stockLock },
      { label: 'stock_movements insert (Slot 11)', index: stockWrite },
      { label: 'replacement part insert (Slot 12)', index: partInsert },
      { label: 'replacement lines insert (Slot 12)', index: lineInsert },
      { label: 'order digest update (Slot 12)', index: digestUpdate },
      { label: 'gl_entries (Slot 13)', index: ledgerStart },
    ])
    // No second lock of the ancestry after the invoice was locked, and no second replacement.
    const lateAncestryLocks = mockSqlLog.slice(salesLock + 1).filter(statement => {
      const text = statement.text.toLowerCase()
      return (text.includes('from "restaurant_bill_parts"') || text.includes('from "restaurant_bill_part_lines"'))
        && /for (?:no key )?update/.test(text)
    })
    expect(lateAncestryLocks.map(statement => statement.text)).toEqual([])
    expect(findStatements(text => /^insert into "restaurant_bill_parts"/.test(text))).toHaveLength(1)
    // Every ledger statement comes after the last replacement write.
    for (const index of findStatements(isLedgerStatement)) expect(index).toBeGreaterThan(digestUpdate)

    // (c) A repeated void is refused and writes no second replacement, no stock and no ledger row.
    const afterVoid = await captureTenantSnapshot(pg, a.tenantId, SPLIT_GUARDED_TABLES)
    const again = await voidSaleAs(makeSplitSession(splitFixture), firstInvoiceId, 'The customer cancelled')
    await expectRefusal(again, 400, 'SALE_ALREADY_VOIDED')
    await expectUnchanged(pg, a.tenantId, afterVoid)
    expect(await countOf('restaurant_bill_parts', orderId)).toBe(partsBefore + 1)
    expect(await glRowCount(a.tenantId)).toBe(glRowsAfterRetry)
  })
})

describe('T101 sale void: partial snapshots and company isolation', () => {
  async function seedLegacyHeader(ctx: BareContext, label: string): Promise<string> {
    const header = await sqlRows<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, warehouse_id, subtotal, tax_amount, total, paid_amount,
         payment_method, status, created_by)
       VALUES ($1, $2, $3, $4, '8.400', '0.000', '8.400', '8.400', 'cash', 'completed', $5)
       RETURNING id`,
      [ctx.tenant.tenantId, 'PARTIAL-' + label + '-' + caseSeq, ctx.tenant.branchId, ctx.tenant.warehouseId, ctx.tenant.userId],
    )
    return header[0].id
  }

  async function insertionError(text: string, values: unknown[]): Promise<{ code: string | undefined; message: string }> {
    try {
      await pg.query(text, values)
    } catch (error) {
      const code = typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined
      return { code, message: error instanceof Error ? error.message : String(error) }
    }
    throw new Error('The partial snapshot was accepted by the database')
  }

  it('7a. the database refuses a partial unit snapshot on an invoice line, in both directions', async () => {
    const ctx = await newBareContext('partial-db')
    const w = await seedReferenceFixture(pg, ctx.tenant, 'W')
    const saleId = await seedLegacyHeader(ctx, 'db')

    // Only the saved base quantity, without the unit that produced it.
    const baseOnly = await insertionError(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, base_quantity)
       VALUES ($1, $2, $3, 'Fixture W', '1.000', '8.400', '8.400', '24.000')`,
      [ctx.tenant.tenantId, saleId, w.itemId],
    )
    // The unit without the factor, the code and the saved base quantity.
    const unitOnly = await insertionError(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, line_cogs, item_unit_id)
       VALUES ($1, $2, $3, 'Fixture W', '1.000', '8.400', '8.400', '6.000', $4)`,
      [ctx.tenant.tenantId, saleId, w.itemId, requireId(w.cartonMappingId, 'W carton mapping')],
    )
    for (const refusal of [baseOnly, unitOnly]) {
      expect(refusal.code).toBe('23514')
      expect(refusal.message).toMatch(/sale_items_uom_snapshot_complete/)
    }
    expect(await tableCount(pg, 'sale_items', ctx.tenant.tenantId)).toBe(0)
  })

  it('7b. the route refuses to void an invoice whose stored line carries a partial snapshot, and writes nothing', async () => {
    const ctx = await newBareContext('partial-route')
    const w = await seedReferenceFixture(pg, ctx.tenant, 'W')
    const saleId = await seedLegacyHeader(ctx, 'route')

    // The completeness check of the database is lifted only to plant the state the route must still refuse.
    await pg.query('ALTER TABLE sale_items DROP CONSTRAINT sale_items_uom_snapshot_complete')
    try {
      await pg.query(
        `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, base_quantity)
         VALUES ($1, $2, $3, 'Fixture W', '1.000', '8.400', '8.400', '24.000')`,
        [ctx.tenant.tenantId, saleId, w.itemId],
      )
      const before = await captureTenantSnapshot(pg, ctx.tenant.tenantId, VOID_GUARDED_TABLES)
      const refused = await voidSaleAs(makeSession(ctx.tenant), saleId)
      await expectRefusal(refused, 400, 'UOM_SNAPSHOT_INVALID')
      await expectUnchanged(pg, ctx.tenant.tenantId, before)
      expect(await saleStatusOf(ctx.tenant.tenantId, saleId)).toBe('completed')
      expect(await stockOf(ctx.tenant, w.itemId)).toEqual({ current: '48.000', reserved: '0.000' })
    } finally {
      await pg.query('DELETE FROM sale_items WHERE tenant_id = $1 AND sale_id = $2', [ctx.tenant.tenantId, saleId])
      await pg.query(
        `ALTER TABLE sale_items ADD CONSTRAINT sale_items_uom_snapshot_complete CHECK (
           (item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL
             AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL)
           OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL
             AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL
             AND base_quantity IS NOT NULL)
         )`,
      )
    }
  })

  it('7c. another company cannot void the sale of this company: 404 SALE_NOT_FOUND and no write on either side', async () => {
    const a = await newRetailContext('iso-a')
    const b = await newBareContext('iso-b')
    const w = await seedReferenceFixture(pg, a.tenant, 'W')
    const saleId = await sellRetail(a, [cartonOfW(w)], { subtotal: '8.400', total: '8.400' })

    const beforeA = await captureTenantSnapshot(pg, a.tenant.tenantId, VOID_GUARDED_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenant.tenantId, VOID_GUARDED_TABLES)
    const refused = await voidSaleAs(makeSession(b.tenant), saleId)
    await expectRefusal(refused, 404, 'SALE_NOT_FOUND')
    await expectUnchanged(pg, a.tenant.tenantId, beforeA)
    await expectUnchanged(pg, b.tenant.tenantId, beforeB)
    expect(await saleStatusOf(a.tenant.tenantId, saleId)).toBe('completed')
    expect(await stockOf(a.tenant, w.itemId)).toEqual({ current: '24.000', reserved: '0.000' })

    // The owner of the sale still voids it normally.
    const voided = await voidSaleAs(makeSession(a.tenant), saleId)
    expect(voided.status).toBe(200)
    expect(await stockOf(a.tenant, w.itemId)).toEqual({ current: '48.000', reserved: '0.000' })
  })
})

// T101 deferred split cases (blocked by T125), intentionally not written here:
// The physical allocation of the split lines belongs to T125. These cases need
// its rows (allocated cost and posting quantity per part line), so they cannot
// pass against a half contract:
//  - T125: voids a split part whose lines carry a physical allocation across two
//    warehouses and restores each allocation once.
//  - T125: refuses to void a split part whose allocation was already consumed by
//    a sibling part, with zero writes.
