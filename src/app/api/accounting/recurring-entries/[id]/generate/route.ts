import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { recurringJournalTemplates, journalEntries, journalEntryItems, costCenters, tenants } from '@/lib/db/schema'
import { eq, desc, sql, and, inArray } from 'drizzle-orm'
import { sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

interface TemplateItem {
  accountId: string
  // The amounts are decimal text in the rows written now; the rows written before
  // the money module hold numbers.
  debit: number | string
  credit: number | string
  partyType: string | null
  partyId: string | null
  costCenterId: string | null
  remarks: string | null
}

function calculateNextRunDate(currentDate: string, pattern: string): string {
  const date = new Date(currentDate + 'T00:00:00')
  switch (pattern) {
    case 'daily':
      date.setDate(date.getDate() + 1)
      break
    case 'weekly':
      date.setDate(date.getDate() + 7)
      break
    case 'monthly':
      date.setMonth(date.getMonth() + 1)
      break
    case 'quarterly':
      date.setMonth(date.getMonth() + 3)
      break
    case 'yearly':
      date.setFullYear(date.getFullYear() + 1)
      break
  }
  return date.toISOString().split('T')[0]
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    const quotaError = await requireQuota(tenantId, 'standard')
    if (quotaError) return quotaError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const result = await db.transaction(async (tx) => {
        // The currency of the tenant decides the decimals of every amount.
        const currency = await getTenantCurrency(tx, tenantId)

        // Station 0189: lock tenants FOR KEY SHARE before
        // recurring_journal_templates, the advisory lock, and cost_centers,
        // matching company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
        await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .for('key share')
          .limit(1)

        // 1. Read the template
        const [template] = await tx
          .select()
          .from(recurringJournalTemplates)
          .where(eq(recurringJournalTemplates.id, id))
          .for('update')

        if (!template) {
          throw new Error('NOT_FOUND')
        }

        if (!template.isActive) {
          throw new Error('VALIDATION: This template is inactive and cannot generate entries')
        }

        if (!template.nextRunDate) {
          throw new Error('VALIDATION: No next run date set for this template')
        }

        const items = template.items as TemplateItem[]
        if (!items || items.length < 2) {
          throw new Error('VALIDATION: Template must have at least 2 line items')
        }

        // 2. Generate entry number with advisory lock (same pattern as journal entries)
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('journal_entry_' || ${tenantId}))`)

        const [lastEntry] = await tx
          .select({ entryNumber: journalEntries.entryNumber })
          .from(journalEntries)
          .orderBy(desc(journalEntries.createdAt))
          .limit(1)

        let nextNum = 1
        if (lastEntry?.entryNumber) {
          const match = lastEntry.entryNumber.match(/JE-(\d+)/)
          if (match) nextNum = parseInt(match[1], 10) + 1
        }
        const entryNumber = `JE-${String(nextNum).padStart(4, '0')}`

        // 3. Calculate totals. The template amounts are read at the currency's
        // decimals; the sums are exact.
        const debits = items.map((item) => moneyText(item.debit ?? '0', currency))
        const credits = items.map((item) => moneyText(item.credit ?? '0', currency))
        const totalDebit = sumMoney(debits, currency)
        const totalCredit = sumMoney(credits, currency)

        // Station 0189: every cost center the lines of the template name is
        // taken first (KEY SHARE, by identifier): cost_centers comes before
        // track_storage / tenant_usage (slot 12) and chart_of_accounts
        // (slot 13).
        const costCenterIds = [...new Set(items.flatMap((item) => item.costCenterId ? [item.costCenterId] : []))].sort()
        if (costCenterIds.length > 0) {
          await tx.select({ id: costCenters.id }).from(costCenters)
            .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
            .orderBy(costCenters.id)
            .for('key share')
        }

        // 4. Create journal entry with posting date = nextRunDate
        const [newEntry] = await tx.insert(journalEntries).values({
          tenantId,
          entryNumber,
          entryType: template.entryType as 'journal' | 'opening' | 'adjustment' | 'depreciation' | 'closing',
          postingDate: template.nextRunDate,
          totalDebit: toDbAmount(totalDebit, currency, { integerDigits: 13 }),
          totalCredit: toDbAmount(totalCredit, currency, { integerDigits: 13 }),
          status: 'draft',
          remarks: template.remarks
            ? `[Auto-generated from "${template.name}"] ${template.remarks}`
            : `[Auto-generated from "${template.name}"]`,
          createdBy: session!.user.id,
        }).returning()

        // 5. Create line items
        for (const [index, item] of items.entries()) {
          await tx.insert(journalEntryItems).values({
            tenantId,
            journalEntryId: newEntry.id,
            accountId: item.accountId,
            debit: toDbAmount(debits[index], currency, { integerDigits: 13 }),
            credit: toDbAmount(credits[index], currency, { integerDigits: 13 }),
            partyType: item.partyType as 'customer' | 'supplier' | 'employee' | null,
            partyId: item.partyId || null,
            costCenterId: item.costCenterId || null,
            remarks: item.remarks || null,
          })
        }

        // 6. Calculate new next run date
        const newNextRunDate = calculateNextRunDate(template.nextRunDate, template.recurrencePattern)

        // 7. Update template
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const templateUpdate: Record<string, any> = {
          lastGeneratedAt: new Date(),
          nextRunDate: newNextRunDate,
          updatedAt: new Date(),
        }

        // 8. If nextRunDate > endDate, deactivate
        if (template.endDate && newNextRunDate > template.endDate) {
          templateUpdate.isActive = false
        }

        await tx
          .update(recurringJournalTemplates)
          .set(templateUpdate)
          .where(eq(recurringJournalTemplates.id, id))

        return newEntry
      })

      // Broadcast changes for both entity types
      logAndBroadcast(tenantId, 'recurring-entry', 'updated', id)
      logAndBroadcast(tenantId, 'journal-entry', 'created', result.id)

      return NextResponse.json({
        success: true,
        journalEntry: result,
        message: `Journal entry ${result.entryNumber} created successfully`,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Recurring entry template not found' }, { status: 404 })
    }
    if (err.message?.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: err.message.replace('VALIDATION: ', '') }, { status: 400 })
    }
    logError('api/accounting/recurring-entries/[id]/generate', error)
    return NextResponse.json({ error: 'Failed to generate journal entry' }, { status: 500 })
  }
}
