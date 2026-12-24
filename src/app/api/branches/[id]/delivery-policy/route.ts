import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { logError } from '@/lib/ai/error-logger'
import { branchRowNotFoundResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { errorResponse } from '@/lib/errors/response'
import type { ErrorCode } from '@/lib/errors/catalogue'
import { isUniqueViolation } from '@/lib/branches/errors'
import { freshDeliveryConfigureAuthority } from '@/lib/pos/delivery/access'
import {
  classifyDeliveryPolicyIssues,
  getDeliveryPolicyView,
  loadDeliveryBranchContext,
  publishDeliveryPolicy,
  type DeliveryPolicyIssue,
  type DeliveryPolicyRefusalCode,
} from '@/lib/pos/delivery/policy'
import { deliveryPolicyConfigSchema } from '@/lib/validation/schemas/restaurant-delivery'

function deliveryRefusal(
  request: Request,
  status: number,
  code: DeliveryPolicyRefusalCode | 'CONFLICT' | 'DELIVERY_SETTINGS_FORBIDDEN',
  message: string,
  extra: Record<string, unknown> = {},
): NextResponse {
  return errorResponse(
    request,
    { error: message, code, ...extra },
    { status, issue: { code: code as ErrorCode } },
  )
}

function refusalMessage(code: DeliveryPolicyRefusalCode): string {
  switch (code) {
    case 'DELIVERY_CONFIG_INCOMPLETE':
      return 'Delivery configuration is incomplete. Complete the weekly hours and active areas before activation.'
    case 'DELIVERY_ZONE_OVERLAP':
      return 'Delivery area names overlap with another active area.'
    case 'DELIVERY_HOURS_INVALID':
      return 'Delivery opening hours are invalid or conflict with each other.'
    default:
      return 'Delivery area or tariff is invalid.'
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsedParams = validateParams(await params, idParamSchema, request)
    if (!parsedParams.success) return parsedParams.response
    const branchId = parsedParams.data.id
    const tenantId = session.user.tenantId

    const outcome = await withTenantTransaction(session, async (tx) => {
      const authority = await freshDeliveryConfigureAuthority(tx, session)
      if (authority.kind === 'refused') return { kind: 'forbidden' as const }

      let scope
      try {
        scope = scopeOf(session)
      } catch {
        return { kind: 'forbidden' as const }
      }
      try {
        requireBranchAccess(scope, branchId)
      } catch {
        return { kind: 'notFound' as const }
      }

      const view = await getDeliveryPolicyView(tx, tenantId, branchId)
      if (!view) return { kind: 'notFound' as const }
      return { kind: 'ok' as const, view }
    })

    if (outcome.kind === 'forbidden') {
      return deliveryRefusal(request, 403, 'DELIVERY_SETTINGS_FORBIDDEN', 'You do not have permission to configure delivery.')
    }
    if (outcome.kind === 'notFound') return branchRowNotFoundResponse('Branch not found')

    const response = NextResponse.json(outcome.view)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    logError('api/branches/[id]/delivery-policy GET', error)
    return NextResponse.json({ error: 'Failed to load delivery policy' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsedParams = validateParams(await params, idParamSchema, request)
    if (!parsedParams.success) return parsedParams.response
    const branchId = parsedParams.data.id
    const tenantId = session.user.tenantId

    const actorUserId = await resolveUserIdRequired(session)
    if (!actorUserId) {
      return deliveryRefusal(request, 403, 'DELIVERY_SETTINGS_FORBIDDEN', 'You do not have permission to configure delivery.')
    }

    const outcome = await withTenantTransaction(session, async (tx) => {
      const authority = await freshDeliveryConfigureAuthority(tx, session, { userId: actorUserId })
      if (authority.kind === 'refused') return { kind: 'forbidden' as const }

      let scope
      try {
        scope = scopeOf(session)
      } catch {
        return { kind: 'forbidden' as const }
      }
      try {
        requireBranchAccess(scope, branchId)
      } catch {
        return { kind: 'notFound' as const }
      }

      const context = await loadDeliveryBranchContext(tx, tenantId, branchId)
      if (!context) return { kind: 'notFound' as const }

      let schema: ReturnType<typeof deliveryPolicyConfigSchema>
      try {
        schema = deliveryPolicyConfigSchema(context.currency)
      } catch {
        return {
          kind: 'refused' as const,
          code: 'DELIVERY_ZONE_INVALID' as DeliveryPolicyRefusalCode,
          issues: [{ field: 'currency', message: 'Unsupported currency' }] as DeliveryPolicyIssue[],
        }
      }

      const parsedBody = await validateBody(request, schema, { strictBody: true })
      if (!parsedBody.success) {
        if (parsedBody.response.status !== 400) {
          return { kind: 'response' as const, response: parsedBody.response }
        }
        let details: Array<{ field?: string; message?: string }> = []
        try {
          const payload = await parsedBody.response.clone().json() as {
            details?: Array<{ field?: string; message?: string }>
          }
          if (Array.isArray(payload.details)) details = payload.details
        } catch {
          details = []
        }
        if (details.length === 0) {
          return { kind: 'response' as const, response: parsedBody.response }
        }
        return {
          kind: 'refused' as const,
          code: classifyDeliveryPolicyIssues(details),
          issues: details.map((issue) => ({
            field: issue.field ?? '',
            message: issue.message ?? '',
          })),
        }
      }

      const published = await publishDeliveryPolicy(tx, {
        tenantId,
        branchId,
        actorUserId,
        config: parsedBody.data,
      })
      if (published.kind === 'saved') {
        return { kind: 'saved' as const, view: published.view }
      }
      if (published.kind === 'conflict') {
        return { kind: 'conflict' as const, currentRevision: published.currentRevision }
      }
      if (published.kind === 'not_found') return { kind: 'notFound' as const }
      return { kind: 'refused' as const, code: published.code, issues: published.issues }
    })

    if (outcome.kind === 'forbidden') {
      return deliveryRefusal(request, 403, 'DELIVERY_SETTINGS_FORBIDDEN', 'You do not have permission to configure delivery.')
    }
    if (outcome.kind === 'notFound') return branchRowNotFoundResponse('Branch not found')
    if (outcome.kind === 'response') return outcome.response
    if (outcome.kind === 'conflict') {
      return deliveryRefusal(request, 409, 'CONFLICT', 'Delivery policy was changed by another request.', {
        currentRevision: outcome.currentRevision,
      })
    }
    if (outcome.kind === 'refused') {
      return deliveryRefusal(request, 400, outcome.code, refusalMessage(outcome.code), {
        details: outcome.issues,
      })
    }

    const response = NextResponse.json(outcome.view)
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    if (
      isUniqueViolation(error, 'restaurant_delivery_areas_active_name_ar') ||
      isUniqueViolation(error, 'restaurant_delivery_areas_active_name_en')
    ) {
      return deliveryRefusal(request, 400, 'DELIVERY_ZONE_OVERLAP', refusalMessage('DELIVERY_ZONE_OVERLAP'))
    }
    logError('api/branches/[id]/delivery-policy PUT', error)
    return NextResponse.json({ error: 'Failed to save delivery policy' }, { status: 500 })
  }
}
