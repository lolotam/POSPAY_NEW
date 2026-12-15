import {requireBranchAccess} from '@/lib/branches/scope'
import {authenticated} from '@/lib/pos/offline/device'
import {lookup} from '@/lib/pos/offline/review'
export async function GET(request:Request,ctx:{params:Promise<{reviewId:string}>}){
 return authenticated(request,requireBranchAccess,async c=>lookup(c,request,false,(await ctx.params).reviewId))
}
