import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import {allocateSerials} from '@/lib/inventory/serial-numbers'
import { and, eq, inArray, sql } from 'drizzle-orm'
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

// Only the transaction issuing the last original can reach this point under the order lock.
export async function finishSplit(db:TenantDb,scope:BranchScope,order:Bill,lines:BillLine[],userId:string){
  const {tenantId}=order
  const {branchId}=await resolveBranch(db,tenantId,{kind:'parent',table:'restaurant_orders',id:order.id})
  if(branchId!==order.branchId)refuse('SPLIT_CHANGED',409)
  requireBranchAccess(scope, branchId)
  for(const line of lines){
    if(!line.itemId)continue
    const recipe=await db.query.recipes.findFirst({where:and(eq(recipes.tenantId,tenantId),
      eq(recipes.itemId,line.itemId),eq(recipes.isActive,true)),
      with:{ingredients:{where:(row,{eq})=>eq(row.tenantId,tenantId)}}})
    for(const ingredient of recipe?.ingredients??[]){
      const [stock]=await db.select({id:warehouseStock.id,warehouseId:warehouseStock.warehouseId,
        quantity:sql<string>`round(${ingredient.quantity}::numeric * ${line.quantity},3)::text`})
        .from(warehouseStock).innerJoin(warehouses,eq(warehouseStock.warehouseId,warehouses.id))
        .where(and(eq(warehouseStock.tenantId,tenantId),eq(warehouses.tenantId,tenantId),
          eq(warehouses.branchId,branchId),eq(warehouseStock.itemId,ingredient.ingredientItemId)))
        .orderBy(warehouseStock.id).limit(1).for('update',{of:warehouseStock})
      if(!stock)refuse('SPLIT_RECIPE_STOCK',409)
      const [changed]=await db.update(warehouseStock).set({
        currentStock:sql`${warehouseStock.currentStock}-${stock.quantity}::numeric`,updatedAt:new Date()
      }).where(and(stockInBranch(db,tenantId,branchId,stock.warehouseId),eq(warehouseStock.id,stock.id),
        sql`${warehouseStock.currentStock}-coalesce(${warehouseStock.reservedStock},0)>=${stock.quantity}::numeric`)).returning({id:warehouseStock.id})
      if(!changed)refuse('SPLIT_RECIPE_STOCK',409)
      await db.insert(stockMovements).values(stockMovementInsert({tenantId,branchId,warehouseId:stock.warehouseId,
        itemId:ingredient.ingredientItemId,type:'out',quantity:stock.quantity,referenceType:'restaurant_order',
        referenceId:order.id,createdBy:userId}))
    }
  }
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
  if(!product?.trackStock||!product.trackSerialNumbers)refuse('SPLIT_SERIAL_CHANGED',409)
  const [stock]=await db.select().from(warehouseStock).where(and(eq(warehouseStock.tenantId,tenantId),
    eq(warehouseStock.warehouseId,warehouseId),eq(warehouseStock.itemId,itemId))).for('update')
  if(!stock)refuse('SPLIT_SERIAL_STOCK',409)
  const records=await db.select().from(serialNumberMovements).where(and(eq(serialNumberMovements.tenantId,tenantId),
    eq(serialNumberMovements.referenceId,id),eq(serialNumberMovements.referenceType,'split_reservation')))
  const first=!records.length
  if(first && Number(stock.currentStock)-Number(stock.reservedStock)-otherHolds<source.quantity)refuse('SPLIT_SERIAL_STOCK',409)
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
  const reserved=Number(stock.reservedStock)+(first?source.quantity:0)-quantity
  if(reserved<0)refuse('SPLIT_SERIAL_STOCK',409)
  const [changed]=await db.update(warehouseStock).set({reservedStock:String(reserved)}).where(and(
    stockInBranch(db,tenantId,branchId,warehouseId),eq(warehouseStock.id,stock.id))).returning({id:warehouseStock.id})
  if(!changed)refuse('SPLIT_SERIAL_STOCK',409)
  return issued
}
