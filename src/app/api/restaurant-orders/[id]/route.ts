import { deductOrderRecipes } from '@/lib/pos/split-issuance'
import {settlementContext} from '@/lib/pos/offline/settlement'
import {direct,isPrepared} from '@/lib/pos/offline/replay'
import {tableConflict, unavailable} from '@/lib/pos/restaurant-table-conflict'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canRoleHandleOrderType, canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { findOpenShiftOfCashier } from '@/lib/branches/operations'
import { AbortWrite, hashRequest } from '@/lib/idempotency'
import { amount, acceptedSettlement, unsettledSplitParts, readSplit, assertUnpaid, billCommand, lockBill, lockDiningTables, nextBillVersion, priceBill, refuse, refuseSplitDeliveryFee, releaseTable } from '@/lib/pos/restaurant-bill'
import { allocateDeliveryFee, SplitError } from '@/lib/pos/restaurant-bill-split'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { resolveSalePosProfileRules } from '@/lib/pos/profile-rules'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { recordedWithdrawals, kitchenProjection, settleKitchen, validateReason, withdraw } from '@/lib/pos/restaurant-kitchen'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requireAnyPermission, requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { loyaltyPrograms, loyaltyTiers, users, restaurantOrders, restaurantBillParts, restaurantOrderItems, kitchenOrders, restaurantTables, sales, saleItems, customers, items } from '@/lib/db/schema'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { giftFaceSeparatedSaleGlTax } from '@/lib/accounting/gift-face-tax'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import type { TenantDb } from '@/lib/db/tenant-context'
import { eq, and, asc, gt, inArray, ne, or, type SQL } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { logError } from '@/lib/ai/error-logger'
import { compareMoney, compareMoneyExact, MoneyRangeError, mulMoney, parseMoneyInput, roundMoney, subMoney, sumMoney, toDbAmount, DEFAULT_CURRENCY_CODE } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { POST as issueSale } from '@/app/api/sales/route'
import { issuePartSchema, updateRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, requireCompanyScreen, requireBranchAccess, scopeOf, visibleRow, COMPANY_SCOPE, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { BranchScopeError, HierarchyConflictError } from '@/lib/branches/errors'
import { salesInsert } from '@/lib/branches/inserts'
import { cashOfTenders, checkOpenShiftForCash, findOpenShiftOfBranch, type OpenShiftCheck } from '@/lib/pos/open-shift'
import {
  canChangeTableBillAmount,
  lockBranchTableBills,
  lockTableBillWrites,
} from '@/lib/pos/open-table-bills'
import { createFreshHoldCache, finaliseSaleLineStock, issueGiftCardsForSale, loadRecipeStockImpactItemIds, postSaleVoucherToGL, recordSaleTenders, resolveSaleCostCenter, resolveSaleStockLocation } from '@/lib/sales/sale-finalisation'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { planTenders, type TenderPlan } from '@/lib/sales/tenders'
import { collectOnLinkedInvoice, type LinkedInvoice } from '@/lib/sales/invoice-collection'
import { readSalePaymentAllocations, readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import { resolveInvoiceTip } from '@/lib/sales/invoice-tip'
import { deferIfCollecting } from '@/lib/effects/scope'
import { logActivityTx } from '@/lib/utils/activity-log'
import { hasPositiveServiceCharge, serviceChargeSaleHeader, serviceChargeSaleItemValues } from '@/lib/sales/service-charge-line'
import { splitPartServiceTerms } from '@/lib/pos/split-service'
import { deliveryFeesMatch } from '@/lib/pos/delivery/calc'
import { assertNoDeliveryAttempt } from '@/lib/pos/payment-attempts'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import { lockKitchenRouting } from '@/lib/pos/kitchen-stations'
import { deriveOrderStationProgress } from '@/lib/pos/kitchen-station-progress'
import { deliveryTermsProjection, omitInternalDeliveryEvidence } from '@/lib/pos/delivery/acceptance'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from '@/lib/pos/delivery/commitment'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { loadStaffCollectionState } from '@/lib/restaurant/customer-display/collection'

// Status workflow: open -> closed -> completed OR cancelled
const validStatusTransitions: Record<string, string[]> = {
  open: ['closed', 'cancelled'],
  closed: ['completed', 'cancelled'],
  completed: [], // Terminal state
  cancelled: [], // Terminal state
}

type StoredSplit = NonNullable<Awaited<ReturnType<typeof readSplit>>>
type StoredSplitPart = StoredSplit['parts'][number]
type VisibleSplitLine = Pick<StoredSplitPart['lines'][number],
  'id' | 'restaurantOrderItemId' | 'quantityNumerator' | 'quantityDenominator' |
  'grossAmount' | 'discountAmount' | 'taxAmount' | 'total' | 'postingQuantity' | 'serviceEligibleBase'>
type VisibleSplitPart = Omit<StoredSplitPart, 'lines' | 'saleId' | 'invoiceNo' | 'invoiceTotal' | 'addedTip' | 'loyaltyReduction' | 'voided'> &
  Partial<Pick<StoredSplitPart, 'saleId' | 'invoiceNo' | 'invoiceTotal' | 'addedTip' | 'loyaltyReduction'>> & {
    lines: VisibleSplitLine[]
    outstanding?: string
    voided?: boolean
  }
type PendingSplit = { actor: string; state: string; revision: number; terms: unknown; intentDigest: string }
export type RestaurantOrderSplitResponse = Omit<StoredSplit, 'pending' | 'parts'> & {
  canRedistribute: boolean
  pending?: PendingSplit & { canResolve: boolean; canFinish: boolean; attemptKey: string | null | undefined }
  factor?: string
  rate: string
  parts: VisibleSplitPart[]
}

// GET single restaurant order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const order = await db.query.restaurantOrders.findFirst({
        where: and(
          eq(restaurantOrders.id, id),
          eq(restaurantOrders.tenantId, session.user.tenantId),
        ),
        with: {
          table: true,
          customer: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              item: true,
            },
          },
          sale: {
            with: {
              items: true,
              payments: true,
            },
          },
        },
      })

      // Station 1.9b: an order of a branch outside the scope of the person
      // is answered like an order that does not exist.
      const visibleOrder = visibleRow(scopeOf(session), order)

      if (!visibleOrder) {
        return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      }

      // B9/R2 (HIGH-1): what the table still owes.
      //
      // The money of the invoice is read with the definition the product uses
      // everywhere (the payment rows, the payment entries, the journal
      // entries, the returns and the money of the header of an old invoice),
      // so the drawer and the invoice never disagree about the balance of a
      // table. A table that was completed on the account of a customer keeps
      // its balance here, and the cashier collects it from the drawer.
      let outstanding: string | null = null
      let invoiceTotal: string | null = null
      //
      // The invoice of the table is the one the order points at (saleId), or
      // the one the POS wrote for it (restaurantOrderId): the completion of
      // the order writes the link of the order, and it may never have run
      // (the follow-up of the POS failed), so the order can stay CLOSED with
      // an invoice that was issued and paid in part. The lookup is the one of
      // the settle (the PUT below), so the drawer and the settle always read
      // the invoice of the same table.
      let linkedSale: { id: string; total: string } | null = visibleOrder.sale && visibleOrder.sale.tenantId===session.user.tenantId && visibleOrder.sale.branchId===visibleOrder.branchId && !visibleOrder.sale.isReturn && visibleOrder.sale.status!=="void" ? visibleOrder.sale : null
      if (!linkedSale && !visibleOrder.splitMode) {
        const [invoiceOfTheOrder] = await db
          .select({ id: sales.id, total: sales.total })
          .from(sales)
          .where(and(
            eq(sales.tenantId, session.user.tenantId),
            eq(sales.restaurantOrderId, id),eq(sales.branchId,visibleOrder.branchId),eq(sales.isReturn,false),
            ne(sales.status, 'void'),
          ))
          .limit(1)
        linkedSale = invoiceOfTheOrder ?? null
      }
      if (linkedSale) {
        const currency = await getTenantCurrency(db, session.user.tenantId).catch(
          () => DEFAULT_CURRENCY_CODE,
        )
        const allocations = await withScopeElevated(
          db as unknown as ScopeElevationClient,
          async () =>
            readSalePaymentAllocations(
              { elevated: true },
              COMPANY_SCOPE,
              db,
              session.user.tenantId,
              linkedSale.id,
              currency,
            ),
        )
        invoiceTotal = moneyText(linkedSale.total, currency)
        outstanding = saleOutstanding(
          invoiceTotal,
          allocations,
          currency,
        ).outstanding
      }

      const [server]=visibleOrder.serverId?await db.select({name:users.fullName}).from(users)
        .where(and(eq(users.tenantId,session.user.tenantId),eq(users.id,visibleOrder.serverId))):[]
      const projection = await kitchenProjection(db, visibleOrder)
      const stationProgress = deriveOrderStationProgress(projection)
      const items = projection.items.map(line => ({
        ...line, item: visibleOrder.items.find(row => row.id === line.id)?.item,
      }))
      const outputMode = !requirePermission(session,'takeRestaurantOrders') && visibleOrder.branchId
        ? (await branchOutputs(db,session.user.tenantId,scopeOf(session),visibleOrder.branchId))[0]?.outputMode : undefined
      const withdrawals = outputMode && visibleOrder.branchId
        ? await recordedWithdrawals(db,session.user.tenantId,id,visibleOrder.branchId) : []
      const kitchenOrders = projection.kitchenOrders.map(batch => ({
        ...batch, withdrawals: withdrawals.filter(row => row.kitchenOrderId === batch.id),
      }))
      const allocation=visibleOrder.splitMode && !requirePermission(session,'createSales')
        ? await readSplit(db,visibleOrder) : null
      const program=allocation && visibleOrder.customer ? await db.query.loyaltyPrograms.findFirst({
        where:and(eq(loyaltyPrograms.tenantId,session.user.tenantId),eq(loyaltyPrograms.status,'active'))}) : null
      const tier=program ? await db.query.loyaltyTiers.findFirst({where:and(eq(loyaltyTiers.tenantId,session.user.tenantId),
        eq(loyaltyTiers.isActive,true),eq(loyaltyTiers.tier,visibleOrder.customer?.loyaltyTier??'bronze'))}) : null
      const pending=allocation?.pending?.pendingAttempt as PendingSplit|undefined
      const invoiceIds=allocation?.parts.flatMap(part=>part.saleId?[part.saleId]:[])??[]
      const invoices=invoiceIds.length?await db.select({id:sales.id,paidAmount:sales.paidAmount,status:sales.status,
        voidedAt:sales.voidedAt,createdAt:sales.createdAt}).from(sales).where(and(
          eq(sales.tenantId,session.user.tenantId),eq(sales.branchId,visibleOrder.branchId),
          eq(sales.restaurantOrderId,id),inArray(sales.id,invoiceIds),eq(sales.isReturn,false))):[]
      const balances=allocation&&invoices.length?await withScopeElevated(db as unknown as ScopeElevationClient,()=>
        readSalePaymentAllocationsBatch(COMPANY_SCOPE,db,session.user.tenantId,invoices,allocation.currency!)):null
      const split: RestaurantOrderSplitResponse | null = allocation && {...allocation,canRedistribute:!requirePermission(session,'manageSales'),pending:pending&&(pending.actor===session.user.id||!requirePermission(session,'manageSales'))?
        {...pending,canResolve:!requirePermission(session,'manageSales'),canFinish:pending.actor===session.user.id,
          attemptKey:allocation.pending?.pendingAttemptKey}:undefined,factor:program?.conversionFactor,rate:tier?.redeemRate??'1',parts:allocation.parts.map(part=>{
        const {lines,voided,...header}=part
        const visibleLines=lines.map(({id,restaurantOrderItemId,quantityNumerator,quantityDenominator,grossAmount,
          discountAmount,taxAmount,total,postingQuantity,serviceEligibleBase})=>({id,restaurantOrderItemId,quantityNumerator,quantityDenominator,
          grossAmount,discountAmount,taxAmount,total,postingQuantity,serviceEligibleBase}))
        const saleId=part.saleId
        if(!saleId)return {...header,lines:visibleLines}
        if (voided || invoices.some(invoice => invoice.id === saleId && invoice.status === 'void')) {
          return { ...header, lines: visibleLines, outstanding: '0', voided: true }
        }
        const currency=allocation.currency!
        const allocations=balances?.get(saleId)
        if(!allocations)refuse('SPLIT_INVOICE_CHANGED',409)
        return {...header,lines:visibleLines,outstanding:saleOutstanding(part.invoiceTotal!,allocations,currency).outstanding}
      })}
      const termsCurrency = await getTenantCurrency(db, session.user.tenantId).catch(
        () => DEFAULT_CURRENCY_CODE,
      )
      const { collection, paymentVerificationPending } = await loadStaffCollectionState(db, session, visibleOrder)
      return NextResponse.json({ ...omitInternalDeliveryEvidence(visibleOrder), ...projection, splitActor:session.user.id, split, kitchenOrders, outputMode, items, serverName:server?.name??null, outstanding, invoiceTotal, paid:!!linkedSale, saleId:linkedSale?.id??null, canOpenPos:!requirePermission(session,"createSales"), deliveryTerms: deliveryTermsProjection(visibleOrder, termsCurrency), collection, paymentVerificationPending, stationProgress })
    })
  } catch (error) {
    if(error instanceof AbortWrite)return error.response
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch restaurant order' }, { status: 500 })
  }
}

