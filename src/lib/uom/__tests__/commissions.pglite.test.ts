/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2S (T100, T108, FR-037.AC-4): the automatic salon commission
 * on unit-aware sale lines, the historical fraction of the loyalty return, and
 * the historical cost of the goods sold after a cost change.
 *
 * The database is one migrated PGlite session and every statement is awaited
 * before the next one starts: no two statements ever reach the session at the
 * same time.
 *
 * - T100. Two salon companies. A sells a discounted carton of 24 pieces for
 *   7.800 KWD and its stylist earns 10%; B sells a carton of 12 pieces for
 *   4.200 KWD and its stylist earns 20%. The earn of a line is written on the
 *   BASE quantity the line freezes (24.000 and 12.000 pieces), whatever shape
 *   the request has; a return claws back the historical share of what was
 *   sold, a replay writes nothing, B never moves while A is returned, a void
 *   restores the earn once, a source line or a performer of the other company
 *   is refused, and a return line of a converted carton that names no base
 *   quantity is refused.
 * - T108. `loyaltyReturnMoney` and `allocateLoyaltyPointsByFraction` allocate
 *   on the historical physical fraction with exact integer arithmetic, and a
 *   delivery fee comes back only with the last line.
 * - FR-037.AC-4. A carton sold at 0.250 a piece keeps its cost of 6.000 KWD
 *   when the cost of the item rises to 0.400: three pieces come back for
 *   0.750, the return is voided and retried, the rest is exhausted, and a
 *   fresh carton is voided for exactly 6.000 once.
 */

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import {
  __resetAppRoleCheckForTests,
  withTenantTransaction,
  type TenantDb,
} from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createUomTenant,
  seedReferenceFixture,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
import {
  SalonPostingError,
  postSalonCommission,
  type SalonPostingRequest,
  type SalonPostingResult,
} from '@/lib/commissions/posting'
import {
  SalonReversalError,
  assertNoActiveReturn,
  postSalonReversals,
  prepareSalonReturnReversals,
  prepareSalonVoidReversals,
} from '@/lib/commissions/reversals'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import {
  allocateLoyaltyPointsByFraction,
  loyaltyReturnBasis,
  loyaltyReturnMoney,
} from '@/lib/sales/loyalty-return'
import { allocateReturnEntitlement, amountFromMinor } from '@/lib/uom/money'
import { postSaleToGL, postVoidToGL } from '@/lib/accounting/auto-post'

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
  getTenantPool: () => {
    if (!mockPool) throw new Error('Test pool not initialized')
    return mockPool
  },
  getSharedPool: () => {
    if (!mockPool) throw new Error('Test pool not initialized')
    return mockPool
  },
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

interface RawClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
}

/** Runs one SQL statement of the transaction and returns its rows. */
type SqlRun = <Row>(text: string, values?: unknown[]) => Promise<Row[]>

interface Actor {
  readonly userId: string
  readonly tenantId: string
}

interface DbFailure {
  readonly code: string | undefined
  readonly message: string
}

let pglite: PGlite
let previousAppRole: string | undefined
let companyA: SalonCompany
let companyB: SalonCompany
let caseSeq = 0

/** Reads rows as the login role: the superuser of the in-process database, outside every transaction. */
async function query<Row = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pglite.query<Row>(text, params)
  return result.rows
}

/** Inserts one row as the superuser and returns the identity it was given. */
async function insertOne(text: string, params: unknown[] = []): Promise<string> {
  const rows = await query<{ id: string }>(text, params)
  const id = rows[0]?.id
  if (!id) throw new Error('The fixture insert returned no row: ' + text.slice(0, 80))
  return id
}

function runnerOf(client: RawClient): SqlRun {
  return async <Row>(text: string, values: unknown[] = []) => {
    const result = await client.query(text, values)
    return result.rows as Row[]
  }
}

/**
 * Runs the work in ONE transaction of the application role, scoped to the
 * company of the actor: the row security of the company applies to every
 * statement, the way it applies inside a route.
 */
function inTenant<T>(actor: Actor, work: (tx: TenantDb, run: SqlRun) => Promise<T>): Promise<T> {
  return withTenantTransaction({ user: { id: actor.userId, tenantId: actor.tenantId } }, (tx, client) =>
    work(tx, runnerOf(client as unknown as RawClient)))
}

/** The error a refused run threw, or null when the run did not refuse. */
async function captureRefusal(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return null
  } catch (error) {
    return error
  }
}

/** The SQLSTATE and the message of a refusal of the database. */
function dbFailureOf(error: unknown): DbFailure {
  if (error && typeof error === 'object') {
    const candidate = error as { code?: string; message?: string }
    return { code: candidate.code, message: candidate.message ?? String(error) }
  }
  return { code: undefined, message: String(error) }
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

function mappingOf(fixture: ReferenceFixture, unit: 'base' | 'carton'): string {
  const id = unit === 'base' ? fixture.baseMappingId : fixture.cartonMappingId
  if (!id) throw new Error('The fixture has no ' + unit + ' mapping')
  return id
}

// One in-process database with every journaled migration, reached by the
// application through a pool look-alike: the statements of the application run
// as the application role, the way they run inside a route.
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

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  // The role the suite set is forgotten with it, the way `beforeAll` forgot the one before.
  __resetAppRoleCheckForTests()
  mockPool = null
  mockSession = null
  if (pglite) await pglite.close()
})

// ─── T100: the salon companies ───────────────────────────────────────────────

interface CartonSpec {
  /** The commercial price of the carton. */
  readonly price: string
  /** The pieces one carton holds. */
  readonly pieces: number
  readonly factor: string
  /** The cost of the goods sold of the carton. */
  readonly lineCogs: string
  /** The historical price and the historical cost of ONE piece. */
  readonly piecePrice: string
  readonly unitCost: string
}

interface SalonCompany {
  readonly key: 'A' | 'B'
  readonly slug: string
  readonly tenantId: string
  readonly activityId: string
  readonly branchId: string
  readonly warehouseId: string
  readonly ownerId: string
  readonly stylistId: string
  readonly fixture: ReferenceFixture
  /** The rate of the plan of the stylist, in basis points of the net base of a line. */
  readonly rateBps: number
  readonly carton: CartonSpec
}

function salonActor(company: SalonCompany): Actor {
  return { userId: company.ownerId, tenantId: company.tenantId }
}

/** The base quantity of the carton, as the line freezes it. */
function basePieces(company: SalonCompany): string {
  return company.carton.pieces.toFixed(3)
}

