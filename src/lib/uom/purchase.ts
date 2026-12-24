import { allocateDiscount, MoneyRangeError, toDbAmount } from '@/lib/money'
import { isValidUuid, UOM_METADATA_KEYS } from './snapshot'
import { uomErrorResponse as refusal } from './http'
import { chartOfAccounts, purchaseItems, purchases } from '@/lib/db/schema'
import { check, evidence } from './cost'
import { hasUomMetadata } from './snapshot'
import { asc, and, eq, inArray } from 'drizzle-orm'
import { withAuthTenantTransaction, type TenantDb } from '@/lib/db'
import { flushEffects } from '@/lib/effects/scope'
import type { CompanySession } from '@/lib/auth'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { items, itemUnits, purchaseOrderItems, purchaseOrders, suppliers, users } from '@/lib/db/schema'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { assertAmount, basis, mills, money, zero, type Components } from './cost'
import { uomError } from './errors'
import { prelockInventory } from './locks'
import { minorFromAmount as minor, lineTotalFromRate } from './money'
import { exactRatioOfDecimal, parseQuantity, requireInventoryQuantity } from './quantity'
import { parseCommercialUomRequestWithClient, resolveItemUnits, type UomQueryable } from './resolve'
import { assertBaseQuantityAssertion, buildStructuredSnapshot, parseStructuredLineSelection, validateAcceptedSnapshot } from './snapshot'

// Preserve explicit UOM assertions, including nulls. Ordinary optional form fields
// keep validateBody's legacy blank/null handling.
const owned = ['stockPosted', 'allocatedComponents', 'orderedComponents', 'receivedComponents',
  'acceptedComponents', 'poCommandId', 'poCommandActorId', 'poCommandHash', 'poCommandResult',
  'unitCode', 'baseUnitCode', 'quantityIncrement', 'measurementUnitCode', 'measuredQuantity', 'pricingBaseAmount']

export const purchaseBody = {
  preserveIdentifierFields: [...UOM_METADATA_KEYS, 'uomContractVersion', 'total', 'components',
    'receivedAssertion', 'acceptedAssertion', 'receivedValue', 'acceptedValue', 'baseQuantityReceived',
    'baseQuantityAccepted', 'baseQuantityRejected', 'receivedQuantities', 'serialNumbers', 'serialIds'],
  checkRaw(raw: unknown) {
    if (!raw || typeof raw !== 'object') return null
    const root = raw as Record<string, unknown>
    const rows = [root, ...[root.items, root.receiveItems].flatMap(v => Array.isArray(v) ? v : [])]
      .filter((v): v is Record<string, unknown> => v != null && typeof v === 'object')
    if (rows.some(v => 'itemUnitId' in v && !isValidUuid(v.itemUnitId))) {
      return uomErrorResponse(uomError('UOM_REFERENCE_INVALID'))
    }
    if (rows.some(v => owned.some(k => k in v) ||
      ('uomContractVersion' in v && (v !== root || v.uomContractVersion !== 1)))) {
      return uomErrorResponse(uomError('UOM_SNAPSHOT_INVALID'))
    }
    return null
  },
}

export function uomErrorResponse(error: unknown) {
  return refusal(error instanceof MoneyRangeError ? uomError('UOM_PRICE_INVALID') : error)
}

export async function purchaseTransaction<T>(run: (
  session: CompanySession, tx: TenantDb, client: UomQueryable, afterCommit: (effect: () => void) => void,
) => Promise<T>) {
  const effects: Array<() => void> = []
  const result = await withAuthTenantTransaction((session, db, client) => {
    // Both node-postgres and PGlite keep the transaction client on the Drizzle session.
    const raw = client ?? (db._.session as { client?: UomQueryable }).client
    if (typeof raw?.query !== 'function') throw new Error('Missing purchase transaction client')
    return run(session, db, raw, (effect) => { effects.push(effect) })
  })
  if (result && !(typeof result === 'object' && 'error' in result) && !(result instanceof Response && !result.ok)) {
    flushEffects(effects)
  }
  return result
}

export async function parents(db: TenantDb, tenantId: string, actor: string, supplier?: string | null) {
  const [user] = await db.select().from(users).where(and(eq(users.tenantId, tenantId), eq(users.id, actor))).for('key share')
  if (!user?.isActive) throw uomError('UOM_PERMISSION_DENIED')
  if (supplier) {
    const [row] = await db.select().from(suppliers).where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, supplier))).for('update')
    if (!row) throw uomError('UOM_REFERENCE_INVALID')
  }
}