// PUT update restaurant order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36).
  let requestTenantId: string | undefined
  try {
    const binding=settlementContext(request)
    const session = binding?.session ?? await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    requestTenantId = session.user.tenantId

    // The door of the route is open to the people who take the orders of the
    // restaurant and to the people who drive the station of it: the dispatch
    // of a delivery is the work of the station, and it must not be refused
    // before the branch that reads the command is reached. Every command
    // that is NOT a dispatch asks for the permission of taking the orders
    // below, before it writes anything.
    const permError = requireAnyPermission(session, ['takeRestaurantOrders', 'manageRestaurantOrders'])
    if (permError) return permError

    // The body of the request is read once, here: the command of a dispatch is
    // known from it, and it is the only command the station of the restaurant
    // may send without taking the orders.
    const candidate = await request.clone().json().catch(() => null)
    const candidateBody = candidate && typeof candidate === 'object'
      ? candidate as Record<string, unknown>
      : null
    const dispatchCommand = !!candidateBody && (
      candidateBody.deliveryStatus !== undefined ||
      candidateBody.driverName !== undefined ||
      candidateBody.driverPhone !== undefined ||
      candidateBody.estimatedDeliveryTime !== undefined
    )
    // Every change that is not the dispatch of a delivery is the work of the
    // people who take the orders of the restaurant.
    if (!dispatchCommand) {
      const denied = requirePermission(session, 'takeRestaurantOrders')
      if (denied) return denied
    }

    const userId = binding?.userId ?? await resolveUserIdRequired(session)
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    // The order type of the order the person touches: the waiter takes the
    // orders of the tables and of the cars, and never touches a takeaway or
    // a delivery, not even one that is already there.
    //
    // The order is read on the transaction the request already holds. The
    // offline register runs inside the transaction of the company: a second
    // transaction would end that one, drop its savepoint, and the write of
    // the register would lose the rollback it is built on.
    const readStoredOrder = async (db: TenantDb) => {
      const [row] = await db.select({ orderType: restaurantOrders.orderType, branchId: restaurantOrders.branchId })
        .from(restaurantOrders)
        .where(and(eq(restaurantOrders.id, id), eq(restaurantOrders.tenantId, session.user.tenantId)))
        .limit(1)
      return row
    }
    const storedOrder = binding ? await readStoredOrder(binding.db) : await withTenant(session, readStoredOrder)
    // The scope of the branch comes before the type of the order: an order of
    // another branch is answered like an order that does not exist, and never
    // as a refusal of its type.
    if (storedOrder) {
      assertRowFoundInScope(scopeOf(session), visibleRow(scopeOf(session), storedOrder))
    }
    // The dispatch of a delivery is not a change of the order: the type of
    // the stored order (a delivery, that the waiter never takes) does not
    // refuse it. Every other command keeps the check of the type, because it
    // is the people who take the orders that change an order.
    if (!dispatchCommand && storedOrder?.orderType && !canTakeOrderType(session, storedOrder.orderType)) {
      return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
    }
    if(!binding && await isPrepared(request))return direct(request,'order.update',id)
    if(candidate && typeof candidate==='object' && 'restaurantBillPartId' in candidate){
      const denied=requirePermission(session,'createSales')
      if(denied)return denied
      if(binding)return NextResponse.json({error:'SPLIT_ONLINE_ONLY'},{status:409})
      const parsedPart=issuePartSchema.safeParse(candidate)
      if(!parsedPart.success)return NextResponse.json({error:'INVALID_SPLIT'},{status:400})
      const input=parsedPart.data
      // Project the same cart as POS. The sale transaction rechecks every field
      // under the order lock after resolving financial replay.
      const data=await withTenant(session,async db=>{
        const order=await db.query.restaurantOrders.findFirst({where:and(eq(restaurantOrders.id,id),
          eq(restaurantOrders.tenantId,session.user.tenantId)),with:{items:true}})
        if(!order||!visibleRow(scopeOf(session),order)||!order.splitMode)return null
        const allocation=await readSplit(db,order)
        const part=allocation?.parts.find(p=>p.id===input.restaurantBillPartId)
        if (!part) return null
        if (!part.saleId && order.status !== 'closed') return null
        return {restaurantOrderId:id,orderType:order.orderType,restaurantBillPartId:part.id,expectedUpdatedAt:input.expectedUpdatedAt,
          attemptKey:input.attemptKey,intentDigest:input.intentDigest,allocationDigest:input.allocationDigest,customerId:order.customerId??undefined,posOpeningEntryId:input.posOpeningEntryId,
          confirmZero:input.confirmZero,total:input.total,subtotal:part.subtotal,discount:part.discountAmount,tax:part.taxAmount,tipAmount:part.tipAmount,
          additionalTipAmount:input.additionalTipAmount,creditAmount:input.creditAmount,loyaltyPointsRedeemed:input.loyaltyPointsRedeemed,
          ...splitPartServiceTerms(order,part,part.lines,order.splitCurrency??order.serviceCurrency??'KWD'),
          payments:input.payments.length?input.payments:undefined,cartItems:part.lines.map(l=>{
            const source=order.items.find(i=>i.id===l.restaurantOrderItemId)!
            return {itemId:source.itemId,name:source.itemName,restaurantOrderItemId:source.id,restaurantBillPartLineId:l.id,
              quantityShare:{numerator:l.quantityNumerator,denominator:l.quantityDenominator},unitPrice:source.unitPrice,
              total:l.grossAmount,performers:source.performers??undefined}
          })}
      })
      if(!data)return NextResponse.json({error:'SPLIT_NOT_READY'},{status:409})
      return issueSale(new NextRequest(new URL('/api/sales',request.url),{method:'POST',headers:request.headers,body:JSON.stringify(data)}))
    }
    const parsed = await validateBody(request, updateRestaurantOrderSchema, { keepNulls: true })
    if (!parsed.success) return parsed.response
    const { status, tipAmount, cancellationReason, expectedUpdatedAt,
      deliveryStatus, deliveryAddress, deliveryPhone, deliveryNotes,
      driverName, driverPhone, estimatedDeliveryTime, deliveryFee,
      skipSaleCreation, saleId: providedSaleId, payments: bodyPayments } = parsed.data

    const key = request.headers.get('Idempotency-Key')
    const legacy = !key && !expectedUpdatedAt && status === 'completed' && skipSaleCreation === true && !!providedSaleId
    if (legacy && Object.keys(parsed.data).some(field => !['status','skipSaleCreation','saleId','tipAmount'].includes(field))) {
      return NextResponse.json({error:'Invalid legacy completion'}, {status:400})
    }
    if (!legacy && (!key || !expectedUpdatedAt)) return NextResponse.json({error:'Key and version required'},{status:400})
    if (!legacy && status && Object.keys(parsed.data).some(field =>
      !['expectedUpdatedAt','status','skipSaleCreation','saleId','payments','cancellationReason'].includes(field))) {
      return NextResponse.json({error:'Unexpected financial fields'}, {status:400})
    }
    if (status === 'completed' && !skipSaleCreation) {
      const denied = requirePermission(session,'createSales')
      if (denied) return denied
    }
    // The cancellation of an order is the work of the station of the
    // restaurant: the cashier takes the orders of the restaurant, closes
    // them, and cancels one while nothing was sent to the kitchen. Once the
    // kitchen got the order, only the station of the restaurant may cancel
    // it. The close and the tip stay with the people who take the orders.
    //
    // What was sent is read from the rows of the order, so the decision is
    // made inside the transaction that writes the cancellation (round 9):
    // the permission of the station is asked here, and the sent items are
    // read there, under the same locks as the write.
    let mayManageOrders = true
    if (status === 'cancelled') {
      const denied = requirePermission(session,'manageRestaurantOrders')
      if (denied) {
        // The permissions of the company are not known yet: that is not a
        // refusal of the order, it is answered as it is.
        if (denied.status === 503) return denied
        mayManageOrders = false
      }
    }
    const changes = parsed.data
    // The command of a dispatch is the only one the station of the restaurant
    // may send without taking the orders: it writes the delivery, not the
    // order. Every other command asks again for the permission of taking the
    // orders, here, where the body of the request is known.
    const dispatch = !!(deliveryStatus || driverName !== undefined || driverPhone !== undefined || estimatedDeliveryTime !== undefined)
    if (!dispatch) {
      const denied = requirePermission(session, 'takeRestaurantOrders')
      if (denied) return denied
    }
    // The order type the role of the person may not take: the waiter takes
    // the orders of the tables and of the cars, never a takeaway or a
    // delivery.
    if (!dispatch && changes.orderType !== undefined && !canTakeOrderType(session, changes.orderType)) {
      return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
    }
    if (dispatch) {
      // The dispatch of a delivery is the work of the station of the
      // restaurant. It keeps the permission it had before this route was
      // opened to the cashier: the cashier collects the money of the counter,
      // and never dispatches the driver.
      const denied = requirePermission(session, 'manageRestaurantOrders')
      if (denied) return denied
      // The dispatch keeps the order type policy of the restaurant as well:
      // the station of the restaurant drives a delivery, and the waiter takes
      // the tables and the cars and never a delivery.
      if (!canRoleHandleOrderType(session, 'delivery')) {
        return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
      }
      const hasDriverDetails = driverName !== undefined || driverPhone !== undefined || estimatedDeliveryTime !== undefined
      if ((!deliveryStatus && !hasDriverDetails) || !expectedUpdatedAt || Object.keys(changes).some(field =>
        !['deliveryStatus','driverName','driverPhone','estimatedDeliveryTime','expectedUpdatedAt'].includes(field))
        || (estimatedDeliveryTime != null && !Number.isFinite(Date.parse(estimatedDeliveryTime)))) {
        return NextResponse.json({error:'Invalid dispatch command'},{status:400})
      }
      const tenantId=session.user.tenantId
      return await billCommand(request,session,userId,'restaurant.delivery',{id},changes,async (db,scope)=>{
        const [preview]=await db.select({branchId:restaurantOrders.branchId,orderType:restaurantOrders.orderType})
          .from(restaurantOrders).where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,id))).limit(1)
        if(!preview)refuse('Restaurant order not found',404)
        assertRowFoundInScope(scope,preview)
        requireBranchAccess(scope,preview.branchId)
        // Station 5.10 (slot 2b): the dispatch lock is taken before the order row.
        const policyLock=preview.orderType==='delivery'?await lockDeliveryPolicy(db,tenantId,preview.branchId,'share'):null
        if(policyLock&&!policyLock.branchFound)refuse('Restaurant order not found',404)
        const order=await lockBill(db,tenantId,scope,id,expectedUpdatedAt)
        const next: Record<string,string[]>={pending:['dispatched'],dispatched:['in_transit'],in_transit:['failed','delivered']}
        const currentDeliveryStatus=order.deliveryStatus??'pending'
        if (order.orderType!=='delivery'||order.status==='cancelled') {
          refuse('Invalid delivery transition',409)
        }
        if (deliveryStatus !== undefined) {
          if (!next[currentDeliveryStatus]?.includes(deliveryStatus)) {
            refuse('Invalid delivery transition',409)
          }
        } else if (!['pending','dispatched','in_transit'].includes(currentDeliveryStatus)) {
          refuse('Invalid delivery transition',409)
        }
        // Dispatch is not a first commitment: the delivery terms must already
        // be accepted or established historically (spec AC-022, AC-058).
        if (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified') {
          refuse('Delivery not confirmed', 409, 'DELIVERY_NOT_CONFIRMED')
        }
        const [saved]=await db.update(restaurantOrders).set({
          deliveryStatus,driverName,driverPhone,updatedAt:nextBillVersion,
          estimatedDeliveryTime:estimatedDeliveryTime != null ? new Date(estimatedDeliveryTime) : estimatedDeliveryTime,
          actualDeliveryTime:deliveryStatus==='delivered'?new Date():undefined
        }).where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,id))).returning()
        logAndBroadcast(tenantId,'restaurant-order','updated',id,{branchIds:[order.branchId]})
        if (deliveryStatus === 'dispatched' || deliveryStatus === 'delivered') {
          deferIfCollecting(() => {
            if (deliveryStatus === 'dispatched') {
              void triggerNotification(tenantId, 'delivery_dispatched', {tenantId, customerId: saved.customerId})
            } else if (deliveryStatus === 'delivered') {
              void triggerNotification(tenantId, 'delivery_delivered', {tenantId, customerId: saved.customerId})
            }
          })
        }
        return {branchId:order.branchId,result:omitInternalDeliveryEvidence(saved)}
      })
    }
    if (!status && (changes.orderType !== undefined || changes.tableId !== undefined ||
      changes.customerId !== undefined || changes.discountType !== undefined || changes.discountValue !== undefined ||
      tipAmount !== undefined || deliveryFee !== undefined || deliveryAddress !== undefined ||
      deliveryPhone !== undefined || deliveryNotes !== undefined)) {
      if (!expectedUpdatedAt) return NextResponse.json({ error: 'Version required' }, { status: 400 })
      const tenantId = session.user.tenantId
      return await billCommand(request, session, userId, 'restaurant.header', { id }, changes, async (db, scope) => {
        const where = and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, id))
        const [preview] = await db.select({ branchId: restaurantOrders.branchId }).from(restaurantOrders).where(where)
        assertRowFoundInScope(scope, preview)
        requireBranchAccess(scope, preview.branchId)
        const shift = await lockTableBillWrites(db, tenantId, preview.branchId)
        if (!canChangeTableBillAmount(shift)) throw new Error('SHIFT_NOT_OPEN')
        // Station 5.10 (slot 2b): a header write that may classify a delivery
        // takes the branch delivery policy lock FOR SHARE after the shift and
        // the branch-bills lock and before the order row (slot 4).
        const policyLock = await lockDeliveryPolicy(db, tenantId, preview.branchId, 'share')
        if (!policyLock.branchFound) refuse('Restaurant order not found', 404)
        const order = await lockBill(db, tenantId, scope, id, expectedUpdatedAt)
        const orderType = changes.orderType ?? order.orderType
        // POS delivery details and fee changes share the header command.
        if (order.splitMode && deliveryFee !== undefined) {
          const denied = requirePermission(session, 'createSales')
          if (denied) throw new AbortWrite(denied)
          if (order.orderType !== 'delivery' || !['open', 'closed'].includes(order.status) ||
            Object.keys(changes).some(field => ![
              'expectedUpdatedAt', 'deliveryFee', 'deliveryAddress', 'deliveryPhone', 'deliveryNotes',
            ].includes(field))) refuseSplitDeliveryFee(request)
          if (order.deliveryPolicyState === 'accepted' || order.deliveryPolicyState === 'draft' ||
              order.deliveryPolicyState === 'unclassified') refuseSplitDeliveryFee(request)
          const split = await readSplit(db, order, scope)
          if (!split?.currency || split.protected) refuseSplitDeliveryFee(request)
          const issued = split.parts.filter(part => part.saleId)
          if ((issued.length || policyLock.policy?.isActive) && (
            (deliveryAddress !== undefined && deliveryAddress !== order.deliveryAddress) ||
            (deliveryPhone !== undefined && deliveryPhone !== order.deliveryPhone) ||
            (deliveryNotes !== undefined && deliveryNotes !== order.deliveryNotes)
          )) refuseSplitDeliveryFee(request)
          // A part whose invoice was voided is history: its money is not live
          // any more, because the part that replaced it carries it. The fee of
          // the delivery is counted once, so only the live parts keep their
          // fee and the rest of the fee is shared by the parts that are not
          // settled yet.
          const live = issued.filter(part => !part.voided)
          if (issued.length || order.status === 'closed') {
            const managerDenied = requirePermission(session, 'manageSales')
            if (managerDenied?.status === 403) refuse('SPLIT_MANAGER_REQUIRED', 403, 'SPLIT_MANAGER_REQUIRED')
            if (managerDenied) throw new AbortWrite(managerDenied)
          }
          const unpaid = unsettledSplitParts(split.parts)
          if (!unpaid.length) refuseSplitDeliveryFee(request)
          const currency = await getTenantCurrency(db, tenantId)
          if (currency !== split.currency) refuseSplitDeliveryFee(request)
          const fee = amount(deliveryFee, currency)
          let digest = order.splitAllocationDigest
          if (compareMoneyExact(fee, order.deliveryFee ?? '0') !== 0) {
            let allocations: ReturnType<typeof allocateDeliveryFee>
            try {
              allocations = allocateDeliveryFee(currency, fee, live, unpaid, split.mode === 'equal')
            } catch (error) {
              if (error instanceof SplitError || error instanceof MoneyRangeError) refuseSplitDeliveryFee(request)
              throw error
            }
            for (const [i, part] of unpaid.entries()) {
              await db.update(restaurantBillParts).set(allocations[i]).where(and(
                eq(restaurantBillParts.tenantId, tenantId), eq(restaurantBillParts.branchId, order.branchId),
                eq(restaurantBillParts.orderId, id), eq(restaurantBillParts.id, part.id),
              ))
            }
            digest = hashRequest('restaurant.split.deliveryFee', { tenantId, id }, {
              previousDigest: digest, expectedUpdatedAt, fee, allocations,
            })
            await logActivityTx(db, {
              tenantId, userId, action: 'update', entityType: 'restaurant_order',
              entityId: id, entityName: order.orderNo,
              description: 'Updated delivery fee on a split restaurant order.',
              metadata: { branchId: order.branchId, previousDeliveryFee: order.deliveryFee, deliveryFee: fee },
            })
          }
          const current = await kitchenProjection(db, order, true, true, true)
          const [saved] = await db.update(restaurantOrders).set({
            deliveryFee: fee, deliveryAddress, deliveryPhone, deliveryNotes,
            splitAllocationDigest: digest, updatedAt: nextBillVersion,
          }).where(and(where, eq(restaurantOrders.branchId, order.branchId))).returning()
          deferIfCollecting(() => logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, { branchIds: [saved.branchId] }))
          return { branchId: saved.branchId, result: { ...current, ...omitInternalDeliveryEvidence(saved), deliveryTerms: deliveryTermsProjection(saved, currency) } }
        }
        const reassign = order.status === 'closed' && order.orderType === 'dine_in' &&
          !order.tableId && !!changes.tableId && (changes.orderType ?? order.orderType) === 'dine_in' &&
          Object.keys(changes).every(k => ['expectedUpdatedAt','orderType','tableId'].includes(k))
        if (order.status !== 'open' && !reassign) refuse('Order is not open', 409)
        await assertUnpaid(db, order)
        const current = await kitchenProjection(db, order, true, true, true)
        const tableId = changes.tableId === undefined ? (orderType === 'dine_in' ? order.tableId : null) : changes.tableId
        if (!reassign && current.hasSent && (orderType !== order.orderType || tableId !== order.tableId)) refuse('Already sent', 409)
        if (tableId && orderType !== 'dine_in') refuse('Invalid table assignment')
        let serverId = order.serverId
        if (tableId !== order.tableId) {
          requireCompanyScreen(scope)
          const tables = await lockDiningTables(db, tenantId, [order.tableId, tableId].filter((v): v is string => !!v))
          if (tableId) {
            const table = tables.find(row => row.id === tableId)
            if (!table?.isActive || table.currentOrderId || !['available','reserved'].includes(table.status) ||
                !current.items.length) unavailable()
            serverId ??= table.serverId
            if (serverId && !(await checkStaffAllowedInBranch(db, tenantId, order.branchId, [serverId])).ok) refuse('Invalid server')
            await db.update(restaurantTables).set({ currentOrderId: id, status: 'occupied', occupiedAt: new Date() })
              .where(and(eq(restaurantTables.tenantId, tenantId), eq(restaurantTables.id, tableId)))
            logAndBroadcast(tenantId, 'table', 'updated', tableId)
          }
          await releaseTable(db, order)
        }
        const currency = await getTenantCurrency(db, tenantId)
        if (reassign) {
          const [saved] = await db.update(restaurantOrders).set({tableId,serverId,updatedAt:nextBillVersion})
            .where(where).returning()
          logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, {branchIds:[saved.branchId]})
          return {branchId:saved.branchId,result:{...current,...omitInternalDeliveryEvidence(saved),deliveryTerms:deliveryTermsProjection(saved,currency)}}
        }
        // Station 5.10: explicit classification and rollout protections of the
        // delivery state. A governed delivery starts as a draft and takes its
        // fee only from transactional acceptance; an accepted fee is immutable
        // through the header; a manual order keeps its explicit manual charge.
        const stayingDelivery = order.orderType === 'delivery' && orderType === 'delivery'
        const becomingDelivery = order.orderType !== 'delivery' && orderType === 'delivery'
        const leavingDelivery = order.orderType === 'delivery' && orderType !== 'delivery'
        if ((becomingDelivery || leavingDelivery) &&
            ((leavingDelivery && order.deliveryPolicyState === null) || order.deliveryPolicyState === 'historical' ||
             order.deliveryDraftConfirmation != null)) refuse('Order changed', 409, 'CONFLICT')
        if (stayingDelivery && deliveryFee !== undefined) {
          if (order.deliveryPolicyState === 'accepted') {
            const submittedFee = amount(deliveryFee, currency)
            if (!deliveryFeesMatch(submittedFee, order.deliveryFee, currency)) {
              throw new AbortWrite(NextResponse.json({
                error: 'Delivery fee mismatch',
                code: 'DELIVERY_FEE_MISMATCH',
              }, { status: 409 }))
            }
          } else if (order.deliveryPolicyState === 'draft' ||
            (order.deliveryPolicyState === 'unclassified' && policyLock.policy?.isActive)) {
            throw new AbortWrite(NextResponse.json({
              error: 'Delivery fee mismatch',
              code: 'DELIVERY_FEE_MISMATCH',
            }, { status: 409 }))
          }
        }
        // Station 5.10: a new destination on an accepted delivery needs a fresh
        // decision; the stored charge and decision revision stay untouched.
        const trimField = (value: string | null | undefined): string | null => {
          if (typeof value !== 'string') return null
          const trimmed = value.trim()
          return trimmed.length > 0 ? trimmed : null
        }
        const nextAddress = orderType === 'delivery'
          ? (deliveryAddress === undefined ? order.deliveryAddress : deliveryAddress)
          : null
        const nextPhone = orderType === 'delivery'
          ? (deliveryPhone === undefined ? order.deliveryPhone : deliveryPhone)
          : null
        const nextNotes = orderType === 'delivery'
          ? (deliveryNotes === undefined ? order.deliveryNotes : deliveryNotes)
          : null
        const destinationChanged = stayingDelivery && (
          trimField(nextAddress) !== trimField(order.deliveryAddress) ||
          trimField(nextPhone) !== trimField(order.deliveryPhone) ||
          trimField(nextNotes) !== trimField(order.deliveryNotes)
        )
        const established = stayingDelivery && order.deliveryPolicyState !== 'draft' &&
          order.deliveryPolicyState !== 'unclassified'
        if (established && destinationChanged) {
          await commitDeliveryGuard(db, {
            tenantId,
            actorUserId: userId,
            order,
            policy: deliveryDecisionPolicyFromLock(policyLock),
            mode: 'mutation',
            fresh: true,
            destination: {
              areaId: order.deliveryAreaId,
              areaName: order.deliveryAreaId ? null : order.deliveryAreaName,
              address: nextAddress,
              phone: nextPhone,
              notes: nextNotes,
            },
            manualFee: order.deliveryFee ?? null,
            now: new Date(),
          })
        }
        let policyClassification: {
          deliveryPolicyState: 'draft' | 'manual' | 'unclassified'
          deliveryFee: string | null
          deliveryAcceptedAt: Date | null
          deliveryDecisionRevision?: number
        } | null = null
        if (becomingDelivery) {
          const governed = policyLock.policy?.isActive === true
          if (governed) {
            if (deliveryFee !== undefined) {
              throw new AbortWrite(NextResponse.json({
                error: 'Delivery fee mismatch',
                code: 'DELIVERY_FEE_MISMATCH',
              }, { status: 409 }))
            }
            policyClassification = {
              deliveryPolicyState: 'draft',
              deliveryFee: null,
              deliveryAcceptedAt: null,
            }
          } else {
            policyClassification = {
              deliveryPolicyState: 'manual',
              deliveryFee: deliveryFee === undefined ? '0' : amount(deliveryFee, currency),
              deliveryAcceptedAt: new Date(),
              deliveryDecisionRevision: order.deliveryDecisionRevision + 1,
            }
          }
        } else if (leavingDelivery) {
          const keepsDecisionRevision = order.deliveryDecisionRevision > 0
          policyClassification = {
            deliveryPolicyState: keepsDecisionRevision ? 'draft' : 'unclassified',
            deliveryFee: keepsDecisionRevision ? null : '0',
            deliveryAcceptedAt: null,
            deliveryDecisionRevision: order.deliveryDecisionRevision,
          }
        }
        const deliveryStateFields = policyClassification
          ? {
              deliveryPolicyState: policyClassification.deliveryPolicyState,
              deliveryAcceptedAt: policyClassification.deliveryAcceptedAt,
              ...(policyClassification.deliveryDecisionRevision !== undefined
                ? { deliveryDecisionRevision: policyClassification.deliveryDecisionRevision }
                : {}),
              deliveryAreaId: null,
              deliveryAreaName: null,
              deliveryPolicyRevision: null,
              deliveryEligibleAmount: null,
              deliveryBaseFee: null,
              deliveryMinimumOrder: null,
              deliveryFreeFrom: null,
              deliveryOrdinaryFee: null,
              deliveryDecision: null,
              deliveryDraftConfirmation: null,
            }
          : {}
        const patch = {
          orderType, tableId, serverId,
          customerId: changes.customerId === undefined ? order.customerId : changes.customerId,
          tipAmount: tipAmount === undefined ? order.tipAmount : amount(tipAmount, currency),
          discountType: changes.discountType === undefined ? order.discountType : changes.discountType,
          discountValue: changes.discountType === null ? null : changes.discountValue ?? order.discountValue,
          discountReason: changes.discountType === null ? null : changes.discountReason ?? order.discountReason,
          deliveryAddress: orderType === 'delivery' ? (deliveryAddress === undefined ? order.deliveryAddress : deliveryAddress) : null,
          deliveryPhone: orderType === 'delivery' ? (deliveryPhone === undefined ? order.deliveryPhone : deliveryPhone) : null,
          deliveryNotes: orderType === 'delivery' ? (deliveryNotes === undefined ? order.deliveryNotes : deliveryNotes) : null,
          deliveryFee: policyClassification
            ? policyClassification.deliveryFee
            : orderType !== 'delivery'
              ? (order.deliveryPolicyState === 'draft' ? null : '0')
              : deliveryFee === undefined
                ? order.deliveryFee
                : amount(deliveryFee, currency),
        }
        if (patch.discountType && (!patch.discountValue || !patch.discountReason)) refuse('Discount reason required')
        const profile = await resolveSalePosProfileRules(db, { tenantId, userId, scope, branchId: order.branchId })
        const proposed = { ...order, ...patch }
        const { header, eligibleAmount } = await priceBill(db, proposed, profile, {
          linkingCustomer: patch.customerId !== order.customerId,
        })
        if (established && (changes.discountType !== undefined || changes.discountValue !== undefined) &&
            compareMoneyExact(eligibleAmount, (await priceBill(db, order)).eligibleAmount) > 0) {
          await commitDeliveryGuard(db, {
            tenantId, actorUserId: userId, order: proposed, mode: 'mutation', fresh: true,
            policy: deliveryDecisionPolicyFromLock(policyLock),
          })
        }
        const [saved] = await db.update(restaurantOrders).set({ ...patch, ...deliveryStateFields, ...header, updatedAt: nextBillVersion })
          .where(where).returning()
        logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, { branchIds: [saved.branchId] })
        return { branchId: saved.branchId, result: { ...current, ...omitInternalDeliveryEvidence(saved), deliveryTerms: deliveryTermsProjection(saved, currency) } }
      })
    }

    const execute = async (db: TenantDb) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the tip is checked against it.
      let tipAmountText: string | undefined
      if (tipAmount !== undefined) {
        const parsed = parseMoneyInput(toAmountText(tipAmount), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Tip amount is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
        tipAmountText = parsed.value
      }

      // B9: the tenders the cashier chose in the Orders drawer. A settle that
      // names NO list at all is the cash the POS would have taken for the whole
      // bill. A settle that names an EMPTY list takes no money: that is the bill
      // of zero, which completes with its stock moves and no payment row.
      const requestedTenders = Array.isArray(bodyPayments)
        ? bodyPayments.map((tender) => ({
            method: tender.method,
            amount: tender.amount,
            reference: tender.reference ?? undefined,
          }))
        : null
      // B9: the amount of a tender is money, so it has to fit the decimals of
      // the currency of the company exactly like every amount of the POS. An
      // amount with more decimals than the currency has is refused instead of
      // being rounded away (FR-017).
      if (requestedTenders) {
        for (const [index, tender] of requestedTenders.entries()) {
          const parsedAmount = parseMoneyInput(toAmountText(tender.amount), currency)
          if (!parsedAmount.ok) {
            return NextResponse.json(
              {
                error: `Payment ${index + 1} amount is not valid for ${currency}: ${parsedAmount.reason}`,
                code: 'AMOUNT_PRECISION',
              },
              { status: 400 },
            )
          }
        }
      }
      // Owner decision A: only the cash of the invoice needs the open shift of
      // the cashier. A bill settled on a card or on KNET alone takes no money
      // out of a drawer.
      const completionHasCashTender = requestedTenders
        ? compareMoney(cashOfTenders(requestedTenders, currency), '0', currency) > 0
        : true

      const result = await db.transaction(async (tx) => {
        // ── The shift of this invoice, then the branch, then the order ───────
        // A completion that invoices the order writes a CASH payment row: that
        // money has to land in the drawer of the open shift of the cashier.
        //
        // The locks of this write are always taken in the same order, whatever
        // the tenders are: the row of the shift, then the branch lock of the
        // open table bills (B8), then the row of the order. The POS sale locks
        // the shift first as well, so the two paths cannot deadlock on the same
        // order and the same shift.
        //
        // The branch of the order is read without a lock here: this read locks
        // nothing, and the branch of the locked row is checked against it
        // below.
        let invoiceShiftCheck: OpenShiftCheck | null = null
        let actorOpeningId: string | null = null
        let previewBranchId: string | null = null
        let deliveryPolicyLock: Awaited<ReturnType<typeof lockDeliveryPolicy>> | null = null
        let routingState: { enabled: boolean; revision: number } | undefined
        // The shift a settle that takes no cash still belongs to. It is read
        // (and locked FOR SHARE) HERE, before the order is locked.
        let reservedShiftId: string | null = null
        {
          const [orderPreview] = await tx
            .select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType })
            .from(restaurantOrders)
            .where(and(
              eq(restaurantOrders.id, id),
              eq(restaurantOrders.tenantId, session.user.tenantId),
            ))
            .limit(1)
          if (orderPreview) {
            previewBranchId = orderPreview.branchId
            if (status === 'cancelled') actorOpeningId = (await findOpenShiftOfCashier(tx as unknown as TenantDb,
              session.user.tenantId,userId,orderPreview.branchId,'share'))?.id ?? null
            // Bound completion already holds its opening and the branch advisory.
            // Looking up more shifts here can deadlock a second register.
            if (!binding && status === 'completed') {
              invoiceShiftCheck = await checkOpenShiftForCash({
                db: tx,
                tenantId: session.user.tenantId,
                branchId: orderPreview.branchId,
                userId,
                hasCashTender: completionHasCashTender,
              })
              if (!completionHasCashTender) {
                // B9: the rule of the cash locks no shift when the bill takes
                // no cash, so the open shift of the cashier is read and locked
                // here, before the order is locked. Looking it up after the
                // lock of the order is what let a card settle and a POS sale
                // wait for each other.
                const openShift = await findOpenShiftOfBranch(tx, session.user.tenantId, {
                  branchId: orderPreview.branchId,
                  userId,
                })
                reservedShiftId = openShift?.id ?? null
              }
            }
            // B8: this write can take the order out of the set of the open
            // table bills of its branch (a completion, a cancellation) or link
            // an invoice to it. The close of a shift reads that set under this
            // lock, so it can never decide on a list that is already stale.
            //
            // Fix round 4: the row of the shift is locked BEFORE the branch
            // lock, the order every writer of these rows uses. The close of a
            // shift locks its row FOR UPDATE, so a write that changes the
            // amount of a bill and the close of the shift are serialized on
            // that row.
            const writeLock = binding ? null : await lockTableBillWrites(
              tx,
              session.user.tenantId,
              previewBranchId,
            )
            // Station 5.10 (slot 2b): a delivery commitment takes the branch
            // delivery policy lock after the shift and branch-bills locks and
            // before the order row (slot 4).
            if (orderPreview.orderType === 'delivery') {
              deliveryPolicyLock = await lockDeliveryPolicy(
                tx,
                session.user.tenantId,
                previewBranchId,
                'share',
              )
              if (!deliveryPolicyLock.branchFound) refuse('Restaurant order not found', 404)
            }
            // Station 5.5 (slot 3a): cancellation and unbound completion read
            // kitchen routing after the routing advisory lock and before the
            // order row (slot 4); cancellation then withdraws kitchen children.
            if ((status === 'cancelled' || (status === 'completed' && !binding)) && visibleRow(scopeOf(session), orderPreview)) {
              const routingStates = await lockKitchenRouting(tx as unknown as TenantDb, session.user.tenantId, scopeOf(session), [previewBranchId], 'shared')
              routingState = routingStates.get(previewBranchId.toLowerCase())
            }
            // The money of a table belongs to the drawer of the shift that is
            // open: the amount of a bill that is still open may only change
            // while a shift of the branch is open. A completion or a
            // cancellation takes the bill out of the set, so it changes no
            // amount of a bill that is still open.
            const changesOpenBillAmount =
              tipAmountText !== undefined &&
              status !== 'completed' &&
              status !== 'cancelled'
            if (changesOpenBillAmount && (!writeLock || !canChangeTableBillAmount(writeLock))) {
              throw new Error('SHIFT_NOT_OPEN')
            }
          }
        }

        // Lock and get current order (WSR-012: the tenant is filtered explicitly)
        let [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the restaurant order.
        assertRowFoundInScope(scopeOf(session), currentOrder)
        if(currentOrder.pendingOfflineActionId)refuse('PAYMENT_VERIFICATION_PENDING',409)
        await assertNoDeliveryAttempt(tx as unknown as TenantDb, currentOrder)
        if (currentOrder.splitMode && (status !== 'closed' || currentOrder.status!=='open' ||
          Object.keys(changes).some(k=>!['status','expectedUpdatedAt'].includes(k)) ||
          (await readSplit(tx as unknown as TenantDb,currentOrder))?.protected)) refuse('SPLIT_ALLOCATION_ACTIVE', 409)

        if ((status === 'closed' || status === 'completed') && currentOrder.orderType === 'dine_in' && !currentOrder.tableId) {
          throw new Error('TABLE_REQUIRED')
        }
        // Optimistic locking check
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentOrder.updatedAt ? new Date(currentOrder.updatedAt).getTime() : 0
          if (serverUpdatedAt !== clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // Station 1.8: the branch of this order.
        //
        // The order row is locked FOR UPDATE, so the stamp it carries is
        // the stamp of the site the order was taken at. The invoice of the
        // order and the stock movements of its recipes carry that branch.
        const orderBranchId = currentOrder.branchId

        // The shift and the branch lock were taken against the branch the
        // order carried before the lock. The branch of an order is stamped
        // when the order is taken and never changes, so a locked row that
        // carries another branch is a state this write does not support: it is
        // refused instead of locking a second shift and a second branch out of
        // the order every writer uses.
        if (previewBranchId && previewBranchId !== orderBranchId) {
          throw new Error('ORDER_BRANCH_CHANGED')
        }
        if ((status === 'cancelled' || (status === 'completed' && !binding)) && (!routingState || !previewBranchId)) {
          throw new Error('ORDER_BRANCH_CHANGED')
        }

        // Station 5.10: closing or completing a delivery draft is a first
        // commitment. The current policy and server instant decide it; an
        // accepted order keeps its stored terms without a new decision.
        if ((status === 'closed' || status === 'completed') &&
          currentOrder.orderType === 'delivery') {
          const guarded = await commitDeliveryGuard(tx as unknown as TenantDb, {
            tenantId: session.user.tenantId,
            actorUserId: userId,
            order: currentOrder,
            policy: deliveryDecisionPolicyFromLock(deliveryPolicyLock),
            mode: 'commit',
            now: new Date(),
          })
          if (guarded.committed) currentOrder = guarded.order
        }

        // B9/R2 (HIGH-1): the invoice of the table, when it has one.
        //
        // The table may be invoiced by a sale the POS wrote (the sale carries
        // the id of the order) or by a sale the order points at (the sale the
        // POS paid before it completed the order). The money that is still
        // owed on that invoice is collected from the drawer, even when the
        // order is ALREADY completed: a table that was put on the account of
        // a customer is completed with an invoice that is not paid.
        const linkedInvoiceConditions: SQL[] = [
          eq(sales.tenantId, session.user.tenantId),
          eq(sales.isReturn, false),
          ne(sales.status, 'void'),
        ]
        const linkedInvoiceLinks: SQL[] = [eq(sales.restaurantOrderId, id)]
        if (currentOrder.saleId) linkedInvoiceLinks.push(eq(sales.id, currentOrder.saleId))
        const linkedInvoiceLink = or(...linkedInvoiceLinks)
        if (linkedInvoiceLink) linkedInvoiceConditions.push(linkedInvoiceLink)
        const [existingOrderSale] = await tx
          .select({
            id: sales.id,
            invoiceNo: sales.invoiceNo,
            total: sales.total,
            paidAmount: sales.paidAmount,
            status: sales.status,
            customerId: sales.customerId,
            costCenterId: sales.costCenterId,
            branchId: sales.branchId,
          })
          .from(sales)
          .where(and(...linkedInvoiceConditions))
          .limit(1)

        // B9/R2 (HIGH-1) and fix round 3 (HIGH-4): the collection of the
        // balance of an invoice is a write of money, and it asks for the very
        // permission the collection of an invoice asks for (createSales),
        // BEFORE any money is written. A role that runs the kitchen of the
        // restaurant may not collect the money of a table.
        const collectTheBalanceOfTheInvoice = async (
          invoice: LinkedInvoice | null,
          options?: { refuseTenderWhenNothingIsOwed?: boolean },
        ): Promise<void> => {
          if (!invoice) return
          if (requirePermission(session, 'createSales')) {
            throw new Error('COLLECTION_PERMISSION_REQUIRED')
          }
          await collectOnLinkedInvoice({
            tx,
            tenantId: session.user.tenantId,
            userId,
            currency,
            invoice: {
              id: invoice.id,
              invoiceNo: invoice.invoiceNo,
              total: moneyText(invoice.total, currency),
              paidAmount: invoice.paidAmount === null ? null : String(invoice.paidAmount),
              customerId: invoice.customerId,
              costCenterId: invoice.costCenterId,
              branchId: invoice.branchId ?? orderBranchId,
            },
            tenders: requestedTenders,
            shiftCheck: invoiceShiftCheck,
            shiftId: invoiceShiftCheck?.ok ? invoiceShiftCheck.shiftId : reservedShiftId,
            scope: scopeOf(session),
            refuseTenderWhenNothingIsOwed: options?.refuseTenderWhenNothingIsOwed ?? false,
          })
        }

        // ── The sale that invoices the order (station 1.10, R3) ──────────────────
        // The POS pays the sale and completes the order afterwards. The order takes
        // its amounts from that sale, with the delivery fee kept separate.
        /** The amounts of a sale: the totals of the order it invoices, and the
         * tip the invoice itself records. */
        type SaleTotals = {
          id: string
          invoiceNo: string
          subtotal: string
          taxAmount: string
          orderTotal: string
          /** The tip the invoice records: null when the invoice records no tip. */
          tipAmount: string | null
          isReturn: boolean
          status: string
        }

        const saleTotalsOf = async (saleId: string): Promise<SaleTotals | null> => {
          const [row] = await tx
            .select({
              id: sales.id,
              invoiceNo: sales.invoiceNo,
              subtotal: sales.subtotal,
              taxAmount: sales.taxAmount,
              total: sales.total,
              deliveryFeeCharged: sales.deliveryFeeCharged,
              tipAmount: sales.tipAmount,
              isReturn: sales.isReturn,
              status: sales.status,
            })
            .from(sales)
            .where(and(
              eq(sales.id, saleId),
              eq(sales.tenantId, session.user.tenantId),
              eq(sales.isReturn, false),
            ))
            .limit(1)
          if (!row) return null
          const deliveryFee = includedDeliveryFee(row)
          const orderTotal = subMoney(row.total, deliveryFee, currency)
          return { ...row, orderTotal: compareMoney(orderTotal, '0', currency) < 0 ? '0' : orderTotal }
        }

        // The invoice whose totals are written on this order, when there is one. The
        // invoice that wins is the one of the last branch that wrote the totals.
        let tipInvoice: SaleTotals | null = null

        /**
         * The tip of the order, and the case of a tip that cannot be verified.
         *
         * The tip of the order is the tip of its invoice, and the tip of an invoice
         * is the tip the invoice records in its own column. The tip the order carries
         * is never read on its own: an order that was invoiced before the invoice
         * recorded its tip keeps a tip of its own that the invoice knows nothing
         * about.
         *
         * An invoice that records no tip is reported for reconciliation: no tip is
         * written, and a person decides what the tip of the invoice was.
         */
        const tipOfTheOrder = (
          invoice: SaleTotals | null,
        ): {
          tip: string | null
          reconciliation: { reason: string; invoiceId: string; invoiceNo: string } | null
        } => {
          if (!invoice) return { tip: null, reconciliation: null }

          const resolution = resolveInvoiceTip({
            currency,
            invoice: {
              tip: invoice.tipAmount,
              isReturn: invoice.isReturn,
              status: invoice.status,
            },
          })
          if (resolution.kind === 'recorded') {
            return { tip: resolution.tip, reconciliation: null }
          }
          if (resolution.kind === 'reconciliation') {
            return {
              tip: null,
              reconciliation: {
                reason: resolution.reason,
                invoiceId: invoice.id,
                invoiceNo: invoice.invoiceNo,
              },
            }
          }
          return { tip: null, reconciliation: null }
        }

        /**
         * The case of a tip that cannot be verified is written in the log of the
         * company: the tip of an invoice that cannot be read needs a person.
         */
        const reportTipReconciliation = async (
          reconciliation: { reason: string; invoiceId: string; invoiceNo: string },
        ): Promise<void> => {
          await logActivityTx(tx, {
            tenantId: session.user.tenantId,
            userId,
            action: 'update',
            entityType: 'restaurant_order',
            entityId: currentOrder.id,
            entityName: currentOrder.orderNo,
            description: `The tip of the invoice ${reconciliation.invoiceNo} cannot be verified and needs reconciliation.`,
            metadata: {
              reason: reconciliation.reason,
              invoiceId: reconciliation.invoiceId,
              invoiceNo: reconciliation.invoiceNo,
            },
          })
        }

        // The sale the order is already invoiced by.
        const orderSale = currentOrder.saleId ? await saleTotalsOf(currentOrder.saleId) : null

        // The sale the completion names: the POS paid it before it completed the order.
        let providedSale: SaleTotals | null = null
        if (status === 'completed' && skipSaleCreation && providedSaleId) {
          const [providedSaleRow] = await tx
            .select({ id: sales.id, restaurantOrderId: sales.restaurantOrderId })
            .from(sales)
            .where(and(
              eq(sales.id, providedSaleId),
              eq(sales.tenantId, session.user.tenantId),
              eq(sales.isReturn, false),
            ))
            .limit(1)

          const belongsToThisOrder =
            !!providedSaleRow &&
            (providedSaleRow.restaurantOrderId === id || currentOrder.saleId === providedSaleId)

          if (!belongsToThisOrder) {
            throw new Error('SALE_DOES_NOT_BELONG_TO_ORDER')
          }

          // The order points at that sale: the completion belongs to it.
          if (currentOrder.saleId === providedSaleId) {
            providedSale = await saleTotalsOf(providedSaleId)
          }
        }

        if (skipSaleCreation && !providedSale) refuse('Invalid linked invoice',409)
        if (legacy && tipAmountText !== undefined && compareMoney(tipAmountText,providedSale?.tipAmount ?? '0',currency)) {
          refuse('Tip differs from invoice',409)
        }
        if ((status==='closed' || status==='cancelled') && (existingOrderSale || orderSale || currentOrder.saleId)) refuse('Already paid',409)
        // A repeated completion of the same sale returns the order unchanged: nothing is
        // recomputed and the ingredients are not deducted a second time (station 1.10, R3).
        //
        // B9/R2 (HIGH-1): the balance the invoice of the table still owes may be
        // collected even when the order is ALREADY completed. The completion is
        // NOT repeated (no stock move, no new invoice, no new totals): only the
        // money is collected.
        if (currentOrder.status === 'completed' && status === 'completed') {
          if (requestedTenders) {
            // The replay of a settle that was already applied: the invoice
            // owes nothing any more, and the request is answered instead of
            // being refused. A collection that hands money for an invoice
            // that owes nothing is refused by the completion below.
            await collectTheBalanceOfTheInvoice(existingOrderSale, {
              refuseTenderWhenNothingIsOwed: false,
            })
          }
          // The tip of the order is the tip of its invoice: the tip the invoice
          // records is written when the order does not carry it yet, so a repeated
          // completion leaves the order untouched. An invoice that records no tip
          // leaves the tip of the order alone and waits for a person.
          const invoice = orderSale
            ?? (existingOrderSale ? await saleTotalsOf(existingOrderSale.id) : null)
          const { tip, reconciliation } = tipOfTheOrder(invoice)
          if (reconciliation) await reportTipReconciliation(reconciliation)
          const storedTip = roundMoney(currentOrder.tipAmount || '0', currency)
          if (tip !== null && compareMoney(tip, storedTip, currency) !== 0) {
            const [recovered] = await tx.update(restaurantOrders)
              .set({
                tipAmount: toDbAmount(tip, currency, { integerDigits: 11 }),
                updatedAt: nextBillVersion,
              })
              .where(and(
                eq(restaurantOrders.id, id),
                eq(restaurantOrders.tenantId, session.user.tenantId),
              ))
              .returning()
            return { order: recovered, tipReconciliation: reconciliation }
          }
          return { order: currentOrder, tipReconciliation: reconciliation }
        }

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: nextBillVersion,
        }

        // R3: use the linked sale's amounts and keep the delivery fee separate.
        const totalsSource = providedSale ?? orderSale
        if (totalsSource) {
          updateData.subtotal = toDbAmount(totalsSource.subtotal, currency, { integerDigits: 11 })
          updateData.taxAmount = toDbAmount(totalsSource.taxAmount, currency, { integerDigits: 11 })
          updateData.total = toDbAmount(totalsSource.orderTotal, currency, { integerDigits: 11 })
          // The tip of the order is the tip of this invoice. It is resolved
          // below, where the invoice that won is known, and it is written there
          // only when it is not the tip the order already carries.
          tipInvoice = totalsSource
        }

        // Handle delivery fields
        if (deliveryAddress !== undefined) updateData.deliveryAddress = deliveryAddress
        if (deliveryPhone !== undefined) updateData.deliveryPhone = deliveryPhone
        if (deliveryNotes !== undefined) updateData.deliveryNotes = deliveryNotes
        if (driverName !== undefined) updateData.driverName = driverName
        if (driverPhone !== undefined) updateData.driverPhone = driverPhone
        if (estimatedDeliveryTime !== undefined) updateData.estimatedDeliveryTime = estimatedDeliveryTime ? new Date(estimatedDeliveryTime) : null
        if (deliveryStatus !== undefined) {
          updateData.deliveryStatus = deliveryStatus
          if (deliveryStatus === 'delivered') {
            updateData.actualDeliveryTime = new Date()
          }
        }

        // Handle status change
        if (status && status !== currentOrder.status) {
          // F8: the POS writes the sale and completes the order in one flow. The sale
          // transaction links the order to that sale, so the order is still open when
          // the completion arrives and the normal workflow (open -> closed -> completed)
          // does not fit. When the order is already linked to the sale of this request,
          // the completion is allowed from the open status and runs the normal
          // completion exactly once: the totals, the release of the table and the
          // deduction of the ingredients.
          // The sale of this request was checked above: it belongs to this tenant and
          // to this order, and the order points at it.
          const linkedSaleCompletion = !!providedSale

          const allowedTransitions = validStatusTransitions[currentOrder.status] || []
          const completesLinkedSale = linkedSaleCompletion && currentOrder.status === 'open'
          if (!allowedTransitions.includes(status) && !completesLinkedSale) {
            throw new Error(`INVALID_TRANSITION:Cannot change status from '${currentOrder.status}' to '${status}'. Allowed: ${allowedTransitions.join(', ') || 'none (terminal state)'}`)
          }

          updateData.status = status

          // When status = cancelled
          if (status === 'cancelled') {
            if (!cancellationReason) {
              throw new Error('CANCELLATION_REASON_REQUIRED')
            }
            const tenantDb = tx as unknown as TenantDb
            // What the kitchen got decides who may cancel the order. The
            // read is inside the transaction that writes the cancellation:
            // the rows of the order and the rows of the kitchen are read
            // under the same locks as the write, and nothing is written when
            // the refusal is raised.
            const current = await kitchenProjection(tenantDb,currentOrder,true,true,true)
            if (!mayManageOrders && current.hasSent) {
              refuse('Only the station of the restaurant may cancel an order that was sent to the kitchen',
                403,'INSUFFICIENT_PERMISSIONS')
            }
            updateData.cancellationReason = cancellationReason
            updateData.cancelledAt = new Date()

            // Set table back to available if it's a dine_in order (WSR-012)
            await releaseTable(tx as unknown as TenantDb, currentOrder)

            const reason = await validateReason(tenantDb,current.tenantId,cancellationReason)
            const correctionId = crypto.randomUUID()
            const at = new Date()
            for (const line of current.items) {
              const { affected } = await withdraw(tenantDb,current,line,line.sentQuantity,{
                reason,userId,openingId:actorOpeningId,correctionId,at,
              })
              for (const batchId of affected) logAndBroadcast(current.tenantId,'kitchen-order','updated',
                batchId,{branchIds:[current.branchId]},{restaurantOrderId:id})
            }
          }

          // When status = completed: create sale record and set table to available
          if (status === 'completed') {
            // Get all order items (WSR-012: the tenant is filtered explicitly)
            const orderItems = await tx.query.restaurantOrderItems.findMany({
              where: and(
                eq(restaurantOrderItems.orderId, id),
                gt(restaurantOrderItems.quantity, 0),
                eq(restaurantOrderItems.tenantId, session.user.tenantId),
              ),
            })

            // F8: the order of the POS carries no lines: the sale that the POS paid is
            // the invoice of the order. Only an order that is not bound to a sale must
            // have lines.
            if (orderItems.length === 0 && !linkedSaleCompletion) {
              throw new Error('CANNOT_COMPLETE_EMPTY_ORDER')
            }

            const tenantDb = tx as unknown as TenantDb
            const kitchenRouting = routingState?.enabled ? { branchId: currentOrder.branchId, revision: routingState.revision } : undefined
            const settlement = !existingOrderSale && !providedSale ? await acceptedSettlement(tenantDb,currentOrder) : null
            if (settlement) {
              if (currentOrder.status !== 'closed') refuse('Close the order before payment',409)
              await settleKitchen(tenantDb,currentOrder,false,undefined,undefined,false,kitchenRouting)
            } else {
              await settleKitchen(tenantDb,currentOrder,true,undefined,undefined,false,kitchenRouting)
            }
            const subtotalStr = settlement?.header.subtotal ?? currentOrder.subtotal
            const taxAmountStr = settlement?.header.taxAmount ?? currentOrder.taxAmount
            const saleTaxBreakdown = settlement?.header.taxBreakdown ?? null
            const tipAmtStr = roundMoney(currentOrder.tipAmount || '0', currency)
            const totalStr = settlement?.settlementTotal ?? currentOrder.total

            // F3: an order is invoiced once. The sale of this tenant that is already
            // linked to the order was read above, under the lock of the order:
            // it is reused instead of a second one. The sale that the caller
            // names was checked above: it must belong to this tenant and to
            // this order.

            const linkedSaleId = existingOrderSale
              ? existingOrderSale.id
              : skipSaleCreation && providedSaleId
                ? providedSaleId
                : null

            // The voucher of the invoice, when the settle posts one. It is
            // not posted here: the ledger locks the accounts of the voucher,
            // and every stock write of the settle has to come first (the
            // order of the POS: the stock, then the ledger). The call is at
            // the end of the settle, with the same amounts.
            let glVoucher: Parameters<typeof postSaleVoucherToGL>[0] | null = null

            if (linkedSaleId) {
              updateData.saleId = linkedSaleId

              // R3: use the invoice amounts even if the POS order has no lines (F8).
              const linkedSaleTotals = await saleTotalsOf(linkedSaleId)
              if (linkedSaleTotals) {
                updateData.subtotal = toDbAmount(linkedSaleTotals.subtotal, currency, { integerDigits: 11 })
                updateData.taxAmount = toDbAmount(linkedSaleTotals.taxAmount, currency, { integerDigits: 11 })
                updateData.total = toDbAmount(linkedSaleTotals.orderTotal, currency, { integerDigits: 11 })
                // The tip of the order is the tip of this invoice: it is resolved
                // below, where the tip of the invoice is read back from the
                // invoice itself when the order lost it.
                tipInvoice = linkedSaleTotals
              } else if (orderItems.length > 0) {
                updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
                updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
                updateData.total = toDbAmount(totalStr, currency, { integerDigits: 11 })
              }

              // B9 (HIGH-1): the invoice of this table is not paid in full.
              //
              // The money the guest still owes is collected here, on that
              // invoice, before the table is settled. A table that is settled
              // with a pending invoice hides the money the guest owes: the
              // tenders the cashier chose were never recorded, the money
              // never reached a drawer, and the order left the check of the
              // open table bills as if it were paid.
              //
              // This is the COMPLETION of the table, and not a replay of it:
              // a settle that hands money for an invoice that owes nothing
              // is refused (INVOICE_NOT_OWING), because that money would
              // never be recorded on the invoice.
              await collectTheBalanceOfTheInvoice(existingOrderSale, {
                refuseTenderWhenNothingIsOwed: true,
              })
            } else {
              // Default flow: auto-create sale record (standalone restaurant orders page)
              //
              // Owner decision A: the cash of this invoice needs the open shift
              // of the cashier. The refusal comes before the counter, so a
              // refused invoice never burns a number.
              let invoiceShiftId = invoiceShiftCheck?.ok ? invoiceShiftCheck.shiftId : null
              if (compareMoney(totalStr, '0', currency) > 0 && completionHasCashTender && !invoiceShiftId) {
                throw new Error('OPEN_SHIFT_REQUIRED')
              }
              // A settle that takes no cash needs no shift, but the invoice
              // still belongs to the shift the cashier works in when there is
              // one, the way the POS binds it. That shift was read and locked
              // BEFORE the order was locked (B9): it is never looked up here,
              // after the lock of the order.
              if (!invoiceShiftId) invoiceShiftId = reservedShiftId

              // B9: the plan of the tenders the cashier chose, against the
              // total of the invoice. The rules are the rules of the POS: only
              // the cash may be handed over too much, and the excess is the
              // change.
              // A bill of zero takes no money: a tender on it would be money
              // no drawer accounts for, so it is refused instead of ignored.
              if (
                compareMoney(totalStr, '0', currency) <= 0 &&
                requestedTenders &&
                requestedTenders.some((tender) => compareMoney(moneyText(tender.amount, currency), '0', currency) > 0)
              ) {
                throw new Error('TENDER_REFUSED:ZERO_BILL_TENDER:A bill of zero takes no payment')
              }

              let tenderPlan: TenderPlan | null = null
              if (compareMoney(totalStr, '0', currency) > 0) {
                const planned = planTenders({
                  tenders: requestedTenders ?? [{ method: 'cash', amount: totalStr }],
                  total: totalStr,
                  creditUsed: '0',
                  currency,
                })
                if (!planned.ok) {
                  throw new Error(`TENDER_REFUSED:${planned.error.code}:${planned.error.message}`)
                }
                tenderPlan = planned.plan
              }

              // B9 P1: the stock location of the invoice: the location of the
              // shift the cashier works in, the way the POS takes the goods.
              const stockLocation = await resolveSaleStockLocation({
                tx,
                tenantId: session.user.tenantId,
                shiftId: invoiceShiftId,
                branchId: orderBranchId,
              })
              if (!stockLocation) {
                throw new Error('NO_STOCK_LOCATION')
              }
              if (stockLocation.warehouseBranchId !== orderBranchId) {
                throw new Error('STOCK_LOCATION_BRANCH_MISMATCH')
              }
              // Station 1.9, K6: the movement lands in the branch of its own
              // stock location, so that branch has to be inside the scope of
              // the person.
              requireBranchAccess(scopeOf(session), stockLocation.warehouseBranchId)

              // Lock order (station 1.10, F4): restaurant order -> customer ->
              // nextCounterNumber -> the insert of the sale. The customer row is locked before the
              // counter, so an invoice that waits for the counter cannot block a return that
              // holds the customer row.
              if (currentOrder.customerId) {
                await tx
                  .select({ id: customers.id })
                  .from(customers)
                  .where(and(
                    eq(customers.id, currentOrder.customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                  .for('key share')
              }

              // The invoice number comes from the per-tenant counter, taken right before the insert.
              const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'INV')

              // B9 (MEDIUM-6): the cost center of the register of the shift,
              // the same one the POS reads through the same helper, so a bill
              // settled in the drawer lands on the same cost center as the
              // same bill paid at the POS: on the invoice and in its voucher.
              const costCenterId = await resolveSaleCostCenter({
                tx,
                tenantId: session.user.tenantId,
                shiftId: invoiceShiftId,
              })

              // Station 1.9, K6: the invoice lands in the branch of the order,
              // so that branch has to be inside the scope of the person.
              requireBranchAccess(scopeOf(session), orderBranchId)

              // Lock the catalogue rows of the invoice (slot 11a, after the
              // counter) and revalidate the gift classification the bill was
              // priced with before issuing cards or posting the voucher.
              const lineItemIds = orderItems
                .map((orderItem) => orderItem.itemId)
                .filter((itemId): itemId is string => !!itemId)
              const costRows = lineItemIds.length > 0
                ? await tx
                    .select({
                      id: items.id, costPrice: items.costPrice,
                      trackStock: items.trackStock, isGiftCard: items.isGiftCard,
                    })
                    .from(items)
                    .where(and(
                      eq(items.tenantId, session.user.tenantId),
                      inArray(items.id, lineItemIds),
                    ))
                    .orderBy(asc(items.id))
                    .for('update')
                : []
              const costById = new Map(costRows.map((row) => [row.id, row]))
              const recipeStockItemIds = await loadRecipeStockImpactItemIds(
                tx as unknown as TenantDb,
                session.user.tenantId,
                lineItemIds,
              )
              const pricedGiftByOrderItemId = new Map(
                settlement!.lines.map((line, index) => [line.id, settlement!.giftFlags[index] === true]),
              )
              for (const orderItem of orderItems) {
                if (!orderItem.itemId) continue
                const expectedGift = pricedGiftByOrderItemId.get(orderItem.id) === true
                const actualGift = costById.get(orderItem.itemId)?.isGiftCard === true
                if (expectedGift !== actualGift) {
                  refuse(
                    'Item classification changed while the order was being settled. Please refresh and try again.',
                    409,
                    'CATALOG_CHANGED',
                  )
                }
              }
              const costOfLine = (orderItem: { itemId: string | null; quantity: number | string }): string => {
                const row = orderItem.itemId ? costById.get(orderItem.itemId) : null
                if (!row || row.isGiftCard) return '0'
                // COGS follows the stock that really leaves: the sold item
                // itself when tracked, or the ingredients of its active recipe
                // when the item is untracked.
                const hasStockImpact = row.trackStock || recipeStockItemIds.has(row.id.toLowerCase())
                if (!hasStockImpact) return '0'
                return mulMoney(row.costPrice, Number(orderItem.quantity), currency)
              }
              const cogsText = sumMoney(orderItems.map(costOfLine), currency)
              const giftCardItemIds = new Set(
                orderItems
                  .filter((orderItem) => orderItem.itemId && costById.get(orderItem.itemId)?.isGiftCard)
                  .map((orderItem) => orderItem.itemId as string),
              )
              const giftCardItemTotal = sumMoney(
                orderItems
                  .filter((orderItem) => orderItem.itemId && costById.get(orderItem.itemId)?.isGiftCard)
                  .map((orderItem) => mulMoney(orderItem.unitPrice, Number(orderItem.quantity), currency)),
                currency,
              )

              // Create sale record with tax template data
              const saleResult = await tx.insert(sales).values(salesInsert({
                tenantId: session.user.tenantId,
                invoiceNo,
                customerId: currentOrder.customerId,
                customerName: null,
                subtotal: toDbAmount(subtotalStr, currency, { integerDigits: 11 }),
                ...settlement!.snapshot,
                ...(settlement ? serviceChargeSaleHeader(settlement.service, settlement.order) : {}),
                discountAmount: settlement!.header.discountAmount,
                discountType: currentOrder.discountType, discountReason: currentOrder.discountReason,
                taxAmount: toDbAmount(taxAmountStr, currency, { integerDigits: 11 }),
                taxBreakdown: saleTaxBreakdown,
                total: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                deliveryFeeCharged: currentOrder.orderType === 'delivery' ? settlement!.deliveryFee : null,
                // The tip this invoice charged, recorded on the invoice itself:
                // the tip of the order is a part of the total of the invoice.
                tipAmount: toDbAmount(tipAmtStr, currency, { integerDigits: 11 }),
                paidAmount: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                // B9: the method the invoice carries is the method of its
                // largest tender, the way the POS decides it.
                paymentMethod: (tenderPlan?.largestMethod ?? 'cash') as 'cash' | 'card' | 'knet' | 'bank_transfer',
                // Station 3.4 (decision D2): the cash the cashier handed over
                // and the change he gave back, for the audit and the receipt.
                // The POS writes the same two figures from the same plan.
                cashTendered: tenderPlan
                  ? toDbAmount(moneyText(tenderPlan.cashTendered, currency), currency, { integerDigits: 11 })
                  : null,
                changeAmount: tenderPlan
                  ? toDbAmount(moneyText(tenderPlan.change, currency), currency, { integerDigits: 11 })
                  : null,
                // B9 P1: the stock location the goods of this invoice left.
                warehouseId: stockLocation.warehouseId,
                status: 'completed',
                createdBy: userId,
                restaurantOrderId: id,
                // Station 1.8: the invoice of the order carries the branch
                // of the order.
                branchId: orderBranchId,
                costCenterId,
                // Owner decision A: the money of this invoice belongs to the
                // drawer of the shift of the cashier.
                posOpeningEntryId: invoiceShiftId,
                // Station 4.5 (section 1.8): the marks of the invoice.
                ...(await invoiceMarksFor(tx as unknown as TenantDb, {
                  tenantId: session.user.tenantId,
                  writer: 'restaurant_order',
                  owner: 'legacy',
                })),
              })).returning()
              const sale = (saleResult as typeof sales.$inferSelect[])[0]

              // Create sale items with per-item template tax
              for (let i = 0; i < orderItems.length; i++) {
                const orderItem = orderItems[i]
                const accepted = settlement!.accepted.find(line=>line.restaurantOrderItemId===orderItem.id)!
                await tx.insert(saleItems).values({
                  tenantId:session.user.tenantId, saleId:sale.id, itemId:orderItem.itemId, ...accepted,
                  lineCogs: toDbAmount(costOfLine(orderItem), currency, { integerDigits: 13 }),
                })
              }

              // Station 5.2: the single positive service line of the invoice is
              // not merchandise and carries no stock or product reference.
              if (settlement && hasPositiveServiceCharge(settlement.service)) {
                await tx.insert(saleItems).values(serviceChargeSaleItemValues({
                  tenantId: session.user.tenantId, saleId: sale.id, amount: settlement.service.amount,
                }))
              }

              // B9: the reservations against the stock of the location of the
              // sale: the parts of the draft work orders, the estimates that
              // hold their stock and the holds that are still alive. The POS
              // reads them through the same module, so a bill settled in the
              // drawer can never take goods another document reserved.
              const stockReservations = await loadSaleStockReservations(tx, {
                tenantId: session.user.tenantId,
                warehouseId: stockLocation.warehouseId,
              })
              const freshHolds = createFreshHoldCache()

              // B9 P1: the goods the lines of this invoice take out of the
              // stock location of the sale, with the movement that explains
              // it. The POS takes them through the same call. The move does
              // not depend on the tenders: a bill of zero takes no money and
              // still moves its goods.
              for (const orderItem of orderItems) {
                  if (!orderItem.itemId) continue
                  await finaliseSaleLineStock({
                    tx,
                    tenantId: session.user.tenantId,
                    userId,
                    warehouseId: stockLocation.warehouseId,
                    warehouseBranchId: stockLocation.warehouseBranchId,
                    line: {
                      itemId: orderItem.itemId,
                      name: orderItem.itemName,
                      quantity: Number(orderItem.quantity),
                      serialNumberIds: null,
                    },
                    referenceType: 'sale',
                    referenceId: sale.id,
                    isReturn: false,
                    scope: scopeOf(session),
                    reservations: {
                      snapshot: stockReservations.snapshot,
                      heldSnapshot: stockReservations.heldSnapshot,
                      excludeHeldSaleId: null,
                    },
                    freshHolds,
                  })
                }

              // B9: one payment row per tender the cashier chose, in the
              // order they were given. Only a cash row names the shift whose
              // drawer holds it (owner decision B). The shared finalisation of
              // a sale writes the rows, the same way the POS writes them.
              if (tenderPlan) {
                await recordSaleTenders({
                  tx,
                  tenantId: session.user.tenantId,
                  userId,
                  saleId: sale.id,
                  branchId: sale.branchId,
                  currency,
                  tenders: tenderPlan.moneyTenders,
                  invoiceTotal: totalStr,
                  change: tenderPlan.change,
                  appliedCredit: '0',
                  shiftId: invoiceShiftId,
                  scope: scopeOf(session),
                })
              }

              // B9 P1: the voucher of the invoice in the general ledger, the
              // voucher the POS posts for the same cart. A bill of zero still
              // posts its COGS when goods left the stock; a zero-cost bill
              // takes no voucher. The voucher is not posted HERE: the ledger
              // locks the accounts of the voucher, and the stock of the settle
              // (the lines of the invoice and the ingredients of their recipes)
              // has to be written before those locks. The voucher is posted at
              // the end of the settle, with the same amounts.
              if (tenderPlan || compareMoney(cogsText, '0', currency) > 0) {
                const zero = roundMoney('0', currency)
                const voucherTenderPlan: TenderPlan = tenderPlan ?? {
                  tenders: [],
                  moneyTenders: [],
                  onAccountTenders: [],
                  moneyTotal: zero,
                  onAccountTotal: zero,
                  cashTendered: zero,
                  change: zero,
                  largestMethod: 'cash',
                  netMoneyReceived: zero,
                }
                const giftFaceSeparatedSaleTax = compareMoney(giftCardItemTotal, '0', currency) > 0
                  ? giftFaceSeparatedSaleGlTax(
                      settlement!.tax.perItemTax,
                      settlement!.giftFlags,
                      currency,
                    )
                  : null
                const saleVoucherTax = giftFaceSeparatedSaleTax ? giftFaceSeparatedSaleTax.tax : taxAmountStr
                const saleVoucherTaxBreakdown = giftFaceSeparatedSaleTax
                  ? giftFaceSeparatedSaleTax.taxBreakdown
                  : saleTaxBreakdown?.map(row=>({...row,amount:Number(row.amount)})) ?? null
                glVoucher = {
                  tx,
                  tenantId: session.user.tenantId,
                  currency,
                  sale: { id: sale.id, invoiceNo: sale.invoiceNo },
                  totals: {
                    subtotal: subtotalStr,
                    tax: saleVoucherTax,
                    discount: settlement!.header.discountAmount,
                    total: totalStr,
                  },
                  tenderPlan: voucherTenderPlan,
                  costOfGoodsSold: cogsText,
                  giftCardItemAmount: giftCardItemTotal,
                  deliveryFee: settlement?.deliveryFee,
                  // Station 5.2: the accepted service of the settled bill is
                  // classified inside the existing sales revenue account.
                  serviceAmount: settlement
                    ? (hasPositiveServiceCharge(settlement.service)
                        ? settlement.service.amount
                        : (settlement.service.available ? '0.000' : undefined))
                    : undefined,
                  customerId: currentOrder.customerId ?? null,
                  costCenterId,
                  taxBreakdown: saleVoucherTaxBreakdown,
                }
              }

              // B9 (MEDIUM-7): the gift cards of the gift card items of this
              // table are issued here, inside the transaction of the settle:
              // the liability the voucher books is the liability of a card
              // that exists, and the card is never issued outside the money
              // of this invoice.
              if (giftCardItemIds.size > 0) {
                await issueGiftCardsForSale({
                  tx,
                  tenantId: session.user.tenantId,
                  userId,
                  saleId: sale.id,
                  customerId: currentOrder.customerId ?? null,
                  currency,
                  lines: orderItems.map((orderItem) => ({
                    itemId: orderItem.itemId,
                    unitPrice: orderItem.unitPrice,
                    quantity: Number(orderItem.quantity),
                  })),
                  giftCardItemIds,
                })
              }

              // Keep the delivery fee separate from the order header.
              updateData.saleId = sale.id
              updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
              updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
              updateData.total = settlement!.header.total

              // Broadcast sale creation
              logAndBroadcast(session.user.tenantId, 'sale', 'created', sale.id, { branchIds: [sale.branchId] })
            }

            // Set table back to available (WSR-012)
            await releaseTable(tx as unknown as TenantDb, currentOrder)

            try {
              await deductOrderRecipes(tx as unknown as TenantDb, scopeOf(session), currentOrder, orderItems, userId)
            } catch (stockError) {
              // Station 1.8: a site conflict is not a soft failure. The whole
              // completion rolls back, so the order is never completed against
              // a stock location of another branch.
              if (stockError instanceof HierarchyConflictError) throw stockError
              // Station 1.9: a refusal of the branch scope is not a soft
              // failure either. Swallowing it would complete the order with
              // the stock of a branch outside the scope deducted, and without
              // the movement that explains it (fix round 2, item 4).
              if (stockError instanceof BranchScopeError) throw stockError
              if (stockError instanceof Error && stockError.message.startsWith('INSUFFICIENT_STOCK:')) throw stockError
              logError('api/restaurant-orders/[id]', stockError)
              // Don't fail the order completion if stock deduction fails
            }

            // B9 P1: the voucher of the invoice in the general ledger, posted
            // AFTER every stock write of the settle: the stock of the lines
            // of the invoice and the stock of the ingredients of their
            // recipes. The ledger locks the accounts of the voucher, so a
            // settle that locked them before the stock would take its locks
            // in the opposite order of the POS (the stock, then the ledger)
            // and could deadlock with a return that takes the stock first.
            // The amounts are the ones computed for the invoice: the voucher
            // is the one the POS posts for the same cart.
            if (glVoucher) {
              await postSaleVoucherToGL(glVoucher)
            }
          }
        }

        // ── The tip of the order ────────────────────────────────────────────
        // The tip of the order is the tip of its invoice, and the tip of an
        // invoice is the tip the invoice records in its own column. An invoice
        // that records no tip is reported for reconciliation instead of being
        // written: the tip of the order stays what it is, and a person decides
        // what the tip of that invoice was.
        //
        // The tip of the request is never written on an order that an invoice
        // bills: the tip of the order and the total of the order are the ones
        // of that invoice, and they have to agree with each other.
        let tipReconciliation: { reason: string; invoiceId: string; invoiceNo: string } | null = null
        {
          const { tip, reconciliation } = tipOfTheOrder(tipInvoice)
          if (tip !== null) {
            // The invoice records its tip: that is the tip of the order.
            updateData.tipAmount = toDbAmount(tip, currency, { integerDigits: 11 })
          } else if (tipInvoice) {
            // The order is invoiced: its tip is the tip of its invoice, and an
            // invoice that records no tip leaves the tip of the order alone.
            // The tip of the request is never written on an order that an
            // invoice bills, so the column keeps the tip it carries for a case
            // that waits for a person.
            delete updateData.tipAmount
          }
          if (reconciliation) {
            tipReconciliation = reconciliation
            await reportTipReconciliation(reconciliation)
          }
        }

        // Update the order (WSR-012: the tenant is filtered explicitly)
        const [updated] = await tx.update(restaurantOrders)
          .set(updateData)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .returning()

        if (status === 'cancelled' || status === 'completed') {
          await syncOrderReadiness(tx as unknown as TenantDb, session.user.tenantId, updated.branchId, updated.id)
        }

        return { order: updated, tipReconciliation }
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', id, { branchIds: [result.order.branchId] })

      // Fire-and-forget notification triggers for delivery status changes
      if (deliveryStatus === 'dispatched') {
        triggerNotification(session.user.tenantId, 'delivery_dispatched', {
          tenantId: session.user.tenantId,
          customerId: result.order.customerId,
        }).catch(() => {})
      }
      if (deliveryStatus === 'delivered') {
        triggerNotification(session.user.tenantId, 'delivery_delivered', {
          tenantId: session.user.tenantId,
          customerId: result.order.customerId,
        }).catch(() => {})
      }

      // A tip that could not be verified travels with the answer: the cashier
      // and the screen of the order both see that the case waits for a
      // reconciliation.
      return NextResponse.json({
        ...omitInternalDeliveryEvidence(result.order),
        ...(result.tipReconciliation ? { tipReconciliation: result.tipReconciliation } : {}),
      })
    }
    if(binding)return await execute(binding.db)
    if (legacy) return await withTenant(session, execute)
    return await billCommand(request,session,userId,'restaurant.status',{id},parsed.data,async db=>{
      const response = await execute(db)
      if (!response.ok) throw new AbortWrite(response)
      const result = await response.json()
      return {branchId:result.branchId,result}
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (error instanceof AbortWrite) return error.response

    // Station R36: the ledger refused the posting of the money of the bill
    // (a KNET amount needs a bank account of the company, and a mode of
    // payment that points at an account that cannot carry the voucher is
    // refused). The refusal leaves the transaction, the transaction rolls back
    // and the bill is NOT settled: the answer is built here, outside the
    // transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/restaurant-orders/[id]', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    if (message === 'TABLE_REQUIRED') return NextResponse.json({ code: 'TABLE_REQUIRED', error: 'Table required' }, { status: 400 })
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const conflict = tableConflict(error)
    if (conflict) return conflict
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/restaurant-orders/[id]', error)

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This order was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    // Owner decision A: the cash of the invoice needs the open shift of the
    // cashier (fix round 2, P0-1).
    if (message === 'OPEN_SHIFT_REQUIRED') {
      return NextResponse.json({
        error: 'A cash sale needs an open shift: open a shift before you sell',
        code: 'OPEN_SHIFT_REQUIRED',
      }, { status: 400 })
    }
    if (message.startsWith('INVALID_TRANSITION:')) {
      return NextResponse.json({ error: message.replace('INVALID_TRANSITION:', '') }, { status: 400 })
    }
    if (message === 'INVALID_TIP') {
      return NextResponse.json({ error: 'Tip amount must be a non-negative number' }, { status: 400 })
    }
    if (message === 'SHIFT_NOT_OPEN') {
      // B8 (fix round 4): the shift of the branch is closed, so the money of
      // the table is counted and reconciled. The amount of the bill may not
      // change any more.
      return NextResponse.json({
        error: 'The shift of this branch is closed. Open a shift before you change the amount of a table bill.',
        code: 'SHIFT_NOT_OPEN',
        reason: 'SHIFT_NOT_OPEN',
      }, { status: 409 })
    }
    if (message === 'CANCELLATION_REASON_REQUIRED') {
      return NextResponse.json({ error: 'Cancellation reason is required' }, { status: 400 })
    }
    if (message === 'CANNOT_COMPLETE_EMPTY_ORDER') {
      return NextResponse.json({ error: 'Cannot complete an order with no items' }, { status: 400 })
    }
    // B9: the tenders the cashier chose were refused by the planner of the
    // POS, with the same codes the POS answers.
    if (message.startsWith('TENDER_REFUSED:')) {
      const [, code, ...rest] = message.split(':')
      return NextResponse.json({ error: rest.join(':'), code }, { status: 400 })
    }
    // B9 P1: the stock of the invoice.
    if (message === 'NO_STOCK_LOCATION') {
      return NextResponse.json({
        error: 'This company has no active stock location on the branch of this order.',
        code: 'HIERARCHY_NOT_READY',
      }, { status: 409 })
    }
    if (message === 'STOCK_LOCATION_BRANCH_MISMATCH') {
      return NextResponse.json({
        error: 'The stock location of this order belongs to another branch.',
        code: 'BRANCH_MISMATCH',
      }, { status: 409 })
    }
    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({
        error: `Insufficient stock for: ${message.replace('INSUFFICIENT_STOCK:', '')}`,
        code: 'INSUFFICIENT_STOCK',
      }, { status: 400 })
    }
    if (message.startsWith('GL_ACCOUNTS_MISSING')) {
      return NextResponse.json({
        error: message,
        code: 'GL_ACCOUNTS_MISSING',
      }, { status: 400 })
    }
    // B9 (HIGH-1): the invoice of the table still owes money and the settle
    // took no payment: the table is not settled, and the guest may settle it
    // on the invoice.
    if (message.startsWith('INVOICE_STILL_OWES')) {
      return NextResponse.json({
        error: 'This invoice still owes money. Settle the invoice before the table is closed.',
        code: 'INVOICE_STILL_OWES',
      }, { status: 409 })
    }
    // B9: the invoice of the table is paid in full and the settle hands money
    // for it: the money the guest handed over would never be recorded on the
    // invoice, and the drawer of the shift would never see it. Nothing was
    // written: the whole transaction rolled back with the refusal.
    if (message.startsWith('INVOICE_NOT_OWING')) {
      return NextResponse.json({
        error: 'This invoice owes nothing. No payment is taken for it.',
        code: 'INVOICE_NOT_OWING',
      }, { status: 409 })
    }
    // Fix round 3 (HIGH-4): the collection of the money of an invoice asks
    // for the permission of the collection of an invoice (createSales), and
    // the refusal is a 403 with its own code. Nothing was written: the whole
    // transaction rolled back with the refusal.
    if (message === 'COLLECTION_PERMISSION_REQUIRED') {
      return NextResponse.json({
        error: 'You do not have the permission to collect money on an invoice.',
        code: 'INSUFFICIENT_PERMISSIONS',
      }, { status: 403 })
    }
    if (message === 'SALE_DOES_NOT_BELONG_TO_ORDER') {
      return NextResponse.json({ error: 'The sale does not belong to this order' }, { status: 400 })
    }
    // B8/B9: the branch of the locked order is not the branch the locks were
    // taken for.
    if (message === 'ORDER_BRANCH_CHANGED') {
      return NextResponse.json({
        error: 'The branch of this order changed. Please refresh and try again.',
        code: 'BRANCH_MISMATCH',
      }, { status: 409 })
    }

    return NextResponse.json({ error: 'Failed to update restaurant order' }, { status: 500 })
  }
}

// DELETE restaurant order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const deletedBranchId = await db.transaction(async (tx) => {
        // B8: a deleted order leaves the set of the open table bills of its
        // branch, the set the close of a shift reads under the branch lock.
        // The branch is read without a lock first, the lock is taken, and the
        // branch of the locked row is checked against it.
        const [orderBranchRow] = await tx
          .select({ branchId: restaurantOrders.branchId })
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .limit(1)
        if (orderBranchRow) {
          await lockBranchTableBills(tx, session.user.tenantId, orderBranchRow.branchId)
        }

        // Lock and get current order
        const [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the restaurant order before any read/write.
        assertRowFoundInScope(scopeOf(session), currentOrder)
        if(currentOrder.pendingOfflineActionId)refuse('PAYMENT_VERIFICATION_PENDING',409)
        await assertNoDeliveryAttempt(tx as unknown as TenantDb, currentOrder)
        if (currentOrder.splitMode) refuse('SPLIT_ALLOCATION_ACTIVE', 409)

        // The branch the lock was taken for is the branch of the locked row.
        if (orderBranchRow && currentOrder.branchId !== orderBranchRow.branchId) {
          throw new Error('ORDER_BRANCH_CHANGED')
        }

        // Only allow deletion if status is 'open' and no items
        if (currentOrder.status !== 'open') {
          throw new Error('CANNOT_DELETE_NON_OPEN')
        }

        // Check if there are any items
        const items = await tx.query.restaurantOrderItems.findMany({
          where: and(
            eq(restaurantOrderItems.orderId, id),
            eq(restaurantOrderItems.tenantId, session.user.tenantId),
          ),
          limit: 1,
        })

        if (items.length > 0) {
          throw new Error('CANNOT_DELETE_WITH_ITEMS')
        }

        const [batch] = await tx.select({id:kitchenOrders.id}).from(kitchenOrders)
          .where(and(eq(kitchenOrders.tenantId, currentOrder.tenantId),eq(kitchenOrders.restaurantOrderId,id))).limit(1)
        const [invoice] = await tx.select({id:sales.id}).from(sales)
          .where(and(eq(sales.tenantId, currentOrder.tenantId),eq(sales.restaurantOrderId,id))).limit(1)
        if (batch || invoice || currentOrder.saleId) throw new Error('CANNOT_DELETE_WITH_ITEMS')

        // Only release this bill's own table.
        await releaseTable(tx as unknown as TenantDb, currentOrder)

        // Delete the order
        await tx.delete(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))

        return currentOrder.branchId
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'deleted', id, { branchIds: [deletedBranchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    // Station 1.9: a refusal of the branch scope and a missing row are
    // answered with their own status, never with a 500. The mapping comes
    // before the log (B14, station 1.9b backlog item 4).
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/restaurant-orders/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'CANNOT_DELETE_NON_OPEN') {
      return NextResponse.json({ error: 'Only open orders can be deleted' }, { status: 400 })
    }
    if (message === 'CANNOT_DELETE_WITH_ITEMS') {
      return NextResponse.json({ error: 'Cannot delete order that has items' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to delete restaurant order' }, { status: 500 })
  }
}
