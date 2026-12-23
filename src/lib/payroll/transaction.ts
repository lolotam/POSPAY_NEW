import { NextResponse } from 'next/server'
import { z } from 'zod'
import { and, asc, eq } from 'drizzle-orm'
import {
  withTenantTransaction,
  type TenantDb,
  type TenantSessionContext,
} from '@/lib/db/tenant-context'
import { loadBranchScope, requireCompanyScreen, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { localUser, type Identity } from '@/lib/attendance/access'
import { lockPayrollPeriods } from '@/lib/attendance/period-protection'
import {
  AbortWrite,
  hashRequest,
  parseIdempotencyKey,
  runIdempotentWrite,
  type ReplayKeyEvidence,
} from '@/lib/idempotency/server'
import { activityLogs, payrollRuns, salarySlips, tenants } from '@/lib/db/schema'

const forbidden = () => NextResponse.json({ error: 'Forbidden' }, { status: 403 })
const notFound = () => NextResponse.json({ error: 'Not Found' }, { status: 404 })
const badRequest = (message: string) =>
  NextResponse.json({ error: message }, { status: 400 })

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Stamps `Cache-Control: private, no-store` on a payroll response and returns it.
 *
 * Every payroll answer carries salary data, so none of them may sit in a shared or
 * private cache: the receipt, the replay of a receipt, and every refusal alike.
 */
export function withPrivateNoStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

async function freshAuthority(
  tx: TenantDb,
  session: TenantSessionContext,
  expected?: Identity,
) {
  const tenantId = session.user.tenantId
  requireCompanyScreen(scopeOf(session))
  const [tenant] = await tx
    .select({ id: tenants.id, status: tenants.status, businessType: tenants.businessType })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  if (
    !tenant ||
    tenant.id !== tenantId ||
    tenant.status !== 'active' ||
    tenant.businessType !== 'salon'
  ) {
    throw new AbortWrite(forbidden())
  }
  const actor = await localUser(tx, tenantId, session.user.id, session.user.accountId)
  if (!actor || (actor.accountId !== null && actor.membershipId === null)) {
    throw new AbortWrite(forbidden())
  }
  if (
    expected &&
    (actor.id !== expected.id ||
      actor.accountId !== expected.accountId ||
      actor.membershipId !== expected.membershipId)
  ) {
    throw new AbortWrite(forbidden())
  }
  const decision = await requireFreshPermission(tx, {
    userId: actor.id,
    accountId: actor.accountId,
    permission: 'processPayroll',
  })
  if (decision.kind !== 'granted') {
    throw new AbortWrite(forbidden())
  }
  const scope = await loadBranchScope(tx, tenantId, actor.id)
  requireCompanyScreen(scope)
  return { actor, scope }
}

/**
 * Validate a payroll review receipt.
 *
 * The receipt is the only thing the caller may show: a plain object carrying `id` and
 * a positive integer `reviewVersion`, and — for the review flow that adjusts slip
 * confirmations — a `slipChanges` array whose every entry names one allowed slip id
 * exactly once with a boolean `changed`. Anything else refuses the whole write, so a
 * half-shaped receipt can never be persisted on the idempotency key.
 */
export async function assertReviewReceipt(
  response: NextResponse,
  resourceId: string,
  allowedSlipIds?: readonly string[],
): Promise<void> {
  const body: unknown = await response.clone().json()
  if (!isPlainRecord(body)) {
    throw new Error('Invalid payroll review receipt')
  }
  const keys = Object.keys(body)
  if (keys.length !== 2 && keys.length !== 3) {
    throw new Error('Invalid payroll review receipt')
  }
  if (!('id' in body) || !('reviewVersion' in body)) {
    throw new Error('Invalid payroll review receipt')
  }
  if (
    body.id !== resourceId ||
    typeof body.reviewVersion !== 'number' ||
    !Number.isInteger(body.reviewVersion) ||
    body.reviewVersion <= 0
  ) {
    throw new Error('Invalid payroll review receipt')
  }
  if (keys.length === 2) return
  if (!('slipChanges' in body) || !Array.isArray(body.slipChanges) || !Array.isArray(allowedSlipIds)) {
    throw new Error('Invalid payroll review receipt')
  }
  const slipChanges: unknown[] = body.slipChanges
  const allowed = new Set(allowedSlipIds)
  const seen = new Set<string>()
  for (const entry of slipChanges) {
    if (!isPlainRecord(entry)) {
      throw new Error('Invalid payroll review slip changes')
    }
    if (Object.keys(entry).length !== 2 || !('slipId' in entry) || !('changed' in entry)) {
      throw new Error('Invalid payroll review slip changes')
    }
    const { slipId, changed } = entry
    if (typeof slipId !== 'string' || !UUID_PATTERN.test(slipId)) {
      throw new Error('Invalid payroll review slip changes')
    }
    if (!allowed.has(slipId)) {
      throw new Error('Invalid payroll review slip changes')
    }
    if (typeof changed !== 'boolean') {
      throw new Error('Invalid payroll review slip changes')
    }
    if (seen.has(slipId)) {
      throw new Error('Invalid payroll review slip changes')
    }
    seen.add(slipId)
  }
}

/** The exact five keys a salon payroll creation receipt carries. */
const CREATE_RECEIPT_KEYS = ['exclusionCodes', 'id', 'reviewVersion', 'status', 'totalEmployees']

/**
 * Validate a salon payroll creation receipt.
 *
 * A fresh creation answers 201 with exactly `{ id, status, reviewVersion,
 * totalEmployees, exclusionCodes }`: a draft run at version 1 that processed a
 * positive number of employees and carries no exclusion code but a known one. The
 * receipt is checked before the transaction commits, so a shape drift fails loudly
 * instead of being stored on the idempotency key forever.
 */
export async function assertCreateReceipt(response: NextResponse): Promise<void> {
  if (response.status !== 201) {
    throw new Error('Invalid payroll create receipt')
  }
  const body: unknown = await response.clone().json()
  if (!isPlainRecord(body)) {
    throw new Error('Invalid payroll create receipt')
  }
  const keys = Object.keys(body).sort()
  if (
    keys.length !== CREATE_RECEIPT_KEYS.length ||
    keys.some((key, index) => key !== CREATE_RECEIPT_KEYS[index])
  ) {
    throw new Error('Invalid payroll create receipt')
  }
  if (typeof body.id !== 'string' || !UUID_PATTERN.test(body.id)) {
    throw new Error('Invalid payroll create receipt')
  }
  if (body.status !== 'draft' || body.reviewVersion !== 1) {
    throw new Error('Invalid payroll create receipt')
  }
  if (
    typeof body.totalEmployees !== 'number' ||
    !Number.isInteger(body.totalEmployees) ||
    body.totalEmployees <= 0
  ) {
    throw new Error('Invalid payroll create receipt')
  }
  if (!Array.isArray(body.exclusionCodes)) {
    throw new Error('Invalid payroll create receipt')
  }
  const exclusionCodes: unknown[] = body.exclusionCodes
  const knownCodes =
    exclusionCodes.length === 0 ||
    (exclusionCodes.length === 1 && exclusionCodes[0] === 'EXISTING_LIVE_SLIP')
  if (!knownCodes) {
    throw new Error('Invalid payroll create receipt')
  }
}

export async function runPayrollWrite(
  session: TenantSessionContext,
  request: Request,
  command: {
    operation: 'payroll.review'
    resourceId: string
    payload: Record<string, unknown>
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    audit: (details: { version: number; reason: string }) => Promise<void>
  }) => Promise<NextResponse>,
): Promise<NextResponse> {
  const parsed = parseIdempotencyKey(request)
  if ('error' in parsed) {
    return withPrivateNoStore(parsed.error)
  }
  if (parsed.key === null) {
    return withPrivateNoStore(badRequest('Idempotency-Key header is required'))
  }
  if (!z.uuid().safeParse(command.resourceId).success) {
    return withPrivateNoStore(badRequest('Invalid payroll run id'))
  }
  const key = parsed.key

  try {
    return withPrivateNoStore(await withTenantTransaction(session, async (tx) => {
      const tenantId = session.user.tenantId
      await lockPayrollPeriods(tx, tenantId)
      const { actor, scope } = await freshAuthority(tx, session)

      const routeResources = { id: command.resourceId }
      const reservation = {
        tenantId,
        scope: command.operation,
        key,
        userId: actor.id,
        membershipId: actor.membershipId,
        membershipActive: true,
        routeResources,
        requestHash: hashRequest(command.operation, routeResources, command.payload),
      }

      let lockedSlipIds: string[] | undefined
      const response = await runIdempotentWrite(
        tx,
        reservation,
        async () => {
          const [run] = await tx
            .select({ id: payrollRuns.id })
            .from(payrollRuns)
            .where(
              and(
                eq(payrollRuns.tenantId, tenantId),
                eq(payrollRuns.id, command.resourceId),
              ),
            )
            .for('update')
          if (!run) {
            return notFound()
          }
          const lockedSlips = await tx
            .select({ id: salarySlips.id })
            .from(salarySlips)
            .where(
              and(
                eq(salarySlips.tenantId, tenantId),
                eq(salarySlips.payrollRunId, command.resourceId),
              ),
            )
            .orderBy(asc(salarySlips.id))
            .for('update')
          lockedSlipIds = lockedSlips.map((slip) => slip.id)
          await freshAuthority(tx, session, actor)

          let auditCalls = 0
          let auditDone = false
          const audit = async (details: {
            version: number
            reason: string
          }): Promise<void> => {
            auditCalls += 1
            if (auditCalls !== 1) {
              throw new Error('Duplicate payroll review audit')
            }
            await tx.insert(activityLogs).values({
              tenantId,
              userId: actor.id,
              action: 'update',
              entityType: 'payroll_run',
              entityId: command.resourceId,
              metadata: {
                operation: command.operation,
                version: details.version,
                reason: details.reason,
              },
            })
            auditDone = true
          }

          const result = await handler({ tx, tenantId, actorId: actor.id, audit })
          if (result.ok && (auditCalls !== 1 || !auditDone)) {
            throw new Error('Payroll review success requires one completed audit')
          }
          return result
        },
        {
          scope,
          resourceIdFromBody: () => command.resourceId,
          authorizeReplay: async (
            evidence: ReplayKeyEvidence,
          ): Promise<NextResponse | null> => {
            const storedId = evidence.resourceId
            if (
              evidence.branchId !== null ||
              storedId === null ||
              storedId !== command.resourceId ||
              evidence.routeResources === null ||
              evidence.routeResources['id'] !== storedId
            ) {
              return forbidden()
            }
            const [storedRun] = await tx
              .select({ id: payrollRuns.id })
              .from(payrollRuns)
              .where(
                and(
                  eq(payrollRuns.tenantId, tenantId),
                  eq(payrollRuns.id, storedId),
                ),
              )
              .limit(1)
            if (!storedRun) {
              return notFound()
            }
            await freshAuthority(tx, session, actor)
            return null
          },
        },
      )

      if (!response.ok) {
        throw new AbortWrite(response)
      }
      const allowedSlipIds =
        lockedSlipIds ??
        (
          await tx
            .select({ id: salarySlips.id })
            .from(salarySlips)
            .where(
              and(
                eq(salarySlips.tenantId, tenantId),
                eq(salarySlips.payrollRunId, command.resourceId),
              ),
            )
            .orderBy(asc(salarySlips.id))
        ).map((slip) => slip.id)
      await assertReviewReceipt(response, command.resourceId, allowedSlipIds)
      return response
    }))
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    if (error instanceof BranchScopeError) {
      return withPrivateNoStore(forbidden())
    }
    throw error
  }
}

