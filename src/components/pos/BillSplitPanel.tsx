'use client'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle, DialogClose } from '@ui-sdk/react/dialog'
import { useLocale, useTranslations } from 'next-intl'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useErrorDisplay, type ErrorDescriptor } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { addMoney, compareMoney, compareMoneyExact, parseMoneyInput, subMoney, sumMoney } from '@/lib/money'
import { PendingAttemptDialog } from './PendingAttemptDialog'
import { OrderReceipt } from '../restaurant/OrderReceipt'
import { beginIntent, classifyResponse, getPendingAttempt, isSplitAttempt, persistAttempt, recordOutcome, type CheckoutAttempt } from '@/lib/pos/checkout-intent'
import { splitDue } from './split-payment'
import type { SplitVersionChange } from '@/lib/pos/restaurant-queue'

type Source={id:string;itemId:string;itemName:string;quantity:number;unitPrice:string;performers?:unknown[]}
type Share={id:string;restaurantOrderItemId:string;quantityNumerator:string;quantityDenominator:string;postingQuantity:string;grossAmount:string;taxBreakdown?:{included:boolean;amount:string}[]}
type Part={id:string;partNo:number;subtotal:string;discountAmount:string;taxAmount:string;tipAmount:string;deliveryFee?:string;total:string;
  lines:Share[];taxBreakdown?:{includedInPrice:boolean;amount:string}[];saleId?:string;voided?:boolean;invoiceNo?:string;outstanding?:string;invoiceTotal?:string;addedTip?:string;loyaltyReduction?:string}
type Leg={method:'cash'|'bank_transfer'|'credit'|'card'|'knet'|'gift_card';amount:string;terminalId?:string;businessDate?:string;giftCardId?:string}
type Pending={canResolve:boolean;canFinish:boolean;attemptKey:string;state:string;revision:number;intentDigest:string;results:Record<number,{reference:string;actualAmount:string;outcome:string}>;
  terms:{currency:string;saleId?:string;restaurantBillPartId?:string;payments:Leg[];creditAmount:string;posOpeningEntryId?:string;
    total:string;additionalTipAmount:string;loyaltyPointsRedeemed:number}}
type Bill={id:string;orderNo:string;table?:{name:string};discountReason?:string;tenantId:string;splitActor:string;status:string;updatedAt:string;orderType:string;tableId:string|null;deliveryFee?:string;customerId?:string;items:Source[];total:string;
  split?:{canRedistribute?:boolean;currency:string;pending?:Pending;parts:Part[];allocationDigest:string;factor?:string;rate:string;protected:boolean}}
const control='min-h-11 min-w-11 max-xl:min-h-[44px] max-xl:min-w-[44px] rounded-lg border px-3 aria-pressed:bg-pp-info-soft disabled:opacity-50'
const primary=control+' bg-pp-primary text-white'

