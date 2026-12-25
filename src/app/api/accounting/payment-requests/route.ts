import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentRequests, tenants } from '@/lib/db/schema'
import { eq, desc, and, ilike, sql, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { DEFAULT_CURRENCY_CODE, parseMoneyInput, toDbAmount } from '@/lib/money'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { paymentRequestsListSchema, createPaymentRequestSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
  const qp = validateSearchParams(request, paymentRequestsListSchema)
  if (!qp.success) return qp.response

  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const { search, status, page, pageSize } = qp.data

    const conditions = []
    if (search) {
      const escaped = escapeLikePattern(search)
      conditions.push(or(
        ilike(paymentRequests.requestNumber, `%${escaped}%`),
        ilike(paymentRequests.emailTo, `%${escaped}%`),
      ))
    }
    if (status) conditions.push(eq(paymentRequests.status, status))
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(paymentRequests).where(where)
    const data = await db.select().from(paymentRequests).where(where)
      .orderBy(desc(paymentRequests.createdAt)).limit(pageSize).offset((page - 1) * pageSize)

    return NextResponse.json({ data, pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) } })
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
  const result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return quotaError

    const tenantId = session.user.tenantId
    const parsed = await validateBody(request, createPaymentRequestSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // Get tenant's currency as default
    const tenant = await tx
      .select({ currency: tenants.currency })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
    const tenantCurrency = tenant[0]?.currency || DEFAULT_CURRENCY_CODE
    const currency = body.currency || tenantCurrency

    // The currency is known now, so the amount can be checked against it: a third
    // decimal is refused for a two-decimal currency and accepted for a three-decimal
    // one.
    const parsedAmount = parseMoneyInput(body.amount, currency)
    if (!parsedAmount.ok) {
      return NextResponse.json(
        { error: `Amount is not valid for ${currency}: ${parsedAmount.reason}` },
        { status: 400 },
      )
    }

    // Station 0189: lock tenants FOR KEY SHARE before the advisory lock and
    // lockTenantUsageForGL, matching company deletion (tenants FOR UPDATE ->
    // child tables -> tenant_usage).
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('key share')
      .limit(1)

    // Generate request number
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payment_request_' || ${tenantId}))`)
    const [maxResult] = await tx.select({
      maxNum: sql<string>`COALESCE(MAX(CAST(SUBSTRING(${paymentRequests.requestNumber} FROM 5) AS integer)), 0)`,
    }).from(paymentRequests)
    const requestNumber = `PRQ-${String(Number(maxResult?.maxNum || 0) + 1).padStart(4, '0')}`

    // Station 0189: lock tenant_usage (slot 12) before inserting
    // payment_requests (whose mode_of_payment_id FK takes KEY SHARE on
    // modes_of_payment before track_storage updates tenant_usage).
    await lockTenantUsageForGL(tx, tenantId)

    const [pr] = await tx.insert(paymentRequests).values({
      tenantId,
      requestNumber,
      requestType: body.requestType,
      referenceType: body.referenceType,
      referenceId: body.referenceId,
      partyType: body.partyType,
      partyId: body.partyId,
      // The amount goes through the money module, so a third decimal is refused before
      // the statement runs while the money columns still hold two decimals.
      amount: toDbAmount(body.amount, currency, { integerDigits: 13 }),
      currency,
      emailTo: body.emailTo || null,
      subject: body.subject || null,
      message: body.message || null,
      modeOfPaymentId: body.modeOfPaymentId || null,
      createdBy: session.user.id,
    }).returning()

    logAndBroadcast(tenantId, 'payment-request', 'created', pr.id)
    return NextResponse.json(pr, { status: 201 })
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
