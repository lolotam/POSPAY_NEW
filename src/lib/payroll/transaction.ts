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
import { lockLegacyCommissionCutover } from '@/lib/commissions/legacy-cutover'
import {
  AbortWrite,
  hashRequest,
  parseIdempotencyKey,
  runIdempotentWrite,
  type ReplayKeyEvidence,
} from '@/lib/idempotency/server'
import { activityLogs, payrollRuns, salarySlips, tenants } from '@/lib/db/schema'
import { MoneyRangeError, MoneyScaleError } from '@/lib/money'
import { PayrollCalculationError } from '@/lib/payroll/compute-salary-slip'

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
 * Run one payroll write handler and re-verify actor authority before any outcome
 * leaves the transaction — including a non-ok refusal response or a domain abort
 * thrown after a row-lock wait, so a revoked actor always answers 403 rather than
 * a lock-dependent 400/404/409. Unexpected SQL errors are never followed by a DB
 * query, avoiding PostgreSQL 25P02 aborted-transaction noise.
 */
async function runWithFinalAuthorityCheck(
  tx: TenantDb,
  session: TenantSessionContext,
  actor: Identity,
  run: () => Promise<NextResponse>,
  validateSuccess: (result: NextResponse) => void,
): Promise<NextResponse> {
  let result: NextResponse
  try {
    result = await run()
  } catch (error) {
    if (
      (error instanceof AbortWrite && error.response.status !== 403) ||
      error instanceof PayrollCalculationError ||
      error instanceof MoneyScaleError ||
      error instanceof MoneyRangeError
    ) {
      await freshAuthority(tx, session, actor)
    }
    throw error
  }
  if (result.ok) {
    validateSuccess(result)
  }
  if (result.status !== 403) {
    await freshAuthority(tx, session, actor)
  }
  return result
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
  options?: { requireSlipChanges?: boolean },
): Promise<void> {
  if (response.status !== 200) {
    throw new Error('Invalid payroll review receipt')
  }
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
  if (keys.length === 2) {
    if (options?.requireSlipChanges === true) {
      throw new Error('Invalid payroll review receipt')
    }
    return
  }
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
  if (options?.requireSlipChanges === true && seen.size !== allowed.size) {
    throw new Error('Invalid payroll review slip changes')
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
    requireSlipChanges?: boolean
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    actor: Identity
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
  const resourceId = command.resourceId.toLowerCase()
  const key = parsed.key

  try {
    return withPrivateNoStore(await withTenantTransaction(session, async (tx) => {
      const tenantId = session.user.tenantId
      await lockPayrollPeriods(tx, tenantId)
      await lockLegacyCommissionCutover(tx, tenantId)
      const { actor, scope } = await freshAuthority(tx, session)

      const routeResources = { id: resourceId }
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
                eq(payrollRuns.id, resourceId),
              ),
            )
            .for('update')
          if (!run) {
            await freshAuthority(tx, session, actor)
            return notFound()
          }
          const lockedSlips = await tx
            .select({ id: salarySlips.id })
            .from(salarySlips)
            .where(
              and(
                eq(salarySlips.tenantId, tenantId),
                eq(salarySlips.payrollRunId, resourceId),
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
              entityId: resourceId,
              metadata: {
                operation: command.operation,
                version: details.version,
                reason: details.reason,
              },
            })
            auditDone = true
          }

          return runWithFinalAuthorityCheck(
            tx,
            session,
            actor,
            () => handler({ tx, tenantId, actorId: actor.id, actor, audit }),
            () => {
              if (auditCalls !== 1 || !auditDone) {
                throw new Error('Payroll review success requires one completed audit')
              }
            },
          )
        },
        {
          scope,
          resourceIdFromBody: () => resourceId,
          authorizeReplay: async (
            evidence: ReplayKeyEvidence,
          ): Promise<NextResponse | null> => {
            const storedId = evidence.resourceId
            if (
              evidence.branchId !== null ||
              storedId === null ||
              storedId !== resourceId ||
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
                eq(salarySlips.payrollRunId, resourceId),
              ),
            )
            .orderBy(asc(salarySlips.id))
        ).map((slip) => slip.id)
      await assertReviewReceipt(response, resourceId, allowedSlipIds, {
        requireSlipChanges: command.requireSlipChanges,
      })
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

      return runWithFinalAuthorityCheck(
        tx,
        session,
        actor,
        () => handler({ tx, tenantId, actorId: actor.id, audit }),
        () => {
          if (auditCalls !== 1 || !auditDone) {
            throw new Error('Payroll create success requires one completed audit')
          }
        },
      )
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

/** The exact four keys a salon individual slip creation receipt carries. */
const SLIP_CREATE_RECEIPT_KEYS = ['id', 'payrollRunId', 'reviewVersion', 'status']

/**
 * Validate a salon individual slip creation receipt.
 *
 * A fresh creation answers 201 with exactly `{ id, payrollRunId, reviewVersion,
 * status }`: a draft slip of a draft run at version 1. The receipt is checked
 * before the transaction commits, so a shape drift fails loudly instead of being
 * stored on the idempotency key forever.
 */
export async function assertSlipCreateReceipt(response: NextResponse): Promise<void> {
  if (response.status !== 201) {
    throw new Error('Invalid salon slip create receipt')
  }
  const body: unknown = await response.clone().json()
  if (!isPlainRecord(body)) {
    throw new Error('Invalid salon slip create receipt')
  }
  const keys = Object.keys(body).sort()
  if (
    keys.length !== SLIP_CREATE_RECEIPT_KEYS.length ||
    keys.some((key, index) => key !== SLIP_CREATE_RECEIPT_KEYS[index])
  ) {
    throw new Error('Invalid salon slip create receipt')
  }
  if (typeof body.id !== 'string' || !UUID_PATTERN.test(body.id)) {
    throw new Error('Invalid salon slip create receipt')
  }
  if (typeof body.payrollRunId !== 'string' || !UUID_PATTERN.test(body.payrollRunId)) {
    throw new Error('Invalid salon slip create receipt')
  }
  if (body.status !== 'draft' || body.reviewVersion !== 1) {
    throw new Error('Invalid salon slip create receipt')
  }
}

/** The exact six keys a salon payroll process receipt carries. */
const PROCESS_RECEIPT_KEYS = [
  'id',
  'status',
  'reviewVersion',
  'submittedSlips',
  'posting',
  'slipIds',
] as const

/** The exact six keys a salon payroll cancel receipt carries. */
const CANCEL_RECEIPT_KEYS = [
  'id',
  'status',
  'reviewVersion',
  'cancelledSlips',
  'posting',
  'slipIds',
] as const

async function assertPayrollMutationReceipt(
  response: NextResponse,
  expectedRunId: string,
  kind: 'process' | 'cancel',
): Promise<void> {
  const fail = (): Error =>
    new Error(
      kind === 'process'
        ? 'Invalid payroll process receipt'
        : 'Invalid payroll cancel receipt',
    )
  if (response.status !== 200) throw fail()
  const body: unknown = await response.clone().json()
  if (!isPlainRecord(body)) throw fail()
  const expectedKeys = kind === 'process' ? PROCESS_RECEIPT_KEYS : CANCEL_RECEIPT_KEYS
  const keys = Object.keys(body)
  if (
    keys.length !== expectedKeys.length ||
    expectedKeys.some((key) => !Object.prototype.hasOwnProperty.call(body, key))
  ) {
    throw fail()
  }
  if (
    typeof body.id !== 'string' ||
    !UUID_PATTERN.test(body.id) ||
    body.id.toLowerCase() !== expectedRunId.toLowerCase()
  ) {
    throw fail()
  }
  if (body.status !== (kind === 'process' ? 'completed' : 'cancelled')) throw fail()
  if (
    typeof body.reviewVersion !== 'number' ||
    !Number.isInteger(body.reviewVersion) ||
    body.reviewVersion <= 0
  ) {
    throw fail()
  }
  const countKey = kind === 'process' ? 'submittedSlips' : 'cancelledSlips'
  const count = body[countKey]
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) throw fail()
  if (body.posting !== null && !isPlainRecord(body.posting)) throw fail()
  if (!Array.isArray(body.slipIds)) throw fail()
  for (const slipId of body.slipIds) {
    if (typeof slipId !== 'string' || !UUID_PATTERN.test(slipId)) throw fail()
  }
}

/**
 * Validate a salon payroll process receipt.
 */
export async function assertProcessReceipt(
  response: NextResponse,
  expectedRunId: string,
): Promise<void> {
  await assertPayrollMutationReceipt(response, expectedRunId, 'process')
}

/**
 * Validate a salon payroll cancel receipt.
 */
export async function assertCancelReceipt(
  response: NextResponse,
  expectedRunId: string,
): Promise<void> {
  await assertPayrollMutationReceipt(response, expectedRunId, 'cancel')
}

/** What a salon individual slip creation answers with, besides the response itself. */
export interface SalonSlipCreateResult {
  response: NextResponse
  /** True when the answer is the stored replay of an earlier creation. */
  replayed: boolean
  /** The id of the created salary slip, from the receipt, or null. */
  slipId: string | null
  /** The id of the one-member payroll run, from the receipt, or null. */
  payrollRunId: string | null
}

export type SalonSlipCreateHandler = (ctx: {
  tx: TenantDb
  tenantId: string
  actorId: string
  audit: (details: { entityId: string; version: number; reason: string }) => Promise<void>
}) => Promise<NextResponse>

/**
 * Run one salon individual slip creation under an idempotency key, inside the caller's
 * transaction.
 *
 * The key is reserved under the `payroll.slip.create` scope — distinct from
 * `payroll.create` and `payroll.review`, so a key of one flow can never replay another —
 * with an empty route-resource map and the hash of the validated payload. The stored
 * resource of the key is the id of the slip (`runIdempotentWrite` stores the top-level
 * `id` of the receipt). A replay re-authorizes the actor against the stored slip before
 * the receipt is released: a lost permission, an inactive user or a revoked membership
 * answer 403 without a single byte of the stored receipt. A fresh write must call the
 * audit exactly once on the run it created and answer the exact creation receipt, or
 * the whole transaction — run, slip, components, numbering, audit and reservation —
 * rolls back.
 */
export async function runSalonSlipCreateInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  payload: Record<string, unknown>,
  handler: SalonSlipCreateHandler,
): Promise<SalonSlipCreateResult> {
  const tenantId = session.user.tenantId
  const reservation = {
    tenantId,
    scope: 'payroll.slip.create',
    key,
    userId: actor.id,
    membershipId: actor.membershipId,
    membershipActive: true,
    routeResources: {},
    requestHash: hashRequest('payroll.slip.create', {}, payload),
  }

  let auditedEntityId: string | null = null
  let authorizedResourceId: string | null = null
  let authorizedPayrollRunId: string | null = null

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
          throw new Error('Duplicate payroll slip create audit')
        }
        await tx.insert(activityLogs).values({
          tenantId,
          userId: actor.id,
          action: 'create',
          entityType: 'payroll_run',
          entityId: details.entityId,
          metadata: {
            operation: 'payroll.slip.create',
            version: details.version,
            reason: details.reason,
          },
        })
        auditedEntityId = details.entityId
        auditDone = true
      }

      return runWithFinalAuthorityCheck(
        tx,
        session,
        actor,
        () => handler({ tx, tenantId, actorId: actor.id, audit }),
        () => {
          if (auditCalls !== 1 || !auditDone) {
            throw new Error('Payroll slip create success requires one completed audit')
          }
        },
      )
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
        const [storedSlip] = await tx
          .select({ id: salarySlips.id, payrollRunId: salarySlips.payrollRunId })
          .from(salarySlips)
          .where(
            and(
              eq(salarySlips.tenantId, tenantId),
              eq(salarySlips.id, evidence.resourceId),
            ),
          )
          .limit(1)
        if (!storedSlip) {
          return notFound()
        }
        await freshAuthority(tx, session, actor)
        authorizedResourceId = evidence.resourceId
        authorizedPayrollRunId = storedSlip.payrollRunId
        return null
      },
    },
  )

  const replayed = response.headers.get('Idempotent-Replay') === 'true'
  if (!response.ok) {
    throw new AbortWrite(withPrivateNoStore(response))
  }
  await assertSlipCreateReceipt(response)

  let slipId: string | null = null
  let payrollRunId: string | null = null
  const body: unknown = await response.clone().json()
  if (isPlainRecord(body)) {
    if (typeof body.id === 'string' && body.id.length > 0) {
      slipId = body.id
    }
    if (typeof body.payrollRunId === 'string' && body.payrollRunId.length > 0) {
      payrollRunId = body.payrollRunId
    }
  }
  if (!replayed && auditedEntityId !== payrollRunId) {
    throw new Error('Payroll slip create audit entityId mismatch')
  }
  if (replayed && (slipId !== authorizedResourceId || payrollRunId !== authorizedPayrollRunId)) {
    throw new Error('Invalid salon slip create receipt')
  }
  return { response: withPrivateNoStore(response), replayed, slipId, payrollRunId }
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
      await lockLegacyCommissionCutover(tx, tenantId)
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

