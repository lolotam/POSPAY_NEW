import { HierarchyConflictError } from '@/lib/branches/errors'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import {allocateSerials} from '@/lib/inventory/serial-numbers'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { itemSerialNumbers, serialNumberMovements, items, recipes, restaurantBillPartLines, restaurantOrderItems, saleItems, stockMovements, warehouses, warehouseStock } from '@/lib/db/schema'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { resolveBranch, type ResolvedWarehouseBranch } from '@/lib/branches/operations'
import { type Bill, type BillLine, refuse, releaseTable } from './restaurant-bill'
import type {Restored} from '@/lib/sales/split-return'
import { encodeRecipeStockMovementEvidence, recipeOrderItemMarker, resolveSaleStockLocation } from '@/lib/sales/sale-finalisation'
import { calculateConsumptionBaseRatio, planIngredientConsumption, type IngredientConsumptionContribution } from '@/lib/uom/consumption'
import { parseQuantity, formatBaseQuantity, parseBaseQuantityText, reduceRatio, requireInventoryQuantity, sumExactQuantities } from '@/lib/uom/quantity'
import { parseExactDecimal, pow10 } from '@/lib/uom/decimal'
import type { ExactRatio } from '@/lib/uom/types'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { errorResponse } from '@/lib/errors/response'
import { AbortWrite } from '@/lib/idempotency'
export {
  splitPartServiceBase, splitPartServiceEvidence, splitPartServiceSaleHeader, splitPartServiceTerms,
  verifySplitPartService,
} from './split-service'
export type {
  SplitPartServiceEvidence, SplitServiceLine, SplitServiceOrder, SplitServicePart,
  SplitServiceRefusal, SplitServiceSubmission,
} from './split-service'

function stockInBranch(db:TenantDb,tenantId:string,branchId:string,warehouseId:string){
  return and(eq(warehouseStock.tenantId,tenantId),eq(warehouseStock.warehouseId,warehouseId),
    inArray(warehouseStock.warehouseId,db.select({id:warehouses.id}).from(warehouses)
      .where(and(eq(warehouses.tenantId,tenantId),eq(warehouses.branchId,branchId)))))
}

export function splitReturnFields(lines:(typeof saleItems.$inferSelect)[], id:string|null|undefined, restored:Map<string,Restored>){
  const source=lines.find(l=>l.id===id)
  if(!source?.restaurantBillPartLineId)refuse('SPLIT_RETURN_SOURCE',409)
  const {share,cost}=restored.get(source.id)!
  return {restaurantAllocatedCost:cost,restaurantBillPartLineId:source.restaurantBillPartLineId,restaurantBillPartId:source.restaurantBillPartId,
    restaurantOrderItemId:source.restaurantOrderItemId,restaurantOrderId:source.restaurantOrderId,
    restaurantBranchId:source.restaurantBranchId,restaurantReturnQuantityNumerator:share.numerator,
    restaurantReturnQuantityDenominator:share.denominator}
}

function recipeContributionBaseRatio(contribution: IngredientConsumptionContribution): ExactRatio {
  const orderedPortions = contribution.orderedPortions == null ? '1' : String(contribution.orderedPortions)
  if (contribution.baseQuantity != null) {
    const base = parseExactDecimal(contribution.baseQuantity, {
      allowNegative: false, allowZero: false, maxIntegerDigits: 19, maxScale: 13,
    })
    const portions = parseExactDecimal(orderedPortions, {
      allowNegative: false, allowZero: true, maxIntegerDigits: 12, maxScale: 6,
    })
    return reduceRatio(base.coefficient * portions.coefficient, pow10(base.scale + portions.scale))
  }
  return calculateConsumptionBaseRatio({
    quantity: contribution.quantity,
    conversionFactor: String(contribution.conversionFactor ?? ''),
    orderedPortions: contribution.orderedPortions,
    recipeYield: contribution.recipeYield,
    wastePercentage: contribution.wastePercentage,
  })
}

