import { lockJournalExposure } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { journalEntries, journalEntryItems, paymentEntries, paymentEntryReferences, tenants } from '@/lib/db/schema'
import { eq, and, or, sql, exists } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { reverseGLEntries } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation'
import { cancelJournalEntrySchema } from '@/lib/validation/schemas/accounting'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    const quotaError = await requireQuota(tenantId, 'essential')
    if (quotaError) return quotaError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, cancelJournalEntrySchema)
      if (!parsed.success) return parsed.response
      const { cancellationReason } = parsed.data

      const result = await db.transaction(async (tx) => {
        // Station 0189: lock tenants FOR KEY SHARE before journal_entries
        // (FOR NO KEY UPDATE) and GL reversal, matching company deletion
        // (tenants FOR UPDATE -> child tables -> tenant_usage).
        await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .for('key share')
          .limit(1)

        // Station 0189: cancel writes non-key columns only, so NO KEY UPDATE
        // still serializes with the other writers of the row, and stays
        // compatible with the RI_FKey_noaction_del check (FOR KEY SHARE) of
        // DELETE fiscal-years/[id].
        const [entry] = await tx
          .select()
          .from(journalEntries)
          .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, id)))
          .for('no key update')

        if (!entry) throw new Error('NOT_FOUND')
        if (entry.status !== 'submitted') throw new Error('INVALID_STATUS')

        // Fresh check under the tenant -> journal parent locks: refuse while
        // this journal is the source or target of any active allocation.
        const activeAllocations = await tx
          .select({ id: paymentEntryReferences.id })
          .from(paymentEntryReferences)
          .where(and(
            eq(paymentEntryReferences.tenantId, tenantId),
            sql`CAST(${paymentEntryReferences.allocatedAmount} AS numeric) > 0`,
            or(
              exists(
                tx
                  .select({ id: journalEntryItems.id })
                  .from(journalEntryItems)
                  .where(and(
                    eq(journalEntryItems.tenantId, tenantId),
                    eq(journalEntryItems.journalEntryId, id),
                    eq(journalEntryItems.id, paymentEntryReferences.sourceJeItemId),
                  )),
              ),
              and(
                eq(paymentEntryReferences.referenceType, 'journal_entry'),
                exists(
                  tx
                    .select({ id: journalEntryItems.id })
                    .from(journalEntryItems)
                    .where(and(
                      eq(journalEntryItems.tenantId, tenantId),
                      eq(journalEntryItems.journalEntryId, id),
                      eq(journalEntryItems.id, paymentEntryReferences.referenceId),
                    )),
                ),
              ),
            ),
            or(
              exists(
                tx
                  .select({ id: paymentEntries.id })
                  .from(paymentEntries)
                  .where(and(
                    eq(paymentEntries.tenantId, tenantId),
                    eq(paymentEntries.id, paymentEntryReferences.paymentEntryId),
                    eq(paymentEntries.status, 'submitted'),
                  )),
              ),
              exists(
                tx
                  .select({ id: journalEntryItems.id })
                  .from(journalEntryItems)
                  .innerJoin(
                    journalEntries,
                    and(
                      eq(journalEntries.tenantId, tenantId),
                      eq(journalEntries.id, journalEntryItems.journalEntryId),
                    ),
                  )
                  .where(and(
                    eq(journalEntryItems.tenantId, tenantId),
                    eq(journalEntryItems.id, paymentEntryReferences.sourceJeItemId),
                    eq(journalEntries.status, 'submitted'),
                  )),
              ),
            ),
          ))
          .limit(1)

        if (activeAllocations.length > 0) {
          throw new Error('JOURNAL_HAS_ACCOUNTING_ALLOCATIONS')
        }

        // Reverse GL entries
        await lockJournalExposure(tx, tenantId, id)
        await reverseGLEntries(tx, tenantId, 'journal_entry', id)

        // Update status to cancelled
        const [updated] = await tx.update(journalEntries)
          .set({
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledBy: session!.user.id,
            cancellationReason: cancellationReason || null,
            updatedAt: new Date(),
          })
          .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, id)))
          .returning()

        return updated
      })

      logAndBroadcast(tenantId, 'journal-entry', 'updated', id)
      logAndBroadcast(tenantId, 'gl-entry', 'created', id)

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Journal entry not found' }, { status: 404 })
    }
    if (err.message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Only submitted entries can be cancelled' }, { status: 400 })
    }
    if (err.message === 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS') {
      return NextResponse.json({
        error: 'This journal entry has active accounting allocations. Ask the accountant to release all allocations before cancelling it.',
        code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS',
      }, { status: 409 })
    }
    logError('api/accounting/journal-entries/[id]/cancel', error)
    return NextResponse.json({ error: 'Failed to cancel journal entry' }, { status: 500 })
  }
}
