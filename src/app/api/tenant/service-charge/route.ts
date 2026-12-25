import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { tenants } from '@/lib/db/schema'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { localUser } from '@/lib/attendance/access'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logError } from '@/lib/ai/error-logger'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { parseServiceChargeSettingsInput } from '@/lib/validation/schemas/service-charge'
import { formatServicePercentage } from '@/lib/pos/restaurant-service-charge'

const policyColumns = {
  businessType: tenants.businessType,
  currency: tenants.currency,
  serviceChargeEnabled: tenants.serviceChargeEnabled,
  serviceChargeRateBps: tenants.serviceChargeRateBps,
  serviceChargeRevision: tenants.serviceChargeRevision,
  serviceChargeUpdatedAt: tenants.serviceChargeUpdatedAt,
}

type PolicyRow = {
  serviceChargeEnabled: boolean
  serviceChargeRateBps: number | null
  serviceChargeRevision: number
  serviceChargeUpdatedAt: Date | null
}

function policyPayload(row: PolicyRow) {
  const rateBps = row.serviceChargeEnabled && row.serviceChargeRateBps !== null ? row.serviceChargeRateBps : 0
  return {
    enabled: row.serviceChargeEnabled,
    percentage: formatServicePercentage(rateBps),
    rateBps,
    revision: String(row.serviceChargeRevision),
    updatedAt: row.serviceChargeUpdatedAt ? row.serviceChargeUpdatedAt.toISOString() : null,
  }
}

// GET the restaurant service charge policy (read-only operational policy).
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const response = await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))
      const [company] = await db.select(policyColumns).from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
      if (!company) {
        return NextResponse.json({ error: 'Tenant not found' }, { status: 404 })
      }
      if (company.businessType !== 'restaurant') {
        return NextResponse.json(
          { error: 'Service charge is only available for restaurants', code: 'SERVICE_CHARGE_INELIGIBLE' },
          { status: 400 },
        )
      }
      return NextResponse.json(policyPayload(company), {
        headers: { 'Cache-Control': 'private, no-store' },
      })
    })
    return response
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/tenant/service-charge', error)
    return NextResponse.json({ error: 'Failed to fetch service charge settings' }, { status: 500 })
  }
}

// PUT update the restaurant service charge policy with a locked revision.
export async function PUT(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      const scope = scopeOf(session)
      requireCompanyScreen(scope)
      const tenantId = session.user.tenantId

      // The effective permission is read inside the transaction with no cache.
      const actor = await localUser(db, tenantId, session.user.id, session.user.accountId)
      if (!actor) {
        return NextResponse.json(
          { error: 'Forbidden', code: 'SERVICE_CHARGE_FORBIDDEN' },
          { status: 403 },
        )
      }
      const decision = await requireFreshPermission(db, {
        userId: actor.id, accountId: actor.accountId, permission: 'manageSettings',
      })
      if (decision.kind !== 'granted') {
        return NextResponse.json(
          { error: 'Forbidden', code: 'SERVICE_CHARGE_FORBIDDEN' },
          { status: 403 },
        )
      }

      const parsedBody = await validateBody(request, z.unknown())
      if (!parsedBody.success) return parsedBody.response
      const input = parseServiceChargeSettingsInput(parsedBody.data)
      if (!input.ok) {
        return NextResponse.json(
          { error: input.error, ...(input.code && { code: input.code }) },
          { status: input.status },
        )
      }

      const [company] = await db.select(policyColumns).from(tenants)
        .where(eq(tenants.id, tenantId)).for('no key update')
      if (!company) {
        return NextResponse.json({ error: 'Tenant not found' }, { status: 404 })
      }
      if (company.businessType !== 'restaurant') {
        return NextResponse.json(
          { error: 'Service charge is only available for restaurants', code: 'SERVICE_CHARGE_INELIGIBLE' },
          { status: 400 },
        )
      }
      const currentRevision = String(company.serviceChargeRevision)
      if (currentRevision !== input.value.expectedRevision) {
        return NextResponse.json(
          { error: 'Service charge settings changed', code: 'CONFLICT' },
          { status: 409 },
        )
      }

      const now = new Date()
      const nextRevision = company.serviceChargeRevision + 1
      const previousRateBps = company.serviceChargeEnabled ? company.serviceChargeRateBps : null
      const nextRateBps = input.value.enabled ? input.value.rateBps : null
      const policy = {
        serviceChargeEnabled: input.value.enabled,
        serviceChargeRateBps: nextRateBps,
        serviceChargeRevision: nextRevision,
        serviceChargeUpdatedAt: now,
      }
      await db.update(tenants).set(policy).where(eq(tenants.id, tenantId))

      // The configuration activity belongs to the transaction of the write: a
      // failure of the audit rolls the policy change back.
      await logActivityTx(db, {
        tenantId, userId: actor.id, action: 'update',
        entityType: 'restaurant_service_charge', entityId: tenantId,
        entityName: 'Restaurant service charge',
        description: input.value.enabled
          ? `Enabled restaurant service charge at ${formatServicePercentage(input.value.rateBps ?? 0)}%`
          : 'Disabled restaurant service charge',
        metadata: {
          scope: scope.mode === 'company' ? { mode: 'company' } : { mode: 'scoped', branchIds: scope.branchIds },
          previous: {
            enabled: company.serviceChargeEnabled,
            rateBps: previousRateBps,
            percentage: previousRateBps !== null ? formatServicePercentage(previousRateBps) : null,
            revision: currentRevision,
          },
          next: {
            enabled: input.value.enabled,
            rateBps: nextRateBps,
            percentage: nextRateBps !== null ? formatServicePercentage(nextRateBps) : null,
            revision: String(nextRevision),
          },
          changedAt: now.toISOString(),
        },
      })

      broadcastChange(tenantId, 'tenant', 'updated', tenantId)
      return NextResponse.json(policyPayload(policy))
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/tenant/service-charge', error)
    return NextResponse.json({ error: 'Failed to update service charge settings' }, { status: 500 })
  }
}
