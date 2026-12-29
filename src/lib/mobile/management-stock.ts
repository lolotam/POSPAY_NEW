import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  branches,
  items,
  stockMovements,
  stockTakeItems,
  stockTakes,
  stockTransferItems,
  stockTransfers,
  warehouseStock,
  warehouses,
} from '@/lib/db/schema'
import { counterDayStamp, nextYearlyCounterNumber } from '@/lib/db/document-number'
import { stockMovementInsert, stockTransferInsert } from '@/lib/branches/inserts'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'
import { parseKwdMills } from './pos-money'
import type { LinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import type { MobileManagementContext } from './management-team'

// The daily management service of the catalog and the stock (037-F T039,
// FR-018). Everything here runs inside the supplied tenant RLS transaction of
// the isolated Android demo: the caller's live manageItems / manageInventory
// permission, their branch scope and every catalog, balance, count, adjustment
// and transfer record are the REAL shared web records (items, warehouse_stock,
// stock_takes, stock_take_items, stock_transfers, stock_transfer_items,
// stock_movements) written exactly the way the web writers write them — no
// shadow ledger and no new table. The contract is the PosPayManagement v1
// surface of e2e/tests/mobile/management-fixture.ts (T036): catalog writes are
// direct steps with a strict body, a price guard and a stale-record guard
// (ITEM_CHANGED); the three stock mutations are review/confirm operations whose
// reservation freezes the reviewed terms and the live balance snapshot under a
// `warehouse_stock` FOR UPDATE lock, defers EVERY write into the returned
// commit closure and lets the common wrapper (037-F route) fingerprint
// input+terms+snapshot, compare it on confirmation (STOCK_CHANGED) and execute
// the commit exactly once in the same transaction. Both ends of a transfer sit
// inside the caller's scope or the action is refused before anything moves;
// a quantity above the available stock is INSUFFICIENT_STOCK at the reservation
// and again at the confirmation. Quantities are integers (the mobile contract);
// stored stock is parsed and written as exact bigint mills. Every action input
// is validated strictly in this file: an unknown or wrongly typed key is
// refused before any record is read. The route (037-F) owns the endpoint, the
// session, the operation registry and the transaction; this module answers the
// step of one action.

export type ManagementStockRefusalCode =
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ITEM_CHANGED'
  | 'STOCK_CHANGED'
  | 'INSUFFICIENT_STOCK'

export type ManagementStockAction =
  | 'itemCreate'
  | 'itemUpdate'
  | 'stockCount'
  | 'stockAdjust'
  | 'stockTransfer'

export interface ManagementItemView {
  itemId: string
  name: string
  /** The client contract carries the sku as a bounded string; a missing sku reads as empty. */
  sku: string
  sellingPrice: string
  updatedAt: string
}

export interface ManagementWarehouseView {
  warehouseId: string
  name: string
  branchId: string
  branchName: string
}

export interface ManagementBalanceView {
  warehouseId: string
  itemId: string
  quantity: number
}

/** The catalog and inventory sections of the state read, each present only for a holder of its permission. */
export interface ManagementStockState {
  items?: ManagementItemView[]
  warehouses?: ManagementWarehouseView[]
  balances?: ManagementBalanceView[]
}

/** The one-time write of a confirmed stock operation, executed by the wrapper inside the same transaction. */
export interface ManagementStockCommitment {
  /** The document number of the produced record (countNo, adjustmentNo, transferNo) — the client's resultRef. */
  resultRef: string
  /** The raw result object of the fixture contract. */
  result: Record<string, unknown>
}

export type ManagementStockStep =
  | { ok: false; status: 400 | 403 | 404 | 409; code: ManagementStockRefusalCode }
  | { ok: true; value: ManagementItemView }
  | {
    ok: true
    terms: Record<string, unknown>
    /** The JSON-safe balance snapshot the wrapper fingerprints and compares on confirmation. */
    snapshot: Record<string, unknown>
    commit: () => Promise<ManagementStockCommitment>
  }

type ManagementStockRefusal = Extract<ManagementStockStep, { ok: false }>

function refuse(status: 400 | 403 | 404 | 409, code: ManagementStockRefusalCode): ManagementStockRefusal {
  return { ok: false, status, code }
}

// The bounded surface of the workspace, matching the client limits
// (mobile/src/api/protocol.ts INPUT_LIMITS and the Android ManagementProtocol).
const MAX_ROWS = 500
const MAX_ITEM_NAME = 100
const MAX_SKU = 40
const MAX_REASON = 500
const MAX_QUANTITY = 1_000_000
const MAX_REVISION = 1_000_000_000

// The wire contract of the price (the T036 fixture POSITIVE_KWD): a KWD string
// with exactly three fractional digits and at most six integer digits.
const PRICE_PATTERN = /^[0-9]{1,6}\.[0-9]{3}$/
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

const ITEM_CREATE_KEYS = { required: ['name', 'sellingPrice'], optional: ['sku'] } as const
const ITEM_UPDATE_KEYS = { required: ['itemId', 'expectedUpdatedAt'], optional: ['name', 'sellingPrice'] } as const
const STOCK_COUNT_KEYS = { required: ['operationId', 'warehouseId', 'itemId', 'countedQuantity'], optional: ['reviewedRevision'] } as const
const STOCK_ADJUST_KEYS = { required: ['operationId', 'warehouseId', 'itemId', 'newQuantity'], optional: ['reason', 'reviewedRevision'] } as const
const STOCK_TRANSFER_KEYS = { required: ['operationId', 'fromWarehouseId', 'toWarehouseId', 'itemId', 'quantity'], optional: ['reviewedRevision'] } as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Strict body shape: exactly the known keys, every required key present. */
function strictKeys(input: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return false
  }
  for (const key of required) {
    if (!(key in input)) return false
  }
  return true
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return UUID_PATTERN.test(value) ? value.toLowerCase() : null
}

