import { NextRequest, NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { customerPolicyEvents, customers, tenants } from '@/lib/db/schema'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { customerPolicySchema } from '@/lib/validation/schemas/customers'
import { parseIdempotencyKey } from '@/lib/idempotency/server'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { sumMoney } from '@/lib/money'
import { companyExposure } from '@/lib/customers/credit-limit'
import {
  CustomerError,
  customerRefusal,
  nextPolicySnapshot,
  policyChangeIsNoOp,
  policyEventResponse,
  policyReductionWarns,
  policyRequestMatchesEvent,
  policySnapshotFrom,
  POLICY_LIMIT_PATTERN,
  requireCustomerAuthority,
  withNoStore,
  type PolicyPatchInput,
  type PolicySnapshot,
} from '@/lib/customers/policy'

/** The Station 6.8 request-key uniqueness constraint of immutable 0188. */
const POLICY_REQUEST_KEY_CONSTRAINT = 'customer_policy_events_actor_request_key'

/** Drizzle wraps driver errors (`DrizzleQueryError` with the driver error in
 * `cause`), so both the SQLSTATE and the constraint name are read down the
 * cause chain before this collision is classified at all. Only the exact
 * constraint of the durable replay key counts: an unrelated unique failure
 * (the version primary key, for example) is never mistaken for a replay and
 * surfaces as 500 CUSTOMER_COMMIT_FAILED instead. */
function pgErrorField(error: unknown, field: 'code' | 'constraint'): string | undefined {
  let current: unknown = error
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const value = (current as Record<string, unknown>)[field]
    if (typeof value === 'string' && value.length > 0) return value
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

function isPolicyKeyCollision(error: unknown): boolean {
  return pgErrorField(error, 'code') === '23505' &&
    pgErrorField(error, 'constraint') === POLICY_REQUEST_KEY_CONSTRAINT
}

function noStoreJson(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

/** Station 6.8 — PATCH /api/customers/[id]/credit-policy (031 T018, 035 T083–T085).
 *
 * Contract anchors: specs/031-customer-credit-tags-block/contracts/api.md
 * ("Customer maintenance and quote"), contracts/transactions.md ("Ordered
 * write protocol" steps 3–4), plan v2 §6 at 6bf995fca.
 *
 * Gate order: 401 → company screen (policy is company-wide and its history is
 * private) → fresh `manageCustomerCredit` (fail-closed, before any retry
 * lookup) → mandatory UUID Idempotency-Key → strict body validation (no
 * null/empty stripping; the 031 refusal codes travel in the Zod issue params)
 * → customer row FOR UPDATE → durable replay/conflict (bound to tenant, actor,
 * target customer and normalized payload) → no-op → stale version → apply.
 *
 * The event INSERT runs inside a SAVEPOINT: a concurrent same-key collision
 * (23505) rolls back to the savepoint, leaves the outer transaction alive, and
 * re-reads the durable winner for an exact replay or a 409 conflict — never a
 * 25P02 and never a transient-key lookup. The stored `response` is the only
 * replay body, including its original warning, forever.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return noStoreJson({ error: 'Unauthorized' }, 401)

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return withNoStore(paramsParsed.response)
    const { id } = paramsParsed.data
    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      requireCompanyScreen(scopeOf(session))
      await requireCustomerAuthority(db, {
        userId: session.user.id,
        accountId: session.user.accountId ?? null,
      }, 'policy')

      // R5: the station request key is mandatory and UUID-shaped. Absence and
      // malformed values are refused with the station refusal code before any
      // body processing (the vehicle-sales envelope with the 031 code).
      const parsedKey = parseIdempotencyKey(request)
      if (!('key' in parsedKey) || parsedKey.key === null) {
        throw new CustomerError('INVALID_CUSTOMER_OPERATION')
      }
      const requestKey = parsedKey.key

      const [tenant] = await db.select({ currency: tenants.currency })
        .from(tenants).where(eq(tenants.id, tenantId))
      const currency = tenant?.currency ?? 'KWD'

      // P0-3: strict body handling. `validateBody` would strip explicit null
      // (limit clear, unblock) and empty strings before the schema sees them
      // and answer with VALIDATION_FAILED, so the raw body goes straight into
      // the schema and the Zod issue params carry the 031 refusal codes.
      const raw: unknown = await request.json().catch(() => undefined)
      const parsedBody = customerPolicySchema(currency).safeParse(raw)
      if (!parsedBody.success) {
        const first = parsedBody.error.issues[0]
        throw new CustomerError(first?.code === 'custom' && first.params?.code === 'CREDIT_REASON_REQUIRED'
          ? 'CREDIT_REASON_REQUIRED'
          : 'INVALID_CUSTOMER_POLICY')
      }
      const input: PolicyPatchInput = parsedBody.data
      // toDbAmount rounds at company precision and emits three storage decimals.
      // Check the event snapshot width before the database constraint runs.
      if (input.creditLimit !== undefined && input.creditLimit !== null &&
          !POLICY_LIMIT_PATTERN.test(input.creditLimit)) {
        throw new CustomerError('INVALID_CUSTOMER_POLICY')
      }

      return await db.transaction(async (tx) => {
        const customerScope = and(
          eq(customers.tenantId, tenantId),
          eq(customers.id, id),
          isNull(customers.archivedAt),
        )
        const [current] = await tx.select({
          creditLimit: customers.creditLimit,
          blockStatus: customers.blockStatus,
          displayReason: customers.displayReason,
          policyVersion: customers.policyVersion,
        }).from(customers).where(customerScope).for('update')
        if (!current) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')

        // Durable replay is resolved before the stale-version and no-op checks
        // and is bound to the target customer. The stored response is returned
        // verbatim, with its original warning, even after later collections
        // or policy changes.
        const [existing] = await tx.select()
          .from(customerPolicyEvents)
          .where(and(
            eq(customerPolicyEvents.tenantId, tenantId),
            eq(customerPolicyEvents.actorId, session.user.id),
            eq(customerPolicyEvents.requestKey, requestKey),
          ))
          .limit(1)
        if (existing) {
          if (!policyRequestMatchesEvent(existing, { customerId: id, ...input })) {
            throw new CustomerError('CUSTOMER_REQUEST_CONFLICT')
          }
          return existing.response as Record<string, unknown>
        }

        const before: PolicySnapshot = policySnapshotFrom(current)
        if (policyChangeIsNoOp(before, input)) throw new CustomerError('INVALID_CUSTOMER_POLICY')
        if (before.policyVersion !== input.expectedVersion) {
          throw new CustomerError('CUSTOMER_POLICY_STALE')
        }
        const after: PolicySnapshot = nextPolicySnapshot(before, input)
        const exposure = await companyExposure(tx, { tenantId, customerId: id, currency })
        const totalExposure = sumMoney([exposure.debt, exposure.offline, exposure.holds], currency)
        const response = policyEventResponse(
          after,
          policyReductionWarns(before, after, totalExposure, currency),
        )

        try {
          // The customer row and the audit event commit or roll back together.
          // The nested transaction is a SAVEPOINT: a concurrent winner on the
          // (tenant, actor, request key) uniqueness rolls back to it without
          // poisoning the outer transaction, so the loser can re-read the
          // durable winner and replay or conflict exactly (never 25P02).
          await tx.transaction(async (savepoint) => {
            await savepoint.update(customers).set({
              ...(input.creditLimit !== undefined
                ? { creditLimit: input.creditLimit }
                : { blockStatus: input.blockStatus, displayReason: input.displayReason ?? null }),
              policyVersion: after.policyVersion,
            }).where(customerScope)
            await savepoint.insert(customerPolicyEvents).values({
              tenantId,
              customerId: id,
              version: after.policyVersion,
              actorId: session.user.id,
              requestKey,
              reason: input.reason,
              before,
              after,
              response,
            })
          })
        } catch (error) {
          if (isPolicyKeyCollision(error)) {
            const [winner] = await tx.select()
              .from(customerPolicyEvents)
              .where(and(
                eq(customerPolicyEvents.tenantId, tenantId),
                eq(customerPolicyEvents.actorId, session.user.id),
                eq(customerPolicyEvents.requestKey, requestKey),
              ))
              .limit(1)
            if (winner && policyRequestMatchesEvent(winner, { customerId: id, ...input })) {
              return winner.response as Record<string, unknown>
            }
            throw new CustomerError('CUSTOMER_REQUEST_CONFLICT')
          }
          throw error
        }
        return response as Record<string, unknown>
      }).then(body => NextResponse.json(
        body,
        { headers: { 'Cache-Control': 'private, no-store' } },
      ))
    })
  } catch (error) {
    // A policy refusal never carries the private reason: `customerRefusal`
    // speaks only in catalogue codes, and the raw body is never logged.
    const refusal = customerRefusal(request, error)
    if (refusal) return refusal
    const scope = hierarchyErrorResponse(error)
    if (scope) return withNoStore(scope)
    // The raw database error is never logged: a driver or Drizzle wrapper can
    // carry the statement parameters (the private reason among them) in the
    // query payload, and `logError` echoes the raw object to the server
    // console. The log line is the catalogue code only, mirroring the
    // gl-refusal convention of a synthesized, field-free message.
    logError('api/customers/[id]/credit-policy',
      new Error('CUSTOMER_COMMIT_FAILED: the customer policy event was not saved'))
    return customerRefusal(request, new CustomerError('CUSTOMER_COMMIT_FAILED')) ??
      noStoreJson({ error: 'The customer policy could not be saved' }, 500)
  }
}
