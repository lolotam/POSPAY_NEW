import {lateSales} from '@/lib/pos/offline/late-report'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { posClosingEntries, posOpeningEntries, posClosingReconciliation, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { reverseGLEntries } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePosClosingEntrySchema } from '@/lib/validation/schemas/pos'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { subMoney, sumMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  assertReopenReady,
  hierarchyErrorResponse,
  lockHierarchy,
} from '@/lib/branches'
import { scopeOf, visibleRow } from '@/lib/branches/scope'

// GET a single closing entry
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
      const currency = await getTenantCurrency(db, session.user.tenantId)

      const entry = await db.query.posClosingEntries.findFirst({
        where: and(eq(posClosingEntries.tenantId, session.user.tenantId), eq(posClosingEntries.id, id)),
        with: {
          openingEntry: {
            with: {
              balances: true,
              sales: {
                with: {
                  payments: true,
                  customer: true,
                },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                orderBy: (sales: any, { desc }: any) => [desc(sales.createdAt)],
              },
            },
          },
          posProfile: {
            with: {
              warehouse: true,
            },
          },
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          submittedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      if (!entry) {
        return NextResponse.json({ error: 'Closing entry not found' }, { status: 404 })
      }

      // Station 1.9b (D): a closing of another branch is invisible to a
      // scoped person, so it is answered like a closing that does not exist:
      // the same body as a missing id.
      const visible = visibleRow(scopeOf(session), entry)
      if (!visible) {
        return NextResponse.json({ error: 'Closing entry not found' }, { status: 404 })
      }

      // Read reconciliation rows directly instead of through a JSON relation so wide
      // numeric(16,3) amounts keep every fil without float truncation.
      const reconciliationRows = await db
        .select()
        .from(posClosingReconciliation)
        .where(and(
          eq(posClosingReconciliation.tenantId, session.user.tenantId),
          eq(posClosingReconciliation.closingEntryId, visible.id),
        ))

      // Add variance calculations. The difference is exact: the counted cash and the
      // expected cash are compared at the currency's decimals, not as floats.
      const reconciliationWithVariance = reconciliationRows.map(rec => ({
        ...rec,
        difference: Number(subMoney(rec.actualAmount, rec.expectedAmount, currency)),
      }))

      const totalVariance = Number(
        sumMoney(
          reconciliationRows.map(rec => subMoney(rec.actualAmount, rec.expectedAmount, currency)),
          currency
        )
      )

      return NextResponse.json({
        ...visible,
        reconciliation: reconciliationWithVariance,
        lateSales: await lateSales(db,session,[visible.id]),
        totalVariance,
      })
    })
  } catch (error) {
    logError('api/pos-closing-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch closing entry' }, { status: 500 })
  }
}

