import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { customerPolicyEvents, customers } from '@/lib/db/schema'
import { validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { idParamSchema, paginationSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import {
  CustomerError,
  customerRefusal,
  policyActorId,
  requireCustomerAuthority,
  withNoStore,
} from '@/lib/customers/policy'

function noStoreJson(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

/** Station 6.8 — GET /api/customers/[id]/credit-policy/history (031 T018, 035 T084).
 *
 * Contract anchors: api.md ("Customer maintenance and quote", privacy) and the
 * existing GET /api/customers envelope: exactly `{ data, pagination: { page,
 * pageSize, total, totalPages } }`. The reader needs company-wide scope and a
 * fresh `manageCustomerCredit`; cashiers are refused with 403
 * CUSTOMER_CREDIT_FORBIDDEN before any lookup, and the private `reason` is
 * visible only on this fresh-permitted audit surface. Each event carries the
 * strict allowlist `version, actorId, reason, occurredAt, before, after`
 * newest version first — never invoices, never customer-list joins. Archived
 * customers answer 404 CUSTOMER_REFERENCE_NOT_FOUND like every other station
 * surface; the retained events stay in storage.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return noStoreJson({ error: 'Unauthorized' }, 401)
    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))
      const actorId = await policyActorId(db, session)
      await requireCustomerAuthority(db, {
        userId: actorId,
        accountId: session.user.accountId ?? null,
      }, 'policy')

      const paramsParsed = validateParams(await params, idParamSchema, request)
      if (!paramsParsed.success) return withNoStore(paramsParsed.response)
      const { id } = paramsParsed.data

      const queryParsed = validateSearchParams(request, paginationSchema)
      if (!queryParsed.success) return withNoStore(queryParsed.response)
      const { page, pageSize } = queryParsed.data

      const [customer] = await db.select({ id: customers.id }).from(customers)
        .where(and(
          eq(customers.tenantId, tenantId),
          eq(customers.id, id),
          isNull(customers.archivedAt),
        ))
      if (!customer) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')

      const scope = and(
        eq(customerPolicyEvents.tenantId, tenantId),
        eq(customerPolicyEvents.customerId, id),
      )
      const [{ count: total }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(customerPolicyEvents)
        .where(scope)

      const rows = await db.select({
        version: customerPolicyEvents.version,
        actorId: customerPolicyEvents.actorId,
        reason: customerPolicyEvents.reason,
        occurredAt: customerPolicyEvents.occurredAt,
        before: customerPolicyEvents.before,
        after: customerPolicyEvents.after,
      }).from(customerPolicyEvents)
        .where(scope)
        .orderBy(desc(customerPolicyEvents.version))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({
        data: rows.map(row => ({
          version: String(row.version),
          actorId: row.actorId,
          reason: row.reason,
          occurredAt: row.occurredAt,
          before: row.before,
          after: row.after,
        })),
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    })
  } catch (error) {
    const refusal = customerRefusal(request, error)
    if (refusal) return refusal
    const scope = hierarchyErrorResponse(error)
    if (scope) return withNoStore(scope)
    logError('api/customers/[id]/credit-policy/history', new Error('Customer policy history read failed'))
    return noStoreJson({ error: 'Failed to load customer policy history' }, 500)
  }
}
