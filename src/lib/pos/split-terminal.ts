import { errorResponse } from '@/lib/errors/response'
import {priorLateCash} from './offline/late-report'
import type {LatePosting} from './offline/settlement'
import { z } from 'zod'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {priceRedemption} from '@/lib/sales/loyalty-redemption'
import {invoiceAfterRedemption} from '@/lib/sales/invoice-total'
import { posOpeningEntries,posClosingEntries,posClosingReconciliation,customers,activityLogs, restaurantBillParts, restaurantBillPartLines, restaurantOrders, sales } from '@/lib/db/schema'
import { compareMoneyExact, toMinor, subMoney } from '@/lib/money'
import { branchFilter, requireBranchAccess, type BranchScope, COMPANY_SCOPE, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { AbortWrite, hashRequest } from '@/lib/idempotency'
import { planSplitTenders } from '@/lib/sales/tenders'
import { type Bill, nextBillVersion, readSplit, refuse, splitSettlementResult, unsettledSplitParts } from './restaurant-bill'
import { partReservationError, partReservationIssue } from './split-issuance'
import { splitPartServiceEvidence, splitPartServiceTerms, verifySplitPartService } from './split-service'

import { terminalLeg, recordEvidence, resolvePayment, applyTerminalCommand, physical, type Evidence, type Resolution } from './terminal-attempt-core'

const money=z.string().regex(/^\d{1,11}(\.\d{1,3})?$/)
const key=z.string().uuid()
const protection=z.object({action:z.literal('protect_payment'),attemptKey:key,
  operation:z.enum(['pos_settlement','orders_settlement','later_collection']),expectedUpdatedAt:z.string().datetime().optional(),
  restaurantBillPartId:key.optional(),saleId:key.optional(),expectedOutstanding:money.optional(),posOpeningEntryId:key.optional(),
  allocationDigest:z.string().regex(/^[a-f0-9]{64}$/),currency:z.string().length(3),allocatedTotal:money.optional(),
  additionalTipAmount:money.default('0'),creditAmount:money.default('0'),loyaltyPointsRedeemed:z.number().int().nonnegative().default(0),
  serviceAmount:money.optional(),serviceBase:money.optional(),
  serviceRateBps:z.number().int().min(0).max(10000).optional(),
  servicePolicyRevision:z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),
  serviceRemovalId:key.optional(),
  total:money,payments:z.array(terminalLeg).min(1).max(20)}).strict()
export const terminalCommand=z.discriminatedUnion('action',[protection,recordEvidence,resolvePayment])
type Terms=z.infer<typeof protection>
export { physical, terminalState } from './terminal-attempt-core'
export type { Resolution } from './terminal-attempt-core'
export function terminalReferenceConflict(request: Request, error: unknown) {
  // Drizzle wraps the driver error in cause.
  const seen = new Set<unknown>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const pg = error as { code?: string; constraint?: string; cause?: unknown }
    if (pg.code === '23505' && pg.constraint === 'split_terminal_assignment') {
      const code = 'SPLIT_TERMINAL_REFERENCE_USED'
      return errorResponse(request, { code, error: 'This payment reference has already been used on this terminal.' },
        { status: 409, issue: { code } })
    }
    error = pg.cause
  }
  return null
}

