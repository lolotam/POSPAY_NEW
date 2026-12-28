import { z } from 'zod'
import { compareMoneyExact, sumMoney } from '@/lib/money'

const money=z.string().regex(/^\d{1,11}(\.\d{1,3})?$/)
const key=z.string().uuid()
const identity={terminalId:z.string().trim().min(1).max(64),businessDate:z.iso.date()}
export const terminalLeg=z.object({method:z.enum(['cash','card','knet','bank_transfer','credit','gift_card']),amount:money,
  terminalId:identity.terminalId.optional(),businessDate:identity.businessDate.optional(),giftCardId:key.optional()}).strict()
export const protectionFields = {
  action: z.literal('protect_payment'), attemptKey: key, currency: z.string().length(3),
  // The total the attempt protects is the money that is due after the deposit of
  // the appointment: the tenders of the sale cover it, while the invoice total
  // (the snapshot of the sale) stays the full total before the deposit.
  total: money, depositApplied: money.default('0'), payments: z.array(terminalLeg).min(1).max(20),
  creditAmount: money.default('0'), loyaltyPointsRedeemed: z.number().int().nonnegative().default(0),
  // The customer of a redemption and the tip of the sale are named by the
  // terms: the server prices the redemption against the account of the
  // customer before the terminal is charged, and the tip is what the sale
  // collects before it (the cart of the sale is not known yet).
  customerId: key.optional(), tipAmount: money.default('0'),
  // The request of the sale the terminal is charged for. It is stored with the
  // terms, once, when the attempt is protected: the sale of an attempt the
  // manager verifies is created from this snapshot, so the sale that is
  // recorded is the sale the terminal was charged for.
  sale: z.record(z.string(), z.unknown()).optional(),
  // Station 5.2: the accepted restaurant bill and its service evidence. The
  // server associates the protected attempt with the order row and validates
  // these terms against the locked bill before collection.
  restaurantOrderId: key.optional(), restaurantOrderVersion: z.string().datetime().optional(),
  serviceAmount: money.optional(), serviceBase: money.optional(),
  serviceRateBps: z.number().int().min(0).max(10000).optional(),
  servicePolicyRevision: z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),
  serviceRemovalId: key.optional(),
}
const revision={attemptKey:key,expectedAttemptRevision:z.number().int().positive()}
const result={legIndex:z.number().int().min(0).max(19),...identity,currency:z.string().length(3),reference:z.string().trim().min(1).max(255)}
export const recordEvidence = z.object({action:z.literal('record_terminal_evidence'),...revision,...result,actualAmount:money,
    outcome:z.enum(['approved','declined','unknown','partial']),capturedAt:z.string().datetime({offset:true}),
    approvalCode:z.string().regex(/^[A-Za-z0-9-]{1,32}(?![\s\S])/, 'INVALID_APPROVAL_CODE').optional()}).strict()
export const resolvePayment = z.object({action:z.literal('resolve_terminal_payment'),...revision,decisionId:key,
    decision:z.enum(['verified_approved','verified_declined','verified_compensated','review_required']),
    cashAlreadyCounted:money.optional(),cashReceivedSeparately:money.optional(),cashReceived:money.optional(),cashReturned:money.optional(),
    evidenceReference:z.string().trim().min(1).max(255),reason:z.string().trim().min(1).max(500),
    terminalResults:z.array(z.object({...result,method:z.enum(['card','knet']),amount:money,result:z.enum(['approved','declined']),
      compensation:z.object({kind:z.enum(['reversal','refund']),reference:z.string().trim().min(1),originalReference:z.string().min(1),
        amount:money,currency:z.string(),status:z.literal('confirmed'),completedAt:z.string().datetime({offset:true})}).strict().optional()
    }).strict()).max(20)}).strict()
export type EvidenceCommand = z.infer<typeof recordEvidence>
export type Resolution = z.infer<typeof resolvePayment>
export type Evidence = { outcome: string; reference: string; actualAmount: string; currency: string }
export type TerminalAttempt = {
  terms: { payments: z.infer<typeof terminalLeg>[]; currency: string }
  actor: string
  revision: number
  results: Record<number, Evidence>
  state: string
}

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

export function applyTerminalCommand(
  attempt: TerminalAttempt, input: EvidenceCommand | Resolution, actor: string, manager: boolean,
  refuse: (message: string, status?: number) => never,
) {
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