export async function lockItems(db: TenantDb, client: UomQueryable, tenantId: string, ids: string[], warehouseId?: string) {
  const itemIds = [...new Set(ids.map(id => id.toLowerCase()))]
  const locked = await prelockInventory(client, { tenantId, itemIds })
  if (locked.itemIds.length !== itemIds.length) throw uomError('UOM_REFERENCE_INVALID')
  // Lock order 11a: the item rows are read FOR UPDATE in identifier order
  // before the vocabulary and mappings (11b) and the stock rows (11c), so two
  // writers of the same items always meet every row in one order.
  const rows = await db
    .select()
    .from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
    .orderBy(asc(items.id))
    .for('update')
  const units = await db.select().from(itemUnits).where(and(eq(itemUnits.tenantId, tenantId), inArray(itemUnits.itemId, itemIds)))
  await prelockInventory(client, { tenantId, itemIds: [], unitIds: units.map(u => u.unitId),
    itemUnitIds: units.map(u => u.id), stockPairs: warehouseId ? itemIds.map(itemId => ({ itemId, warehouseId })) : [] })
  return new Map(rows.map(r => [r.id, r]))
}

type Line = { itemId?: string | null; quantity: string; unitPrice?: string; tax?: string; total?: string }
export async function selections(db: TenantDb, client: UomQueryable, tenantId: string, root: unknown,
  lines: Line[], draftMapping?: string | null) {
  const entries = lines.map(line => {
    if (line !== root) return line
    const copy = { ...line } as Line & { uomContractVersion?: unknown }
    delete copy.uomContractVersion
    return copy
  })
  const stock = entries.filter(l => l.itemId)
  const request = { ...root as object, items: stock }
  if (!('uomContractVersion' in request) && entries.length !== stock.length) {
    await parseCommercialUomRequestWithClient(client, tenantId, { items: entries })
  }
  const { lines: parsed } = await parseCommercialUomRequestWithClient(client, tenantId, request)
  const catalogue = await lockItems(db, client, tenantId, stock.map(l => l.itemId!))
  const units = await resolveItemUnits(client, parsed.map(l => ({
    tenantId, itemId: l.itemId, context: 'purchase', expectedVersion: l.unitVersion,
    itemUnitId: l.legacy && lines.length === 1 ? draftMapping : l.itemUnitId,
    assertedFactor: l.conversionFactor, allowLegacyOmission: l.legacy,
  })))
  const c = await getTenantCurrency(db, tenantId)
  let index = 0
  return lines.map(line => {
    const quantity = parseQuantity(line.quantity)
    requireInventoryQuantity(exactRatioOfDecimal(quantity))
    const price = minor(line.unitPrice ?? '0', c)
    const { minor: net } = lineTotalFromRate({ numerator: price, denominator: BigInt(1) }, quantity, c)
    const amount = toDbAmount(money(net + minor(line.tax ?? '0', c), c), c, { integerDigits: 11 })
    assertAmount(line.total, amount, c)
    if (!line.itemId) {
      check(!hasUomMetadata(line))
      return {}
    }
    const item = catalogue.get(line.itemId.toLowerCase())!
    const unit = units[index++]
    const snap = buildStructuredSnapshot({ ...unit, quantity: line.quantity, whole: item.requiresWholeQuantity || item.trackSerialNumbers })
    if (!parsed[index - 1].legacy) assertBaseQuantityAssertion(parseStructuredLineSelection(stock[index - 1]).baseQuantity, mills(snap.baseQuantity))
    return snap
  })
}

/**
 * Snapshot of one line of a draft purchase order that keeps pre-upgrade legacy
 * draft orders pure legacy: when every stored line of the order carries a plain
 * quantity without a UOM snapshot, a partial line edit or an added line is
 * validated as a legacy line instead of silently turning the order into a
 * mixed v1/UOM document that could no longer submit and receive. The caller
 * must already hold the order row FOR UPDATE (LOCK_ORDER); the line lock here
 * orders after it.
 */
