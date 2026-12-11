// The live rules of the automatic salon commission (station 4.5, section 1.2).
//
// Everything here takes the transaction of the caller: the sale route owns the
// transaction, the posting writer and the administration of the rules run
// inside it, and the two never open a connection of their own.
//
// Three rules live in this module.
//
// 1. One lock namespace. Every writer that reads a mutable rule or a calendar
//    takes the shared side of the tenant rule lock first; every writer that
//    changes a rule takes the exclusive side before its own row locks. The
//    order is always lock, rows, clock: a writer never samples the time before
//    it holds what it waits for.
// 2. One clock. The instant of an operation is a separate `clock_timestamp()`
//    statement issued after the locks, never `now()`, `CURRENT_DATE`,
//    `CURRENT_TIMESTAMP`, `transaction_timestamp()` or a value evaluated in the
//    statement that waited: the transaction clock of PostgreSQL still reads
//    yesterday after a wait that crossed midnight.
// 3. The live eligibility (decision I1). A version or an override is eligible
//    when its effective date is on or before the business date of the earning
//    branch, `wholePeriod` included; the newest creation then the greatest
//    number wins. The generic selector of station 4.4 keeps its own semantics.

import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { commissionPlanVersions, commissionServiceOverrides } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { parseMoney } from '@/lib/commissions/engine'
import type {
  CommissionPlan,
  CommissionPlanVersion,
  ServiceCommissionRule,
} from '@/lib/commissions/engine'
import { resolveCommissionableLines, toEngineCommissionPlan } from '@/lib/commissions/engine/plan-wire'
import type { CommissionableLines, CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'

/**
 * The first key of every salon rule lock.
 *
 * The lock is the two key form of the transaction scoped advisory lock: the
 * namespace separates the salon rules from every other advisory lock of the
 * database, and the second key is the first half of the tenant id, so two
 * companies never wait for each other. Two companies that happen to share
 * those eight hexadecimal digits only serialize more than they need to: the
 * lock protects a decision, it never decides one.
 */
export const SALON_RULE_LOCK_NAMESPACE = 45

/** The side of the tenant rule lock a writer takes. */
export type SalonRuleLockMode = 'shared' | 'exclusive'

/**
 * Takes the tenant rule lock for the rest of the transaction.
 *
 * Posting takes the shared side before it reads a rule; the administration of
 * the rules takes the exclusive side before it touches a head, a staff row or
 * a rule row. A writer never takes a rule lock while it holds a period lock.
 *
 * @param tx The transaction of the caller
 * @param tenantId The company whose rules are read or written
 * @param mode The side of the lock
 */
export async function acquireSalonRuleLock(
  tx: TenantDb,
  tenantId: string,
  mode: SalonRuleLockMode,
): Promise<void> {
  if (mode === 'shared') {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock_shared(${SALON_RULE_LOCK_NAMESPACE}::int,
        (('x' || substr(${tenantId}::uuid::text, 1, 8))::bit(32)::int))`,
    )
    return
  }
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${SALON_RULE_LOCK_NAMESPACE}::int,
      (('x' || substr(${tenantId}::uuid::text, 1, 8))::bit(32)::int))`,
  )
}

/**
 * The source of the instant of an operation; the default one is the database
 * clock, sampled in a statement of its own.
 */
export type OperationClockSource = (tx: TenantDb) => Promise<string>

let operationClockSource: OperationClockSource | null = null

/**
 * Replaces the source of the instant of an operation (tests only).
 *
 * A repository test runs on one embedded session and cannot make a second
 * session hold a lock across midnight, so the wait is simulated by the clock
 * the writer samples after it took its locks. The seam is not reachable from
 * a request: no route and no API passes an instant, and the guard of the
 * database refuses a caller that tries to move its own clock.
 *
 * @param source The source to use, or null to go back to the database clock
 */
export function __setOperationClockSourceForTests(source: OperationClockSource | null): void {
  operationClockSource = source
}

/**
 * Samples the instant of the operation, once, after the locks are held.
 *
 * The statement is separate on purpose: a value evaluated inside the statement
 * that waited for a lock is evaluated before the wait.
 *
 * @param tx The transaction of the caller
 * @returns The instant as the text of a timestamptz, at the precision of the database
 */
export async function sampleOperationClock(tx: TenantDb): Promise<string> {
  if (operationClockSource !== null) return operationClockSource(tx)
  const result = await tx.execute(sql`SELECT clock_timestamp()::text AS instant`)
  return (result.rows[0] as { instant: string }).instant
}

/** The version of a plan the live cutoff selected for one employee. */
export interface SelectedPlanVersion {
  readonly id: string
  readonly employeeId: string
  readonly version: number
  readonly effectiveFrom: string
  readonly wholePeriod: boolean
  readonly createdAt: string
  /** The lines the frozen body pays a commission on (decision A). */
  readonly scope: CommissionableLines
  /** The frozen body in the shape of the engine. */
  readonly engineVersion: CommissionPlanVersion
}

/**
 * Selects the eligible version of an employee at a business date (decision I1).
 *
 * A version is eligible when its effective date is on or before the business
 * date, `wholePeriod` included: the flag of station 4.4 does not reach back
 * here. The newest creation wins, then the greatest number, and the ranking
 * is done by the database so the precision of the creation time is kept.
 *
 * @param tx The transaction of the caller
 * @param request The company, the employee and the business date of the earning branch
 * @returns The selected version, or null when no version is eligible
 */
export async function selectLivePlanVersion(
  tx: TenantDb,
  request: { readonly tenantId: string; readonly userId: string; readonly businessDate: string },
): Promise<SelectedPlanVersion | null> {
  const rows = await tx
    .select({
      id: commissionPlanVersions.id,
      userId: commissionPlanVersions.userId,
      version: commissionPlanVersions.version,
      effectiveFrom: sql<string>`${commissionPlanVersions.effectiveFrom}::text`,
      wholePeriod: commissionPlanVersions.wholePeriod,
      plan: commissionPlanVersions.plan,
      createdAt: sql<string>`${commissionPlanVersions.createdAt}::text`,
    })
    .from(commissionPlanVersions)
    .where(
      and(
        eq(commissionPlanVersions.tenantId, request.tenantId),
        eq(commissionPlanVersions.userId, request.userId),
        sql`${commissionPlanVersions.effectiveFrom} <= ${request.businessDate}::date`,
      ),
    )
    .orderBy(desc(commissionPlanVersions.createdAt), desc(commissionPlanVersions.version))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  const body = row.plan as CommissionPlanWire
  const scope = resolveCommissionableLines(body)
  if (scope === null) {
    throw new Error(
      'The frozen body of a commission version carries a scope that is not one of the three values',
    )
  }

  return {
    id: row.id,
    employeeId: row.userId,
    version: row.version,
    effectiveFrom: row.effectiveFrom,
    wholePeriod: row.wholePeriod,
    createdAt: row.createdAt,
    scope,
    engineVersion: {
      ...(toEngineCommissionPlan(body) as CommissionPlan),
      employeeId: row.userId,
      effectiveFrom: row.effectiveFrom,
      wholePeriod: row.wholePeriod,
      createdAt: BigInt(Date.parse(row.createdAt) * 1000),
      version: BigInt(row.version),
    },
  }
}

/** The override of a service the live cutoff selected for one employee. */
export interface SelectedServiceOverride {
  readonly id: string
  readonly serviceId: string
  readonly effectiveFrom: string
  readonly createdAt: string
  readonly rule: ServiceCommissionRule
}

function toRule(row: {
  ruleKind: string
  rulePctBps: number | null
  ruleFixedAmount: string | null
}): ServiceCommissionRule {
  if (row.ruleKind === 'FOLLOW_PLAN') return { kind: 'FOLLOW_PLAN' }
  if (row.ruleKind === 'ZERO') return { kind: 'ZERO' }
  if (row.ruleKind === 'PCT') {
    if (row.rulePctBps === null) throw new Error('A PCT override without a percentage')
    return { kind: 'PCT', value: BigInt(row.rulePctBps) }
  }
  if (row.ruleKind === 'FIXED') {
    if (row.ruleFixedAmount === null) throw new Error('A FIXED override without an amount')
    return { kind: 'FIXED', value: parseMoney(row.ruleFixedAmount) }
  }
  throw new Error('An override with an unknown rule kind: ' + row.ruleKind)
}

/**
 * Selects the eligible override of a service for an employee at a business date.
 *
 * The cutoff is the same as the one of the versions; the newest creation wins,
 * then the greatest identity.
 *
 * @param tx The transaction of the caller
 * @param request The company, the employee, the service and the business date
 * @returns The selected override, or null when no override is eligible
 */
export async function selectLiveServiceOverride(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly userId: string
    readonly serviceId: string
    readonly businessDate: string
  },
): Promise<SelectedServiceOverride | null> {
  const rows = await tx
    .select({
      id: commissionServiceOverrides.id,
      serviceId: commissionServiceOverrides.serviceId,
      ruleKind: commissionServiceOverrides.ruleKind,
      rulePctBps: commissionServiceOverrides.rulePctBps,
      ruleFixedAmount: commissionServiceOverrides.ruleFixedAmount,
      effectiveFrom: sql<string>`${commissionServiceOverrides.effectiveFrom}::text`,
      createdAt: sql<string>`${commissionServiceOverrides.createdAt}::text`,
    })
    .from(commissionServiceOverrides)
    .where(
      and(
        eq(commissionServiceOverrides.tenantId, request.tenantId),
        eq(commissionServiceOverrides.userId, request.userId),
        eq(commissionServiceOverrides.serviceId, request.serviceId),
        sql`${commissionServiceOverrides.effectiveFrom} <= ${request.businessDate}::date`,
      ),
    )
    .orderBy(desc(commissionServiceOverrides.createdAt), desc(commissionServiceOverrides.id))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null
  return {
    id: row.id,
    serviceId: row.serviceId,
    effectiveFrom: row.effectiveFrom,
    createdAt: row.createdAt,
    rule: toRule(row),
  }
}

