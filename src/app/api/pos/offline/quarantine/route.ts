import {requireBranchAccess} from '@/lib/branches/scope'
import {intake} from '@/lib/pos/offline/intake'
export async function POST(request:Request){
 return intake(request,'upload',requireBranchAccess)
}
