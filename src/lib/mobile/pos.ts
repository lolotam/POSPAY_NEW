import type { NextRequest, NextResponse } from 'next/server'
import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { withTenant, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import type { MobileActor } from './company-access'
import { findMobileActor, hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { mobileJson, mobileRefusal } from './contract'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { demoCustomers, demoItems, demoShifts } from './pos-schema'
import type { MobileContextBinding, MobileSession } from './session'

// Android demo POS shift and catalog service (037 T4). Everything here serves
// the isolated pospay_android_demo database under POSPAY_MOBILE_DEMO=1 only.
// The sale writer lives in pos-sale.ts; this module holds the demo gate, the
// per-request tenant/branch/permission resolution and the shift and catalog
// operations of the contract.

export const MAX_DEMO_BODY_BYTES = 16384

export interface DemoPosContext {
  tenantId: string
  branchId: string
  userId: string
}

/** The session binding narrowed to a request that carries an operating branch; the only shape a demo POS action accepts. */
export interface MobilePosBinding extends MobileContextBinding {
  branchId: string
}

export type DemoPosErrorCode =
  | 'SHIFT_ALREADY_OPEN'
  | 'SHIFT_NOT_OPEN'
  | 'INSUFFICIENT_STOCK'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'

export type DemoPosStep<T> =
  | { ok: true; value: T }
  | { ok: false; kind: 'denied' }
  | { ok: false; kind: 'invalid'; code: DemoPosErrorCode }

export type MobilePosResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'denied' }
  | { kind: 'permission' }
  | { kind: 'invalid'; code: DemoPosErrorCode }
  | { kind: 'unavailable' }

export interface MobileDemoShiftView {
  id: string
  openingCash: string
  expectedCash: string
}

export interface MobileDemoCatalogItem {
  id: string
  name: string
  price: string
  stock: number
}

export interface MobileDemoCustomerView {
  id: string
  name: string
}

export interface MobileDemoPosState {
  shift: MobileDemoShiftView | null
  items: MobileDemoCatalogItem[]
  customers: MobileDemoCustomerView[]
  /**
   * The live processReturns permission of the verified member, projected
   * only when granted (037-D T030): the absence of the field denies, so an
   * older client and a revoked permission both stay closed.
   */
  canProcessReturns?: true
}

export interface MobileDemoReceiptLine {
  itemId: string
  name: string
  quantity: number
  price: string
  subtotal: string
}

export interface MobileDemoReceipt {
  saleId: string
  receiptNo: string
  lines: MobileDemoReceiptLine[]
  total: string
  payment: 'simulated'
}

export interface MobileDemoShiftClose {
  expectedCash: string
  countedCash: string
  variance: string
}

/** True only on the isolated Android demo service; every demo route answers 404 without it. */
export function demoSaleGateOpen(): boolean {
  return process.env.POSPAY_MOBILE_DEMO === '1'
}

const DEMO_DATABASE = 'pospay_android_demo'
let demoDatabaseVerified = false

/** Confirms once per process that the connection really targets the demo database; other databases keep the demo closed. */
export async function verifyDemoDatabase(): Promise<boolean> {
  if (demoDatabaseVerified) return true
  const result = await db.execute(sql`SELECT current_database() AS name`)
  const name = (result as { rows?: Array<{ name?: unknown }> }).rows?.[0]?.name
  if (name !== DEMO_DATABASE) return false
  demoDatabaseVerified = true
  return true
}

/** The bound tenant/user/branch of the mobile session, or null when the session has no operating branch context. */
export function mobilePosBinding(session: MobileSession): MobilePosBinding | null {
  const binding = session.binding
  return binding?.branchId ? (binding as MobilePosBinding) : null
}

/** Resolves the single account-linked tenant user and requires it to be the user bound in the session context. */
export async function resolveMobilePosActor(session: MobileSession, binding: MobilePosBinding): Promise<MobileActor | null> {
  const actor = await findMobileActor({ accountId: session.accountId, tenantId: binding.tenantId })
  return actor && actor.userId === binding.userId ? actor : null
}

/**
 * Runs one demo POS action inside the tenant RLS transaction of the bound
 * context: live company access, live membership, active branch and the live
 * cashier permission (createSales) are re-read on every call, so a revoked
 * member or permission cannot act. The route callback checks the branch scope
 * itself before it touches demo data.
 */
export async function withMobilePosContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, person: TenantSessionContext, ctx: DemoPosContext) => Promise<DemoPosStep<T>>,
): Promise<MobilePosResult<T>> {
  const person: TenantSessionContext = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: DemoPosContext = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    return await withTenant(person, async (tx) => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' }
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'denied' }
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' }
      if (!(await holdsMobilePermission(tx, member, 'createSales'))) return { kind: 'permission' }
      const step = await run(tx, person, ctx)
      return step.ok ? { kind: 'ok', value: step.value } : step
    })
  } catch (error) {
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    console.error('[mobile] demo pos operation is unavailable')
    return { kind: 'unavailable' }
  }
}

