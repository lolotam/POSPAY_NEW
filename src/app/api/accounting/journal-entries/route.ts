import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { journalEntries, journalEntryItems, chartOfAccounts, costCenters, tenants } from '@/lib/db/schema'
import { and, ilike, sql, desc, eq, inArray } from 'drizzle-orm'
import { subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { journalEntriesListSchema, createJournalEntrySchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, journalEntriesListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, status, fromDate, toDate } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const conditions = []
      if (search) {
        conditions.push(ilike(journalEntries.entryNumber, `%${escapeLikePattern(search)}%`))
      }
      if (status) {
        conditions.push(sql`${journalEntries.status} = ${status}`)
      }
      if (fromDate) {
        conditions.push(sql`${journalEntries.postingDate} >= ${fromDate}`)
      }
      if (toDate) {
        conditions.push(sql`${journalEntries.postingDate} <= ${toDate}`)
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(journalEntries)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db.query.journalEntries.findMany({
        where: whereClause,
        with: {
          items: {
            with: {
              account: true,
            },
          },
        },
        orderBy: (je, { desc }) => [desc(je.createdAt)],
        limit: pageSize,
        offset,
      })

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/journal-entries', error)
    return NextResponse.json({ error: 'Failed to fetch journal entries' }, { status: 500 })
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

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const parsed = await validateBody(request, createJournalEntrySchema)
      if (!parsed.success) return parsed.response
      const { entryType, postingDate, remarks, items } = parsed.data

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(db, tenantId)

      // The amounts arrive as decimal text; an amount with more decimals than the
      // currency has is refused instead of being rounded.
      const lines: Array<{ debit: string; credit: string }> = []
      for (const item of items) {
        const debit = readMoneyAmount(item.debit, currency)
        const credit = readMoneyAmount(item.credit, currency)
        if (debit === null || credit === null) {
          return NextResponse.json({
            error: 'Each line needs an amount with at most the decimals of the currency',
          }, { status: 400 })
        }
        lines.push({ debit, credit })
      }

      // Validate double entry: the sums are exact, at the currency's decimals.
      const totalDebit = sumMoney(lines.map((line) => line.debit), currency)
      const totalCredit = sumMoney(lines.map((line) => line.credit), currency)
      const difference = subMoney(totalDebit, totalCredit, currency)
      if (Number(difference) !== 0) {
        return NextResponse.json({
          error: `Debits and credits must be equal. Difference: ${difference}`,
        }, { status: 400 })
      }

      // Validate party required for receivable/payable accounts
      const accountIds = [...new Set(items.map((item) => item.accountId))]
      const accountRecords = await db
        .select({ id: chartOfAccounts.id, accountType: chartOfAccounts.accountType, name: chartOfAccounts.name })
        .from(chartOfAccounts)
        .where(sql`${chartOfAccounts.id} IN ${accountIds}`)

      const accountMap = new Map(accountRecords.map((a) => [a.id, a]))

      for (const item of items) {
        const account = accountMap.get(item.accountId)
        if (account && (account.accountType === 'receivable' || account.accountType === 'payable')) {
          if (!item.partyType || !item.partyId) {
            return NextResponse.json({
              error: `Party type and party are required for ${account.accountType} account "${account.name}"`,
            }, { status: 400 })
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
              return NextResponse.json({
                error: `Cost Center is required for ${account.accountType} account "${account.name}"`,
              }, { status: 400 })
            }
          }
        }
      }

      const result = await db.transaction(async (tx) => {
        // Station 0189: lock tenants FOR KEY SHARE before the advisory lock
        // and cost_centers, matching company deletion (tenants FOR UPDATE ->
        // child tables -> tenant_usage).
        await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .for('key share')
          .limit(1)

        // Generate entry number
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('journal_entry_' || ${tenantId}))`)

        const [lastEntry] = await tx.select({ entryNumber: journalEntries.entryNumber })
          .from(journalEntries)
          .orderBy(desc(journalEntries.createdAt))
          .limit(1)

        let nextNum = 1
        if (lastEntry?.entryNumber) {
          const match = lastEntry.entryNumber.match(/JE-(\d+)/)
          if (match) nextNum = parseInt(match[1], 10) + 1
        }
        const entryNumber = `JE-${String(nextNum).padStart(4, '0')}`

        // Station 0189: every cost center the lines name is taken first
        // (KEY SHARE, by identifier), so cost_centers precedes track_storage /
        // tenant_usage (slot 12) and chart_of_accounts (slot 13).
        const costCenterIds = [...new Set(items.flatMap((item) => item.costCenterId ? [item.costCenterId] : []))].sort()
        if (costCenterIds.length > 0) {
          await tx.select({ id: costCenters.id }).from(costCenters)
            .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
            .orderBy(costCenters.id)
            .for('key share')
        }

        // Create journal entry
        const [newEntry] = await tx.insert(journalEntries).values({
          tenantId,
          entryNumber,
          entryType,
          postingDate,
          totalDebit: toDbAmount(totalDebit, currency, { integerDigits: 13 }),
          totalCredit: toDbAmount(totalCredit, currency, { integerDigits: 13 }),
          status: 'draft',
          remarks: remarks || null,
          createdBy: session!.user.id,
        }).returning()

        // Create line items
        for (const [index, item] of items.entries()) {
          await tx.insert(journalEntryItems).values({
            tenantId,
            journalEntryId: newEntry.id,
            accountId: item.accountId,
            debit: toDbAmount(lines[index].debit, currency, { integerDigits: 13 }),
            credit: toDbAmount(lines[index].credit, currency, { integerDigits: 13 }),
            partyType: item.partyType || null,
            partyId: item.partyId || null,
            costCenterId: item.costCenterId || null,
            remarks: item.remarks || null,
          })
        }

        return newEntry
      })

      logAndBroadcast(tenantId, 'journal-entry', 'created', result.id)
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/journal-entries', error)
    return NextResponse.json({ error: 'Failed to create journal entry' }, { status: 500 })
  }
}