export async function deductOrderRecipes(tx: TenantDb, scope: BranchScope, order: Bill, orderItems: BillLine[], userId: string) {
  const { id, tenantId } = order
  const { branchId: orderBranchId } = await resolveBranch(tx, tenantId, { kind: 'parent', table: 'restaurant_orders', id })
  if (orderBranchId !== order.branchId) throw new HierarchyConflictError('BRANCH_MISMATCH', 'Order branch changed')
  requireBranchAccess(scope, orderBranchId)

  // Deduct recipe ingredient stock for completed order
  //
  // The ingredients of an order are deducted ONCE (fix round 4, item
  // 5): the void of the invoice of a table reopens the order, and
  // the settlement of the table again must not take the ingredients
  // out of the stock a second time. The movements of the order are
  // the record of the deduction, and they are read before the stock
  // is touched.
  const ingredientDeductions = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(and(
      eq(stockMovements.tenantId, tenantId),
      eq(stockMovements.referenceType, 'restaurant_order'),
      eq(stockMovements.referenceId, id),
    ))
    .limit(1)

  // The order is settled once: the ingredients of an order that
  // were already deducted are not deducted again.
  const orderItemsToDeduct = ingredientDeductions.length > 0 ? [] : orderItems

  type StockMeta = {
    stockRecord: typeof warehouseStock.$inferSelect
    warehouseBranchId: string
    recipeName: string
    orderItemIds: Set<string>
  }
  const stockKey = (itemId: string, warehouseId: string) =>
    `${itemId.toLowerCase()}|${warehouseId.toLowerCase()}`
  const stockByPair = new Map<string, StockMeta>()
  const contributions: IngredientConsumptionContribution[] = []
  const contributionRecords: Array<{
    contribution: IngredientConsumptionContribution
    orderItemId: string
    recipeName: string
  }> = []

  // Phase 1: lock every ingredient stock row, resolve its exact consumption
  // ratio and verify the whole recipe against its real available stock before
  // any movement is written. Exact ratios are aggregated per component and
  // warehouse before the single representability check in the planner.
  for (const orderItem of orderItemsToDeduct) {
    if (!orderItem.itemId) continue

    const recipe = await tx.query.recipes.findFirst({
      where: and(
        eq(recipes.itemId, orderItem.itemId),
        eq(recipes.isActive, true),
        // WSR-012: the tenant is filtered explicitly.
        eq(recipes.tenantId, tenantId),
      ),
      with: { ingredients: { where: (ingredient, { eq }) => eq(ingredient.tenantId, tenantId) } },
    })

    if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) continue

    for (const ingredient of recipe.ingredients) {
      const ingredientQuantity = parseQuantity(String(ingredient.quantity), { allowZero: true })
      const orderQuantity = parseQuantity(String(orderItem.quantity), { allowZero: true })
      if (ingredientQuantity.coefficient === BigInt(0) || orderQuantity.coefficient === BigInt(0)) continue

      // Station 1.8: the stock row of the ingredient is FILTERED
      // by the branch of the order BEFORE a row is chosen, so the
      // goods are taken from the site of the order and never from
      // another one. The join brings the branch of the stock
      // location the movement moves the goods from.
      const [stockRow] = await tx
        .select({
          stock: warehouseStock,
          warehouseBranchId: warehouses.branchId,
        })
        .from(warehouseStock)
        .innerJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
        .where(and(
          eq(warehouseStock.itemId, ingredient.ingredientItemId),
          // WSR-012: the tenant is filtered explicitly.
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouses.tenantId, tenantId),
          eq(warehouses.branchId, orderBranchId),
        ))
        .orderBy(asc(warehouseStock.id))
        .for('update', { of: warehouseStock })

      if (!stockRow) {
        throw new HierarchyConflictError(
          'BRANCH_MISMATCH',
          'The stock of an ingredient of this order is not in the branch of the order.'
        )
      }

      const stockRecord = stockRow.stock

      // Station 1.9, K6: the movement lands in the branch of its
      // own stock location, so that branch has to be inside the
      // scope of the person. The check runs BEFORE the stock is
      // deducted: a refusal after the write would leave the
      // stock of another branch changed without its movement
      // (station 1.9, fix round 2, item 4).
      requireBranchAccess(scope, stockRow.warehouseBranchId)

      const key = stockKey(ingredient.ingredientItemId, stockRecord.warehouseId)
      const existing = stockByPair.get(key)
      if (existing) {
        existing.orderItemIds.add(orderItem.id)
      } else {
        stockByPair.set(key, {
          stockRecord,
          warehouseBranchId: stockRow.warehouseBranchId,
          recipeName: recipe.name,
          orderItemIds: new Set([orderItem.id]),
        })
      }

      const contribution: IngredientConsumptionContribution = {
        itemId: ingredient.ingredientItemId,
        warehouseId: stockRecord.warehouseId,
        direction: 'deduct',
        quantity: String(ingredient.quantity),
        orderedPortions: String(orderItem.quantity),
        ...(ingredient.baseQuantity != null
          ? { baseQuantity: String(ingredient.baseQuantity) }
          : ingredient.conversionFactor != null
            ? { conversionFactor: String(ingredient.conversionFactor) }
            : ingredient.itemUnitId != null
              ? { itemUnitId: ingredient.itemUnitId }
              : { conversionFactor: '1' }),
      }
      contributions.push(contribution)
      contributionRecords.push({ contribution, orderItemId: orderItem.id, recipeName: recipe.name })
    }
  }

  if (contributions.length === 0) return
  // One exact grouped plan per component and warehouse; a grouped quantity
  // that cannot be stored at the inventory precision refuses as a whole before
  // any write (no rounding, no swallowed error).
  const consumptionPlan = planIngredientConsumption(contributions)

  const reservationsByWarehouse = new Map<string, Map<string, bigint>>()
  const currentMillsByStockId = new Map<string, bigint>()
  const writePlan: Array<{
    group: (typeof consumptionPlan.groups)[number]
    meta: StockMeta
  }> = []

  for (const group of consumptionPlan.groups) {
    const meta = stockByPair.get(stockKey(group.itemId, group.warehouseId))
    if (!meta) continue
    const stockRecord = meta.stockRecord
    let reservationSnapshot = reservationsByWarehouse.get(stockRecord.warehouseId)
    if (!reservationSnapshot) {
      const snapshot = await loadSaleStockReservations(tx as unknown as TenantDb, {
        tenantId,
        warehouseId: stockRecord.warehouseId,
      })
      reservationSnapshot = snapshot.snapshotMills
      reservationsByWarehouse.set(stockRecord.warehouseId, reservationSnapshot)
    }
    const currentMills = parseBaseQuantityText(String(stockRecord.currentStock), { allowNegative: true }).mills
    const reservedMills = parseBaseQuantityText(String(stockRecord.reservedStock), { allowNegative: false }).mills
    const committedMills = reservationSnapshot.get(group.itemId.toLowerCase()) ?? BigInt(0)
    const availableMills = currentMills - reservedMills - committedMills
    if (!currentMillsByStockId.has(stockRecord.id)) currentMillsByStockId.set(stockRecord.id, currentMills)
    if (group.baseQuantityMills > availableMills) {
      throw new Error(
        `INSUFFICIENT_STOCK:${group.itemId} (need: ${formatBaseQuantity(group.baseQuantityMills)}, have: ${formatBaseQuantity(availableMills)})`,
      )
    }
    writePlan.push({ group, meta })
  }

  // Phase 2: every check passed, write the exact out movements.
  for (const { group, meta } of writePlan) {
    const stockRecord = meta.stockRecord
    const runningMills = currentMillsByStockId.get(stockRecord.id) ?? BigInt(0)
    const newStockMills = runningMills - group.baseQuantityMills
    currentMillsByStockId.set(stockRecord.id, newStockMills)
    await tx.update(warehouseStock)
      .set({ currentStock: formatBaseQuantity(newStockMills), updatedAt: new Date() })
      .where(and(
        stockInBranch(tx, tenantId, meta.warehouseBranchId, stockRecord.warehouseId),
        eq(warehouseStock.id, stockRecord.id),
        eq(warehouseStock.tenantId, tenantId),
      ))

    const groupRecords = contributionRecords
      .filter((record) =>
        record.contribution.itemId.toLowerCase() === group.itemId
        && record.contribution.warehouseId.toLowerCase() === group.warehouseId)
      .sort((left, right) => left.orderItemId < right.orderItemId ? -1
        : left.orderItemId > right.orderItemId ? 1 : 0)
    const recordRatios = groupRecords.map((record) => recipeContributionBaseRatio(record.contribution))
    const perContribution = recordRatios.map((ratio) => {
      try {
        return requireInventoryQuantity(ratio, { allowNegative: false }).mills
      } catch {
        return null
      }
    })
    const movementPlans = perContribution.every((mills): mills is bigint => mills !== null)
      ? groupRecords.map((record, index) => ({
          orderItemIds: [record.orderItemId],
          recipeName: record.recipeName,
          quantity: perContribution[index] as bigint,
          shares: [{
            orderItemId: record.orderItemId,
            numerator: recordRatios[index].numerator,
            denominator: recordRatios[index].denominator,
          }],
        }))
      : (() => {
          const sharesByOrderItem = new Map<string, ExactRatio[]>()
          for (const [index, record] of groupRecords.entries()) {
            const list = sharesByOrderItem.get(record.orderItemId) ?? []
            list.push(recordRatios[index])
            sharesByOrderItem.set(record.orderItemId, list)
          }
          const shares = [...sharesByOrderItem.entries()]
            .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
            .map(([orderItemId, ratios]) => ({
              orderItemId,
              ...sumExactQuantities(ratios),
            }))
          return [{
            orderItemIds: [...new Set(groupRecords.map((record) => record.orderItemId))].sort(),
            recipeName: meta.recipeName,
            quantity: group.baseQuantityMills,
            shares,
          }]
        })()
    for (const movement of movementPlans) {
      const markers = movement.orderItemIds.map(recipeOrderItemMarker).join(' ')
      const evidence = encodeRecipeStockMovementEvidence({
        itemId: group.itemId,
        warehouseId: stockRecord.warehouseId,
        shares: movement.shares,
      })
      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId,
        warehouseId: stockRecord.warehouseId,
        // The stock query restricts the ingredient to the order branch.
        branchId: orderBranchId,
        itemId: group.itemId,
        type: 'out',
        quantity: formatBaseQuantity(movement.quantity),
        referenceType: 'restaurant_order',
        referenceId: id,
        notes: `Auto-deducted for order ${order.orderNo} (recipe: ${movement.recipeName}) ${markers} ${evidence}`,
        createdBy: userId,
      }))
    }

    logAndBroadcast(tenantId, 'item', 'updated', group.itemId, { branchIds: [orderBranchId] })
  }
}

