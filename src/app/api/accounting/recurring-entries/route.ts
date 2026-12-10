import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { recurringJournalTemplates, chartOfAccounts, costCenters } from '@/lib/db/schema'
import { and, ilike, sql, desc, eq } from 'drizzle-orm'
import { subMoney, sumMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { createRecurringEntrySchema } from '@/lib/validation/schemas/accounting'
import { z } from 'zod'
import { paginatedSearchSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

const recurringEntriesListSchema = paginatedSearchSchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
})

function calculateNextRunDate(startDate: string, pattern: string): string {
  const date = new Date(startDate + 'T00:00:00')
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

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, recurringEntriesListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, status } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const conditions = []
      if (search) {
        conditions.push(ilike(recurringJournalTemplates.name, `%${escapeLikePattern(search)}%`))
      }
      if (status === 'active') {
        conditions.push(eq(recurringJournalTemplates.isActive, true))
      } else if (status === 'inactive') {
        conditions.push(eq(recurringJournalTemplates.isActive, false))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(recurringJournalTemplates)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db
        .select()
        .from(recurringJournalTemplates)
        .where(whereClause)
        .orderBy(desc(recurringJournalTemplates.createdAt))
        .limit(pageSize)
        .offset(offset)

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/recurring-entries', error)
    return NextResponse.json({ error: 'Failed to fetch recurring entries' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const tenantId = session!.user.tenantId

    // Validate party and cost center requirements
    const validationResult = await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const parsed = await validateBody(request, createRecurringEntrySchema)
      if (!parsed.success) return { response: parsed.response }
      const {
        name,
        entryType,
        remarks,
        recurrencePattern,
        startDate,
        endDate,
        items,
      } = parsed.data
      // Validate double entry (business logic - keep outside schema)
      if (endDate && endDate < startDate) {
        return { response: NextResponse.json({ error: 'End date must be after start date' }, { status: 400 }) }
      }

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(db, tenantId)

      // The amounts arrive as decimal text; an amount with more decimals than the
      // currency has is refused instead of being rounded.
      const lines: Array<{ debit: string; credit: string }> = []
      for (const item of items) {
        const debit = readMoneyAmount(item.debit, currency)
        const credit = readMoneyAmount(item.credit, currency)
        if (debit === null || credit === null) {
          return { error: 'Each line needs an amount with at most the decimals of the currency' }
        }
        lines.push({ debit, credit })
      }

      // Validate double entry: the sums are exact, at the currency's decimals.
      const totalDebit = sumMoney(lines.map((line) => line.debit), currency)
      const totalCredit = sumMoney(lines.map((line) => line.credit), currency)
      const difference = subMoney(totalDebit, totalCredit, currency)
      if (Number(difference) !== 0) {
        return { error: `Debits and credits must be equal. Difference: ${difference}` }
      }

      const accountIds = [...new Set(items.map((item) => item.accountId))]
      const accountRecords = await db
        .select({ id: chartOfAccounts.id, accountType: chartOfAccounts.accountType, name: chartOfAccounts.name })
        .from(chartOfAccounts)
        .where(sql`${chartOfAccounts.id} IN ${accountIds}`)

      const accountMap = new Map(accountRecords.map((a) => [a.id, a]))

      // Validate party required for receivable/payable accounts
      for (const item of items) {
        const account = accountMap.get(item.accountId)
        if (account && (account.accountType === 'receivable' || account.accountType === 'payable')) {
          if (!item.partyType || !item.partyId) {
            return { error: `Party type and party are required for ${account.accountType} account "${account.name}"` }
          }
        }
      }

      // Validate cost center required for income/expense accounts (only if cost centers exist)
      const [{ count: ccCount }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(costCenters)
        .where(eq(costCenters.isGroup, false))

      if (Number(ccCount) > 0) {
        for (const item of items) {
          const account = accountMap.get(item.accountId)
          if (account && (account.accountType === 'income_account' || account.accountType === 'expense_account')) {
            if (!item.costCenterId) {
              return { error: `Cost Center is required for ${account.accountType} account "${account.name}"` }
            }
          }
        }
      }

      return { lines, name, entryType, remarks, recurrencePattern, startDate, endDate, items }
    })
    if ('response' in validationResult) return validationResult.response
    if ('error' in validationResult) {
      return NextResponse.json({ error: validationResult.error }, { status: 400 })
    }
    const { lines, name, entryType, remarks, recurrencePattern, startDate, endDate, items } = validationResult
    const nextRunDate = calculateNextRunDate(startDate, recurrencePattern)

    // If end date is set and next run date is past it, template starts inactive
    const isActive = !(endDate && nextRunDate > endDate)

    return await withTenant(session!, async (db) => {
      const [created] = await db.insert(recurringJournalTemplates).values({
        tenantId,
        name: name.trim(),
        isActive,
        entryType,
        remarks: remarks || null,
        recurrencePattern,
        startDate,
        endDate: endDate || null,
        nextRunDate,
        // The amounts are stored as decimal text, at the currency's decimals.
        items: items.map((item, index) => ({
          accountId: item.accountId,
          debit: lines[index].debit,
          credit: lines[index].credit,
          partyType: item.partyType || null,
          partyId: item.partyId || null,
          costCenterId: item.costCenterId || null,
          remarks: item.remarks || null,
        })),
        createdBy: session!.user.id,
      }).returning()

      logAndBroadcast(tenantId, 'recurring-entry', 'created', created.id)
      return NextResponse.json(created)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/recurring-entries', error)
    return NextResponse.json({ error: 'Failed to create recurring entry template' }, { status: 500 })
  }
}