/**
 * Pins every selected rule until the end of the transaction.
 *
 * The rows are pinned in a fixed order (the versions first, then the
 * overrides, each by identity), so two postings that pin the same rules take
 // them in the same order. The lock is FOR SHARE: it stops a non key edit of
 * a selected row and it never waits for the foreign key check of the ledger,
 * which takes a KEY SHARE on the same row.
 *
 * @param tx The transaction of the caller
 * @param request The company and the identities that were selected
 */
export async function pinSelectedRules(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly versionIds: readonly string[]
    readonly overrideIds: readonly string[]
  },
): Promise<void> {
  const versionIds = Array.from(new Set(request.versionIds)).sort()
  if (versionIds.length > 0) {
    await tx
      .select({ id: commissionPlanVersions.id })
      .from(commissionPlanVersions)
      .where(
        and(
          eq(commissionPlanVersions.tenantId, request.tenantId),
          inArray(commissionPlanVersions.id, versionIds),
        ),
      )
      .orderBy(commissionPlanVersions.id)
      .for('share')
  }

  const overrideIds = Array.from(new Set(request.overrideIds)).sort()
  if (overrideIds.length > 0) {
    await tx
      .select({ id: commissionServiceOverrides.id })
      .from(commissionServiceOverrides)
      .where(
        and(
          eq(commissionServiceOverrides.tenantId, request.tenantId),
          inArray(commissionServiceOverrides.id, overrideIds),
        ),
      )
      .orderBy(commissionServiceOverrides.id)
      .for('share')
  }
}

