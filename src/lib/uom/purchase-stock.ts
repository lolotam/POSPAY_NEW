import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { items, itemCostHistory, itemSerialNumbers, itemSupplierCosts, serialNumberMovements, stockMovements, warehouseStock } from '@/lib/db/schema'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { assertResultingBalance, formatBaseQuantity, parseBaseQuantityText } from './quantity'
import { check, evidence, mills, money, unitCost, weightedCost, zero, type Share } from './cost'
import { calculateBaseCost, minorFromAmount as minor, roundHalfUpRatio } from './money'
import { uomError } from './errors'
import { assertUniqueSerialIds, expectedWholeSerialCount, validatePhysicalSerials } from './serials'
import { acquireUomNamespaceLocks } from './locks'
import { commercial, lockItems } from './purchase'
import type { UomQueryable } from './resolve'

export type Posting = Share & {
  itemId: string | null
  purchaseItemId?: string
  purchaseReceiptItemId?: string
  serialNumbers?: string[]
  serialIds?: string[]
}
export type Location = { tenantId: string; branchId: string; warehouseId: string; supplierId: string | null }
export type ReversalLocation = { tenantId: string; branchId: string | null; warehouseId: string | null; supplierId: string | null }

export async function prepareStock(db: TenantDb, client: UomQueryable, site: Location, ids: string[], numbers: string[], serialIds: string[]) {
  const { tenantId, warehouseId } = site
  assertUniqueSerialIds(numbers)
  assertUniqueSerialIds(serialIds)
  await acquireUomNamespaceLocks(client, tenantId, numbers.map(value => ({ kind: 'serial', value })))
  const catalogue = await lockItems(db, client, tenantId, ids, warehouseId)
  const serials = await db.select().from(itemSerialNumbers).where(and(eq(itemSerialNumbers.tenantId, tenantId),
    inArray(itemSerialNumbers.id, serialIds))).orderBy(itemSerialNumbers.id).for('update')
  const existing = await db.select().from(itemSerialNumbers).where(and(eq(itemSerialNumbers.tenantId, tenantId),
    inArray(itemSerialNumbers.serialNumber, numbers)))
  const prior = await db.select().from(serialNumberMovements).where(and(eq(serialNumberMovements.tenantId, tenantId),
    inArray(serialNumberMovements.serialNumberId, serialIds)))
  if (existing.length || prior.length) throw uomError('UOM_SERIAL_INVALID')
  return { catalogue, serials }
}

export async function postStock(db: TenantDb, scope: BranchScope, site: Location, locks: Awaited<ReturnType<typeof prepareStock>>,
  posted: Posting[], referenceId: string, referenceNo: string, actor: string, movementReferenceId = referenceId) {
  const { tenantId, branchId, warehouseId, supplierId } = site
  requireBranchAccess(scope, branchId)
  for (const [itemId, item] of locks.catalogue) {
    const group = posted.filter(row => row.itemId === itemId)
    if (!group.length) continue
    check(item.trackStock && item.kind !== 'service')
    const where = and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.itemId, itemId), eq(warehouseStock.warehouseId, warehouseId))
    const [stock] = await db.select().from(warehouseStock).where(where)
    const before = stock?.currentStock ?? '0'
    const delta = group.reduce((n, row) => n + mills(row.quantity), zero)
    const after = formatBaseQuantity(assertResultingBalance(mills(before), delta).mills)
    const cost = weightedCost(before, item.costPrice, group)
    if (stock) await db.update(warehouseStock).set({ currentStock: after, updatedAt: new Date() }).where(where)
    else await db.insert(warehouseStock).values({ tenantId, itemId, warehouseId, currentStock: after })
    await db.update(items).set({ costPrice: cost }).where(and(eq(items.tenantId, tenantId), eq(items.id, itemId)))
    for (const row of group) {
      const { purchaseItemId, purchaseReceiptItemId, quantity, serialNumbers = [], serialIds = [] } = row
      const source = { tenantId, purchaseItemId, purchaseReceiptItemId }
      const movementSource = { ...source, referenceId: movementReferenceId }
      const referenceType = purchaseItemId ? 'purchase' : 'purchase_order_receive'
      if (item.trackSerialNumbers) {
        if (serialNumbers.length && serialIds.length) throw uomError('UOM_SERIAL_INVALID')
        if (serialNumbers.length + serialIds.length !== expectedWholeSerialCount(mills(quantity))) throw uomError('UOM_SERIAL_COUNT_MISMATCH')
        if (serialIds.length) validatePhysicalSerials({ baseMills: mills(quantity), serialIds, serials: locks.serials, tenantId, itemId, warehouseId })
        const ids = serialNumbers.length ? (await db.insert(itemSerialNumbers).values(serialNumbers.map(serialNumber => ({
          tenantId, itemId, warehouseId, serialNumber, createdBy: actor,
        }))).returning()).map(s => s.id) : serialIds
        await db.insert(serialNumberMovements).values(ids.map(serialNumberId => ({
          ...movementSource, referenceType, serialNumberId, toStatus: 'available' as const, toWarehouseId: warehouseId, changedBy: actor,
        })))
      } else if (serialNumbers.length || serialIds.length) throw uomError('UOM_SERIAL_INVALID')
      await db.insert(stockMovements).values(stockMovementInsert({ ...movementSource, referenceType, itemId, warehouseId, branchId,
        type: 'in', quantity, createdBy: actor, notes: referenceNo }))
      await db.insert(itemCostHistory).values({ ...source, referenceId, referenceNo, supplierId, itemId, source: 'purchase',
        previousCostPrice: item.costPrice, newCostPrice: cost, purchasePrice: unitCost(row).amount, quantity,
        commercialValue: row.value.eligibleCost, stockBefore: before, stockAfter: after, createdBy: actor })
    }
  }
}

