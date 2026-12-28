import {approvedAttempt,physical,type ClosedAttempt,type Resolution} from './split-terminal'
import {checkKitchenDuration} from './kitchen-duration'
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { withTenant } from '@/lib/db'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import {
  restaurantBillParts, restaurantBillPartLines, reservations, restaurantTables, tenants, sales, chartOfAccounts, customers, items, modifiers, restaurantOrders, restaurantOrderItems,
  taxTemplates, taxTemplateItems, users,
} from '@/lib/db/schema'
import { errorResponse } from '@/lib/errors/response'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { branchFilter, requireBranchAccess, scopeOf, visibleRow, type BranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type ReplayKeyEvidence } from '@/lib/idempotency'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import {
  addMoney, allocateDiscount, compareMoney, compareMoneyExact, parseMoneyInput,
  percentOf, subMoney, sumMoney, toDbAmount, MoneyRangeError, MoneyScaleError,
} from '@/lib/money'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { normalizePerformers, validatePerformerShares, type PerformerShare } from '@/lib/sales/performers'
import { resolveCartLinePrices, type PosProfileRules } from './profile-rules'
import { buildServiceSummary, calculateServiceCharge, hasServiceSnapshot } from './restaurant-service-charge'
import { splitPartServiceEvidence, verifySplitPartService } from './split-service'
import { addDeliveryChargeToTotal, calculateEligibleMerchandise, calculateLineTotal } from './delivery/calc'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from './delivery/commitment'
import { assertNoDeliveryAttempt } from './payment-attempts'
import { lockDeliveryPolicy } from './delivery/locks'
import { lockKitchenRouting } from './kitchen-stations'
import type { KitchenRoutingState } from './restaurant-kitchen'
import { discountableSubtotal } from './gift-discount'

export type Bill = typeof restaurantOrders.$inferSelect
export type BillLine = typeof restaurantOrderItems.$inferSelect

export function unsettledSplitParts<T extends {id:string;saleId?:string}>(parts:T[], settlingPartId?:string) {
  return parts.filter(p=>p.id!==settlingPartId&&!p.saleId)
}

export function splitSettlementResult(id: string, remaining: readonly unknown[], closed?: ClosedAttempt) {
  return { ...closed, id, unsettledPartCount: remaining.length }
}

export function refuse(message: string, status = 400, code?: string): never {
  throw new AbortWrite(NextResponse.json({
    error: message,
    ...(code && { code }),
    ...(message === 'Shift closed' && { code: 'SHIFT_NOT_OPEN', reason: 'SHIFT_NOT_OPEN' }),
  }, { status }))
}

export function refuseSplitDeliveryFee(request: Request): never {
  const code = 'SPLIT_DELIVERY_FEE'
  throw new AbortWrite(errorResponse(request, { error: code, code }, { status: 409, issue: { code } }))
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
  // The accepted line total comes from the exact unit price (modifier-inclusive
  // once) and the accepted quantity; it is validated before any persistence.
  const lineTotal = calculateLineTotal(unitPrice, line.quantity, currency)
  toDbAmount(lineTotal, currency, { integerDigits: 11 })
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

async function validateTaxReferences(db: TenantDb, tenantId: string, lines: BillLine[]): Promise<Set<string>> {
  const ids = [...new Set(lines.flatMap(line => line.itemId ? [line.itemId] : []))]
  const giftCards = new Set<string>()
  if (!ids.length) return giftCards
  const products = await db.select({ id: items.id, template: items.taxTemplateId, giftCard: items.isGiftCard }).from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, ids)))
  if (products.length !== ids.length) refuse('Item not found', 404)
  for (const product of products) if (product.giftCard) giftCards.add(product.id)
  const templates = [...new Set(products.flatMap(row => row.template ? [row.template] : []))]
  if (!templates.length) return giftCards
  const components = await db.select({
    id: taxTemplates.id, component: taxTemplateItems.id,
    accountId: taxTemplateItems.accountId, account: chartOfAccounts.id,
  }).from(taxTemplates)
    .leftJoin(taxTemplateItems, and(eq(taxTemplateItems.tenantId, tenantId), eq(taxTemplateItems.taxTemplateId, taxTemplates.id)))
    .leftJoin(chartOfAccounts, and(eq(chartOfAccounts.tenantId, tenantId), eq(chartOfAccounts.id, taxTemplateItems.accountId)))
    .where(and(eq(taxTemplates.tenantId, tenantId), inArray(taxTemplates.id, templates)))
  if (new Set(components.map(row => row.id)).size !== templates.length ||
    components.some(row => !row.component || row.accountId !== row.account)) refuse('Invalid tax template')
  return giftCards
}

