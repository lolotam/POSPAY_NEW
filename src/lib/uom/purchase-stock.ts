import { and, eq, inArray, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { items, itemCostHistory, itemSerialNumbers, itemSupplierCosts, serialNumberMovements, stockMovements, warehouseStock } from '@/lib/db/schema'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { assertResultingBalance, formatBaseQuantity } from './quantity'
import { check, mills, unitCost, weightedCost, zero, type Share } from './cost'
import { uomError } from './errors'
import { assertUniqueSerialIds, expectedWholeSerialCount, validatePhysicalSerials } from './serials'
import { acquireUomNamespaceLocks } from './locks'
import { lockItems } from './purchase'
import type { UomQueryable } from './resolve'

export type Posting = Share & {
  itemId: string | null
  purchaseItemId?: string
  purchaseReceiptItemId?: string
  serialNumbers?: string[]
  serialIds?: string[]
}
type Location = { tenantId: string; branchId: string; warehouseId: string; supplierId: string | null }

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
