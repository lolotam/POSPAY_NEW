import { and, eq, inArray, sql } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { resolveBranch } from '@/lib/branches/operations'
import { branchFilter, requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { withTenant } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { users, activityLogs, restaurantBillPartLines, restaurantBillParts, restaurantOrders, restaurantTables, sales } from '@/lib/db/schema'
import { deferIfCollecting } from '@/lib/effects/scope'
import { errorResponse } from '@/lib/errors/response'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { AbortWrite, resolveMembership } from '@/lib/idempotency'
import { compareMoneyExact, MoneyRangeError, MoneyScaleError, sumDecimals, sumMoney, toDbAmount } from '@/lib/money'
import { readSplit, assertUnpaid, billCommand, lockBill, readBill, nextBillVersion, priceBill, refuse } from '@/lib/pos/restaurant-bill'
import { residualSources, allocateBill, allocateDeliveryFee, splitDeliveryFee, SplitError } from '@/lib/pos/restaurant-bill-split'
import { canActOnStoredOrderType } from '@/lib/pos/restaurant-order-type-access'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { insertSplitParts, splitAllocationDigest, splitBillSources } from '@/lib/pos/restaurant-bill-split-apply'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { lockBranchTableBills, lockTableBillWrites, canChangeTableBillAmount } from '@/lib/pos/open-table-bills'
import { appliedSettlementResult,managerResolutions,reviewOrigins,type Attempt,type ClosedAttempt,terminalCommand,updateAttempt } from '@/lib/pos/split-terminal'
import { splitOrderSchema } from '@/lib/validation/schemas/restaurant'
import { splitPartServiceTerms } from '@/lib/pos/split-service'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from '@/lib/pos/delivery/commitment'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const denied = requirePermission(session, 'takeRestaurantOrders') || requirePermission(session, 'createSales')
  if (denied) return denied
  const resource = validateParams(await params, idParamSchema)
  if (!resource.success) return resource.response
  const terminal=terminalCommand.safeParse(await request.clone().json().catch(()=>null))
  if(!terminal.success&&terminal.error.issues.some(issue=>issue.path[0]==='approvalCode')){
    const code='INVALID_APPROVAL_CODE'
    return errorResponse(request,{code,error:code},{status:400,issue:{code}})
  }
  if(terminal.success){
    const actor=await resolveUserIdRequired(session)
    const input=terminal.data
    if(input.attemptKey.toLowerCase()===request.headers.get('Idempotency-Key')?.toLowerCase())return NextResponse.json({error:'SPLIT_KEY_REUSE'},{status:400})
    const {id}=resource.data
    if(input.action==='resolve_terminal_payment'){
      const denied=requirePermission(session,'manageSales')
      if(denied)return denied
      if(!request.headers.get('Idempotency-Key'))return NextResponse.json({error:'Idempotency-Key required'},{status:400})
      const snapshot=await withTenant(session,async db=>{
        const tenantId=session.user.tenantId
        const [active]=await db.select({id:users.id}).from(users).where(and(eq(users.tenantId,tenantId),
          eq(users.id,actor),eq(users.isActive,true)))
        const membership=await resolveMembership(db,session.user.accountId,tenantId)
        if(!active||(session.user.accountId&&!membership?.isActive))return {denied:true}
        const order=await db.query.restaurantOrders.findFirst({where:and(eq(restaurantOrders.id,id),
          eq(restaurantOrders.tenantId,tenantId)),with:{items:true}})
        if(!order)return
        const scope=scopeOf(session)
        if(scope.mode!=='company'&&!scope.branchIds.includes(order.branchId))return
        const [previous]=await db.select({metadata:activityLogs.metadata}).from(activityLogs).where(and(
          eq(activityLogs.tenantId,tenantId),eq(activityLogs.entityId,id),eq(activityLogs.entityType,'restaurant_order'),
          sql`${activityLogs.metadata} ? 'attemptKey' and ${activityLogs.metadata}->>'attemptKey'=${input.attemptKey} and ${activityLogs.metadata} ? 'closed'`)).limit(1)
        if(previous){
          const {closed}=previous.metadata as {closed:ClosedAttempt}
          return {closed:await appliedSettlementResult(db,order,closed)}
        }
        const allocation=await readSplit(db,order)
        const part=allocation?.pending
        if(!part || part.pendingAttemptKey!==input.attemptKey)return
        const attempt=part.pendingAttempt as Attempt
        const {terms,intentDigest}=attempt
        const origin={actor:attempt.actor,openingId:attempt.openingId,branchId:order.branchId,customerId:order.customerId,terms}
        const payments=terms.payments.map((l,index)=>({method:l.method,amount:l.amount,giftCardId:l.giftCardId,
          reference:input.terminalResults.find(row=>row.legIndex===index)?.reference}))
        const common={attemptKey:input.attemptKey,intentDigest}
        if(terms.saleId)return {origin,saleId:terms.saleId,body:{...common,...payments[0],expectedOutstanding:terms.expectedOutstanding}}
        const selected=allocation!.parts.find(p=>p.id===part.id)!
        return {origin,body:{...common,restaurantOrderId:id,restaurantBillPartId:part.id,orderType:order.orderType,
          allocationDigest:terms.allocationDigest,expectedUpdatedAt:attempt.version,customerId:order.customerId??undefined,
          posOpeningEntryId:terms.posOpeningEntryId,subtotal:part.subtotal,discount:part.discountAmount,tax:part.taxAmount,
          tipAmount:part.tipAmount,total:terms.total,additionalTipAmount:terms.additionalTipAmount,
          creditAmount:terms.creditAmount,loyaltyPointsRedeemed:terms.loyaltyPointsRedeemed,payments,
          ...splitPartServiceTerms(order,selected,selected.lines,order.splitCurrency??order.serviceCurrency??'KWD'),
          cartItems:selected.lines.map(l=>{
            const line=order.items.find(i=>i.id===l.restaurantOrderItemId)!
            return {itemId:line.itemId,name:line.itemName,unitPrice:line.unitPrice,total:l.grossAmount,
              restaurantOrderItemId:line.id,restaurantBillPartLineId:l.id,performers:line.performers??undefined,
              quantityShare:{numerator:l.quantityNumerator,denominator:l.quantityDenominator}}
          })}}
      })
      if(snapshot?.denied)return NextResponse.json({error:'Forbidden'},{status:403})
      if(!snapshot)return NextResponse.json({error:'SPLIT_ATTEMPT_CHANGED'},{status:409})
      if(snapshot.closed)return NextResponse.json(snapshot.closed)
      if(input.decision==='verified_approved'){
        const saleId=snapshot.saleId
        const path=saleId?'/api/sales/'+saleId+'/payments':'/api/sales'
        const financial=new NextRequest(new URL(path,request.url),{method:'POST',headers:request.headers,body:JSON.stringify(snapshot.body)})
        managerResolutions.set(financial,input)
        reviewOrigins.set(financial,snapshot.origin!)
        if(saleId){
          const {POST}=await import('@/app/api/sales/[id]/payments/route')
          return POST(financial,{params:Promise.resolve({id:saleId})})
        }
        const {POST}=await import('@/app/api/sales/route')
        return POST(financial)
      }
    }
    return billCommand(request,session,actor,'restaurant.split.'+input.action,{id},input,async(db,scope)=>{
      const {tenantId}=session.user
      const [target]=await db.select({branchId:restaurantOrders.branchId,orderType:restaurantOrders.orderType}).from(restaurantOrders)
        .where(and(eq(restaurantOrders.id,id),eq(restaurantOrders.tenantId,tenantId)))
      if(!target)refuse('Order not found',404)
      requireBranchAccess(scope,target.branchId)
      const shifts=await lockTableBillWrites(db,tenantId,target.branchId)
      // Station 5.10 (slot 2b): the branch delivery policy lock precedes the order row.
      const policyLock=target.orderType==='delivery'
        ? await lockDeliveryPolicy(db,tenantId,target.branchId,'share')
        : null
      if(policyLock&&!policyLock.branchFound)refuse('Order not found',404)
      const noKeyUpdate=input.action==='protect_payment'&&input.operation==='later_collection'
      const order=await lockBill(db,tenantId,scope,id,input.action==='protect_payment'?input.expectedUpdatedAt:undefined,false,noKeyUpdate)
      if(order.branchId!==target.branchId)refuse('SPLIT_CHANGED',409)
      // The type of the STORED order is the one that counts: the waiter never
      // protects or splits the money of a bill of a type his role does not take.
      if(!canActOnStoredOrderType(session,order.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
      if (input.action === 'protect_payment') {
        if (input.payments.some(p => p.method === 'cash') &&
          (!canChangeTableBillAmount(shifts) || !shifts.openShiftId)) refuse('Shift closed', 409)
      }
      const result=await updateAttempt(request,db,scope,order,input,actor,!requirePermission(session,'manageSales'))
      deferIfCollecting(()=>logAndBroadcast(tenantId,'restaurant-order','updated',id,{branchIds:[order.branchId]}))
      return {branchId:order.branchId,result}
    })
  }
  const body = await validateBody(request, splitOrderSchema, { strictBody: true })
  if (!body.success) return body.response
  const { id } = resource.data
  const { tenantId } = session.user
  try {
    const input = body.data
    const execute = async (db: TenantDb, scope: BranchScope, userId?: string) => {
      const [target]=await db.select({branchId:restaurantOrders.branchId,orderType:restaurantOrders.orderType}).from(restaurantOrders).where(and(
        eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,id),branchFilter(scope,restaurantOrders.branchId)))
      if(!target)refuse('Order not found',404)
      if(userId)await lockBranchTableBills(db,tenantId,target.branchId)
      // Station 5.10 (slot 2b): preview reads no lock; a confirmed split takes
      // the branch delivery policy lock after the branch-bills lock and before
      // the order row (slot 4).
      const policyLock=userId&&target.orderType==='delivery'
        ? await lockDeliveryPolicy(db,tenantId,target.branchId,'share')
        : null
      if(policyLock&&!policyLock.branchFound)refuse('Order not found',404)
      let order = await readBill(db, tenantId, scope, id, input.expectedUpdatedAt, input.action !== 'preview')
      if(order.branchId!==target.branchId)refuse('SPLIT_CHANGED',409)
      // The type of the STORED order is the one that counts: the waiter never
      // splits a bill of a type his role does not take.
      if(!canActOnStoredOrderType(session,order.orderType))refuse('Order type not allowed',403,ORDER_TYPE_NOT_ALLOWED)
      requireBranchAccess(scope, order.branchId)
      if (!['open', 'closed'].includes(order.status) ||
        !((order.orderType === 'delivery' && !order.tableId) || (order.orderType === 'dine_in' && order.tableId))) {
        refuse('SPLIT_INELIGIBLE', 409)
      }
      if (order.tableId) {
        const tableQuery = db.select({ id: restaurantTables.id }).from(restaurantTables).where(and(
          eq(restaurantTables.tenantId, tenantId), eq(restaurantTables.id, order.tableId),
          eq(restaurantTables.currentOrderId, id), eq(restaurantTables.isActive, true),
        ))
        const [table] = await (input.action === 'preview' ? tableQuery : tableQuery.for('update'))
        if (!table) refuse('SPLIT_TABLE_CHANGED', 409)
      }
      const branchId = order.branchId
      const parent = and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.branchId, branchId),
        eq(restaurantOrders.id, id))
      async function record(actor: string, before: unknown, after: unknown) {
        await db.insert(activityLogs).values({ tenantId, userId: actor, entityType: 'restaurant_order',
          entityId: id, action: 'update', metadata: { operation: input.action, branchId, before, after } })
        deferIfCollecting(() => logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, { branchIds: [branchId] }))
      }
      if (input.action === 'undo') {
        if (!userId || !order.splitMode || order.saleId) refuse('SPLIT_UNDO_UNAVAILABLE', 409)
        const allocation = and(eq(restaurantBillParts.tenantId, tenantId), eq(restaurantBillParts.branchId, branchId),
          eq(restaurantBillParts.orderId, id))
        const parts = await db.select().from(restaurantBillParts).where(allocation).for('update')
        if (!parts.length || parts.some(p => p.pendingAttemptKey)) refuse('SPLIT_UNDO_UNAVAILABLE', 409)
        const [issued] = await db.select({ id: sales.id }).from(sales).where(and(
          eq(sales.tenantId, tenantId), eq(sales.branchId, branchId), eq(sales.restaurantOrderId, id),
          inArray(sales.restaurantBillPartId, parts.map(p => p.id)))).limit(1)
        if (issued) refuse('SPLIT_ALREADY_ISSUED', 409)
        const lines = await db.select().from(restaurantBillPartLines).where(and(
          eq(restaurantBillPartLines.tenantId, tenantId), eq(restaurantBillPartLines.branchId, branchId),
          eq(restaurantBillPartLines.orderId, id)))
        await db.delete(restaurantBillParts).where(allocation)
        const [saved] = await db.update(restaurantOrders).set({ splitMode: null, splitCurrency: null,
          splitAutomaticBatchId: null, splitAllocationDigest: null, updatedAt: nextBillVersion }).where(parent).returning()
        await record(userId, { order, parts, lines }, saved)
        return { branchId, result: { ...saved, split: null } }
      }
      const operation=input.action==='preview'?input.operation??'confirm':input.action
      const merge=operation==='merge_unpaid'
      const residual=merge||operation==='resplit_unpaid'
      if(residual && requirePermission(session,'manageSales'))refuse('SPLIT_MANAGER_REQUIRED',403)
      if(operation==='confirm')await assertUnpaid(db,order)
      const previewVersion = order.updatedAt.toISOString()
      const draft = order.orderType === 'delivery' &&
        (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified')
      const guarded = await commitDeliveryGuard(db, {
        tenantId, actorUserId: userId ?? session.user.id, order,
        policy: deliveryDecisionPolicyFromLock(policyLock),
        mode: userId ? 'commit' : 'preview',
      })
      order = guarded.order
      const previous=await readSplit(db,order)
      const issued=previous?.parts.filter(p=>p.saleId)??[]
      // A part whose invoice was voided stays in the history of the bill, but
      // its money is not live any more: the part that replaced it carries the
      // amount of the bill, so the voided part is left out of the money of the
      // bill. Its number stays reserved, so a part never takes it twice.
      const live=issued.filter(p=>!p.voided)
      const unpaid=previous?.parts.filter(p=>!p.saleId)??[]
      if(operation!=='confirm' && (!previous||previous.protected||!unpaid.length||
        (residual ? !issued.length || (merge?unpaid.length<2:unpaid.length!==1) : issued.length>0))){
        refuse('SPLIT_EDIT_UNAVAILABLE',409)
      }
      const mode='mode' in input?input.mode:'remaining'
      const priced = await priceBill(db, order,undefined,undefined,200)
      const { lines, header, currency } = priced
      if (!lines.length || lines.length > 200) refuse('SPLIT_LINE_LIMIT')
      const sources = await splitBillSources(db, order, priced)
      const basis=residual ? residualSources(currency,sources,unpaid.flatMap(p=>p.lines)) : sources
      const tip=residual ? sumMoney(unpaid.map(p=>p.tipAmount),currency) : order.tipAmount
      // Station 5.1: accepted service is allocated with the split. A residual
      // allocation carries exactly the unpaid service; issued shares stay fixed.
      const serviceTracked = priced.service.available
      const serviceInput = serviceTracked
        ? (residual ? sumMoney(unpaid.map(p=>p.serviceAmount??'0'),currency) : priced.service.amount)
        : undefined
      const reserved=new Set(issued.map(p=>p.partNo))
      let number=1
      const allocated=allocateBill(currency,basis,tip,'mode' in input?input:{mode:'equal',partCount:1},merge,serviceInput)
        .map(p=>{
          while(reserved.has(number))number++
          return {...p,mode,partNo:number++}
        })
      const provisional = draft && !userId
      const quotedFee = guarded.quotation?.deliveryFee
      const fee = provisional ? quotedFee ?? '0' : splitDeliveryFee(order)
      const fees = allocateDeliveryFee(currency, fee, live, allocated, mode === 'equal')
      const parts = allocated.map((part, i) => ({ ...part, ...fees[i], allocatedTotal: fees[i].total }))
      if(parts.length+issued.length>50 || [...parts,...issued].reduce((n,p)=>n+p.lines.length,0)>2000)refuse('SPLIT_LINE_LIMIT')
      const exactTotal = sumDecimals([...live, ...parts].map(part => part.total))
      const withFee = (total: string) => sumDecimals([total, fee])
      const combinedTotal = toDbAmount(exactTotal, currency, 11)
      if (compareMoneyExact(exactTotal, combinedTotal) !== 0 ||
          (!residual && compareMoneyExact(exactTotal, withFee(header.total)) !== 0) ||
          compareMoneyExact(exactTotal, withFee(order.total)) !== 0) {
        refuse('SPLIT_TOTAL_CHANGED', 409)
      }
      if (serviceTracked) {
        const exactService = sumDecimals([...live, ...parts].map(part => part.serviceAmount ?? '0'))
        const partsService = sumDecimals(parts.map(part => part.serviceAmount ?? '0'))
        if (compareMoneyExact(exactService, priced.service.amount) !== 0 ||
            compareMoneyExact(partsService, serviceInput ?? '0') !== 0) {
          refuse('SPLIT_TOTAL_CHANGED', 409)
        }
      }
      const expectedUpdatedAt = order.updatedAt.toISOString()
      const digest = (operation: string, version: string) => splitAllocationDigest({
        deliveryQuote: guarded.quotation?.quoteFingerprint,
        tenantId, branchId, orderId: id, operation, version,
        edit: merge ? 'merge' : residual ? 'resplit' : previous ? 'replace' : 'confirm',
        previousDigest: order.splitAllocationDigest, tableId: order.tableId, customerId: order.customerId,
        currency, sources, header, tip: order.tipAmount, parts,
        ...(serviceTracked ? { service: {
          policyRevision: order.servicePolicyRevision, rateBps: order.serviceRateBps,
          base: priced.service.base, amount: priced.service.amount, currency: priced.service.currency,
          removed: priced.service.removed, removalId: order.serviceRemovalId,
        } } : {}),
        discountType: order.discountType, discountValue: order.discountValue, discountReason: order.discountReason,
      })
      const previewDigest = digest('preview', previewVersion)
      if (input.action === 'preview') {
        if (provisional && quotedFee == null) {
          return { branchId, result: { preview: true, mode, expectedUpdatedAt, currency, previewDigest,
            parts: [], deliveryFee: null, code: guarded.quotation?.code ?? 'DELIVERY_NOT_CONFIRMED' } }
        }
        return { branchId, result: { preview: true, mode, expectedUpdatedAt, deliveryFee: fee,
          currency, originalTotal: toDbAmount(withFee(order.total), currency, 11), combinedTotal, parts:parts.map(p=>({...p,
            lines:p.lines.map(l=>({...l,allocatedCost:undefined}))})), previewDigest } }
      }
      if (!userId || previewDigest !== input.previewDigest) refuse('SPLIT_PREVIEW_CHANGED', 409)
      const stamp = await resolveBranch(db, tenantId, { kind: 'parent', table: 'restaurant_orders', id })
      if (stamp.branchId !== branchId) refuse('SPLIT_CHANGED', 409)
      const [version] = await db.update(restaurantOrders).set({ updatedAt: nextBillVersion })
        .where(parent).returning({ updatedAt: restaurantOrders.updatedAt })
      const allocationDigest = digest('confirmed', version.updatedAt.toISOString())
      const [saved] = await db.update(restaurantOrders).set({ splitMode: mode,
        splitCurrency: currency, splitAllocationDigest: allocationDigest }).where(parent).returning()
      if(unpaid.length)await db.delete(restaurantBillParts).where(and(eq(restaurantBillParts.tenantId,tenantId),
        eq(restaurantBillParts.branchId,branchId),eq(restaurantBillParts.orderId,id),inArray(restaurantBillParts.id,unpaid.map(p=>p.id))))
      const confirmed=parts.map(p=>({...p,id:(!residual&&unpaid.find(old=>old.partNo===p.partNo)?.id)||crypto.randomUUID()}))
      const lineIds=await insertSplitParts(db, { tenantId, branchId: stamp.branchId, orderId: id, actor: userId,
        currency, parts: confirmed, scope })
      const result = { ...saved, split: { mode, currency, allocationDigest, parts:confirmed.map(p=>({...p,lines:p.lines.map(l=>({...l,
        id:lineIds.get(p.id+':'+l.restaurantOrderItemId),
        allocatedCost:undefined}))})) } }
      await record(userId, {order,previous}, result)
      return { branchId, result }
    }
    if (input.action === 'preview') {
      return NextResponse.json((await withTenant(session, db => execute(db, scopeOf(session)))).result)
    }
    const actor = await resolveUserIdRequired(session)
    return await billCommand(request, session, actor, input.action==='merge_unpaid'?'restaurant.split.merge':input.action==='resplit_unpaid'?'restaurant.split.resplit':
      input.action==='undo'?'restaurant.split.undo':'restaurant.split.save', { id }, input, (db, scope) => execute(db, scope, actor))
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    if (error instanceof SplitError && error.message === 'SPLIT_GIFT_CARD') {
      const code = error.message
      return errorResponse(request, { error: code, code }, { status: 422, issue: { code } })
    }
    if (error instanceof SplitError || error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
      return NextResponse.json({ error: error instanceof SplitError ? error.message : 'SPLIT_INVALID_AMOUNT' }, { status: 400 })
    }
    throw error
  }
}