// Only the transaction issuing the last original can reach this point under the order lock.
export async function finishSplit(db:TenantDb,scope:BranchScope,order:Bill,lines:BillLine[],userId:string){
  await deductOrderRecipes(db, scope, order, lines, userId)
  await releaseTable(db,order)
}

/**
 * The serial numbers the split still holds for a source.
 *
 * The ledger of the reservations decides who holds a serial number, and not
 * the status of the unit alone: a unit that went back to the stock and was
 * reserved by another split is not held by this one any more, even though an
 * old movement of this source still reserves it.
 *
 * The last reserve or release movement of every unit is the one that counts,
 * and the unit belongs to the split while that movement reserved it FOR THIS
 * SOURCE. A void that hands a serial number back to the split reserves it
 * again for the same source, so the part that replaces the voided one finds
 * it, and the sibling part keeps the serial number of its own.
 */
async function outstandingSerials(db: TenantDb, tenantId: string, sourceId: string,
  records: Pick<typeof serialNumberMovements.$inferSelect, 'toStatus' | 'serialNumberId'>[]) {
  const candidates = [...new Set(records.map(record => record.serialNumberId))]
  if (!candidates.length) return []
  // The ledger of the reservations of the units: the last movement of every
  // unit says who holds it now, and the movements of the other splits are in
  // it too.
  const ledger = await db.select({
    serialNumberId: serialNumberMovements.serialNumberId,
    referenceId: serialNumberMovements.referenceId,
    toStatus: serialNumberMovements.toStatus,
  }).from(serialNumberMovements).where(and(
    eq(serialNumberMovements.tenantId, tenantId),
    eq(serialNumberMovements.referenceType, 'split_reservation'),
    inArray(serialNumberMovements.serialNumberId, candidates),
  )).orderBy(serialNumberMovements.createdAt, serialNumberMovements.id)
  const latest = new Map<string, typeof ledger[number]>()
  for (const movement of ledger) latest.set(movement.serialNumberId, movement)
  // The status of the unit is the second half of the truth: a unit that is
  // not reserved any more is not held by anybody.
  const held = await db.select({ id: itemSerialNumbers.id }).from(itemSerialNumbers).where(and(
    eq(itemSerialNumbers.tenantId, tenantId), eq(itemSerialNumbers.status, 'reserved'),
    inArray(itemSerialNumbers.id, candidates),
  ))
  const reserved = new Set(held.map(row => row.id))
  return [...latest.entries()]
    .filter(([id, movement]) => movement.toStatus === 'reserved' &&
      movement.referenceId === sourceId && reserved.has(id))
    .map(([id]) => id)
}

