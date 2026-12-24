import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { branches, posOfflineActions, posOfflineReviews, posOfflineActionEvents } from '@/lib/db/schema'
import { compareMoneyExact } from '@/lib/money'
import { validateBody } from '@/lib/validation/helpers'
import { terminalReport, type TerminalReport } from '@/lib/validation/schemas/offline-pos'
import { digest, fail, type Context } from './device'
import { lockCashIdentities } from './cash-guard'
import { validCap } from './credit'
import { canonical } from './queue'

export function assertTerminalDelivery(request:{restaurantOrderId?:string,expectedUpdatedAt?:string}|undefined,id:string,version:string){
  if(request?.restaurantOrderId!==id||request.expectedUpdatedAt!==version)fail(409,'DELIVERY_SETTLEMENT_REQUIRES_ONLINE')
}

const actions = posOfflineActions
const reviews = posOfflineReviews
const events = posOfflineActionEvents
type Attempt = typeof actions.$inferSelect
type Coverage = Pick<TerminalReport, 'coverageFrom' | 'coverageTo' | 'entries' | 'businessDate'>

export function classifyAttempt(action: Attempt, report: Coverage, recovery?: unknown) {
  const time = action.receivedAt.getTime()
  const start = Date.parse(report.coverageFrom)
  const end = Date.parse(report.coverageTo)
  if (time < start || time >= end) {
    return time >= start - 300000 && time < end + 300000 ? 'inconsistent' : 'unmatched'
  }
  if (action.terminalBusinessDate !== report.businessDate || !action.terminalReferenceNormalized) return 'inconsistent'
  const capture = (action.requestBody as {capture?:Record<string,unknown>}).capture ??
    (recovery as {terminalCapture?:Record<string,unknown>}|null)?.terminalCapture
  if (!capture || typeof capture.reference !== 'string' || capture.reference.toUpperCase() !== action.terminalReferenceNormalized ||
    capture.method !== action.terminalMethod || capture.terminalId !== action.terminalId ||
    capture.currency !== action.currency || capture.businessDate !== action.terminalBusinessDate ||
    typeof capture.amount !== 'string' || !action.amount || compareMoneyExact(capture.amount, action.amount) !== 0) return 'inconsistent'
  const found = report.entries.filter(entry => entry.reference === action.terminalReferenceNormalized)
  if (!found.length) return 'unmatched'
  const [entry] = found
  if (found.length !== 1 || entry.method !== action.terminalMethod || entry.currency !== action.currency ||
    !action.amount || compareMoneyExact(entry.amount, action.amount) !== 0) return 'inconsistent'
  return entry.outcome === 'approved' ? 'matched_approved' : 'matched_declined'
}

