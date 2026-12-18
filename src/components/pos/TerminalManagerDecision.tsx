'use client'

import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { compareMoneyExact, parseMoneyInput } from '@/lib/money'

const control = 'min-h-11 min-w-11 max-xl:min-h-[44px] max-xl:min-w-[44px] rounded-lg border px-3 aria-pressed:bg-pp-info-soft disabled:opacity-50'
const primary = control + ' bg-pp-primary text-white'

type Pending = {
  attemptKey: string
  revision: number
  results: Record<number, { outcome: string; actualAmount: string; reference: string }>
  terms: {
    currency: string
    payments: { method: string; terminalId?: string; businessDate?: string; amount: string }[]
  }
}

export function ManagerDecision({pending,submit,approveLabel}:{pending:Pending;submit:(data:object)=>Promise<void>;approveLabel?:string}){
  const t=useTranslations('pos.billSplit')
  const amountErrorId=useId()
  const [reason,setReason]=useState('')
  const [report,setReport]=useState('')
  const [counted,setCounted]=useState('')
  const [separate,setSeparate]=useState('')
  const [received,setReceived]=useState('')
  const [returned,setReturned]=useState('')
  const [refs,setRefs]=useState<Record<number,string>>({})
  const [reversals,setReversals]=useState<Record<number,string>>({})
  const [outcomes,setOutcomes]=useState<Record<number,'approved'|'declined'>>({})
  const [amounts,setAmounts]=useState<Record<number,string>>({})
  const [completed,setCompleted]=useState<Record<number,string>>({})
  const indexes=pending.terms.payments.flatMap((l,i)=>l.method==='card'||l.method==='knet'?[i]:[])
  const cash=pending.terms.payments.some(l=>l.method==='cash')
  const verified=indexes.map(i=>{
    const leg=pending.terms.payments[i]
    const prior=pending.results[i]
    const approved=prior?.outcome==='approved'
    const result=approved?'approved':outcomes[i]
    const needsAmount=result==='approved'&&(prior?.outcome==='partial'||prior?.outcome==='unknown')
    const entered=parseMoneyInput(amounts[i]??'',pending.terms.currency)
    const verifiedAmount=entered.ok&&compareMoneyExact(entered.value,'0')>0&&compareMoneyExact(entered.value,leg.amount)<=0
      ?entered.value:undefined
    const amount=needsAmount?verifiedAmount:
      approved?prior.actualAmount:result==='declined'?'0':leg.amount
    return {needsAmount,leg,row:{legIndex:i,terminalId:leg.terminalId,businessDate:leg.businessDate,method:leg.method,
      reference:approved?prior.reference:refs[i],amount,currency:pending.terms.currency,result}}
  })
  const ready=reason.trim()&&report.trim()&&verified.every(({row})=>row.result&&row.reference?.trim()&&row.amount)
  const allDeclined=verified.every(({row})=>row.result==='declined')
  const cashReceived=parseMoneyInput(received,pending.terms.currency)
  const resolved=verified.every(({row,leg})=>row.result==='approved'&&row.amount!==undefined&&
    compareMoneyExact(row.amount,leg.amount)===0)?'verified_approved':
    allDeclined&&(!cash||(cashReceived.ok&&compareMoneyExact(cashReceived.value,'0')===0))?'verified_declined':undefined
  const canReverse=verified.some(({row})=>row.result==='approved')&&verified.every(({row})=>row.result!=='approved'||
    (reversals[row.legIndex]?.trim()&&completed[row.legIndex]))
  function resolve(decision:string){
    if(!ready)return
    return submit({action:'resolve_terminal_payment',decision,decisionId:crypto.randomUUID(),attemptKey:pending.attemptKey,
      expectedAttemptRevision:pending.revision,reason,evidenceReference:report,
      cashAlreadyCounted:counted||undefined,cashReceivedSeparately:separate||undefined,
      cashReceived:cashReceived.ok?cashReceived.value:(!cash?'0':undefined),cashReturned:returned||(!cash?'0':undefined),
      terminalResults:verified.map(({row})=>decision==='verified_compensated'&&row.result==='approved'?{...row,
        compensation:{kind:'reversal',reference:reversals[row.legIndex],originalReference:row.reference,
          amount:row.amount,currency:row.currency,status:'confirmed',completedAt:new Date(completed[row.legIndex]).toISOString()}}:row)})
  }
  return <section className="grid gap-2">
    <label>{t('report')} <Input className={control} value={report} onChange={e=>setReport(e.target.value)}/></label>
    <label>{t('reason')} <Input className={control} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {verified.map(({row,leg,needsAmount})=>{
      const i=row.legIndex
      const invalidAmount=needsAmount&&!!amounts[i]?.trim()&&row.amount===undefined
      const errorId=`${amountErrorId}-${i}`
      return <div className="flex flex-wrap gap-2" key={i}>
        <bdi>{row.terminalId} · {row.businessDate} · {needsAmount?leg.amount:row.amount} {row.currency}</bdi>
        {pending.results[i]?.outcome==='approved'?<bdi>{row.reference}</bdi>:<>
          <label>{t('reference')} <Input className={control} value={refs[i]??''} onChange={e=>setRefs({...refs,[i]:e.target.value})}/></label>
          {(['approved','declined'] as const).map(o=><Button key={o} className={control} aria-pressed={row.result===o}
            onClick={()=>setOutcomes({...outcomes,[i]:o})}>{t(o)}</Button>)}
        </>}
        {needsAmount&&<>
          <label>{t('verifiedAmount')} <Input className={control+' w-28'} inputMode="decimal" value={amounts[i]??''}
            aria-invalid={invalidAmount||undefined} aria-describedby={invalidAmount?errorId:undefined}
            onValueChange={value=>setAmounts(prev=>({...prev,[i]:value}))}/></label>
          {invalidAmount&&<p id={errorId} role="alert">{t('invalidVerifiedAmount',{max:leg.amount,currency:row.currency})}</p>}
        </>}
        {row.result==='approved'&&<>
          <label>{t('reversal')} <Input className={control} value={reversals[i]??''} onChange={e=>setReversals({...reversals,[i]:e.target.value})}/></label>
          <label>{t('reversedAt')} <Input type="datetime-local" className={control} value={completed[i]??''}
            onChange={e=>setCompleted({...completed,[i]:e.target.value})}/></label>
        </>}
      </div>
    })}
    {cash&&<>
      <label>{t('amount')} <Input className={control} value={received} onChange={e=>setReceived(e.target.value)}/></label>
      <label>{t('counted')} <Input className={control} inputMode="decimal" value={counted} onChange={e=>setCounted(e.target.value)}/></label>
      <label>{t('separate')} <Input className={control} inputMode="decimal" value={separate} onChange={e=>setSeparate(e.target.value)}/></label>
      <label>{t('returned')} <Input className={control} value={returned} onChange={e=>setReturned(e.target.value)}/></label>
    </>}
    {resolved&&<Button className={primary} disabled={!ready||Object.values(reversals).some(Boolean)}
      onClick={()=>resolve(resolved)}>{resolved === 'verified_approved' && approveLabel ? approveLabel : t(resolved)}</Button>}
    <Button className={control} disabled={!ready||(!canReverse&&!(cash&&allDeclined))||(cash&&(!cashReceived.ok||!returned))}
      onClick={()=>resolve('verified_compensated')}>{t('confirmCompensation')}</Button>
  </section>
}
