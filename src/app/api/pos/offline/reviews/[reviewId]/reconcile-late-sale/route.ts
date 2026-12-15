import {requireBranchAccess} from '@/lib/branches/scope'
import {authenticated} from '@/lib/pos/offline/device'
import {reconcileLate} from '@/lib/pos/offline/late'
import {NextResponse} from 'next/server'
import {PostingRequiredError} from '@/lib/accounting/post-if-enabled'
export async function POST(request:Request,ctx:{params:Promise<{reviewId:string}>}){
 try{
   return await authenticated(request,requireBranchAccess,async c=>reconcileLate(c,request,await ctx.params))
 }catch(error){
   if(error instanceof PostingRequiredError)return NextResponse.json({error:'POSTING_REQUIRED'},{status:409})
   if((error as {cause?:{code?:string}}).cause?.code==='23514')return NextResponse.json({error:'RECONCILIATION_FAILED'},{status:409})
   if(error instanceof Error&&/^(Cannot post to closed fiscal year|Posting date .* is outside fiscal year|The fiscal year .* is closed)/.test(error.message))
     return NextResponse.json({error:'POSTING_PERIOD_CLOSED'},{status:409})
   throw error
 }
}