export async function lockTerminal(c: Pick<Context,'db'|'tenantId'>, terminalId: string) {
  const key = c.tenantId + ':offline-terminal:' + terminalId
  await c.db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key},0))`)
}

// Called only after the terminal advisory, before any opening/order lock.
export async function retainedReport(c:Pick<Context,'db'|'tenantId'>,action:Attempt) {
  if (!action.terminalId || !action.terminalBusinessDate) return null
  const instant=action.receivedAt.toISOString()
  const candidates = await c.db.select().from(events).where(and(eq(events.tenantId,c.tenantId),
    eq(events.branchId,action.branchId),eq(events.reportTerminalId,action.terminalId),
    eq(events.reportBusinessDate,action.terminalBusinessDate)))
    .orderBy(sql`(${events.coverageFrom} <= ${instant}::timestamptz and ${events.coverageTo} > ${instant}::timestamptz) desc`,
      sql`least(abs(extract(epoch from ${events.coverageFrom} - ${instant}::timestamptz)),abs(extract(epoch from ${events.coverageTo} - ${instant}::timestamptz)))`,asc(events.id)).limit(2)
  if (!candidates.length) return null
  const time = action.receivedAt.getTime()
  const exact = candidates.filter(r => +r.coverageFrom! <= time && time < +r.coverageTo!)
  const near = candidates.filter(r => +r.coverageFrom!-300000 <= time && time < +r.coverageTo!+300000)
  const report = exact[0] ?? near[0] ?? candidates[0]
  const state = exact.length > 1 ? 'inconsistent' : classifyAttempt(action,{
    businessDate:report.reportBusinessDate!,coverageFrom:report.coverageFrom!.toISOString(),
    coverageTo:report.coverageTo!.toISOString(),entries:(report.details as Coverage).entries,
  })
  return {state:state as MatchState,report}
}

// The unique index owns the tenant-wide reference, including branches hidden
// by RLS. Keep the write scoped and recover only that exact collision. A
// savepoint preserves the other matches and the original competing evidence.
type MatchState=ReturnType<typeof classifyAttempt>
type MatchFields=Pick<Attempt,'terminalMatchState'|'terminalReportEventId'|'terminalMatchedBy'|'terminalMatchedAt'>
export async function storeTerminalMatch(
  db:Context['db'], state:MatchState, reportId:string, actor:string,
  update:(fields:MatchFields)=>PromiseLike<unknown>,
):Promise<MatchState>{
  const write=(value:MatchState)=>{
    const matched=value==='matched_approved'||value==='matched_declined'
    return update({terminalMatchState:value,terminalReportEventId:reportId,
      terminalMatchedBy:matched?actor:null,terminalMatchedAt:matched?new Date():null})
  }
  if(state!=='matched_approved'){
    await write(state)
    return state
  }
  await db.execute(sql`SAVEPOINT terminal_approval`)
  try {
    await write(state)
  } catch (error) {
    const cause=(error as {cause?:{code?:string,constraint?:string}}).cause
    if(cause?.code!=='23505'||cause.constraint!=='offline_approved_once')throw error
    await db.execute(sql`ROLLBACK TO SAVEPOINT terminal_approval`)
    state='inconsistent'
    await write(state)
  }
  await db.execute(sql`RELEASE SAVEPOINT terminal_approval`)
  return state
}

export async function confirmReport(c: Context, request: Request) {
  if (requirePermission(c.session, 'manageSales')) return fail()
  const parsed = await validateBody(request, terminalReport)
  if (!parsed.success) return parsed.response
  const input = parsed.data
  const { branchId, terminalId, businessDate, decisionId, reportReference, entries } = input
  const { db, tenantId, userId } = c
  requireBranchAccess(scopeOf(c.session), branchId)
  const [branch] = await db.select({id:branches.id}).from(branches)
    .where(and(eq(branches.tenantId,tenantId),eq(branches.id,branchId)))
  if (!branch) return fail(404)
  if (entries.some(e => !validCap(e.currency,e.amount) || compareMoneyExact(e.amount,'0') <= 0)) return fail(422)
  const hash = digest(canonical({tenantId,userId,input}))
  const start = new Date(input.coverageFrom)
  const end = new Date(input.coverageTo)
  const scope = and(eq(actions.tenantId,tenantId),eq(actions.branchId,branchId),
    eq(actions.terminalId,terminalId),eq(actions.terminalBusinessDate,businessDate),
    inArray(actions.terminalMatchState,['awaiting_report','unmatched','inconsistent']),
    sql`${actions.receivedAt} >= ${new Date(+start-300000).toISOString()}::timestamptz
      and ${actions.receivedAt} < ${new Date(+end+300000).toISOString()}::timestamptz`)
  const join = and(eq(reviews.tenantId,tenantId),eq(reviews.branchId,branchId),
    eq(reviews.actionId,actions.id),isNull(reviews.resolvedAt))
  const discover=()=>db.select({id:actions.clientOrderId,actionId:actions.id,reviewId:reviews.id})
    .from(actions).innerJoin(reviews,join).where(scope).limit(501)
  const keys=await discover()
  if (keys.length > 500) return fail(409)
  const bills = new Set(keys.map(k => k.id))
  await lockCashIdentities(db,tenantId,[...bills])
  await lockTerminal(c,terminalId)
  const [prior] = await db.select().from(events).where(and(eq(events.tenantId,tenantId),
    eq(events.branchId,branchId),eq(events.decisionId,decisionId)))
  if (prior) return prior.decisionHash === hash ? NextResponse.json(prior.decisionResult) : fail(422)

  // Registration can commit while discovery waits for the terminal. Never
  // take an action/review lock before owning its bill identity (006 steps 1,3).
  const lockedKeys=new Set(keys.map(k=>k.id+':'+k.actionId+':'+k.reviewId))
  const check=await discover()
  if(check.length!==keys.length||check.some(k=>!lockedKeys.has(k.id+':'+k.actionId+':'+k.reviewId))){
    return fail(409,'STALE_TERMINAL_REPORT')
  }
  const current = await db.select({action:actions,review:reviews}).from(actions).innerJoin(reviews,join)
    .where(and(scope,inArray(actions.clientOrderId,[...bills]))).orderBy(asc(actions.id)).limit(501).for('update')
  const versions = new Map(input.reviews.map(r => [r.reviewId,r.expectedReviewVersion]))
  if (versions.size !== input.reviews.length || current.length !== versions.size || current.length !== keys.length ||
      current.some(({action,review}) => !bills.has(action.clientOrderId) || versions.get(review.id) !== String(review.revision))) {
    return fail(409,'STALE_TERMINAL_REPORT')
  }
  const outcomes = current.map(({action,review}) => ({
    actionId:action.id, reviewId:review.id, revision:review.revision+1,
    state:classifyAttempt(action,input,review.confirmedSnapshot) as MatchState,
  }))
  // A single report entry cannot choose between competing originals.
  const claims = new Map<string,number>()
  for(const [index,outcome] of outcomes.entries()){
    if(outcome.state!=='matched_approved')continue
    const reference=current[index].action.terminalReferenceNormalized!
    const first=claims.get(reference)
    if(first===undefined)claims.set(reference,index)
    else outcomes[first].state=outcome.state='inconsistent'
  }
  // The report FK is initially deferred. Finalize the classifications
  // before recording the immutable event and its idempotent response.
  const reportId=crypto.randomUUID()
  for(const outcome of outcomes){
    outcome.state=await storeTerminalMatch(db,outcome.state,reportId,userId,fields=>
      db.update(posOfflineActions).set(fields).where(and(eq(actions.tenantId,tenantId),
        eq(actions.branchId,branchId),eq(actions.id,outcome.actionId))))
  }
  const count = (state:string) => outcomes.filter(o => o.state === state).length
  const result = { reportReference,terminalId,businessDate,coverageFrom:input.coverageFrom,coverageTo:input.coverageTo,
    outstandingFollowUp:outcomes.map(o=>o.reviewId),reviewed:current.length,matchedApproved:count('matched_approved'),matchedDeclined:count('matched_declined'),
    unmatched:count('unmatched'),inconsistent:count('inconsistent'),outcomes }
  const [event] = await db.insert(posOfflineActionEvents).values({
    id:reportId,tenantId,branchId,actorUserId:userId,eventType:'terminal_report',decisionId,decisionHash:hash,decisionResult:result,
    reportReference,reportTerminalId:terminalId,reportBusinessDate:businessDate,coverageFrom:start,coverageTo:end,
    reportDigest:digest(canonical({entries,terminalId,businessDate,start:start.toISOString(),end:end.toISOString()})),
    details:{entries,reason:input.reason},
  }).onConflictDoNothing().returning({id:events.id})
  // Duplicate report identities can belong to a branch hidden by RLS.
  // fail() aborts the whole transaction, including tentative action updates.
  if(!event)return fail(409)
  for (const outcome of outcomes) {
    const { state, revision, actionId, reviewId } = outcome
    const matched = state === 'matched_approved' || state === 'matched_declined'
    const now = new Date()
    await db.update(posOfflineReviews).set({revision,updatedAt:now,flaggedAt:matched?null:sql`coalesce(${reviews.flaggedAt},now())`})
      .where(and(eq(reviews.tenantId,tenantId),eq(reviews.branchId,branchId),eq(reviews.id,reviewId)))
    await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId,reviewId,actorUserId:userId,reviewRevision:revision,
      eventType:'terminal_match',details:{state,reportEventId:event.id}})
  }
  return NextResponse.json(result)
}
