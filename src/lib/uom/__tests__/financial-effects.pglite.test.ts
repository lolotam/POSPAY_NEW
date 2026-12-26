/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2R (T081, and the SQL lock order of T096): what a
 * unit-aware sale does to the money and to the locks of the database, through
 * the real `POST /api/sales` handler on a migrated PGlite database, with the
 * application role set so the row security of the company applies.
 *
 * Money (T081):
 * - a price may change only at a register that allows it, and an authorised
 *   change leaves the pricing basis empty (RATE_CHANGE_NOT_ALLOWED);
 * - a discount needs the register to allow it (DISCOUNT_NOT_ALLOWED) and never
 *   goes over its maximum (DISCOUNT_OVER_LIMIT), on a line and on the sale;
 * - a modifier is the modifier of the database, added on top of the price of the
 *   selected unit; one that is inactive, unassigned or over the maximum of its
 *   group refuses the sale (MODIFIER_SELECTION_INVALID);
 * - the tax of an exclusive template and of an inclusive template is exact on
 *   the line, on the sale, in its breakdown and in the ledger;
 * - a sale paid with several tenders writes one payment row per tender, and
 *   only the cash names the shift;
 * - with the automatic posting off the lines still carry their cost of the
 *   goods sold and no voucher is written; with it on the voucher is balanced;
 * - a sale is written once for one Idempotency-Key;
 * - an approved terminal attempt is settled only by the sale of the units it
 *   protected (POS_ATTEMPT_TERMS).
 *
 * Locks (T096): every statement the handler sends is recorded, and one sale of
 * several items proves the order of `docs/pospay/LOCK_ORDER.md`: the document
 * counter (10), the items (11a), the units and the mappings (11b), the stock
 * rows (11c), the serial numbers (11d), then the sale, its lines and their
 * stock movements (12), and the entries of the ledger (13). Each set is locked
 * once, sorted by identifier, whatever the order of the cart; and no inventory
 * row lock is taken after the sale is written.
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

/** One statement the handler sent, with its text on one line in lower case and its bound values. */
interface RecordedSql {
  text: string
  normalized: string
  values: unknown[]
}

const sqlLog: RecordedSql[] = []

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

interface LedgerSide {
  debit: string
  credit: string
}

type LedgerPosition = Record<LedgerAccount, LedgerSide>

interface RegisterRules {
  allowRateChange?: boolean
  allowDiscountChange?: boolean
  maxDiscountPercent?: string
}

/** The tables a refused sale must leave exactly as it found them. */
const GUARDED_TABLES = ['warehouse_stock', 'item_units', 'units_of_measure', 'item_serial_numbers'] as const

/** The tables a sale writes, in the order `readWrittenCounts()` counts them. */
const WRITTEN_TABLES = [
  'sales', 'sale_items', 'payments', 'stock_movements', 'gl_entries', 'serial_number_movements', 'idempotency_keys',
] as const

/** The inventory tables whose row locks follow the documented order. */
const INVENTORY_LOCK_TABLES = ['items', 'units_of_measure', 'item_units', 'warehouse_stock', 'item_serial_numbers'] as const

/** The state a refused request has to leave as it found it. */
interface QuietState {
  guarded: Record<string, Record<string, unknown>[]>
  written: number[]
  counters: string[]
}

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
  tax_breakdown: unknown
  total: string
  paid_amount: string
  payment_method: string
  status: string
}

interface TaxBreakdownItem {
  taxComponentId?: string | null
  taxName?: string
  rate?: number
  amount?: unknown
  accountId?: string | null
  includedInPrice?: boolean
}

interface SaleItemRow {
  id: string
  sale_id: string
  item_id: string | null
  quantity: string
  unit_price: string
  discount: string
  tax_amount: string | null
  tax_rate: string | null
  tax_template_id: string | null
  tax_breakdown: unknown
  total: string
  line_cogs: string | null
  item_unit_id: string | null
  unit_code: string | null
  conversion_factor: string | null
  unit_version: number | null
  base_quantity: string | null
  pricing_base_amount: string | null
}

interface PaymentRow {
  method: string
  amount: string
  applied_amount: string | null
  reference: string | null
  terminal_id: string | null
  pos_opening_entry_id: string | null
  branch_id: string
  sort_order: number
}

interface StockMovementRow {
  item_id: string
  type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
}

interface GlEntryRow {
  account_id: string
  debit: string
  credit: string
  voucher_type: string
  voucher_id: string
}

interface AttemptRow {
  state: string
  sale_id: string | null
}

let pglite: PGlite
let previousAppRole: string | undefined
let tenant: UomTenantFixture
let w: ReferenceFixture
let ledger: LedgerFixture
let shiftId: string
let caseSeq = 0

/** The pool the handler sees: every statement is recorded before it reaches the database. */
function recordingPool(base: ReturnType<typeof pgliteAsPool>): PoolLike {
  const clientOf = async (): Promise<PoolClientLike> => {
    const client = await base.connect()
    return {
      query: async (queryOrText: QueryArg, values?: unknown[]) => {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const bound = values ?? (typeof queryOrText === 'string' ? [] : queryOrText.values ?? [])
        sqlLog.push({ text, normalized: text.replace(/\s+/g, ' ').trim().toLowerCase(), values: [...bound] })
        return client.query(queryOrText, values)
      },
      release: () => client.release(),
    }
  }
  return {
    connect: clientOf,
    query: async (queryOrText, values) => (await clientOf()).query(queryOrText, values),
  }
}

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

