import { NextRequest, NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { requireAnyPermission } from '@/lib/auth/roles'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { withTenant } from '@/lib/db'
import { customers, tenants } from '@/lib/db/schema'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { compareMoney, DEFAULT_CURRENCY_CODE, toDbAmount, subMoney, sumMoney } from '@/lib/money'
import { companyExposure } from '@/lib/customers/credit-limit'
import { CustomerError, customerRefusal, policyActorId, withNoStore } from '@/lib/customers/policy'

function noStoreJson(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

/** Station 6.8 — GET /api/customers/[id]/credit-summary (031 T018, 035 T102 GET half).
 *
 * Contract anchors: api.md "POS projection" (the five Q5 fields) and the owner
 * decision R6 in the plan v2 §6: access is an existing scoped customer-read
 * authorization (`manageCustomers`) OR POS selling authorization
 * (`createSales`) — real role permissions only, no new grant and no company
 * screen, because a branch-scoped cashier at the register must see the
 * company-wide figures. The projection is the safe allowlist:
 * `status, creditLimit, totalOutstanding, availableAmount, displayReason,
 * currency` — invoice debt D only (never holds, wallet or advances), exact
 * scale-three strings, null for active unlimited credit and '0.000' usable
 * under either block even with a null limit. The read fails closed on
 * offline remainders with a consumed share or an incompatible currency
 * (409 CREDIT_LIMIT_EXCEEDED) instead of silently summing them. Archived
 * customers answer 404 CUSTOMER_REFERENCE_NOT_FOUND. POST preview is owned by
 * the 031 T017/T102 slice and deliberately absent here.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return noStoreJson({ error: 'Unauthorized' }, 401)
    const tenantId = session.user.tenantId

    // R6 first wall: the static role answer keeps the 503 fail-closed of the
    // permission cache and the conventional refusal body; its response is
    // passed through untouched (status, body and contract header) and only
    // marked private, no-store.
    const accessError = requireAnyPermission(session, ['manageCustomers', 'createSales'])
    if (accessError) return withNoStore(accessError)

    return await withTenant(session, async (db) => {
      // Reject an empty scope before reading company-wide exposure.
      const scope = scopeOf(session)
      if (scope.mode === 'scoped' && scope.branchIds.length === 0) {
        throw new CustomerError('CUSTOMER_CREDIT_FORBIDDEN')
      }
      const actorId = await policyActorId(db, session)
      let freshGranted = false
      for (const permission of ['manageCustomers', 'createSales'] as const) {
        const decision = await requireFreshPermission(db, {
          permission,
          userId: actorId,
          accountId: session.user.accountId ?? null,
        })
        if (decision.kind === 'granted') {
          freshGranted = true
          break
        }
      }
      if (!freshGranted) throw new CustomerError('CUSTOMER_CREDIT_FORBIDDEN')

      const paramsParsed = validateParams(await params, idParamSchema, request)
      if (!paramsParsed.success) return withNoStore(paramsParsed.response)
      const { id } = paramsParsed.data

      const [tenant] = await db.select({ currency: tenants.currency })
        .from(tenants).where(eq(tenants.id, tenantId))
      const currency = tenant?.currency || DEFAULT_CURRENCY_CODE

      // Hold the same customer row that invoice writers lock FOR NO KEY UPDATE.
      // Otherwise a conversion can commit between the order hold and debt reads.
      const [customer] = await db.select({
        creditLimit: customers.creditLimit,
        blockStatus: customers.blockStatus,
        displayReason: customers.displayReason,
      }).from(customers)
        .where(and(
          eq(customers.tenantId, tenantId),
          eq(customers.id, id),
          isNull(customers.archivedAt),
        ))
        .for('share')
      if (!customer) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')

      const exposure = await companyExposure(db, { tenantId, customerId: id, currency })
      if (exposure.offlineConsumed || exposure.incompatible) {
        throw new CustomerError('CREDIT_LIMIT_EXCEEDED')
      }
      const exposureTotal = sumMoney([exposure.debt, exposure.offline, exposure.holds], currency)

      let availableAmount: string | null
      if (customer.blockStatus !== 'active') {
        availableAmount = '0.000'
      } else if (customer.creditLimit === null) {
        availableAmount = null
      } else {
        availableAmount = compareMoney(customer.creditLimit, exposureTotal, currency) > 0
          ? subMoney(customer.creditLimit, exposureTotal, currency)
          : '0.000'
      }

      // Company arithmetic uses local precision. The API stores three decimals.
      return NextResponse.json({
        status: customer.blockStatus,
        creditLimit: customer.creditLimit,
        totalOutstanding: toDbAmount(exposure.debt, currency),
        availableAmount: availableAmount === null ? null : toDbAmount(availableAmount, currency),
        displayReason: customer.displayReason ?? null,
        currency,
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    const refusal = customerRefusal(request, error)
    if (refusal) return refusal
    const scope = hierarchyErrorResponse(error)
    if (scope) return withNoStore(scope)
    logError('api/customers/[id]/credit-summary', new Error('Customer credit summary read failed'))
    return noStoreJson({ error: 'Failed to load the customer credit summary' }, 500)
  }
}
