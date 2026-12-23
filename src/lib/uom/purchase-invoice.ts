import { purchaseOrders } from '@/lib/db/schema'
import { assertRowFoundInScope } from '@/lib/branches/scope'
import { assertComponents, projectedPrice } from './cost'
import { purchaseTransaction } from './purchase'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { NextResponse } from 'next/server'
import type { Sources } from './receiving'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { CompanySession } from '@/lib/auth'
import type { TenantDb } from '@/lib/db'
import { purchases, purchaseItems, suppliers, supplierBalanceAudit, costCenters } from '@/lib/db/schema'
import { DOCUMENT_SERIES, nextDocumentNumber, nextDailyCounterNumber } from '@/lib/db/document-number'
import { hashRequest, parseIdempotencyKey, resolveMembership } from '@/lib/idempotency/server'
import { purchaseInsert } from '@/lib/branches/inserts'
import { branchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { addMoney } from '@/lib/money'
import type { receivePurchaseOrderSchema, createPurchaseInvoiceSchema } from '@/lib/validation/schemas/purchases'
import { allocate, assertAmount, check, evidence, mills, zero } from './cost'
import { uomError } from './errors'
import { parents, totals } from './purchase'
import { postStock, prepareStock, supplierCosts, type Posting } from './purchase-stock'
import { formatBaseQuantity as qty, parseQuantity } from './quantity'
import { parseConversionFactor, parseQuantityIncrement } from './decimal'
import { progress, projection, receive, remaining, shares, sources, type Order } from './receiving'
import { parseCommercialUomRequestWithClient, resolveItemUnits, type UomQueryable } from './resolve'
import { buildStructuredSnapshot, readRootContractVersion, validateAcceptedSnapshot } from './snapshot'
import { minorFromAmount, roundHalfUpRatio } from './money'
import { convertToBaseExact, requireInventoryQuantity } from './quantity'
import { currencyDecimals } from '@/lib/money/currencies'

type LegacyLine = { itemId?: string; itemName: string; quantity: string; unitPrice: string; tax?: string; total?: string }
type Invoice = z.infer<typeof createPurchaseInvoiceSchema> & { legacyLines?: LegacyLine[] }
type Delivery = z.infer<typeof receivePurchaseOrderSchema>
type Command = { key: string | null; hash: string; membershipId: string | null; draft?: boolean }

export async function guard(db: TenantDb, client: UomQueryable, session: CompanySession, id: string, request: Request, body: Invoice, draft = false) {
  const key = parseIdempotencyKey(request)
  check(!('error' in key))
  const versioned = readRootContractVersion(body) === 'v1'
  if (!versioned) {
    await parseCommercialUomRequestWithClient(client, session.user.tenantId, {
      items: [...body.items ?? [], ...body.receiveItems ?? [], ...body.legacyLines ?? []],
    })
  }
  check(versioned ? key.key && !body.receivedQuantities && !!body.items !== !!body.receiveItems
    : !body.items && !body.receiveItems && draft === !!body.legacyLines)
  const { tenantId, accountId } = session.user
  if (key.key) await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [[tenantId, id, key.key].join(':')])
  const membership = await resolveMembership(db, accountId, tenantId)
  if (accountId && !membership?.isActive) throw uomError('UOM_PERMISSION_DENIED')
  return { key: key.key, membershipId: membership?.id ?? null, draft,
    hash: hashRequest(draft ? 'purchase-order.draft' : 'purchase-order.invoice', { id }, body) }
}