export async function requireFreshPayrollAuthorityWithScope(
  tx: TenantDb,
  session: TenantSessionContext,
  expected?: Identity,
) {
  return freshAuthority(tx, session, expected)
}

export async function requireFreshPayrollAuthority(
  tx: TenantDb,
  session: TenantSessionContext,
  expected?: Identity,
) {
  const { actor } = await freshAuthority(tx, session, expected)
  return actor
}

/** What a salon payroll creation answers with, besides the response itself. */
export interface SalonPayrollCreateResult {
  response: NextResponse
  /** True when the answer is the stored replay of an earlier creation. */
  replayed: boolean
  /** The id of the created payroll run, from the receipt, or null. */
  resourceId: string | null
}

export type SalonPayrollCreateHandler = (ctx: {
  tx: TenantDb
  tenantId: string
  actorId: string
  audit: (details: { entityId: string; version: number; reason: string }) => Promise<void>
}) => Promise<NextResponse>

/**
 * Run one salon payroll creation under an idempotency key, inside the caller's transaction.
 *
 * The key is reserved under the `payroll.create` scope — distinct from `payroll.review`,
 * so a review key can never replay a creation — with an empty route-resource map and the
 * hash of the validated payload. A replay re-authorizes the actor against the stored run
 * before the receipt is released: a lost permission, an inactive user or a revoked
 * membership answer 403 without a single byte of the stored receipt. A fresh write must
 * call the audit exactly once and answer the exact creation receipt, or the whole
 * transaction — run, slips, numbering, audit and reservation — rolls back.
 */
