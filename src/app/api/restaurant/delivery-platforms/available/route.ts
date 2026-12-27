import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { AbortWrite } from '@/lib/idempotency'
import { withTenant } from '@/lib/db'
import { activities, branches } from '@/lib/db/schema'
import { listAvailablePlatformsForBranch } from '@/lib/pos/delivery-platform'
import {
  freshDeliveryPlatformAuthority,
  type PlatformAccessSession,
} from '@/lib/pos/delivery-platform-access'
import { availableDeliveryPlatformsQuerySchema } from '@/lib/validation/schemas/delivery-platforms'

/**
 * The catalogue a cashier may choose from for one branch of a restaurant: the
 * id and the display name of every enabled platform of the branch, and
 * nothing else — the commission is a commercial term and never reaches this
 * answer (AC-082). The branch is resolved against the caller scope, so a
 * scoped register reads its own branch only, and the answer is private and
 * never cached.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return await withTenant(session, async (db) => {
      // Authorization precedes disclosure: the caller is answered before the
      // query is examined, so an unauthorized or ineligible caller — or one
      // whose authority cannot be read — learns nothing about the branches
      // or the platforms of the company.
      const decision = await freshDeliveryPlatformAuthority(db, session as PlatformAccessSession, 'takeOrders')
      if (decision.kind === 'refused') {
        if (decision.code === 'PLATFORM_INELIGIBLE') {
          return NextResponse.json(
            { error: 'Delivery platforms are available to restaurant companies only', code: 'PLATFORM_INELIGIBLE' },
            { status: 400 },
          )
        }
        if (decision.code === 'PERMISSION_UNREADABLE') {
          return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
        }
        return NextResponse.json(
          { error: 'Delivery platform order taking is not available', code: decision.code },
          { status: 403 },
        )
      }

      const query = availableDeliveryPlatformsQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
      )
      if (!query.success || !query.data.branchId) {
        // A missing branch is a branch the caller cannot take an order for:
        // the same refusal a foreign or malformed branch gets, with no
        // difference an absent parameter could exploit.
        return NextResponse.json(
          { error: 'Delivery platforms are available to restaurant branches only', code: 'PLATFORM_INELIGIBLE' },
          { status: 400 },
        )
      }
      const branchId = query.data.branchId
      // The scope of the caller is checked before any branch read: a scoped
      // register that asks for another branch of its own company is answered
      // with the ordinary out-of-scope refusal, not with a difference between
      // "another branch" and "no such branch" (no existence leak).
      requireBranchAccess(scopeOf(session), branchId)

      const [branch] = await db
        .select({ id: branches.id })
        .from(branches)
        .innerJoin(activities, and(
          eq(activities.tenantId, branches.tenantId),
          eq(activities.id, branches.activityId),
        ))
        .where(and(
          eq(branches.tenantId, session.user.tenantId),
          eq(branches.id, branchId),
          eq(branches.isActive, true),
          eq(activities.isActive, true),
          eq(activities.businessType, 'restaurant'),
        ))
        .limit(1)
      if (!branch) {
        return NextResponse.json(
          { error: 'Delivery platforms are available to restaurant branches only', code: 'PLATFORM_INELIGIBLE' },
          { status: 400 },
        )
      }

      const platforms = await listAvailablePlatformsForBranch(
        db,
        session.user.tenantId,
        scopeOf(session),
        branchId,
      )
      return NextResponse.json(platforms, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/restaurant/delivery-platforms/available', error)
    return NextResponse.json({ error: 'Failed to load the delivery platforms' }, { status: 500 })
  }
}