/**
 * Tells whether a rule is in effect at an instant (section 1.2, item 6).
 *
 * A rule is in effect when its effective date is on or before the local date
 * of the instant in ANY salon branch of the company, the branch zone falling
 // back to the zone of the company; a company without a salon branch uses the
 * date of the company. The decision is the one of the database function, so
 * the application and the trigger never disagree.
 *
 * @param tx The transaction of the caller
 * @param request The company, the effective date of the rule and the instant of the guard
 * @returns True when the rule may no longer be changed
 */
export async function isSalonRuleInEffectAt(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly effectiveFrom: string
    readonly guardInstant: string
  },
): Promise<boolean> {
  const result = await tx.execute(
    sql`SELECT public.pospay_salon_rule_in_effect(${request.tenantId}::uuid,
      ${request.effectiveFrom}::date, ${request.guardInstant}::timestamptz) AS in_effect`,
  )
  return (result.rows[0] as { in_effect: boolean }).in_effect
}

/** What the guarded delete of an override did. */
export type GuardedOverrideDelete = 'deleted' | 'not_found' | 'in_effect'

/**
 * Deletes an override that is not in effect yet, under the post-lock guard.
 *
 * The order is the one of section 1.2: the exclusive rule lock, the row lock,
 * then one sample of the clock, then the decision. A delete that waited for
 // its locks across midnight sees the date of the instant it was granted.
 *
 * @param tx The transaction of the caller
 * @param request The company and the override
 * @returns What happened: the row is gone, it does not exist, or it is in effect
 */
export async function deleteFutureServiceOverride(
  tx: TenantDb,
  request: { readonly tenantId: string; readonly overrideId: string },
): Promise<GuardedOverrideDelete> {
  await acquireSalonRuleLock(tx, request.tenantId, 'exclusive')

  const rows = await tx
    .select({
      id: commissionServiceOverrides.id,
      effectiveFrom: sql<string>`${commissionServiceOverrides.effectiveFrom}::text`,
    })
    .from(commissionServiceOverrides)
    .where(
      and(
        eq(commissionServiceOverrides.tenantId, request.tenantId),
        eq(commissionServiceOverrides.id, request.overrideId),
      ),
    )
    .for('no key update')

  const row = rows[0]
  if (row === undefined) return 'not_found'

  const guardInstant = await sampleOperationClock(tx)
  const inEffect = await isSalonRuleInEffectAt(tx, {
    tenantId: request.tenantId,
    effectiveFrom: row.effectiveFrom,
    guardInstant,
  })
  if (inEffect) return 'in_effect'

  await tx
    .delete(commissionServiceOverrides)
    .where(
      and(
        eq(commissionServiceOverrides.tenantId, request.tenantId),
        eq(commissionServiceOverrides.id, request.overrideId),
      ),
    )
  return 'deleted'
}