export async function draftOrderLineSelection(db: TenantDb, client: UomQueryable, tenantId: string,
  orderId: string, root: unknown, line: Line, draftMapping?: string | null) {
  const existingLines = await db.select().from(purchaseOrderItems)
    .where(and(eq(purchaseOrderItems.tenantId, tenantId), eq(purchaseOrderItems.purchaseOrderId, orderId)))
    .orderBy(purchaseOrderItems.id).for('update')
  const hasLegacyStock = existingLines.some(l => l.itemId != null && !l.itemUnitId && !l.baseQuantity)
  const hasStructured = existingLines.some(l => l.itemUnitId != null || l.orderedComponents != null)
  if (hasLegacyStock && hasStructured) throw uomError('UOM_SNAPSHOT_INVALID')
  if (!hasLegacyStock) return (await selections(db, client, tenantId, root, [line], draftMapping))[0]
  // A legacy draft must never adopt a v1/UOM selection: resolve the line first
  // so a foreign or invalid itemUnitId fails as UOM_REFERENCE_INVALID on legacy
  // requests exactly as on v1 ones, then refuse the contract marker on the
  // request and any UOM metadata on the line.
  const entry = line === root
    ? { ...line } as Line & { uomContractVersion?: unknown }
    : line as Line & { uomContractVersion?: unknown }
  if (entry !== line) delete entry.uomContractVersion
  await parseCommercialUomRequestWithClient(client, tenantId, { items: [entry] })
  if (typeof root === 'object' && root !== null && 'uomContractVersion' in root &&
    (root as { uomContractVersion?: unknown }).uomContractVersion !== undefined) {
    throw uomError('UOM_SNAPSHOT_INVALID')
  }
  check(!hasUomMetadata(line))
  const c = await getTenantCurrency(db, tenantId)
  const catalogue = line.itemId ? await lockItems(db, client, tenantId, [line.itemId]) : null
  const item = line.itemId ? catalogue?.get(line.itemId.toLowerCase()) : undefined
  if (item && !item.isActive) throw uomError('UOM_REFERENCE_INVALID')
  const quantity = parseQuantity(line.quantity)
  requireInventoryQuantity(exactRatioOfDecimal(quantity), { whole: Boolean(item && (item.requiresWholeQuantity || item.trackSerialNumbers)) })
  const price = minor(line.unitPrice ?? '0', c)
  const { minor: net } = lineTotalFromRate({ numerator: price, denominator: BigInt(1) }, quantity, c)
  const amount = toDbAmount(money(net + minor(line.tax ?? '0', c), c), c, { integerDigits: 11 })
  assertAmount(line.total, amount, c)
  return {}
}

export function historical(line: { itemUnitId: string | null; quantity: string }) {
  return line.itemUnitId ? validateAcceptedSnapshot(line, { quantity: line.quantity }).snapshot : {}
}

export async function freezeOrders(db: TenantDb, scope: BranchScope, tenantId: string,
  orders: Array<{ id: string; branchId: string }>,
  terms?: { lines: Map<string, string>; document: string }) {
  if (!orders.length) return
  for (const order of orders) requireBranchAccess(scope, order.branchId)
  const ids = orders.map(order => order.id)
  const lines = await db.select().from(purchaseOrderItems).where(and(eq(purchaseOrderItems.tenantId, tenantId),
    inArray(purchaseOrderItems.purchaseOrderId, ids))).orderBy(purchaseOrderItems.id).for('update')
  const c = await getTenantCurrency(db, tenantId)
  const discounts = new Map<string, Components['discounts']>()
  const legacyOrders = new Set<string>()
  for (const id of ids) {
    const group = lines.filter(l => l.purchaseOrderId === id)
    const hasLegacyStock = group.some(l => l.itemId != null && !l.itemUnitId && !l.baseQuantity)
    const hasStructured = group.some(l => l.itemUnitId != null || l.orderedComponents != null)
    if (hasLegacyStock && hasStructured) throw uomError('UOM_SNAPSHOT_INVALID')
    if (hasLegacyStock) legacyOrders.add(id)
    const saved = group.map(l => l.orderedComponents ? evidence(l.orderedComponents, c,
      (l.orderedComponents as Components).total).discounts : undefined)
    const line = group.map((l, i) => terms?.lines.get(l.id) ?? saved[i]?.line ?? '0')
    const afterLine = group.map((l, i) => {
      const balance = minor(commercial(l, l.quantity, c), c) - minor(line[i], c)
      if (balance < zero) throw uomError('UOM_TOTAL_MISMATCH')
      return money(balance, c)
    })
    const document = terms?.document ?? money(saved.reduce((n, d) => n + minor(d?.document ?? '0', c), zero), c)
    if (minor(document, c) > afterLine.reduce((n, v) => n + minor(v, c), zero)) throw uomError('UOM_TOTAL_MISMATCH')
    const shares = allocateDiscount(afterLine, document, c)
    group.forEach((l, i) => discounts.set(l.id, { line: line[i], document: shares[i] }))
  }
  const tax = await recalculateDocumentTax(db, tenantId, lines.map(l => ({
    itemId: l.itemId, lineTotal: basis(commercial(l, l.quantity, c), c, '0', null, discounts.get(l.id)).total,
  })), { type: 'purchase', result: 'exact' })
  const accounts = new Set(tax.perItemTax.flatMap(t => t.taxBreakdown?.flatMap(v => v.accountId ? [v.accountId] : []) ?? []))
  if (accounts.size) {
    const rows = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(
      eq(chartOfAccounts.tenantId, tenantId), inArray(chartOfAccounts.id, [...accounts])))
    check(rows.length === accounts.size)
  }
  const groups = new Map<string, Components[]>()
  for (const [i, line] of lines.entries()) {
    historical(line)
    const t = tax.perItemTax[i]
    const taxAmount = t.taxTemplateId != null ? t.taxAmount : line.tax
    const orderedComponents = basis(commercial(line, line.quantity, c), c, taxAmount, t.taxBreakdown, discounts.get(line.id))
    const values = groups.get(line.purchaseOrderId) ?? []
    values.push(orderedComponents)
    groups.set(line.purchaseOrderId, values)
    await db.update(purchaseOrderItems).set(legacyOrders.has(line.purchaseOrderId)
      ? { total: orderedComponents.total, taxBreakdown: t.taxBreakdown, taxAmount, taxTemplateId: t.taxTemplateId,
          taxRate: String(t.taxRate) }
      : { orderedComponents, receivedBaseQuantity: '0', total: orderedComponents.total, taxBreakdown: t.taxBreakdown,
          taxAmount, taxTemplateId: t.taxTemplateId, taxRate: String(t.taxRate) })
      .where(and(eq(purchaseOrderItems.tenantId, tenantId), eq(purchaseOrderItems.id, line.id)))
  }
  for (const [id, values] of groups) await db.update(purchaseOrders).set(totals(values, c))
    .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, id), eq(purchaseOrders.status, 'draft')))
}

