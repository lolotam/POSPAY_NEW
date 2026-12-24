import {fromMinor} from '@/lib/money'
import {cashBill,attempt} from './offline-cash'
import {login,call} from './offline-fixture'
import type {commands} from './offline-commands'
import {POST as close} from '@/app/api/pos-opening-entries/[id]/close/route'
import {closeRequest} from './shift-checkout'
import {POST} from '@/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import {addMoney,subMoney} from '@/lib/money'
import {openBillsVersion,type OpenBillVersionEntry} from '@/lib/pos/open-bills-version'

export async function closeOpenTableShift(f:Awaited<ReturnType<typeof commands>>,counted:string){
 const id=f.scope.openingId
 const cash=addMoney('100.000',counted,'KWD')
 const refused=await close(closeRequest(id,cash),{params:Promise.resolve({id})})
 const {code,openBills}:{code:string,openBills:OpenBillVersionEntry[]}=await refused.json()
 expect([refused.status,code]).toEqual([409,'OPEN_TABLE_BILLS'])
 const confirm=async(shiftId:string,amount:string)=>{
   const response=await close(closeRequest(shiftId,amount,{
     shiftId,billIds:openBills.map(b=>b.id),listVersion:openBillsVersion(openBills),
   }),{params:Promise.resolve({id:shiftId})})
   const data=await response.json()
   expect([response.status,data.closingEntry?.id,data.error]).toEqual([200,expect.any(String),undefined])
   return data.closingEntry.id
 }
 // Both registers share the branch. Each owner confirms the other cashier's shift.
 await confirm(f.openings[1].id,'100.000')
 login(f.colleague,f.a.tenantId)
 try{return await confirm(id,cash)}
 finally{login(f.cashier,f.a.tenantId)}
}

export async function lateCash(f:Awaited<ReturnType<typeof commands>>,counted='4.750'){
 const {scope,pg}=f
 const {body,request,common,order}=await cashBill(f)
 const tender={method:'cash',amount:'5.000'}
 const command=f.make(2,{...common,origin:'online',operation:'sale.create',body:{...body,amount:'4.750',cashRetained:'4.750',
   cashTendered:'5.000',change:'0.250',request:{...request,subtotal:'4.750',total:'4.750',payments:[tender],
     cartItems:[{...request.cartItems[0],unitPrice:fromMinor(BigInt(2375),'KWD'),total:'4.750'}]}}})
 const id=scope.openingId
 const res=await close(closeRequest(id,addMoney('100',counted,'KWD')),{params:Promise.resolve({id})})
 const data=await res.json()
 expect([res.status,data.closingEntry?.id,data.error]).toEqual([200,expect.any(String),undefined])
 const closingEntryId=data.closingEntry.id as string
 const snapshot=async()=> (await pg.query('select * from pos_closing_reconciliation where tenant_id=$1 and closing_entry_id=$2 order by id',[scope.tenantId,closingEntryId])).rows
 const before=await snapshot()
 const reply=await attempt(command)
 expect([reply.status,(await reply.json()).reason]).toEqual([409,'SHIFT_CLOSED'])
 const [review]=(await pg.query<{id:string,chain_digest:string}>('select id,chain_digest from pos_offline_reviews where tenant_id=$1 and action_id=$2',[scope.tenantId,command.actionId])).rows
 login(f.colleague,f.a.tenantId,'manager')
 const decision={decisionId:crypto.randomUUID(),expectedReviewVersion:'1',chainDigest:review.chain_digest,openingEntryId:id,
   closingEntryId,cashAlreadyCounted:counted,cashReceivedSeparately:subMoney('4.750',counted,'KWD'),currency:'KWD',
   evidenceReference:'Signed drawer count 42',reason:'Original invoice received after closure'}
 const reconcile=(patch:object={})=>call(POST,{...decision,...patch},{reviewId:review.id})
 return {snapshot,before,command,decision,closingEntryId,order,body,reconcile}
}
