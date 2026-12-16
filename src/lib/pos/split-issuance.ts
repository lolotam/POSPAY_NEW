import { HierarchyConflictError } from '@/lib/branches/errors'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import {allocateSerials} from '@/lib/inventory/serial-numbers'
import { and, eq, inArray } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { itemSerialNumbers, serialNumberMovements, items, recipes, saleItems, stockMovements, warehouses, warehouseStock } from '@/lib/db/schema'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { resolveBranch, type ResolvedWarehouseBranch } from '@/lib/branches/operations'
import { type Bill, type BillLine, refuse, releaseTable } from './restaurant-bill'
import type {Restored} from '@/lib/sales/split-return'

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
      const deductQty = parseFloat(String(ingredient.quantity)) * orderItem.quantity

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
          // The stock has to sit on the branch of the order. An
          // order without a branch (a company whose hierarchy was
          // never set up) keeps the old behaviour.
          orderBranchId ? eq(warehouses.branchId, orderBranchId) : undefined,
        ))
        .for('update', { of: warehouseStock })

      if (!stockRow) {
        if (orderBranchId) {
          // The ingredient is not in the stock of the branch of
          // the order: the completion cannot happen on another
          // site, so the whole completion rolls back.
          throw new HierarchyConflictError(
            'BRANCH_MISMATCH',
            `The stock of an ingredient of this order is not in the branch of the order.`
          )
        }
        continue
      }

      const stockRecord = stockRow.stock

      // Station 1.9, K6: the movement lands in the branch of its
      // own stock location, so that branch has to be inside the
      // scope of the person. The check runs BEFORE the stock is
      // deducted: a refusal after the write would leave the
      // stock of another branch changed without its movement
      // (station 1.9, fix round 2, item 4).
      requireBranchAccess(scope, stockRow.warehouseBranchId)

      const newStock = Math.max(0, parseFloat(String(stockRecord.currentStock)) - deductQty)
      await tx.update(warehouseStock)
        .set({ currentStock: String(newStock), updatedAt: new Date() })
        .where(and(
          stockInBranch(tx, tenantId, stockRow.warehouseBranchId, stockRecord.warehouseId),
          eq(warehouseStock.id, stockRecord.id),
          eq(warehouseStock.tenantId, tenantId),
        ))

      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId,
        warehouseId: stockRecord.warehouseId,
        // Station 1.8: the movement carries the branch of its own
        // stock location.
        branchId: orderBranchId,
        itemId: ingredient.ingredientItemId,
        type: 'out',
        quantity: String(deductQty),
        referenceType: 'restaurant_order',
        referenceId: id,
        notes: `Auto-deducted for order ${order.orderNo} (recipe: ${recipe.name})`,
        createdBy: userId,
      }))

      logAndBroadcast(tenantId, 'item', 'updated', ingredient.ingredientItemId, { branchIds: [orderBranchId] })
    }
  }
}

// Only the transaction issuing the last original can reach this point under the order lock.
export async function finishSplit(db:TenantDb,scope:BranchScope,order:Bill,lines:BillLine[],userId:string){
  await deductOrderRecipes(db, scope, order, lines, userId)
  await releaseTable(db,order)
}

// Movements identify the owner even after an unpaid part is replaced. Only
// the physical share is released to the ordinary stock finaliser.
export async function reserveSerialShare(db:TenantDb,scope:BranchScope,source:BillLine,warehouse:ResolvedWarehouseBranch,
  quantity:number,requested:string[],userId:string,otherHolds:number){
  const {tenantId,itemId,id}=source
  const {warehouseId,branchId}=warehouse
  requireBranchAccess(scope,branchId)
  if(!itemId||!Number.isInteger(quantity))refuse('SPLIT_SERIAL_QUANTITY',409)
  const [product]=await db.select().from(items).where(and(eq(items.tenantId,tenantId),eq(items.id,itemId))).for('update')
  if(!product?.trackSerialNumbers)refuse('SPLIT_SERIAL_CHANGED',409)
  const [stock]=product.trackStock ? await db.select().from(warehouseStock).where(and(eq(warehouseStock.tenantId,tenantId),
    eq(warehouseStock.warehouseId,warehouseId),eq(warehouseStock.itemId,itemId))).for('update') : []
  if(product.trackStock&&!stock)refuse('SPLIT_SERIAL_STOCK',409)
  const records=await db.select().from(serialNumberMovements).where(and(eq(serialNumberMovements.tenantId,tenantId),
    eq(serialNumberMovements.referenceId,id),eq(serialNumberMovements.referenceType,'split_reservation')))
  const first=!records.length
  if(first && stock && Number(stock.currentStock)-Number(stock.reservedStock)-otherHolds<source.quantity)refuse('SPLIT_SERIAL_STOCK',409)
  const released=new Set(records.filter(r=>r.toStatus==='available').map(r=>r.serialNumberId))
  const owned=records.filter(r=>r.toStatus==='reserved'&&!released.has(r.serialNumberId)).map(r=>r.serialNumberId)
  if(!first&&!owned.length){
    if(quantity||requested.length)refuse('SPLIT_SERIAL_STOCK',409)
    return []
  }
  const serials=await db.select().from(itemSerialNumbers).where(and(eq(itemSerialNumbers.tenantId,tenantId),
    eq(itemSerialNumbers.warehouseId,warehouseId),eq(itemSerialNumbers.itemId,itemId),
    eq(itemSerialNumbers.status,first?'available':'reserved'),first?undefined:inArray(itemSerialNumbers.id,owned)))
    .orderBy(itemSerialNumbers.id).for('update')
  const ids=serials.map(s=>s.id)
  if(ids.length<(first?source.quantity:owned.length)||new Set(requested).size!==requested.length||
    requested.some(s=>!ids.includes(s))||requested.length>source.quantity)refuse('SPLIT_SERIAL_STOCK',409)
  const chosen=[...requested,...ids.filter(s=>!requested.includes(s))].slice(0,first?source.quantity:owned.length)
  const movement={tenantId,referenceType:'split_reservation',referenceId:id,changedBy:userId}
  if(first)await allocateSerials(scope,db,{...movement,serialNumberIds:chosen,newStatus:'reserved'})
  const issued=chosen.slice(0,quantity)
  if(issued.length!==quantity)refuse('SPLIT_SERIAL_STOCK',409)
  if(issued.length)await allocateSerials(scope,db,{...movement,serialNumberIds:issued,newStatus:'available'})
  // Serial-only products have no warehouse quantity to reserve.
  if(!stock)return issued
  const reserved=Number(stock.reservedStock)+(first?source.quantity:0)-quantity
  if(reserved<0)refuse('SPLIT_SERIAL_STOCK',409)
  const [changed]=await db.update(warehouseStock).set({reservedStock:String(reserved)}).where(and(
    stockInBranch(db,tenantId,branchId,warehouseId),eq(warehouseStock.id,stock.id))).returning({id:warehouseStock.id})
  if(!changed)refuse('SPLIT_SERIAL_STOCK',409)
  return issued
}