export async function priceBill(db: TenantDb, order: Bill, profile?: PosProfileRules | null,
  options?: { linkingCustomer: boolean }, maxSources?:number) {
  const { tenantId } = order
  const currency = await getTenantCurrency(db, tenantId)
  const sourceQuery = db.select().from(restaurantOrderItems).where(and(
    eq(restaurantOrderItems.tenantId, tenantId), eq(restaurantOrderItems.orderId, order.id),
    gt(restaurantOrderItems.quantity, 0),
  )).orderBy(asc(restaurantOrderItems.id))
  const lines=await (maxSources?sourceQuery.limit(maxSources+1):sourceQuery)
  if(maxSources&&lines.length>maxSources)refuse('SPLIT_LINE_LIMIT')
  const giftCards = await validateTaxReferences(db, tenantId, lines)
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
  const totals = lines.map(line => calculateLineTotal(line.unitPrice, line.quantity, currency))
  const subtotal = sumMoney(totals, currency)
  const giftFlags = lines.map(line => line.itemId ? giftCards.has(line.itemId) : false)
  const eligibleSubtotal = discountableSubtotal(totals, giftFlags, currency)
  const value = order.discountValue ?? '0'
  if (compareMoneyExact(value, '0') < 0 || (order.discountType === 'percentage' && compareMoneyExact(value, '100') > 0)) {
    refuse('Invalid discount')
  }
  const discount = order.discountType === 'percentage'
    ? percentOf(eligibleSubtotal, value, currency)
    : amount(value, currency)
  if (compareMoney(discount, eligibleSubtotal, currency) > 0) {
    refuse('Discount exceeds the eligible regular merchandise subtotal', 400, 'DISCOUNT_EXCEEDS_REGULAR_NET')
  }
  if (compareMoney(discount, '0', currency) > 0 && profile && (!profile.allowDiscountChange ||
    compareMoney(discount, percentOf(eligibleSubtotal, profile.maxDiscountPercent, currency), currency) > 0)) {
    refuse('Discount not allowed', 403)
  }
  // Preserve the existing shares algorithm on the eligible ordinary lines:
  // a gift-card line carries no share and no rounding remainder.
  const eligibleShares = allocateDiscount(
    totals.filter((_, index) => !giftFlags[index]),
    discount,
    currency,
  )
  let eligibleIndex = 0
  const shares = totals.map((_, index) => {
    if (giftFlags[index]) return moneyText('0', currency)
    const share = eligibleShares[eligibleIndex]
    eligibleIndex += 1
    return share ?? moneyText('0', currency)
  })
  const tax = await recalculateDocumentTax(db, tenantId, lines.map((line, i) => ({
    itemId: line.itemId, lineTotal: subMoney(totals[i], shares[i], currency),
  })), { type: 'sales', taxExempt, result: 'exact' })
  const stored = (text: string) => toDbAmount(text, currency, { integerDigits: 11 })
  const tracked = hasServiceSnapshot(order)
  const removed = order.serviceRemovedAt !== null && order.serviceRemovalId !== null
  const calculation = calculateServiceCharge({
    lines: lines.map((line, index) => ({
      gross: totals[index],
      discountShare: shares[index],
      taxBreakdown: tax.perItemTax[index].taxBreakdown,
      giftCard: line.itemId ? giftCards.has(line.itemId) : false,
    })),
    rateBps: order.serviceRateBps,
    eligible: tracked && order.orderType === 'dine_in',
    removed,
    currency,
  })
  const service = buildServiceSummary({
    servicePolicyRevision: order.servicePolicyRevision,
    serviceRateBps: order.serviceRateBps,
    serviceBase: order.serviceBase,
    serviceAmount: order.serviceAmount,
    serviceCurrency: order.serviceCurrency,
    orderType: order.orderType,
    serviceRemovedAt: order.serviceRemovedAt,
    serviceRemovedAmount: order.serviceRemovedAmount,
    serviceRemovalId: order.serviceRemovalId,
  }, calculation, currency)
  const eligibleAmount = calculateEligibleMerchandise({ currency, subtotal, discount })
  const total = addMoney(addMoney(tax.total, service.amount, currency), order.tipAmount, currency)
  return {
    lines, totals, shares, tax, currency, service, eligibleAmount, giftFlags, discountableSubtotal: eligibleSubtotal,
    header: {
      subtotal: stored(subtotal), discountAmount: stored(discount), taxAmount: stored(tax.totalTax),
      taxBreakdown: tax.taxBreakdown, total: stored(total),
      ...(tracked ? {
        servicePolicyRevision: order.servicePolicyRevision,
        serviceRateBps: order.serviceRateBps,
        serviceBase: stored(service.base),
        serviceAmount: stored(service.amount),
        serviceCurrency: order.serviceCurrency,
      } : {}),
    },
  }
}