function lockSerials(db: TenantDb, tenantId: string, itemId: string, warehouseId: string, owned?: string[]) {
  return db.select({ id: itemSerialNumbers.id }).from(itemSerialNumbers).where(and(
    eq(itemSerialNumbers.tenantId, tenantId), eq(itemSerialNumbers.warehouseId, warehouseId),
    eq(itemSerialNumbers.itemId, itemId), eq(itemSerialNumbers.status, owned ? 'reserved' : 'available'),
    owned ? inArray(itemSerialNumbers.id, owned) : undefined,
  )).orderBy(itemSerialNumbers.id).for('update')
}

function serialStockAvailable(stock: typeof warehouseStock.$inferSelect, otherHolds: number, owned: number, quantity: number) {
  const reserved = Number(stock.reservedStock)
  const available = availableSerialStock(Number(stock.currentStock), reserved, otherHolds)
  if (!owned) return available >= quantity
  return reserved >= owned && available >= 0
}

const reservationMessages = {
  SPLIT_SERIAL_UNAVAILABLE: 'A serial-numbered unit reserved for this part is no longer available.',
  SPLIT_SERIAL_WAREHOUSE: 'Settle this bill part from the warehouse holding its reserved serial-numbered units.',
}

export function partReservationError(request: Request, code: keyof typeof reservationMessages, options?: { checkout: true }) {
  const error = options?.checkout && code === 'SPLIT_SERIAL_UNAVAILABLE' ? 'SPLIT_SERIAL_STOCK' : reservationMessages[code]
  return errorResponse(request, { code, error }, { status: 409, issue: { code } })
}

