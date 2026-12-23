import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { glEntries, chartOfAccounts, costCenters } from '@/lib/db/schema'
import { eq, and, sql, desc, gte, lte, or, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { glEntriesListSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, glEntriesListSchema)
    if (!parsed.success) return parsed.response
    const { search, accountId, fromDate, toDate, partyType, partyId, voucherType, voucherId, costCenterId, page, pageSize } = parsed.data

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // Build filter conditions
      const conditions: ReturnType<typeof eq>[] = [eq(glEntries.tenantId, session!.user.tenantId)]
      const accountJoin = and(eq(glEntries.accountId, chartOfAccounts.id), eq(chartOfAccounts.tenantId, glEntries.tenantId))
      const costCenterJoin = and(eq(glEntries.costCenterId, costCenters.id), eq(costCenters.tenantId, glEntries.tenantId))

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(glEntries.remarks, `%${escaped}%`),
            ilike(glEntries.voucherNumber, `%${escaped}%`),
            ilike(chartOfAccounts.name, `%${escaped}%`),
            ilike(chartOfAccounts.accountNumber, `%${escaped}%`),
          )!
        )
      }
      if (accountId) {
        conditions.push(eq(chartOfAccounts.id, accountId))
      }
      if (fromDate) {
        conditions.push(gte(glEntries.postingDate, fromDate))
      }
      if (toDate) {
        conditions.push(lte(glEntries.postingDate, toDate))
      }
      if (partyType) {
        conditions.push(eq(glEntries.partyType, partyType as 'customer' | 'supplier'))
      }
      if (partyId) {
        conditions.push(eq(glEntries.partyId, partyId))
      }
      if (voucherType) {
        conditions.push(eq(glEntries.voucherType, voucherType))
      }
      if (voucherId) {
        conditions.push(eq(glEntries.voucherId, voucherId))
      }
      if (costCenterId) {
        conditions.push(eq(costCenters.id, costCenterId))
      }

      const whereClause = and(...conditions)

      // Join the selectable tenant records when they are used to filter the count.
      const countQuery = db
        .select({ count: sql<number>`count(*)::int` })
        .from(glEntries)
      if (search || accountId) {
        countQuery.leftJoin(chartOfAccounts, accountJoin)
      }
      if (costCenterId) {
        countQuery.leftJoin(costCenters, costCenterJoin)
      }
      const [{ count }] = await countQuery.where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Fetch entries with joined account info
      const entries = await db
        .select({
          id: glEntries.id,
          tenantId: glEntries.tenantId,
          postingDate: glEntries.postingDate,
          accountId: glEntries.accountId,
          debit: glEntries.debit,
          credit: glEntries.credit,
          partyType: glEntries.partyType,
          partyId: glEntries.partyId,
          costCenterId: glEntries.costCenterId,
          voucherType: glEntries.voucherType,
          voucherId: glEntries.voucherId,
          voucherNumber: glEntries.voucherNumber,
          remarks: glEntries.remarks,
          lineKind: glEntries.lineKind,
          isOpening: glEntries.isOpening,
          fiscalYearId: glEntries.fiscalYearId,
          createdAt: glEntries.createdAt,
          accountName: chartOfAccounts.name,
          accountNumber: chartOfAccounts.accountNumber,
          costCenterName: costCenters.name,
        })
        .from(glEntries)
        .leftJoin(chartOfAccounts, accountJoin)
        .leftJoin(costCenters, costCenterJoin)
        .where(whereClause)
        .orderBy(desc(glEntries.postingDate), desc(glEntries.createdAt))
        .limit(Math.min(pageSize, 100))
        .offset(offset)

      return NextResponse.json({
        data: entries,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/gl-entries', error)
    return NextResponse.json({ error: 'Failed to fetch GL entries' }, { status: 500 })
  }
}
