// The reusable policy service of the customer display (station 5.5, T025/T030).
//
// The caller is trusted: it supplies a tenant-scoped db, the tenant id and the
// authenticated actor id, and settles staff permission and branch scope first
// (plan §7). Identity never comes from the request payload. Refusals follow
// spec §6 with the precedence of §6.1 — scope (404) before eligibility before
// configuration — and a refused save writes nothing, including its activity
// row, because everything runs in the transaction the caller owns.

import { and, eq } from 'drizzle-orm'
import { activities, branches, restaurantCustomerDisplayPolicies as policies } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { KitchenOutput } from '@/lib/print/output-mode'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { updateDisplayPolicy, validationRefusal } from '@/lib/validation/schemas/customer-display'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { StaffDisplayPolicy, UpdateDisplayPolicy } from './contracts'

/** The kitchen outputs that can drive a customer display; `cashier` cannot (FR-004). */
const eligibleKitchenOutputs: readonly KitchenOutput[] = ['kds', 'cashier_kds', 'kitchen_pc']

/** The stable refusal codes of this service; each is a member of `staffRefusal` in ./contracts. */
export type DisplayPolicyCode =
  | 'CUSTOMER_DISPLAY_INELIGIBLE'
  | 'CUSTOMER_DISPLAY_BRANCH_REQUIRED'
  | 'CUSTOMER_DISPLAY_INVALID_TYPES'
  | 'CUSTOMER_DISPLAY_INVALID_REQUEST'
  | 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'
  | 'ROW_NOT_FOUND'
  | 'CUSTOMER_DISPLAY_KDS_REQUIRED'
  | 'CUSTOMER_DISPLAY_BRANCH_INACTIVE'
  | 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED'

/**
 * A refusal shaped exactly like a member of the `staffRefusal` union (spec §6):
 * a route answers it as it stands, and internals never leak past the neutral
 * message because the code carries the whole meaning the client may see.
 */
export class DisplayPolicyError extends Error {
  readonly status: 400 | 404 | 409
  readonly code: DisplayPolicyCode
  readonly error: DisplayPolicyCode

  constructor(status: 400 | 404 | 409, code: DisplayPolicyCode, message?: string) {
    super(message ?? code)
    this.name = 'DisplayPolicyError'
    this.status = status
    this.code = code
    this.error = code
  }
}

const policyColumns = {
  enabled: policies.enabled,
  orderTypes: policies.orderTypes,
  revision: policies.revision,
  authorizationGeneration: policies.authorizationGeneration,
  updatedAt: policies.updatedAt,
}

type SavedPolicy = {
  enabled: boolean
  orderTypes: RestaurantOrderType[]
  revision: number
  authorizationGeneration: number
  updatedAt: Date
}

type BranchEligibility = {
  isActive: boolean
  kitchenOutput: KitchenOutput
  businessType: string
  activityActive: boolean
}

/** The policy of an unconfigured branch (plan §6.2): virtual — a read never inserts it. */
function virtualPolicy(branchId: string): StaffDisplayPolicy {
  return { branchId, enabled: false, orderTypes: ['takeaway'], revision: 0 }
}

/**
 * The eligibility an enabling save must pass (spec §3.1, FR-001, FR-004). A
 * branch that turned ineligible stays switchable OFF: publication is refused at
 * every authorization read anyway, and refusing the disable would strand the
 * setting with no way to clean it up.
 */
function refuseIneligibleBranch(branch: BranchEligibility): void {
  if (!branch.isActive || !branch.activityActive) {
    throw new DisplayPolicyError(409, 'CUSTOMER_DISPLAY_BRANCH_INACTIVE')
  }
  if (branch.businessType !== 'restaurant') {
    throw new DisplayPolicyError(400, 'CUSTOMER_DISPLAY_INELIGIBLE')
  }
  if (!eligibleKitchenOutputs.includes(branch.kitchenOutput)) {
    throw new DisplayPolicyError(409, 'CUSTOMER_DISPLAY_KDS_REQUIRED')
  }
}

/**
 * Resolve the branch under the tenant predicate and, for an enabling save, hold
 * it and its activity with FOR SHARE until the save commits (plan §12.3).
 *
 * The share locks make a concurrent deactivation or output change either land
 * before the read — the save then refuses on the fresh values — or wait for the
 * commit, so enablement is never decided on stale eligibility. Branch precedes
 * activity and both precede the policy row, the order of the management steps
 * in §12.3, so no cycle opens with the hierarchy writers: they lock branch and
 * activity rows but never policy rows. A disabling save judges no eligibility
 * and locks no branch row, so an ineligible branch stays switchable off. A
 * branch of another tenant, or one the RLS scope hides, is the same 404 as a
 * missing one (§6.1); the out-of-scope 403 belongs to the caller.
 */
async function resolveBranchForSave(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  enabling: boolean,
): Promise<void> {
  if (!enabling) {
    const [branch] = await db.select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
      .limit(1)
    if (!branch) throw new DisplayPolicyError(404, 'ROW_NOT_FOUND')
    return
  }
  const [branch] = await db.select({
    activityId: branches.activityId,
    isActive: branches.isActive,
    kitchenOutput: branches.kitchenOutput,
  })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
    .for('share')
  if (!branch) throw new DisplayPolicyError(404, 'ROW_NOT_FOUND')
  const [activity] = await db.select({
    businessType: activities.businessType,
    isActive: activities.isActive,
  })
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.id, branch.activityId)))
    .limit(1)
    .for('share')
  if (!activity) throw new DisplayPolicyError(404, 'ROW_NOT_FOUND')
  refuseIneligibleBranch({
    isActive: branch.isActive,
    kitchenOutput: branch.kitchenOutput,
    businessType: activity.businessType,
    activityActive: activity.isActive,
  })
}

