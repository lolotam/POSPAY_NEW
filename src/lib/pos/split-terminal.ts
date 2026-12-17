import { errorResponse } from '@/lib/errors/response'
import {priorLateCash} from './offline/late-report'
import type {LatePosting} from './offline/settlement'
import { z } from 'zod'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {priceRedemption} from '@/lib/sales/loyalty-redemption'
import {invoiceAfterRedemption} from '@/lib/sales/invoice-total'
import { posOpeningEntries,posClosingEntries,posClosingReconciliation,customers,activityLogs, restaurantBillParts, restaurantOrders, sales } from '@/lib/db/schema'
import { compareMoneyExact, toMinor, subMoney, sumMoney } from '@/lib/money'
import { branchFilter, requireBranchAccess, type BranchScope, COMPANY_SCOPE, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { AbortWrite, hashRequest } from '@/lib/idempotency'
import { planSplitTenders } from '@/lib/sales/tenders'
import { type Bill, nextBillVersion, readSplit, refuse, splitSettlementResult, unsettledSplitParts } from './restaurant-bill'
import { partReservationError, partReservationIssue } from './split-issuance'

const money=z.string().regex(/^\d{1,11}(\.\d{1,3})?$/)
const key=z.string().uuid()
const identity={terminalId:z.string().trim().min(1).max(64),businessDate:z.iso.date()}
const leg=z.object({method:z.enum(['cash','card','knet','bank_transfer','credit','gift_card']),amount:money,
  terminalId:identity.terminalId.optional(),businessDate:identity.businessDate.optional(),giftCardId:key.optional()}).strict()
const protection=z.object({action:z.literal('protect_payment'),attemptKey:key,
  operation:z.enum(['pos_settlement','orders_settlement','later_collection']),expectedUpdatedAt:z.string().datetime().optional(),
  restaurantBillPartId:key.optional(),saleId:key.optional(),expectedOutstanding:money.optional(),posOpeningEntryId:key.optional(),
  allocationDigest:z.string().regex(/^[a-f0-9]{64}$/),currency:z.string().length(3),allocatedTotal:money.optional(),
  additionalTipAmount:money.default('0'),creditAmount:money.default('0'),loyaltyPointsRedeemed:z.number().int().nonnegative().default(0),
  total:money,payments:z.array(leg).min(1).max(20)}).strict()
const revision={attemptKey:key,expectedAttemptRevision:z.number().int().positive()}
const result={legIndex:z.number().int().min(0).max(19),...identity,currency:z.string().length(3),reference:z.string().trim().min(1).max(255)}
export const terminalCommand=z.discriminatedUnion('action',[protection,
  z.object({action:z.literal('record_terminal_evidence'),...revision,...result,actualAmount:money,
    outcome:z.enum(['approved','declined','unknown','partial']),capturedAt:z.string().datetime({offset:true}),
    approvalCode:z.string().regex(/^[A-Za-z0-9-]{1,32}(?![\s\S])/, 'INVALID_APPROVAL_CODE').optional()}).strict(),
  z.object({action:z.literal('resolve_terminal_payment'),...revision,decisionId:key,
    decision:z.enum(['verified_approved','verified_declined','verified_compensated','review_required']),
    cashAlreadyCounted:money.optional(),cashReceivedSeparately:money.optional(),cashReceived:money.optional(),cashReturned:money.optional(),
    evidenceReference:z.string().trim().min(1).max(255),reason:z.string().trim().min(1).max(500),
    terminalResults:z.array(z.object({...result,method:z.enum(['card','knet']),amount:money,result:z.enum(['approved','declined']),
      compensation:z.object({kind:z.enum(['reversal','refund']),reference:z.string().trim().min(1),originalReference:z.string().min(1),
        amount:money,currency:z.string(),status:z.literal('confirmed'),completedAt:z.string().datetime({offset:true})}).strict().optional()
    }).strict()).max(20)}).strict()
])
type Terms=z.infer<typeof protection>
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

type Evidence={outcome:string;reference:string;actualAmount:string;currency:string}
export type Resolution=Extract<z.infer<typeof terminalCommand>,{action:'resolve_terminal_payment'}>
// Only an authenticated internal dispatch can bind a manager decision.
export const managerResolutions=new WeakMap<Request,Resolution>()
export type Attempt={openingId?:string;redemption?:Awaited<ReturnType<typeof priceRedemption>>;terms:Terms;actor:string;revision:number;intentDigest:string;results:Record<number,Evidence>;state:string;version:string}
export const physical=(l:{method:string})=>l.method==='card'||l.method==='knet'
export function terminalState(legs:{method:string;amount:string}[],results:Record<number,Evidence>,currency:string){
  const states=legs.map((leg,i)=>{
    if(!physical(leg))return null
    const row=results[i]
    if(!row)return 'pending'
    if(row.currency!==currency)return 'review'
    if(row.outcome==='declined'&&compareMoneyExact(row.actualAmount,'0')===0)return 'declined'
    return row.outcome==='approved'&&compareMoneyExact(row.actualAmount,leg.amount)===0?'approved':'review'
  }).filter(Boolean)
  if(states.includes('review'))return 'review'
  if(states.includes('pending'))return 'pending'
  if(states.every(s=>s==='declined'))return 'declined'
  return states.every(s=>s==='approved')?'approved':'review'
}

export async function updateAttempt(request:Request,db:TenantDb,scope:BranchScope,order:Bill,input:z.infer<typeof terminalCommand>,actor:string,manager:boolean){
  const {tenantId,branchId,id}=order
  requireBranchAccess(scope, branchId)
  const where=and(eq(restaurantBillParts.tenantId,tenantId),eq(restaurantBillParts.branchId,branchId),eq(restaurantBillParts.orderId,id))
  const rows=await db.select().from(restaurantBillParts).where(where).orderBy(restaurantBillParts.partNo).for('update')
  const current=rows.find(p=>p.pendingAttemptKey)
  let attempt:Attempt
  let partId:string
  if(input.action==='protect_payment'){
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
    attempt={openingId:opening?.id,actor,redemption,terms:input,revision:1,results:{},state:'pending',version:'',
      intentDigest:hashRequest('restaurant.split.protect',{tenantId,id,partId},input)}
  }else{
    if(!current||current.pendingAttemptKey!==input.attemptKey)refuse('SPLIT_ATTEMPT_CHANGED',409)
    partId=current.id
    attempt=current.pendingAttempt as Attempt
    if(attempt.revision!==input.expectedAttemptRevision||attempt.version!==order.updatedAt.toISOString())refuse('SPLIT_REVISION',409)
    if(input.action==='resolve_terminal_payment'?!manager:actor!==attempt.actor&&!manager)refuse('Forbidden',403)
    const legs=attempt.terms.payments
    const check=(row:{legIndex:number;terminalId:string;businessDate:string})=>{
      const original=legs[row.legIndex]
      if(!original||!physical(original)||original.terminalId!==row.terminalId||original.businessDate!==row.businessDate)refuse('SPLIT_LEG')
      return original
    }
    if(input.action==='record_terminal_evidence'){
      check(input)
      if(attempt.results[input.legIndex]||attempt.state!=='pending')refuse('SPLIT_REVIEW_REQUIRED',409)
      attempt.results[input.legIndex]=input
      const state=terminalState(legs,attempt.results,attempt.terms.currency)
      attempt.state=state==='declined'&&legs.some(leg=>leg.method==='cash'&&compareMoneyExact(leg.amount,'0')>0)
        ?'review':state
    }else if(input.decision==='review_required')attempt.state='review'
    else{
      const cash=sumMoney(legs.filter(l=>l.method==='cash').map(l=>l.amount),attempt.terms.currency)
      if(input.decision==='verified_compensated' && (input.cashReceived===undefined||input.cashReturned===undefined||
        compareMoneyExact(input.cashReceived,input.cashReturned)!==0||compareMoneyExact(input.cashReceived,cash)>0))
        refuse('SPLIT_RESTITUTION')
      if(input.decision==='verified_declined' && (compareMoneyExact(input.cashReceived??'0','0')!==0 ||
        (compareMoneyExact(cash,'0')>0 && input.cashReceived===undefined)))refuse('SPLIT_RESTITUTION')
      const reversals=new Set<string>()
      const approvals=new Set(input.terminalResults.filter(row=>row.result==='approved').map(row=>row.reference))
      const seen=new Set<number>()
      for(const row of input.terminalResults){
        const original=check(row)
        const prior=attempt.results[row.legIndex]
        if(row.result==='declined'&&compareMoneyExact(row.amount,'0')!==0)refuse('SPLIT_EVIDENCE')
        if(seen.has(row.legIndex)||row.method!==original.method||row.currency!==attempt.terms.currency||
          (prior?.outcome==='approved'&&(row.result!=='approved'||prior.reference!==row.reference||
            compareMoneyExact(prior.actualAmount,row.amount)!==0)))refuse('SPLIT_EVIDENCE')
        seen.add(row.legIndex)
        if(input.decision==='verified_compensated'&&row.result==='approved'){
          const c=row.compensation
          if(!c||reversals.has(c.reference)||approvals.has(c.reference)||c.originalReference!==row.reference||c.currency!==row.currency||
            compareMoneyExact(c.amount,row.amount)!==0)refuse('SPLIT_RESTITUTION')
          reversals.add(c.reference)
        }else if(row.compensation)refuse('SPLIT_EVIDENCE')
        attempt.results[row.legIndex]={...row,outcome:row.result,actualAmount:row.result==='approved'?row.amount:'0'}
      }
      if(seen.size!==legs.filter(physical).length)refuse('SPLIT_EVIDENCE')
      const state=terminalState(legs,attempt.results,attempt.terms.currency)
      if(input.decision==='verified_compensated')attempt.state='compensated'
      else if(input.decision==='verified_'+state)attempt.state=state
      else refuse('SPLIT_EVIDENCE')
    }
    attempt.revision++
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