/** A register and an open shift of the owner on it; by default the price and the discount may change freely. */
async function seedOpenShift(rules: RegisterRules = {}): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await pglite.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
       allow_rate_change, allow_discount_change, max_discount_percent)
     VALUES ($1, $2, 'Register', $3, $4, 'active', $5, $6, $7)`,
    [
      profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId,
      rules.allowRateChange ?? true, rules.allowDiscountChange ?? true, rules.maxDiscountPercent ?? '100',
    ],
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

async function insertModifierGroup(name: string, maxSelections: number | null, isActive = true): Promise<string> {
  const result = await pglite.query<{ id: string }>(
    `INSERT INTO modifier_groups (tenant_id, name, min_selections, max_selections, is_required, is_active)
     VALUES ($1, $2, 0, $3, false, $4) RETURNING id`,
    [tenant.tenantId, name, maxSelections, isActive],
  )
  return result.rows[0].id
}

async function insertModifier(groupId: string, name: string, price: string, isActive = true): Promise<string> {
  const result = await pglite.query<{ id: string }>(
    `INSERT INTO modifiers (tenant_id, group_id, name, price, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [tenant.tenantId, groupId, name, price, isActive],
  )
  return result.rows[0].id
}

async function assignModifierGroup(groupId: string, itemId: string): Promise<void> {
  await pglite.query(
    'INSERT INTO modifier_group_items (tenant_id, modifier_group_id, item_id) VALUES ($1, $2, $3)',
    [tenant.tenantId, groupId, itemId],
  )
}

/** A tax template of one component of five percent, posted on the tax account of the fixture. */
async function insertTaxTemplate(name: string, includedInPrice: boolean): Promise<string> {
  const template = await pglite.query<{ id: string }>(
    `INSERT INTO tax_templates (tenant_id, name, is_active) VALUES ($1, $2, true) RETURNING id`,
    [tenant.tenantId, name],
  )
  await pglite.query(
    `INSERT INTO tax_template_items (tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
     VALUES ($1, $2, 'VAT', 5.00, $3, $4)`,
    [tenant.tenantId, template.rows[0].id, ledger.accounts.tax, includedInPrice],
  )
  return template.rows[0].id
}

/**
 * An approved terminal attempt, the way the settlement of an attempt finds it: protected with the
 * sale it protects (the units included) and paid by an approved charge on a terminal.
 * `pos_payment_attempts` has no column of its own for the creation or the approval: both live in
 * `state` (pending, approved, settled), `terms` (the protected command and its sale) and `results`
 * (the evidence of the terminal).
 */