export async function partReservationIssue(db: TenantDb, order: Bill, partId: string,
  location: { warehouseId: string; excludeHeldSaleId?: string } | { shiftId?: string }) {
  const { tenantId, branchId } = order
  const lines = restaurantBillPartLines
  const sources = restaurantOrderItems
  const movements = serialNumberMovements
  const records = await db.select({
    sourceId: sources.id, itemId: sources.itemId, quantity: sources.quantity,
    serial: items.trackSerialNumbers, stock: items.trackStock,
    movement: { serialNumberId: movements.serialNumberId, toStatus: movements.toStatus, warehouseId: movements.toWarehouseId },
  }).from(lines)
    .innerJoin(sources, and(eq(sources.id, lines.restaurantOrderItemId), eq(sources.tenantId, tenantId),
      eq(sources.orderId, order.id)))
    .leftJoin(items, and(eq(items.tenantId, tenantId), eq(items.id, sources.itemId)))
    .leftJoin(movements, and(eq(movements.referenceId, sources.id), eq(movements.tenantId, tenantId),
      eq(movements.referenceType, 'split_reservation')))
    .where(and(eq(lines.tenantId, tenantId), eq(lines.branchId, branchId),
      eq(lines.orderId, order.id), eq(lines.partId, partId)))
    .orderBy(sources.itemId, sources.id)

  const checkoutWarehouse = 'warehouseId' in location
  if (!records.some(r => r.movement || (r.serial && r.stock))) return null
  const saleWarehouseId = checkoutWarehouse ? location.warehouseId :
    (await resolveSaleStockLocation({ tx: db, tenantId, branchId, shiftId: location.shiftId }))?.warehouseId
  let checkoutReservations: Awaited<ReturnType<typeof loadSaleStockReservations>> | undefined
  for (const sourceId of new Set(records.map(r => r.sourceId))) {
    const group = records.filter(r => r.sourceId === sourceId)
    const { itemId, quantity, serial, stock: tracked } = group[0]
    const history = group.flatMap(r => r.movement ? [r.movement] : [])
    if (!history.length && (!serial || !tracked)) continue
    const owned = await outstandingSerials(db, tenantId, sourceId, history)
    if (history.length && !owned.length) continue
    if (history.some(r => owned.includes(r.serialNumberId) && r.warehouseId !== saleWarehouseId)) {
      return 'SPLIT_SERIAL_WAREHOUSE'
    }
    const warehouseId = saleWarehouseId
    if (!itemId || !warehouseId) return 'SPLIT_SERIAL_UNAVAILABLE'
    // Checkout takes stock locks later, after its sale counter is locked.
    const [product] = checkoutWarehouse ? [{ stock: tracked, serial }] :
      await db.select({ stock: items.trackStock, serial: items.trackSerialNumbers })
        .from(items).innerJoin(warehouses, and(eq(warehouses.tenantId, tenantId),
          eq(warehouses.branchId, branchId), eq(warehouses.id, warehouseId)))
        .where(and(eq(items.tenantId, tenantId), eq(items.id, itemId))).for('update', { of: items })
    if (!product?.serial) return 'SPLIT_SERIAL_UNAVAILABLE'
    if (product.stock) {
      // Check quantities too because a serial can remain available even when stock is short.
      const stockQuery = db.select().from(warehouseStock).where(and(eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, itemId), eq(warehouseStock.warehouseId, warehouseId)))
      const [stock] = await (checkoutWarehouse ? stockQuery : stockQuery.for('update'))
      if (!stock) return 'SPLIT_SERIAL_UNAVAILABLE'
      const { snapshot } = checkoutWarehouse
        ? (checkoutReservations ??= await loadSaleStockReservations(db, { tenantId, warehouseId,
            excludeHeldSaleId: location.excludeHeldSaleId }))
        : await loadSaleStockReservations(db, { tenantId, warehouseId })
      if (!serialStockAvailable(stock, snapshot.get(itemId) ?? 0, owned.length, quantity)) return 'SPLIT_SERIAL_UNAVAILABLE'
    }
    if (!checkoutWarehouse && owned.length && (await lockSerials(db, tenantId, itemId, warehouseId, owned)).length !== owned.length) return 'SPLIT_SERIAL_UNAVAILABLE'
  }
  return null
}