function branchInScope(scope: BranchScope, branchId: string): boolean {
  try {
    requireBranchAccess(scope, branchId)
    return true
  } catch (error) {
    if (error instanceof BranchScopeError) return false
    throw error
  }
}

/** A trimmed non-empty string of at most the given length, or null. */
function trimmedText(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > limit) return null
  return trimmed
}

/** An integer quantity inside the mobile contract range, or null. */
function countOf(value: unknown, min: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > MAX_QUANTITY) return null
  return value
}

/** Parses a stored stock decimal into exact mills; an unreadable stock is a server fault. */
function stockMills(text: string): bigint {
  try {
    return parseBaseQuantityText(text).mills
  } catch {
    throw new Error('MOBILE_MANAGEMENT_STOCK_UNREADABLE')
  }
}

// ---------------------------------------------------------------------------
// Document numbers of the produced records
// ---------------------------------------------------------------------------

/**
 * The count number of one mobile stock count, in the shared web format
 * `SC-YYYYMMDD-###` (the rule of the stock-takes route) under the same
 * advisory lock, so a mobile count and a web count can never take one number.
 */
async function nextCountNumber(tx: TenantDb, tenantId: string): Promise<string> {
  const prefix = `SC-${counterDayStamp(new Date())}-`
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stock_take_' || ${tenantId}))`)
  const [row] = await tx.select({
    maxSeq: sql<string>`COALESCE(MAX(CAST(substr(${stockTakes.countNo}, ${prefix.length + 1}::int) AS bigint)), 0)`,
  }).from(stockTakes).where(and(
    eq(stockTakes.tenantId, tenantId),
    sql`${stockTakes.countNo} LIKE ${prefix + '%'}`,
    sql`substr(${stockTakes.countNo}, ${prefix.length + 1}::int) ~ '^[0-9]+$'`,
  ))
  return `${prefix}${String(Number(row?.maxSeq ?? 0) + 1).padStart(3, '0')}`
}

/**
 * The adjustment number of one mobile stock adjustment (`ADJ-####`, the fixture
 * format) from the shared per-tenant counter table — the shared stock records
 * carry no adjustment documents of their own, so the mobile adjustment numbers
 * itself on the counter row the other document series use.
 */
async function nextAdjustmentNumber(tx: TenantDb, tenantId: string): Promise<string> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stock_adjustment_' || ${tenantId}))`)
  const result = await tx.execute(sql`
    INSERT INTO document_counters (tenant_id, series, last_value)
    VALUES (${tenantId}, 'ADJ', 1)
    ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = document_counters.last_value + 1
    RETURNING last_value::text
  `)
  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const value = rows[0]?.last_value
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error('Could not take the next stock adjustment number')
  }
  return `ADJ-${String(value).padStart(4, '0')}`
}

// ---------------------------------------------------------------------------
// State read (catalog, warehouses, balances)
// ---------------------------------------------------------------------------

/**
 * The catalog and inventory sections of the state read: the active items of
 * the company for a holder of manageItems, and the active warehouses of the
 * caller's scope with their live balances for a holder of manageInventory.
 * Every section is present only when its permission holds, so the route
 * composes the state answer without leaking a category the caller may not see.
 */