/** The ids broadcast after a salon payroll mutation commits — never salaries. */
export interface PostCommit {
  runId: string
  slipIds: string[]
  advanceIds: string[]
  glTouched: boolean
}

/** What a salon payroll run or slip mutation answers with. */
export interface SalonPayrollMutationResult {
  response: NextResponse
  replayed: boolean
  postCommit?: PostCommit
}

/**
 * Run one salon payroll run mutation (process or cancel) under an idempotency
 * key inside the caller's transaction.
 *
 * The caller has already taken the payroll period barrier and the legacy
 * cutover advisory lock and established fresh authority. This reserves the key
 * under the operation scope, locks the run and all its slips FOR UPDATE in
 * identifier order, and wraps the handler in the final authority check. A
 * refusal or non-2xx response aborts the transaction so the reservation and
 * every effect roll back together.
 */
export async function runSalonPayrollRunMutationInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  command: {
    operation: 'payroll.process' | 'payroll.cancel'
    resourceId: string
    payload: Record<string, unknown>
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    actor: Identity
    audit: (details: { version: number; reason: string }) => Promise<void>
  }) => Promise<{ response: NextResponse; postCommit?: PostCommit }>,
): Promise<SalonPayrollMutationResult> {
  const tenantId = session.user.tenantId
  const resourceId = command.resourceId.toLowerCase()
  const routeResources = { id: resourceId }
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

  let handlerPostCommit: PostCommit | undefined
  const response = await runIdempotentWrite(
    tx,
    reservation,
    async () => {
      const [run] = await tx
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, resourceId)))
        .for('update')
      if (!run) {
        await freshAuthority(tx, session, actor)
        return notFound()
      }

      await tx
        .select({ id: salarySlips.id })
        .from(salarySlips)
        .where(and(
          eq(salarySlips.tenantId, tenantId),
          eq(salarySlips.payrollRunId, resourceId),
        ))
        .orderBy(asc(salarySlips.id))
        .for('update')
      await freshAuthority(tx, session, actor)

      let auditCalls = 0
      let auditDone = false
      const audit = async (details: {
        version: number
        reason: string
      }): Promise<void> => {
        auditCalls += 1
        if (auditCalls !== 1) {
          throw new Error('Duplicate payroll mutation audit')
        }
        await tx.insert(activityLogs).values({
          tenantId,
          userId: actor.id,
          action: 'update',
          entityType: 'payroll_run',
          entityId: resourceId,
          metadata: {
            operation: command.operation,
            version: details.version,
            reason: details.reason,
          },
        })
        auditDone = true
      }

      return runWithFinalAuthorityCheck(
        tx,
        session,
        actor,
        async () => {
          const handled = await handler({
            tx,
            tenantId,
            actorId: actor.id,
            actor,
            audit,
          })
          handlerPostCommit = handled.postCommit
          return handled.response
        },
        () => {
          if (auditCalls !== 1 || !auditDone) {
            throw new Error('Payroll mutation success requires one completed audit')
          }
        },
      )
    },
    {
      scope,
      resourceIdFromBody: () => resourceId,
      authorizeReplay: async (
        evidence: ReplayKeyEvidence,
      ): Promise<NextResponse | null> => {
        const storedId = evidence.resourceId
        const storedResources = evidence.routeResources
        if (
          evidence.branchId !== null ||
          storedId === null ||
          storedId !== resourceId ||
          !isPlainRecord(storedResources) ||
          storedResources['id'] !== storedId
        ) {
          return forbidden()
        }
        const [storedRun] = await tx
          .select({ id: payrollRuns.id })
          .from(payrollRuns)
          .where(and(
            eq(payrollRuns.tenantId, tenantId),
            eq(payrollRuns.id, storedId),
          ))
          .limit(1)
        if (!storedRun) return notFound()
        await freshAuthority(tx, session, actor)
        return null
      },
    },
  )

  if (!response.ok) {
    throw new AbortWrite(response)
  }
  if (command.operation === 'payroll.process') {
    await assertProcessReceipt(response, resourceId)
  } else {
    await assertCancelReceipt(response, resourceId)
  }
  const replayed = response.headers.get('Idempotent-Replay') === 'true'
  return {
    response: withPrivateNoStore(response),
    replayed,
    postCommit: !replayed && response.ok ? handlerPostCommit : undefined,
  }
}