export function BillSplitPanel({orderId,currency,orders=false,invoiceId}:{orderId:string;currency:string;orders?:boolean;invoiceId?:string}){
  const t=useTranslations('pos.billSplit')
  const deliveryFeeLabel = useTranslations('pos.cart')('deliveryFee')
  const voidedLabel = useTranslations('sales.salesInvoice')('voidedBadge')
  const {describe}=useErrorDisplay()
  const locale=useLocale()
  const [open,show]=useState(false)
  const [bill,setBill]=useState<Bill>()
  const [count,setCount]=useState('2')
  const [equal,setEqual]=useState(true)
  const [moves,assign]=useState<Record<string,number[]>>({})
  const [preview,setPreview]=useState<{parts:Part[];previewDigest:string}>()
  const [edit,setEdit]=useState<'replace'|'merge_unpaid'|'resplit_unpaid'>()
  const [selected,select]=useState<string>()
  const [busy,setBusy]=useState(false)
  const [failed,fail]=useState(false)
  const [error,setError]=useState<ErrorDescriptor|'failed'|'offline'|'limit'|'stale'|'loyaltyError'|'review'>('failed')
  const [fresh,setFresh]=useState<string>()
  const epoch=useRef(0)
  const [retry,setRetry]=useState<CheckoutAttempt|null>(null)
  const [recovering,setRecovering]=useState(false)
  const [outcome,setOutcome]=useState<'declined'|'compensated'|'approved'|'completed'>()
  const latest=useRef('')
  const saving=useRef(false)
  const url='/api/restaurant-orders/'+orderId
  const refresh=useCallback(async()=>{
    if(!navigator.onLine){setError('offline');fail(true);return}
    const current=++epoch.current
    try{
      const res=await fetch(url,{cache:'no-store'})
      if(!res.ok)throw Error()
      const row:Bill=await res.json()
      if(current!==epoch.current)return
      if (row.id !== orderId || !(row.orderType === 'delivery' || (row.orderType === 'dine_in' && row.tableId))) throw Error()
      if(row.split&&row.split.currency!==currency)throw Error()
      setBill(row)
      const stored=getPendingAttempt({kind:'sale',tenantId:row.tenantId,userId:row.splitActor,billId:'split:'+orderId})
      setRetry(stored)
      if(latest.current!==row.updatedAt){
        latest.current=row.updatedAt
        setPreview(undefined)
        setEdit(undefined)
        const target=invoiceId?row.split?.parts.find(p=>p.saleId===invoiceId):undefined
        select(target?.id)
      }
      fail(false)
    }catch{if(current===epoch.current){setError('failed');fail(true);setBill(undefined)}}
  },[url,orderId,currency,invoiceId])
  useEffect(()=>{
    if(!open)return
    const offline=()=>{
      epoch.current++
      setPreview(undefined)
      setError('offline')
      fail(true)
    }
    const online=()=>{void refresh()}
    window.addEventListener('offline',offline)
    window.addEventListener('online',online)
    return ()=>{
      window.removeEventListener('offline',offline)
      window.removeEventListener('online',online)
    }
  },[open,refresh])
  useRealtimeData(refresh,{entityType:['restaurant-order','sale'],enabled:open,reconcile:true,refreshOnMount:false})
  async function write(path:string,data:object,previewOnly=false,attemptKey?:string){
    if(!bill||saving.current||busy)return
    if(!navigator.onLine){setError('offline');fail(true);return}
    setError('failed')
    const scope={kind:'sale' as const,tenantId:bill.tenantId,userId:bill.splitActor,billId:'split:'+orderId}
    const existing=getPendingAttempt(scope)
    if(existing && (!isSplitAttempt(existing)||existing.key!==attemptKey)){setRetry(existing);return}
    saving.current=true
    setBusy(true)
    fail(false)
    const fromOrders=orders && bill?.status==='closed' && path==='/api/sales'
    const payload=data as Record<string,unknown>
    const body=JSON.stringify(fromOrders ? {
      status:'completed',confirmZero:payload.confirmZero,expectedUpdatedAt:payload.expectedUpdatedAt,restaurantBillPartId:payload.restaurantBillPartId,
      allocationDigest:payload.allocationDigest,total:payload.total,additionalTipAmount:payload.additionalTipAmount,
      loyaltyPointsRedeemed:payload.loyaltyPointsRedeemed,creditAmount:payload.creditAmount,payments:payload.payments??[],
      attemptKey:payload.attemptKey,intentDigest:payload.intentDigest,posOpeningEntryId:payload.posOpeningEntryId,
    } : data)
    const endpoint=existing?.endpoint??(fromOrders?url:path)
    const method=existing?.method??(fromOrders?'PUT':'POST')
    const key=attemptKey??crypto.randomUUID()
    const current=++epoch.current
    try{
      if(!previewOnly&&!existing&&!persistAttempt({...beginIntent(scope),key},{method,endpoint,body:JSON.parse(body)}))throw Error()
      const res=await fetch(endpoint,{method,headers:{'Content-Type':'application/json','Idempotency-Key':key},
        body:existing?JSON.stringify(existing.body):body})
      if(!res.ok){
        const refusal=await res.json().catch(()=>({}))
        const descriptor=resolveErrorDescriptor(refusal)
        const reason=String(refusal?.code??refusal?.error??'')
        if(descriptor)setError(descriptor)
        else if(/loyalty|points/i.test(reason))setError('loyaltyError')
        else if(/limit|coverage|too_small|capacity/i.test(reason))setError('limit')
        else if(/approval|pending|review/i.test(reason))setError('review')
        else if(res.status===409)setError('stale')
        if(!previewOnly)recordOutcome(scope,classifyResponse(res.status))
        throw Error()
      }
      const result=await res.json()
      if(!previewOnly){
        recordOutcome(scope,'done')
        setRetry(null)
        setRecovering(false)
        setOutcome(result.unsettledPartCount===0?'completed':
          result.state==='declined'||result.state==='compensated'||result.state==='approved'?result.state:undefined)
      }
      if(previewOnly){if(current===epoch.current)setPreview(result);return}
      const submitted = (existing?.body ?? payload) as Record<string,unknown>
      if (endpoint === url + '/split' && result.id === orderId && typeof result.updatedAt === 'string' &&
          (typeof result.splitMode === 'string' || result.splitMode === null) && typeof submitted.expectedUpdatedAt === 'string') {
        window.dispatchEvent(new CustomEvent<SplitVersionChange>('pos:split-version', { detail: {
          orderId, expectedUpdatedAt: submitted.expectedUpdatedAt, updatedAt: result.updatedAt, splitMode: result.splitMode,
        } }))
      }
      if((path==='/api/sales'||endpoint===url||result.unsettledPartCount!==undefined)&&result.id){
        setFresh(result.id)
        if(result.unsettledPartCount===0)window.dispatchEvent(new CustomEvent('pos:split-completed',{detail:{orderId,saleId:result.id}}))
      }
      select(undefined)
      assign({})
      setEdit(undefined)
      await refresh()
    }catch{if(!navigator.onLine)setError('offline');fail(true);setPreview(undefined);setRetry(getPendingAttempt(scope))}
    finally{saving.current=false;setBusy(false)}
  }
  const n=/^[1-9]\d?$/.test(count)?Number(count):0
  const groups=Array.from({length:Number.isInteger(n)&&n>=2&&n<=50?n:0},(_,i)=>i)
  const billSources=bill?.items.filter(l=>l.quantity>0)??[]
  const unpaid=bill?.split?.parts.filter(p=>!p.saleId&&!p.voided)??[]
  // Resplit starts from one unpaid part. Its saved shares are unique by source.
  const residualLines=new Map(edit==='resplit_unpaid'
    ? unpaid.flatMap(p=>p.lines.map(line=>[line.restaurantOrderItemId,line] as const))
    : [])
  const sources=edit==='resplit_unpaid'?billSources.flatMap(source=>{
    const line=residualLines.get(source.id)
    return line?[{...source,quantity:Number(line.quantityNumerator)/Number(line.quantityDenominator)}]:[]
  }):billSources
  const hasFractionalResidual=[...residualLines.values()].some(line=>
    BigInt(line.quantityNumerator)%BigInt(line.quantityDenominator)!==BigInt(0))
  const draft=equal?{mode:'equal',partCount:n}:{mode:'item',parts:groups.map(i=>({partNo:i+1,
    lines:sources.flatMap(l=>moves[l.id]?.[i]?[{restaurantOrderItemId:l.id,quantity:String(moves[l.id][i])}]:[])}))}
  const invalidDraft=edit!=='merge_unpaid'&&(!groups.length||!sources.length||
    sources.length>200|| (equal?sources.length*n>2000:
      hasFractionalResidual||(draft.parts?.reduce((sum,p)=>sum+p.lines.length,0)??0)>2000||!draft.parts?.every(p=>p.lines.length>0)||
      sources.some(line=>(moves[line.id]??[]).reduce((total,q)=>total+(q??0),0)!==line.quantity)))
  const parts=invoiceId?bill?.split?.parts.filter(p=>p.saleId===invoiceId)??[]:preview?.parts??bill?.split?.parts??[]
  const unpaidOrdinals=new Map(unpaid.map((part,index)=>[part.id,index+1]))
  const operation=unpaid.length===parts.length?'replace':unpaid.length>1?'merge_unpaid':'resplit_unpaid'
  const proposal=edit==='merge_unpaid'?{}:draft
  const version={expectedUpdatedAt:bill?.updatedAt}
  return <>
    <Button type="button" className={control} data-testid="bill-split" onClick={()=>{show(true);latest.current='';setBill(undefined);setOutcome(undefined);setRecovering(false);setPreview(undefined);void refresh()}}>{t('title')}</Button>
    <Dialog open={open} modal onOpenChange={show}>
      <DialogBackdrop className="fixed inset-0 z-[90] bg-[var(--pp-overlay)]"/>
      <DialogContent data-testid="split-panel" dir={locale==='ar'?'rtl':'ltr'}
        className="fixed inset-x-2 top-[5dvh] z-[91] mx-auto max-h-[90dvh] max-w-2xl space-y-3 overflow-auto rounded-xl bg-pp-surface p-4 text-pp-fg">
        <div className="flex flex-wrap items-center justify-between gap-2"><DialogTitle className="font-bold">{t('title')}</DialogTitle>
          <Button className={control} onClick={refresh}>{t('retry')}</Button><DialogClose className={control}>{t('close')}</DialogClose></div>
        {failed&&<p role="alert">{typeof error==='string'?t(error):describe(error)}</p>}
        {retry&&bill?.id===orderId&&<Button data-testid="split-recover" className={primary} disabled={busy||!isSplitAttempt(retry)||(failed&&error==='offline')}
          onClick={()=>setRecovering(true)}>{t('recover')}</Button>}
        {outcome&&<p role="status">{t(outcome)}</p>}
        {retry&&recovering&&<PendingAttemptDialog isOpen aboveSplitPanel processing={busy} message={t('awaiting')}
          resendLabel={t('recover')} onClose={()=>setRecovering(false)}
          onResend={()=>void write(retry.endpoint,{},false,retry.key)}/>} 
        {bill?.id===orderId&&<fieldset disabled={busy||!!retry||(failed&&error==='offline')} className="min-w-0 space-y-3">
          <h3><bdi>{bill.orderNo}{bill.table?.name ? ` · ${bill.table.name}` : ''}</bdi></h3>
          <p>{t('total')} <bdi>{bill.orderType === 'delivery'
            ? addMoney(bill.total, bill.deliveryFee ?? '0', currency) : bill.total} {currency}</bdi></p>
          {bill.discountReason&&<p>{t('discount')} · {bill.discountReason}</p>}
          {bill.split&&<p>{t('issued')} <bdi>{sumMoney(bill.split.parts.filter(p=>p.saleId && !p.voided).map(p=>p.invoiceTotal??'0'),currency)}</bdi>
            {' · '}{t('unissued')} <bdi>{sumMoney(unpaid.map(p=>p.total),currency)}</bdi></p>}
          {!invoiceId&&bill.split&&!bill.split.protected&&unpaid.length>0&&(operation==='replace'||bill.split.canRedistribute)&&<Button className={control}
            onClick={()=>{assign({});setPreview(undefined);setEdit(edit?undefined:operation)}}>{t(edit?'cancelEdit':operation)}</Button>}
          {bill.split?.protected&&(bill.split.pending?
            <TerminalRecovery bill={bill} pending={bill.split.pending} write={write}/>:<p role="alert">{t('review')}</p>)}
          {!invoiceId&&(!bill.split||edit)&&<>
            {edit!=='merge_unpaid'&&<>
            <div className="flex flex-wrap gap-2">{[true,false].map(v=><Button key={String(v)} data-testid={v?'split-equal':'split-item'} className={control} aria-pressed={equal===v}
              onClick={()=>{setEqual(v);setPreview(undefined)}}>{t(v?'equal':'item')}</Button>)}</div>
            <label>{t('count')} <Input className={control+' w-20'} data-testid="count" inputMode="numeric" value={count}
              onChange={e=>{setCount(e.target.value);assign({});setPreview(undefined)}}/></label>
            {!equal&&!hasFractionalResidual&&groups.length>0&&sources.every(line=>line.quantity%n===0)&&
              <Button className={control} data-testid="split-distribute" onClick={()=>{
                assign(Object.fromEntries(sources.map(line=>[line.id,groups.map(()=>line.quantity/n)])))
                setPreview(undefined)
              }}>{t('distribute')}</Button>}
            {!equal&&sources.map(line=><div key={line.id} className="flex flex-wrap gap-2">
              <strong className="w-full">{line.itemName} × {line.quantity}</strong>
              {groups.map(i=><label key={i}>{t('part',{n:i+1})} <Input className={control+' w-20'} inputMode="numeric"
                aria-label={line.itemName+' '+t('part',{n:i+1})} value={String(moves[line.id]?.[i]??0)} onChange={e=>{
                  if(!/^\d{0,9}$/.test(e.target.value))return
                  const next=[...(moves[line.id]??[])]
                  next[i]=Number(e.target.value)
                  assign({...moves,[line.id]:next});setPreview(undefined)
                }}/></label>)}
            </div>)}
            </>}
            {invalidDraft&&!failed&&<p role="alert">{t(!groups.length?'guestLimit':'limit')}</p>}
            <Button className={control} disabled={invalidDraft} data-testid="preview"
              onClick={()=>write(url+'/split',{...version,...proposal,operation:edit,action:'preview'},true)}>{t('preview')}</Button>
          </>}
          {invoiceId&&!parts.length&&<p role="alert">{t('stale')}</p>}
          {parts.map(p=>{
            const ordinal=preview?undefined:unpaidOrdinals.get(p.id)
            const includedAmounts=preview
              ? p.lines.flatMap(line=>(line.taxBreakdown??[]).filter(tax=>tax.included).map(tax=>tax.amount))
              : (p.taxBreakdown??[]).filter(tax=>tax.includedInPrice).map(tax=>tax.amount)
            const includedTax=sumMoney(includedAmounts,currency)
            const exclusiveTax=subMoney(p.taxAmount,includedTax,currency)
            return <section data-testid="split-part" key={p.id??p.partNo} className="space-y-2 rounded-lg border p-3">
              <h3 className="font-bold">{ordinal===undefined?t('part',{n:p.partNo}):t('unpaidPart',{n:ordinal})} · <bdi>{p.total} {currency}</bdi></h3>
              {p.deliveryFee && compareMoney(p.deliveryFee, '0', currency) > 0 &&
                <p>{deliveryFeeLabel} <bdi>{p.deliveryFee} {currency}</bdi></p>}
              {p.lines.map(l=>{
                const source=billSources.find(s=>s.id===l.restaurantOrderItemId)
                return <p data-testid="split-share" key={l.restaurantOrderItemId}>{source?.itemName}
                  {source&&<> · {t('shareQuantity')} <bdi>{source.quantity}</bdi></>}
                  {' · '}{t('shareFraction')} <bdi>{l.quantityNumerator}/{l.quantityDenominator}</bdi>
                  {' · '}{t('shareAmount')} <bdi>{l.grossAmount} {currency}</bdi>
                </p>
              })}
              <p>{t('subtotal')} <bdi>{p.subtotal}</bdi> · {t('discount')} <bdi>{p.discountAmount}</bdi> · {t('tax')} <bdi>{p.taxAmount}</bdi>
                {compareMoney(includedTax,'0',currency)>0&&<> · {t('taxIncluded')} <bdi>{includedTax}</bdi></>}
                {compareMoney(exclusiveTax,'0',currency)>0&&<> · {t('taxExclusive')} <bdi>{exclusiveTax}</bdi></>}
                {' · '}{t('originalTip')} <bdi>{p.tipAmount}</bdi></p>
              {p.saleId&&<p>{t('addedTip')} <bdi>{p.addedTip}</bdi> · {t('reduction')} <bdi>{p.loyaltyReduction}</bdi> · {t('issued')} <bdi>{p.invoiceTotal}</bdi></p>}
              {p.saleId&&<><bdi>{p.invoiceNo}</bdi><OrderReceipt saleId={p.saleId} fresh={fresh===p.saleId}/>
                {p.voided ? <p>{voidedLabel}</p> : <p>{t('balance')} <bdi>{p.outstanding}</bdi></p>}</>}
              {bill.split&&!edit&&!bill.split.protected&&!p.voided&&(!p.saleId||compareMoney(p.outstanding??'0','0',currency)>0)&&
                (selected===p.id?<PartPayment orders={orders} key={p.id+bill.updatedAt} bill={bill} part={p} currency={currency} write={write}/>:
                <Button className={primary} data-testid="split-pay" onClick={()=>select(p.id)}>{t(p.saleId?'collect':'pay')}</Button>)}
            </section>
          })}
          {preview&&<Button className={primary} data-testid="confirm"
            onClick={()=>write(url+'/split',{...version,...proposal,action:edit??'confirm',previewDigest:preview.previewDigest})}>{t('confirm')}</Button>}
          {!invoiceId&&bill.split&&!bill.split.protected&&parts.every(p=>!p.saleId)&&<Button className={control}
            onClick={()=>write(url+'/split',{...version,action:'undo'})}>{t('undo')}</Button>}
        </fieldset>}
      </DialogContent>
    </Dialog>
  </>
}