export async function readManagementStock(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
): Promise<ManagementStockState> {
  const [manageItems, manageInventory] = await Promise.all([
    holdsMobilePermission(tx, member, 'manageItems'),
    holdsMobilePermission(tx, member, 'manageInventory'),
  ])
  const state: ManagementStockState = {}

  if (manageItems) {
    const rows = await tx.select({
      id: items.id,
      name: items.name,
      sku: items.sku,
      sellingPrice: items.sellingPrice,
      updatedAt: items.updatedAt,
    }).from(items).where(and(
      eq(items.tenantId, ctx.tenantId), eq(items.isActive, true),
    )).orderBy(asc(items.name), asc(items.id)).limit(MAX_ROWS)
    state.items = rows.map((row) => ({
      itemId: row.id,
      name: row.name,
      sku: row.sku ?? '',
      sellingPrice: row.sellingPrice,
      updatedAt: row.updatedAt.toISOString(),
    }))
  }

  if (manageInventory) {
    // The active warehouses of the caller's scope with the name of their branch.
    const branchFilter = scope.mode === 'scoped'
      ? (scope.branchIds.length === 0 ? sql`false` : inArray(warehouses.branchId, scope.branchIds))
      : undefined
    const warehouseRows = await tx.select({
      id: warehouses.id,
      name: warehouses.name,
      branchId: warehouses.branchId,
      branchName: branches.name,
    }).from(warehouses).innerJoin(branches, and(
      eq(branches.tenantId, warehouses.tenantId),
      eq(branches.id, warehouses.branchId),
      eq(branches.isActive, true),
    )).where(and(
      eq(warehouses.tenantId, ctx.tenantId),
      eq(warehouses.isActive, true),
      branchFilter,
    )).orderBy(asc(warehouses.name), asc(warehouses.id)).limit(MAX_ROWS)

    state.warehouses = warehouseRows.map((row) => ({
      warehouseId: row.id,
      name: row.name,
      branchId: row.branchId,
      branchName: row.branchName,
    }))

    // The live balances of those warehouses, one row per held stock record.
    if (warehouseRows.length === 0) {
      state.balances = []
    } else {
      const balanceRows = await tx.select({
        warehouseId: warehouseStock.warehouseId,
        itemId: warehouseStock.itemId,
        currentStock: warehouseStock.currentStock,
      }).from(warehouseStock).where(and(
        eq(warehouseStock.tenantId, ctx.tenantId),
        inArray(warehouseStock.warehouseId, warehouseRows.map((row) => row.id)),
      )).orderBy(asc(warehouseStock.warehouseId), asc(warehouseStock.itemId)).limit(MAX_ROWS)
      state.balances = balanceRows.map((row) => ({
        warehouseId: row.warehouseId,
        itemId: row.itemId,
        quantity: Number(row.currentStock),
      }))
    }
  }

  return state
}

// ---------------------------------------------------------------------------
// Catalog maintenance (direct steps)
// ---------------------------------------------------------------------------

/**
 * Creates one stock-tracked product of the company. The rules, in the order
 * the fixture answers them: live manageItems, strict body, a trimmed name of
 * at most 100 characters, a price in the wire format, an optional trimmed sku
 * of at most 40 characters that no other item of the company already holds
 * (the shared unique index, refused cleanly instead of as a server fault).
 */
async function runItemCreate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  input: unknown,
): Promise<ManagementStockStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageItems'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, ITEM_CREATE_KEYS.required, ITEM_CREATE_KEYS.optional)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const name = trimmedText(input.name, MAX_ITEM_NAME)
  if (name === null) return refuse(400, 'INVALID_REQUEST')
  if (typeof input.sellingPrice !== 'string' || !PRICE_PATTERN.test(input.sellingPrice) ||
    parseKwdMills(input.sellingPrice) === null) {
    return refuse(400, 'INVALID_REQUEST')
  }
  let sku: string | null = null
  if (input.sku !== undefined) {
    if (typeof input.sku !== 'string') return refuse(400, 'INVALID_REQUEST')
    const trimmed = input.sku.trim()
    if (trimmed.length > MAX_SKU) return refuse(400, 'INVALID_REQUEST')
    sku = trimmed.length > 0 ? trimmed : null
  }
  if (sku !== null) {
    const [existing] = await tx.select({ id: items.id }).from(items).where(and(
      eq(items.tenantId, ctx.tenantId), eq(items.sku, sku),
    )).limit(1)
    if (existing) return refuse(400, 'INVALID_REQUEST')
  }

  const [created] = await tx.insert(items).values({
    tenantId: ctx.tenantId,
    name,
    sku,
    sellingPrice: input.sellingPrice,
    kind: 'product',
    trackStock: true,
  }).returning({ id: items.id, updatedAt: items.updatedAt })

  return {
    ok: true as const,
    value: {
      itemId: created.id,
      name,
      sku: sku ?? '',
      sellingPrice: input.sellingPrice,
      updatedAt: created.updatedAt.toISOString(),
    } satisfies ManagementItemView,
  }
}

