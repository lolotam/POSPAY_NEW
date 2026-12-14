import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionPlans, commissionPlanVersions } from '@/lib/db/schema'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { applyCommissionPlanVersionSchema } from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireSalonBusinessType } from '@/lib/commissions/salon-guard'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { commissionErrorResponse, freezePlanScope, planInvalidResponse } from '@/lib/commissions/rules'
import { isActiveTenantStaff } from '@/lib/commissions/staff'
import {
  loadLatestVersionOwners,
  lockStaffRows,
  staffOfPlan,
} from '@/lib/commissions/versions'
import { acquireSalonRuleLock } from '@/lib/commissions/posting-rules'
import type { TenantDb } from '@/lib/db/tenant-context'

// The explicit bulk action of the versions (station 4.4, decision Q4).
//
// A head edit is a draft and never reaches a staff member on its own. This
// route is the explicit action that applies the head of a plan to the staff
// that already has a version of it: one new version per staff member, in one
// transaction, from the given date.
//
// The action is idempotent per (staff member, date): a staff member that
// already has a version of the plan from that date is skipped and reported,
// never written twice. The answer lists what was created and what was
// skipped, with the reason of every skip.

// POST apply the head of a plan to every staff member that has a version of it.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a company screen is refused before the body is read.
      requireCompanyScreen(scopeOf(session))

      // The plans are the commission engine of the salon: a company of
      // another business type gets 404, so the route does not disclose that
      // it exists. The refusal comes after the refusals of the person (403)
      // and before the body of the request (400).
      const businessRefusal = requireSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The id of the request is read after the refusals of the person and
      // of the business type.
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, applyCommissionPlanVersionSchema)
      if (!parsed.success) return parsed.response
      const { effectiveFrom, wholePeriod } = parsed.data

      // The company of the plan is named in the read, and not only in the
      // RLS: a plan of another company must never be read.
      const plan = await db.query.commissionPlans.findFirst({
        where: and(
          eq(commissionPlans.tenantId, session.user.tenantId),
          eq(commissionPlans.id, id),
        ),
      })
      if (!plan) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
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

      const tenantId = session.user.tenantId

      // The three answers of the action, named so the route can tell them
      // apart: the plan was deleted under the action, the head carries a scope
      // that is not one of the three scopes, or the action ran.
      type ApplyAllResult =
        | { gone: true }
        | { invalidScope: string }
        | {
            created: Array<{ userId: string; versionId: string; version: number }>
            skipped: Array<{ userId: string; reason: string }>
          }

      const result = await db.transaction(async (tx): Promise<ApplyAllResult> => {
        // Station 4.5 (section 1.2, item 1): the bulk application takes the
        // exclusive side of the tenant rule lock before the head, the staff and
        // the version rows it locks.
        await acquireSalonRuleLock(tx as unknown as TenantDb, tenantId, 'exclusive')

        // The row of the plan is locked first. The delete of the plan and
        // the assignment of a version wait for this lock, so the action
        // never writes a version into a plan that is being deleted.
        const lockedPlan = await tx
          .select({ id: commissionPlans.id, plan: commissionPlans.plan })
          .from(commissionPlans)
          .where(
            and(
              eq(commissionPlans.tenantId, tenantId),
              eq(commissionPlans.id, id),
            ),
          )
          .for('update')
        if (lockedPlan.length === 0) return { gone: true as const }

        // The copy every new version freezes carries the scope of the lines
        // explicitly (station 4.5, decision A): a head of 4.4 has none and
        // means services, and a head that carries a value which is not a scope
        // is refused instead of being applied to the staff.
        const frozen = freezePlanScope(lockedPlan[0].plan)
        if (!frozen.ok) return { invalidScope: frozen.reason }

        // Every staff member of the company that carries a version: the rows
        // of the staff members are locked, by id, before the plan of any one
        // of them is read. The lock is what makes the owners of the plan and
        // the numbers of the versions stable while the action runs.
        const carriers = await tx
          .selectDistinctOn([commissionPlanVersions.userId], {
            userId: commissionPlanVersions.userId,
          })
          .from(commissionPlanVersions)
          .where(eq(commissionPlanVersions.tenantId, tenantId))
          .orderBy(commissionPlanVersions.userId)
        await lockStaffRows(
          tx,
          tenantId,
          carriers.map((row) => row.userId),
        )

        // The staff of the plan is the staff whose newest version is this
        // plan: a person that moved to another plan is not touched by this
        // action any more.
        const owners = await loadLatestVersionOwners(tx, tenantId)
        const targets = staffOfPlan(owners, id)

        // The staff that already has a version from this very date, over
        // every plan: the key of the spec is the staff member and the date,
        // and a version of another plan from that date would leave the
        // reader guessing which rule is the current one.
        const sameDate = await tx
          .select({ userId: commissionPlanVersions.userId })
          .from(commissionPlanVersions)
          .where(
            and(
              eq(commissionPlanVersions.tenantId, tenantId),
              eq(commissionPlanVersions.effectiveFrom, effectiveFrom),
            ),
          )
        const alreadyApplied = new Set(sameDate.map((row) => row.userId))

        // The sequence of every staff member, over every plan: the numbers
        // of a staff member never repeat.
        const sequences = targets.length
          ? await tx
              .select({
                userId: commissionPlanVersions.userId,
                version: commissionPlanVersions.version,
              })
              .from(commissionPlanVersions)
              .where(
                and(
                  eq(commissionPlanVersions.tenantId, tenantId),
                  inArray(commissionPlanVersions.userId, targets),
                ),
              )
              .orderBy(desc(commissionPlanVersions.version))
              .for('update')
          : []
        const highestVersion = new Map<string, number>()
        for (const row of sequences) {
          highestVersion.set(
            row.userId,
            Math.max(highestVersion.get(row.userId) ?? 0, row.version),
          )
        }

        const created: Array<{ userId: string; versionId: string; version: number }> = []
        const skipped: Array<{ userId: string; reason: string }> = []

        for (const userId of targets) {
          if (alreadyApplied.has(userId)) {
            skipped.push({ userId, reason: 'VERSION_EXISTS' })
            continue
          }

          // A rule is written for active staff: a person who is deactivated
          // keeps the rules of the past and gets no new one.
          const active = await isActiveTenantStaff(tx, tenantId, userId)
          if (!active) {
            skipped.push({ userId, reason: 'INACTIVE_STAFF' })
            continue
          }

          const version = (highestVersion.get(userId) ?? 0) + 1
          const [row] = await tx
            .insert(commissionPlanVersions)
            .values({
              tenantId,
              planId: id,
              userId,
              version,
              effectiveFrom,
              wholePeriod,
              // The body of the plan at the moment of the action.
              plan: frozen.plan,
              createdBy: currentUserId,
            })
            .returning()

          highestVersion.set(userId, version)
          created.push({ userId, versionId: row.id, version })
        }

        return { created, skipped }
      })

      if ('gone' in result) {
        return commissionErrorResponse(
          'COMMISSION_PLAN_NOT_FOUND',
          'The commission plan does not exist',
          404,
        )
      }

      if ('invalidScope' in result) {
        return planInvalidResponse(result.invalidScope)
      }

      return NextResponse.json(result)
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-plans/[id]/versions/apply-all', error)
    return NextResponse.json({ error: 'Failed to apply the commission plan version' }, { status: 500 })
  }
}
