import { requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { assign, assignSchema } from '@/lib/pos/offline/credit-server'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { deviceParam } from '@/lib/validation/schemas/offline-pos'

export async function PUT(request: Request, context: { params: Promise<{ deviceId: string }> }) {
  const company = (session: import('@/lib/auth').CompanySession) => requireCompanyScreen(scopeOf(session))
  return authenticated(request, requireBranchAccess, async c => {
    const params = validateParams(await context.params, deviceParam, request)
    if (!params.success) return params.response
    const parsed = await validateBody(request, assignSchema)
    if (!parsed.success) return parsed.response
    return assign(c, request, params.data.deviceId, parsed.data)
  }, 'manageCustomerCredit', company)
}
