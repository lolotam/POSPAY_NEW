import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { employeeAdvances, employeeProfiles } from '@/lib/db/schema'
import { eq, and, sql, ilike } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { employeeAdvancesListSchema, createEmployeeAdvanceSchema } from '@/lib/validation/schemas/hr'
import { mulDivMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'approveAdvances')
    if (permError) return permError

    const parsed = validateSearchParams(request, employeeAdvancesListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, status, employeeProfileId } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const conditions = []
      if (search) conditions.push(ilike(employeeAdvances.employeeName, `%${escapeLikePattern(search)}%`))
      if (status) conditions.push(eq(employeeAdvances.status, status))
      if (employeeProfileId) conditions.push(eq(employeeAdvances.employeeProfileId, employeeProfileId))
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(employeeAdvances)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      const result = await db.query.employeeAdvances.findMany({
        where: whereClause,
        orderBy: (a, { desc }) => [desc(a.createdAt)],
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

    logError('api/employee-advances', error)
    return NextResponse.json({ error: 'Failed to fetch employee advances' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'approveAdvances')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const parsed = await validateBody(request, createEmployeeAdvanceSchema)
      if (!parsed.success) return parsed.response
      const {
        employeeProfileId, requestedAmount, recoveryMethod, recoveryInstallments,
        purpose, reason, notes,
      } = parsed.data

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const profile = await db.query.employeeProfiles.findFirst({
        where: eq(employeeProfiles.id, employeeProfileId),
        with: { user: { columns: { id: true, fullName: true, email: true, role: true } } },
      })

      if (!profile) {
        return NextResponse.json({ error: 'Employee profile not found' }, { status: 404 })
      }

      const requestedText = toAmountText(requestedAmount)
      const installmentAmount = mulDivMoney(requestedText, '1', String(recoveryInstallments), currency)

      // withTenant already runs in a transaction, so the advisory lock lasts until the insert commits
      const advanceNo = await nextDocumentNumber(db, session.user.tenantId, DOCUMENT_SERIES.employeeAdvance)

      const [advance] = await db
        .insert(employeeAdvances)
        .values({
          tenantId: session.user.tenantId,
          advanceNo,
          employeeProfileId,
          userId: profile.userId,
          employeeName: profile.user.fullName,
          requestedAmount: toDbAmount(requestedText, currency, { integerDigits: 11 }),
          balanceAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          recoveryMethod,
          recoveryInstallments,
          recoveryAmountPerInstallment: toDbAmount(installmentAmount, currency, { integerDigits: 11 }),
          purpose: purpose || null,
          reason: reason || null,
          status: 'draft',
          requestedAt: new Date(),
          notes: notes || null,
          createdBy: session.user.id,
        })
        .returning()

      logAndBroadcast(session.user.tenantId, 'employee-advance', 'created', advance.id)

      return NextResponse.json(advance)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/employee-advances', error)
    return NextResponse.json({ error: 'Failed to create employee advance' }, { status: 500 })
  }
}