export async function processOrder(db: TenantDb, client: UomQueryable, session: CompanySession, order: Order,
  input: Delivery | Invoice, command?: Command) {
  const { tenantId, supplierId, warehouseId, branchId, id } = order
  const actor = session.user.id
  const branchScope = scopeOf(session)
  requireBranchAccess(branchScope, branchId)
  const versioned = readRootContractVersion(input) === 'v1'
  const invoice = input as Invoice
  const delivery = input as Delivery
  if (command?.key) {
    // Check current access even when the original response is already durable.
    const [old] = await db.select().from(purchases).where(and(eq(purchases.tenantId, tenantId), eq(purchases.branchId, branchId),
      eq(purchases.purchaseOrderId, id), eq(purchases.poCommandId, command.key)))
    if (old) {
      const saved = old.poCommandResult as { membershipId: string | null; body: object }
      await parents(db, tenantId, actor)
      if (old.poCommandActorId !== actor || saved.membershipId !== command.membershipId) throw uomError('UOM_PERMISSION_DENIED')
      check(old.poCommandHash === command.hash && saved.body)
      return { data: saved.body }
    }
  }
  const state = await sources(db, order, !versioned && !command?.key && !command?.draft)
  let entries = command ? invoice.receiveItems : delivery.items
  if (!versioned && entries) await parseCommercialUomRequestWithClient(client, tenantId, { items: entries })
  if (!state.lines.some(l => l.itemUnitId || l.orderedComponents)) {
    check(!versioned && !command?.key && !command?.draft)
    if (entries) for (const entry of entries) parseQuantity(entry.receivedQuantity, { allowZero: true })
    if (command && state.receipts.length) throw uomError('UOM_SNAPSHOT_INVALID')
    return null
  }
  if (delivery.warehouseId && delivery.warehouseId !== warehouseId) throw uomError('UOM_REFERENCE_INVALID')
  check(['confirmed', 'partially_received', 'fully_received', 'invoice_created'].includes(order.status))
  if (invoice.receivedQuantities && Object.keys(invoice.receivedQuantities).length) {
    entries = Object.entries(invoice.receivedQuantities).map(([itemId, receivedQuantity]) => ({ itemId, receivedQuantity }))
  }
  const c = await getTenantCurrency(db, tenantId)
  await parents(db, tenantId, actor, supplierId)
  assertStampsAgree(branchId, await branchOfWarehouse(db, tenantId, warehouseId), 'The receiving location changed branch.')
  if (invoice.costCenterId) {
    const [center] = await db.select().from(costCenters).where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.id, invoice.costCenterId)))
    if (!center) throw uomError('UOM_REFERENCE_INVALID')
  }
  const now = new Date()
  const receiptNo = entries ? await nextDocumentNumber(db, tenantId, DOCUMENT_SERIES.purchaseReceipt,
    'GRN-' + now.toISOString().slice(0, 10).replace(/-/g, '') + '-') : ''
  const purchaseNo = command ? await nextDailyCounterNumber(db, tenantId, 'PI', now) : ''
  const serials = entries ?? (command ? invoice.items : undefined) ?? []
  const locks = await prepareStock(db, client, order, state.lines.flatMap(l => l.itemId ? [l.itemId] : []),
    serials.flatMap(e => e.serialNumbers ?? []), serials.flatMap(e => e.serialIds ?? []))
  for (const item of locks.catalogue.values()) if (item.kind === 'service') throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  const receipt = entries ? await receive(db, branchScope, client, order, actor, c, state, locks, receiptNo, entries, versioned, input) : null
  if (!command && receipt) assertAmount(delivery.total, totals(receipt.receivedItems.map(r =>
    evidence(r.receivedComponents, c, r.receivedValue)), c).total, c)
  function notify(purchaseId?: string) {
    const branchIds = [branchId]
    logAndBroadcast(tenantId, 'purchase-order', 'updated', id, { branchIds })
    if (receipt) logAndBroadcast(tenantId, 'purchase-receipt', 'created', receipt.receiptId, { branchIds })
    if (input.updateStock) logAndBroadcast(tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds })
    if (purchaseId) {
      logAndBroadcast(tenantId, 'purchase', 'created', purchaseId, { branchIds })
      if (!command?.draft) logAndBroadcast(tenantId, 'supplier', 'updated', supplierId)
    }
  }
  if (!command) {
    check(receipt)
    const status = await progress(db, branchScope, order, state, c)
    return { data: { ...receipt, success: true, status }, notify }
  }
  const purchaseId = randomUUID()
  const claims: Claims = invoice.items ?? (invoice.legacyLines
    ? legacyClaims(state, invoice.legacyLines, c) : state.receipts.flatMap(r => {
    check(r.baseQuantityAccepted && r.stockPosted !== null)
    const left = remaining(r.baseQuantityAccepted, shares(state.billed, r, c))
    return left ? [{ purchaseReceiptItemId: r.id, baseQuantity: qty(left), total: undefined, purchaseOrderItemId: undefined }] : []
  }))
  const { lines, costs, amounts } = await allocateClaims(client, order, state, locks, c, purchaseId, claims,
    !receipt && input.updateStock)
  const draft = command.draft
  assertAmount(invoice.total, amounts.total, c)
  const purchase = { id: purchaseId, tenantId, branchId, supplierId, warehouseId, purchaseOrderId: id, purchaseNo,
    ...amounts, status: draft ? 'draft' as const : 'pending' as const, paidAmount: '0.000', createdBy: actor,
    paymentTerm: invoice.paymentTerm || 'credit', costCenterId: invoice.costCenterId ?? null,
    supplierBillDate: invoice.supplierBillDate || null, supplierInvoiceNo: invoice.supplierInvoiceNo || null, notes: invoice.notes || null }
  const data = draft ? purchase : { purchase, receiptId: receipt?.receiptId, message: 'Invoice ' + purchaseNo + ' created successfully' }
  await db.insert(purchases).values(purchaseInsert({ ...purchase, branchId, ...(command.key && {
    poCommandId: command.key, poCommandActorId: actor, poCommandHash: command.hash,
    poCommandResult: { membershipId: command.membershipId, status: 200, body: data },
  }) }))
  state.billed.push(...await db.insert(purchaseItems).values(lines).returning())
  await progress(db, branchScope, order, state, c)
  if (!draft) {
    await postStock(db, branchScope, order, locks, costs.filter((_, i) => lines[i].stockPosted), purchaseId, purchaseNo, actor)
    await liability(db, order, purchase, actor, costs, c)
  }
  return { data, notify: () => notify(purchaseId) }
}

