import {checkKitchenDuration} from './kitchen-duration'
﻿import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { withTenant } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import {
  reservations, restaurantTables, tenants, sales, chartOfAccounts, customers, items, modifiers, restaurantOrders, restaurantOrderItems,
  taxTemplates, taxTemplateItems, users,
} from '@/lib/db/schema'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { branchFilter, requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import {
  addMoney, allocateDiscount, compareMoney, compareMoneyExact, mulMoney, parseMoneyInput,
  percentOf, subMoney, sumMoney, toDbAmount, MoneyRangeError, MoneyScaleError,
} from '@/lib/money'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { normalizePerformers, validatePerformerShares, type PerformerShare } from '@/lib/sales/performers'
import { resolveCartLinePrices, type PosProfileRules } from './profile-rules'

export type Bill = typeof restaurantOrders.$inferSelect
export type BillLine = typeof restaurantOrderItems.$inferSelect

export function refuse(message: string, status = 400): never {
  throw new AbortWrite(NextResponse.json({ error: message, ...(message==='Shift closed' && {code:'SHIFT_NOT_OPEN',reason:'SHIFT_NOT_OPEN'}) }, { status }))
}

export function amount(input: string, currency: string) {
  const value = parseMoneyInput(input.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1'), currency)
  if (!value.ok || compareMoney(value.value, '0', currency) < 0) refuse('Invalid amount')
  return toDbAmount(value.value, currency, { integerDigits: 11 })
}

export interface LineInput {
  itemId: string
  quantity: number
  unitPrice: string
  notes?: string | null
  modifiers?: { id: string }[]
  performers?: PerformerShare[]
}

export async function acceptedLine(db: TenantDb, order: Bill, line: LineInput, profile: PosProfileRules | null, useCatalogue = false, proved?:{id:string,itemId:string,price:string}[]) {
  const { tenantId, branchId } = order
  const currency = await getTenantCurrency(db, tenantId)
  const [item] = await db.select().from(items).where(and(
    eq(items.tenantId, tenantId), eq(items.id, line.itemId), eq(items.isActive, true),
  ))
  if (!item) refuse('Item not found', 404)
  const selection = line.modifiers ?? []
  const ids = selection.map(row => row.id)
  if (new Set(ids).size !== ids.length) refuse('Duplicate modifier')
  const prices = await resolveCartLinePrices({
    db, tenantId, currency, cataloguePrices: new Map([[item.id, item.sellingPrice]]),
    lines: [{ cartIndex: 0, itemId: item.id, modifiers: selection }],
  })
  const resolved = prices.get(0)
  if (selection.length && (!resolved || resolved.error)) refuse('Invalid modifier')
  const selected = ids.length ? await db.select({ id: modifiers.id, name: modifiers.name, price: modifiers.price })
    .from(modifiers).where(and(eq(modifiers.tenantId, tenantId), inArray(modifiers.id, ids))) : []
  if (selected.length !== ids.length) refuse('Invalid modifier')
  const unitPrice = amount(useCatalogue ? resolved?.price ?? item.sellingPrice : line.unitPrice, currency)
  if (!proved && !profile?.allowRateChange && compareMoney(unitPrice, resolved?.price ?? item.sellingPrice, currency)) {
    refuse('Price override not allowed', 403)
  }
  const validation = validatePerformerShares(line.performers)
  if (!validation.ok) refuse('Invalid performer shares')
  const performers = normalizePerformers(line.performers)
  if (performers.length && (item.kind !== 'service' ||
    !(await checkStaffAllowedInBranch(db, tenantId, branchId, performers.map(person => person.userId))).ok)) {
    refuse('Invalid performer')
  }
  return {
    tenantId, orderId: order.id, itemId: item.id, itemName: item.name, quantity: line.quantity,
    unitPrice,
    modifiers: ids.map(id => {
      const modifier = selected.find(row => row.id === id)!
      return { ...modifier, price: moneyText(proved?.find(m=>m.id===id&&m.itemId===line.itemId)?.price??modifier.price, currency) }
    }),
    notes: line.notes ?? null, performers: performers.length ? performers : null,
  }
}

async function validateTaxReferences(db: TenantDb, tenantId: string, lines: BillLine[]) {
  const ids = [...new Set(lines.flatMap(line => line.itemId ? [line.itemId] : []))]
  if (!ids.length) return
  const products = await db.select({ template: items.taxTemplateId }).from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, ids)))
  if (products.length !== ids.length) refuse('Item not found', 404)
  const templates = [...new Set(products.flatMap(row => row.template ? [row.template] : []))]
  if (!templates.length) return
  const components = await db.select({
    id: taxTemplates.id, component: taxTemplateItems.id,
    accountId: taxTemplateItems.accountId, account: chartOfAccounts.id,
  }).from(taxTemplates)
    .leftJoin(taxTemplateItems, and(eq(taxTemplateItems.tenantId, tenantId), eq(taxTemplateItems.taxTemplateId, taxTemplates.id)))
    .leftJoin(chartOfAccounts, and(eq(chartOfAccounts.tenantId, tenantId), eq(chartOfAccounts.id, taxTemplateItems.accountId)))
    .where(and(eq(taxTemplates.tenantId, tenantId), inArray(taxTemplates.id, templates)))
  if (new Set(components.map(row => row.id)).size !== templates.length ||
    components.some(row => !row.component || row.accountId !== row.account)) refuse('Invalid tax template')
}