/**
 * Edits one item's name and/or price. The rules: live manageItems, strict body
 * with at least one change, the item exists (404), and the expected timestamp
 * of the locked row matches (409 ITEM_CHANGED) — a change since the workspace
 * read the list is refused and nothing is written. The stamp of the write
 * advances by at least one millisecond past the locked row's stamp, so two
 * edits inside one millisecond still produce different versions.
 */
async function runItemUpdate(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  input: unknown,
): Promise<ManagementStockStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageItems'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, ITEM_UPDATE_KEYS.required, ITEM_UPDATE_KEYS.optional)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  if (input.name === undefined && input.sellingPrice === undefined) return refuse(400, 'INVALID_REQUEST')

  const itemId = uuidOrNull(input.itemId)
  if (itemId === null) return refuse(404, 'NOT_FOUND')

  const [row] = await tx.select({
    id: items.id,
    name: items.name,
    sku: items.sku,
    sellingPrice: items.sellingPrice,
    updatedAt: items.updatedAt,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), eq(items.id, itemId), eq(items.isActive, true),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')

  let name: string | undefined
  if (input.name !== undefined) {
    name = trimmedText(input.name, MAX_ITEM_NAME) ?? undefined
    if (name === undefined) return refuse(400, 'INVALID_REQUEST')
  }
  let sellingPrice: string | undefined
  if (input.sellingPrice !== undefined) {
    if (typeof input.sellingPrice !== 'string' || !PRICE_PATTERN.test(input.sellingPrice) ||
      parseKwdMills(input.sellingPrice) === null) {
      return refuse(400, 'INVALID_REQUEST')
    }
    sellingPrice = input.sellingPrice
  }

  // The stale check against the locked row: the client echoes the timestamp it
  // read, so any other value means somebody changed the item in between.
  if (typeof input.expectedUpdatedAt !== 'string' || input.expectedUpdatedAt !== row.updatedAt.toISOString()) {
    return refuse(409, 'ITEM_CHANGED')
  }

  const stamp = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1))
  await tx.update(items).set({
    ...(name !== undefined ? { name } : {}),
    ...(sellingPrice !== undefined ? { sellingPrice } : {}),
    updatedAt: stamp,
  }).where(and(eq(items.tenantId, ctx.tenantId), eq(items.id, row.id)))

  return {
    ok: true as const,
    value: {
      itemId: row.id,
      name: name ?? row.name,
      sku: row.sku ?? '',
      sellingPrice: sellingPrice ?? row.sellingPrice,
      updatedAt: stamp.toISOString(),
    } satisfies ManagementItemView,
  }
}

// ---------------------------------------------------------------------------
// Stock operations (review/confirm steps with a deferred commit)
// ---------------------------------------------------------------------------

interface ScopedWarehouse {
  id: string
  name: string
  branchId: string
}

interface StockRow {
  id: string
  warehouseId: string
  currentStock: string
}

/**
 * The parsed operation reference of one stock action: the client generates the
 * operationId (UUID) at the review and repeats it with the reviewedRevision on
 * the confirm call, so both are validated here on every call. A malformed
 * reference is a bad request before any record is read.
 */
function parseOperationRef(input: Record<string, unknown>): { operationId: string; reviewedRevision?: number } | null {
  const operationId = uuidOrNull(input.operationId)
  if (operationId === null) return null
  if (input.reviewedRevision !== undefined) {
    const revision = input.reviewedRevision
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > MAX_REVISION) return null
    return { operationId, reviewedRevision: revision }
  }
  return { operationId }
}

/**
 * One active warehouse of the company whose branch is active, or null when the
 * caller must not learn that the row is there (404). The caller checks the
 * branch scope separately, so an out-of-scope warehouse answers FORBIDDEN.
 */
