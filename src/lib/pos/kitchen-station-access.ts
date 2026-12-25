import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { authWithCompany, resolveUserId, type CompanySession } from '@/lib/auth'
import { requireAnyPermission, requirePermission } from '@/lib/auth/roles'
import { requireFreshPermission, type Permission } from '@/lib/auth/require-fresh-permission'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isUniqueViolation } from '@/lib/branches/errors'
import type { BranchScope } from '@/lib/branches/scope'
import { tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { ReferenceUnavailableError } from '@/lib/validation/tenant-references'
import { logError } from '@/lib/ai/error-logger'
import { refuse } from './restaurant-bill'
import { lockKitchenRouting } from './kitchen-stations'

const read: Permission[] = ['takeRestaurantOrders', 'manageRestaurantOrders']
const manage = 'manageKitchenStations'
type Actor = { session: CompanySession; userId: string; admin: boolean }

export function stationError(code: string, status = 400) {
  return NextResponse.json({ error: code, code }, { status })
}

export async function stationEndpoint(admin: boolean, run: (actor: Actor) => Promise<NextResponse>) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const denied = admin ? requirePermission(session, manage) : requireAnyPermission(session, read)
    if (denied) return admin && denied.status === 403 ? stationError('KITCHEN_STATION_FORBIDDEN', 403) : denied
    const userId = await resolveUserId(session)
    if (!userId) return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    const response = await run({ session, userId, admin })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const hierarchy = hierarchyErrorResponse(error)
    if (hierarchy) return hierarchy
    if (error instanceof ReferenceUnavailableError) return stationError('KITCHEN_STATION_NOT_FOUND', 404)
    if (isUniqueViolation(error, 'ks_en') || isUniqueViolation(error, 'ks_ar')) {
      return stationError('KITCHEN_STATION_NAME_EXISTS', 409)
    }
    logError('api/kitchen-stations', error)
    return NextResponse.json({ error: 'Kitchen stations unavailable' }, { status: 500 })
  }
}

export async function checkStationAccess(db: TenantDb, { session, userId, admin }: Actor) {
  const { accountId, tenantId } = session.user
  const permissions: Permission[] = admin ? [manage] : read
  let held = false
  for (const permission of permissions) {
    const decision = await requireFreshPermission(db, { userId, accountId, permission })
    if (decision.kind === 'granted') {
      held = true
      break
    }
    if (decision.code === 'PERMISSION_UNREADABLE') refuse('Permissions are temporarily unavailable', 503)
  }
  if (!held) refuse('Insufficient permissions', 403, admin ? 'KITCHEN_STATION_FORBIDDEN' : undefined)
  const [tenant] = await db.select({ type: tenants.businessType }).from(tenants).where(eq(tenants.id, tenantId))
  if (tenant?.type !== 'restaurant') refuse('Restaurant required', 400, 'KITCHEN_STATION_INELIGIBLE')
}

export async function stationBranch(db: TenantDb, actor: Actor, scope: BranchScope, branchId: string, write = false) {
  const { tenantId } = actor.session.user
  await checkStationAccess(db, actor)
  const states = await lockKitchenRouting(db, tenantId, scope, [branchId], write ? 'exclusive' : 'shared')
  const state = states.get(branchId.toLowerCase())
  if (!state) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
  if (!(await branchOutputs(db, tenantId, scope, branchId)).length) {
    refuse('Active restaurant branch required', 400, 'KITCHEN_STATION_INELIGIBLE')
  }
  return { tenantId, branchId, ...state }
}