export async function priceBill(db: TenantDb, order: Bill, profile?: PosProfileRules | null,
  options?: { linkingCustomer: boolean }) {
  const { tenantId } = order
  const currency = await getTenantCurrency(db, tenantId)
  const lines = await db.select().from(restaurantOrderItems).where(and(
    eq(restaurantOrderItems.tenantId, tenantId), eq(restaurantOrderItems.orderId, order.id),
    gt(restaurantOrderItems.quantity, 0),
  )).orderBy(asc(restaurantOrderItems.id))
  await validateTaxReferences(db, tenantId, lines)
  let taxExempt = false
  if (order.customerId) {
    // A new order already holds the FK lock. Protect a changed association
    // until its header write, leaving settlement's customer lock to the sale.
    const eligible = db.select({ exempt: customers.taxExempt }).from(customers)
      .where(and(eq(customers.tenantId, tenantId), eq(customers.id, order.customerId), isNull(customers.archivedAt)))
    const [customer] = await (options?.linkingCustomer ? eligible.for('key share') : eligible)
    if (!customer) refuse('Customer not found', 404)
    taxExempt = !!customer.exempt
  }
  const totals = lines.map(line => mulMoney(line.unitPrice, String(line.quantity), currency))
  const subtotal = sumMoney(totals, currency)
  const value = order.discountValue ?? '0'
  if (compareMoneyExact(value, '0') < 0 || (order.discountType === 'percentage' && compareMoneyExact(value, '100') > 0)) {
    refuse('Invalid discount')
  }
  const discount = order.discountType === 'percentage' ? percentOf(subtotal, value, currency) : amount(value, currency)
  if (compareMoney(discount, subtotal, currency) > 0) refuse('Discount exceeds subtotal')
  if (compareMoney(discount, '0', currency) > 0 && profile && (!profile.allowDiscountChange ||
    compareMoney(discount, percentOf(subtotal, profile.maxDiscountPercent, currency), currency) > 0)) {
    refuse('Discount not allowed', 403)
  }
  const shares = allocateDiscount(totals, discount, currency)
  const tax = await recalculateDocumentTax(db, tenantId, lines.map((line, i) => ({
    itemId: line.itemId, lineTotal: subMoney(totals[i], shares[i], currency),
  })), { type: 'sales', taxExempt, result: 'exact' })
  const stored = (text: string) => toDbAmount(text, currency, { integerDigits: 11 })
  return {
    lines, totals, shares, tax, currency,
    header: {
      subtotal: stored(subtotal), discountAmount: stored(discount), taxAmount: stored(tax.totalTax),
      taxBreakdown: tax.taxBreakdown, total: stored(addMoney(tax.total, order.tipAmount, currency)),
    },
  }
}

export const nextBillVersion = sql`greatest(date_trunc('milliseconds', clock_timestamp()::timestamp),
  date_trunc('milliseconds', ${restaurantOrders.updatedAt}) + interval '1 millisecond')`