/** Maps a demo outcome to the mobile contract answer: 200 success, 400/403/404 refusals, 503 outage. */
export function mobilePosResponse<T>(result: MobilePosResult<T>): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'permission': return mobileRefusal(403, 'MOBILE_NOT_ALLOWED')
    case 'invalid': return mobileRefusal(result.code === 'NOT_FOUND' ? 404 : 400, result.code)
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The sale confirmation key of the contract: a UUID header, normalized; anything else is a bad request. */
export function demoIdempotencyKey(request: NextRequest): string | null {
  const header = request.headers.get('Idempotency-Key')
  return header && IDEMPOTENCY_KEY_PATTERN.test(header) ? header.toLowerCase() : null
}

// The seed names stand in for the barcode column the demo_items table does
// not have: each stable synthetic EAN resolves the one active item of that
// name in the bound branch, and the answer is always the actual row — never
// a hardcoded amount or fixture record.
const DEMO_CATALOG: ReadonlyArray<{ name: string; barcode: string; priceMills: bigint; stock: number }> = [
  { name: 'Water 500ml', barcode: '6290000000016', priceMills: BigInt(250), stock: 120 },
  { name: 'Bread Loaf', barcode: '6290000000023', priceMills: BigInt(150), stock: 80 },
  { name: 'Milk 1L', barcode: '6290000000030', priceMills: BigInt(450), stock: 60 },
  { name: 'Coffee Beans 250g', barcode: '6290000000047', priceMills: BigInt(1750), stock: 40 },
  { name: 'Chocolate Bar', barcode: '6290000000054', priceMills: BigInt(500), stock: 100 },
  { name: 'Notebook A5', barcode: '6290000000061', priceMills: BigInt(750), stock: 50 },
]

const DEMO_CUSTOMER_NAMES = ['Walk-in Customer', 'Fatma', 'Khalid', 'Mariam'] as const

/** Seeds the synthetic catalog and customers of a store the first time it is used; existing stores keep their rows. */
async function ensureDemoCatalog(tx: TenantDb, ctx: DemoPosContext): Promise<void> {
  const [existing] = await tx.select({ id: demoItems.id }).from(demoItems)
    .where(and(eq(demoItems.tenantId, ctx.tenantId), eq(demoItems.branchId, ctx.branchId))).limit(1)
  if (existing) return
  await tx.insert(demoItems).values(DEMO_CATALOG.map((entry) => ({
    tenantId: ctx.tenantId, branchId: ctx.branchId, name: entry.name, price: formatKwdMills(entry.priceMills), stock: entry.stock,
  }))).onConflictDoNothing()
  await tx.insert(demoCustomers).values(DEMO_CUSTOMER_NAMES.map((name) => ({
    tenantId: ctx.tenantId, branchId: ctx.branchId, name,
  }))).onConflictDoNothing()
}

/** The GET /api/mobile/pos answer: open shift of the cashier, the demo catalog with stock, and the customers. */
export async function readDemoPosState(tx: TenantDb, ctx: DemoPosContext): Promise<MobileDemoPosState> {
  await ensureDemoCatalog(tx, ctx)
  const items = await tx.select({
    id: demoItems.id, name: demoItems.name, price: demoItems.price, stock: demoItems.stock,
  }).from(demoItems).where(and(
    eq(demoItems.tenantId, ctx.tenantId), eq(demoItems.branchId, ctx.branchId), eq(demoItems.isActive, true),
  )).orderBy(asc(demoItems.name), asc(demoItems.id))
  const customers = await tx.select({ id: demoCustomers.id, name: demoCustomers.name })
    .from(demoCustomers).where(and(
      eq(demoCustomers.tenantId, ctx.tenantId), eq(demoCustomers.branchId, ctx.branchId), eq(demoCustomers.isActive, true),
    )).orderBy(asc(demoCustomers.name), asc(demoCustomers.id))
  const [shift] = await tx.select({
    id: demoShifts.id, openingCash: demoShifts.openingCash, expectedCash: demoShifts.expectedCash,
  }).from(demoShifts).where(and(
    eq(demoShifts.tenantId, ctx.tenantId), eq(demoShifts.branchId, ctx.branchId),
    eq(demoShifts.userId, ctx.userId), eq(demoShifts.status, 'open'),
  )).limit(1)
  return {
    shift: shift ? { id: shift.id, openingCash: shift.openingCash, expectedCash: shift.expectedCash } : null,
    items: items.map(({ id, name, price, stock }) => ({ id, name, price, stock })),
    customers,
  }
}

// The control characters of Unicode (Cc): a scanned barcode never carries one.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/g

const MAX_DEMO_BARCODE = 128

