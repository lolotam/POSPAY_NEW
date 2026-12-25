import { lockJournalExposure } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { journalEntries, journalEntryItems, accountingSettings, tenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { createGLEntries, type GLEntryInput } from '@/lib/accounting/gl'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber } from '@/lib/utils/money-values'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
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

    const quotaError = await requireQuota(session!.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // The currency of the tenant decides the decimals of every amount posted here.
      const currency = await getTenantCurrency(db, tenantId)

      const result = await db.transaction(async (tx) => {
        // Station 0189: lock tenants FOR KEY SHARE before journal_entries
        // (FOR NO KEY UPDATE) and GL posting (tenant_usage -> gl_entries FK),
        // matching company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
        await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .for('key share')
          .limit(1)

        // Lock journal entry row to prevent double submit
        // Station 0189: submit writes non-key columns only, so NO KEY UPDATE
        // still serializes with the other writers of the row, and stays
        // compatible with the RI_FKey_noaction_del check (FOR KEY SHARE) of
        // DELETE fiscal-years/[id].
        const [lockedEntry] = await tx.select().from(journalEntries).where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, id))).for('no key update')
        // Get items separately
        const entryItems = await tx.select().from(journalEntryItems).where(and(eq(journalEntryItems.tenantId, tenantId), eq(journalEntryItems.journalEntryId, id)))
        const entry = lockedEntry ? { ...lockedEntry, items: entryItems } : null

        if (!entry || !lockedEntry) throw new Error('NOT_FOUND')
        if (entry.status !== 'draft') throw new Error('INVALID_STATUS')
        if (!entry.items || entry.items.length < 2) throw new Error('INSUFFICIENT_ITEMS')

        // Get fiscal year from settings
        const [settings] = await tx.select()
          .from(accountingSettings)
          .where(eq(accountingSettings.tenantId, tenantId))
          .limit(1)

        // Create GL entries
        const glEntryInputs: GLEntryInput[] = entry.items.map(item => ({
          accountId: item.accountId,
          debit: moneyNumber(item.debit || '0', currency),
          credit: moneyNumber(item.credit || '0', currency),
          partyType: item.partyType,
          partyId: item.partyId,
          costCenterId: item.costCenterId,
          remarks: item.remarks || entry.remarks || null,
        }))

        await lockJournalExposure(tx, tenantId, id)
        await createGLEntries(tx, {
          tenantId,
          postingDate: entry.postingDate,
          voucherType: 'journal_entry',
          voucherId: entry.id,
          voucherNumber: entry.entryNumber,
          fiscalYearId: settings?.currentFiscalYearId || null,
          currency,
          entries: glEntryInputs,
        })

        // Update status to submitted
        const [updated] = await tx.update(journalEntries)
          .set({
            status: 'submitted',
            submittedAt: new Date(),
            submittedBy: session!.user.id,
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
      return NextResponse.json({ error: 'Only draft entries can be submitted' }, { status: 400 })
    }
    if (err.message === 'INSUFFICIENT_ITEMS') {
      return NextResponse.json({ error: 'Journal entry must have at least 2 items' }, { status: 400 })
    }
    logError('api/accounting/journal-entries/[id]/submit', error)
    return NextResponse.json({ error: 'Failed to submit journal entry' }, { status: 500 })
  }
}