export const nextBillVersion = sql`greatest(date_trunc('milliseconds', clock_timestamp()::timestamp),
  date_trunc('milliseconds', ${restaurantOrders.updatedAt}) + interval '1 millisecond')`

export function lockBill(db: TenantDb, tenantId: string, scope: BranchScope, id: string, version: string|undefined, checkout=false) {
  return readBill(db, tenantId, scope, id, version, true, checkout)
}

export async function readBill(db: TenantDb, tenantId: string, scope: BranchScope, id: string, version: string|undefined, lock=false, checkout=false) {
  const query = db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, id), branchFilter(scope, restaurantOrders.branchId),
  ))
  const [order] = await (lock ? query.for('update') : query)
  if (!order) refuse('Restaurant order not found', 404)
  requireBranchAccess(scope, order.branchId)
  if(order.pendingOfflineActionId)refuse('PAYMENT_VERIFICATION_PENDING',409)
  if (lock && !checkout) await assertNoDeliveryAttempt(db, order)
  if(checkout && order.saleId)refuse('Restaurant order already invoiced',409)
  if(checkout && !['open','closed'].includes(order.status))refuse('Restaurant order cannot be invoiced',409)
  if (version!==undefined && order.updatedAt.getTime() !== Date.parse(version)) refuse('Order has changed', 409, 'CONFLICT')
  return order
}

export async function billCommand(
  request: Request, session: TenantSessionContext, userId: string, operation: string,
  resources: Record<string, string>, body: unknown,
  write: (db: TenantDb, scope: BranchScope) => Promise<{ branchId: string; result: unknown }>,
  authorizeReplay?: (db: TenantDb, scope: BranchScope, stored: ReplayKeyEvidence) => Promise<NextResponse | null>,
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
        authorizeReplay: async (stored) => {
          if (!stored.branchId || (scope.mode !== 'company' && !scope.branchIds.includes(stored.branchId))) {
            return NextResponse.json({ error: 'Order not found' }, { status: 404 })
          }
          if (authorizeReplay) return authorizeReplay(db, scope, stored)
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
  if (order.splitMode) refuse('SPLIT_ALLOCATION_ACTIVE', 409)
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

export async function hasSplitTable(db:TenantDb,tenantId:string,tables:{currentOrderId:string|null}[]){
  const ids=tables.flatMap(t=>t.currentOrderId?[t.currentOrderId]:[])
  if(!ids.length)return false
  const [order]=await db.select({id:restaurantOrders.id}).from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId,tenantId),inArray(restaurantOrders.id,ids),
    sql`${restaurantOrders.splitMode} is not null`)).limit(1)
  return Boolean(order)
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
  if (order.orderType === 'delivery' &&
      (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified')) {
    refuse('Delivery not confirmed', 409, 'DELIVERY_NOT_CONFIRMED')
  }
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
      taxTemplateId:tax.taxTemplateId,taxBreakdown:tax.taxBreakdown,
      ...(priced.service.available ? { lineKind: 'goods' as const, serviceEligibleBase: priced.service.lineBases[index] } : {}) }
  })
  const deliveryFee = order.orderType === 'delivery' ? amount(order.deliveryFee ?? '0', priced.currency) : '0'
  const settlementTotal = addDeliveryChargeToTotal(priced.header.total, deliveryFee, priced.currency)
  return { ...priced, order, snapshot, accepted, deliveryFee, settlementTotal }
}