function PartPayment({bill,part,currency,write,orders}:{orders:boolean;bill:Bill;part:Part;currency:string;write:(url:string,data:object)=>Promise<void>}){
  const t=useTranslations('pos.billSplit')
  const [method,setMethod]=useState<Leg['method']>('cash')
  const [legs,setLegs]=useState<Leg[]>([])
  const [giftCardId,setGiftCard]=useState('')
  const [credit,setCredit]=useState('')
  const [terminalId,setTerminal]=useState('')
  const [businessDate,setDate]=useState('')
  const terminal=method==='card'||method==='knet'
  const [amount,setAmount]=useState('')
  const [tip,setTip]=useState('')
  const [points,setPoints]=useState('')
  const split=bill.split!
  const extra=parseMoneyInput(tip||'0',currency)
  const due=part.outstanding??splitDue(part.total,extra.ok?extra.value:'0',Number(points),split.rate,split.factor??'0',currency)
  const zeroInvoice=!part.saleId&&compareMoney(due,'0',currency)===0
  const advance=parseMoneyInput(zeroInvoice?'0':credit||'0',currency)
  const balance=subMoney(due,sumMoney([advance.ok?advance.value:'0',...(zeroInvoice?[]:legs.map(l=>l.amount))],currency),currency)
  const paid=parseMoneyInput(zeroInvoice?'0':amount||balance,currency)
  const current:Leg={method,amount:paid.ok?paid.value:'0',...(terminal?{terminalId,businessDate}:{}),
    ...(method==='gift_card'?{giftCardId}:{})}
  const payments=zeroInvoice?[]:compareMoney(current.amount,'0',currency)>0?[...legs,current]:[...legs]
  const remainder=subMoney(balance,current.amount,currency)
  const needsTerminal=payments.some(l=>l.method==='card'||l.method==='knet')
  const unfinished=compareMoney(remainder,'0',currency)>0
  const invalid=!paid.ok||!extra.ok||!advance.ok||compareMoney(extra.ok?extra.value:'0','0',currency)<0||
    compareMoney(advance.ok?advance.value:'0','0',currency)<0||compareMoney(current.amount,'0',currency)<0||
    (!zeroInvoice&&((terminal&&(!terminalId.trim()||!businessDate))||(method==='gift_card'&&!giftCardId.trim())))
  const submit=()=>{
    if(invalid||!paid.ok||!extra.ok||!advance.ok)return
    const legs=!part.saleId&&unfinished&&bill.customerId?[...payments,{method:'credit',amount:remainder}]:payments
    if(needsTerminal)return write('/api/restaurant-orders/'+bill.id+'/split',{
      action:'protect_payment',attemptKey:crypto.randomUUID(),currency,allocationDigest:split.allocationDigest,
      ...(part.saleId?{operation:'later_collection',saleId:part.saleId,expectedOutstanding:part.outstanding}:
        {operation:orders&&bill.status==='closed'?'orders_settlement':'pos_settlement',restaurantBillPartId:part.id,allocatedTotal:part.total,expectedUpdatedAt:bill.updatedAt}),
      total:part.saleId?paid.value:due,additionalTipAmount:extra.value,loyaltyPointsRedeemed:Number(points),
      creditAmount:advance.value,payments:legs})
    if(part.saleId)return write('/api/sales/'+part.saleId+'/payments',{amount:paid.value,creditAmount:advance.value,
      method:compareMoney(paid.value,'0',currency)>0?method:undefined,expectedOutstanding:part.outstanding})
    const cartItems=part.lines.map(l=>{
      const s=bill.items.find(i=>i.id===l.restaurantOrderItemId)!
      return {restaurantOrderItemId:s.id,itemId:s.itemId,name:s.itemName,unitPrice:s.unitPrice,restaurantBillPartLineId:l.id,
        quantityShare:{numerator:l.quantityNumerator,denominator:l.quantityDenominator},
        total:l.grossAmount,performers:s.performers??undefined}
    })
    return write('/api/sales',{restaurantOrderId:bill.id,expectedUpdatedAt:bill.updatedAt,orderType:bill.orderType,
      allocationDigest:split.allocationDigest,restaurantBillPartId:part.id,cartItems,customerId:bill.customerId??undefined,
      subtotal:part.subtotal,discount:part.discountAmount,tax:part.taxAmount,total:due,confirmZero:zeroInvoice||undefined,loyaltyPointsRedeemed:Number(points)||undefined,
      tipAmount:part.tipAmount,additionalTipAmount:extra.value,creditAmount:advance.value,payments:legs.length?legs:undefined})
  }
  return <div className="flex flex-wrap items-center gap-2">
    {!zeroInvoice&&<>
      {legs.map((l,index)=><div className="w-full" key={index}>{t(l.method)} <bdi>{l.amount}</bdi>
        <Button className={control} onClick={()=>setLegs(legs.filter((_,i)=>i!==index))}>{t('remove')}</Button></div>)}
      {(['cash','bank_transfer','credit','card','knet','gift_card'] as const).map(m=>(m==='credit'&&!bill.customerId)||((m==='credit'||m==='gift_card')&&part.saleId)?null:
        <Button className={control} key={m} data-testid={'split-method-'+m} aria-pressed={m===method} onClick={()=>{setMethod(m);setAmount('');if(part.saleId)setCredit('')}}>{t(m)}</Button>)}
      {method==='gift_card'&&<label>{t('giftId')} <Input className={control} value={giftCardId} onChange={e=>setGiftCard(e.target.value)}/></label>}
      {bill.customerId&&(!part.saleId||!terminal)&&<label>{t('advance')} <Input className={control+' w-24'} inputMode="decimal" value={credit} onChange={e=>setCredit(e.target.value)}/></label>}
      {terminal&&<><label>{t('terminal')} <Input data-testid="split-terminal" className={control+' w-32'} value={terminalId} onChange={e=>setTerminal(e.target.value)}/></label>
        <label>{t('businessDate')} <Input data-testid="split-date" type="date" className={control} value={businessDate} onChange={e=>setDate(e.target.value)}/></label></>}
    </>}
    {!part.saleId&&<><label>{t('tip')} <Input data-testid="split-tip" className={control+' w-28'} inputMode="decimal" value={tip} onChange={e=>setTip(e.target.value)}/></label>
      {split.factor&&<label>{t('points')} <Input className={control+' w-28'} inputMode="numeric" value={points}
        onChange={e=>{if(/^\d{0,9}$/.test(e.target.value))setPoints(e.target.value)}}/></label>}</>}
    <p className="w-full">{t('due')} <bdi>{due} {currency}</bdi></p>
    {zeroInvoice&&<p className="w-full">{t('zeroConfirmation')}</p>}
    {!zeroInvoice&&method!=='credit'&&<label>{t('amount')} <Input className={control+' w-28'} data-testid="split-amount" inputMode="decimal" placeholder={balance}
      value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
    {!part.saleId&&unfinished&&<Button className={control} disabled={invalid||legs.length>=19||compareMoney(current.amount,'0',currency)<=0}
      onClick={()=>{setLegs([...legs,current]);setAmount('');setMethod('cash');setGiftCard('');setTerminal('')}}>{t('add')}</Button>}
    {!part.saleId&&unfinished&&bill.customerId&&<p>{t('credit')} <bdi>{remainder}</bdi></p>}
    <Button data-testid="split-submit" className={primary} disabled={invalid||(!part.saleId&&unfinished&&(!bill.customerId||payments.length>=20))}
      onClick={submit}>{t(zeroInvoice?'confirmZero':needsTerminal?'prepare':part.saleId?'collect':'pay')}</Button>
  </div>
}

function TerminalRecovery({bill,pending,write}:{bill:Bill;pending:Pending;
  write:(path:string,body:object,preview?:boolean,key?:string)=>Promise<void>}){
  const t=useTranslations('pos.billSplit')
  const [reference,setReference]=useState('')
  const {terms,attemptKey,intentDigest}=pending
  const part=bill.split!.parts.find(p=>terms.saleId?p.saleId===terms.saleId:p.id===terms.restaurantBillPartId)
  const index=terms.payments.findIndex((l,i)=>(l.method==='card'||l.method==='knet')&&!pending.results[i])
  const leg=terms.payments[index<0?terms.payments.findIndex(l=>l.method==='card'||l.method==='knet'):index]
  if(!part||!leg)return <p role="alert">{t('review')}</p>
  if(pending.state==='review'||!pending.canFinish)return <>
    <p role="alert">{t('review')}</p>
    {pending.canResolve&&<ManagerDecision key={attemptKey+pending.revision} pending={pending}
      submit={data=>write('/api/restaurant-orders/'+bill.id+'/split',data)}/>}
  </>
  const record=(outcome:string)=>write('/api/restaurant-orders/'+bill.id+'/split',{
    action:'record_terminal_evidence',attemptKey,expectedAttemptRevision:pending.revision,legIndex:index,
    terminalId:leg.terminalId,businessDate:leg.businessDate,reference,actualAmount:outcome==='declined'?'0':leg.amount,
    currency:bill.split!.currency,outcome,capturedAt:new Date().toISOString()})
  const finalize=()=>{
    const payments=terms.payments.map((l,i)=>({method:l.method,amount:l.amount,giftCardId:l.giftCardId,reference:pending.results[i]?.reference}))
    if(terms.saleId)return write('/api/sales/'+terms.saleId+'/payments',{...payments[0],attemptKey,intentDigest,expectedOutstanding:part.outstanding},false,attemptKey)
    const cartItems=part.lines.map(l=>{
      const s=bill.items.find(i=>i.id===l.restaurantOrderItemId)!
      return {restaurantOrderItemId:s.id,itemId:s.itemId,name:s.itemName,unitPrice:s.unitPrice,restaurantBillPartLineId:l.id,
        quantityShare:{numerator:l.quantityNumerator,denominator:l.quantityDenominator},total:l.grossAmount,performers:s.performers??undefined}
    })
    return write('/api/sales',{attemptKey,intentDigest,restaurantOrderId:bill.id,expectedUpdatedAt:bill.updatedAt,
      orderType:bill.orderType,allocationDigest:bill.split!.allocationDigest,restaurantBillPartId:part.id,cartItems,
      customerId:bill.customerId??undefined,subtotal:part.subtotal,discount:part.discountAmount,tax:part.taxAmount,
      total:terms.total,loyaltyPointsRedeemed:terms.loyaltyPointsRedeemed,tipAmount:part.tipAmount,
      additionalTipAmount:terms.additionalTipAmount,creditAmount:terms.creditAmount,posOpeningEntryId:terms.posOpeningEntryId,payments},false,attemptKey)
  }
  return <section className="flex flex-wrap gap-2 rounded-lg border p-3">
    <p className="w-full"><bdi>{leg.terminalId} · {t(leg.method)} · {leg.amount} {bill.split!.currency}</bdi></p>
    {pending.canResolve&&pending.state==='approved'&&<ManagerDecision key={attemptKey+pending.revision} pending={pending}
      submit={data=>write('/api/restaurant-orders/'+bill.id+'/split',data)}/>}
    {pending.state==='approved'?<Button className={primary} onClick={finalize}>{t('finish')}</Button>:<>
      <label>{t('reference')} <Input value={reference} className={control+' w-32'} onChange={e=>setReference(e.target.value)}/></label>
      {(['approved','declined','unknown'] as const).map(outcome=><Button key={outcome} className={control}
        disabled={!reference.trim()} onClick={()=>{void record(outcome);setReference('')}}>{t(outcome)}</Button>)}
    </>}
  </section>
}

function ManagerDecision({pending,submit}:{pending:Pending;submit:(data:object)=>Promise<void>}){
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
      onClick={()=>resolve(resolved)}>{t(resolved)}</Button>}
    <Button className={control} disabled={!ready||(!canReverse&&!(cash&&allDeclined))||(cash&&(!cashReceived.ok||!returned))}
      onClick={()=>resolve('verified_compensated')}>{t('confirmCompensation')}</Button>
  </section>
}