/**
 * Run one salon payroll run mutation (process or cancel) under an idempotency
 * key: the period barrier and cutover advisory lock first, the run and all its
 * slips locked FOR UPDATE in identifier order, and the handler wrapped in the
 * final authority check. A refusal or non-2xx response aborts the transaction
 * so the reservation and every effect roll back together.
 */
export async function runSalonPayrollRunMutation(
  session: TenantSessionContext,
  request: Request,
  command: {
    operation: 'payroll.process' | 'payroll.cancel'
    resourceId: string
    payload: Record<string, unknown>
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    actor: Identity
    audit: (details: { version: number; reason: string }) => Promise<void>
  }) => Promise<{ response: NextResponse; postCommit?: PostCommit }>,
): Promise<SalonPayrollMutationResult> {
  const parsed = parseIdempotencyKey(request)
  if ('error' in parsed) {
    return { response: withPrivateNoStore(parsed.error), replayed: false }
  }
  if (parsed.key === null) {
    return {
      response: withPrivateNoStore(badRequest('Idempotency-Key header is required')),
      replayed: false,
    }
  }
  if (!z.uuid().safeParse(command.resourceId).success) {
    return { response: withPrivateNoStore(badRequest('Invalid payroll run id')), replayed: false }
  }
  const resourceId = command.resourceId.toLowerCase()
  const key = parsed.key

  try {
    return await withTenantTransaction(session, async (tx) => {
      const tenantId = session.user.tenantId
      await lockPayrollPeriods(tx, tenantId)
      await lockLegacyCommissionCutover(tx, tenantId)
      const { actor, scope } = await freshAuthority(tx, session)
      return runSalonPayrollRunMutationInTx(
        tx,
        session,
        scope,
        actor,
        key,
        { ...command, resourceId },
        handler,
      )
    })
  } catch (error) {
    if (error instanceof AbortWrite) {
      return { response: withPrivateNoStore(error.response), replayed: false }
    }
    if (error instanceof BranchScopeError) {
      return { response: withPrivateNoStore(forbidden()), replayed: false }
    }
    throw error
  }
}