async function scopedWarehouse(
  tx: TenantDb,
  ctx: MobileManagementContext,
  warehouseId: string,
): Promise<ScopedWarehouse | null> {
  const [row] = await tx.select({
    id: warehouses.id,
    name: warehouses.name,
    branchId: warehouses.branchId,
  }).from(warehouses).innerJoin(branches, and(
    eq(branches.tenantId, warehouses.tenantId),
    eq(branches.id, warehouses.branchId),
    eq(branches.isActive, true),
  )).where(and(
    eq(warehouses.tenantId, ctx.tenantId),
    eq(warehouses.id, warehouseId),
    eq(warehouses.isActive, true),
  )).limit(1)
  return row ?? null
}

/** The active catalog item of the company, or null (404). */
async function scopedItem(
  tx: TenantDb,
  ctx: MobileManagementContext,
  itemId: string,
): Promise<{ id: string; name: string; sku: string | null } | null> {
  const [row] = await tx.select({
    id: items.id,
    name: items.name,
    sku: items.sku,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), eq(items.id, itemId), eq(items.isActive, true),
  )).limit(1)
  return row ?? null
}

/** Locks the stock row of one warehouse and item FOR UPDATE, or null when it does not exist (404). */
async function lockStockRow(
  tx: TenantDb,
  ctx: MobileManagementContext,
  warehouseId: string,
  itemId: string,
): Promise<StockRow | null> {
  const [row] = await tx.select({
    id: warehouseStock.id,
    warehouseId: warehouseStock.warehouseId,
    currentStock: warehouseStock.currentStock,
  }).from(warehouseStock).where(and(
    eq(warehouseStock.tenantId, ctx.tenantId),
    eq(warehouseStock.warehouseId, warehouseId),
    eq(warehouseStock.itemId, itemId),
  )).for('update')
  return row ?? null
}

/**
 * Locks the stock rows of BOTH transfer ends in ONE ascending-id statement, so
 * two opposite transfers serialise on the same order and can never hold one
 * row while waiting for the other. The destination row may be absent (the
 * commit creates it); the source row must exist.
 */
async function lockTransferStockRows(
  tx: TenantDb,
  ctx: MobileManagementContext,
  itemId: string,
  fromWarehouseId: string,
  toWarehouseId: string,
): Promise<{ from: StockRow | null; to: StockRow | null }> {
  const rows = await tx.select({
    id: warehouseStock.id,
    warehouseId: warehouseStock.warehouseId,
    currentStock: warehouseStock.currentStock,
  }).from(warehouseStock).where(and(
    eq(warehouseStock.tenantId, ctx.tenantId),
    eq(warehouseStock.itemId, itemId),
    inArray(warehouseStock.warehouseId, [fromWarehouseId, toWarehouseId]),
  )).orderBy(asc(warehouseStock.id)).for('update')
  return {
    from: rows.find((row) => row.warehouseId === fromWarehouseId) ?? null,
    to: rows.find((row) => row.warehouseId === toWarehouseId) ?? null,
  }
}

/**
 * Reserves (and re-derives on confirmation) one stock count. The reservation
 * freezes the reviewed terms and the live balance snapshot under the
 * warehouse_stock lock; the commit writes the shared count record — one stock
 * take with one counted line — and moves no balance, exactly like the fixture
 * contract answers.
 */
async function runStockCount(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementStockStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageInventory'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, STOCK_COUNT_KEYS.required, STOCK_COUNT_KEYS.optional)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const parsed = parseOperationRef(input)
  if (!parsed) return refuse(400, 'INVALID_REQUEST')
  const countedQuantity = countOf(input.countedQuantity, 0)
  if (countedQuantity === null) return refuse(400, 'INVALID_REQUEST')

  const warehouseId = uuidOrNull(input.warehouseId)
  const warehouse = warehouseId === null ? null : await scopedWarehouse(tx, ctx, warehouseId)
  if (!warehouse) return refuse(404, 'NOT_FOUND')
  if (!branchInScope(scope, warehouse.branchId)) return refuse(403, 'FORBIDDEN')

  const itemId = uuidOrNull(input.itemId)
  const item = itemId === null ? null : await scopedItem(tx, ctx, itemId)
  if (!item) return refuse(404, 'NOT_FOUND')

  const stock = await lockStockRow(tx, ctx, warehouse.id, item.id)
  if (!stock) return refuse(404, 'NOT_FOUND')

  const currentMills = stockMills(stock.currentStock)
  const currentQuantity = Number(stock.currentStock)
  const countedMills = BigInt(countedQuantity) * BigInt(1000)

  const terms = {
    warehouseId: warehouse.id,
    warehouseName: warehouse.name,
    itemId: item.id,
    itemName: item.name,
    countedQuantity,
    currentQuantity,
  }

  const commit = async (): Promise<ManagementStockCommitment> => {
    const countNo = await nextCountNumber(tx, ctx.tenantId)
    const now = new Date()
    const varianceMills = countedMills - currentMills
    const [take] = await tx.insert(stockTakes).values({
      tenantId: ctx.tenantId,
      countNo,
      warehouseId: warehouse.id,
      status: 'completed',
      countType: 'partial',
      createdBy: ctx.userId,
      startedAt: now,
      completedAt: now,
      totalItems: 1,
      itemsCounted: 1,
      varianceCount: varianceMills === BigInt(0) ? 0 : 1,
    }).returning({ id: stockTakes.id })
    await tx.insert(stockTakeItems).values({
      tenantId: ctx.tenantId,
      stockTakeId: take.id,
      itemId: item.id,
      itemName: item.name,
      itemSku: item.sku,
      expectedQuantity: formatBaseQuantity(currentMills),
      countedQuantity: formatBaseQuantity(countedMills),
      variance: formatBaseQuantity(varianceMills),
      countedBy: ctx.userId,
      countedAt: now,
    })
    return {
      resultRef: countNo,
      result: {
        countId: take.id,
        countNo,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        itemId: item.id,
        itemName: item.name,
        currentQuantity,
        countedQuantity,
      },
    }
  }

  return { ok: true as const, terms, snapshot: { currentQuantity }, commit }
}