async function seedApprovedAttempt(
  protectedSale: Record<string, unknown>,
  attemptKey: string,
  total: string,
): Promise<string> {
  const terminalReference = randomUUID()
  const terms = {
    action: 'protect_payment',
    operation: 'pos_sale',
    attemptKey,
    posOpeningEntryId: shiftId,
    currency: 'KWD',
    total,
    creditAmount: '0',
    loyaltyPointsRedeemed: 0,
    payments: [{ method: 'card', amount: total, terminalId: 'POS-1', businessDate: '2026-12-26' }],
    sale: protectedSale,
  }
  const results = {
    evidence: { 0: { outcome: 'approved', reference: terminalReference, actualAmount: total, currency: 'KWD' } },
  }
  await pglite.query(
    `INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state, results)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'KWD', 'approved', $7::jsonb)`,
    [
      tenant.tenantId, tenant.branchId, attemptKey, tenant.userId,
      JSON.stringify(terms), total, JSON.stringify(results),
    ],
  )
  return terminalReference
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
       tax_amount::text AS tax_amount, tax_breakdown, total::text AS total, paid_amount::text AS paid_amount,
       payment_method::text AS payment_method, status::text AS status
     FROM sales WHERE tenant_id = $1 ORDER BY invoice_no`,
    [tenant.tenantId],
  )
}

function readSaleItems(): Promise<SaleItemRow[]> {
  return queryRows<SaleItemRow>(
    `SELECT id, sale_id, item_id, quantity::text AS quantity, unit_price::text AS unit_price,
       discount::text AS discount, tax_amount::text AS tax_amount, tax_rate::text AS tax_rate, tax_template_id,
       tax_breakdown, total::text AS total, line_cogs::text AS line_cogs, item_unit_id, unit_code,
       conversion_factor::text AS conversion_factor, unit_version, base_quantity::text AS base_quantity,
       pricing_base_amount::text AS pricing_base_amount
     FROM sale_items WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

function readPayments(saleId: string): Promise<PaymentRow[]> {
  return queryRows<PaymentRow>(
    `SELECT method::text AS method, amount::text AS amount, applied_amount::text AS applied_amount, reference,
       terminal_id, pos_opening_entry_id, branch_id, sort_order
     FROM payments WHERE tenant_id = $1 AND sale_id = $2 ORDER BY sort_order`,
    [tenant.tenantId, saleId],
  )
}

function readStockMovements(): Promise<StockMovementRow[]> {
  return queryRows<StockMovementRow>(
    `SELECT item_id, type::text AS type, quantity::text AS quantity, reference_type, reference_id
     FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
}

function readAttempt(attemptKey: string): Promise<AttemptRow[]> {
  return queryRows<AttemptRow>(
    'SELECT state, sale_id FROM pos_payment_attempts WHERE tenant_id = $1 AND attempt_key = $2',
    [tenant.tenantId, attemptKey],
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

async function expectRefusal(response: Response, status: number, code: string): Promise<void> {
  const body = await readBody(response)
  expect({ status: response.status, body }).toMatchObject({ status, body: { code } })
}

function expectUomRefusal(response: Response, code: UomErrorCode): Promise<void> {
  return expectRefusal(response, UOM_ERROR_STATUS[code], code)
}

async function captureQuietState(): Promise<QuietState> {
  return {
    guarded: await captureTenantSnapshot(pglite, tenant.tenantId, GUARDED_TABLES),
    written: await readWrittenCounts(),
    counters: await readCounters(),
  }
}

async function expectQuietState(state: QuietState): Promise<void> {
  expect(await readWrittenCounts()).toEqual(state.written)
  expect(await readCounters()).toEqual(state.counters)
  await expectUnchanged(pglite, tenant.tenantId, state.guarded)
}

/** Nothing is written for a refused sale: no document number, no row, and the stock, the units and the serials are as they were. */
async function expectRefusedAndUntouched(send: () => Promise<Response>, code: UomErrorCode): Promise<void> {
  const state = await captureQuietState()
  await expectUomRefusal(await send(), code)
  await expectQuietState(state)
}

async function expectRefusalAndUntouched(send: () => Promise<Response>, status: number, code: string): Promise<void> {
  const state = await captureQuietState()
  await expectRefusal(await send(), status, code)
  await expectQuietState(state)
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

/** A money amount of a JSON document at the three decimals of the dinar. */
function money3(value: unknown): string {
  return fromMinor(toMinor(String(value)))
}

/** The components of a tax breakdown the sale stored. */
function taxComponents(breakdown: unknown): TaxBreakdownItem[] {
  if (!Array.isArray(breakdown)) throw new Error('The sale stored no list of tax components: ' + String(breakdown))
  return breakdown as TaxBreakdownItem[]
}

/**
 * The one component of the tax of a sale as the sale stored it: the component of the template
 * (named, and posted on the tax account of the fixture), its money exact, and whether it sits
 * inside the price.
 */
function expectStoredTax(breakdown: unknown, amount: string, includedInPrice: boolean, expectComponentId = true): void {
  const components = taxComponents(breakdown)
  expect(components).toHaveLength(1)
  expect(components[0]).toMatchObject({ taxName: 'VAT', accountId: ledger.accounts.tax, includedInPrice })
  if (expectComponentId) {
    expect(String(components[0]?.taxComponentId)).toMatch(UUID_PATTERN)
  }
  expect(money3(components[0]?.amount)).toBe(amount)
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

/** The voucher of one sale, or of every sale of the company, per account: what was debited and what was credited. */
async function readLedgerPosition(saleId?: string): Promise<LedgerPosition> {
  const keyOfAccount = new Map<string, LedgerAccount>()
  for (const definition of LEDGER_DEFINITIONS) keyOfAccount.set(ledger.accounts[definition.key], definition.key)
  const minor = {} as Record<LedgerAccount, { debit: number; credit: number }>
  for (const definition of LEDGER_DEFINITIONS) minor[definition.key] = { debit: 0, credit: 0 }
  const entries = saleId === undefined
    ? await readGlEntries()
    : (await readGlEntries()).filter(entry => entry.voucher_id === saleId)
  for (const entry of entries) {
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

function readGlEntries(): Promise<GlEntryRow[]> {
  return queryRows<GlEntryRow>(
    `SELECT account_id, debit::text AS debit, credit::text AS credit, voucher_type, voucher_id
     FROM gl_entries WHERE tenant_id = $1 ORDER BY id`,
    [tenant.tenantId],
  )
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

/** The one sale of the company, read by its invoice. */
async function readTheSale(invoiceNo = 'INV-000001'): Promise<SaleRow> {
  const sale = (await readSales()).find(row => row.invoice_no === invoiceNo)
  if (!sale) throw new Error('The sale ' + invoiceNo + ' was not written')
  return sale
}

function locksTable(entry: RecordedSql, table: string): boolean {
  // The prelock of the units is raw SQL and the legacy path is Drizzle: the table is quoted or not.
  return new RegExp('from "?' + table + '"? where').test(entry.normalized) && /\bfor update\b/.test(entry.normalized)
}

function locksAnyInventoryTable(entry: RecordedSql): boolean {
  return INVENTORY_LOCK_TABLES.some(table => locksTable(entry, table))
}

function insertsInto(entry: RecordedSql, table: string): boolean {
  return entry.normalized.includes('insert into "' + table + '" (')
    || entry.normalized.includes('insert into ' + table + ' (')
}

function isCounterLock(entry: RecordedSql): boolean {
  return entry.normalized.includes('pg_advisory_xact_lock(hashtext(') && entry.values.includes('sales_invoice_')
}

/** The bound ids of a lock statement: `ANY($2::uuid[])` of the prelock, or the item of one stock row. */
function lockedIds(entry: RecordedSql | undefined, position = 1): string[] {
  const bound = entry?.values[position]
  if (!Array.isArray(bound)) throw new Error('The statement locked no set of ids: ' + String(entry?.text))
  return [...bound] as string[]
}

/** The index of the first statement after `after` that matches, or -1. */
function firstAfter(predicate: (entry: RecordedSql) => boolean, after: number): number {
  return sqlLog.findIndex((entry, index) => index > after && predicate(entry))
}

beforeAll(async () => {
  previousAppRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pglite = await createMigratedPglite()
  mockPool = recordingPool(pgliteAsPool(pglite))
}, 240_000)

beforeEach(async () => {
  caseSeq += 1
  jest.clearAllMocks()
  sqlLog.length = 0
  mockSession = null
  tenant = await createUomTenant(pglite, 'uom-fin-a-' + caseSeq)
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

describe('the money of a unit-aware sale through POST /api/sales (018 T081)', () => {
  it('refuses a price change at a register that does not allow it and writes nothing (403 RATE_CHANGE_NOT_ALLOWED)', async () => {
    shiftId = await seedOpenShift({ allowRateChange: false })

    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine({ unitPrice: '7.000', total: '7.000' })], { subtotal: '7.000', total: '7.000' }))),
      'RATE_CHANGE_NOT_ALLOWED',
    )
    expect(await readStock(w.itemId)).toBe('48.000')
  })

  it('sells at an authorised price change and leaves the pricing basis of the line empty (T081)', async () => {
    const response = await createSale(saleRequest(saleBody(
      [cartonLine({ unitPrice: '7.000', total: '7.000' })],
      { subtotal: '7.000', total: '7.000' },
    )))
    const saleId = await expectSaleCreated(response)

    // The price of the line is the price the cashier was allowed to give: it is computed from no basis.
    expect(await readSaleItems()).toEqual([expect.objectContaining({
      sale_id: saleId,
      item_unit_id: mappingId(w, 'carton'),
      unit_code: 'carton',
      conversion_factor: '24.000000000',
      unit_version: 1,
      base_quantity: '24.000',
      quantity: '1.000',
      unit_price: '7.000',
      total: '7.000',
      pricing_base_amount: null,
      line_cogs: '6.000',
    })])
    expect((await readTheSale()).total).toBe('7.000')

    const position = await readLedgerPosition(saleId)
    expect(position).toEqual(ledgerPosition({
      receivable: side('7.000', '7.000'),
      income: side('0.000', '7.000'),
      cash: side('7.000', '0.000'),
      stock: side('0.000', '6.000'),
      cogs: side('6.000', '0.000'),
    }))
    expectBalanced(position)
  })

  it('refuses a discount at a register that does not allow it, on a line and on the sale (403 DISCOUNT_NOT_ALLOWED)', async () => {
    shiftId = await seedOpenShift({ allowDiscountChange: false })

    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine({ discount: '0.400', total: '8.000' })], { subtotal: '8.000', total: '8.000' }))),
      'DISCOUNT_NOT_ALLOWED',
    )
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '8.000' }, { discount: '0.400' }))),
      'DISCOUNT_NOT_ALLOWED',
    )
    expect(await readStock(w.itemId)).toBe('48.000')
  })

  it('refuses a discount over the maximum of the register, on a line and on the sale (400 DISCOUNT_OVER_LIMIT)', async () => {
    // Five percent of 8.400 is 0.420: half a dinar is over the maximum.
    shiftId = await seedOpenShift({ maxDiscountPercent: '5' })

    await expectRefusalAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine({ discount: '0.500', total: '7.900' })], { subtotal: '7.900', total: '7.900' }))),
      400,
      'DISCOUNT_OVER_LIMIT',
    )
    await expectRefusalAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '7.900' }, { discount: '0.500' }))),
      400,
      'DISCOUNT_OVER_LIMIT',
    )
    expect(await readStock(w.itemId)).toBe('48.000')
  })

  it('sells a discount inside the maximum of the register: a fixed one on a line, one on the sale, and one in percent (T081)', async () => {
    shiftId = await seedOpenShift({ maxDiscountPercent: '5' })
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '100.000')

    // A fixed discount on the line: the line is worth 8.000.
    const onLine = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine({ discount: '0.400', total: '8.000' })],
      { subtotal: '8.000', total: '8.000' },
    ))), 'INV-000001')
    // A discount on the sale: the line is worth 8.400 and the sale 8.000.
    const onSale = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine()],
      { subtotal: '8.400', total: '8.000' },
      { discount: '0.400' },
    ))), 'INV-000002')
    // Five percent of 8.400 is 0.420: the line is worth 7.980.
    const inPercent = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine({ discount: '5', discountType: 'percentage', total: '7.980' })],
      { subtotal: '7.980', total: '7.980' },
    ))), 'INV-000003')

    const lines = await readSaleItems()
    expect(lines.find(row => row.sale_id === onLine)).toMatchObject({ discount: '0.400', total: '8.000' })
    expect(lines.find(row => row.sale_id === onSale)).toMatchObject({ discount: '0.000', total: '8.400' })
    expect(lines.find(row => row.sale_id === inPercent)).toMatchObject({ discount: '0.420', total: '7.980' })

    const saleOnLine = await readTheSale()
    const saleOnSale = await readTheSale('INV-000002')
    const saleInPercent = await readTheSale('INV-000003')
    expect(saleOnLine).toMatchObject({ id: onLine, subtotal: '8.000', discount_amount: '0.000', total: '8.000', paid_amount: '8.000' })
    expect(saleOnSale).toMatchObject({ id: onSale, subtotal: '8.400', discount_amount: '0.400', total: '8.000', paid_amount: '8.000' })
    expect(saleInPercent).toMatchObject({ id: inPercent, subtotal: '7.980', discount_amount: '0.000', total: '7.980', paid_amount: '7.980' })

    // Every voucher is balanced and carries the money that was actually taken.
    for (const [saleId, revenue] of [[onLine, '8.000'], [onSale, '8.000'], [inPercent, '7.980']] as const) {
      const position = await readLedgerPosition(saleId)
      expect(position.income).toEqual(side('0.000', revenue))
      expect(position.cash).toEqual(side(revenue, '0.000'))
      expect(position.receivable).toEqual(side(revenue, revenue))
      expect(position.cogs).toEqual(side('6.000', '0.000'))
      expectBalanced(position)
    }
    expect(await readStock(w.itemId)).toBe('28.000')
  })

  it('adds a modifier of the database on top of the price of the selected unit (T081)', async () => {
    const group = await insertModifierGroup('Extras', 1)
    const ribbon = await insertModifier(group, 'Ribbon', '0.500')
    await assignModifierGroup(group, w.itemId)

    // The carton is 8.400 and the ribbon 0.500: the line carries both.
    const response = await createSale(saleRequest(saleBody(
      [cartonLine({ modifiers: [{ id: ribbon }], unitPrice: '8.900', total: '8.900' })],
      { subtotal: '8.900', total: '8.900' },
    )))
    const saleId = await expectSaleCreated(response)

    expect(await readSaleItems()).toEqual([expect.objectContaining({
      sale_id: saleId,
      item_unit_id: mappingId(w, 'carton'),
      unit_price: '8.900',
      total: '8.900',
      line_cogs: '6.000',
    })])
    expect((await readTheSale()).total).toBe('8.900')

    const position = await readLedgerPosition(saleId)
    expect(position.income).toEqual(side('0.000', '8.900'))
    expect(position.cash).toEqual(side('8.900', '0.000'))
    // The ribbon is not stock: the cost of the goods sold is the cost of the carton.
    expect(position.cogs).toEqual(side('6.000', '0.000'))
    expectBalanced(position)
  })

  it('refuses a modifier that is inactive, not assigned to the item, or over the maximum of its group (400 MODIFIER_SELECTION_INVALID)', async () => {
    const group = await insertModifierGroup('Extras', 1)
    await assignModifierGroup(group, w.itemId)
    const ribbon = await insertModifier(group, 'Ribbon', '0.500')
    const box = await insertModifier(group, 'Box', '0.500')
    const retired = await insertModifier(group, 'Retired', '0.250', false)
    const otherGroup = await insertModifierGroup('Drinks', null)
    const drink = await insertModifier(otherGroup, 'Coffee', '1.000')

    const send = (modifiers: Array<{ id: string }>, unitPrice: string) => () => createSale(saleRequest(saleBody(
      [cartonLine({ modifiers, unitPrice, total: unitPrice })],
      { subtotal: unitPrice, total: unitPrice },
    )))

    // A modifier that is no longer sold.
    await expectRefusedAndUntouched(send([{ id: retired }], '8.650'), 'MODIFIER_SELECTION_INVALID')
    // A modifier of a group that does not apply to the item.
    await expectRefusedAndUntouched(send([{ id: drink }], '9.400'), 'MODIFIER_SELECTION_INVALID')
    // Two modifiers of a group that allows one.
    await expectRefusedAndUntouched(send([{ id: ribbon }, { id: box }], '9.400'), 'MODIFIER_SELECTION_INVALID')
    expect(await readStock(w.itemId)).toBe('48.000')
  })

  it('posts the tax of an exclusive template and of an inclusive template exactly (T081)', async () => {
    const exclusive = await insertTaxTemplate('VAT exclusive', false)
    const inclusive = await insertTaxTemplate('VAT inclusive', true)

    // Exclusive: 5 percent of the 8.400 of the carton is 0.420, added on top of the price.
    await pglite.query('UPDATE items SET tax_template_id = $1 WHERE id = $2', [exclusive, w.itemId])
    const exclusiveSale = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine()],
      { subtotal: '8.400', total: '8.820' },
      { tax: '0.420' },
    ))), 'INV-000001')
    const exclusiveLine = (await readSaleItems()).find(row => row.sale_id === exclusiveSale)
    expect(exclusiveLine).toMatchObject({ tax_amount: '0.420', tax_rate: '5.00', tax_template_id: exclusive, total: '8.400' })
    expectStoredTax(exclusiveLine?.tax_breakdown, '0.420', false)
    const exclusiveRow = await readTheSale()
    expect(exclusiveRow).toMatchObject({ subtotal: '8.400', tax_amount: '0.420', total: '8.820', paid_amount: '8.820' })
    expectStoredTax(exclusiveRow.tax_breakdown, '0.420', false, false)
    const exclusivePosition = await readLedgerPosition(exclusiveSale)
    expect(exclusivePosition).toEqual(ledgerPosition({
      receivable: side('8.820', '8.820'),
      income: side('0.000', '8.400'),
      cash: side('8.820', '0.000'),
      stock: side('0.000', '6.000'),
      cogs: side('6.000', '0.000'),
      tax: side('0.000', '0.420'),
    }))
    expectBalanced(exclusivePosition)

    // A tax the client invents for the same sale is refused: the server computes the tax of the document.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '8.820' }, { tax: '0.400' }))),
      'UOM_TOTAL_MISMATCH',
    )

    // Inclusive: the 8.400 of the carton holds 5 percent of tax (8.000 + 0.400), and nothing is added.
    await pglite.query('UPDATE items SET tax_template_id = $1 WHERE id = $2', [inclusive, w.itemId])
    const inclusiveSale = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine()],
      { subtotal: '8.400', total: '8.400' },
      { tax: '0.400' },
    ))), 'INV-000002')
    const inclusiveLine = (await readSaleItems()).find(row => row.sale_id === inclusiveSale)
    expect(inclusiveLine).toMatchObject({ tax_amount: '0.400', tax_rate: '5.00', tax_template_id: inclusive, total: '8.400' })
    expectStoredTax(inclusiveLine?.tax_breakdown, '0.400', true)
    const inclusiveRow = await readTheSale('INV-000002')
    expect(inclusiveRow).toMatchObject({ subtotal: '8.400', tax_amount: '0.400', total: '8.400', paid_amount: '8.400' })
    expectStoredTax(inclusiveRow.tax_breakdown, '0.400', true, false)
    const inclusivePosition = await readLedgerPosition(inclusiveSale)
    expect(inclusivePosition).toEqual(ledgerPosition({
      receivable: side('8.400', '8.400'),
      // 8.400 taken, 0.400 of tax in it: 8.000 is revenue.
      income: side('0.000', '8.000'),
      cash: side('8.400', '0.000'),
      stock: side('0.000', '6.000'),
      cogs: side('6.000', '0.000'),
      tax: side('0.000', '0.400'),
    }))
    expectBalanced(inclusivePosition)
  })

  it('writes one payment row per tender, and only the cash names the shift (T081)', async () => {
    const response = await createSale(saleRequest(saleBody(
      [cartonLine()],
      { subtotal: '8.400', total: '8.400' },
      { payments: [{ method: 'cash', amount: '3.400' }, { method: 'card', amount: '5.000' }] },
    )))
    const saleId = await expectSaleCreated(response)

    expect(await readPayments(saleId)).toEqual([
      { method: 'cash', amount: '3.400', applied_amount: '3.400', reference: null, terminal_id: null, pos_opening_entry_id: shiftId, branch_id: tenant.branchId, sort_order: 0 },
      { method: 'card', amount: '5.000', applied_amount: '5.000', reference: null, terminal_id: null, pos_opening_entry_id: null, branch_id: tenant.branchId, sort_order: 1 },
    ])
    // The sale carries the method of its largest tender.
    expect(await readTheSale()).toMatchObject({ id: saleId, total: '8.400', paid_amount: '8.400', payment_method: 'card', status: 'completed' })

    // Each tender is debited on the account of its own method, and the receivable is settled once.
    const position = await readLedgerPosition(saleId)
    expect(position).toEqual(ledgerPosition({
      receivable: side('8.400', '8.400'),
      income: side('0.000', '8.400'),
      cash: side('3.400', '0.000'),
      card: side('5.000', '0.000'),
      stock: side('0.000', '6.000'),
      cogs: side('6.000', '0.000'),
    }))
    expectBalanced(position)
  })

  it('refuses tenders that do not cover the sale, and a total that disagrees with its lines (400)', async () => {
    // 4.200 + 4.100 = 8.300 is a tenth short of the 8.400 of the carton.
    await expectRefusalAndUntouched(
      () => createSale(saleRequest(saleBody(
        [cartonLine()],
        { subtotal: '8.400', total: '8.400' },
        { payments: [{ method: 'cash', amount: '4.200' }, { method: 'card', amount: '4.100' }] },
      ))),
      400,
      'TENDERS_DO_NOT_COVER',
    )
    // The request says 8.000 for a carton the server prices at 8.400.
    await expectRefusedAndUntouched(
      () => createSale(saleRequest(saleBody([cartonLine()], { subtotal: '8.400', total: '8.000' }))),
      'UOM_TOTAL_MISMATCH',
    )
    expect(await readStock(w.itemId)).toBe('48.000')
  })

  it('keeps the cost of the goods sold on the lines without a voucher when posting is off, and posts it when on (T081)', async () => {
    await setStock(pglite, tenant.tenantId, tenant.warehouseId, w.itemId, '100.000')
    await pglite.query('UPDATE accounting_settings SET auto_post_sales = false WHERE tenant_id = $1', [tenant.tenantId])

    // Posting off: the lines carry their cost, the stock moves, and the ledger stays empty.
    const unposted = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine(), pieceLine(5)],
      { subtotal: '10.150', total: '10.150' },
    ))))
    const unpostedLines = (await readSaleItems()).filter(row => row.sale_id === unposted)
    expect(unpostedLines.map(row => row.line_cogs).sort()).toEqual(['1.250', '6.000'])
    expect(await readGlEntries()).toEqual([])
    expect(await readStock(w.itemId)).toBe('71.000')

    // Posting on: the voucher of the sale is balanced and its cost is the sum of the costs of its lines.
    await pglite.query('UPDATE accounting_settings SET auto_post_sales = true WHERE tenant_id = $1', [tenant.tenantId])
    const posted = await expectSaleCreated(await createSale(saleRequest(saleBody(
      [cartonLine(), pieceLine(2)],
      { subtotal: '9.100', total: '9.100' },
    ))), 'INV-000002')
    const postedLines = (await readSaleItems()).filter(row => row.sale_id === posted)
    expect(postedLines.map(row => row.line_cogs).sort()).toEqual(['0.500', '6.000'])

    // The voucher of the first sale was never written.
    const entries = await readGlEntries()
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.filter(entry => entry.voucher_id !== posted)).toEqual([])
    const position = await readLedgerPosition(posted)
    expect(position.cogs).toEqual(side('6.500', '0.000'))
    expect(position.stock).toEqual(side('0.000', '6.500'))
    expectBalanced(position)
    expect(await readStock(w.itemId)).toBe('45.000')
  })

  it('writes the sale once for one Idempotency-Key: the stock and the ledger are touched once (T081)', async () => {
    const body = saleBody([cartonLine()], { subtotal: '8.400', total: '8.400' })
    const idempotencyKey = randomUUID()

    const saleId = await expectSaleCreated(await createSale(saleRequest(body, { 'Idempotency-Key': idempotencyKey })))
    const entriesAfterSale = (await readGlEntries()).length
    expect(await readStock(w.itemId)).toBe('24.000')

    // The same submission again is the same sale.
    const replay = await createSale(saleRequest(body, { 'Idempotency-Key': idempotencyKey }))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    const replayed = JSON.parse(await replay.text()) as { id?: string; invoiceNo?: string }
    expect(replayed).toMatchObject({ id: saleId, invoiceNo: 'INV-000001' })

    expect(await readSales()).toHaveLength(1)
    expect(await readStock(w.itemId)).toBe('24.000')
    expect(await readStockMovements()).toHaveLength(1)
    expect(await readGlEntries()).toHaveLength(entriesAfterSale)
    expect(await readCounters()).toEqual(['INV:1'])
  })

  it('settles an approved terminal attempt only with the unit it protected, and settles it once (POS_ATTEMPT_TERMS)', async () => {
    const attemptKey = randomUUID()
    const total = '8.400'
    const protectedCarton = saleBody([cartonLine()], { subtotal: total, total: total }, {
      payments: [{ method: 'card', amount: total }],
    })
    const terminalReference = await seedApprovedAttempt(protectedCarton, attemptKey, total)
    const checkout = (line: Record<string, unknown>) => saleRequest(
      saleBody([line], { subtotal: total, total: total }, { attemptKey, payments: [{ method: 'card', amount: total }] }),
      { 'Idempotency-Key': attemptKey },
    )

    // Twenty-four pieces at 0.350 are the same 8.400, but they are not the carton the terminal was charged for.
    await expectRefusalAndUntouched(
      () => createSale(checkout(pieceLine(24, { conversionFactor: '1', baseQuantity: '24' }))),
      409,
      'POS_ATTEMPT_TERMS',
    )
    expect(await readAttempt(attemptKey)).toEqual([{ state: 'approved', sale_id: null }])
    expect(await readStock(w.itemId)).toBe('48.000')

    // The carton that was protected settles the attempt.
    const saleId = await expectSaleCreated(await createSale(checkout(cartonLine())))
    expect(await readAttempt(attemptKey)).toEqual([{ state: 'settled', sale_id: saleId }])
    // The payment row carries the reference of the terminal, the proof of the payment, and no shift: it is not cash.
    expect(await readPayments(saleId)).toEqual([{
      method: 'card', amount: '8.400', applied_amount: '8.400', reference: terminalReference, terminal_id: 'POS-1',
      pos_opening_entry_id: null, branch_id: tenant.branchId, sort_order: 0,
    }])
    expect(await readStock(w.itemId)).toBe('24.000')

    // The same checkout again is the same sale: the attempt is settled once.
    const again = await createSale(checkout(cartonLine()))
    expect(again.status).toBe(200)
    expect(again.headers.get('Idempotent-Replay')).toBe('true')
    expect(await readSales()).toHaveLength(1)
    expect(await readStockMovements()).toHaveLength(1)
    expect(await readAttempt(attemptKey)).toEqual([{ state: 'settled', sale_id: saleId }])
  })

  it('refuses to settle an attempt with a line whose unit version was bumped, at the same total (409 POS_ATTEMPT_TERMS)', async () => {
    const attemptKey = randomUUID()
    const protectedCarton = saleBody([cartonLine()], { subtotal: '8.400', total: '8.400' }, {
      payments: [{ method: 'card', amount: '8.400' }],
    })
    await seedApprovedAttempt(protectedCarton, attemptKey, '8.400')

    // The carton is re-saved after the attempt was protected: migration 0183 bumps its version to 2.
    await pglite.query('UPDATE item_units SET selling_price = selling_price WHERE id = $1', [mappingId(w, 'carton')])
    const bumped = await pglite.query<{ version: number }>(
      'SELECT version FROM item_units WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, mappingId(w, 'carton')],
    )
    expect(bumped.rows[0]?.version).toBe(2)

    // The sale itself is a valid one at version 2; it is just not the unit the attempt protected.
    await expectRefusalAndUntouched(
      () => createSale(saleRequest(saleBody(
        [cartonLine({ unitVersion: 2 })],
        { subtotal: '8.400', total: '8.400' },
        { attemptKey, payments: [{ method: 'card', amount: '8.400' }] },
      ), { 'Idempotency-Key': attemptKey })),
      409,
      'POS_ATTEMPT_TERMS',
    )
    expect(await readAttempt(attemptKey)).toEqual([{ state: 'approved', sale_id: null }])
    expect(await readStock(w.itemId)).toBe('48.000')
  })
})

describe('the SQL lock order of a unit-aware sale (018 T096)', () => {
  it('locks the counter, the items, the units and mappings, the stock and the serials in order, then writes, and locks no inventory row after the sale', async () => {
    // Three items of the company: a carton of W, a carton of W12, and a carton of twelve serialised devices.
    const w12 = await seedReferenceFixture(pglite, tenant, 'W12')
    const s = await seedReferenceFixture(pglite, tenant, 'S')
    const reversedSerials = [...s.serialIds].reverse()
    const sold: Array<{ itemId: string; unitIds: string[]; mappingIds: string[]; serialIds: string[]; line: Record<string, unknown> }> = [
      {
        itemId: w.itemId, unitIds: [w.baseUnitId, w.cartonUnitId ?? ''], mappingIds: [w.baseMappingId, w.cartonMappingId ?? ''],
        serialIds: [], line: cartonLine(),
      },
      {
        itemId: w12.itemId, unitIds: [w12.baseUnitId, w12.cartonUnitId ?? ''], mappingIds: [w12.baseMappingId, w12.cartonMappingId ?? ''],
        serialIds: [],
        line: unitLine(w12.itemId, mappingId(w12, 'carton'), { quantity: '1', unitPrice: '4.200', total: '4.200' }),
      },
      {
        itemId: s.itemId, unitIds: [s.baseUnitId, s.cartonUnitId ?? ''], mappingIds: [s.baseMappingId, s.cartonMappingId ?? ''],
        serialIds: reversedSerials,
        line: unitLine(s.itemId, mappingId(s, 'carton'), { quantity: '1', unitPrice: '120.000', total: '120.000', serialNumberIds: reversedSerials }),
      },
    ]
    // The cart is submitted from the last item to the first, and its serials in the order of the shelf.
    sold.sort((left, right) => (left.itemId < right.itemId ? 1 : -1))
    const itemIds = sold.map(entry => entry.itemId)
    const unitIds = sold.flatMap(entry => entry.unitIds).filter(id => id !== '')
    const mappingIds = sold.flatMap(entry => entry.mappingIds).filter(id => id !== '')
    const serialIds = sold.flatMap(entry => entry.serialIds)
    expect(itemIds).not.toEqual([...itemIds].sort())

    sqlLog.length = 0
    const saleId = await expectSaleCreated(await createSale(saleRequest(saleBody(
      sold.map(entry => entry.line),
      { subtotal: '132.600', total: '132.600' },
    ))))

    // The sale is written as asked: every item moved by its own base quantity.
    expect(await readStock(w.itemId)).toBe('24.000')
    expect(await readStock(w12.itemId)).toBe('12.000')
    expect(await readStock(s.itemId)).toBe('0.000')

    // The first statement of each stage, each one after the stage before it.
    const counterLock = sqlLog.findIndex(isCounterLock)
    const counterUpsert = firstAfter(entry => insertsInto(entry, 'document_counters'), counterLock)
    const items = firstAfter(entry => locksTable(entry, 'items'), counterUpsert)
    const units = firstAfter(entry => locksTable(entry, 'units_of_measure'), items)
    const mappings = firstAfter(entry => locksTable(entry, 'item_units'), units)
    const stock = firstAfter(entry => locksTable(entry, 'warehouse_stock'), mappings)
    const serials = firstAfter(entry => locksTable(entry, 'item_serial_numbers'), stock)
    const saleInsert = firstAfter(entry => insertsInto(entry, 'sales'), serials)
    const lineInsert = firstAfter(entry => insertsInto(entry, 'sale_items'), saleInsert)
    const movementInsert = firstAfter(entry => insertsInto(entry, 'stock_movements'), lineInsert)
    const glInsert = firstAfter(entry => insertsInto(entry, 'gl_entries'), movementInsert)
    const order = {
      counterLock, counterUpsert, items, units, mappings, stock, serials, saleInsert, lineInsert, movementInsert, glInsert,
    }
    for (const [stage, index] of Object.entries(order)) {
      expect({ stage, found: index >= 0 }).toEqual({ stage, found: true })
    }
    // Every stage is a later statement than the one before it.
    expect(new Set(Object.values(order)).size).toBe(Object.keys(order).length)
    expect(Object.values(order).every(index => index >= 0)).toBe(true)

    // (10) The document number is taken once, under its own advisory lock, before any inventory row.
    expect(sqlLog.filter(isCounterLock)).toHaveLength(1)
    expect(sqlLog.slice(0, counterUpsert).filter(locksAnyInventoryTable)).toEqual([])

    // (11a) The items: one statement over the whole sorted set.
    expect(lockedIds(sqlLog[items])).toEqual([...itemIds].sort())
    // (11b) The units and the mappings: one statement each over the whole sorted set.
    expect(lockedIds(sqlLog[units])).toEqual([...new Set(unitIds)].sort())
    expect(lockedIds(sqlLog[mappings])).toEqual([...new Set(mappingIds)].sort())
    // (11c) The stock rows: one statement per item, in the order of the items.
    const stockLocks = sqlLog.filter(entry => locksTable(entry, 'warehouse_stock'))
    expect(stockLocks.map(entry => entry.values[1])).toEqual([...itemIds].sort())
    // (11d) The serials: one statement over the whole sorted set.
    expect(lockedIds(sqlLog[serials])).toEqual([...serialIds].sort())

    // (12) The sale, its lines and their movements; (13) the entries of the ledger, last, and
    // every one of them belongs to the voucher of this one sale.
    expect(sqlLog[saleInsert]?.values).toContain('INV-000001')
    expect(sqlLog[lineInsert]?.values).toContain(saleId)
    expect(await readStockMovements()).toHaveLength(3)
    expect(await readSaleItems()).toHaveLength(3)
    const entries = await readGlEntries()
    expect(entries.length).toBeGreaterThan(0)
    expect([...new Set(entries.map(entry => entry.voucher_type))]).toEqual(['sale'])
    expect([...new Set(entries.map(entry => entry.voucher_id))]).toEqual([saleId])
    // 24 x 0.250 for the carton of W, 12 x 0.250 for the carton of W12, 12 x 6.000 for the devices.
    const position = await readLedgerPosition(saleId)
    expect(position.cogs).toEqual(side('81.000', '0.000'))
    expect(position.stock).toEqual(side('0.000', '81.000'))
    expectBalanced(position)

    // No lock on an inventory row is taken after the sale was written, whichever table.
    const lateLocks = sqlLog.filter((entry, index) => index > saleInsert && locksAnyInventoryTable(entry))
    expect(lateLocks.map(entry => entry.text)).toEqual([])
  })
})