/** A plan that pays a percentage of the net base of every line, merchandise and services alike. */
function planBody(bps: number): CommissionPlanWire {
  return {
    base: { enabled: true, calc: { kind: 'PCT', bps } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'both',
  }
}

async function seedSalonCompany(
  key: 'A' | 'B',
  kind: 'WD' | 'W12',
  rateBps: number,
  carton: CartonSpec,
): Promise<SalonCompany> {
  const slug = 'uom-commission-' + key.toLowerCase()
  const tenantId = await insertOne(
    `INSERT INTO tenants (slug, name, email, currency, business_type, timezone)
     VALUES ($1, $2, $3, 'KWD', 'salon', 'Asia/Kuwait') RETURNING id`,
    [slug, 'Salon ' + key, slug + '@example.test'],
  )
  const activityId = await insertOne(
    `INSERT INTO activities (tenant_id, name, business_type, is_default)
     VALUES ($1, 'Salon', 'salon', true) RETURNING id`,
    [tenantId],
  )
  const branchId = await insertOne(
    `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, timezone)
     VALUES ($1, $2, 'B1', 'Branch 1', true, 'Asia/Kuwait') RETURNING id`,
    [tenantId, activityId],
  )
  const warehouseId = await insertOne(
    `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
     VALUES ($1, $2, 'W1', 'Warehouse 1', true) RETURNING id`,
    [tenantId, branchId],
  )
  const ownerId = await insertOne(
    `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
     VALUES ($1, 'Owner', $2, 'fixture', 'owner', 'company') RETURNING id`,
    [tenantId, slug + '-owner@example.test'],
  )
  const stylistId = await insertOne(
    `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
     VALUES ($1, 'Stylist', $2, 'fixture', 'cashier', 'company') RETURNING id`,
    [tenantId, slug + '-stylist@example.test'],
  )
  const supplierId = await insertOne(`INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Supplier') RETURNING id`, [tenantId])
  const customerId = await insertOne(`INSERT INTO customers (tenant_id, name) VALUES ($1, 'Customer') RETURNING id`, [tenantId])
  const fixture = await seedReferenceFixture(
    pglite,
    { slug, tenantId, activityId, branchId, warehouseId, userId: ownerId, supplierId, customerId },
    kind,
  )

  // The activation record puts the company on the live side: every invoice it
  // writes carries the epoch, the writer and the owner of the commission.
  const planId = randomUUID()
  const versionId = randomUUID()
  await query(
    `INSERT INTO commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, $3, $4::jsonb)`,
    [planId, tenantId, 'Salon plan ' + key, JSON.stringify(planBody(rateBps))],
  )
  await query(
    `INSERT INTO commission_plan_versions
       (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_at)
     VALUES ($1, $2, $3, $4, 1, '2020-01-01'::date, false, $5::jsonb, '2020-01-01T00:00:00Z')`,
    [versionId, tenantId, planId, stylistId, JSON.stringify(planBody(rateBps))],
  )
  await query(
    `INSERT INTO salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
     VALUES ($1, 1, '2026-01-01T00:00:00Z', 'salon-4-5/1', 'Asia/Kuwait')`,
    [tenantId],
  )

  return { key, slug, tenantId, activityId, branchId, warehouseId, ownerId, stylistId, fixture, rateBps, carton }
}

interface SoldCarton {
  readonly saleId: string
  readonly lineId: string
  readonly invoiceNo: string
  readonly posted: SalonPostingResult
}

/** What a posting request says about the single line of the carton. */
function earnRequest(company: SalonCompany, saleId: string, lineId: string, quantityAsBase = false): SalonPostingRequest {
  const base = basePieces(company)
  return {
    tenantId: company.tenantId,
    saleId,
    currency: 'KWD',
    invoiceDiscount: '0.000',
    loyaltyRedeemed: '0.000',
    lines: [{
      lineId,
      ordinal: 0,
      gross: company.carton.price,
      // A route names either the commercial quantity with the base quantity
      // beside it, or the base quantity alone.
      quantity: quantityAsBase ? base : '1.000',
      ...(quantityAsBase ? {} : { baseQuantity: base }),
      taxFacts: { kind: 'none' as const },
      clientTax: null,
    }],
  }
}

/**
 * What `POST /api/sales` hands over for the single line of the carton: the
 * commercial quantity of the line, and no base quantity beside it. The writer
 * reads the base quantity on the line the sale froze.
 */
function routeRequest(company: SalonCompany, saleId: string, lineId: string): SalonPostingRequest {
  return {
    tenantId: company.tenantId,
    saleId,
    currency: 'KWD',
    invoiceDiscount: '0.000',
    loyaltyRedeemed: '0.000',
    lines: [{
      lineId,
      ordinal: 0,
      gross: company.carton.price,
      quantity: '1.000',
      taxFacts: { kind: 'none' as const },
      clientTax: null,
    }],
  }
}

/**
 * Writes a unit-aware sale of one carton and posts its earn, in one
 * transaction: the marks of the line and the earns of the line are checked
 * against each other when the transaction commits. A test hands over the shape
 * of the request it is about; otherwise the request names the carton with the
 * base quantity beside it, or the base quantity alone.
 */
async function postCarton(
  company: SalonCompany,
  quantityAsBase = false,
  requestOf?: (saleId: string, lineId: string) => SalonPostingRequest,
): Promise<SoldCarton> {
  const saleId = randomUUID()
  const lineId = randomUUID()
  const invoiceNo = 'INV-' + company.key + '-' + randomUUID().slice(0, 8)
  const posted = await inTenant(salonActor(company), async (tx, run) => {
    await run(
      `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, warehouse_id, subtotal, discount_amount,
         tax_amount, total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer,
         salon_commission_owner)
       VALUES ($1, $2, $3, $4, $5, $6, '0.000', '0.000', $7, $8, 'completed', false, 1, 'pos', 'salon_v1')`,
      [saleId, company.tenantId, invoiceNo, company.branchId, company.warehouseId,
        company.carton.price, company.carton.price, company.carton.price],
    )
    await run(
      `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version,
         base_quantity, line_cogs)
       VALUES ($1, $2, $3, $4, $5, '1.000', $6, $7, $8, 'carton', 'pcs', $9, '1.0000', 1, $10, $11)`,
      [lineId, company.tenantId, saleId, company.fixture.itemId, 'Carton of ' + company.carton.pieces,
        company.carton.price, company.carton.price, mappingOf(company.fixture, 'carton'), company.carton.factor,
        basePieces(company), company.carton.lineCogs],
    )
    await run(
      `INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES ($1, $2, $3, 10000)`,
      [company.tenantId, lineId, company.stylistId],
    )
    const result = await postSalonCommission(
      tx,
      requestOf ? requestOf(saleId, lineId) : earnRequest(company, saleId, lineId, quantityAsBase),
    )
    await run(
      `UPDATE sale_items SET salon_commission_expected_count = 1, salon_commission_expected_staff = $1::jsonb
       WHERE id = $2 AND tenant_id = $3`,
      [JSON.stringify([{ userId: company.stylistId, shareBps: 10000 }]), lineId, company.tenantId],
    )
    return result
  })
  return { saleId, lineId, invoiceNo, posted }
}

/** Locks the original invoice the way a return or a void locks it before it reads a line. */
async function lockSale(tx: TenantDb, company: SalonCompany, saleId: string) {
  const [sale] = await tx.select().from(schema.sales)
    .where(and(eq(schema.sales.tenantId, company.tenantId), eq(schema.sales.id, saleId)))
    .for('update')
  if (!sale) throw new Error('The sale does not exist in this company: ' + saleId)
  return sale
}

interface ReturnLineRequest {
  readonly originalSaleItemId: string
  readonly itemId: string
  readonly quantity: string
  /** The base quantity of the return line, when the line carries a unit snapshot. */
  readonly baseQuantity?: string
}

/** Resolves the parent earn and the history of the locked original, before a row of the return is written. */
async function prepareReturn(tx: TenantDb, company: SalonCompany, saleId: string, request: ReturnLineRequest) {
  const sale = await lockSale(tx, company, saleId)
  const originals = await tx.select().from(schema.saleItems)
    .where(and(eq(schema.saleItems.tenantId, company.tenantId), eq(schema.saleItems.saleId, saleId)))
  return prepareSalonReturnReversals(tx, sale, originals, [request], 'KWD', await sampleOperationClock(tx))
}

interface PostedReturn {
  readonly returnSaleId: string
  readonly returnLineId: string
}

/**
 * Writes a unit-aware return of whole pieces of the carton and posts its
 * reversal, in one transaction. The pieces come back in the base unit, so the
 * line freezes the base mapping; the reversal reads the BASE quantity of it.
 */
async function postReturnPieces(company: SalonCompany, original: SoldCarton, pieces: number): Promise<PostedReturn> {
  const returnSaleId = randomUUID()
  const returnLineId = randomUUID()
  const invoiceNo = 'RTN-' + company.key + '-' + randomUUID().slice(0, 8)
  const quantity = '-' + pieces.toFixed(3)
  // The document of a return carries what it gives back as negative amounts, the way the route writes it.
  const lineMoney = '-' + fromMinor(pieces * toMinor(company.carton.piecePrice))
  const returnedCogs = fromMinor(pieces * toMinor(company.carton.unitCost))
  await inTenant(salonActor(company), async (tx, run) => {
    const prepared = await prepareReturn(tx, company, original.saleId, {
      originalSaleItemId: original.lineId,
      itemId: company.fixture.itemId,
      quantity,
      baseQuantity: quantity,
    })
    await run(
      `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, original_branch_id, warehouse_id, subtotal,
         discount_amount, tax_amount, total, paid_amount, status, is_return, return_against,
         salon_posting_epoch, salon_posting_writer, salon_commission_owner)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $8, '0.000', 'completed', true, $9, 1, 'pos', 'salon_v1')`,
      [returnSaleId, company.tenantId, invoiceNo, company.branchId, company.branchId, company.warehouseId,
        lineMoney, lineMoney, original.saleId],
    )
    await run(
      `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         original_sale_item_id, item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment,
         unit_version, base_quantity, returned_cogs)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pcs', 'pcs', 1, '1.0000', 1, $11, $12)`,
      [returnLineId, company.tenantId, returnSaleId, company.fixture.itemId, 'Carton of ' + company.carton.pieces,
        quantity, company.carton.piecePrice, lineMoney, original.lineId, mappingOf(company.fixture, 'base'),
        quantity, returnedCogs],
    )
    await postSalonReversals(tx, prepared, { saleId: returnSaleId, branchId: company.branchId, lineIds: [returnLineId] })
  })
  return { returnSaleId, returnLineId }
}

/** Voids an unreturned invoice the way the void route does: the guard, the prepared reversal, the status, then the ledger of the commission. */
async function voidSale(company: SalonCompany, saleId: string): Promise<'voided'> {
  return inTenant(salonActor(company), async (tx, run) => {
    const sale = await lockSale(tx, company, saleId)
    await assertNoActiveReturn(tx, { tenantId: company.tenantId, originalSaleId: saleId })
    const instant = await sampleOperationClock(tx)
    const prepared = await prepareSalonVoidReversals(tx, sale, instant)
    if (!prepared) throw new Error('The invoice is not owned by the salon commission: ' + saleId)
    await run(
      `UPDATE sales SET status = 'void', voided_at = now(), void_reason = $1 WHERE id = $2 AND tenant_id = $3`,
      ['T100', saleId, company.tenantId],
    )
    await postSalonReversals(tx, prepared, { saleId, branchId: company.branchId })
    return 'voided' as const
  })
}

interface LedgerRow {
  readonly id: string
  readonly kind: string
  readonly user_id: string
  readonly source_line_id: string
  readonly event_sale_id: string
  readonly event_line_id: string
  readonly parent_id: string | null
  readonly quantity_delta: string
  readonly base_delta: string
  readonly commission_amount: string
  readonly session_delta: number
  readonly seq: string
}

/** The commission ledger of a company, in posting order. */
function ledgerOf(company: SalonCompany): Promise<LedgerRow[]> {
  return query<LedgerRow>(
    `SELECT id, kind, user_id, source_line_id, event_sale_id, event_line_id, parent_id,
       quantity_delta::text AS quantity_delta, base_delta::text AS base_delta,
       commission_amount::text AS commission_amount, session_delta, seq::text AS seq
     FROM salon_commission_entries WHERE tenant_id = $1 ORDER BY seq, kind`,
    [company.tenantId],
  )
}

/** The five numbers of an entry the assertions compare. */
function shapeOf(row: LedgerRow): (string | number)[] {
  return [row.kind, row.quantity_delta, row.base_delta, row.commission_amount, row.session_delta]
}

interface PeriodRow {
  readonly qualifying_amount: string
  readonly sessions: string
  readonly last_seq: string
}

/** The pooled month of the stylist of a company. */
async function periodOf(company: SalonCompany): Promise<PeriodRow | undefined> {
  const rows = await query<PeriodRow>(
    `SELECT qualifying_amount::text AS qualifying_amount, sessions::text AS sessions, last_seq::text AS last_seq
     FROM salon_commission_periods WHERE tenant_id = $1 AND user_id = $2`,
    [company.tenantId, company.stylistId],
  )
  return rows[0]
}

interface StoredLineRow {
  readonly id: string
  readonly quantity: string
  readonly base_quantity: string | null
  readonly line_cogs: string | null
  readonly returned_cogs: string | null
  readonly unit_code: string | null
  readonly conversion_factor: string | null
  readonly unit_version: number | null
  readonly original_sale_item_id: string | null
  readonly salon_commission_expected_count: number | null
  readonly salon_commission_expected_staff: Array<{ userId: string; shareBps: number }> | null
}

async function storedLine(company: SalonCompany, lineId: string): Promise<StoredLineRow> {
  const rows = await query<StoredLineRow>(
    `SELECT id, quantity::text AS quantity, base_quantity::text AS base_quantity, line_cogs::text AS line_cogs,
       returned_cogs::text AS returned_cogs, unit_code, conversion_factor::text AS conversion_factor, unit_version,
       original_sale_item_id, salon_commission_expected_count, salon_commission_expected_staff
     FROM sale_items WHERE tenant_id = $1 AND id = $2`,
    [company.tenantId, lineId],
  )
  const row = rows[0]
  if (!row) throw new Error('The line does not exist: ' + lineId)
  return row
}

async function performersOf(company: SalonCompany, lineId: string): Promise<string[]> {
  const rows = await query<{ user_id: string }>(
    'SELECT user_id FROM sale_item_performers WHERE tenant_id = $1 AND sale_item_id = $2 ORDER BY user_id',
    [company.tenantId, lineId],
  )
  return rows.map(row => row.user_id)
}

async function saleStatusOf(company: SalonCompany, saleId: string): Promise<string | undefined> {
  const rows = await query<{ status: string }>('SELECT status FROM sales WHERE tenant_id = $1 AND id = $2', [company.tenantId, saleId])
  return rows[0]?.status
}

const SALON_CLEANUP: readonly string[] = [
  'DELETE FROM salon_commission_entries WHERE tenant_id IN ($1, $2)',
  'DELETE FROM salon_commission_periods WHERE tenant_id IN ($1, $2)',
  'DELETE FROM sale_item_performers WHERE tenant_id IN ($1, $2)',
  'DELETE FROM sale_items WHERE tenant_id IN ($1, $2)',
  'DELETE FROM sales WHERE tenant_id IN ($1, $2)',
]

describe('018 T100: the automatic salon commission on unit-aware lines (PGlite)', () => {
  beforeAll(async () => {
    companyA = await seedSalonCompany('A', 'WD', 1000, {
      price: '7.800', pieces: 24, factor: '24', lineCogs: '6.000', piecePrice: '0.325', unitCost: '0.250',
    })
    companyB = await seedSalonCompany('B', 'W12', 2000, {
      price: '4.200', pieces: 12, factor: '12', lineCogs: '3.000', piecePrice: '0.350', unitCost: '0.250',
    })
  }, 120_000)

  beforeEach(async () => {
    // The catalogue of A is what it was, whatever the test before changed.
    await query(
      `UPDATE item_units SET conversion_factor = 24, selling_price = '7.800' WHERE tenant_id = $1 AND id = $2`,
      [companyA.tenantId, mappingOf(companyA.fixture, 'carton')],
    )
    for (const statement of SALON_CLEANUP) await query(statement, [companyA.tenantId, companyB.tenantId])
  })

  it('earns 0.780 on the 24.000 base pieces of a discounted carton in A at 10%, and 0.840 on the 12.000 base pieces in B at 20%', async () => {
    // A: the carton of 24 costs 7.800, and 10% of it is 0.780.
    const a = await postCarton(companyA)
    // B: the request names the base quantity as its quantity, the way a route may.
    const b = await postCarton(companyB, true)

    expect(a.posted.kind).toBe('posted')
    expect(a.posted.entries.map(entry => [entry.userId, entry.lineId, entry.seq, entry.commissionMinor.toString()]))
      .toEqual([[companyA.stylistId, a.lineId, 1, '780']])
    expect(b.posted.kind).toBe('posted')
    expect(b.posted.entries.map(entry => [entry.userId, entry.lineId, entry.seq, entry.commissionMinor.toString()]))
      .toEqual([[companyB.stylistId, b.lineId, 1, '840']])

    // The earn is written on the pieces, never on the commercial quantity of one carton.
    expect(await ledgerOf(companyA)).toEqual([{
      id: a.posted.entries[0]?.id,
      kind: 'earn',
      user_id: companyA.stylistId,
      source_line_id: a.lineId,
      event_sale_id: a.saleId,
      event_line_id: a.lineId,
      parent_id: null,
      quantity_delta: '24.000',
      base_delta: '7.800',
      commission_amount: '0.780',
      session_delta: 1,
      seq: '1',
    }])
    expect(await ledgerOf(companyB)).toEqual([{
      id: b.posted.entries[0]?.id,
      kind: 'earn',
      user_id: companyB.stylistId,
      source_line_id: b.lineId,
      event_sale_id: b.saleId,
      event_line_id: b.lineId,
      parent_id: null,
      quantity_delta: '12.000',
      base_delta: '4.200',
      commission_amount: '0.840',
      session_delta: 1,
      seq: '1',
    }])
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '7.800', sessions: '1', last_seq: '1' })
    expect(await periodOf(companyB)).toEqual({ qualifying_amount: '4.200', sessions: '1', last_seq: '1' })

    // The lines keep the snapshot they were sold with and carry the mark of their earn.
    expect(await storedLine(companyA, a.lineId)).toMatchObject({
      id: a.lineId,
      quantity: '1.000',
      base_quantity: '24.000',
      line_cogs: '6.000',
      returned_cogs: null,
      unit_code: 'carton',
      conversion_factor: '24.000000000',
      unit_version: 1,
      salon_commission_expected_count: 1,
      salon_commission_expected_staff: [{ userId: companyA.stylistId, shareBps: 10000 }],
    })
    expect(await storedLine(companyB, b.lineId)).toMatchObject({
      quantity: '1.000',
      base_quantity: '12.000',
      line_cogs: '3.000',
      conversion_factor: '12.000000000',
    })
  })

  it('answers a replay with what it wrote the first time and moves neither the ledger nor the period', async () => {
    const a = await postCarton(companyA)
    const before = { rows: await ledgerOf(companyA), period: await periodOf(companyA) }

    const replay = await inTenant(salonActor(companyA), tx =>
      postSalonCommission(tx, earnRequest(companyA, a.saleId, a.lineId)))

    expect(replay.kind).toBe('replayed')
    expect(replay.entries.map(entry => [entry.id, entry.lineId, entry.commissionMinor.toString()]))
      .toEqual([[a.posted.entries[0]?.id, a.lineId, '780']])
    expect({ rows: await ledgerOf(companyA), period: await periodOf(companyA) }).toEqual(before)

    // A request whose base quantity contradicts the line is refused before a row is read further.
    const honest = earnRequest(companyA, a.saleId, a.lineId)
    const contradicting: SalonPostingRequest = {
      ...honest,
      lines: [{ ...honest.lines[0]!, baseQuantity: '20.000' }],
    }
    const refusal = await captureRefusal(() =>
      inTenant(salonActor(companyA), tx => postSalonCommission(tx, contradicting)))

    expect(refusal).toBeInstanceOf(SalonPostingError)
    expect((refusal as SalonPostingError).code).toBe('REQUEST_MISMATCH')
    expect({ rows: await ledgerOf(companyA), period: await periodOf(companyA) }).toEqual(before)
  })

  it('posts the earn on the 24.000 base pieces for the request of the sale route, which names the commercial quantity alone', async () => {
    // `POST /api/sales` hands over what it priced: the commercial quantity of the line. The writer
    // accepts it because it is the quantity the line stored, and reads the base quantity on the line.
    const handed: SalonPostingRequest[] = []
    const a = await postCarton(companyA, false, (saleId, lineId) => {
      const request = routeRequest(companyA, saleId, lineId)
      handed.push(request)
      return request
    })

    // The request carries no base quantity at all: the key is absent, never empty.
    expect(handed).toHaveLength(1)
    expect('baseQuantity' in handed[0]!.lines[0]!).toBe(false)
    expect(handed[0]!.lines[0]).toMatchObject({ lineId: a.lineId, gross: '7.800', quantity: '1.000' })

    expect(a.posted.kind).toBe('posted')
    expect(a.posted.entries.map(entry => [entry.userId, entry.lineId, entry.seq, entry.commissionMinor.toString()]))
      .toEqual([[companyA.stylistId, a.lineId, 1, '780']])
    // The earn is written on the pieces the line froze, never on the one carton the request named.
    expect((await ledgerOf(companyA)).map(shapeOf)).toEqual([
      ['earn', '24.000', '7.800', '0.780', 1],
    ])
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '7.800', sessions: '1', last_seq: '1' })

    // The same request again is a replay of that earn: nothing is written a second time.
    const before = { rows: await ledgerOf(companyA), period: await periodOf(companyA) }
    const replay = await inTenant(salonActor(companyA), tx =>
      postSalonCommission(tx, routeRequest(companyA, a.saleId, a.lineId)))
    expect(replay.kind).toBe('replayed')
    expect(replay.entries.map(entry => [entry.id, entry.commissionMinor.toString()]))
      .toEqual([[a.posted.entries[0]?.id, '780']])
    expect({ rows: await ledgerOf(companyA), period: await periodOf(companyA) }).toEqual(before)
  })

  it('claws back the historical 3/24 of the earn when three pieces of A come back after the carton changed, and leaves B untouched', async () => {
    const a = await postCarton(companyA)
    await postCarton(companyB)
    const bBefore = { rows: await ledgerOf(companyB), period: await periodOf(companyB) }

    // The catalogue changes after the sale: the carton of A is now 20 pieces sold at 7.000.
    const cartonMappingId = mappingOf(companyA.fixture, 'carton')
    const [mappingBefore] = await query<{ version: number }>(
      'SELECT version FROM item_units WHERE tenant_id = $1 AND id = $2',
      [companyA.tenantId, cartonMappingId],
    )
    await query(
      `UPDATE item_units SET conversion_factor = 20, selling_price = '7.000' WHERE tenant_id = $1 AND id = $2`,
      [companyA.tenantId, cartonMappingId],
    )
    expect(await query(
      `SELECT conversion_factor::text AS factor, version, selling_price::text AS price
       FROM item_units WHERE tenant_id = $1 AND id = $2`,
      [companyA.tenantId, cartonMappingId],
    )).toEqual([{ factor: '20.000000000', version: (mappingBefore?.version ?? 0) + 1, price: '7.000' }])

    // The line that was sold keeps the carton it was sold in.
    expect(await storedLine(companyA, a.lineId)).toMatchObject({
      quantity: '1.000',
      base_quantity: '24.000',
      conversion_factor: '24.000000000',
      unit_version: 1,
      line_cogs: '6.000',
    })

    const returned = await postReturnPieces(companyA, a, 3)

    // 3 of 24 pieces: 3/24 of 7.800 is 0.975, and 3/24 of 0.780 rounds half away from zero to 0.098.
    const rows = await ledgerOf(companyA)
    expect(rows.map(shapeOf)).toEqual([
      ['earn', '24.000', '7.800', '0.780', 1],
      ['return', '-3.000', '-0.975', '-0.098', 0],
    ])
    expect(rows[1]).toMatchObject({
      parent_id: rows[0]?.id,
      user_id: companyA.stylistId,
      source_line_id: a.lineId,
      event_sale_id: returned.returnSaleId,
      event_line_id: returned.returnLineId,
    })
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '6.825', sessions: '1', last_seq: '2' })
    expect(await storedLine(companyA, returned.returnLineId)).toMatchObject({
      quantity: '-3.000',
      base_quantity: '-3.000',
      line_cogs: null,
      returned_cogs: '0.750',
      original_sale_item_id: a.lineId,
    })

    // B has its own earn, its own rate and its own stylist: nothing of B moved.
    expect({ rows: await ledgerOf(companyB), period: await periodOf(companyB) }).toEqual(bBefore)

    // An invoice with an active return is not voided.
    const voidRefusal = await inTenant(salonActor(companyA), async tx => {
      await lockSale(tx, companyA, a.saleId)
      return captureRefusal(() =>
        assertNoActiveReturn(tx, { tenantId: companyA.tenantId, originalSaleId: a.saleId }))
    })
    expect(voidRefusal).toMatchObject({ message: 'SALE_HAS_ACTIVE_RETURN' })
    expect(await saleStatusOf(companyA, a.saleId)).toBe('completed')
    expect((await ledgerOf(companyA)).map(shapeOf)).toEqual(rows.map(shapeOf))
  })

  it('exhausts the remaining 21 pieces of A once, closes the session and refuses an over-return', async () => {
    const a = await postCarton(companyA)
    await postReturnPieces(companyA, a, 3)
    await postReturnPieces(companyA, a, 21)

    const rows = await ledgerOf(companyA)
    // 21 more pieces take the cumulative 24/24 less what the first return already took, so no fil is lost.
    expect(rows.map(shapeOf)).toEqual([
      ['earn', '24.000', '7.800', '0.780', 1],
      ['return', '-3.000', '-0.975', '-0.098', 0],
      ['return', '-21.000', '-6.825', '-0.682', -1],
    ])
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '0.000', sessions: '0', last_seq: '3' })

    // The two clawbacks are exactly the earn.
    const reversed = rows.filter(row => row.kind === 'return').reduce((sum, row) => sum + toMinor(row.commission_amount), 0)
    expect(reversed).toBe(-780)
    expect(rows.reduce((sum, row) => sum + toMinor(row.commission_amount), 0)).toBe(0)

    const before = await ledgerOf(companyA)
    await expect(postReturnPieces(companyA, a, 3)).rejects.toMatchObject({ code: 'SALON_RETURN_EXCEEDS_SOLD' })
    expect(await ledgerOf(companyA)).toEqual(before)
    expect(await query('SELECT id FROM sales WHERE tenant_id = $1 AND is_return', [companyA.tenantId])).toHaveLength(2)
  })

  it('refuses a source line or a performer of company B on a document of A, and writes nothing (SC-013)', async () => {
    const a = await postCarton(companyA)
    const b = await postCarton(companyB)
    const before = {
      performers: await performersOf(companyA, a.lineId),
      a: await ledgerOf(companyA),
      b: await ledgerOf(companyB),
    }
    expect(before.performers).toEqual([companyA.stylistId])

    // The writer: a return of A names neither a line of B nor the line of A with the item of B.
    const requests: readonly ReturnLineRequest[] = [
      { originalSaleItemId: b.lineId, itemId: companyB.fixture.itemId, quantity: '-3.000', baseQuantity: '-3.000' },
      { originalSaleItemId: a.lineId, itemId: companyB.fixture.itemId, quantity: '-3.000', baseQuantity: '-3.000' },
    ]
    for (const request of requests) {
      const refusal = await inTenant(salonActor(companyA), tx =>
        captureRefusal(() => prepareReturn(tx, companyA, a.saleId, request)))

      expect(refusal).toBeInstanceOf(SalonReversalError)
      expect((refusal as SalonReversalError).code).toBe('SALON_SOURCE_LINK_INVALID')
    }

    // The database: a unit-aware return line answers to a line of the invoice it returns.
    const foreignSaleId = randomUUID()
    const lineage = await captureRefusal(() => pglite.transaction(async tx => {
      await tx.query(
        `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, original_branch_id, subtotal, discount_amount,
           tax_amount, total, paid_amount, status, is_return, return_against, salon_posting_epoch,
           salon_posting_writer, salon_commission_owner)
         VALUES ($1, $2, 'RTN-FOREIGN', $3, $3, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true,
           $4, 1, 'pos', 'salon_v1')`,
        [foreignSaleId, companyA.tenantId, companyA.branchId, a.saleId],
      )
      await tx.query(
        `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           original_sale_item_id, item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment,
           unit_version, base_quantity, returned_cogs)
         VALUES ($1, $2, $3, $4, 'Hijacked', '-3.000', '0.350', '-1.050', $5, $6, 'pcs', 'pcs', 1, '1.0000', 1,
           '-3.000', '0.750')`,
        [randomUUID(), companyA.tenantId, foreignSaleId, companyB.fixture.itemId, b.lineId,
          mappingOf(companyB.fixture, 'base')],
      )
    }))
    expect(dbFailureOf(lineage)).toMatchObject({ code: '23514' })
    expect(dbFailureOf(lineage).message).toMatch(/UOM_SOURCE_LINEAGE_MISMATCH/)

    // The database: a performer is a person of the company of the line (0152).
    const foreignPerformer = await captureRefusal(() => query(
      'INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES ($1, $2, $3, 10000)',
      [companyA.tenantId, a.lineId, companyB.stylistId],
    ))
    expect(dbFailureOf(foreignPerformer)).toMatchObject({ code: '23503' })
    expect(dbFailureOf(foreignPerformer).message)
      .toMatch(/sale_item_performers_tenant_id_user_id_users_tenant_id_id_fk/)

    const foreignLine = await captureRefusal(() => query(
      'INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES ($1, $2, $3, 10000)',
      [companyB.tenantId, a.lineId, companyB.stylistId],
    ))
    expect(dbFailureOf(foreignLine)).toMatchObject({ code: '23503' })
    expect(dbFailureOf(foreignLine).message).toMatch(/sale_item_performers_sale_item_fk/)

    // Nothing was written: no performer, no entry, no return document.
    expect(await performersOf(companyA, a.lineId)).toEqual(before.performers)
    expect({ a: await ledgerOf(companyA), b: await ledgerOf(companyB) }).toEqual({ a: before.a, b: before.b })
    expect(await query('SELECT id FROM sales WHERE tenant_id = $1 AND is_return', [companyA.tenantId])).toEqual([])
  })

  it('refuses a return of a converted carton whose line names the commercial quantity alone, and writes nothing (fail closed)', async () => {
    const a = await postCarton(companyA)
    const before = { rows: await ledgerOf(companyA), period: await periodOf(companyA) }

    // The carton of A holds 24 pieces. A return line that names the carton alone says how many
    // cartons come back and not how many pieces: read as pieces, it would claw back one piece of the
    // 24 that were sold. The reversal is refused before a row of the return is written; it is never guessed.
    const refusal = await inTenant(salonActor(companyA), tx =>
      captureRefusal(() => prepareReturn(tx, companyA, a.saleId, {
        originalSaleItemId: a.lineId, itemId: companyA.fixture.itemId, quantity: '-1.000',
      })))

    expect(refusal).toBeInstanceOf(SalonReversalError)
    expect(Object.getPrototypeOf(refusal)).toBe(SalonReversalError.prototype)
    expect((refusal as SalonReversalError).name).toBe('SalonReversalError')
    expect((refusal as SalonReversalError).code).toBe('SALON_SOURCE_LINK_INVALID')

    // Nothing was written: no entry, no move of the period, no return document.
    expect({ rows: await ledgerOf(companyA), period: await periodOf(companyA) }).toEqual(before)
    expect(await query('SELECT id FROM sales WHERE tenant_id = $1 AND is_return', [companyA.tenantId])).toEqual([])

    // The control of the claim: the same carton with its base quantity beside it is prepared, and it
    // is the whole carton of 24 pieces that comes back, so the whole earn of 0.780 is clawed back.
    const prepared = await inTenant(salonActor(companyA), tx =>
      prepareReturn(tx, companyA, a.saleId, {
        originalSaleItemId: a.lineId, itemId: companyA.fixture.itemId, quantity: '-1.000', baseQuantity: '-24.000',
      }))
    expect(prepared.kind).toBe('return')
    expect(prepared.rows.map(row => [row.quantity.toString(), row.commission.toString(), row.sessions]))
      .toEqual([['-24000', '-780', -1]])
    expect({ rows: await ledgerOf(companyA), period: await periodOf(companyA) }).toEqual(before)
  })

  it('reverses the earn of a fresh unreturned carton once when the invoice is voided, and refuses a second void', async () => {
    const a = await postCarton(companyA)

    await expect(voidSale(companyA, a.saleId)).resolves.toBe('voided')

    const rows = await ledgerOf(companyA)
    expect(rows.map(shapeOf)).toEqual([
      ['earn', '24.000', '7.800', '0.780', 1],
      ['void', '-24.000', '-7.800', '-0.780', -1],
    ])
    expect(rows[1]).toMatchObject({
      parent_id: rows[0]?.id,
      user_id: companyA.stylistId,
      event_sale_id: a.saleId,
      event_line_id: a.lineId,
    })
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '0.000', sessions: '0', last_seq: '2' })
    expect(await saleStatusOf(companyA, a.saleId)).toBe('void')

    // The earn is restored once, never twice.
    await expect(voidSale(companyA, a.saleId)).rejects.toMatchObject({ code: 'SALON_HISTORY_INCONSISTENT' })
    expect((await ledgerOf(companyA)).map(shapeOf)).toEqual(rows.map(shapeOf))
    expect(await periodOf(companyA)).toEqual({ qualifying_amount: '0.000', sessions: '0', last_seq: '2' })
  })

  it('keeps the commercial quantity for a line without a unit snapshot, in the earn and in the clawback', async () => {
    const saleId = randomUUID()
    const lineId = randomUUID()
    const posted = await inTenant(salonActor(companyA), async (tx, run) => {
      await run(
        `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, warehouse_id, subtotal, discount_amount,
           tax_amount, total, paid_amount, status, is_return, salon_posting_epoch, salon_posting_writer,
           salon_commission_owner)
         VALUES ($1, $2, 'INV-LEGACY', $3, $4, '0.900', '0.000', '0.000', '0.900', '0.900', 'completed', false,
           1, 'pos', 'salon_v1')`,
        [saleId, companyA.tenantId, companyA.branchId, companyA.warehouseId],
      )
      await run(
        `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
         VALUES ($1, $2, $3, $4, 'Loose pieces', '3.000', '0.300', '0.900')`,
        [lineId, companyA.tenantId, saleId, companyA.fixture.itemId],
      )
      await run(
        `INSERT INTO sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES ($1, $2, $3, 10000)`,
        [companyA.tenantId, lineId, companyA.stylistId],
      )
      const result = await postSalonCommission(tx, {
        tenantId: companyA.tenantId,
        saleId,
        currency: 'KWD',
        invoiceDiscount: '0.000',
        loyaltyRedeemed: '0.000',
        lines: [{
          lineId, ordinal: 0, gross: '0.900', quantity: '3.000',
          taxFacts: { kind: 'none' as const }, clientTax: null,
        }],
      })
      await run(
        `UPDATE sale_items SET salon_commission_expected_count = 1, salon_commission_expected_staff = $1::jsonb
         WHERE id = $2 AND tenant_id = $3`,
        [JSON.stringify([{ userId: companyA.stylistId, shareBps: 10000 }]), lineId, companyA.tenantId],
      )
      return result
    })
    expect(posted.kind).toBe('posted')

    const returnSaleId = randomUUID()
    const returnLineId = randomUUID()
    await inTenant(salonActor(companyA), async (tx, run) => {
      const prepared = await prepareReturn(tx, companyA, saleId, {
        originalSaleItemId: lineId, itemId: companyA.fixture.itemId, quantity: '-1.000',
      })
      await run(
        `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, original_branch_id, subtotal, discount_amount,
           tax_amount, total, paid_amount, status, is_return, return_against, salon_posting_epoch,
           salon_posting_writer, salon_commission_owner)
         VALUES ($1, $2, 'RTN-LEGACY', $3, $3, '-0.300', '0.000', '0.000', '-0.300', '0.000', 'completed', true, $4,
           1, 'pos', 'salon_v1')`,
        [returnSaleId, companyA.tenantId, companyA.branchId, saleId],
      )
      await run(
        `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           original_sale_item_id)
         VALUES ($1, $2, $3, $4, 'Loose pieces', '-1.000', '0.300', '-0.300', $5)`,
        [returnLineId, companyA.tenantId, returnSaleId, companyA.fixture.itemId, lineId],
      )
      await postSalonReversals(tx, prepared, { saleId: returnSaleId, branchId: companyA.branchId, lineIds: [returnLineId] })
    })

    // 10% of 0.900 is 0.090; one of the three pieces takes back a third of it, 0.030.
    expect((await ledgerOf(companyA)).map(shapeOf)).toEqual([
      ['earn', '3.000', '0.900', '0.090', 1],
      ['return', '-1.000', '-0.300', '-0.030', 0],
    ])
  })
})