/**
 * Reserves (and re-derives on confirmation) one stock adjustment. The commit
 * writes the new balance on the locked row and one adjustment movement in the
 * shared stock_movements table — the movement is the adjustment record of the
 * shared web writers, with the magnitude of the variance as the web writers
 * post it and the reason as its note.
 */
async function runStockAdjust(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementStockStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageInventory'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, STOCK_ADJUST_KEYS.required, STOCK_ADJUST_KEYS.optional)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const parsed = parseOperationRef(input)
  if (!parsed) return refuse(400, 'INVALID_REQUEST')
  const newQuantity = countOf(input.newQuantity, 0)
  if (newQuantity === null) return refuse(400, 'INVALID_REQUEST')
  let reason: string | undefined
  if (input.reason !== undefined) {
    if (typeof input.reason !== 'string' || input.reason.trim().length > MAX_REASON) return refuse(400, 'INVALID_REQUEST')
    const trimmed = input.reason.trim()
    if (trimmed.length > 0) reason = trimmed
  }

  const warehouseId = uuidOrNull(input.warehouseId)
  const warehouse = warehouseId === null ? null : await scopedWarehouse(tx, ctx, warehouseId)
  if (!warehouse) return refuse(404, 'NOT_FOUND')
  if (!branchInScope(scope, warehouse.branchId)) return refuse(403, 'FORBIDDEN')

  const itemId = uuidOrNull(input.itemId)
  const item = itemId === null ? null : await scopedItem(tx, ctx, itemId)
  if (!item) return refuse(404, 'NOT_FOUND')

  const stock = await lockStockRow(tx, ctx, warehouse.id, item.id)
  if (!stock) return refuse(404, 'NOT_FOUND')

  const currentMills = stockMills(stock.currentStock)
  const currentQuantity = Number(stock.currentStock)
  const newMills = BigInt(newQuantity) * BigInt(1000)

  const terms: Record<string, unknown> = {
    warehouseId: warehouse.id,
    warehouseName: warehouse.name,
    itemId: item.id,
    itemName: item.name,
    currentQuantity,
    newQuantity,
  }
  if (reason !== undefined) terms.reason = reason

  const commit = async (): Promise<ManagementStockCommitment> => {
    const adjustmentNo = await nextAdjustmentNumber(tx, ctx.tenantId)
    await tx.update(warehouseStock).set({
      currentStock: formatBaseQuantity(newMills),
      updatedAt: new Date(),
    }).where(and(
      eq(warehouseStock.tenantId, ctx.tenantId),
      eq(warehouseStock.id, stock.id),
    ))
    // The magnitude of the variance, the way the shared web writers (bulk
    // adjustments and completed stock takes) post their adjustment movements.
    const varianceMills = newMills - currentMills
    const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
      tenantId: ctx.tenantId,
      warehouseId: warehouse.id,
      itemId: item.id,
      type: 'adjustment',
      quantity: formatBaseQuantity(varianceMills < BigInt(0) ? -varianceMills : varianceMills),
      branchId: warehouse.branchId,
      referenceType: 'stock_adjustment',
      ...(reason !== undefined ? { notes: reason } : {}),
      createdBy: ctx.userId,
    })).returning({ id: stockMovements.id })
    return {
      resultRef: adjustmentNo,
      result: {
        adjustmentId: movement.id,
        adjustmentNo,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        itemId: item.id,
        itemName: item.name,
        previousQuantity: currentQuantity,
        newQuantity,
      },
    }
  }

  return { ok: true as const, terms, snapshot: { currentQuantity }, commit }
}

