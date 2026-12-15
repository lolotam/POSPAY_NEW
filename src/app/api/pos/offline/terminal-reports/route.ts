import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { confirmReport } from '@/lib/pos/offline/terminal'

export async function POST(request: Request) {
  return authenticated(request, requireBranchAccess, async c => confirmReport(c, request))
}