// ─── T108: the historical fraction of the loyalty return ────────────────────

interface PointsCase {
  readonly name: string
  readonly originalPoints: number
  readonly cumulative: number
  readonly original: number
  readonly already?: number
  readonly settleRemaining?: boolean
  /** The target and the delta the allocation answers. */
  readonly expected: readonly [number, number]
}

const POINTS_CASES: readonly PointsCase[] = [
  { name: 'three of 24 pieces of 240 points return 30 points', originalPoints: 240, cumulative: 3000, original: 24000, expected: [30, 30] },
  { name: 'the exhaustion of the base returns every point that is still open', originalPoints: 240, cumulative: 24000, original: 24000, already: 30, expected: [240, 210] },
  { name: 'half a point rounds up once', originalPoints: 25, cumulative: 12000, original: 24000, expected: [13, 13] },
  { name: 'a cumulative base beyond the original never returns more than the original points', originalPoints: 240, cumulative: 30000, original: 24000, expected: [240, 240] },
  { name: 'points already returned above the target give nothing more', originalPoints: 240, cumulative: 3000, original: 24000, already: 200, expected: [30, 0] },
  { name: 'the settlement of what is left returns every open point without a fraction of its own', originalPoints: 240, cumulative: 0, original: 24000, already: 30, settleRemaining: true, expected: [240, 210] },
  { name: 'a sale without points returns no point', originalPoints: 0, cumulative: 3000, original: 24000, expected: [0, 0] },
]