/**
 * Reserves (and re-derives on confirmation) one stock transfer between two
 * warehouses of the caller's scope. The reservation refuses a quantity above
 * the available stock of the source (INSUFFICIENT_STOCK) and so does the
 * confirmation, which re-reads the locked rows. The commit writes the shared
 * transfer with its line, moves both balances exactly once and posts the two
 * movements the web transfer writer posts — out at the source, in at the
 * destination, each carrying the branch of its own end.
 */
async function runStockTransfer(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  input: unknown,
): Promise<ManagementStockStep> {
  if (!(await holdsMobilePermission(tx, member, 'manageInventory'))) return refuse(403, 'FORBIDDEN')
  if (!isRecord(input) || !strictKeys(input, STOCK_TRANSFER_KEYS.required, STOCK_TRANSFER_KEYS.optional)) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const parsed = parseOperationRef(input)
  if (!parsed) return refuse(400, 'INVALID_REQUEST')
  const quantity = countOf(input.quantity, 1)
  if (quantity === null) return refuse(400, 'INVALID_REQUEST')

  const fromWarehouseId = uuidOrNull(input.fromWarehouseId)
  const toWarehouseId = uuidOrNull(input.toWarehouseId)
  if (fromWarehouseId !== null && fromWarehouseId === toWarehouseId) return refuse(400, 'INVALID_REQUEST')

  const from = fromWarehouseId === null ? null : await scopedWarehouse(tx, ctx, fromWarehouseId)
  if (!from) return refuse(404, 'NOT_FOUND')
  if (!branchInScope(scope, from.branchId)) return refuse(403, 'FORBIDDEN')
  const to = toWarehouseId === null ? null : await scopedWarehouse(tx, ctx, toWarehouseId)
  if (!to) return refuse(404, 'NOT_FOUND')
  if (!branchInScope(scope, to.branchId)) return refuse(403, 'FORBIDDEN')

  const itemId = uuidOrNull(input.itemId)
  const item = itemId === null ? null : await scopedItem(tx, ctx, itemId)
  if (!item) return refuse(404, 'NOT_FOUND')

  const rows = await lockTransferStockRows(tx, ctx, item.id, from.id, to.id)
  if (!rows.from) return refuse(404, 'NOT_FOUND')
  const fromRow: StockRow = rows.from
  const toRow = rows.to

  const quantityMills = BigInt(quantity) * BigInt(1000)
  const fromMills = stockMills(fromRow.currentStock)
  if (fromMills < quantityMills) return refuse(409, 'INSUFFICIENT_STOCK')
  const toMills = toRow ? stockMills(toRow.currentStock) : BigInt(0)

  const terms = {
    fromWarehouseId: from.id,
    fromWarehouseName: from.name,
    toWarehouseId: to.id,
    toWarehouseName: to.name,
    itemId: item.id,
    itemName: item.name,
    quantity,
    availableQuantity: Number(fromRow.currentStock),
  }

  const commit = async (): Promise<ManagementStockCommitment> => {
    const transferNo = await nextYearlyCounterNumber(tx, ctx.tenantId, 'ST', new Date())
    const now = new Date()
    const [transfer] = await tx.insert(stockTransfers).values(stockTransferInsert({
      tenantId: ctx.tenantId,
      transferNo,
      fromWarehouseId: from.id,
      toWarehouseId: to.id,
      fromBranchId: from.branchId,
      toBranchId: to.branchId,
      // The mobile transfer executes atomically: both ends move inside this
      // commit, so the shared record is a completed transfer, not a draft.
      status: 'completed',
      requestedBy: ctx.userId,
      shippedAt: now,
      shippedBy: ctx.userId,
      receivedAt: now,
      receivedBy: ctx.userId,
    })).returning({ id: stockTransfers.id })
    await tx.insert(stockTransferItems).values({
      tenantId: ctx.tenantId,
      transferId: transfer.id,
      itemId: item.id,
      quantity: formatBaseQuantity(quantityMills),
    })

    await tx.update(warehouseStock).set({
      currentStock: formatBaseQuantity(fromMills - quantityMills),
      updatedAt: now,
    }).where(and(
      eq(warehouseStock.tenantId, ctx.tenantId),
      eq(warehouseStock.id, fromRow.id),
    ))
    if (toRow) {
      await tx.update(warehouseStock).set({
        currentStock: formatBaseQuantity(toMills + quantityMills),
        updatedAt: now,
      }).where(and(
        eq(warehouseStock.tenantId, ctx.tenantId),
        eq(warehouseStock.id, toRow.id),
      ))
    } else {
      // The destination holds no stock record of the item yet: the arrival
      // creates it, exactly like the web receive step does.
      await tx.insert(warehouseStock).values({
        tenantId: ctx.tenantId,
        warehouseId: to.id,
        itemId: item.id,
        currentStock: formatBaseQuantity(quantityMills),
        minStock: '0',
      })
    }

    await tx.insert(stockMovements).values(stockMovementInsert({
      tenantId: ctx.tenantId,
      warehouseId: from.id,
      itemId: item.id,
      type: 'out',
      quantity: formatBaseQuantity(quantityMills),
      branchId: from.branchId,
      referenceType: 'stock_transfer',
      referenceId: transfer.id,
      notes: `Transfer to ${to.name}`,
      createdBy: ctx.userId,
    }))
    await tx.insert(stockMovements).values(stockMovementInsert({
      tenantId: ctx.tenantId,
      warehouseId: to.id,
      itemId: item.id,
      type: 'in',
      quantity: formatBaseQuantity(quantityMills),
      branchId: to.branchId,
      referenceType: 'stock_transfer',
      referenceId: transfer.id,
      notes: `Transfer from ${from.name}`,
      createdBy: ctx.userId,
    }))

    return {
      resultRef: transferNo,
      result: {
        transferId: transfer.id,
        transferNo,
        fromWarehouseId: from.id,
        fromWarehouseName: from.name,
        toWarehouseId: to.id,
        toWarehouseName: to.name,
        itemId: item.id,
        itemName: item.name,
        quantity,
      },
    }
  }

  return { ok: true as const, terms, snapshot: { availableQuantity: Number(fromRow.currentStock) }, commit }
}