// Movements identify the owner even after an unpaid part is replaced. Only
// the physical share is released to the ordinary stock finaliser.
export async function reserveSerialShare(request:Request,db:TenantDb,scope:BranchScope,source:BillLine,warehouse:ResolvedWarehouseBranch,
  quantity:number,requested:string[],userId:string,otherHolds:number){
  const refuseStock = (): never => {
    throw new AbortWrite(partReservationError(request, 'SPLIT_SERIAL_UNAVAILABLE', { checkout: true }))
  }
  const {tenantId,itemId,id}=source
  const {warehouseId,branchId}=warehouse
  requireBranchAccess(scope,branchId)
  if(!itemId||!Number.isInteger(quantity))refuse('SPLIT_SERIAL_QUANTITY',409)
  const [product]=await db.select().from(items).where(and(eq(items.tenantId,tenantId),eq(items.id,itemId))).for('update')
  if(!product?.trackSerialNumbers)refuse('SPLIT_SERIAL_CHANGED',409)
  const [stock]=product.trackStock ? await db.select().from(warehouseStock).where(and(eq(warehouseStock.tenantId,tenantId),
    eq(warehouseStock.warehouseId,warehouseId),eq(warehouseStock.itemId,itemId))).for('update') : []
  if(product.trackStock&&!stock)refuseStock()
  const records=await db.select().from(serialNumberMovements).where(and(eq(serialNumberMovements.tenantId,tenantId),
    eq(serialNumberMovements.referenceId,id),eq(serialNumberMovements.referenceType,'split_reservation')))
    .orderBy(serialNumberMovements.createdAt,serialNumberMovements.id)
  const first=!records.length
  const owned=await outstandingSerials(db,tenantId,id,records)
  if(!first&&!owned.length){
    if(quantity||requested.length)refuseStock()
    return []
  }
  if(stock && !serialStockAvailable(stock,otherHolds,owned.length,source.quantity))refuseStock()
  const serials=await lockSerials(db,tenantId,itemId,warehouseId,first?undefined:owned)
  const ids=serials.map(s=>s.id)
  if(ids.length<(first?source.quantity:owned.length)||new Set(requested).size!==requested.length||
    requested.some(s=>!ids.includes(s))||requested.length>source.quantity)refuseStock()
  const chosen=[...requested,...ids.filter(s=>!requested.includes(s))].slice(0,first?source.quantity:owned.length)
  const movement={tenantId,referenceType:'split_reservation',referenceId:id,changedBy:userId}
  if(first)await allocateSerials(scope,db,{...movement,serialNumberIds:chosen,newStatus:'reserved'})
  const issued=chosen.slice(0,quantity)
  if(issued.length!==quantity)refuseStock()
  if(issued.length)await allocateSerials(scope,db,{...movement,serialNumberIds:issued,newStatus:'available'})
  // Serial-only products have no warehouse quantity to reserve.
  if(!stock)return issued
  const reserved=Number(stock.reservedStock)+(first?source.quantity:0)-quantity
  if(reserved<0)refuseStock()
  const [changed]=await db.update(warehouseStock).set({reservedStock:String(reserved)}).where(and(
    stockInBranch(db,tenantId,branchId,warehouseId),eq(warehouseStock.id,stock.id))).returning({id:warehouseStock.id})
  if(!changed)refuseStock()
  return issued
}