export async function runSalonPayrollCreateInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  payload: Record<string, unknown>,
  handler: SalonPayrollCreateHandler,
): Promise<SalonPayrollCreateResult> {
  const tenantId = session.user.tenantId
  const reservation = {
    tenantId,
    scope: 'payroll.create',
    key,
    userId: actor.id,
    membershipId: actor.membershipId,
    membershipActive: true,
    routeResources: {},
    requestHash: hashRequest('payroll.create', {}, payload),
  }

  let auditedEntityId: string | null = null
  let authorizedResourceId: string | null = null

  const response = await runIdempotentWrite(
    tx,
    reservation,
    async () => {
      let auditCalls = 0
      let auditDone = false
      const audit = async (details: {
        entityId: string
        version: number
        reason: string
      }): Promise<void> => {
        auditCalls += 1
        if (auditCalls !== 1) {
          throw new Error('Duplicate payroll create audit')
        }
        await tx.insert(activityLogs).values({
          tenantId,
          userId: actor.id,
          action: 'create',
          entityType: 'payroll_run',
          entityId: details.entityId,
          metadata: {
            operation: 'payroll.create',
            version: details.version,
            reason: details.reason,
          },
        })
        auditedEntityId = details.entityId
        auditDone = true
      }

      const result = await handler({ tx, tenantId, actorId: actor.id, audit })
      if (result.ok && (auditCalls !== 1 || !auditDone)) {
        throw new Error('Payroll create success requires one completed audit')
      }
      return result
    },
    {
      scope,
      authorizeReplay: async (evidence: ReplayKeyEvidence): Promise<NextResponse | null> => {
        if (
          evidence.branchId !== null ||
          evidence.resourceId === null ||
          evidence.routeResources === null ||
          !isPlainRecord(evidence.routeResources) ||
          Object.keys(evidence.routeResources).length !== 0
        ) {
          return forbidden()
        }
        const [storedRun] = await tx
          .select({ id: payrollRuns.id })
          .from(payrollRuns)
          .where(
            and(
              eq(payrollRuns.tenantId, tenantId),
              eq(payrollRuns.id, evidence.resourceId),
            ),
          )
          .limit(1)
        if (!storedRun) {
          return notFound()
        }
        await freshAuthority(tx, session, actor)
        authorizedResourceId = evidence.resourceId
        return null
      },
    },
  )

  const replayed = response.headers.get('Idempotent-Replay') === 'true'
  if (!response.ok) {
    throw new AbortWrite(withPrivateNoStore(response))
  }
  await assertCreateReceipt(response)

  let resourceId: string | null = null
  const body: unknown = await response.clone().json()
  if (isPlainRecord(body) && typeof body.id === 'string' && body.id.length > 0) {
    resourceId = body.id
  }
  if (!replayed && auditedEntityId !== resourceId) {
    throw new Error('Payroll create audit entityId mismatch')
  }
  if (replayed && resourceId !== authorizedResourceId) {
    throw new Error('Invalid payroll create receipt')
  }
  return { response: withPrivateNoStore(response), replayed, resourceId }
}