/**
 * Run one salon single-member salary slip mutation (submit or cancel) under
 * the same idempotency envelope and lock order as a run mutation, inside the
 * caller's transaction.
 *
 * The target slip is read WITHOUT a lock first to learn its run; the run row
 * is locked BEFORE the slips of the run so this path never takes the salary
 * slip lock ahead of payroll_runs. A run with more than one slip answers 409
 * USE_PAYROLL_RUN.
 */
export async function runSalonSlipMutationInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  command: {
    operation: 'payroll.slip.submit' | 'payroll.slip.cancel'
    slipId: string
    payload: Record<string, unknown>
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    actor: Identity
    runId: string
    slipId: string
    audit: (details: { version: number; reason: string }) => Promise<void>
  }) => Promise<{ response: NextResponse; postCommit?: PostCommit }>,
): Promise<SalonPayrollMutationResult> {
  const tenantId = session.user.tenantId
  const slipId = command.slipId.toLowerCase()
  const routeResources = { id: slipId }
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

  let handlerPostCommit: PostCommit | undefined
  let handlerRunId: string | null = null
  let replayRunId: string | null = null
  const response = await runIdempotentWrite(
    tx,
    reservation,
    async () => {
      // Unlocked read of the target slip: never take salary_slips ahead of payroll_runs.
      const [unlockedSlip] = await tx
        .select({
          id: salarySlips.id,
          payrollRunId: salarySlips.payrollRunId,
          evidence: salarySlips.evidence,
        })
        .from(salarySlips)
        .where(and(
          eq(salarySlips.tenantId, tenantId),
          eq(salarySlips.id, slipId),
        ))
        .limit(1)
      if (!unlockedSlip) {
        await freshAuthority(tx, session, actor)
        return notFound()
      }
      if (unlockedSlip.evidence === null || unlockedSlip.payrollRunId === null) {
        await freshAuthority(tx, session, actor)
        return NextResponse.json(
          {
            error: 'Salon salary slips require the salon payroll workflow',
            code: 'SALON_PAYROLL_WORKFLOW_REQUIRED',
          },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }

      const runId = unlockedSlip.payrollRunId
      handlerRunId = runId
      const [run] = await tx
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(and(
          eq(payrollRuns.tenantId, tenantId),
          eq(payrollRuns.id, runId),
        ))
        .for('update')
      if (!run) {
        await freshAuthority(tx, session, actor)
        return notFound()
      }

      const lockedSlips = await tx
        .select({ id: salarySlips.id })
        .from(salarySlips)
        .where(and(
          eq(salarySlips.tenantId, tenantId),
          eq(salarySlips.payrollRunId, runId),
        ))
        .orderBy(asc(salarySlips.id))
        .for('update')

      if (lockedSlips.length > 1) {
        await freshAuthority(tx, session, actor)
        return NextResponse.json(
          {
            error: 'Use the payroll run workflow for a multi-member run',
            code: 'USE_PAYROLL_RUN',
          },
          { status: 409 },
        )
      }
      if (lockedSlips.length !== 1 || lockedSlips[0].id !== slipId) {
        await freshAuthority(tx, session, actor)
        return NextResponse.json(
          { error: 'Payroll review changed; refresh and retry', code: 'PAYROLL_REVIEW_CHANGED' },
          { status: 409 },
        )
      }
      await freshAuthority(tx, session, actor)

      let auditCalls = 0
      let auditDone = false
      const audit = async (details: {
        version: number
        reason: string
      }): Promise<void> => {
        auditCalls += 1
        if (auditCalls !== 1) {
          throw new Error('Duplicate payroll mutation audit')
        }
        await tx.insert(activityLogs).values({
          tenantId,
          userId: actor.id,
          action: 'update',
          entityType: 'payroll_run',
          entityId: runId,
          metadata: {
            operation: command.operation,
            slipId,
            version: details.version,
            reason: details.reason,
          },
        })
        auditDone = true
      }

      return runWithFinalAuthorityCheck(
        tx,
        session,
        actor,
        async () => {
          const handled = await handler({
            tx,
            tenantId,
            actorId: actor.id,
            actor,
            runId,
            slipId,
            audit,
          })
          handlerPostCommit = handled.postCommit
          return handled.response
        },
        () => {
          if (auditCalls !== 1 || !auditDone) {
            throw new Error('Payroll mutation success requires one completed audit')
          }
        },
      )
    },
    {
      scope,
      resourceIdFromBody: () => slipId,
      authorizeReplay: async (
        evidence: ReplayKeyEvidence,
      ): Promise<NextResponse | null> => {
        const storedId = evidence.resourceId
        const storedResources = evidence.routeResources
        if (
          evidence.branchId !== null ||
          storedId === null ||
          storedId !== slipId ||
          !isPlainRecord(storedResources) ||
          storedResources['id'] !== storedId
        ) {
          return forbidden()
        }
        const [storedSlip] = await tx
          .select({ id: salarySlips.id, payrollRunId: salarySlips.payrollRunId })
          .from(salarySlips)
          .where(and(
            eq(salarySlips.tenantId, tenantId),
            eq(salarySlips.id, storedId),
          ))
          .limit(1)
        if (!storedSlip) return notFound()
        await freshAuthority(tx, session, actor)
        replayRunId = storedSlip.payrollRunId
        return null
      },
    },
  )

  if (!response.ok) {
    throw new AbortWrite(response)
  }
  const replayed = response.headers.get('Idempotent-Replay') === 'true'
  const expectedRunId = replayed ? replayRunId : handlerRunId
  if (expectedRunId === null) {
    throw new Error(
      command.operation === 'payroll.slip.submit'
        ? 'Invalid payroll process receipt'
        : 'Invalid payroll cancel receipt',
    )
  }
  if (command.operation === 'payroll.slip.submit') {
    await assertProcessReceipt(response, expectedRunId)
  } else {
    await assertCancelReceipt(response, expectedRunId)
  }
  return {
    response: withPrivateNoStore(response),
    replayed,
    postCommit: !replayed && response.ok ? handlerPostCommit : undefined,
  }
}

/**
 * Run one salon single-member salary slip mutation (submit or cancel) under
 * the same idempotency envelope and lock order as a run mutation.
 *
 * The target slip is read WITHOUT a lock first to learn its run; the run row
 * is locked BEFORE the slips of the run so this path never takes the salary
 * slip lock ahead of payroll_runs. A run with more than one slip answers 409
 * USE_PAYROLL_RUN.
 */
export async function runSalonSlipMutation(
  session: TenantSessionContext,
  request: Request,
  command: {
    operation: 'payroll.slip.submit' | 'payroll.slip.cancel'
    slipId: string
    payload: Record<string, unknown>
  },
  handler: (ctx: {
    tx: TenantDb
    tenantId: string
    actorId: string
    actor: Identity
    runId: string
    slipId: string
    audit: (details: { version: number; reason: string }) => Promise<void>
  }) => Promise<{ response: NextResponse; postCommit?: PostCommit }>,
): Promise<SalonPayrollMutationResult> {
  const parsed = parseIdempotencyKey(request)
  if ('error' in parsed) {
    return { response: withPrivateNoStore(parsed.error), replayed: false }
  }
  if (parsed.key === null) {
    return {
      response: withPrivateNoStore(badRequest('Idempotency-Key header is required')),
      replayed: false,
    }
  }
  if (!z.uuid().safeParse(command.slipId).success) {
    return { response: withPrivateNoStore(badRequest('Invalid salary slip id')), replayed: false }
  }
  const slipId = command.slipId.toLowerCase()
  const key = parsed.key

  try {
    return await withTenantTransaction(session, async (tx) => {
      const tenantId = session.user.tenantId
      await lockPayrollPeriods(tx, tenantId)
      await lockLegacyCommissionCutover(tx, tenantId)
      const { actor, scope } = await freshAuthority(tx, session)
      return runSalonSlipMutationInTx(
        tx,
        session,
        scope,
        actor,
        key,
        { ...command, slipId },
        handler,
      )
    })
  } catch (error) {
    if (error instanceof AbortWrite) {
      return { response: withPrivateNoStore(error.response), replayed: false }
    }
    if (error instanceof BranchScopeError) {
      return { response: withPrivateNoStore(forbidden()), replayed: false }
    }
    throw error
  }
}