/** The bounded barcode of a lookup after control stripping, or null when nothing readable remains. */
export function demoLookupBarcode(raw: string): string | null {
  const barcode = raw.replace(CONTROL_CHARACTER, '').trim()
  return barcode.length === 0 || barcode.length > MAX_DEMO_BARCODE ? null : barcode
}

/**
 * Scanner lookup (037-G FR-019): resolves one barcode to the actual active
 * demo item of the bound branch. Unknown barcodes, other-branch items and
 * unprovisioned or inactive stores are a plain miss; no foreign details are
 * ever returned.
 */
export async function lookupDemoItem(tx: TenantDb, ctx: DemoPosContext, barcode: string): Promise<DemoPosStep<MobileDemoCatalogItem>> {
  const seed = DEMO_CATALOG.find((entry) => entry.barcode === barcode)
  if (!seed) return { ok: false, kind: 'invalid', code: 'NOT_FOUND' }
  const [item] = await tx.select({
    id: demoItems.id, name: demoItems.name, price: demoItems.price, stock: demoItems.stock,
  }).from(demoItems).where(and(
    eq(demoItems.tenantId, ctx.tenantId), eq(demoItems.branchId, ctx.branchId),
    eq(demoItems.name, seed.name), eq(demoItems.isActive, true),
  )).orderBy(asc(demoItems.id)).limit(1)
  if (!item) return { ok: false, kind: 'invalid', code: 'NOT_FOUND' }
  return { ok: true, value: { id: item.id, name: item.name, price: item.price, stock: item.stock } }
}

/** Opens the cashier's demo shift; one open shift per branch and user is enforced by the table. */
export async function openDemoShift(
  tx: TenantDb,
  ctx: DemoPosContext,
  openingCashMills: bigint,
): Promise<DemoPosStep<MobileDemoShiftView>> {
  const [open] = await tx.select({ id: demoShifts.id }).from(demoShifts).where(and(
    eq(demoShifts.tenantId, ctx.tenantId), eq(demoShifts.branchId, ctx.branchId),
    eq(demoShifts.userId, ctx.userId), eq(demoShifts.status, 'open'),
  )).limit(1)
  if (open) return { ok: false, kind: 'invalid', code: 'SHIFT_ALREADY_OPEN' }
  const cash = formatKwdMills(openingCashMills)
  try {
    const [shift] = await tx.insert(demoShifts).values({
      tenantId: ctx.tenantId, branchId: ctx.branchId, userId: ctx.userId,
      openingCash: cash, expectedCash: cash,
    }).returning({ id: demoShifts.id })
    return { ok: true, value: { id: shift.id, openingCash: cash, expectedCash: cash } }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, kind: 'invalid', code: 'SHIFT_ALREADY_OPEN' }
    throw error
  }
}

function isUniqueViolation(error: unknown): boolean {
  const direct = error as { code?: unknown } | null
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause
  return direct?.code === '23505' || cause?.code === '23505'
}

/**
 * Locks the cashier's own demo shift of the bound branch for update. A shift
 * of another user, branch or tenant is denied. Callers check status after
 * the sale writer has had a chance to replay a committed receipt.
 */
export async function lockDemoShift(tx: TenantDb, ctx: DemoPosContext, shiftId: string): Promise<DemoPosStep<{ id: string; expectedCash: string; status: string }>> {
  const [shift] = await tx.select({ id: demoShifts.id, status: demoShifts.status, expectedCash: demoShifts.expectedCash })
    .from(demoShifts).where(and(
      eq(demoShifts.tenantId, ctx.tenantId), eq(demoShifts.branchId, ctx.branchId),
      eq(demoShifts.userId, ctx.userId), eq(demoShifts.id, shiftId),
    )).for('update')
  if (!shift) return { ok: false, kind: 'denied' }
  return { ok: true, value: shift }
}

/** Closes the open demo shift and records the counted cash and its variance against the server-tracked expected cash. */
export async function closeDemoShift(
  tx: TenantDb,
  ctx: DemoPosContext,
  shiftId: string,
  countedCashMills: bigint,
): Promise<DemoPosStep<MobileDemoShiftClose>> {
  const locked = await lockDemoShift(tx, ctx, shiftId)
  if (!locked.ok) return locked
  if (locked.value.status !== 'open') return { ok: false, kind: 'invalid', code: 'SHIFT_NOT_OPEN' }
  const expectedMills = parseKwdMills(locked.value.expectedCash)
  if (expectedMills === null) throw new Error('DEMO_SHIFT_TOTAL_UNREADABLE')
  const varianceMills = countedCashMills - expectedMills
  await tx.update(demoShifts).set({
    status: 'closed',
    countedCash: formatKwdMills(countedCashMills),
    variance: formatKwdMills(varianceMills),
    closedAt: new Date(),
  }).where(eq(demoShifts.id, locked.value.id))
  return {
    ok: true,
    value: {
      expectedCash: formatKwdMills(expectedMills),
      countedCash: formatKwdMills(countedCashMills),
      variance: formatKwdMills(varianceMills),
    },
  }
}