export async function supplierCosts(db: TenantDb, tenantId: string, supplierId: string | null, lastPurchaseId: string, lines: Posting[]) {
  if (!supplierId) return
  for (const row of lines) {
    const { itemId, quantity } = row
    if (!itemId) continue
    const fields = { lastPurchaseId, lastPurchaseDate: new Date(), lastCostPrice: unitCost(row).amount }
    await db.insert(itemSupplierCosts).values({ tenantId, supplierId, itemId, ...fields, totalPurchasedQty: quantity })
      .onConflictDoUpdate({ target: [itemSupplierCosts.tenantId, itemSupplierCosts.itemId, itemSupplierCosts.supplierId],
        setWhere: eq(itemSupplierCosts.tenantId, tenantId),
        set: { ...fields, updatedAt: new Date(), totalPurchasedQty: sql`${itemSupplierCosts.totalPurchasedQty} + ${quantity}` } })
  }
}

export type ReversalLine = {
  id: string
  itemId: string | null
  quantity: string
  baseQuantity: string | null
  unitPrice: string
  total: string
  allocatedComponents: unknown
  stockPosted: boolean | null
}

export type ReceiptReversalLine = {
  id: string
  itemId: string | null
  quantityAccepted: string
  baseQuantityAccepted: string | null
  unitPrice: string
  acceptedValue: string | null
  acceptedComponents: unknown
  stockPosted: boolean | null
}

type ReversalSourceLine = {
  id: string
  itemId: string | null
  quantity: string
  baseQuantity: string | null
  unitPrice: string
  total: string | null
  allocatedComponents: unknown
  stockPosted: boolean | null
}

type NormalizedReversalLine = {
  id: string
  itemId: string
  quantity: string
  baseQuantity: string | null
  unitPrice: string
  total: string | null
  allocatedComponents: unknown
}

type ReversalMode = {
  kind: 'purchase' | 'receipt'
  docId: string
  docNo: string
  serialLookupRefType: string
  serialLookupRefId: string
  movementRefType: string
  serialCancelRefType: string
  movementNote: string
  costNote: string
  updateSupplierCosts: boolean
}