type Claims = NonNullable<Invoice['items']>

// The two-step receive dialog sends PO quantities without receipt identifiers.
// Accept only a unique, complete outstanding receipt share per requested line.
function legacyClaims(state: Sources, rows: LegacyLine[], c: string): Claims {
  const used = new Set<string>()
  return rows.map(row => {
    const matches = state.lines.filter(l => l.itemId === (row.itemId ?? null) && (l.itemId || l.itemName === row.itemName))
    check(matches.length === 1)
    const [line] = matches
    assertAmount(row.unitPrice, line.unitPrice, c)
    const base = requireInventoryQuantity(convertToBaseExact(parseQuantity(row.quantity),
      parseConversionFactor(line.conversionFactor ?? '1'))).mills
    const candidates = state.receipts.filter(r => r.purchaseOrderItemId === line.id && r.baseQuantityAccepted &&
      remaining(r.baseQuantityAccepted, shares(state.billed, r, c)) === base)
    if (!candidates.length || used.has(line.id)) throw uomError('UOM_INVOICE_OVER_QUANTITY')
    check(candidates.length === 1)
    used.add(line.id)
    const [receipt] = candidates
    // The dialog prorates the legacy flat field to cents, even for KWD.
    // Only accepted components determine the liability.
    if (row.tax !== undefined) {
      const cent = currencyDecimals(c) === 3 ? BigInt(10) : BigInt(1)
      const estimate = roundHalfUpRatio(minorFromAmount(line.tax, c) * base,
        mills(line.baseQuantity ?? line.quantity) * cent) * cent
      if (minorFromAmount(row.tax, c) !== estimate) throw uomError('UOM_TOTAL_MISMATCH')
    }
    return { purchaseReceiptItemId: receipt.id, baseQuantity: qty(base), total: row.total }
  })
}

