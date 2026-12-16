import { requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { reconcile, reconcileSchema } from '@/lib/pos/offline/credit-server'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { deviceParam } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request, context: { params: Promise<{ deviceId: string }> }) {
  const company = (session: import('@/lib/auth').CompanySession) => requireCompanyScreen(scopeOf(session))
  return authenticated(request, requireBranchAccess, async c => {
    const params = validateParams(await context.params, deviceParam, request)
    if (!params.success) return params.response
    const parsed = await validateBody(request, reconcileSchema)
    if (!parsed.success) return parsed.response
    return reconcile(c, request, params.data.deviceId, parsed.data)
  }, 'manageCustomerCredit', company)
}
