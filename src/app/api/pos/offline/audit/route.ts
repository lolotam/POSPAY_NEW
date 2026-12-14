import {requireBranchAccess} from '@/lib/branches/scope'
import {authenticated} from '@/lib/pos/offline/device'
import {lookup} from '@/lib/pos/offline/review'
export async function GET(request:Request){
 return authenticated(request,requireBranchAccess,async c=>lookup(c,request,true))
}
