import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenantTransaction } from '@/lib/db'
import { activities, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateActivitySchema } from '@/lib/validation/schemas/branches'
import {
  assertCanDeactivateActivity,
  getActivity,
  hierarchyConflictResponse,
  hierarchyErrorResponse,
  isUniqueViolation,
  lockHierarchy,
  type HierarchyReason,
} from '@/lib/branches'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { isSalonBusinessType } from '@/lib/business-type'
import {
  countOpenLegacyCommissions,
  hasOpenLegacyCommissions,
  legacyCommissionsOpenResponse,
  lockLegacyCommissionCutover,
  readStoredBusinessType,
  type OpenLegacyCommissions,
} from '@/lib/commissions/legacy-cutover'
import {
  countUnpaidSalonStatements,
  salonStatementsUnpaidResponse,
} from '@/lib/commissions/statements/outstanding'

// PATCH an activity: edit its fields or run one explicit action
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
      | { kind: 'notFound' }
      | { kind: 'conflict'; reason: HierarchyReason; message: string }
      | { kind: 'legacyCommissionsOpen'; open: OpenLegacyCommissions }
      | { kind: 'salonStatementsUnpaid'; count: number }
      | { kind: 'updated'; data: typeof activities.$inferSelect; changed: boolean }
      | { kind: 'invalid'; response: NextResponse }

    try {
      outcome = await withTenantTransaction(session, async (db) => {
        // Station 1.9b: a screen with no branch dimension is a company screen:
        // a scoped person is refused before any read (B7, OD-3).
        requireCompanyScreen(scopeOf(session))
        const paramsParsed = validateParams(await params, idParamSchema)
        if (!paramsParsed.success) return { kind: 'invalid' as const, response: paramsParsed.response }
        const { id } = paramsParsed.data
        const parsed = await validateBody(request, updateActivitySchema, { keepNulls: true })
        if (!parsed.success) return { kind: 'invalid' as const, response: parsed.response }
        const { name, nameAr, makeDefault, deactivate } = parsed.data

        // The lock is taken before anything mutable is read.
        await lockHierarchy(db, tenantId)

        const existing = await getActivity(db, tenantId, id)
        if (!existing) return { kind: 'notFound' as const }

        if (makeDefault) {
          if (existing.isDefault) {
            // Selecting the current default is a successful no-op.
            return { kind: 'updated' as const, data: existing, changed: false }
          }
          if (!existing.isActive) {
            return {
              kind: 'conflict' as const,
              reason: 'ACTIVITY_INACTIVE',
              message: 'An inactive activity cannot become the default.',
            }
          }

          // Station 4.6: EVERY write of `tenants.business_type` takes the
          // advisory lock of the cutover FIRST, in this transaction: the
          // switch TO the salon and the switch AWAY from it. The lock is the
          // SAME lock the writers of the legacy engine take, so a writer of
          // the legacy engine is never separated from the switch of the
          // business type of the company: a writer that waits for the lock
          // reads the company after the switch, and a switch that waits for
          // the lock sees the rows the writer wrote.
          await lockLegacyCommissionCutover(db, tenantId)

          // Station 4.6: a company that still owes the legacy engine
          // cannot become a salon. The engine of the salon never pays the
          // rows of the legacy engine, so an open payout or an open
          // commission of the legacy engine would be stranded by the switch:
          // the staff would wait for a payout that no screen of the salon
          // can produce any more.
          //
          // The check runs in this transaction, next to the switch, so the
          // rows it counts are the rows the switch finds. The company
          // settles them (or voids them) first, and the cutover then goes
          // through.
          //
          // The advisory lock of the cutover is taken BEFORE the count and is
          // held until the transaction ends, so it also covers the switch
          // that follows. The writers of the legacy engine (the creation of a
          // legacy payout, the approval of a commission) take the SAME lock,
          // so a payout that is written while the cutover runs waits for it
          // and the cutover never counts a set of rows that a write of the
          // legacy engine has already changed.
          if (isSalonBusinessType(existing.businessType)) {
            const open = await countOpenLegacyCommissions(db, tenantId)
            if (hasOpenLegacyCommissions(open)) {
              return { kind: 'legacyCommissionsOpen' as const, open }
            }
          }

          // Station 4.6: the switch AWAY from the salon is the mirror of the
          // switch to it. A statement of the salon that is approved and was
          // never paid is money the company still owes to its staff, and the
          // engine of the legacy engine never pays it: a company that leaves
          // the salon while such a statement is open would strand it, and the
          // staff would wait for a transfer that no screen of the company can
          // produce any more.
          //
          // The check runs in this transaction, under the SAME advisory lock
          // of the cutover, so the rows it counts are the rows the switch
          // finds. The company settles its statements first, and the switch
          // then goes through.
          //
          // The authority of the business type of the company is the ROW OF
          // THE COMPANY and not the default activity: a company that carries a
          // salon activity and a company row that is not a salon still runs
          // the legacy engine (station 4.5). The switch away from the salon
          // is the write of a business type that is not the salon over a
          // company row that is a salon.
          const storedBusinessType = await readStoredBusinessType(db, tenantId)
          if (
            storedBusinessType === 'salon' &&
            !isSalonBusinessType(existing.businessType)
          ) {
            const unpaidStatements = await countUnpaidSalonStatements(db, tenantId)
            if (unpaidStatements > 0) {
              return { kind: 'salonStatementsUnpaid' as const, count: unpaidStatements }
            }
          }

          // The old default is cleared first, in the same transaction.
          await db
            .update(activities)
            .set({ isDefault: false, updatedAt: new Date() })
            .where(and(eq(activities.tenantId, tenantId), eq(activities.isDefault, true)))

          const [updated] = await db
            .update(activities)
            .set({ isDefault: true, updatedAt: new Date() })
            .where(and(eq(activities.tenantId, tenantId), eq(activities.id, id)))
            .returning()

          // The default activity is the authority for the business type.
          await db
            .update(tenants)
            .set({ businessType: updated.businessType, updatedAt: new Date() })
            .where(eq(tenants.id, tenantId))

          return { kind: 'updated' as const, data: updated, changed: true }
        }

        if (deactivate) {
          if (!existing.isActive) {
            return { kind: 'updated' as const, data: existing, changed: false }
          }
          await assertCanDeactivateActivity(db, tenantId, existing)

          const [updated] = await db
            .update(activities)
            .set({ isActive: false, updatedAt: new Date() })
            .where(and(eq(activities.tenantId, tenantId), eq(activities.id, id)))
            .returning()

          return { kind: 'updated' as const, data: updated, changed: true }
        }

        if (name !== undefined && name !== existing.name) {
          const duplicate = await db
            .select({ id: activities.id })
            .from(activities)
            .where(and(eq(activities.tenantId, tenantId), eq(activities.name, name)))
            .limit(1)
          if (duplicate.length > 0) {
            return {
              kind: 'conflict' as const,
              reason: 'ACTIVITY_NAME_TAKEN' as const,
              message: 'An activity with this name already exists.',
            }
          }
        }

        const updateData: { name?: string; nameAr?: string | null; updatedAt: Date } = {
          updatedAt: new Date(),
        }
        if (name !== undefined) updateData.name = name
        if (nameAr !== undefined) updateData.nameAr = nameAr?.trim() || null

        const [updated] = await db
          .update(activities)
          .set(updateData)
          .where(and(eq(activities.tenantId, tenantId), eq(activities.id, id)))
          .returning()

        return { kind: 'updated' as const, data: updated, changed: true }
      })
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return conflict
      if (isUniqueViolation(error, 'activities_tenant_id_name_key')) {
        return hierarchyConflictResponse(
          'ACTIVITY_NAME_TAKEN',
          'An activity with this name already exists.'
        )
      }
      throw error
    }

    if (outcome.kind === 'invalid') return outcome.response

    if (outcome.kind === 'notFound') {
      return NextResponse.json({ error: 'Activity not found' }, { status: 404 })
    }
    if (outcome.kind === 'conflict') {
      return hierarchyConflictResponse(outcome.reason, outcome.message)
    }
    if (outcome.kind === 'legacyCommissionsOpen') {
      return legacyCommissionsOpenResponse(outcome.open)
    }
    if (outcome.kind === 'salonStatementsUnpaid') {
      return salonStatementsUnpaidResponse(outcome.count)
    }

    if (outcome.changed) {
      logAndBroadcast(tenantId, 'activity', 'updated', outcome.data.id)
    }

    return NextResponse.json(outcome.data)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/activities/[id]', error)
    return NextResponse.json({ error: 'Failed to update activity' }, { status: 500 })
  }
}