// ---------------------------------------------------------------------------
// Outcome read support
// ---------------------------------------------------------------------------

/**
 * Whether the caller may still read the authoritative outcome of one stock
 * operation: the live manageInventory permission and every warehouse the frozen
 * terms name (one for a count or adjustment, both ends for a transfer) must be
 * an active warehouse of the company inside the caller's current branch scope.
 * A refused answer reveals nothing: the route answers the same NOT_FOUND as an
 * unknown operation.
 */
export async function canReadStockOutcome(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  terms: Record<string, unknown>,
): Promise<boolean> {
  if (!(await holdsMobilePermission(tx, member, 'manageInventory'))) return false
  const warehouseIds: string[] = []
  for (const key of ['warehouseId', 'fromWarehouseId', 'toWarehouseId'] as const) {
    const value = terms[key]
    if (value === undefined) continue
    const id = uuidOrNull(value)
    if (id === null) return false
    if (!warehouseIds.includes(id)) warehouseIds.push(id)
  }
  if (warehouseIds.length === 0) return false
  const rows = await tx.select({
    id: warehouses.id,
    branchId: warehouses.branchId,
  }).from(warehouses).where(and(
    eq(warehouses.tenantId, ctx.tenantId),
    eq(warehouses.isActive, true),
    inArray(warehouses.id, warehouseIds),
  ))
  if (rows.length !== warehouseIds.length) return false
  return rows.every((row) => branchInScope(scope, row.branchId))
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * One management stock action of the workspace inside the supplied tenant
 * transaction. The catalog actions answer the raw item view of the fixture
 * contract; the stock actions answer the frozen terms, the JSON-safe balance
 * snapshot and the deferred commit closure the common wrapper fingerprints,
 * compares on confirmation and executes exactly once in the same transaction.
 */
export async function runManagementStock(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileManagementContext,
  scope: BranchScope,
  action: ManagementStockAction,
  input: unknown,
): Promise<ManagementStockStep> {
  switch (action) {
    case 'itemCreate': return runItemCreate(tx, member, ctx, input)
    case 'itemUpdate': return runItemUpdate(tx, member, ctx, input)
    case 'stockCount': return runStockCount(tx, member, ctx, scope, input)
    case 'stockAdjust': return runStockAdjust(tx, member, ctx, scope, input)
    case 'stockTransfer': return runStockTransfer(tx, member, ctx, scope, input)
    default: return refuse(400, 'INVALID_REQUEST')
  }
}