async function reverseStockLines(
  db: TenantDb,
  scope: BranchScope,
  site: ReversalLocation,
  allLines: ReversalSourceLine[],
  mode: ReversalMode,
  actor: string,
  currency: string,
) {
  if (!allLines.length) return
  const { tenantId, branchId, warehouseId, supplierId } = site
  const { docId, docNo } = mode
  if (branchId) requireBranchAccess(scope, branchId)

  // Posting-evidence audit: every line of the document, including unposted
  // lines, is matched against tenant-scoped stock movements BEFORE any write.
  // Missing, contradictory or prior-reversal evidence fails closed.
  const allLineIds = allLines.map(line => line.id)
  const parsePositiveMills = (value: unknown): bigint => {
    const parsed = parseBaseQuantityText(value, { allowNegative: true }).mills
    if (parsed <= zero) throw uomError('UOM_SNAPSHOT_INVALID')
    return parsed
  }
  const eligible: NormalizedReversalLine[] = []
  const supplierQtyByItem = new Map<string, bigint>()
  if (mode.updateSupplierCosts && supplierId) {
    for (const line of allLines) {
      if (line.itemId == null) continue
      const lineMills = parseBaseQuantityText(line.baseQuantity ?? line.quantity, { allowNegative: true }).mills
      if (lineMills < zero) throw uomError('UOM_SNAPSHOT_INVALID')
      if (lineMills > zero) {
        supplierQtyByItem.set(line.itemId, (supplierQtyByItem.get(line.itemId) ?? zero) + lineMills)
      }
    }
  }

  if (mode.kind === 'purchase') {
    const movements = await db
      .select({
        id: stockMovements.id,
        purchaseItemId: stockMovements.purchaseItemId,
        itemId: stockMovements.itemId,
        warehouseId: stockMovements.warehouseId,
        type: stockMovements.type,
        quantity: stockMovements.quantity,
        referenceType: stockMovements.referenceType,
        referenceId: stockMovements.referenceId,
      })
      .from(stockMovements)
      .where(and(
        eq(stockMovements.tenantId, tenantId),
        allLineIds.length > 0
          ? or(
              and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, docId)),
              inArray(stockMovements.purchaseItemId, allLineIds),
            )
          : and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, docId)),
      ))

    if (movements.some(move => move.type === 'out')) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A prior reversal movement exists for this purchase')
    }

    const claimedMovementIds = new Set<string>()
    for (const line of allLines) {
      const lineMoves = movements.filter(move => move.purchaseItemId?.toLowerCase() === line.id.toLowerCase())
      if (line.stockPosted === false) {
        if (lineMoves.length > 0) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted purchase line carries a stock movement')
        }
        continue
      }
      if (line.stockPosted === true) {
        const lineItemId = line.itemId
        if (!lineItemId || lineMoves.length === 0) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The posted purchase line has no matching stock movement')
        }
        const expectedMills = mills(line.baseQuantity ?? line.quantity)
        if (expectedMills <= zero) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The posted purchase line quantity is not positive')
        }
        if (warehouseId == null) throw uomError('UOM_SNAPSHOT_INVALID')
        let sumMills = zero
        for (const move of lineMoves) {
          if (
            move.type !== 'in'
            || move.referenceType !== 'purchase'
            || move.referenceId?.toLowerCase() !== docId.toLowerCase()
            || move.itemId?.toLowerCase() !== lineItemId.toLowerCase()
            || move.warehouseId?.toLowerCase() !== warehouseId.toLowerCase()
          ) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The posted purchase stock evidence is inconsistent')
          }
          claimedMovementIds.add(move.id)
          sumMills += parsePositiveMills(move.quantity)
        }
        if (sumMills !== expectedMills) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The posted purchase stock evidence does not match the line quantity')
        }
        eligible.push({
          id: line.id,
          itemId: lineItemId,
          quantity: line.quantity,
          baseQuantity: line.baseQuantity,
          unitPrice: line.unitPrice,
          total: line.total,
          allocatedComponents: line.allocatedComponents,
        })
        continue
      }
      if (lineMoves.length > 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'An unstructured purchase line carries a stock movement')
      }
    }
    for (const move of movements) {
      if (!claimedMovementIds.has(move.id)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The posted purchase stock evidence does not match a line of this purchase')
      }
    }
  } else {
    const movements = await db
      .select({
        id: stockMovements.id,
        purchaseItemId: stockMovements.purchaseItemId,
        purchaseReceiptItemId: stockMovements.purchaseReceiptItemId,
        itemId: stockMovements.itemId,
        warehouseId: stockMovements.warehouseId,
        type: stockMovements.type,
        quantity: stockMovements.quantity,
        referenceType: stockMovements.referenceType,
        referenceId: stockMovements.referenceId,
      })
      .from(stockMovements)
      .where(and(
        eq(stockMovements.tenantId, tenantId),
        allLineIds.length > 0
          ? or(
              and(eq(stockMovements.referenceType, 'purchase_receipt_cancel'), eq(stockMovements.referenceId, docId)),
              inArray(stockMovements.purchaseReceiptItemId, allLineIds),
              and(
                eq(stockMovements.referenceType, 'purchase_order_receive'),
                eq(stockMovements.referenceId, mode.serialLookupRefId),
                isNull(stockMovements.purchaseReceiptItemId),
              ),
            )
          : or(
              and(eq(stockMovements.referenceType, 'purchase_receipt_cancel'), eq(stockMovements.referenceId, docId)),
              and(
                eq(stockMovements.referenceType, 'purchase_order_receive'),
                eq(stockMovements.referenceId, mode.serialLookupRefId),
                isNull(stockMovements.purchaseReceiptItemId),
              ),
            ),
      ))

    if (movements.some(move => move.purchaseReceiptItemId == null)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A receipt stock movement is not linked to a receipt line')
    }

    const lineById = new Map(allLines.map(line => [line.id.toLowerCase(), line]))
    const netReturnOutflow = new Map<string, bigint>()
    const returnPairKey = (move: typeof movements[number], itemKey: string): string => {
      if (
        !move.referenceId
        || !move.purchaseItemId
        || !move.itemId
        || !move.warehouseId
        || warehouseId == null
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      const matchedLine = lineById.get(itemKey)
      if (
        !matchedLine
        || matchedLine.itemId?.toLowerCase() !== move.itemId.toLowerCase()
        || move.warehouseId.toLowerCase() !== warehouseId.toLowerCase()
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      return [
        itemKey,
        move.referenceId.toLowerCase(),
        move.purchaseItemId.toLowerCase(),
        move.itemId.toLowerCase(),
        move.warehouseId.toLowerCase(),
      ].join(':')
    }
    for (const move of movements) {
      if (move.referenceType === 'purchase_receipt_cancel') {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A prior receipt cancellation movement exists')
      }
      const itemKey = move.purchaseReceiptItemId?.toLowerCase()
      if (!itemKey) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A receipt stock movement is not linked to a receipt line')
      }
      if (move.referenceType === 'purchase') {
        if (move.type === 'out') {
          const key = returnPairKey(move, itemKey)
          netReturnOutflow.set(key, (netReturnOutflow.get(key) ?? zero) + parsePositiveMills(move.quantity))
        } else if (move.type === 'in') {
          const receiptLine = lineById.get(itemKey)
          if (!receiptLine || receiptLine.stockPosted !== false) {
            throw uomError('UOM_SNAPSHOT_INVALID')
          }
        } else {
          throw uomError('UOM_SNAPSHOT_INVALID', 'A receipt stock movement is inconsistent')
        }
      } else if (move.referenceType === 'purchase_return_cancel') {
        if (move.type !== 'in') {
          throw uomError('UOM_SNAPSHOT_INVALID', 'A supplier return cancellation movement is inconsistent')
        }
        const key = returnPairKey(move, itemKey)
        netReturnOutflow.set(key, (netReturnOutflow.get(key) ?? zero) - parsePositiveMills(move.quantity))
      } else if (move.referenceType !== 'purchase_order_receive') {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A receipt stock movement has an unexpected reference')
      }
    }
    for (const net of netReturnOutflow.values()) {
      if (net !== zero) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Cannot cancel a receipt with uncancelled supplier return stock movements')
      }
    }

    const postingMoves = movements.filter(move => move.referenceType === 'purchase_order_receive')
    const claimedPostingIds = new Set<string>()
    for (const line of allLines) {
      if (line.stockPosted === null) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A receipt line has no structured stock posting evidence')
      }
      const lineMoves = postingMoves.filter(move => move.purchaseReceiptItemId?.toLowerCase() === line.id.toLowerCase())
      const expectedMills = parseBaseQuantityText(line.baseQuantity ?? line.quantity, { allowNegative: true }).mills
      if (expectedMills < zero) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The receipt line quantity is negative')
      }
      if (line.stockPosted === true && expectedMills > zero && warehouseId == null) {
        throw uomError('UOM_SNAPSHOT_INVALID')
      }
      if (line.stockPosted === false || expectedMills === zero) {
        if (lineMoves.length > 0) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted receipt line carries a stock movement')
        }
        continue
      }
      const lineItemId = line.itemId
      if (!lineItemId || lineMoves.length === 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The posted receipt line has no matching stock movement')
      }
      let sumMills = zero
      for (const move of lineMoves) {
        if (
          move.type !== 'in'
          || move.purchaseItemId != null
          || move.referenceId?.toLowerCase() !== mode.serialLookupRefId.toLowerCase()
          || move.itemId?.toLowerCase() !== lineItemId.toLowerCase()
          || warehouseId == null
          || move.warehouseId?.toLowerCase() !== warehouseId.toLowerCase()
        ) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The posted receipt stock evidence is inconsistent')
        }
        claimedPostingIds.add(move.id)
        sumMills += parsePositiveMills(move.quantity)
      }
      if (sumMills !== expectedMills) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The posted receipt stock evidence does not match the line quantity')
      }
      eligible.push({
        id: line.id,
        itemId: lineItemId,
        quantity: line.quantity,
        baseQuantity: line.baseQuantity,
        unitPrice: line.unitPrice,
        total: line.total,
        allocatedComponents: line.allocatedComponents,
      })
    }
    for (const move of postingMoves) {
      if (!claimedPostingIds.has(move.id)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The receipt stock evidence does not match a line of this receipt')
      }
    }
  }

  const lineIdOf = (move: { purchaseItemId: string | null; purchaseReceiptItemId: string | null }) =>
    mode.kind === 'purchase' ? move.purchaseItemId : move.purchaseReceiptItemId
  const serialItemColumn = mode.kind === 'purchase'
    ? serialNumberMovements.purchaseItemId
    : serialNumberMovements.purchaseReceiptItemId

  // Serial evidence audit: runs for the whole document, including when no
  // line is eligible for a stock reversal, so stray serial history fails closed.
  const priorCancelSerialMoves = await db
    .select({ id: serialNumberMovements.id })
    .from(serialNumberMovements)
    .where(and(
      eq(serialNumberMovements.tenantId, tenantId),
      or(
        and(eq(serialNumberMovements.referenceType, mode.serialCancelRefType), eq(serialNumberMovements.referenceId, docId)),
        ...(allLineIds.length > 0
          ? [and(eq(serialNumberMovements.referenceType, mode.serialCancelRefType), inArray(serialItemColumn, allLineIds))]
          : []),
      ),
    ))
  if (priorCancelSerialMoves.length > 0) {
    throw uomError('UOM_SERIAL_INVALID', 'Serial numbers were already reversed')
  }
  const postedSerialMoves = await db
    .select({
      purchaseItemId: serialNumberMovements.purchaseItemId,
      purchaseReceiptItemId: serialNumberMovements.purchaseReceiptItemId,
      serialNumberId: serialNumberMovements.serialNumberId,
      toStatus: serialNumberMovements.toStatus,
      toWarehouseId: serialNumberMovements.toWarehouseId,
      referenceType: serialNumberMovements.referenceType,
      referenceId: serialNumberMovements.referenceId,
    })
    .from(serialNumberMovements)
    .where(and(
      eq(serialNumberMovements.tenantId, tenantId),
      mode.kind === 'purchase'
        ? or(
            and(eq(serialNumberMovements.referenceType, 'purchase'), eq(serialNumberMovements.referenceId, docId)),
            ...(allLineIds.length > 0
              ? [and(eq(serialNumberMovements.referenceType, 'purchase'), inArray(serialNumberMovements.purchaseItemId, allLineIds))]
              : []),
          )
        : or(
            ...(allLineIds.length > 0
              ? [and(
                  eq(serialNumberMovements.referenceType, 'purchase_order_receive'),
                  eq(serialNumberMovements.referenceId, mode.serialLookupRefId),
                  inArray(serialNumberMovements.purchaseReceiptItemId, allLineIds),
                )]
              : []),
            and(
              eq(serialNumberMovements.referenceType, 'purchase_order_receive'),
              eq(serialNumberMovements.referenceId, mode.serialLookupRefId),
              isNull(serialNumberMovements.purchaseReceiptItemId),
            ),
          ),
    ))

  const eligibleLineIdSet = new Set(eligible.map(line => line.id.toLowerCase()))
  const serialIdsByLine = new Map<string, string[]>()
  for (const move of postedSerialMoves) {
    const lineId = lineIdOf(move)
    if (
      move.toStatus !== 'available'
      || !lineId
      || !eligibleLineIdSet.has(lineId.toLowerCase())
      || warehouseId == null
      || move.toWarehouseId?.toLowerCase() !== warehouseId.toLowerCase()
      || move.referenceId?.toLowerCase() !== mode.serialLookupRefId.toLowerCase()
    ) {
      throw uomError('UOM_SERIAL_INVALID')
    }
    const normalizedLineId = lineId.toLowerCase()
    const bucket = serialIdsByLine.get(normalizedLineId) ?? []
    const normalizedSerialId = move.serialNumberId.toLowerCase()
    if (bucket.includes(normalizedSerialId)) {
      throw uomError('UOM_SERIAL_INVALID', 'Duplicate serial posting movement detected')
    }
    bucket.push(normalizedSerialId)
    serialIdsByLine.set(normalizedLineId, bucket)
  }
  for (const bucket of serialIdsByLine.values()) bucket.sort()
  const allSerialIds = [...new Set(postedSerialMoves.map(move => move.serialNumberId.toLowerCase()))].sort()

  if (eligible.length > 0) {
    if (!warehouseId || !branchId) throw uomError('UOM_SNAPSHOT_INVALID')
    const lines = eligible
    const itemIds = [...new Set(lines.map(line => line.itemId))].sort()
    const lineSource = (lineId: string): { purchaseItemId?: string; purchaseReceiptItemId?: string } =>
      mode.kind === 'purchase' ? { purchaseItemId: lineId } : { purchaseReceiptItemId: lineId }

    // Phase 1 - lock and validate only (LOCK_ORDER 11a items, 11c warehouse_stock,
    // 11d serials) before a single INSERT fires track_storage / tenant_usage (12).
    const lockedItems = await db.select().from(items)
      .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      .orderBy(items.id).for('update')
    const itemMap = new Map(lockedItems.map(row => [row.id, row]))
    if (itemMap.size !== itemIds.length) throw uomError('UOM_REFERENCE_INVALID')

    const lockedStocks = await db.select().from(warehouseStock)
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.warehouseId, warehouseId),
        inArray(warehouseStock.itemId, itemIds),
      ))
      .orderBy(warehouseStock.itemId).for('update')
    const stockMap = new Map(lockedStocks.map(row => [row.itemId, row]))

    const seenSerialIds = new Set<string>()
    const serialMap = new Map<string, typeof itemSerialNumbers.$inferSelect>()
    if (allSerialIds.length > 0) {
      const lockedSerials = await db.select().from(itemSerialNumbers)
        .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, allSerialIds)))
        .orderBy(itemSerialNumbers.id).for('update')
      for (const row of lockedSerials) serialMap.set(row.id.toLowerCase(), row)
    }

    type PreparedEntry = {
      line: NormalizedReversalLine
      lineMills: bigint
      eligibleCost: string
      baseUnitPrice: string
    }
    type ReversalPlan = {
      itemId: string
      prepared: PreparedEntry[]
      groupReverseMills: bigint
      beforeMills: bigint
      afterMills: bigint
      after: string
      currentCost: string
      reversedCost: string
    }
    const allSerialMovementValues: Array<typeof serialNumberMovements.$inferInsert> = []
    const plans: ReversalPlan[] = []

    for (const itemId of itemIds) {
      const item = itemMap.get(itemId)
      if (!item) throw uomError('UOM_REFERENCE_INVALID')
      const stock = stockMap.get(itemId)
      const group = lines.filter(line => line.itemId === itemId)
      const prepared: PreparedEntry[] = []
      let groupReverseMills = zero
      let groupEligibleMinor = zero
      for (const line of group) {
        const baseQtyText = line.baseQuantity ?? line.quantity
        const lineMills = mills(baseQtyText)
        let eligibleCost: string
        let baseUnitPrice: string
        if (line.allocatedComponents != null) {
          const value = evidence(line.allocatedComponents, currency, line.total)
          eligibleCost = value.eligibleCost
          baseUnitPrice = unitCost({ quantity: baseQtyText, value }).amount
        } else {
          eligibleCost = commercial(line, line.quantity, currency)
          baseUnitPrice = calculateBaseCost({
            commercialValueMinor: minor(eligibleCost, currency),
            baseMills: lineMills,
            currency,
          }).amount
        }
        const lineSerialIds = serialIdsByLine.get(line.id.toLowerCase()) ?? []
        if (item.trackSerialNumbers || lineSerialIds.length > 0) {
          const expectedCount = expectedWholeSerialCount(lineMills)
          if (lineSerialIds.length !== expectedCount) {
            throw uomError('UOM_SERIAL_INVALID', 'The serial count does not match the reversed quantity')
          }
        }
        for (const sid of lineSerialIds) {
          if (seenSerialIds.has(sid)) {
            throw uomError('UOM_SERIAL_INVALID', 'A serial is duplicated across the reversed lines')
          }
          seenSerialIds.add(sid)
          const serial = serialMap.get(sid)
          if (
            !serial
            || serial.tenantId !== tenantId
            || serial.status !== 'available'
            || serial.warehouseId !== warehouseId
            || serial.itemId !== itemId
          ) {
            throw uomError('UOM_SERIAL_INVALID')
          }
          allSerialMovementValues.push({
            tenantId,
            ...lineSource(line.id),
            referenceType: mode.serialCancelRefType,
            referenceId: docId,
            serialNumberId: sid,
            fromStatus: 'available' as const,
            toStatus: 'returned' as const,
            fromWarehouseId: warehouseId,
            changedBy: actor,
            notes: mode.movementNote,
          })
        }
        prepared.push({ line, lineMills, eligibleCost, baseUnitPrice })
        groupReverseMills += lineMills
        groupEligibleMinor += minor(eligibleCost, currency)
      }
      const beforeMills = mills(stock?.currentStock ?? '0')
      if (beforeMills < groupReverseMills) throw uomError('INSUFFICIENT_STOCK')
      const afterMills = assertResultingBalance(beforeMills, -groupReverseMills).mills
      const after = formatBaseQuantity(afterMills)
      const currentCost = item.costPrice ?? '0'
      let reversedCost: string
      if (afterMills > zero) {
        const remainder = beforeMills * minor(currentCost, currency) - groupEligibleMinor * BigInt(1000)
        reversedCost = remainder > zero
          ? money(roundHalfUpRatio(remainder, afterMills), currency)
          : money(zero, currency)
      } else {
        reversedCost = money(zero, currency)
      }
      plans.push({ itemId, prepared, groupReverseMills, beforeMills, afterMills, after, currentCost, reversedCost })
    }

    // Phase 2 - all DB writes happen after every lock of 11a-11d is held.
    if (allSerialIds.length > 0) {
      await db.update(itemSerialNumbers)
        .set({ status: 'returned', updatedAt: new Date() })
        .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, allSerialIds)))
      await db.insert(serialNumberMovements).values(allSerialMovementValues)
    }

    for (const plan of plans) {
      const { itemId, prepared, groupReverseMills, beforeMills, after, currentCost, reversedCost } = plan
      if (groupReverseMills > zero) {
        await db.update(warehouseStock)
          .set({ currentStock: after, updatedAt: new Date() })
          .where(and(
            eq(warehouseStock.tenantId, tenantId),
            eq(warehouseStock.itemId, itemId),
            eq(warehouseStock.warehouseId, warehouseId),
          ))
        await db.update(items)
          .set({ costPrice: reversedCost })
          .where(and(eq(items.tenantId, tenantId), eq(items.id, itemId)))
      }
      for (const entry of prepared) {
        await db.insert(stockMovements).values(stockMovementInsert({
          tenantId,
          ...lineSource(entry.line.id),
          referenceType: mode.movementRefType,
          referenceId: docId,
          itemId,
          warehouseId,
          branchId,
          type: 'out',
          quantity: formatBaseQuantity(entry.lineMills),
          createdBy: actor,
          notes: mode.movementNote,
        }))
        await db.insert(itemCostHistory).values({
          tenantId,
          ...lineSource(entry.line.id),
          referenceId: docId,
          referenceNo: docNo,
          supplierId,
          itemId,
          source: 'purchase_cancellation',
          previousCostPrice: currentCost,
          newCostPrice: reversedCost,
          purchasePrice: entry.baseUnitPrice,
          quantity: formatBaseQuantity(entry.lineMills),
          commercialValue: entry.eligibleCost,
          stockBefore: formatBaseQuantity(beforeMills),
          stockAfter: after,
          notes: mode.costNote,
          createdBy: actor,
        })
      }
    }
  }

  if (mode.updateSupplierCosts && supplierId && supplierQtyByItem.size > 0) {
    for (const itemId of [...supplierQtyByItem.keys()].sort()) {
      const quantityMills = supplierQtyByItem.get(itemId) ?? zero
      if (quantityMills <= zero) continue
      await db.update(itemSupplierCosts)
        .set({
          totalPurchasedQty: sql`GREATEST(0, ${itemSupplierCosts.totalPurchasedQty} - ${formatBaseQuantity(quantityMills)})`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(itemSupplierCosts.tenantId, tenantId),
          eq(itemSupplierCosts.itemId, itemId),
          eq(itemSupplierCosts.supplierId, supplierId),
        ))
    }
  }
}