// Only an authenticated internal dispatch can bind a manager decision.
export const managerResolutions=new WeakMap<Request,Resolution>()
export type Attempt={openingId?:string;redemption?:Awaited<ReturnType<typeof priceRedemption>>;terms:Terms;actor:string;revision:number;intentDigest:string;results:Record<number,Evidence>;state:string;version:string}
export async function updateAttempt(request:Request,db:TenantDb,scope:BranchScope,order:Bill,input:z.infer<typeof terminalCommand>,actor:string,manager:boolean){
  const {tenantId,branchId,id}=order
  requireBranchAccess(scope, branchId)
  const noKeyUpdate=input.action==='protect_payment'&&input.operation==='later_collection'
  const where=and(eq(restaurantBillParts.tenantId,tenantId),eq(restaurantBillParts.branchId,branchId),eq(restaurantBillParts.orderId,id))
  const rows=await db.select().from(restaurantBillParts).where(where).orderBy(restaurantBillParts.partNo).for(noKeyUpdate?'no key update':'update')
  const current=rows.find(p=>p.pendingAttemptKey)
  let attempt:Attempt
  let partId:string
  if(input.action==='protect_payment'){
    // An unconfirmed delivery has no accepted charge: no terminal collection
    // may start for it (spec AC-022, AC-064; T049).
    if(order.orderType==='delivery'&&(order.deliveryPolicyState==='draft'||order.deliveryPolicyState==='unclassified'))
      refuse('Delivery not confirmed',409,'DELIVERY_NOT_CONFIRMED')
    const later=input.operation==='later_collection'
    if(current || input.currency!==order.splitCurrency || order.splitAllocationDigest!==input.allocationDigest ||
      !input.payments.some(physical)||input.payments.some(l=>physical(l)&&(!l.terminalId||!l.businessDate)))refuse('SPLIT_TERMS',409)
    const [used]=await db.select({id:activityLogs.id}).from(activityLogs).where(and(eq(activityLogs.tenantId,tenantId),
      eq(activityLogs.entityType,'restaurant_order'),sql`${activityLogs.metadata} ? 'attemptKey' and ${activityLogs.metadata}->>'attemptKey'=${input.attemptKey}`)).limit(1)
    if(used)refuse('SPLIT_KEY_USED',409)
    const invoices=await db.select().from(sales).where(and(eq(sales.tenantId,tenantId),eq(sales.branchId,branchId),
      eq(sales.restaurantOrderId,id),eq(sales.isReturn,false)))
    const invoice=invoices.find(i=>i.id===input.saleId)
    const part=rows.find(p=>p.id===(later?invoice?.restaurantBillPartId:input.restaurantBillPartId))
    if(input.operation==='orders_settlement'&&order.status!=='closed')refuse('SPLIT_CHANGED',409)
    if(later?(input.restaurantBillPartId||input.allocatedTotal):input.saleId||input.expectedOutstanding)refuse('SPLIT_TERMS')
    if(!later&&(order.status!=='open'&&order.status!=='closed'))refuse('SPLIT_CHANGED',409)
    if(!part || (later ? !invoice||!input.expectedOutstanding||input.payments.length!==1||
      compareMoneyExact(input.total,input.expectedOutstanding)>0 : !input.expectedUpdatedAt||!input.allocatedTotal||
      compareMoneyExact(part.total,input.allocatedTotal)!==0||invoices.some(i=>i.restaurantBillPartId===part.id)))refuse('SPLIT_CHANGED',409)
    // The accepted service of the part is bound to the protected terms: the
    // client cannot substitute a share, and a legacy part carries no service.
    const partLines=await db.select({serviceEligibleBase:restaurantBillPartLines.serviceEligibleBase})
      .from(restaurantBillPartLines).where(and(eq(restaurantBillPartLines.tenantId,tenantId),
        eq(restaurantBillPartLines.branchId,branchId),eq(restaurantBillPartLines.orderId,id),
        eq(restaurantBillPartLines.partId,part.id)))
    const expectedService=splitPartServiceEvidence(order,part,partLines,input.currency)
    const serviceIssue=verifySplitPartService(expectedService,order.orderType==='dine_in',input)
    if(serviceIssue)refuse(serviceIssue.message,serviceIssue.status,serviceIssue.code)
    const serviceTerms=splitPartServiceTerms(order,part,partLines,input.currency)
    if(later && invoice){
      const [locked]=await db.select().from(sales).where(and(eq(sales.tenantId,tenantId),
        eq(sales.id,invoice.id),eq(sales.branchId,branchId))).for('update')
      if(!locked||locked.status==='void')refuse('SPLIT_CHANGED',409)
      const allocations=await withScopeElevated(db as unknown as ScopeElevationClient,()=>
        readSalePaymentAllocations({elevated:true},COMPANY_SCOPE,db,tenantId,locked.id,input.currency))
      const {outstanding}=saleOutstanding(locked.total,allocations,input.currency)
      if(compareMoneyExact(outstanding,input.expectedOutstanding!)!==0)refuse('SPLIT_CHANGED',409)
    }
    if (later && (input.loyaltyPointsRedeemed > 0 || compareMoneyExact(input.creditAmount, '0') !== 0 ||
      compareMoneyExact(input.additionalTipAmount, '0') !== 0)) refuse('SPLIT_TERMS')
    const member=input.loyaltyPointsRedeemed && order.customerId?await db.query.customers.findFirst({where:and(eq(customers.tenantId,tenantId),
      eq(customers.id,order.customerId))}):null
    const preTipPayable = subMoney(part.total, part.tipAmount, input.currency)
    const redemption = input.loyaltyPointsRedeemed
      ? await priceRedemption(db, tenantId, member, input.loyaltyPointsRedeemed, input.currency, preTipPayable)
      : undefined
    if (redemption && 'error' in redemption) refuse(redemption.error!, 400, redemption.code)
    if(!later&&compareMoneyExact(input.total,invoiceAfterRedemption(part.total,'0','0',redemption?.value??'0',
      input.additionalTipAmount,input.currency))!==0)refuse('SPLIT_TOTAL_CHANGED',409)
    const plan=planSplitTenders({tenders:input.payments,total:input.total,creditUsed:input.creditAmount,
      customerId:order.customerId,currency:input.currency},later?'later':'issue')
    if(!plan.ok)refuse(plan.error.code)
    partId=part.id
    // lockTableBillWrites already locked open shifts before the order.
    // For issuance without a named opening, match checkout's newest-shift order.
    const [opening]=await db.select({id:posOpeningEntries.id}).from(posOpeningEntries).where(and(
      eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.userId,actor),
      eq(posOpeningEntries.status,'open'),input.posOpeningEntryId?eq(posOpeningEntries.id,input.posOpeningEntryId):undefined))
      .orderBy(...(later ? [posOpeningEntries.id] : [desc(posOpeningEntries.openingTime), desc(posOpeningEntries.id)])).limit(1)
    if(!opening&&(input.posOpeningEntryId||input.payments.some(l=>l.method==='cash')))refuse('SHIFT_NOT_OPEN',409)
    if (!later) {
      const code = await partReservationIssue(db, order, partId, { shiftId: opening?.id })
      if (code) throw new AbortWrite(partReservationError(request, code))
    }
    const terms={...input,...serviceTerms}
    attempt={openingId:opening?.id,actor,redemption,terms,revision:1,results:{},state:'pending',version:'',
      intentDigest:hashRequest('restaurant.split.protect',{tenantId,id,partId},terms)}
  }else{
    if(!current||current.pendingAttemptKey!==input.attemptKey)refuse('SPLIT_ATTEMPT_CHANGED',409)
    partId=current.id
    attempt=current.pendingAttempt as Attempt
    if(attempt.revision!==input.expectedAttemptRevision||attempt.version!==order.updatedAt.toISOString())refuse('SPLIT_REVISION',409)
    applyTerminalCommand(attempt,input,actor,manager,refuse)
  }
  const [version]=await db.update(restaurantOrders).set({updatedAt:nextBillVersion}).where(and(eq(restaurantOrders.tenantId,tenantId),
    eq(restaurantOrders.branchId,branchId),eq(restaurantOrders.id,id))).returning({at:restaurantOrders.updatedAt})
  attempt.version=version.at.toISOString()
  const released=['declined','compensated'].includes(attempt.state)
  await db.update(restaurantBillParts).set({pendingAttemptKey:released?null:input.attemptKey,pendingAttempt:released?null:attempt})
    .where(and(where,eq(restaurantBillParts.id,partId)))
  await db.insert(activityLogs).values({tenantId,userId:actor,entityId:id,entityType:'restaurant_order',action:'update',
    metadata:{attemptKey:input.attemptKey,branchId,command:input,attempt,
      ...(released?{closed:{state:attempt.state,attemptKey:input.attemptKey,attemptRevision:attempt.revision}}:{})}})
  return {attemptKey:input.attemptKey,attemptRevision:attempt.revision,state:attempt.state,
    intentDigest:attempt.intentDigest,updatedAt:attempt.version,terminalLegs:attempt.terms.payments}
}