describe('018 T108: the historical physical fraction of the loyalty return (pure)', () => {
  const currency = 'KWD'
  /** A carton of 24 pieces for 7.800, of which 0.600 was paid with points. */
  const carton = loyaltyReturnBasis({
    redeemedPoints: 600, originalSubtotal: '7.800', originalDiscount: '0', originalTotal: '7.200', currency,
  })

  it('reads the basis of a carton that redeemed 0.600 of its 7.800', () => {
    expect(carton).toEqual({ applies: true, originalLineTotal: '7.800', paidForLines: '7.200' })
  })

  it('gives back 0.900, the 3/24 of the 7.200 that was paid, for the first three pieces', () => {
    expect(loyaltyReturnMoney({
      basis: carton,
      priorReturnedLineTotals: [],
      priorReturnedMoney: [],
      returnedLineTotal: '0.975',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(3000), originalBaseMills: BigInt(24000) },
      currency,
    })).toEqual({ cumulativeLineTotal: '0.975', money: '0.900' })
  })

  it('follows the historical fraction and not the ratio of the value of the lines when the two differ', () => {
    // Two lines: the carton of 24 pieces for 7.800 and one loose piece for 0.350. The three pieces
    // that come back are 3 of the 25 pieces of the sale, and 0.975 of its 8.150.
    const basis = loyaltyReturnBasis({
      redeemedPoints: 600, originalSubtotal: '8.150', originalDiscount: '0', originalTotal: '7.550', currency,
    })
    const input = {
      basis, priorReturnedLineTotals: [], priorReturnedMoney: [], returnedLineTotal: '0.975',
      allOriginalLinesReturned: false, currency,
    }
    // 3/25 of 7.550 is exactly 0.906.
    expect(loyaltyReturnMoney({
      ...input, historicalFraction: { cumulativeBaseMills: BigInt(3000), originalBaseMills: BigInt(25000) },
    }).money).toBe('0.906')
    // The ratio of the lines alone gives 0.975/8.150 of 7.550, which is 0.903.
    expect(loyaltyReturnMoney(input).money).toBe('0.903')
  })

  it('settles the remaining 6.300 when the 24 pieces are exhausted, so the returns sum to the 7.200 that was paid', () => {
    expect(loyaltyReturnMoney({
      basis: carton,
      priorReturnedLineTotals: ['0.975'],
      priorReturnedMoney: ['0.900'],
      returnedLineTotal: '6.825',
      allOriginalLinesReturned: true,
      historicalFraction: { cumulativeBaseMills: BigInt(24000), originalBaseMills: BigInt(24000) },
      currency,
    })).toEqual({ cumulativeLineTotal: '7.800', money: '6.300' })
  })

  it('settles the balance when the base is exhausted, even though the caller says lines are still out', () => {
    expect(loyaltyReturnMoney({
      basis: carton,
      priorReturnedLineTotals: ['0.975'],
      priorReturnedMoney: ['0.900'],
      returnedLineTotal: '6.825',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(24000), originalBaseMills: BigInt(24000) },
      currency,
    }).money).toBe('6.300')
  })

  it('gives the delivery fee back only with the last line on the historical fraction: half of the goods pays 1.250 of the 2.750, and the rest 1.500', () => {
    // Goods for 2.500 with a delivery fee of 0.750: 3.250 in all, of which 0.500 was paid with points.
    const withFee = loyaltyReturnBasis({
      redeemedPoints: 50, originalSubtotal: '2.500', originalDiscount: '0', originalTotal: '2.750',
      originalDeliveryFee: '0.750', currency,
    })
    expect(withFee).toEqual({ applies: true, originalLineTotal: '3.250', paidForLines: '2.750', deliveryFee: '0.750' })

    // Half of the goods is half of the 2.500 they cost: 1.250. It is NOT half of the 3.250 with the
    // fee, which would hand 0.375 of the fee back while goods are still out.
    const half = loyaltyReturnMoney({
      basis: withFee,
      priorReturnedLineTotals: [],
      priorReturnedMoney: [],
      returnedLineTotal: '1.250',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(1000), originalBaseMills: BigInt(2000) },
      currency,
    })
    expect(half).toEqual({ cumulativeLineTotal: '1.250', money: '1.250' })
    expect(half.money).not.toBe('1.625')

    // The last line settles the balance: the fee comes back with it, and the returns sum to what was paid.
    const rest = loyaltyReturnMoney({
      basis: withFee,
      priorReturnedLineTotals: ['1.250'],
      priorReturnedMoney: ['1.250'],
      returnedLineTotal: '1.250',
      allOriginalLinesReturned: true,
      historicalFraction: { cumulativeBaseMills: BigInt(2000), originalBaseMills: BigInt(2000) },
      currency,
    })
    expect(rest).toEqual({ cumulativeLineTotal: '2.500', money: '1.500' })
    expect(toMinor(half.money) + toMinor(rest.money)).toBe(toMinor('2.750'))
  })

  it('answers the same money as the ratio of the value of the lines when the points paid the whole delivery fee', () => {
    // The same goods and the same fee, paid 2.000: the 1.250 of points cover the fee of 0.750 and 0.500 of the goods.
    const withFee = loyaltyReturnBasis({
      redeemedPoints: 125, originalSubtotal: '2.500', originalDiscount: '0', originalTotal: '2.000',
      originalDeliveryFee: '0.750', currency,
    })
    expect(withFee).toEqual({ applies: true, originalLineTotal: '3.250', paidForLines: '2.000', deliveryFee: '0.750' })
    const input = {
      basis: withFee, priorReturnedLineTotals: [], priorReturnedMoney: [], returnedLineTotal: '1.250',
      allOriginalLinesReturned: false, currency,
    }
    // Half the goods are 1.250 of the 3.250, and of the 2.750 the customer gave for the sale that is 1.0577: 1.058.
    const byFraction = loyaltyReturnMoney({
      ...input, historicalFraction: { cumulativeBaseMills: BigInt(1000), originalBaseMills: BigInt(2000) },
    }).money
    const byValue = loyaltyReturnMoney(input).money
    expect([byFraction, byValue]).toEqual(['1.058', '1.058'])
  })

  it('gives no money back for goods that were paid with points alone, with or without a delivery fee', () => {
    // The whole sale was paid with points: 3.250 of them, the fee included. No money was paid.
    const pointsOnly = loyaltyReturnBasis({
      redeemedPoints: 325, originalSubtotal: '2.500', originalDiscount: '0', originalTotal: '0.000',
      originalDeliveryFee: '0.750', currency,
    })
    expect(pointsOnly).toEqual({ applies: true, originalLineTotal: '3.250', paidForLines: '0.000', deliveryFee: '0.750' })
    // The share of half the goods comes to 0.288, and a return never pays more than the customer paid.
    expect(loyaltyReturnMoney({
      basis: pointsOnly,
      priorReturnedLineTotals: [],
      priorReturnedMoney: [],
      returnedLineTotal: '1.250',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(1000), originalBaseMills: BigInt(2000) },
      currency,
    }).money).toBe('0.000')
  })

  it('returns the accepted service with the goods and keeps the delivery fee until the last line', () => {
    // Goods for 2.500, an accepted service of 0.500 and a delivery fee of 0.750: 3.750 in all, paid 3.250.
    const withService = loyaltyReturnBasis({
      redeemedPoints: 50, originalSubtotal: '2.500', originalDiscount: '0', originalTotal: '3.250',
      originalService: '0.500', originalDeliveryFee: '0.750', currency,
    })
    expect(withService).toEqual({ applies: true, originalLineTotal: '3.750', paidForLines: '3.250', deliveryFee: '0.750' })
    // Half of the goods and of their service is (2.500 + 0.500) / 2 = 1.500; the fee stays with the sale.
    expect(loyaltyReturnMoney({
      basis: withService,
      priorReturnedLineTotals: [],
      priorReturnedMoney: [],
      returnedLineTotal: '1.500',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(1000), originalBaseMills: BigInt(2000) },
      currency,
    }).money).toBe('1.500')
  })

  it('rounds half up once, on the exact ratio of the integers', () => {
    const odd = loyaltyReturnBasis({
      redeemedPoints: 600, originalSubtotal: '7.800', originalDiscount: '0', originalTotal: '7.203', currency,
    })
    // 4/24 of 7.203 is 1.2005: the half fil rounds up to 1.201.
    expect(loyaltyReturnMoney({
      basis: odd,
      priorReturnedLineTotals: [],
      priorReturnedMoney: [],
      returnedLineTotal: '1.300',
      allOriginalLinesReturned: false,
      historicalFraction: { cumulativeBaseMills: BigInt(4000), originalBaseMills: BigInt(24000) },
      currency,
    }).money).toBe('1.201')
  })

  it('refuses a fraction without an original base or with a negative cumulative base, and a count of points, original or already returned, that is not a nonnegative integer', () => {
    const refusalInput = {
      basis: carton, priorReturnedLineTotals: [], priorReturnedMoney: [], returnedLineTotal: '0.975',
      allOriginalLinesReturned: false, currency,
    }
    for (const historicalFraction of [
      { cumulativeBaseMills: BigInt(0), originalBaseMills: BigInt(0) },
      { cumulativeBaseMills: BigInt(-3000), originalBaseMills: BigInt(24000) },
    ]) {
      expect(() => loyaltyReturnMoney({ ...refusalInput, historicalFraction })).toThrow(RangeError)
      expect(() => allocateLoyaltyPointsByFraction({ originalPoints: 240, ...historicalFraction })).toThrow(RangeError)
    }
    expect(() => allocateLoyaltyPointsByFraction({
      originalPoints: -1, cumulativeBaseMills: BigInt(3000), originalBaseMills: BigInt(24000),
    })).toThrow(RangeError)
    expect(() => allocateLoyaltyPointsByFraction({
      originalPoints: 2.5, cumulativeBaseMills: BigInt(3000), originalBaseMills: BigInt(24000),
    })).toThrow(RangeError)
    // A count of points already returned that is not a nonnegative integer is refused the same way:
    // it is never read as zero, and never carried into the delta.
    for (const alreadyReversedPoints of [-5, 1.5, Number.NaN]) {
      expect(() => allocateLoyaltyPointsByFraction({
        originalPoints: 240, cumulativeBaseMills: BigInt(3000), originalBaseMills: BigInt(24000), alreadyReversedPoints,
      })).toThrow(RangeError)
    }
  })

  it('does not drift: a point count at the edge of the exact range of the float is allocated on integers', () => {
    // 9007199254740991 / 3 is 3002399751580330.333, which rounds down. The float division
    // answers 3002399751580330.5, which a float rounding takes up.
    const allocated = allocateLoyaltyPointsByFraction({
      originalPoints: 9007199254740991, cumulativeBaseMills: BigInt(1), originalBaseMills: BigInt(3),
    })
    expect(allocated.targetPoints).toBe(3002399751580330)
    // The control of the claim: the float path really answers something else here.
    expect(Math.round(9007199254740991 / 3)).toBe(3002399751580331)
    expect(allocated.targetPoints).not.toBe(Math.round(9007199254740991 / 3))
  })

  for (const row of POINTS_CASES) {
    it(row.name, () => {
      const allocated = allocateLoyaltyPointsByFraction({
        originalPoints: row.originalPoints,
        cumulativeBaseMills: BigInt(row.cumulative),
        originalBaseMills: BigInt(row.original),
        alreadyReversedPoints: row.already,
        settleRemaining: row.settleRemaining,
      })
      expect([allocated.targetPoints, allocated.deltaPoints]).toEqual(row.expected)
    })
  }
})

