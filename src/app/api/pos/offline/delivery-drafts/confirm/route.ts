import {NextResponse} from 'next/server'
import {requireBranchAccess} from '@/lib/branches/scope'
import {authenticated} from '@/lib/pos/offline/device'
import {confirmDraft} from '@/lib/pos/delivery/confirm-draft'
import {DELIVERY_SCHEDULING_REFUSAL_CODE} from '@/lib/pos/delivery/scheduling'
import {draftEnvelope} from '@/lib/validation/schemas/offline-pos'
import {deliveryDraftConfirmationRequestSchema} from '@/lib/validation/schemas/restaurant-delivery'

export async function POST(request:Request){
 return authenticated(request,requireBranchAccess,async c=>{
   const invalid=()=>NextResponse.json({error:'INVALID_DRAFT'},{status:400})
   const text=await request.text()
   if(Buffer.byteLength(text)>524288)return invalid()
   let value:unknown
   try{value=JSON.parse(text)}catch{return invalid()}
   const envelope=draftEnvelope.safeParse(value)
   if(!envelope.success)return invalid()
   const {currency,draft,...auth}=envelope.data
   const parsed=deliveryDraftConfirmationRequestSchema(currency).safeParse(draft)
   if(!parsed.success){
     if(parsed.error.issues.some(issue=>issue.code==='custom'&&issue.params?.code===DELIVERY_SCHEDULING_REFUSAL_CODE))
       return NextResponse.json({error:DELIVERY_SCHEDULING_REFUSAL_CODE},{status:400})
     return invalid()
   }
   const key=request.headers.get('Idempotency-Key')
   if(key!==parsed.data.clientOrderId||key!==key.toLowerCase())return NextResponse.json({error:'COMMAND_CHANGED'},{status:409})
   return confirmDraft(c,auth,parsed.data,currency)
 })
}