export async function lockBill(db: TenantDb, tenantId: string, scope: BranchScope, id: string, version: string, checkout=false) {
  const [order] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, id), branchFilter(scope, restaurantOrders.branchId),
  )).for('update')
  if (!order) refuse('Restaurant order not found', 404)
  requireBranchAccess(scope, order.branchId)
  if(order.pendingOfflineActionId)refuse('PAYMENT_VERIFICATION_PENDING',409)
  if(checkout && order.saleId)refuse('Restaurant order already invoiced',409)
  if(checkout && !['open','closed'].includes(order.status))refuse('Restaurant order cannot be invoiced',409)
  if (order.updatedAt.getTime() !== Date.parse(version)) refuse('Order has changed', 409)
  return order
}

export async function billCommand(
  request: Request, session: TenantSessionContext, userId: string, operation: string,
  resources: Record<string, string>, body: unknown,
  write: (db: TenantDb, scope: BranchScope) => Promise<{ branchId: string; result: unknown }>,
) {
  const key = parseIdempotencyKey(request)
  if ('error' in key) return key.error
  if (!key.key) return NextResponse.json({ error: 'Idempotency-Key required' }, { status: 400 })
  const { tenantId, accountId } = session.user
  try {
    const start=Date.now()
    const { value, effects } = await withDeferredEffects(() => withTenant(session, async db => {
      const membership = await resolveMembership(db, accountId, tenantId)
      const [actor] = await db.select({ id: users.id }).from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.isActive, true)))
      if (!actor || (accountId && !membership?.isActive)) refuse('Access denied', 403)
      const scope = scopeOf(session)
      let branchId: string | null = null
      return runIdempotentWrite(db, {
        tenantId, scope: operation, key: key.key!, userId, membershipId: membership?.id ?? null,
        membershipActive: membership?.isActive ?? !accountId, routeResources: resources,
        requestHash: hashRequest(operation, resources, body),
      }, async () => {
        const saved = await write(db, scope)
        branchId = saved.branchId
        requireBranchAccess(scope, branchId)
        return NextResponse.json(saved.result)
      }, {
        scope, operationBranch: () => branchId,
        authorizeReplay: async stored => {
          if (!stored.branchId || (scope.mode !== 'company' && !scope.branchIds.includes(stored.branchId))) {
            return NextResponse.json({ error: 'Order not found' }, { status: 404 })
          }
          return null
        },
      })
    }))
    checkKitchenDuration(operation,start)
    flushEffects(effects)
    return value
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    if (error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }
    throw error
  }
}

export async function assertUnpaid(db: TenantDb, order: Bill) {
  const [sale] = await db.select({ id: sales.id }).from(sales).where(and(
    eq(sales.tenantId, order.tenantId), eq(sales.restaurantOrderId, order.id), sql`${sales.status} <> 'void'`,
  ))
  if (sale || order.saleId) refuse('Order already invoiced', 409)
}

export async function lockDiningTables(db: TenantDb, tenantId: string, ids: string[]) {
  if (!ids.length) return []
  return db.select().from(restaurantTables).where(and(eq(restaurantTables.tenantId, tenantId),
    inArray(restaurantTables.id, ids))).orderBy(asc(restaurantTables.id)).for('update')
}

export async function releaseTable(db: TenantDb, order: Bill) {
  const { tenantId, tableId } = order
  if (!tableId) return
  const [owner] = await lockDiningTables(db, tenantId, [tableId])
  if (owner?.currentOrderId !== order.id) return
  const [reservation] = await db.select({ id: reservations.id }).from(reservations)
    .innerJoin(tenants, eq(tenants.id, reservations.tenantId))
    .where(and(eq(reservations.tenantId, tenantId), eq(reservations.tableId, tableId),
      inArray(reservations.status, ['pending', 'confirmed']),
      sql`${reservations.reservationDate} = (now() at time zone ${tenants.timezone})::date`)).limit(1)
  await db.update(restaurantTables).set({ status: reservation ? 'reserved' : 'available',
    currentOrderId: null, occupiedAt: null }).where(and(eq(restaurantTables.tenantId, tenantId),
    eq(restaurantTables.id, tableId), eq(restaurantTables.currentOrderId, order.id)))
  logAndBroadcast(tenantId, 'table', 'updated', tableId)
}

