import { NextResponse } from 'next/server'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { stationBranch, stationEndpoint, stationError, checkStationAccess } from '@/lib/pos/kitchen-station-access'
import { saveStationConfig, stationConfig } from '@/lib/pos/kitchen-stations'
import { validateBody } from '@/lib/validation/helpers'
import { catalogueQuery, stationChanges, stationParams } from '@/lib/validation/schemas/kitchen-stations'
import { z } from 'zod'

type Context = { params: Promise<{ id: string }> }

async function resource(request: Request, context: Context) {
  const params = stationParams.safeParse(await context.params)
  const query = new URL(request.url).searchParams
  const parsed = catalogueQuery.safeParse(Object.fromEntries(query))
  if (!params.success || !parsed.success || query.getAll('page').length > 1) return null
  return { branchId: params.data.id, page: parsed.data.page }
}

const invalid = () => stationError('KITCHEN_STATION_ASSIGNMENT_INVALID')

export async function GET(request: Request, context: Context) {
  return stationEndpoint(true, async actor => {
    const target = await resource(request, context)
    if (!target) return invalid()
    return withTenant(actor.session, async db => {
      const state = await stationBranch(db, actor, scopeOf(actor.session), target.branchId)
      const config = await stationConfig(db, state, target.page)
      return NextResponse.json(config, { headers: { 'X-Kitchen-Station-Revision': String(config.revision) } })
    })
  })
}

export async function PUT(request: Request, context: Context) {
  return stationEndpoint(true, async actor => {
    const target = await resource(request, context)
    if (!target) return invalid()
    const header = parseIdempotencyKey(request)
    if ('error' in header) return header.error
    const { key } = header
    if (!key) return NextResponse.json({ error: 'Idempotency-Key required' }, { status: 400 })
    const raw = await validateBody(request, z.unknown(), { strictBody: true })
    if (!raw.success) return raw.response
    const parsed = stationChanges.safeParse(raw.data)
    if (!parsed.success) {
      const name = parsed.error.issues.some(issue => issue.path.includes('name') || issue.path.includes('nameAr'))
      return name ? stationError('KITCHEN_STATION_NAME_INVALID') : invalid()
    }
    const { session, userId } = actor
    const { tenantId, accountId } = session.user
    const { branchId, page } = target
    const operation = 'kitchen-stations.configure'
    return withTenant(session, async db => {
      const state = await stationBranch(db, actor, scopeOf(actor.session), branchId, true)
      if (parsed.data.enabled === true) {
        return stationError('KITCHEN_STATION_ACTIVATION_DISABLED', 409)
      }
      const member = await resolveMembership(db, accountId, tenantId)
      const response = await runIdempotentWrite(db, {
        tenantId, scope: operation, key, userId, membershipId: member?.id ?? null,
        membershipActive: member?.isActive ?? !accountId, routeResources: target,
        requestHash: hashRequest(operation, target, parsed.data),
      }, async () => {
        const saved = await saveStationConfig(db, session, userId, state, parsed.data,
          page, () => checkStationAccess(db, actor))
        return NextResponse.json(saved, { headers: { 'X-Kitchen-Station-Revision': String(saved.revision) } })
      }, {
        scope: scopeOf(session), operationBranch: () => branchId,
        authorizeReplay: async stored => {
          await checkStationAccess(db, actor)
          return stored.branchId === branchId ? null : stationError('KITCHEN_STATION_NOT_FOUND', 404)
        },
      })
      if (response.ok && !response.headers.has('X-Kitchen-Station-Revision')) {
        const body = await response.clone().json().catch(() => null)
        if (body && typeof body === 'object' && typeof (body as { revision?: unknown }).revision === 'number') {
          response.headers.set('X-Kitchen-Station-Revision', String((body as { revision: number }).revision))
        }
      }
      return response
    })
  })
}