export function approvedAttempt(raw:unknown,key:string|null|undefined,actor:string,digest:string|undefined,version:string,decision?:Resolution){
  const attempt=raw as Attempt|null
  if(!attempt||attempt.version!==version||attempt.terms.attemptKey!==key||attempt.intentDigest!==digest)
    refuse('SPLIT_APPROVAL_REQUIRED',409)
  if(!decision){
    if(attempt.state!=='approved'||attempt.actor!==actor)refuse('SPLIT_APPROVAL_REQUIRED',409)
    return attempt
  }
  if(decision.decision!=='verified_approved'||decision.attemptKey!==key||
    decision.expectedAttemptRevision!==attempt.revision)refuse('SPLIT_REVISION',409)
  const seen=new Set<number>()
  for(const row of decision.terminalResults){
    const leg=attempt.terms.payments[row.legIndex]
    const prior=attempt.results[row.legIndex]
    if(!leg||!physical(leg)||row.result!=='approved'||row.compensation||seen.has(row.legIndex)||
      row.method!==leg.method||row.terminalId!==leg.terminalId||row.businessDate!==leg.businessDate||
      row.currency!==attempt.terms.currency||compareMoneyExact(row.amount,leg.amount)!==0||
      (prior?.outcome==='approved'&&(prior.reference!==row.reference||compareMoneyExact(prior.actualAmount,row.amount)!==0)))
      refuse('SPLIT_EVIDENCE',409)
    seen.add(row.legIndex)
    attempt.results[row.legIndex]={...row,outcome:'approved',actualAmount:row.amount}
  }
  if(seen.size!==attempt.terms.payments.filter(physical).length)refuse('SPLIT_EVIDENCE',409)
  return {...attempt,state:'approved',revision:attempt.revision+1}
}