export async function verifyCheckout(db: TenantDb, tenantId:string, scope:BranchScope, sale: SaleInput, actor:string, key:string|null|undefined,decision?:Resolution, options?:{acquireRouting?:boolean}) {
  const evidence=sale.restaurant
  if(!evidence) refuse('Confirmed bill required')
  // Station 5.10 (slot 2b): the delivery policy lock is taken after the shift
  // and branch-bills locks and before the order row (slot 4). A delivery
  // draft is then evaluated and accepted in this same transaction.
  const [preview] = await db.select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType })
    .from(restaurantOrders)
    .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, evidence.restaurantOrderId)))
    .limit(1)
  let deliveryPolicyLock: Awaited<ReturnType<typeof lockDeliveryPolicy>> | null = null
  if (preview && preview.orderType === 'delivery' && visibleRow(scope, preview)) {
    deliveryPolicyLock = await lockDeliveryPolicy(db, tenantId, preview.branchId, 'share')
    if (!deliveryPolicyLock.branchFound) refuse('Restaurant order not found', 404)
  }
  let routingState: { enabled: boolean; revision: number } | undefined
  if (options?.acquireRouting && preview && visibleRow(scope, preview)) {
    const routingStates = await lockKitchenRouting(db, tenantId, scope, [preview.branchId], 'shared')
    routingState = routingStates.get(preview.branchId.toLowerCase())
  }
  let order=await lockBill(db,tenantId,scope,evidence.restaurantOrderId,evidence.expectedUpdatedAt,true)
  if (options?.acquireRouting && (!routingState || !preview || order.branchId.toLowerCase() !== preview.branchId.toLowerCase())) {
    refuse('Order changed', 409)
  }
  const kitchenRouting: KitchenRoutingState | undefined = routingState?.enabled
    ? { branchId: order.branchId, revision: routingState.revision }
    : undefined
  await assertNoDeliveryAttempt(db, order, sale.attemptKey)
  if (!evidence.restaurantBillPartId) await assertUnpaid(db,order)
  if (!['open','closed'].includes(order.status) || order.orderType!==evidence.orderType ||
      (sale.customerId ?? null)!==order.customerId) refuse('Order changed',409)
  if (evidence.restaurantBillPartId && order.orderType === 'delivery' &&
      (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified')) {
    refuse('Delivery not confirmed', 409, 'DELIVERY_NOT_CONFIRMED')
  }
  const guarded = await commitDeliveryGuard(db, {
    tenantId, actorUserId: actor, order,
    policy: deliveryDecisionPolicyFromLock(deliveryPolicyLock),
    mode: 'commit', now: new Date(),
  })
  if (guarded.committed) order = guarded.order
  const bill=await acceptedSettlement(db,order)
  const split=evidence.restaurantBillPartId ? await readSplit(db,order) : null
  const selected=split?.parts.find(p=>p.id===evidence.restaurantBillPartId)
  if(evidence.restaurantBillPartId){
    if(!selected || !split || selected.saleId || order.splitCurrency!==bill.currency ||
      order.splitAllocationDigest!==evidence.allocationDigest) refuse('SPLIT_CHANGED',409)
    if (order.orderType === 'dine_in') {
      const [table] = await lockDiningTables(db, tenantId, order.tableId ? [order.tableId] : [])
      if (table?.currentOrderId !== order.id) refuse('SPLIT_TABLE_CHANGED',409)
    }
    const partService = splitPartServiceEvidence(order, selected, selected.lines, bill.currency)
    const serviceIssue = verifySplitPartService(partService, order.orderType === 'dine_in', evidence)
    if (serviceIssue) refuse(serviceIssue.message, serviceIssue.status, serviceIssue.code)
    const same=(a:string|undefined,b:string)=>compareMoneyExact(a??'0',b)===0
    // A split saved before the gift-card exclusion (or before the item became a
    // gift card) must not settle with stale discount shares. Every selected
    // gift line carries no discount, the part discount fits the ordinary lines
    // of the part, and the part total agrees with its line shares.
    const splitGiftFlags = new Map(bill.lines.map((line, index) => [line.id, bill.giftFlags[index] === true]))
    if (selected.lines.some(line =>
      splitGiftFlags.get(line.restaurantOrderItemId) === true && !same(line.discountAmount, '0'))) {
      refuse('A gift card cannot carry a discount', 400, 'GIFT_LINE_DISCOUNT')
    }
    const selectedRegularSubtotal = sumMoney(
      selected.lines
        .filter(line => splitGiftFlags.get(line.restaurantOrderItemId) !== true)
        .map(line => line.grossAmount),
      bill.currency,
    )
    if (compareMoney(selected.discountAmount, selectedRegularSubtotal, bill.currency) > 0) {
      refuse('Discount exceeds the eligible regular merchandise subtotal', 400, 'DISCOUNT_EXCEEDS_REGULAR_NET')
    }
    if (!same(selected.discountAmount, sumMoney(selected.lines.map(line => line.discountAmount), bill.currency))) {
      refuse('SPLIT_MISMATCH', 409)
    }
    const liveSplitDiscount = sumMoney(
      split.parts.filter(part => !part.voided).map(part => part.discountAmount),
      bill.currency,
    )
    if (!same(liveSplitDiscount, bill.header.discountAmount)) {
      refuse('SPLIT_MISMATCH', 409)
    }
    if (compareMoney(evidence.discount ?? '0', selectedRegularSubtotal, bill.currency) > 0) {
      refuse('Discount exceeds the eligible regular merchandise subtotal', 400, 'DISCOUNT_EXCEEDS_REGULAR_NET')
    }
    if(sale.paymentMethod && !['cash','bank_transfer','credit','gift_card','card','knet'].includes(sale.paymentMethod))
      refuse('SPLIT_UNSUPPORTED_TENDER')
    if(same(evidence.total,'0')){
      if(!evidence.confirmZero||sale.payments?.length||sale.paymentMethod||!same(evidence.amountPaid,'0')||!same(evidence.creditAmount,'0'))
        refuse('SPLIT_ZERO_CONFIRMATION')
    }else if(evidence.confirmZero)refuse('SPLIT_ZERO_CONFIRMATION')
    const terminal=split.pending?.id===selected.id ?
      approvedAttempt(split.pending.pendingAttempt,key,actor,evidence.intentDigest,order.updatedAt.toISOString(),decision):null
    if(!terminal && (split.protected||sale.payments?.some(physical)||physical({method:sale.paymentMethod??''})||evidence.attemptKey))
      refuse('SPLIT_APPROVAL_REQUIRED',409)
    if(terminal){
      const terms=terminal.terms
      if(terms.operation==='later_collection'||key!==evidence.attemptKey||terms.posOpeningEntryId!==sale.posOpeningEntryId||
        terms.allocationDigest!==evidence.allocationDigest||!same(terms.total,evidence.total)||
        !same(evidence.additionalTipAmount,terms.additionalTipAmount)||!same(evidence.creditAmount,terms.creditAmount)||
        (sale.loyaltyPointsRedeemed??0)!==terms.loyaltyPointsRedeemed||sale.payments?.length!==terms.payments.length||
        terms.payments.some((leg,i)=>{
          const supplied=sale.payments?.[i]
          return !supplied||leg.method!==supplied.method||!same(supplied.amount,leg.amount)||
            (leg.giftCardId??null)!==(supplied.giftCardId??null)||
            (physical(leg)&&supplied.reference!==terminal.results[i]?.reference)
        }))refuse('SPLIT_TERMS',409)
    }
    const tip=evidence.additionalTipAmount===undefined ? evidence.tipAmount??'0' :
      addMoney(selected.tipAmount,evidence.additionalTipAmount,bill.currency)
    if((evidence.additionalTipAmount!==undefined && !same(evidence.tipAmount,selected.tipAmount))||
      !same(evidence.subtotal,selected.subtotal)||!same(evidence.discount,selected.discountAmount)||
      !same(evidence.tax,selected.taxAmount)||compareMoneyExact(tip,selected.tipAmount)<0||
      evidence.cartItems.length!==selected.lines.length) refuse('SPLIT_MISMATCH',409)
    const seen=new Set<string>()
    const ordered=evidence.cartItems.map((entry,index)=>{
      const input=sale.cartItems[index]
      const share=selected.lines.find(l=>l.restaurantOrderItemId===entry.restaurantOrderItemId)
      const i=bill.lines.findIndex(l=>l.id===entry.restaurantOrderItemId)
      const line=bill.lines[i]
      if (line && share && splitGiftFlags.get(line.id) === true &&
          (!same(entry.discount, '0') || !same(share.discountAmount, '0'))) {
        refuse('A gift card cannot carry a discount', 400, 'GIFT_LINE_DISCOUNT')
      }
      if(!share||!line||seen.has(line.id)||line.itemId!==input.itemId||(entry.restaurantBillPartLineId && entry.restaurantBillPartLineId!==share.id)||
        (entry.quantityShare ? entry.quantityShare.numerator!==share.quantityNumerator ||
          entry.quantityShare.denominator!==share.quantityDenominator : !same(String(input.quantity),share.postingQuantity))||
        (entry.taxAmount!==undefined&&!same(entry.taxAmount,share.taxAmount))||
        !same(entry.unitPrice,line.unitPrice)||!same(entry.total,share.grossAmount)||!same(entry.discount,'0')||
        JSON.stringify(normalizePerformers(input.performers))!==JSON.stringify(normalizePerformers(line.performers??undefined)))
        refuse('SPLIT_LINE_CHANGED',409)
      seen.add(line.id)
      return {fields:{...bill.accepted[i],quantity:share.postingQuantity,total:share.grossAmount,
        taxAmount:share.taxAmount,taxBreakdown:share.taxBreakdown as typeof bill.accepted[number]['taxBreakdown'],
        ...(bill.service.available ? { lineKind: 'goods' as const,
          serviceEligibleBase: share.serviceEligibleBase ?? toDbAmount('0', bill.currency) } : {}),
        restaurantBillPartId:selected.id,restaurantBillPartLineId:share.id,restaurantBranchId:order.branchId,
        restaurantOrderId:order.id,restaurantAllocatedCost:share.allocatedCost},
        taxable:subMoney(share.grossAmount,share.discountAmount,bill.currency)}
    })
    const base=subMoney(selected.subtotal,selected.discountAmount,bill.currency)
    const goodsWithTax = subMoney(selected.total, addMoney(addMoney(selected.tipAmount, selected.deliveryFee, bill.currency),
      selected.serviceAmount ?? '0', bill.currency), bill.currency)
    const exclusiveTax = subMoney(goodsWithTax, base, bill.currency)
    return {...bill,ordered,tax:{...bill.tax,exclusiveTax},part:{...selected,terminal,count:split.parts.length,
      last:split.parts.filter(p=>!p.saleId).length===1,first:split.parts.every(p=>!p.saleId),
      tip,addedTip:subMoney(tip,selected.tipAmount,bill.currency),
      remaining:unsettledSplitParts(split.parts,selected.id).map(p=>p.total)},kitchenRouting}
  }
  const {header,lines}=bill
  const same=(a:string|undefined,b:string)=>compareMoneyExact(a ?? '0',b)===0
  const expectedService=bill.service
  const submittedService=evidence.serviceAmount
  if (submittedService!==undefined && compareMoneyExact(submittedService,'0')>0 &&
      (!expectedService.available || !expectedService.eligible)) refuse('Service charge not allowed',400,'SERVICE_CHARGE_INELIGIBLE')
  if (expectedService.available && expectedService.eligible) {
    if (submittedService!==undefined && !same(submittedService,expectedService.amount)) refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
    if (evidence.serviceBase!==undefined && !same(evidence.serviceBase,expectedService.base)) refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
    if (evidence.serviceRateBps!==undefined && evidence.serviceRateBps!==expectedService.rateBps) refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
    if (evidence.servicePolicyRevision!==undefined && expectedService.policyRevision!==null && evidence.servicePolicyRevision!==String(expectedService.policyRevision)) refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
    if (evidence.serviceRemovalId!==undefined && evidence.serviceRemovalId!==(expectedService.removalId ?? undefined)) refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
  }
  if (compareMoney(evidence.discount ?? '0', bill.discountableSubtotal, bill.currency) > 0) {
    refuse('Discount exceeds the eligible regular merchandise subtotal', 400, 'DISCOUNT_EXCEEDS_REGULAR_NET')
  }
  if (!same(evidence.subtotal,header.subtotal) || !same(evidence.discount,header.discountAmount) ||
      !same(evidence.tipAmount,order.tipAmount) || !same(evidence.tax,header.taxAmount) ||
      (sale.discountType ?? null)!==order.discountType || (sale.discountReason ?? null)!==order.discountReason ||
      evidence.cartItems.length!==lines.length) refuse('Bill mismatch',409)
  if (!sale.loyaltyPointsRedeemed && !same(evidence.total,bill.settlementTotal)) {
    if (expectedService.available && expectedService.eligible && compareMoneyExact(expectedService.amount,'0')>0) {
      refuse('Service charge mismatch',409,'SERVICE_CHARGE_MISMATCH')
    }
    refuse('Bill mismatch',409)
  }
  const seen=new Set<string>()
  const ordered=evidence.cartItems.map((item,index)=>{
    const lineIndex=lines.findIndex(line=>line.id===item.restaurantOrderItemId)
    const line=lines[lineIndex]
    const input=sale.cartItems[index]
    const ids=(mods:{id:string}[])=>mods.map(row=>row.id).sort().join(',')
    if (line && bill.giftFlags[lineIndex] === true &&
        (compareMoney(item.discount ?? '0', '0', bill.currency) !== 0 ||
         compareMoney(input.discount ?? 0, '0', bill.currency) !== 0)) {
      refuse('A gift card cannot carry a discount', 400, 'GIFT_LINE_DISCOUNT')
    }
    if(!line || seen.has(line.id) || line.itemId!==input.itemId || Number(input.quantity)!==line.quantity ||
        !same(item.unitPrice,line.unitPrice) || !same(item.total,bill.totals[lineIndex]) ||
        !same(item.discount,'0') || (item.taxAmount!==undefined && !same(item.taxAmount,bill.tax.perItemTax[lineIndex].taxAmount)) ||
        (input.notes ?? null)!==line.notes || ids(input.modifiers ?? [])!==ids((line.modifiers ?? []) as {id:string}[]) ||
        JSON.stringify(normalizePerformers(input.performers))!==JSON.stringify(normalizePerformers(line.performers ?? undefined))) {
      refuse('Line mismatch',409)
    }
    seen.add(line.id)
    return { fields: bill.service.available
      ? { ...bill.accepted[lineIndex], lineKind: 'goods' as const, serviceEligibleBase: bill.service.lineBases[lineIndex] }
      : bill.accepted[lineIndex],
      taxable:subMoney(bill.totals[lineIndex],bill.shares[lineIndex],bill.currency) }
  })
  return {...bill,ordered,part:null,kitchenRouting}
}

