import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { modesOfPayment, chartOfAccounts, tenants } from '@/lib/db/schema'
import { eq, asc, ilike, and, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { modesOfPaymentListSchema, createModeOfPaymentSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { normalizeMethodKey } from '@/lib/accounting/knet-method'
import { knetBankAccountRefusal } from '@/lib/accounting/modes-of-payment'
import { refusalSetting } from '@/lib/accounting/knet-bank-account-setting'

function attachAccount(rows: { accountId: string | null; accountName: string | null; accountNumber: string | null }[]) {
  return rows.map(({ accountId, accountName, accountNumber, ...rest }) => ({
    ...rest,
    account: accountId ? { id: accountId, name: accountName!, accountNumber: accountNumber! } : null,
  }))
}

export async function GET(request: NextRequest) {
  try {
  const qp = validateSearchParams(request, modesOfPaymentListSchema)
  if (!qp.success) return qp.response

  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const { search, all, enabled: enabledOnly } = qp.data

    const conditions = []
    if (search) {
      conditions.push(ilike(modesOfPayment.name, `%${escapeLikePattern(search)}%`))
    }
    if (enabledOnly) {
      conditions.push(eq(modesOfPayment.isEnabled, true))
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined

    const selectFields = {
      id: modesOfPayment.id,
      tenantId: modesOfPayment.tenantId,
      name: modesOfPayment.name,
      type: modesOfPayment.type,
      methodKey: modesOfPayment.methodKey,
      defaultAccountId: modesOfPayment.defaultAccountId,
      isEnabled: modesOfPayment.isEnabled,
      sortOrder: modesOfPayment.sortOrder,
      createdAt: modesOfPayment.createdAt,
      updatedAt: modesOfPayment.updatedAt,
      accountId: chartOfAccounts.id,
      accountName: chartOfAccounts.name,
      accountNumber: chartOfAccounts.accountNumber,
    }

    const baseQuery = db
      .select(selectFields)
      .from(modesOfPayment)
      .leftJoin(chartOfAccounts, eq(modesOfPayment.defaultAccountId, chartOfAccounts.id))

    if (all) {
      const rows = await baseQuery.where(where).orderBy(asc(modesOfPayment.sortOrder), asc(modesOfPayment.name)).limit(1000)
      return NextResponse.json(attachAccount(rows))
    }

    const { page, pageSize } = qp.data

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(modesOfPayment).where(where)
    const rows = await baseQuery.where(where).orderBy(asc(modesOfPayment.sortOrder), asc(modesOfPayment.name)).limit(pageSize).offset((page - 1) * pageSize)

    return NextResponse.json({
      data: attachAccount(rows),
      pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) },
    })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function POST(request: NextRequest) {
  try {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createModeOfPaymentSchema)
    if (!parsed.success) return parsed.response
    const { name, type, methodKey, defaultAccountId, isEnabled, sortOrder } = parsed.data

    // Station R36: the money of a KNET amount is money of the bank. A mode of
    // payment of KNET that points at another kind of account is refused with
    // the code of the refusal (GL_ACCOUNT_INVALID, 400).
    const knetRefusal = await knetBankAccountRefusal(db, session.user.tenantId, methodKey, defaultAccountId)
    if (knetRefusal) {
      // The refusal names the setting the owner has to fix beside the code
      // (fix round 2, P2-1): every answer of a refusal of the ledger carries
      // it, so a screen reads the same field whatever route refused.
      const setting = refusalSetting(knetRefusal)
      return NextResponse.json(
        { error: knetRefusal.message, code: knetRefusal.code, ...(setting ? { setting } : {}) },
        { status: 400 },
      )
    }

    // Station 0189: lock tenants FOR KEY SHARE before tenant_usage (slot 12),
    // matching company deletion (tenants FOR UPDATE -> child tables ->
    // tenant_usage), before inserting modes_of_payment (whose FK checks
    // chart_of_accounts at slot 13 before track_storage fires).
    await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, session.user.tenantId))
      .for('key share')
      .limit(1)
    await lockTenantUsageForGL(db, session.user.tenantId)

    const [mode] = await db.insert(modesOfPayment).values({
      tenantId: session.user.tenantId,
      name,
      type,
      methodKey: normalizeMethodKey(methodKey),
      defaultAccountId,
      isEnabled,
      sortOrder,
    }).returning()

    logAndBroadcast(session.user.tenantId, 'mode-of-payment', 'created', mode.id)
    return NextResponse.json(mode, { status: 201 })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
