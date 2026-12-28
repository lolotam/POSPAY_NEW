import crypto from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { formatKwdMills, parseKwdMills } from './pos-money'
import {
  lockDemoShift, type DemoPosContext, type DemoPosErrorCode, type DemoPosStep, type MobileDemoReceipt,
} from './pos'
import { demoCustomers, demoItems, demoSaleLines, demoSales, demoShifts } from './pos-schema'

// The simulated sale writer of the Android demo (037 T4). One transaction
// records the sale and its lines, deducts the stock and adds the total to the
// demo shift balance; the totals are recalculated on the server from the
// locked catalog rows in bigint mills. A confirmation already committed under
// the same Idempotency-Key replays its stored receipt once, and the same key
// with a changed cart is refused.

export interface DemoSaleInput {
  ctx: DemoPosContext
  shiftId: string
  idempotencyKey: string
  customerId?: string
  lines: ReadonlyArray<{ itemId: string; quantity: number }>
  clientTotal: string
  clientTotalMills: bigint
}

interface CartItem {
  id: string
  name: string
  price: string
  stock: number
}

interface PricedLine {
  itemId: string
  name: string
  quantity: number
  priceMills: bigint
  subtotalMills: bigint
}

type CartPricing =
  | { ok: true; lines: PricedLine[]; totalMills: bigint }
  | { ok: false; kind: 'invalid'; code: DemoPosErrorCode }

/**
 * Commits the simulated sale. The shift row is locked first, so concurrent
 * confirmations of the same shift serialize; the idempotency lookup behind
 * that lock sees every earlier commit, so a retry returns the stored receipt
 * instead of selling twice, and a rejected payload never deducts anything.
 */
export async function recordDemoSale(tx: TenantDb, input: DemoSaleInput): Promise<DemoPosStep<MobileDemoReceipt>> {
  const locked = await lockDemoShift(tx, input.ctx, input.shiftId)
  if (!locked.ok) return locked

  const fingerprint = cartFingerprint(input)
  const replayed = await tx.select({ id: demoSales.id, fingerprint: demoSales.fingerprint })
    .from(demoSales)
    .where(and(eq(demoSales.tenantId, input.ctx.tenantId), eq(demoSales.idempotencyKey, input.idempotencyKey)))
    .limit(1)
  if (replayed.length > 0) {
    if (replayed[0].fingerprint !== fingerprint) return { ok: false, kind: 'invalid', code: 'IDEMPOTENCY_CONFLICT' }
    return { ok: true, value: await readStoredReceipt(tx, input.ctx.tenantId, replayed[0].id) }
  }

  if (locked.value.status !== 'open') return { ok: false, kind: 'invalid', code: 'SHIFT_NOT_OPEN' }
  if (input.customerId && !(await demoCustomerExists(tx, input.ctx, input.customerId))) {
    return { ok: false, kind: 'invalid', code: 'INVALID_REQUEST' }
  }

  const quantities = mergeCartLines(input.lines)
  const items = await lockCartItems(tx, input.ctx, [...quantities.keys()])
  const pricing = priceCart(items, quantities, input.clientTotalMills)
  if (!pricing.ok) return pricing
  return { ok: true, value: await commitDemoSale(tx, input, fingerprint, pricing.lines, pricing.totalMills) }
}

/** Hashes the exact submitted cart, so a reused Idempotency-Key with changed terms is refused. */
function cartFingerprint(input: DemoSaleInput): string {
  return crypto.createHash('sha256').update(JSON.stringify({
    shiftId: input.shiftId,
    customerId: input.customerId ?? null,
    lines: input.lines,
    total: input.clientTotal,
  })).digest('hex')
}

/** Sums duplicate item lines of one cart into a single quantity per item, keeping the cart's first-seen order. */
export function mergeCartLines(lines: ReadonlyArray<{ itemId: string; quantity: number }>): Map<string, number> {
  const quantities = new Map<string, number>()
  for (const line of lines) quantities.set(line.itemId, (quantities.get(line.itemId) ?? 0) + line.quantity)
  return quantities
}

/** The active scoped demo customer check; shared by the beta writer and the 037-D confirm writer. */
export async function demoCustomerExists(tx: TenantDb, ctx: DemoPosContext, customerId: string): Promise<boolean> {
  const [customer] = await tx.select({ id: demoCustomers.id }).from(demoCustomers).where(and(
    eq(demoCustomers.tenantId, ctx.tenantId), eq(demoCustomers.branchId, ctx.branchId),
    eq(demoCustomers.id, customerId), eq(demoCustomers.isActive, true),
  )).limit(1)
  return Boolean(customer)
}