export type ClosedAttempt = {state:string;attemptKey:string;attemptRevision:number;saleId?:string;paymentId?:string|null}

export async function appliedSettlementResult(db:TenantDb,order:Parameters<typeof readSplit>[1],
  closed:ClosedAttempt){
  if(closed.state!=='applied'||!closed.saleId)return closed
  const split=await readSplit(db,order)
  return splitSettlementResult(closed.saleId, unsettledSplitParts(split?.parts ?? []), closed)
}

// A manager can settle under a separate key. The cashier still owns the original attempt.
export async function recoveredSettlement(db:TenantDb,tenantId:string,scope:BranchScope,actor:string,
  key:string,intentDigest:string|undefined,target:{orderId?:string;partId?:string;saleId?:string}){
  const [row]=await db.select({metadata:activityLogs.metadata,order:{tenantId:restaurantOrders.tenantId,
    branchId:restaurantOrders.branchId,id:restaurantOrders.id,splitMode:restaurantOrders.splitMode,
    splitCurrency:restaurantOrders.splitCurrency,splitAllocationDigest:restaurantOrders.splitAllocationDigest}})
    .from(activityLogs).innerJoin(restaurantOrders,and(
      eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,activityLogs.entityId),
      branchFilter(scope,restaurantOrders.branchId))).where(and(eq(activityLogs.tenantId,tenantId),
      eq(activityLogs.entityType,'restaurant_order'),sql`${activityLogs.metadata} ? 'attemptKey' and ${activityLogs.metadata}->>'attemptKey'=${key}
        and ${activityLogs.metadata} ? 'closed'`)).limit(1)
  if(!row)return null
  const {attempt,closed}=row.metadata as {attempt:Attempt;closed:ClosedAttempt}
  if(attempt.actor!==actor)refuse('Forbidden',403)
  if(attempt.intentDigest!==intentDigest||attempt.terms.saleId!==target.saleId||
    (!target.saleId&&(row.order.id!==target.orderId||attempt.terms.restaurantBillPartId!==target.partId)))
    refuse('SPLIT_TERMS',422)
  if(closed.state!=='applied'||!closed.saleId)refuse('SPLIT_ATTEMPT_CLOSED',409)
  return {branchId:row.order.branchId,result:await appliedSettlementResult(db,row.order,{...closed,attemptKey:key})}
}

