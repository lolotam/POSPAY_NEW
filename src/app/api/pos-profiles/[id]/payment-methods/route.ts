import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { posProfiles, posProfilePaymentMethods, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { posProfilePaymentMethodsSchema } from '@/lib/validation/schemas/pos'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'

// GET payment methods for a POS profile
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // A register of another branch is invisible to a scoped person, so it
      // is answered like a register that does not exist: the same body as a
      // missing id.
      const visible = visibleRow(scopeOf(session), profile)
      if (!visible) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      const paymentMethods = await db.query.posProfilePaymentMethods.findMany({
        where: and(
          eq(posProfilePaymentMethods.posProfileId, id),
          eq(posProfilePaymentMethods.tenantId, session.user.tenantId),
        ),
        orderBy: (pm, { asc }) => [asc(pm.sortOrder)],
      })

      return NextResponse.json(paymentMethods)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/payment-methods', error)
    return NextResponse.json({ error: 'Failed to fetch payment methods' }, { status: 500 })
  }
}

// POST/PUT - Replace all payment methods for a POS profile
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, posProfilePaymentMethodsSchema)
    if (!parsed.success) return parsed.response
    const { paymentMethods } = parsed.data

    return await withTenant(session, async (db) => {
      // The stamped parent is loaded first (station 1.9b, P).
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // The write of a child row needs the register itself to be inside the
      // scope of the person (station 1.9b, P): the register is not hidden by
      // a branch RLS, so the refusal is a 403.
      assertRowFoundInScope(scopeOf(session), profile)

      // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.
      // Station 0189: follow tenants (FOR KEY SHARE) -> pos_profiles
      // (FOR NO KEY UPDATE) -> tenant_usage (slot 12) ->
      // pos_profile_payment_methods, matching company deletion (tenants
      // FOR UPDATE -> child tables -> tenant_usage) and serializing with
      // offline settlement's pos_profiles FOR SHARE while keeping the FK on
      // account_id safe against DELETE accounts/[id].
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('key share')
        .limit(1)
      await db.select({ id: posProfiles.id }).from(posProfiles)
        .where(and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ))
        .for('no key update')
      await lockTenantUsageForGL(db, session.user.tenantId)
      await db.delete(posProfilePaymentMethods)
        .where(and(
          eq(posProfilePaymentMethods.posProfileId, id),
          eq(posProfilePaymentMethods.tenantId, session.user.tenantId),
        ))

      if (paymentMethods.length > 0) {
        const pmValues = paymentMethods.map((pm, index) => ({
          tenantId: session.user.tenantId,
          posProfileId: id,
          paymentMethod: typeof pm === 'string' ? pm : pm.paymentMethod,
          isDefault: typeof pm === 'string' ? index === 0 : (pm.isDefault || index === 0),
          allowInReturns: typeof pm === 'string' ? true : (pm.allowInReturns !== false),
          sortOrder: index,
        }))
        await db.insert(posProfilePaymentMethods).values(pmValues)
      }

      // Fetch updated
      const updated = await db.query.posProfilePaymentMethods.findMany({
        where: and(
          eq(posProfilePaymentMethods.posProfileId, id),
          eq(posProfilePaymentMethods.tenantId, session.user.tenantId),
        ),
        orderBy: (pm, { asc }) => [asc(pm.sortOrder)],
      })

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [profile.branchId] })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-profiles/[id]/payment-methods', error)
    return NextResponse.json({ error: 'Failed to update payment methods' }, { status: 500 })
  }
}