/** Locks the requested catalog rows in id order, so concurrent confirmations serialize without deadlocks. */
async function lockCartItems(tx: TenantDb, ctx: DemoPosContext, itemIds: string[]): Promise<CartItem[]> {
  return tx.select({ id: demoItems.id, name: demoItems.name, price: demoItems.price, stock: demoItems.stock })
    .from(demoItems).where(and(
      eq(demoItems.tenantId, ctx.tenantId), eq(demoItems.branchId, ctx.branchId),
      inArray(demoItems.id, itemIds), eq(demoItems.isActive, true),
    )).orderBy(asc(demoItems.id)).for('update')
}

/** Prices the locked cart in bigint mills, refuses unknown or starving items, and checks the client total as a checksum. */
function priceCart(items: CartItem[], quantities: Map<string, number>, clientTotalMills: bigint): CartPricing {
  const byId = new Map(items.map((item) => [item.id, item]))
  const lines: PricedLine[] = []
  let totalMills = BigInt(0)
  for (const [itemId, quantity] of quantities) {
    const item = byId.get(itemId)
    if (!item) return { ok: false, kind: 'invalid', code: 'INVALID_REQUEST' }
    if (item.stock < quantity) return { ok: false, kind: 'invalid', code: 'INSUFFICIENT_STOCK' }
    const priceMills = parseKwdMills(item.price)
    if (priceMills === null) throw new Error('DEMO_CATALOG_PRICE_UNREADABLE')
    const subtotalMills = priceMills * BigInt(quantity)
    lines.push({ itemId, name: item.name, quantity, priceMills, subtotalMills })
    totalMills += subtotalMills
  }
  if (totalMills !== clientTotalMills) return { ok: false, kind: 'invalid', code: 'INVALID_REQUEST' }
  return { ok: true, lines, totalMills }
}

/** The receipt number of one demo sale; shared by the beta writer and the 037-D confirm writer. */
export function demoReceiptNo(saleId: string): string {
  return `DEMO-${saleId.replace(/-/g, '').slice(0, 8).toUpperCase()}`
}

async function commitDemoSale(
  tx: TenantDb,
  input: DemoSaleInput,
  fingerprint: string,
  lines: PricedLine[],
  totalMills: bigint,
): Promise<MobileDemoReceipt> {
  const saleId = crypto.randomUUID()
  const receiptNo = demoReceiptNo(saleId)
  const total = formatKwdMills(totalMills)
  await tx.insert(demoSales).values({
    id: saleId,
    tenantId: input.ctx.tenantId,
    branchId: input.ctx.branchId,
    userId: input.ctx.userId,
    shiftId: input.shiftId,
    customerId: input.customerId ?? null,
    receiptNo,
    idempotencyKey: input.idempotencyKey,
    fingerprint,
    total,
    payment: 'simulated',
  })
  await tx.insert(demoSaleLines).values(lines.map((line) => ({
    tenantId: input.ctx.tenantId,
    saleId,
    itemId: line.itemId,
    name: line.name,
    quantity: line.quantity,
    unitPrice: formatKwdMills(line.priceMills),
    subtotal: formatKwdMills(line.subtotalMills),
  })))
  for (const line of lines) {
    await tx.update(demoItems)
      .set({ stock: sql`${demoItems.stock} - ${line.quantity}` })
      .where(and(eq(demoItems.tenantId, input.ctx.tenantId), eq(demoItems.id, line.itemId)))
  }
  await tx.update(demoShifts)
    .set({ expectedCash: sql`${demoShifts.expectedCash} + ${total}::numeric` })
    .where(eq(demoShifts.id, input.shiftId))
  return readStoredReceipt(tx, input.ctx.tenantId, saleId)
}

/** Rebuilds the contract receipt of an already committed sale from the stored rows. */
async function readStoredReceipt(tx: TenantDb, tenantId: string, saleId: string): Promise<MobileDemoReceipt> {
  const [sale] = await tx.select({ id: demoSales.id, receiptNo: demoSales.receiptNo, total: demoSales.total })
    .from(demoSales)
    .where(and(eq(demoSales.tenantId, tenantId), eq(demoSales.id, saleId)))
    .limit(1)
  const lines = await tx.select({
    itemId: demoSaleLines.itemId,
    name: demoSaleLines.name,
    quantity: demoSaleLines.quantity,
    unitPrice: demoSaleLines.unitPrice,
    subtotal: demoSaleLines.subtotal,
  }).from(demoSaleLines).where(and(
    eq(demoSaleLines.tenantId, tenantId), eq(demoSaleLines.saleId, saleId),
  )).orderBy(asc(demoSaleLines.itemId))
  return {
    saleId: sale.id,
    receiptNo: sale.receiptNo,
    lines: lines.map(({ itemId, name, quantity, unitPrice, subtotal }) => ({
      itemId, name, quantity, price: unitPrice, subtotal,
    })),
    total: sale.total,
    payment: 'simulated',
  }
}