/**
 * Read the policy of one branch in the caller's transaction. A missing or
 * invisible branch is 404; an unconfigured branch gets the virtual default
 * without creating a row (plan §6.2). Eligibility is not re-judged on the read —
 * every authorization read rechecks it independently (plan §12.3).
 *
 * @param db       The tenant-scoped db of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param branchId The branch whose policy is read
 * @returns The stored policy, or the virtual disabled default with revision 0
 */
export async function getDisplayPolicy(
  db: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<StaffDisplayPolicy> {
  const [branch] = await db.select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  if (!branch) throw new DisplayPolicyError(404, 'ROW_NOT_FOUND')
  const [row] = await db.select({
    enabled: policies.enabled,
    orderTypes: policies.orderTypes,
    revision: policies.revision,
  })
    .from(policies)
    .where(and(eq(policies.tenantId, tenantId), eq(policies.branchId, branchId)))
    .limit(1)
  return row
    ? { branchId, enabled: row.enabled, orderTypes: row.orderTypes, revision: row.revision }
    : virtualPolicy(branchId)
}

/**
 * Enablement and type selection of one branch, in the caller's transaction
 * (plan §8.1). The payload is re-validated through the shared schema, which
 * canonicalizes the selection into the RESTAURANT_ORDER_TYPES order even when
 * the caller hands over an already-parsed but reordered one; a disabled policy
 * may persist an empty selection, an enabled one may not.
 *
 * Revisions (plan §6.2, re-enforced by cd_policy_guard): an absent row starts
 * at revision 1 with generation 1; every save increments the revision; the
 * generation grows only when a save disables an enabled policy, which is what
 * invalidates the older authorizations. Disabled edits, re-enabling and
 * type-only changes keep the generation.
 *
 * Concurrency (plan §12.3): the policy row is locked FOR UPDATE before the
 * expected revision is judged, so a lost update refuses with
 * CUSTOMER_DISPLAY_CONFIGURATION_CHANGED. A concurrent first creation is
 * arbitrated by the (tenant_id, branch_id) unique key: the loser returns no
 * row, revalidates against a stored revision that is always ≥ 1 while its
 * expectation was 0, and refuses with the same code instead of racing on.
 *
 * The write and its mandatory activity share the caller's transaction (FR-015):
 * an audit failure rolls the policy write back, a refusal logs nothing, and the
 * audit row always carries the authenticated actor.
 *
 * @param db       The tenant-scoped db of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param actorId  The authenticated tenant user that performs the change
 * @param input    The update, whose branchId names the target branch
 * @returns The saved policy with its new revision
 */
export async function saveDisplayPolicy(
  db: TenantDb,
  tenantId: string,
  actorId: string,
  input: UpdateDisplayPolicy,
): Promise<StaffDisplayPolicy> {
  const parsed = updateDisplayPolicy.safeParse(input)
  if (!parsed.success) {
    const refusal = validationRefusal(parsed)
    if (refusal) throw new DisplayPolicyError(refusal.status, refusal.code)
    throw new DisplayPolicyError(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')
  }
  const change = parsed.data

  await resolveBranchForSave(db, tenantId, change.branchId, change.enabled)

  const [current] = await db.select({
    enabled: policies.enabled,
    revision: policies.revision,
    authorizationGeneration: policies.authorizationGeneration,
  })
    .from(policies)
    .where(and(eq(policies.tenantId, tenantId), eq(policies.branchId, change.branchId)))
    .for('update')
  if ((current?.revision ?? 0) !== change.expectedRevision) {
    throw new DisplayPolicyError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  }

  let saved: SavedPolicy | undefined
  if (current) {
    const authorizationGeneration = current.enabled && !change.enabled
      ? current.authorizationGeneration + 1
      : current.authorizationGeneration
    ;[saved] = await db.update(policies).set({
      enabled: change.enabled,
      orderTypes: change.orderTypes,
      revision: current.revision + 1,
      authorizationGeneration,
      updatedBy: actorId,
    })
      .where(and(
        eq(policies.tenantId, tenantId),
        eq(policies.branchId, change.branchId),
        eq(policies.revision, current.revision),
      ))
      .returning(policyColumns)
  } else {
    ;[saved] = await db.insert(policies).values({
      tenantId,
      branchId: change.branchId,
      enabled: change.enabled,
      orderTypes: change.orderTypes,
      revision: 1,
      authorizationGeneration: 1,
      updatedBy: actorId,
    })
      .onConflictDoNothing({ target: [policies.tenantId, policies.branchId] })
      .returning(policyColumns)
  }
  if (!saved) throw new DisplayPolicyError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')

  await logActivityTx(db, {
    tenantId,
    userId: actorId,
    action: change.expectedRevision === 0 ? 'create' : 'update',
    entityType: 'restaurant_customer_display_policy',
    entityId: change.branchId,
    createdAt: saved.updatedAt,
    metadata: {
      previousRevision: change.expectedRevision,
      revision: saved.revision,
      enabled: saved.enabled,
      orderTypes: [...saved.orderTypes],
      authorizationGeneration: saved.authorizationGeneration,
    },
  })

  return { branchId: change.branchId, enabled: saved.enabled, orderTypes: saved.orderTypes, revision: saved.revision }
}