type SaleInput = import('zod').infer<typeof import('@/lib/validation/schemas/sales').createSaleSchema>

export async function acceptedSettlement(db:TenantDb, order:Bill) {
  if (order.orderType==='dine_in' && !order.tableId) refuse('Table required')
  const priced = await priceBill(db,order)
  if (!priced.lines.length) refuse('Empty bill')
  const { tenantId } = order
  const [table] = order.tableId ? await db.select({name:restaurantTables.name}).from(restaurantTables)
    .where(and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,order.tableId))) : []
  const [server] = order.serverId ? await db.select({name:users.fullName}).from(users)
    .where(and(eq(users.tenantId,tenantId),eq(users.id,order.serverId))) : []
  const snapshot = { restaurantOrderNo:order.orderNo,restaurantOrderType:order.orderType,
    restaurantTableName:table?.name ?? null,restaurantServerName:server?.name ?? null }
  const accepted = priced.lines.map((line,index)=>{
    const tax = priced.tax.perItemTax[index]
    return { restaurantOrderItemId:line.id,restaurantModifiers:line.modifiers ?? [],restaurantNotes:line.notes,
      itemName:line.itemName,unitPrice:line.unitPrice,quantity:String(line.quantity),discount:'0.000',
      total:toDbAmount(priced.totals[index],priced.currency,{integerDigits:11}),
      taxAmount:toDbAmount(tax.taxAmount,priced.currency,{integerDigits:13}),taxRate:String(tax.taxRate),
      taxTemplateId:tax.taxTemplateId,taxBreakdown:tax.taxBreakdown }
  })
  return { ...priced, order, snapshot, accepted }
}

export async function verifyCheckout(db: TenantDb, tenantId:string, scope:BranchScope, sale: SaleInput) {
  const evidence=sale.restaurant
  if(!evidence) refuse('Confirmed bill required')
  const order=await lockBill(db,tenantId,scope,evidence.restaurantOrderId,evidence.expectedUpdatedAt,true)
  await assertUnpaid(db,order)
  if (!['open','closed'].includes(order.status) || order.orderType!==evidence.orderType ||
      (sale.customerId ?? null)!==order.customerId) refuse('Order changed',409)
  const bill=await acceptedSettlement(db,order)
  const {header,lines}=bill
  const same=(a:string|undefined,b:string)=>compareMoneyExact(a ?? '0',b)===0
  if (!same(evidence.subtotal,header.subtotal) || !same(evidence.discount,header.discountAmount) ||
      !same(evidence.tipAmount,order.tipAmount) || !same(evidence.tax,header.taxAmount) ||
      (!sale.loyaltyPointsRedeemed && !same(evidence.total,header.total)) ||
      (sale.discountType ?? null)!==order.discountType || (sale.discountReason ?? null)!==order.discountReason ||
      evidence.cartItems.length!==lines.length) refuse('Bill mismatch',409)
  const seen=new Set<string>()
  const ordered=evidence.cartItems.map((item,index)=>{
    const lineIndex=lines.findIndex(line=>line.id===item.restaurantOrderItemId)
    const line=lines[lineIndex]
    const input=sale.cartItems[index]
    const ids=(mods:{id:string}[])=>mods.map(row=>row.id).sort().join(',')
    if(!line || seen.has(line.id) || line.itemId!==input.itemId || Number(input.quantity)!==line.quantity ||
        !same(item.unitPrice,line.unitPrice) || !same(item.total,bill.totals[lineIndex]) ||
        !same(item.discount,'0') || (item.taxAmount!==undefined && !same(item.taxAmount,bill.tax.perItemTax[lineIndex].taxAmount)) ||
        (input.notes ?? null)!==line.notes || ids(input.modifiers ?? [])!==ids((line.modifiers ?? []) as {id:string}[]) ||
        JSON.stringify(normalizePerformers(input.performers))!==JSON.stringify(normalizePerformers(line.performers ?? undefined))) {
      refuse('Line mismatch',409)
    }
    seen.add(line.id)
    return { fields:bill.accepted[lineIndex], taxable:subMoney(bill.totals[lineIndex],bill.shares[lineIndex],bill.currency) }
  })
  return {...bill,ordered}
}