async function allocateClaims(client: UomQueryable, order: Order, state: Sources,
  locks: Awaited<ReturnType<typeof prepareStock>>, c: string, purchaseId: string, claims: Claims, updateStock: boolean) {
  const { tenantId } = order
  const lines: (typeof purchaseItems.$inferInsert)[] = []
  const costs: Posting[] = []
  if (!claims.length) throw uomError('UOM_INVOICE_OVER_QUANTITY')
  for (const claim of claims) {
    const r = state.receipts.find(row => row.id === claim.purchaseReceiptItemId)
    if (!r) throw uomError('UOM_REFERENCE_INVALID')
    const line = state.lines.find(l => l.id === r.purchaseOrderItemId)
    check(line && line.itemId === r.itemId && r.baseQuantityAccepted && r.stockPosted !== null)
    check(!claim.itemId || claim.itemId === line.itemId)
    check(!claim.purchaseOrderItemId || line.id === claim.purchaseOrderItemId)
    if (updateStock && r.stockPosted) throw uomError('STOCK_ALREADY_UPDATED')
    const prior = shares(state.billed, r, c)
    for (const cost of costs) if (cost.purchaseReceiptItemId === r.id) prior.push(cost)
    parseQuantity(claim.baseQuantity)
    const base = mills(claim.baseQuantity)
    if (base > remaining(r.baseQuantityAccepted, prior)) throw uomError('UOM_INVOICE_OVER_QUANTITY')
    const value = allocate(evidence(r.acceptedComponents, c, r.acceptedValue), r.baseQuantityAccepted, prior, claim.baseQuantity)
    assertAmount(claim.total, value.total, c)
    assertComponents(claim.components, value)
    let unit = line.itemId ? validateAcceptedSnapshot({ ...r, baseQuantity: r.baseQuantityAccepted },
      { quantity: r.quantityAccepted }).snapshot : null
    let quantity = unit ? projection(base, unit.conversionFactor) : qty(base)
    if (line.itemId && unit && (!quantity || mills(quantity) * BigInt(10) % parseQuantityIncrement(unit.quantityIncrement).scaled4 !== zero)) {
      const [mapping] = await resolveItemUnits(client, [{ tenantId, itemId: line.itemId, context: 'purchase', allowLegacyOmission: true }])
      unit = { ...mapping, baseQuantity: qty(base) }
      quantity = qty(base)
    }
    check(quantity)
    const item = line.itemId ? locks.catalogue.get(line.itemId) : undefined
    const snap = unit ? buildStructuredSnapshot({ ...unit, quantity, whole: !!(item?.requiresWholeQuantity || item?.trackSerialNumbers) }) : {}
    const stockPosted = updateStock && !!item?.trackStock
    if (!stockPosted && (claim.serialNumbers?.length || claim.serialIds?.length)) throw uomError('UOM_SERIAL_INVALID')
    const unitPrice = projectedPrice(line, unit?.conversionFactor ?? '1', c)
    check((!claim.itemUnitId || claim.itemUnitId === unit?.itemUnitId) && (!claim.unitVersion || claim.unitVersion === unit?.unitVersion))
    if (claim.conversionFactor !== undefined && (!unit || parseConversionFactor(claim.conversionFactor).scaled9 !==
      parseConversionFactor(unit.conversionFactor).scaled9)) throw uomError('UOM_FACTOR_MISMATCH')
    if (claim.quantity !== undefined && mills(quantity) !== mills(claim.quantity)) throw uomError('UOM_BASE_QTY_MISMATCH')
    assertAmount(claim.unitPrice, unitPrice, c)
    const purchaseItemId = randomUUID()
    const amounts = totals([value], c)
    assertAmount(claim.tax, amounts.taxAmount, c)
    lines.push({ ...snap, ...amounts, id: purchaseItemId, tenantId, purchaseId, purchaseReceiptItemId: r.id,
      purchaseOrderItemId: line.id, itemId: line.itemId, itemName: item?.name ?? line.itemName, quantity, unitPrice, tax: amounts.taxAmount,
      stockPosted, allocatedComponents: value })
    costs.push({ itemId: line.itemId, purchaseItemId, purchaseReceiptItemId: r.id, quantity: qty(base), value,
      serialNumbers: claim.serialNumbers, serialIds: claim.serialIds })
  }
  const amounts = totals(costs.map(s => s.value), c)
  return { lines, costs, amounts }
}

async function liability(db: TenantDb, order: Order, purchase: Pick<typeof purchases.$inferSelect,
  'id' | 'purchaseNo' | 'total' | 'subtotal' | 'taxAmount' | 'costCenterId'>, actor: string, costs: Posting[], c: string) {
  const { tenantId, supplierId } = order
  const { id: purchaseId, purchaseNo } = purchase
  const amounts = totals(costs.map(s => s.value), c)
  const now = new Date()
  await supplierCosts(db, tenantId, supplierId, purchaseId, costs)
  const where = and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, supplierId))
  const [supplier] = await db.select().from(suppliers).where(where)
  const balance = addMoney(supplier.balance, purchase.total, c)
  await db.update(suppliers).set({ balance }).where(where)
  await db.insert(supplierBalanceAudit).values({ tenantId, supplierId, amount: purchase.total, type: 'purchase',
    previousBalance: supplier.balance, newBalance: balance, referenceId: purchaseId, referenceType: 'purchase', createdBy: actor })
  await postPurchaseToGL(db, tenantId, { purchaseId, invoiceNumber: purchaseNo, purchaseDate: now.toISOString().slice(0, 10),
    subtotal: purchase.subtotal, tax: purchase.taxAmount, total: purchase.total,
    taxBreakdown: amounts.taxBreakdown ?? undefined, discount: 0, amountPaid: 0,
    supplierId, costCenterId: purchase.costCenterId })
}

