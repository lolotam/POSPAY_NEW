import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenantTransaction } from '@/lib/db'
import { branches, userScopes } from '@/lib/db/schema'
import { and, eq, inArray, or } from 'drizzle-orm'
import { logAndBroadcast, notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateBranchSchema } from '@/lib/validation/schemas/branches'
import {
  assertActivityActive,
  assertBranchActive,
  assertCanDeactivateBranch,
  getActivity,
  getBranch,
  hierarchyConflictResponse,
  hierarchyErrorResponse,
  isUniqueViolation,
  isValidTimeZone,
  lockHierarchy,
  type HierarchyReason,
} from '@/lib/branches'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// PATCH a branch: edit its fields or run one explicit action
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageTenant')
    if (permError) return permError

    const tenantId = session.user.tenantId

    let outcome:
      | { kind: 'notFound'; message?: string }
      | { kind: 'conflict'; reason: HierarchyReason; message: string }
      | {
          kind: 'updated'
          data: typeof branches.$inferSelect
          changed: boolean
          /** The people whose scope the change touches; notified after the commit. */
          affectedUserIds?: string[]
        }
      | { kind: 'invalid'; response: NextResponse }

    try {
      outcome = await withTenantTransaction(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))
        const paramsParsed = validateParams(await params, idParamSchema)
        if (!paramsParsed.success) return { kind: 'invalid' as const, response: paramsParsed.response }
        const { id } = paramsParsed.data
        const parsed = await validateBody(request, updateBranchSchema, { keepNulls: true })
        if (!parsed.success) return { kind: 'invalid' as const, response: parsed.response }
        const {
          kitchenOutput,
          activityId,
          name,
          nameAr,
          code,
          address,
          phone,
          timezone,
          makeDefault,
          deactivate,
        } = parsed.data
        if (timezone && !isValidTimeZone(timezone)) {
          return { kind: 'invalid' as const, response: NextResponse.json({ error: 'Invalid timezone' }, { status: 400 }) }
        }

        // The lock is taken before anything mutable is read.
        await lockHierarchy(db, tenantId)

        // Booking locks branch rows in ID order. The default switch also writes the old default.
        const target = eq(branches.id, id)
        await db.select({ id: branches.id }).from(branches)
          .where(and(eq(branches.tenantId, tenantId), makeDefault ? or(target, eq(branches.isDefault, true)) : target))
          .orderBy(branches.id).for('update')
        const existing = await getBranch(db, tenantId, id)
        if (!existing) return { kind: 'notFound' as const }

        if (kitchenOutput !== undefined) {
          const activity = await getActivity(db, tenantId, activityId ?? existing.activityId)
          if (!existing.isActive || !activity?.isActive || activity.businessType !== 'restaurant') {
            return { kind: 'invalid' as const, response: NextResponse.json({ error: 'Kitchen output requires an active restaurant branch' }, { status: 400 }) }
          }
        }

        if (makeDefault) {
          if (existing.isDefault) {
            // Selecting the current default is a successful no-op.
            return { kind: 'updated' as const, data: existing, changed: false }
          }
          assertBranchActive(existing)
          await assertActivityActive(db, tenantId, existing.activityId)

          // The old default is cleared first, in the same transaction.
          await db
            .update(branches)
            .set({ isDefault: false, updatedAt: new Date() })
            .where(and(eq(branches.tenantId, tenantId), eq(branches.isDefault, true)))

          const [updated] = await db
            .update(branches)
            .set({ isDefault: true, updatedAt: new Date() })
            .where(and(eq(branches.tenantId, tenantId), eq(branches.id, id)))
            .returning()

          return { kind: 'updated' as const, data: updated, changed: true }
        }

        if (deactivate) {
          if (!existing.isActive) {
            return { kind: 'updated' as const, data: existing, changed: false }
          }
          await assertCanDeactivateBranch(db, tenantId, existing)

          const [updated] = await db
            .update(branches)
            .set({ isActive: false, updatedAt: new Date() })
            .where(and(eq(branches.tenantId, tenantId), eq(branches.id, id)))
            .returning()

          return { kind: 'updated' as const, data: updated, changed: true }
        }

        if (activityId !== undefined && activityId !== existing.activityId) {
          const activity = await getActivity(db, tenantId, activityId)
          if (!activity) {
            return { kind: 'notFound' as const, message: 'Activity not found' }
          }
          if (!activity.isActive) {
            return {
              kind: 'conflict' as const,
              reason: 'ACTIVITY_INACTIVE' as const,
              message: 'A branch needs an active activity.',
            }
          }
        }

        if (code !== undefined && code !== existing.code) {
          const duplicate = await db
            .select({ id: branches.id })
            .from(branches)
            .where(and(eq(branches.tenantId, tenantId), eq(branches.code, code)))
            .limit(1)
          if (duplicate.length > 0) {
            return {
              kind: 'conflict' as const,
              reason: 'BRANCH_CODE_TAKEN' as const,
              message: 'A branch with this code already exists.',
            }
          }
        }

        const updateData: {
          kitchenOutput?: typeof branches.$inferSelect.kitchenOutput
          activityId?: string
          name?: string
          nameAr?: string | null
          code?: string
          address?: string | null
          phone?: string | null
          timezone?: string | null
          updatedAt: Date
        } = { updatedAt: new Date() }
        if (kitchenOutput !== undefined) updateData.kitchenOutput = kitchenOutput
        if (activityId !== undefined) updateData.activityId = activityId
        if (name !== undefined) updateData.name = name
        if (nameAr !== undefined) updateData.nameAr = nameAr?.trim() || null
        if (code !== undefined) updateData.code = code
        if (address !== undefined) updateData.address = address?.trim() || null
        if (phone !== undefined) updateData.phone = phone?.trim() || null
        if (timezone !== undefined) updateData.timezone = timezone?.trim() || null

        // Station 1.9b, Codex final review P1 #2: a grant of an activity
        // covers every branch of that activity, so moving a branch to another
        // activity changes the scope of the people who hold a grant on this
        // branch, on the activity it leaves or on the activity it joins. Their
        // live connections are refreshed after the commit.
        let affectedUserIds: string[] = []
        if (activityId !== undefined && activityId !== existing.activityId) {
          const grants = await db
            .select({ userId: userScopes.userId })
            .from(userScopes)
            .where(and(
              eq(userScopes.tenantId, tenantId),
              or(
                eq(userScopes.branchId, id),
                inArray(userScopes.activityId, [existing.activityId, activityId])
              )
            ))
          affectedUserIds = [...new Set(grants.map((grant) => grant.userId))]
        }

        const [updated] = await db
          .update(branches)
          .set(updateData)
          .where(and(eq(branches.tenantId, tenantId), eq(branches.id, id)))
          .returning()

        return { kind: 'updated' as const, data: updated, changed: true, affectedUserIds }
      })
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return conflict
      if (isUniqueViolation(error, 'branches_tenant_id_code_key')) {
        return hierarchyConflictResponse(
          'BRANCH_CODE_TAKEN',
          'A branch with this code already exists.'
        )
      }
      throw error
    }

    if (outcome.kind === 'invalid') return outcome.response

    if (outcome.kind === 'notFound') {
      return NextResponse.json({ error: outcome.message || 'Branch not found' }, { status: 404 })
    }
    if (outcome.kind === 'conflict') {
      return hierarchyConflictResponse(outcome.reason, outcome.message)
    }

    if (outcome.changed) {
      logAndBroadcast(tenantId, 'branch', 'updated', outcome.data.id)

      // Station 1.9b, Codex final review P1 #2: the move is committed, so the
      // live connections of the people it touches reload their scope now.
      for (const userId of outcome.affectedUserIds ?? []) {
        notifyUserScopeChanged(tenantId, userId, 'refresh')
      }
    }

    return NextResponse.json(outcome.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/branches/[id]', error)
    return NextResponse.json({ error: 'Failed to update branch' }, { status: 500 })
  }
}