export async function readSplit(db:TenantDb,order:Pick<Bill,'tenantId'|'branchId'|'id'|'splitMode'|'splitCurrency'|'splitAllocationDigest'>,scope?:BranchScope){
  if(!order.splitMode)return null
  const {tenantId,branchId,id}=order
  const parts=await db.select().from(restaurantBillParts).where(and(eq(restaurantBillParts.tenantId,tenantId),
    eq(restaurantBillParts.branchId,branchId),eq(restaurantBillParts.orderId,id))).orderBy(restaurantBillParts.partNo)
  if (scope) {
    for (const part of parts) requireBranchAccess(scope, part.branchId)
  }
  const lines=await db.select().from(restaurantBillPartLines).where(and(eq(restaurantBillPartLines.tenantId,tenantId),
    eq(restaurantBillPartLines.branchId,branchId),eq(restaurantBillPartLines.orderId,id))).orderBy(restaurantBillPartLines.id)
  const issued=await db.select({id:sales.id,part:sales.restaurantBillPartId,invoiceNo:sales.invoiceNo,total:sales.total,
    chargedFee:sales.deliveryFeeCharged,
    addedTip:sales.restaurantAddedTip,loyaltyReduction:sales.restaurantLoyaltyReduction,status:sales.status})
    .from(sales).where(and(eq(sales.tenantId,tenantId),eq(sales.branchId,branchId),
      eq(sales.restaurantOrderId,id),eq(sales.isReturn,false)))
  return {mode:order.splitMode,currency:order.splitCurrency,allocationDigest:order.splitAllocationDigest,
    pending:parts.find(p=>p.pendingAttemptKey),protected:parts.some(p=>p.pendingAttemptKey),parts:parts.map(p=>{
      const invoice=issued.find(i=>i.part===p.id)
      return {id:p.id,partNo:p.partNo,mode:p.mode,subtotal:p.subtotal,taxAmount:p.taxAmount,taxBreakdown:p.taxBreakdown,
        discountAmount:p.discountAmount,tipAmount:p.tipAmount,deliveryFee:p.deliveryFee,serviceAmount:p.serviceAmount,total:p.total,saleId:invoice?.id,invoiceNo:invoice?.invoiceNo,invoiceTotal:invoice?.total,addedTip:invoice?.addedTip,
        chargedFee:invoice?.chargedFee,
        loyaltyReduction:invoice?.loyaltyReduction,
        // A part whose invoice was voided is settled and void: it is history,
        // it is not unsettled and its money is not live any more.
        voided:invoice?.status==='void',
        lines:lines.filter(l=>l.partId===p.id)}
    })}
}