export async function lockedOrder(db: TenantDb, session: CompanySession, id: string) {
  const [order] = await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.tenantId, session.user.tenantId),
    eq(purchaseOrders.id, id))).for('update')
  assertRowFoundInScope(scopeOf(session), order)
  requireBranchAccess(scopeOf(session), order.branchId)
  return order
}

// Probe without a lock. All linked mutations take the PO and receipt locks before the invoice.
export async function linkedDraft(db: TenantDb, session: CompanySession, id: string) {
  const { tenantId } = session.user
  const [probe] = await db.select({ po: purchases.purchaseOrderId, branchId: purchases.branchId }).from(purchases)
    .where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, id)))
  if (!probe?.po) return null
  requireBranchAccess(scopeOf(session), probe.branchId)
  const order = await lockedOrder(db, session, probe.po)
  const state = await sources(db, order)
  const draft = state.invoices.find(h => h.id === id)
  check(draft?.status === 'draft' && draft.warehouseId === order.warehouseId &&
    draft.supplierId === order.supplierId && ['partially_received', 'fully_received', 'invoice_created'].includes(order.status))
  return { order, state, draft }
}

// The shared claim write of the PO-linked draft edit paths: both callers have
// already taken the PO lock through linkedDraft and hold the tenant currency.
async function applyClaimInTx(session: CompanySession, db: TenantDb, client: UomQueryable,
  afterCommit: (effect: () => void) => void, linked: NonNullable<Awaited<ReturnType<typeof linkedDraft>>>,
  c: string, id: string, claim: Claims[number], itemId?: string) {
  const { tenantId, id: actor } = session.user
  const branchScope = scopeOf(session)
  const { state, draft, order } = linked
  if (itemId) {
    const old = state.billed.find(b => b.purchaseId === id && b.id === itemId)
    check(old && old.purchaseReceiptItemId === claim.purchaseReceiptItemId)
    state.billed = state.billed.filter(b => b !== old)
  }
  await parents(db, tenantId, actor, order.supplierId)
  const locks = await prepareStock(db, client, order, state.lines.flatMap(l => l.itemId ? [l.itemId] : []), [], [])
  const { lines: [line] } = await allocateClaims(client, order, state, locks, c, id, [claim], false)
  const [saved] = itemId ? await db.update(purchaseItems).set({ ...line, id: itemId }).where(and(
    eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, id), eq(purchaseItems.id, itemId))).returning()
    : await db.insert(purchaseItems).values(line).returning()
  state.billed.push(saved)
  const sums = totals(state.billed.filter(b => b.purchaseId === id).map(b => evidence(b.allocatedComponents, c, b.total)), c)
  const [header] = await db.update(purchases).set({ ...sums, updatedAt: new Date() }).where(and(
    eq(purchases.tenantId, tenantId), eq(purchases.branchId, draft.branchId), eq(purchases.id, id))).returning()
  await progress(db, branchScope, order, state, c)
  const branchId = draft.branchId
  afterCommit(() => logAndBroadcast(tenantId, 'purchase', 'updated', id, { branchIds: [branchId] }))
  afterCommit(() => logAndBroadcast(tenantId, 'purchase-order', 'updated', order.id, { branchIds: [branchId] }))
  return NextResponse.json({ ...saved, success: true, purchaseUpdatedAt: header.updatedAt })
}