export async function reversePurchaseStock(
  db: TenantDb,
  scope: BranchScope,
  site: ReversalLocation,
  lines: ReversalLine[],
  purchaseId: string,
  purchaseNo: string,
  actor: string,
  currency: string,
) {
  await reverseStockLines(db, scope, site, lines.map(line => ({
    id: line.id,
    itemId: line.itemId,
    quantity: line.quantity,
    baseQuantity: line.baseQuantity,
    unitPrice: line.unitPrice,
    total: line.total,
    allocatedComponents: line.allocatedComponents,
    stockPosted: line.stockPosted,
  })), {
    kind: 'purchase',
    docId: purchaseId,
    docNo: purchaseNo,
    serialLookupRefType: 'purchase',
    serialLookupRefId: purchaseId,
    movementRefType: 'purchase',
    serialCancelRefType: 'purchase_cancellation',
    movementNote: `Purchase ${purchaseNo} cancelled - reversal`,
    costNote: `Cost reversed due to cancellation of ${purchaseNo}`,
    updateSupplierCosts: true,
  }, actor, currency)
}

export async function reverseReceiptStock(
  db: TenantDb,
  scope: BranchScope,
  site: ReversalLocation,
  lines: ReceiptReversalLine[],
  receiptId: string,
  receiptNo: string,
  serialLookupRefId: string,
  actor: string,
  currency: string,
) {
  await reverseStockLines(db, scope, site, lines.map(line => ({
    id: line.id,
    itemId: line.itemId,
    quantity: line.quantityAccepted,
    baseQuantity: line.baseQuantityAccepted,
    unitPrice: line.unitPrice,
    total: line.acceptedValue,
    allocatedComponents: line.acceptedComponents,
    stockPosted: line.stockPosted,
  })), {
    kind: 'receipt',
    docId: receiptId,
    docNo: receiptNo,
    serialLookupRefType: 'purchase_order_receive',
    serialLookupRefId,
    movementRefType: 'purchase_receipt_cancel',
    serialCancelRefType: 'purchase_receipt_cancel',
    movementNote: `Cancelled receipt ${receiptNo}`,
    costNote: `Cost reversed due to cancellation of receipt ${receiptNo}`,
    updateSupplierCosts: false,
  }, actor, currency)
}

