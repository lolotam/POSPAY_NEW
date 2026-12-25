import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { activityLogs, tenants, users } from '@/lib/db/schema'
import { and, desc, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { updateTenantSchema } from '@/lib/validation/schemas/users'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { localUser } from '@/lib/attendance/access'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { logActivityTx } from '@/lib/utils/activity-log'
import { operationalServicePolicy } from '@/lib/pos/restaurant-service-charge'

const salonWamdSetting = 'salon-wamd-setting'

// GET tenant settings (tax rate, currency, etc.)
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      const tenant = await db.query.tenants.findFirst({
        where: eq(tenants.id, session.user.tenantId),
        columns: {
          id: true,
          name: true,
          businessType: true,
          currency: true,
          country: true,
          salonWamdMobile: true,
          taxRate: true,
          taxInclusive: true,
          timezone: true,
          aiEnabled: true,
          aiConsentAcceptedAt: true,
          phone: true,
          address: true,
          email: true,
          serviceChargeEnabled: true,
          serviceChargeRateBps: true,
          serviceChargeRevision: true,
        },
      })

      if (!tenant) {
        return NextResponse.json({ error: 'Tenant not found' }, { status: 404 })
      }

      const [notice] = session.user.role === 'owner' ? await db.select({ changedAt: activityLogs.createdAt })
        .from(activityLogs).where(and(eq(activityLogs.tenantId, tenant.id), eq(activityLogs.entityType, salonWamdSetting)))
        .orderBy(desc(activityLogs.createdAt)).limit(1) : []
      // Station 5.2: the operational service policy travels with the POS
      // initialization projection. It is read-only evidence for pricing; the
      // configuration stays behind the settings permission matrix.
      const { serviceChargeEnabled, serviceChargeRateBps, serviceChargeRevision, ...tenantInfo } = tenant
      return NextResponse.json({
        ...tenantInfo,
        serviceCharge: operationalServicePolicy({
          enabled: serviceChargeEnabled,
          rateBps: serviceChargeRateBps,
          revision: serviceChargeRevision,
        }),
        salonWamdChangedAt: notice?.changedAt ?? null,
      }, {
        headers: { 'Cache-Control': 'private, no-store' },
      })
    })
  } catch (error) {
    logError('api/tenant', error)
    return NextResponse.json({ error: 'Failed to fetch tenant settings' }, { status: 500 })
  }
}

// PUT update tenant settings (business type for testing)
export async function PUT(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    // Note: tenants table doesn't have RLS, but we use withTenant for consistency
    // and to ensure proper connection handling
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before the body is read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, updateTenantSchema, { preserveNullFields: ['salonWamdMobile'] })
      if (!parsed.success) return parsed.response
      const { businessType, timezone, aiEnabled, taxRate, taxInclusive, salonWamdMobile } = parsed.data
      const tenantId = session.user.tenantId

      // The default activity is the authority for the business type (K7): the
      // type is changed in Settings -> Activities, never through the tenant
      // settings, so the two writers cannot drift apart.
      if (businessType !== undefined) {
        return NextResponse.json(
          { error: 'Change the business type from Settings → Activities' },
          { status: 400 }
        )
      }

      // Build update data
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: Record<string, any> = { updatedAt: new Date() }
      let mobileChange: { actorId: string; previous: string | null; next: string | null } | undefined
      if (salonWamdMobile !== undefined) {
        const actor = await localUser(db, tenantId, session.user.id, session.user.accountId)
        const [person] = actor ? await db.select({ role: users.role }).from(users)
          .where(and(eq(users.tenantId, tenantId), eq(users.id, actor.id))).for('share') : []
        if (!actor || !person || !['owner', 'system_manager'].includes(person.role)
          || (await requireFreshPermission(db, { userId: actor.id, accountId: actor.accountId,
            permission: 'manageSettings' })).kind !== 'granted') {
          return NextResponse.json({ code: 'SALON_WAMD_WRITE_FORBIDDEN' }, { status: 403 })
        }
        const [current] = await db.select({
          previous: tenants.salonWamdMobile, country: tenants.country, currency: tenants.currency,
        }).from(tenants).where(eq(tenants.id, tenantId)).for('no key update')
        if (!current || (salonWamdMobile !== null && (current.country !== 'KW' || current.currency !== 'KWD'))) {
          return NextResponse.json({ code: 'SALON_WAMD_INELIGIBLE' }, { status: 422 })
        }
        updateData.salonWamdMobile = salonWamdMobile
        if (current.previous !== salonWamdMobile) {
          mobileChange = { actorId: actor.id, previous: current.previous, next: salonWamdMobile }
        }
      }

      if (timezone !== undefined) {
        // Validate timezone using Intl API
        try {
          Intl.DateTimeFormat(undefined, { timeZone: timezone })
        } catch {
          return NextResponse.json({ error: 'Invalid timezone' }, { status: 400 })
        }
        updateData.timezone = timezone
      }

      if (taxRate !== undefined) {
        updateData.taxRate = String(taxRate)
      }

      if (taxInclusive !== undefined) {
        updateData.taxInclusive = taxInclusive
      }

      if (aiEnabled !== undefined) {
        updateData.aiEnabled = !!aiEnabled
        // Record consent timestamp when enabling AI for the first time
        if (aiEnabled) {
          const tenant = await db.query.tenants.findFirst({
            where: eq(tenants.id, session.user.tenantId),
            columns: { aiConsentAcceptedAt: true },
          })
          if (!tenant?.aiConsentAcceptedAt) {
            updateData.aiConsentAcceptedAt = new Date()
          }
        }
      }

      if (Object.keys(updateData).length <= 1) {
        return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
      }

      await db.update(tenants)
        .set(updateData)
        .where(eq(tenants.id, tenantId))
      if (mobileChange) {
        await logActivityTx(db, {
          tenantId, userId: mobileChange.actorId, action: 'update', entityType: salonWamdSetting, entityId: tenantId,
          metadata: { previous: mobileChange.previous, next: mobileChange.next },
        })
      }

      // Broadcast tenant settings update
      logAndBroadcast(session.user.tenantId, 'tenant', 'updated', session.user.tenantId)

      return NextResponse.json({ success: true, ...updateData, salonWamdChanged: !!mobileChange })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/tenant', error)
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 })
  }
}
