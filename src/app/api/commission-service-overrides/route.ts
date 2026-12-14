import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionServiceOverrides, items, users } from '@/lib/db/schema'
import { and, desc, eq, sql } from 'drizzle-orm'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import {
  commissionOverridesListSchema,
  createCommissionServiceOverrideSchema,
} from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isUniqueViolation } from '@/lib/branches/errors'
import { commissionErrorResponse, formatMinorUnits } from '@/lib/commissions/rules'
import { isActiveTenantStaff } from '@/lib/commissions/staff'
import { parseMoney } from '@/lib/commissions/engine'
import { acquireSalonRuleLock } from '@/lib/commissions/posting-rules'
import type { TenantDb } from '@/lib/db/tenant-context'

// The overrides of a service for a staff member (station 4.4, decision P1).
//
// An override beats the plan of the staff member. It is a history of inputs:
// one override per staff member, per service and per date (Q5), and a row
// that is in effect is never edited. The way to change it is a new row with a
// later date.
//
// The service is an item of the catalog of kind service (station 4.2): a
// product cannot carry a commission rule.

// GET the overrides of the company.
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a company screen is refused before any read of the
      // company, and before the refusal of the business type.
      requireCompanyScreen(scopeOf(session))

      // The permission of the station comes before the business type of the
      // company: the refusal of the person comes before the refusal of the
      // company, the way the staff file of station 4.13 orders its refusals.
      const permError = requirePermission(session, 'manageCommissions')
      if (permError) return permError

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const parsed = validateSearchParams(request, commissionOverridesListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, all, userId, serviceId } = parsed.data

      const conditions = [
        eq(commissionServiceOverrides.tenantId, session.user.tenantId),
      ]
      if (userId) conditions.push(eq(commissionServiceOverrides.userId, userId))
      if (serviceId) conditions.push(eq(commissionServiceOverrides.serviceId, serviceId))
      const whereClause = and(...conditions)

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commissionServiceOverrides)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const rows = await db
        .select({
          id: commissionServiceOverrides.id,
          userId: commissionServiceOverrides.userId,
          userName: users.fullName,
          serviceId: commissionServiceOverrides.serviceId,
          serviceName: items.name,
          ruleKind: commissionServiceOverrides.ruleKind,
          rulePctBps: commissionServiceOverrides.rulePctBps,
          ruleFixedAmount: commissionServiceOverrides.ruleFixedAmount,
          // The date is read as text: the driver turns a date into a local
          // midnight, and the day of the rule must not move with the time zone
          // of the server.
          effectiveFrom: sql<string>`${commissionServiceOverrides.effectiveFrom}::text`,
          createdBy: commissionServiceOverrides.createdBy,
          createdAt: commissionServiceOverrides.createdAt,
        })
        .from(commissionServiceOverrides)
        .leftJoin(users, eq(commissionServiceOverrides.userId, users.id))
        .leftJoin(items, eq(commissionServiceOverrides.serviceId, items.id))
        .where(whereClause)
        .orderBy(desc(commissionServiceOverrides.createdAt))
        .limit(all ? 1000 : pageSize)
        .offset(all ? 0 : offset)

      return NextResponse.json({
        data: rows,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-service-overrides', error)
    return NextResponse.json({ error: 'Failed to fetch the commission overrides' }, { status: 500 })
  }
}

// POST create an override of a service for a staff member.
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a company screen is refused before the body is read and
      // before the refusal of the business type.
      requireCompanyScreen(scopeOf(session))

      // The permission of the station comes before the business type of the
      // company: the refusal of the person comes before the refusal of the
      // company, the way the staff file of station 4.13 orders its refusals.
      const permError = requirePermission(session, 'manageCommissions')
      if (permError) return permError

      // The routes of the station are the routes of a salon company: a company
      // of another business type gets 404, so the route does not disclose that
      // it exists.
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      const parsed = await validateBody(request, createCommissionServiceOverrideSchema)
      if (!parsed.success) return parsed.response
      const { userId, serviceId, ruleKind, rulePctBps, ruleFixedAmount, effectiveFrom } =
        parsed.data

      const active = await isActiveTenantStaff(db, session.user.tenantId, userId)
      if (!active) {
        return commissionErrorResponse(
          'COMMISSION_STAFF_NOT_FOUND',
          'The staff member is not an active staff member of this company',
          404,
        )
      }

      // The service is an item of the catalog of kind service.
      const service = await db.query.items.findFirst({
        where: and(
          eq(items.tenantId, session.user.tenantId),
          eq(items.id, serviceId),
        ),
        columns: { id: true, name: true, kind: true },
      })
      if (!service) {
        return commissionErrorResponse(
          'COMMISSION_SERVICE_NOT_FOUND',
          'The service does not exist in this company',
          404,
        )
      }
      if (service.kind !== 'service') {
        return commissionErrorResponse(
          'COMMISSION_SERVICE_INVALID',
          'A commission rule can only name a service of the catalog',
          400,
        )
      }

      // The kind of the rule and its value belong together: a percentage
      // carries its basis points, a fixed amount carries its amount, and the
      // other kinds carry nothing.
      let pctBps: number | null = null
      let fixedAmount: string | null = null
      if (ruleKind === 'PCT') {
        if (rulePctBps === undefined) {
          return commissionErrorResponse(
            'COMMISSION_OVERRIDE_INVALID',
            'A percentage rule carries its percentage in basis points',
            400,
          )
        }
        pctBps = rulePctBps
      } else if (ruleKind === 'FIXED') {
        if (ruleFixedAmount === undefined) {
          return commissionErrorResponse(
            'COMMISSION_OVERRIDE_INVALID',
            'A fixed rule carries its amount',
            400,
          )
        }
        let minor: bigint
        try {
          minor = parseMoney(ruleFixedAmount)
        } catch {
          return commissionErrorResponse(
            'COMMISSION_OVERRIDE_INVALID',
            'The amount of a fixed rule is not a valid amount',
            400,
          )
        }
        fixedAmount = formatMinorUnits(minor)
      } else if (rulePctBps !== undefined || ruleFixedAmount !== undefined) {
        return commissionErrorResponse(
          'COMMISSION_OVERRIDE_INVALID',
          'This rule carries no value',
          400,
        )
      }

      let currentUserId: string
      try {
        currentUserId = await resolveUserIdRequired(session)
      } catch {
        return NextResponse.json(
          { error: 'The session does not name a staff member of this company' },
          { status: 400 },
        )
      }

      // Station 4.5 (section 1.2, item 1): the creation of a rule takes the
      // exclusive side of the tenant rule lock before it writes the row.
      await acquireSalonRuleLock(db as unknown as TenantDb, session.user.tenantId, 'exclusive')

      try {
        const [created] = await db
          .insert(commissionServiceOverrides)
          .values({
            tenantId: session.user.tenantId,
            userId,
            serviceId,
            ruleKind,
            rulePctBps: pctBps,
            ruleFixedAmount: fixedAmount,
            effectiveFrom,
            createdBy: currentUserId,
          })
          .returning()

        return NextResponse.json(created, { status: 201 })
      } catch (error) {
        // One override per staff member, per service and per date (Q5).
        if (
          isUniqueViolation(
            error,
            'commission_service_overrides_user_service_date_key',
          )
        ) {
          return commissionErrorResponse(
            'COMMISSION_OVERRIDE_EXISTS',
            'This staff member already has an override of this service from that date',
            409,
          )
        }
        throw error
      }
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-service-overrides', error)
    return NextResponse.json({ error: 'Failed to create the commission override' }, { status: 500 })
  }
}