export type SupplierReturnReversalLine = {
  id: string
  itemId: string | null
  purchaseReceiptItemId: string | null
  quantity: string
  baseQuantity: string | null
  stockPosted: boolean | null
}

export async function reverseSupplierReturnStock(
  db: TenantDb,
  scope: BranchScope,
  site: Location,
  lines: SupplierReturnReversalLine[],
  returnPurchaseId: string,
  returnPurchaseNo: string,
  actor: string,
): Promise<void> {
  const { tenantId, branchId, warehouseId } = site
  requireBranchAccess(scope, branchId)
  if (!lines.length) return

  const absStoredMills = (value: string | null | undefined): bigint => {
    if (value === null || value === undefined) return zero
    const parsed = parseBaseQuantityText(value, { allowNegative: true }).mills
    return parsed < zero ? -parsed : parsed
  }
  const parsePositiveBaseMills = (value: unknown): bigint => {
    const parsed = parseBaseQuantityText(value, { allowNegative: true }).mills
    if (parsed <= zero) throw uomError('UOM_SNAPSHOT_INVALID')
    return parsed
  }

  // Phase 1 - lock and validate only (LOCK_ORDER 11a items, 11c warehouse_stock,
  // 11d serials) before any insert fires track_storage / tenant_usage (12).
  const outMovements = await db
    .select({
      id: stockMovements.id,
      purchaseItemId: stockMovements.purchaseItemId,
      purchaseReceiptItemId: stockMovements.purchaseReceiptItemId,
      itemId: stockMovements.itemId,
      warehouseId: stockMovements.warehouseId,
      quantity: stockMovements.quantity,
    })
    .from(stockMovements)
    .where(and(
      eq(stockMovements.tenantId, tenantId),
      eq(stockMovements.referenceType, 'purchase'),
      eq(stockMovements.referenceId, returnPurchaseId),
      eq(stockMovements.type, 'out'),
    ))

  type RestoreLinePlan = {
    line: SupplierReturnReversalLine
    itemId: string
    lineMills: bigint
    provenReceiptItemId: string | null
  }
  const restorePlans: RestoreLinePlan[] = []
  const restoreByItem = new Map<string, bigint>()
  const claimedMovementIds = new Set<string>()
  const resolveProvenReceiptItemId = (
    line: SupplierReturnReversalLine,
    lineMovements: typeof outMovements,
    requireLineMatch: boolean,
  ): string | null => {
    const receiptItemIds = lineMovements.map((move) => move.purchaseReceiptItemId?.toLowerCase() ?? null)
    const allNull = receiptItemIds.every((id) => id === null)
    const allSame = receiptItemIds.length > 0 && receiptItemIds.every((id) => id !== null && id === receiptItemIds[0])
    if (!allNull && !allSame) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
    }
    if (
      requireLineMatch
      && receiptItemIds[0] !== null
      && receiptItemIds[0] !== (line.purchaseReceiptItemId?.toLowerCase() ?? null)
    ) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
    }
    return receiptItemIds[0]
  }

  const hasLegacyUnstructuredLine = lines.some((line) => line.stockPosted === null)
  if (hasLegacyUnstructuredLine && outMovements.some((move) => move.purchaseItemId == null)) {
    throw uomError(
      'UOM_SNAPSHOT_INVALID',
      'Cannot automatically reverse legacy supplier return without proven per-line stock deduction evidence',
    )
  }

  for (const line of lines) {
    const lineId = line.id.toLowerCase()
    const lineMovements = outMovements.filter((move) => move.purchaseItemId?.toLowerCase() === lineId)
    if (line.stockPosted === false) {
      if (lineMovements.length > 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted supplier return line carries a stock movement')
      }
      continue
    }
    if (line.stockPosted === true) {
      if (!line.itemId || lineMovements.length === 0) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
      }
      const expectedMills = absStoredMills(line.baseQuantity ?? line.quantity)
      if (expectedMills <= zero) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock quantity is inconsistent')
      }
      let sumMills = zero
      for (const move of lineMovements) {
        if (move.itemId !== line.itemId || move.warehouseId !== warehouseId) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
        }
        claimedMovementIds.add(move.id)
        sumMills += parsePositiveBaseMills(move.quantity)
      }
      if (sumMills !== expectedMills) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
      }
      const receiptItemId = resolveProvenReceiptItemId(line, lineMovements, true)
      restoreByItem.set(line.itemId, (restoreByItem.get(line.itemId) ?? zero) + expectedMills)
      restorePlans.push({ line, itemId: line.itemId, lineMills: expectedMills, provenReceiptItemId: receiptItemId })
      continue
    }
    // Legacy non-structured lines stored stockPosted = null. Their linked
    // 'out' movements prove the exact deduction that was posted (which may be
    // clamped below the requested quantity); restore only that proven amount.
    if (lineMovements.length === 0) continue
    if (!line.itemId) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
    }
    const limitMills = absStoredMills(line.quantity)
    let lineMills = zero
    for (const move of lineMovements) {
      if (move.itemId !== line.itemId || move.warehouseId !== warehouseId) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence is inconsistent')
      }
      claimedMovementIds.add(move.id)
      lineMills += parsePositiveBaseMills(move.quantity)
    }
    if (lineMills > limitMills) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence exceeds the returned quantity')
    }
    if (lineMills <= zero) continue
    const receiptItemId = resolveProvenReceiptItemId(line, lineMovements, false)
    restoreByItem.set(line.itemId, (restoreByItem.get(line.itemId) ?? zero) + lineMills)
    restorePlans.push({ line, itemId: line.itemId, lineMills, provenReceiptItemId: receiptItemId })
  }

  for (const move of outMovements) {
    if (!claimedMovementIds.has(move.id)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The returned stock posting evidence does not match a line of this return')
    }
  }

  const itemIds = Array.from(restoreByItem.keys()).sort()
  if (itemIds.length > 0) {
    const lockedItems = await db
      .select()
      .from(items)
      .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      .orderBy(items.id)
      .for('update')
    if (lockedItems.length !== itemIds.length) throw uomError('UOM_REFERENCE_INVALID')
  }

  const stockMap = new Map<string, typeof warehouseStock.$inferSelect>()
  if (itemIds.length > 0) {
    const lockedStocks = await db
      .select()
      .from(warehouseStock)
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.warehouseId, warehouseId),
        inArray(warehouseStock.itemId, itemIds),
      ))
      .orderBy(warehouseStock.itemId)
      .for('update')
    for (const row of lockedStocks) stockMap.set(row.itemId, row)
  }

  const returnedSerialMoves = await db
    .select({
      serialNumberId: serialNumberMovements.serialNumberId,
      purchaseItemId: serialNumberMovements.purchaseItemId,
      purchaseReceiptItemId: serialNumberMovements.purchaseReceiptItemId,
    })
    .from(serialNumberMovements)
    .where(and(
      eq(serialNumberMovements.tenantId, tenantId),
      eq(serialNumberMovements.referenceType, 'purchase'),
      eq(serialNumberMovements.referenceId, returnPurchaseId),
      eq(serialNumberMovements.toStatus, 'returned'),
    ))
  const serialIds = Array.from(new Set(returnedSerialMoves.map((move) => move.serialNumberId))).sort()
  const lineById = new Map(lines.map((line) => [line.id.toLowerCase(), line]))
  const serialMap = new Map<string, typeof itemSerialNumbers.$inferSelect>()
  if (serialIds.length > 0) {
    const lockedSerials = await db
      .select()
      .from(itemSerialNumbers)
      .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, serialIds)))
      .orderBy(itemSerialNumbers.id)
      .for('update')
    for (const row of lockedSerials) serialMap.set(row.id, row)
    if (serialMap.size !== serialIds.length) throw uomError('UOM_SERIAL_INVALID')
    for (const move of returnedSerialMoves) {
      const line = move.purchaseItemId ? lineById.get(move.purchaseItemId.toLowerCase()) : undefined
      const serial = serialMap.get(move.serialNumberId)
      if (
        !line
        || !line.itemId
        || !serial
        || serial.tenantId !== tenantId
        || serial.itemId !== line.itemId
        || serial.status !== 'returned'
      ) {
        throw uomError('UOM_SERIAL_INVALID')
      }
    }
  }

  // Phase 2 - all DB writes happen after every lock of 11a-11d is held.
  for (const itemId of itemIds) {
    const restoreMills = restoreByItem.get(itemId) ?? zero
    if (restoreMills <= zero) continue
    const stock = stockMap.get(itemId)
    const beforeMills = mills(stock?.currentStock ?? '0')
    const after = formatBaseQuantity(assertResultingBalance(beforeMills, restoreMills).mills)
    if (stock) {
      await db.update(warehouseStock)
        .set({ currentStock: after, updatedAt: new Date() })
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.itemId, itemId),
          eq(warehouseStock.warehouseId, warehouseId),
        ))
    } else {
      await db.insert(warehouseStock).values({ tenantId, itemId, warehouseId, currentStock: after })
    }
  }

  for (const plan of restorePlans) {
    if (plan.lineMills <= zero) continue
    const { line, itemId, lineMills, provenReceiptItemId } = plan
    await db.insert(stockMovements).values(stockMovementInsert({
      tenantId,
      purchaseItemId: line.id,
      ...(provenReceiptItemId ? { purchaseReceiptItemId: provenReceiptItemId } : {}),
      referenceType: 'purchase_return_cancel',
      referenceId: returnPurchaseId,
      itemId,
      warehouseId,
      branchId,
      type: 'in',
      quantity: formatBaseQuantity(lineMills),
      createdBy: actor,
      notes: `Purchase return ${returnPurchaseNo} cancelled - reversal`,
    }))
  }

  if (serialIds.length > 0) {
    await db.update(itemSerialNumbers)
      .set({ status: 'available', warehouseId, updatedAt: new Date() })
      .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, serialIds)))
    const serialMovementValues = returnedSerialMoves.map((move) => {
      const line = lineById.get((move.purchaseItemId ?? '').toLowerCase())!
      return {
        tenantId,
        purchaseItemId: line.id,
        ...(move.purchaseReceiptItemId ? { purchaseReceiptItemId: move.purchaseReceiptItemId } : {}),
        referenceType: 'purchase_return_cancel' as const,
        referenceId: returnPurchaseId,
        serialNumberId: move.serialNumberId,
        fromStatus: 'returned' as const,
        toStatus: 'available' as const,
        toWarehouseId: warehouseId,
        changedBy: actor,
        notes: `Purchase return ${returnPurchaseNo} cancelled - reversal`,
      }
    })
    if (serialMovementValues.length > 0) {
      await db.insert(serialNumberMovements).values(serialMovementValues)
    }
  }
}