/**
 * The whole salon payroll creation of one request: key, transaction, barrier,
 * authority, and the idempotent write of {@link runSalonPayrollCreateInTx}.
 *
 * Every response — replay, refusal, error — carries `Cache-Control: private,
 * no-store`; a refusal rolls the transaction back, so a failed creation leaves no
 * key row behind and the same key can be retried.
 */
export async function runPayrollCreate(
  session: TenantSessionContext,
  request: Request,
  command: {
    payload: Record<string, unknown>
  },
  handler: SalonPayrollCreateHandler,
): Promise<NextResponse> {
  const parsed = parseIdempotencyKey(request)
  if ('error' in parsed) {
    return withPrivateNoStore(parsed.error)
  }
  if (parsed.key === null) {
    return withPrivateNoStore(badRequest('Idempotency-Key header is required'))
  }
  const key = parsed.key
  try {
    return await withTenantTransaction(session, async (tx) => {
      const tenantId = session.user.tenantId
      await lockPayrollPeriods(tx, tenantId)
      const { actor, scope } = await freshAuthority(tx, session)
      const result = await runSalonPayrollCreateInTx(
        tx,
        session,
        scope,
        actor,
        key,
        command.payload,
        handler,
      )
      return result.response
    })
  } catch (error) {
    if (error instanceof AbortWrite) {
      return withPrivateNoStore(error.response)
    }
    if (error instanceof BranchScopeError) {
      return withPrivateNoStore(forbidden())
    }
    throw error
  }
}