// ─── FR-037.AC-4: the historical cost after a cost change ───────────────────

type LedgerAccount =
  | 'receivable' | 'income' | 'cash' | 'card' | 'stock' | 'cogs' | 'tax' | 'payable' | 'advance' | 'expense'

const LEDGER_DEFINITIONS: ReadonlyArray<{
  readonly key: LedgerAccount
  readonly name: string
  readonly number: string
  readonly rootType: string
  readonly accountType: string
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
  readonly fiscalYearId: string
  readonly accounts: Record<LedgerAccount, string>
}

interface CostScene {
  readonly tenant: UomTenantFixture
  readonly fixture: ReferenceFixture
  readonly ledger: LedgerFixture
  readonly shiftId: string
}

/** The W fixture sells one piece at 0.350, so its carton of 24 is 8.400. */
const PIECE_PRICE_MINOR = 350
const CARTON_TOTAL = fromMinor(PIECE_PRICE_MINOR * 24)

async function seedLedger(tenantId: string): Promise<LedgerFixture> {
  const fiscalYearId = randomUUID()
  // The year covers today: every voucher of the scene is posted inside it.
  await query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenantId],
  )
  const accounts = {} as Record<LedgerAccount, string>
  for (const definition of LEDGER_DEFINITIONS) {
    const accountId = randomUUID()
    await query(
      `INSERT INTO chart_of_accounts (id, tenant_id, name, account_number, root_type, account_type, currency)
       VALUES ($1, $2, $3, $4, $5, $6, 'KWD')`,
      [accountId, tenantId, definition.name, definition.number, definition.rootType, definition.accountType],
    )
    accounts[definition.key] = accountId
  }
  await query(
    `INSERT INTO accounting_settings (
       tenant_id, default_receivable_account_id, default_payable_account_id, default_income_account_id,
       default_expense_account_id, default_cash_account_id, default_bank_account_id, default_tax_account_id,
       default_cogs_account_id, default_stock_account_id, default_advance_received_account_id,
       current_fiscal_year_id, auto_post_sales
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)`,
    [
      tenantId, accounts.receivable, accounts.payable, accounts.income, accounts.expense,
      accounts.cash, accounts.card, accounts.tax, accounts.cogs, accounts.stock, accounts.advance, fiscalYearId,
    ],
  )
  await query(
    `INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
     VALUES ($1, 'Cash', 'cash', 'cash', $2, true, 1), ($1, 'Card', 'bank', 'card', $3, true, 2)`,
    [tenantId, accounts.cash, accounts.card],
  )
  return { fiscalYearId, accounts }
}