// PUT update a closing entry (submit for approval, cancel)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'managePOS')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updatePosClosingEntrySchema)
    if (!parsed.success) return parsed.response
    const { status, notes, cancellationReason } = parsed.data

    // Use transaction for cancel (needs to update multiple tables atomically)
    const result = await withTenantTransaction(session, async (db) => {
      // The hierarchy lock comes first: the branch of the register and of its
      // stock location are read under it.
      await lockHierarchy(db, session.user.tenantId)

      const existing = await db.query.posClosingEntries.findFirst({
        where: and(eq(posClosingEntries.id, id), eq(posClosingEntries.tenantId, session.user.tenantId)),
      })

      if (!existing) {
        return { error: NextResponse.json({ error: 'Closing entry not found' }, { status: 404 }) }
      }

      // Station 1.9, K6: a closing of another branch is invisible to a scoped
      // person, so it is answered like a closing that does not exist. The
      // shift it reopens carries the same branch, so the same check answers
      // for it.
      if (!visibleRow(scopeOf(session), existing)) {
        return { error: NextResponse.json({ error: 'Closing entry not found' }, { status: 404 }) }
      }

      if (existing.status === 'cancelled') {
        return { error: NextResponse.json({ error: 'Closing entry is already cancelled' }, { status: 400 }) }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: any = {}

      if (notes !== undefined) {
        updateData.notes = notes
      }

      if (status === 'submitted') {
        if (existing.status !== 'draft') {
          return { error: NextResponse.json({ error: 'Only draft entries can be submitted' }, { status: 400 }) }
        }
        updateData.status = 'submitted'
        updateData.submittedAt = new Date()
        updateData.submittedBy = session.user.id
      } else if (status === 'cancelled') {
        // Only owners/managers can cancel closing entries
        if (!['owner', 'manager'].includes(session.user.role)) {
          return { error: NextResponse.json({ error: 'Only owners and managers can cancel closing entries' }, { status: 403 }) }
        }

        // Require cancellation reason
        if (!cancellationReason) {
          return { error: NextResponse.json({ error: 'Cancellation reason is required' }, { status: 400 }) }
        }

        // Station 0189: lock tenants FOR KEY SHARE after lockHierarchy (advisory)
        // and before pos_opening_entries (FOR UPDATE) / reverseGLEntries
        // (tenant_usage, slot 12), matching company deletion (tenants FOR UPDATE
        // -> child tables -> tenant_usage).
        await db
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, session.user.tenantId))
          .for('key share')
          .limit(1)

        // Station 1.8, K2: the shift row is locked FOR UPDATE before the
        // shift is reopened, so a checkout cannot slip in between the check
        // and the reopen.
        const [lockedOpening] = await db
          .select({ id: posOpeningEntries.id })
          .from(posOpeningEntries)
          .where(
            and(
              eq(posOpeningEntries.id, existing.openingEntryId),
              eq(posOpeningEntries.tenantId, session.user.tenantId),
            )
          )
          .for('update')

        if (!lockedOpening) {
          return { error: NextResponse.json({ error: 'Opening entry not found' }, { status: 404 }) }
        }

        // Cancelling reopens the shift, so the shift, its register, the stock
        // location of the register and the branch have to still line up. The
        // check runs before any cancellation, GL or reconciliation write.
        try {
          await assertReopenReady(db, session.user.tenantId, {
            closingProfileId: existing.posProfileId,
            openingEntryId: existing.openingEntryId,
          })
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) return { error: conflict }
          throw error
        }

        // 1. Cancel the closing entry
        updateData.status = 'cancelled'
        updateData.cancellationReason = cancellationReason
        updateData.cancelledAt = new Date()
        updateData.cancelledBy = session.user.id

        // 2. Revert the opening entry back to 'open' so the shift can be re-closed
        await db.update(posOpeningEntries)
          .set({ status: 'open' })
          .where(
            and(
              eq(posOpeningEntries.id, existing.openingEntryId),
              eq(posOpeningEntries.tenantId, session.user.tenantId)
            )
          )

        // 3. Reverse GL entries from cash over/short posting
        try {
          await reverseGLEntries(db, session.user.tenantId, 'pos_shift_closing', id)
        } catch (glError) {
          logError('api/pos-closing-entries/[id]/cancel/gl-reversal', glError)
        }

        // 4. Delete reconciliation records (they'll be recreated on next close)
        await db.delete(posClosingReconciliation)
          .where(
            and(
              eq(posClosingReconciliation.closingEntryId, id),
              eq(posClosingReconciliation.tenantId, session.user.tenantId)
            )
          )
      }

      if (Object.keys(updateData).length > 0) {
        await db.update(posClosingEntries)
          .set(updateData)
          .where(
            and(
              eq(posClosingEntries.id, id),
              eq(posClosingEntries.tenantId, session.user.tenantId)
            )
          )
      }

      return {
        data: { id, openingEntryId: existing.openingEntryId },
        tenantId: session.user.tenantId,
        wasCancelled: status === 'cancelled',
      }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    // Fetch updated entry after transaction
    const updated = await withTenant(session, async (db) => {
      const entry = await db.query.posClosingEntries.findFirst({
        where: and(eq(posClosingEntries.tenantId, session.user.tenantId), eq(posClosingEntries.id, id)),
        with: {
          openingEntry: {
            with: {
              balances: true,
            },
          },
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          submittedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })
      if (!entry) return null
      const reconciliation = await db
        .select()
        .from(posClosingReconciliation)
        .where(and(
          eq(posClosingReconciliation.tenantId, result.tenantId),
          eq(posClosingReconciliation.closingEntryId, id),
        ))
      return { ...entry, reconciliation }
    })

    // Station 1.9b, review round 2: the shift events are published only when
    // the branch of the entry is known, so no event of a branch-bound type is
    // ever sent with an empty branch list (B17).
    if (updated?.branchId) {
      logAndBroadcast(result.tenantId, 'pos-closing', 'updated', id, { branchIds: [updated.branchId] })
    }
    if (result.wasCancelled) {
      if (updated?.openingEntry?.branchId) {
        logAndBroadcast(result.tenantId, 'pos-shift', 'updated', result.data.openingEntryId, { branchIds: [updated.openingEntry.branchId] })
      }
      logAndBroadcast(result.tenantId, 'gl-entry', 'updated', id)
    }

    return NextResponse.json(updated)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-closing-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to update closing entry' }, { status: 500 })
  }
}