export async function recordAppliedAttempt(db:TenantDb,order:Bill,attempt:Attempt,actor:string,saleId:string,
  decision?:Resolution,paymentId?:string|null,late?:LatePosting){
  if(late&&!late.result)refuse('POSTING_REQUIRED',409)
  const attemptKey=attempt.terms.attemptKey
  await db.insert(activityLogs).values({tenantId:order.tenantId,userId:actor,entityId:order.id,
    entityType:'restaurant_order',action:'update',metadata:{attemptKey,branchId:order.branchId,attempt,command:decision,
      ...(late?{late:{...late,...late.result,openingEntryId:attempt.openingId,cashReceivedSeparately:decision?.cashReceivedSeparately??'0'}}:{}),
      closed:{state:'applied',attemptKey,attemptRevision:attempt.revision,saleId,paymentId}}})
}

// Bound only by the authenticated review adapter. Both writers revalidate the
// protected attempt and its revision after taking the opening lock.
export const reviewOrigins=new WeakMap<Request,{actor:string;openingId?:string;branchId:string;customerId:string|null;terms:Terms}>()
export async function reviewedShift(db:TenantDb,tenantId:string,request:Request){
  const origin=reviewOrigins.get(request)
  const decision=managerResolutions.get(request)
  if(!origin?.openingId||!decision)return
  const {branchId,openingId,actor,customerId,terms}=origin
  const [opening]=await db.select().from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
    eq(posOpeningEntries.branchId,branchId),eq(posOpeningEntries.userId,actor),eq(posOpeningEntries.id,openingId))).for('no key update')
  if(!opening)refuse('SPLIT_OPENING_CHANGED',409)
  const shift={kind:'shift' as const,branchId,warehouseId:opening.warehouseId,openingId,actor}
  if(opening.status==='open')return {...shift,late:undefined}
  if(opening.status!=='closed')refuse('SPLIT_OPENING_CHANGED',409)
  const [closing]=await db.select().from(posClosingEntries).where(and(eq(posClosingEntries.tenantId,tenantId),
    eq(posClosingEntries.branchId,branchId),eq(posClosingEntries.openingEntryId,openingId),
    eq(posClosingEntries.posProfileId,opening.posProfileId),eq(posClosingEntries.status,'submitted'))).for('update')
  if(!closing?.submittedAt)refuse('SPLIT_CLOSING_REQUIRED',409)
  const closingEntryId=closing.id
  const currency=terms.currency
  const planned=planSplitTenders({tenders:terms.payments,total:terms.total,creditUsed:terms.creditAmount,
    customerId,currency},terms.operation==='later_collection'?'later':'issue')
  if(!planned.ok)refuse(planned.error.code)
  const retainedCash=subMoney(planned.plan.cashTendered,planned.plan.change,currency)
  const cashAlreadyCounted=decision.cashAlreadyCounted??'0'
  const separate=decision.cashReceivedSeparately??'0'
  const counted=toMinor(cashAlreadyCounted,currency)
  if(counted+toMinor(separate,currency)!==toMinor(retainedCash,currency))refuse('SPLIT_CASH_EVIDENCE',409)
  const previouslyCounted=await priorLateCash(db,tenantId,branchId,closingEntryId,currency)
  if(counted>BigInt(0)){
    const [drawer]=await db.select().from(posClosingReconciliation).where(and(eq(posClosingReconciliation.tenantId,tenantId),
      eq(posClosingReconciliation.closingEntryId,closingEntryId),eq(posClosingReconciliation.paymentMethod,'cash'))).for('share')
    if(!drawer||counted+toMinor(previouslyCounted,currency)>toMinor(drawer.actualAmount,currency)-toMinor(drawer.expectedAmount,currency))
      refuse('COUNT_NOT_EVIDENCED',409)
  }
  const late:LatePosting={closingEntryId,cashAlreadyCounted,previouslyCounted,decisionId:decision.decisionId,
    tender:terms.payments.every(physical)?terms.payments[0].method:undefined,amount:terms.total}
  return {...shift,late}
}