export async function editClaim(id: string, claim: Claims[number], itemId?: string) {
  const response = await purchaseTransaction(async (session, db, client, afterCommit) => {
    const denied = requirePermission(session, 'managePurchases')
    if (denied) return denied
    const { tenantId } = session.user
    const quota = await requireQuota(tenantId, 'standard', undefined, db)
    if (quota) return quota
    const linked = await linkedDraft(db, session, id)
    check(linked)
    const c = await getTenantCurrency(db, tenantId)
    return applyClaimInTx(session, db, client, afterCommit, linked, c, id, claim, itemId)
  })
  return response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

// A legacy-shaped PUT body (quantity / unitPrice / tax, no structured unit
// selection) against a PO-linked draft. The saved line already carries the
// receipt allocation, so the quantity converts to its stored base quantity
// through the unit of the line; the price of a PO-linked line stays the
// inherited receipt price unless the sent one matches it exactly.
export type LegacyPurchaseItemEdit = {
  itemUnitId?: unknown
  unitVersion?: unknown
  conversionFactor?: unknown
  baseQuantity?: unknown
  total?: string
  unitCode?: unknown
  quantityIncrement?: unknown
  uomContractVersion?: unknown
  quantity?: string
  unitPrice?: string
  tax?: string
}

export async function editLegacyLinkedClaim(session: CompanySession, db: TenantDb, client: UomQueryable,
  afterCommit: (effect: () => void) => void, id: string, itemId: string, input: LegacyPurchaseItemEdit) {
  const { tenantId } = session.user
  const quota = await requireQuota(tenantId, 'standard', undefined, db)
  if (quota) return quota
  const parsedUom = await parseCommercialUomRequestWithClient(client, tenantId, { items: [input] })
  check(parsedUom.version === 'legacy' && !parsedUom.lines[0]?.itemUnitId)
  // linkedDraft acquires the purchaseOrders FOR UPDATE lock first, per LOCK_ORDER,
  // and verifies the branch scope, the draft status and the receipt sources.
  const linked = await linkedDraft(db, session, id)
  check(linked)
  const old = linked.state.billed.find(b => b.purchaseId === id && b.id === itemId)
  if (!old) return NextResponse.json({ error: 'Item not found' }, { status: 404 })
  if (!old.purchaseReceiptItemId) return NextResponse.json({ error: 'Items can only be edited on draft purchases' }, { status: 400 })
  const c = await getTenantCurrency(db, tenantId)
  if (input.unitPrice !== undefined) assertAmount(input.unitPrice, old.unitPrice, c)
  const nextQuantity = input.quantity ?? old.quantity
  const base = requireInventoryQuantity(convertToBaseExact(parseQuantity(nextQuantity),
    parseConversionFactor(old.conversionFactor ?? '1')))
  const claim: Claims[number] = {
    purchaseReceiptItemId: old.purchaseReceiptItemId,
    baseQuantity: qty(base.mills),
    ...(input.tax !== undefined ? { tax: input.tax } : {}),
    ...(input.total !== undefined ? { total: input.total } : {}),
  }
  return await applyClaimInTx(session, db, client, afterCommit, linked, c, id, claim, itemId)
}

export async function submitLinked(db: TenantDb, scope: BranchScope,
  linked: NonNullable<Awaited<ReturnType<typeof linkedDraft>>>, actor: string, c: string) {
  const { order, state, draft } = linked
  const { tenantId, id, branchId } = draft
  requireBranchAccess(scope, branchId)
  requireBranchAccess(scope, order.branchId)
  const costs = state.billed.filter(b => b.purchaseId === id).map(b => {
    const r = state.receipts.find(r => r.id === b.purchaseReceiptItemId)
    check(r?.baseQuantityAccepted && r.stockPosted !== null && b.stockPosted === false)
    const source = evidence(r.acceptedComponents, c, r.acceptedValue)
    const all = shares(state.billed, r, c)
    const left = remaining(r.baseQuantityAccepted, all)
    // Check each remaining cap without repricing any earlier rounding residual.
    const rest = allocate(source, r.baseQuantityAccepted, all, qty(left))
    if (!left) check(rest.total === '0.000' && rest.subtotal === '0.000' &&
      rest.discounts.line === '0.000' && rest.discounts.document === '0.000')
    const value = evidence(b.allocatedComponents, c, b.total)
    check(b.taxAmount === totals([value], c).taxAmount)
    if (b.itemId) validateAcceptedSnapshot(b, { quantity: b.quantity })
    return { itemId: b.itemId, quantity: b.baseQuantity ?? b.quantity, value }
  })
  const sums = totals(costs.map(row => row.value), c)
  check(costs.length && sums.total === draft.total && sums.subtotal === draft.subtotal && sums.taxAmount === draft.taxAmount)
  const [updated] = await db.update(purchases).set({ ...sums, status: 'pending', updatedAt: new Date() })
    .where(and(eq(purchases.tenantId, tenantId), eq(purchases.branchId, branchId), eq(purchases.id, id),
      eq(purchases.status, 'draft'))).returning()
  check(updated)
  await progress(db, scope, order, state, c)
  await liability(db, order, updated, actor, costs, c)
  return updated
}