export function commercial(line: { unitPrice: string }, quantity: string, currency: string) {
  return lineTotalFromRate({ numerator: minor(line.unitPrice, currency), denominator: BigInt(1) }, parseQuantity(quantity), currency).amount
}

export async function draftTax(db: TenantDb, tenantId: string, lines: { itemId: string | null; lineTotal: string }[],
  inputs: { tax?: string }[]) {
  const tax = await recalculateDocumentTax(db, tenantId, lines, { type: 'purchase', result: 'exact' })
  const values = tax.perItemTax.map((t, i) => basis(lines[i].lineTotal, tax.currency,
    t.taxTemplateId != null ? t.taxAmount : inputs[i].tax, t.taxBreakdown))
  const amounts = totals(values, tax.currency)
  return { ...amounts, totalTax: amounts.taxAmount }
}

export function totals(values: Components[], c: string) {
  const grouped = new Map<string, Components['taxComponents'][number]>()
  for (const value of values) for (const t of value.taxComponents) {
    const key = JSON.stringify([t.id, t.accountId, t.rate, t.inclusive])
    const prior = grouped.get(key)
    grouped.set(key, { ...t, amount: money(minor(prior?.amount ?? '0', c) + minor(t.amount, c), c) })
  }
  const taxBreakdown = Array.from(grouped.values(), t => ({
    taxComponentId: t.id === t.name ? null : t.id, taxName: t.name, rate: t.rate,
    amount: t.amount, accountId: t.accountId, includedInPrice: t.inclusive,
  }))
  const sum = (field: 'total' | 'netSubtotal') => values.reduce((n, v) => n + minor(v[field], c), zero)
  const net = sum('netSubtotal')
  const total = sum('total')
  const dbAmount = (n: bigint) => toDbAmount(money(n, c), c, { integerDigits: 11 })
  return { total: dbAmount(total), subtotal: dbAmount(net), taxAmount: dbAmount(total - net),
    taxBreakdown: taxBreakdown.length ? taxBreakdown : null }
}

export async function lastPurchaseLines<T extends { itemId: string; supplierId: string; lastPurchaseId: string | null }>(
  db: TenantDb, tenantId: string, rows: T[],
) {
  const ids = rows.flatMap(r => r.lastPurchaseId ? [r.lastPurchaseId] : [])
  const lines = ids.length ? await db.select({
    purchaseId: purchaseItems.purchaseId, supplierId: purchases.supplierId, itemId: purchaseItems.itemId,
    quantity: purchaseItems.quantity, unitPrice: purchaseItems.unitPrice, total: purchaseItems.total,
    unitCode: purchaseItems.unitCode, baseQuantity: purchaseItems.baseQuantity, conversionFactor: purchaseItems.conversionFactor,
    purchaseOrderItemId: purchaseItems.purchaseOrderItemId, purchaseReceiptItemId: purchaseItems.purchaseReceiptItemId,
    orderedUnitPrice: purchaseOrderItems.unitPrice, orderedUnit: purchaseOrderItems.unitCode,
  }).from(purchaseItems).innerJoin(purchases, and(eq(purchases.tenantId, tenantId), eq(purchases.id, purchaseItems.purchaseId)))
    .leftJoin(purchaseOrderItems, and(eq(purchaseOrderItems.tenantId, tenantId),
      eq(purchaseOrderItems.id, purchaseItems.purchaseOrderItemId), eq(purchaseOrderItems.itemId, purchaseItems.itemId)))
    .where(and(eq(purchaseItems.tenantId, tenantId), inArray(purchaseItems.purchaseId, ids))) : []
  return rows.map(r => ({ ...r, commercialLines: lines.filter(l => l.purchaseId === r.lastPurchaseId &&
    l.itemId === r.itemId && l.supplierId === r.supplierId) }))
}
