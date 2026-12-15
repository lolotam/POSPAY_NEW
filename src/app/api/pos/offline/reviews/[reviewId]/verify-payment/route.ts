import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { verifyTerminal } from '@/lib/pos/offline/review'

export async function POST(request:Request,ctx:{params:Promise<{reviewId:string}>}) {
  return authenticated(request,requireBranchAccess,async c=>verifyTerminal(c,request,await ctx.params))
}