/** A register that allows the price and the discount to change, and an open shift of the owner on it. */
async function seedOpenShift(tenant: UomTenantFixture, entryNumber: string): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id, status,
       allow_rate_change, allow_discount_change, max_discount_percent)
     VALUES ($1, $2, 'Register', $3, $4, 'active', true, true, '100')`,
    [profileId, tenant.tenantId, tenant.branchId, tenant.warehouseId],
  )
  await query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, profileId, tenant.userId],
  )
  await query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
    [openingEntryId, tenant.tenantId, entryNumber, profileId, tenant.userId, tenant.warehouseId, tenant.branchId],
  )
  await query(
    `INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
     VALUES ($1, $2, 'cash', '100.000')`,
    [tenant.tenantId, openingEntryId],
  )
  return openingEntryId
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

/** A fresh retail company with the W fixture, a ledger that posts its sales and an open shift. */
async function newCostScene(): Promise<CostScene> {
  caseSeq += 1
  mockSession = null
  const tenant = await createUomTenant(pglite, 'uom-historical-cost-' + caseSeq)
  const fixture = await seedReferenceFixture(pglite, tenant, 'W')
  const ledger = await seedLedger(tenant.tenantId)
  const shiftId = await seedOpenShift(tenant, 'OPEN-' + caseSeq)
  mockSession = makeSession(tenant)
  return { tenant, fixture, ledger, shiftId }
}

interface SoldCartonCost {
  readonly saleId: string
  readonly lineId: string
  readonly invoiceNo: string
  readonly branchId: string
  readonly warehouseId: string
  readonly lineCogs: string
  readonly basePieces: string
}

/** Sells one carton of 24 pieces through the real handler of `POST /api/sales`. */
async function sellCarton(scene: CostScene): Promise<SoldCartonCost> {
  const response = await createSale(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      uomContractVersion: 1,
      warehouseId: scene.tenant.warehouseId,
      posOpeningEntryId: scene.shiftId,
      cartItems: [{
        itemId: scene.fixture.itemId,
        name: 'Fixture W',
        itemUnitId: mappingOf(scene.fixture, 'carton'),
        unitVersion: 1,
        quantity: '1',
        unitPrice: CARTON_TOTAL,
        total: CARTON_TOTAL,
      }],
      subtotal: CARTON_TOTAL,
      discount: '0',
      tax: '0',
      total: CARTON_TOTAL,
      payments: [{ method: 'cash', amount: CARTON_TOTAL }],
    }),
  }))
  const text = await response.text()
  if (response.status !== 200) throw new Error('POST /api/sales answered ' + response.status + ': ' + text.slice(0, 400))

  const sales = await query<{ id: string; invoice_no: string; branch_id: string; warehouse_id: string }>(
    'SELECT id, invoice_no, branch_id, warehouse_id FROM sales WHERE tenant_id = $1 AND NOT is_return',
    [scene.tenant.tenantId],
  )
  const sale = sales[0]
  const lines = await query<{ id: string; line_cogs: string; base_quantity: string }>(
    `SELECT id, line_cogs::text AS line_cogs, base_quantity::text AS base_quantity
     FROM sale_items WHERE tenant_id = $1 AND sale_id = $2`,
    [scene.tenant.tenantId, sale?.id],
  )
  const line = lines[0]
  if (!sale || !line) throw new Error('The carton was not written as one sale with one line')
  return {
    saleId: sale.id,
    lineId: line.id,
    invoiceNo: sale.invoice_no,
    branchId: sale.branch_id,
    warehouseId: sale.warehouse_id,
    lineCogs: line.line_cogs,
    basePieces: line.base_quantity,
  }
}

/** The cost of the item rises after the sale, and the change is recorded the way a manual adjustment is. */
async function raiseCost(scene: CostScene, newCost: string): Promise<void> {
  await query(
    'UPDATE items SET cost_price = $3 WHERE tenant_id = $1 AND id = $2',
    [scene.tenant.tenantId, scene.fixture.itemId, newCost],
  )
  await query(
    `INSERT INTO item_cost_history (tenant_id, item_id, source, previous_cost_price, new_cost_price, notes)
     VALUES ($1, $2, 'manual_adjustment', '0.250', $3, 'T100: the cost of the item rose after the sale')`,
    [scene.tenant.tenantId, scene.fixture.itemId, newCost],
  )
}

interface CostState {
  /** What the line froze when it was issued, in thousandths. */
  readonly original: number
  /** What the returns that are still active gave back, in thousandths. */
  readonly returned: number
  /** The cost that is still active on the invoice, in thousandths. */
  readonly active: number
  /** The pieces of the line that are still out. */
  readonly piecesLeft: number
  /** The balance of the account of the cost of the goods sold, in thousandths. */
  readonly netCogs: number
}

/**
 * The historical cost of the invoice. The line keeps the cost it was issued
 * at and never changes: the returned cost lives on the lines of the returns,
 * so what is left is read, never stored on the original line.
 */
async function costState(scene: CostScene, sale: SoldCartonCost): Promise<CostState> {
  const [row] = await query<{ status: string; line_cogs: string; returned: string; returned_pieces: string }>(
    `SELECT s.status::text AS status, si.line_cogs::text AS line_cogs,
       COALESCE((SELECT sum(ri.returned_cogs) FROM sale_items ri
                  JOIN sales r ON r.tenant_id = ri.tenant_id AND r.id = ri.sale_id
                  WHERE ri.tenant_id = si.tenant_id AND ri.original_sale_item_id = si.id
                    AND r.status <> 'void'), 0::numeric)::text AS returned,
       COALESCE((SELECT sum(-ri.base_quantity) FROM sale_items ri
                  JOIN sales r ON r.tenant_id = ri.tenant_id AND r.id = ri.sale_id
                  WHERE ri.tenant_id = si.tenant_id AND ri.original_sale_item_id = si.id
                    AND r.status <> 'void'), 0::numeric)::text AS returned_pieces
     FROM sale_items si JOIN sales s ON s.tenant_id = si.tenant_id AND s.id = si.sale_id
     WHERE si.tenant_id = $1 AND si.id = $2`,
    [scene.tenant.tenantId, sale.lineId],
  )
  if (!row) throw new Error('The line of the carton does not exist: ' + sale.lineId)
  const original = toMinor(row.line_cogs)
  const returned = toMinor(row.returned)
  const voided = row.status === 'void'
  return {
    original,
    returned,
    active: voided ? 0 : original - returned,
    piecesLeft: voided ? 0 : toMinor(sale.basePieces) - toMinor(row.returned_pieces),
    netCogs: await netOfAccount(scene, scene.ledger.accounts.cogs),
  }
}

async function netOfAccount(scene: CostScene, accountId: string): Promise<number> {
  const [row] = await query<{ net: string }>(
    'SELECT COALESCE(sum(debit) - sum(credit), 0)::text AS net FROM gl_entries WHERE tenant_id = $1 AND account_id = $2',
    [scene.tenant.tenantId, accountId],
  )
  return toMinor(row?.net ?? '0')
}

/** The legs of one voucher on the stock account (1400) and on the account of the cost (5100). */
async function costLegs(scene: CostScene, voucherType: string, voucherId: string): Promise<string[][]> {
  const rows = await query<{ account_number: string; debit: string; credit: string }>(
    `SELECT a.account_number, e.debit::text AS debit, e.credit::text AS credit
     FROM gl_entries e JOIN chart_of_accounts a ON a.id = e.account_id
     WHERE e.tenant_id = $1 AND e.voucher_type = $2 AND e.voucher_id = $3
       AND a.account_number IN ('1400', '5100')
     ORDER BY a.account_number`,
    [scene.tenant.tenantId, voucherType, voucherId],
  )
  return rows.map(row => [row.account_number, row.debit, row.credit])
}

interface VoucherRow {
  readonly voucher_type: string
  readonly voucher_id: string
  readonly voucher_number: string | null
  readonly debit: string
  readonly credit: string
}

function vouchersOf(scene: CostScene): Promise<VoucherRow[]> {
  return query<VoucherRow>(
    `SELECT voucher_type, voucher_id, voucher_number, sum(debit)::text AS debit, sum(credit)::text AS credit
     FROM gl_entries WHERE tenant_id = $1
     GROUP BY voucher_type, voucher_id, voucher_number
     ORDER BY voucher_type, voucher_number`,
    [scene.tenant.tenantId],
  )
}

async function ledgerEntryCount(scene: CostScene): Promise<number> {
  const [row] = await query<{ count: string }>(
    'SELECT count(*)::text AS count FROM gl_entries WHERE tenant_id = $1',
    [scene.tenant.tenantId],
  )
  return Number(row?.count ?? '0')
}

/** Every voucher of the company balances on its own, and the ledger as a whole balances. */
async function expectLedgerBalanced(scene: CostScene): Promise<void> {
  const vouchers = await vouchersOf(scene)
  expect(vouchers.length).toBeGreaterThan(0)
  expect(vouchers.map(voucher => [voucher.voucher_type, voucher.voucher_number, toMinor(voucher.debit) === toMinor(voucher.credit)]))
    .toEqual(vouchers.map(voucher => [voucher.voucher_type, voucher.voucher_number, true]))
  const debit = vouchers.reduce((sum, voucher) => sum + toMinor(voucher.debit), 0)
  const credit = vouchers.reduce((sum, voucher) => sum + toMinor(voucher.credit), 0)
  expect(debit).toBeGreaterThan(0)
  expect(credit).toBe(debit)
}

interface PieceReturn {
  readonly returnSaleId: string
  readonly returnLineId: string
  readonly invoiceNo: string
  readonly returnedCogs: string
  readonly returnedMinor: bigint
}

/**
 * Writes the return of whole pieces of the carton and posts its refund to the
 * ledger, in one transaction. The cost the return gives back is the share of
 * the ORIGINAL cost of the line for the pieces that came back so far; the
 * cost the item carries today plays no part in it.
 */
async function postReturnPiecesCost(
  scene: CostScene,
  sale: SoldCartonCost,
  pieces: number,
  piecesSoFar: number,
  allocatedSoFar: bigint,
): Promise<PieceReturn> {
  const returnedMinor = allocateReturnEntitlement({
    originalMinor: BigInt(toMinor(sale.lineCogs)),
    originalBaseMills: BigInt(toMinor(sale.basePieces)),
    cumulativeReturnedBaseMills: BigInt((pieces + piecesSoFar) * 1000),
    previouslyAllocatedMinor: allocatedSoFar,
  })
  const returnedCogs = amountFromMinor(returnedMinor, 'KWD')
  const refund = fromMinor(pieces * PIECE_PRICE_MINOR)
  const lineTotal = '-' + refund
  const quantity = '-' + pieces.toFixed(3)

  const returnSaleId = randomUUID()
  const returnLineId = randomUUID()
  const invoiceNo = 'RTN-COGS-' + randomUUID().slice(0, 8)
  const saleDate = new Date().toISOString().slice(0, 10)
  const voucher = await inTenant(
    { userId: scene.tenant.userId, tenantId: scene.tenant.tenantId },
    async (tx, run) => {
      await run(
        `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, original_branch_id, warehouse_id, subtotal,
           discount_amount, tax_amount, total, paid_amount, status, is_return, return_against, payment_method)
         VALUES ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $8, '0.000', 'completed', true, $9, 'cash')`,
        // The document of a return carries negative amounts; the posting of its refund takes what it gives back.
        [returnSaleId, scene.tenant.tenantId, invoiceNo, sale.branchId, sale.branchId, sale.warehouseId,
          lineTotal, lineTotal, sale.saleId],
      )
      await run(
        `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           original_sale_item_id, item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment,
           unit_version, base_quantity, returned_cogs)
         VALUES ($1, $2, $3, $4, 'Fixture W', $5, $6, $7, $8, $9, 'pcs', 'pcs', 1, '1.0000', 1, $10, $11)`,
        [returnLineId, scene.tenant.tenantId, returnSaleId, scene.fixture.itemId, quantity,
          fromMinor(PIECE_PRICE_MINOR), lineTotal, sale.lineId, mappingOf(scene.fixture, 'base'),
          quantity, returnedCogs],
      )
      return postSaleToGL(tx, scene.tenant.tenantId, {
        saleId: returnSaleId,
        invoiceNumber: invoiceNo,
        saleDate,
        subtotal: refund,
        tax: '0',
        discount: '0',
        total: refund,
        amountPaid: refund,
        creditAmount: '0',
        costOfGoodsSold: returnedCogs,
        paymentMethod: 'cash',
        isReturn: true,
        refundMethod: 'cash',
      })
    },
  )
  expect(voucher).toHaveLength(4)
  return { returnSaleId, returnLineId, invoiceNo, returnedCogs, returnedMinor }
}

/** Cancels a return: the document is voided and its refund is reversed in the ledger. */
async function cancelReturn(scene: CostScene, document: PieceReturn): Promise<string[]> {
  const reversed = await inTenant(
    { userId: scene.tenant.userId, tenantId: scene.tenant.tenantId },
    async (tx, run) => {
      await run(
        `UPDATE sales SET status = 'void', voided_at = now(), void_reason = $1
         WHERE id = $2 AND tenant_id = $3 AND is_return`,
        ['T100: the return was cancelled', document.returnSaleId, scene.tenant.tenantId],
      )
      return postVoidToGL(tx, scene.tenant.tenantId, 'refund', document.returnSaleId)
    },
  )
  return reversed ?? []
}

/** Voids an invoice: the status changes and its voucher is reversed in the ledger. */
async function voidInvoice(scene: CostScene, saleId: string): Promise<string[]> {
  const reversed = await inTenant(
    { userId: scene.tenant.userId, tenantId: scene.tenant.tenantId },
    async (tx, run) => {
      await run(
        `UPDATE sales SET status = 'void', voided_at = now(), void_reason = $1 WHERE id = $2 AND tenant_id = $3`,
        ['T100: the invoice was voided', saleId, scene.tenant.tenantId],
      )
      return postVoidToGL(tx, scene.tenant.tenantId, 'sale', saleId)
    },
  )
  return reversed ?? []
}

describe('018 FR-037.AC-4: the historical cost of the goods sold after a cost change (PGlite)', () => {
  it('keeps 6.000 on the carton, claws 0.750 back for three pieces at the old cost, and restores it when the return is voided', async () => {
    const scene = await newCostScene()
    const sale = await sellCarton(scene)

    // The cost is frozen when the line is issued: 24 pieces at 0.250.
    expect(sale.lineCogs).toBe('6.000')
    expect(sale.basePieces).toBe('24.000')
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 0, active: 6000, piecesLeft: 24000, netCogs: 6000 })
    expect(await costLegs(scene, 'sale', sale.saleId)).toEqual([
      ['1400', '0.000', '6.000'],
      ['5100', '6.000', '0.000'],
    ])
    await expectLedgerBalanced(scene)

    await raiseCost(scene, '0.400')
    expect(await query<{ cost_price: string }>(
      'SELECT cost_price::text AS cost_price FROM items WHERE tenant_id = $1 AND id = $2',
      [scene.tenant.tenantId, scene.fixture.itemId],
    )).toEqual([{ cost_price: '0.400' }])
    expect((await query<{ change: string }>(
      `SELECT previous_cost_price::text || '>' || new_cost_price::text AS change FROM item_cost_history
       WHERE tenant_id = $1 AND item_id = $2`,
      [scene.tenant.tenantId, scene.fixture.itemId],
    )).map(row => row.change)).toContain('0.250>0.400')

    // The line keeps the cost it was issued at: nobody rewrites it, and the
    // returned cost is never written onto it.
    expect(await costState(scene, sale)).toMatchObject({ original: 6000, active: 6000, netCogs: 6000 })
    await expect(
      pglite.query('UPDATE sale_items SET line_cogs = $1 WHERE id = $2', ['9.600', sale.lineId]),
    ).rejects.toThrow(/UOM_SNAPSHOT_IMMUTABLE/)
    await expect(
      pglite.query('UPDATE sale_items SET returned_cogs = $1 WHERE id = $2', ['0.750', sale.lineId]),
    ).rejects.toThrow(/UOM_SNAPSHOT_IMMUTABLE/)

    // Three of the 24 pieces: 3/24 of the original 6.000 is 0.750, whatever the cost is today.
    const three = await postReturnPiecesCost(scene, sale, 3, 0, BigInt(0))
    expect(three.returnedMinor).toBe(BigInt(750))
    expect(three.returnedCogs).toBe('0.750')
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 750, active: 5250, piecesLeft: 21000, netCogs: 5250 })
    expect(await costLegs(scene, 'refund', three.returnSaleId)).toEqual([
      ['1400', '0.750', '0.000'],
      ['5100', '0.000', '0.750'],
    ])
    await expect(
      pglite.query('UPDATE sale_items SET returned_cogs = $1 WHERE id = $2', ['9.600', three.returnLineId]),
    ).rejects.toThrow(/UOM_SNAPSHOT_IMMUTABLE/)
    await expectLedgerBalanced(scene)

    // The return is cancelled: its document is void and its legs leave the ledger.
    const reversed = await cancelReturn(scene, three)
    expect(reversed.length).toBeGreaterThan(0)
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 0, active: 6000, piecesLeft: 24000, netCogs: 6000 })
    expect((await vouchersOf(scene)).map(voucher => voucher.voucher_number)).toContain('REV-' + three.invoiceNo)
    await expectLedgerBalanced(scene)

    // The same three pieces come back again.
    const retry = await postReturnPiecesCost(scene, sale, 3, 0, BigInt(0))
    expect(retry.returnedCogs).toBe('0.750')
    expect(retry.returnSaleId).not.toBe(three.returnSaleId)
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 750, active: 5250, piecesLeft: 21000, netCogs: 5250 })
    await expectLedgerBalanced(scene)

    // The remaining 21 pieces exhaust the line: 24/24 of 6.000 less the 0.750 already given.
    const rest = await postReturnPiecesCost(scene, sale, 21, 3, BigInt(750))
    expect(rest.returnedCogs).toBe('5.250')
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 6000, active: 0, piecesLeft: 0, netCogs: 0 })
    await expectLedgerBalanced(scene)

    // Nothing is left to return: a further piece is refused by the allocation itself.
    expect(() => allocateReturnEntitlement({
      originalMinor: BigInt(6000),
      originalBaseMills: BigInt(24000),
      cumulativeReturnedBaseMills: BigInt(27000),
      previouslyAllocatedMinor: BigInt(6000),
    })).toThrow(RangeError)
  })

  it('reverses the exact 6.000 of a fresh carton once when it is voided after the cost rose to 0.400', async () => {
    const scene = await newCostScene()
    const sale = await sellCarton(scene)
    await raiseCost(scene, '0.400')

    const reversed = await voidInvoice(scene, sale.saleId)
    expect(reversed.length).toBeGreaterThan(0)
    expect(await query<{ status: string }>('SELECT status FROM sales WHERE tenant_id = $1 AND id = $2', [scene.tenant.tenantId, sale.saleId]))
      .toEqual([{ status: 'void' }])
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 0, active: 0, piecesLeft: 0, netCogs: 0 })
    expect((await vouchersOf(scene)).map(voucher => voucher.voucher_number)).toContain('REV-' + sale.invoiceNo)
    await expectLedgerBalanced(scene)

    // The voucher is reversed once: a second reversal writes nothing.
    const entriesBefore = await ledgerEntryCount(scene)
    const again = await inTenant(
      { userId: scene.tenant.userId, tenantId: scene.tenant.tenantId },
      tx => postVoidToGL(tx, scene.tenant.tenantId, 'sale', sale.saleId),
    )
    expect(again).toEqual([])
    expect(await ledgerEntryCount(scene)).toBe(entriesBefore)
    expect(await costState(scene, sale)).toEqual({ original: 6000, returned: 0, active: 0, piecesLeft: 0, netCogs: 0 })
    await expectLedgerBalanced(scene)
  })
})
