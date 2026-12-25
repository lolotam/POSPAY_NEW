// The pairing and browser-authorization service of the customer display
// (station 021, T026/T030).
//
// The staff functions are trusted callers: the route has already authenticated
// the person, read their effective `manageRestaurantOrders` fresh and checked
// the branch scope of every affected branch (plan §7.2), and hands over the
// tenant transaction they own. Identity never comes from the payload — every
// query carries the explicit tenant, branch and display predicates, and a
// record of another tenant or branch is the same neutral 404 as a missing one
// (§6.1). Refusals write nothing: the check order below is the §8.1 precedence,
// and the mandatory activity row (FR-015, AC-083) is inserted in the caller's
// transaction through `logActivityTx`, so an audit failure rolls the whole
// management write back and no refusal ever logs.
//
// Pairing material is a one-time, five-minute opportunity sealed with a
// pairing-only purpose; only its SHA-256 verifier is stored (FR-073). The
// browser credential is sealed with the credential purpose and bound to the
// display in the same single UPDATE that consumes the pairing, so two
// browsers redeeming one opportunity resolve to one authorization (AC-082)
// and raw secrets never persist or log. The TTLs are the plan §6.3 operating
// defaults, independent of any order or collection timing.

import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import {
  activities, branches, restaurantCustomerDisplays as displays, restaurantCustomerDisplayPolicies as policies,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireDisplayAppRole, withCustomerDisplayActivation } from '@/lib/db/tenant-context'
import { logActivityTx } from '@/lib/utils/activity-log'
import {
  activateDisplay, displayDevice, registerDisplay, reassignDisplay, validationRefusal,
} from '@/lib/validation/schemas/customer-display'
import {
  createDisplayCredential, displayKitchenOutputs, openDisplayPairingLocator,
  requireDisplayKey, sealDisplayPairingLocator,
} from './authorization'
import type { DisplayPolicyCode } from './policy'
import type { ReassignDisplay, RegisterDisplay, RevokeDisplay, StaffDisplay } from './contracts'

/** The one-time pairing window (plan §6.3). */
export const DISPLAY_PAIRING_TTL_MS = 5 * 60 * 1000
/** The unattended browser authorization lifetime (plan §6.3). */
export const DISPLAY_CREDENTIAL_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * The result of issuing pairing: the pending display summary for the managing
 * screen, and the activation material — returned once, never persisted (T020).
 */
export type PairingIssued = {
  display: StaffDisplay
  pairing: string
  pairingExpiresAt: Date
}

/**
 * The result of a redeemed pairing: the active display summary and the sealed
 * browser credential, whose SHA-256 digest is the only stored trace (T020).
 */
export type ActivatedDisplay = {
  display: StaffDisplay
  credential: string
  expiresAt: Date
}

/** The stable refusal codes of this service; each is a member of `staffRefusal` in ./contracts. */
export type DisplayPairingCode = DisplayPolicyCode | 'CUSTOMER_DISPLAY_DISABLED'

/**
 * A refusal shaped exactly like a member of the `staffRefusal` union (spec §6):
 * a route answers it as it stands, and internals never leak past the neutral
 * message because the code carries the whole meaning the client may see.
 * `CUSTOMER_DISPLAY_DISABLED` is the code this service adds to the policy set:
 * it is the answer of registration and of any fresh pairing while publication
 * is off (AC-078).
 */
export class DisplayPairingError extends Error {
  readonly status: 400 | 404 | 409
  readonly code: DisplayPairingCode
  readonly error: DisplayPairingCode

  constructor(status: 400 | 404 | 409, code: DisplayPairingCode, message?: string) {
    super(message ?? code)
    this.name = 'DisplayPairingError'
    this.status = status
    this.code = code
    this.error = code
  }
}

function refuseInvalidInput(result: Parameters<typeof validationRefusal>[0]): never {
  const refusal = validationRefusal(result)
  if (refusal) throw new DisplayPairingError(refusal.status, refusal.code)
  throw new DisplayPairingError(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')
}

function parseRegister(input: RegisterDisplay): RegisterDisplay {
  const parsed = registerDisplay.safeParse(input)
  if (!parsed.success) refuseInvalidInput(parsed)
  return parsed.data
}

function parseDevice(input: RevokeDisplay): RevokeDisplay {
  const parsed = displayDevice.safeParse(input)
  if (!parsed.success) refuseInvalidInput(parsed)
  return parsed.data
}

function parseReassign(input: ReassignDisplay): ReassignDisplay {
  const parsed = reassignDisplay.safeParse(input)
  if (!parsed.success) refuseInvalidInput(parsed)
  return parsed.data
}

type LockedPolicy = {
  enabled: boolean
  revision: number
  authorizationGeneration: number
}

/**
 * Hold the branch and its activity with FOR SHARE and refuse an ineligible
 * one (spec §3.1, FR-004). Branch precedes activity and both precede the
 * policy row — the §12.3 order — so no cycle opens with the hierarchy writers
 * or the policy saves. A branch of another tenant, or one the caller's scope
 * hides, is the same 404 as a missing one; the out-of-scope 403 belongs to
 * the caller.
 */
async function lockEligibleBranch(db: TenantDb, tenantId: string, branchId: string): Promise<void> {
  const [branch] = await db.select({
    activityId: branches.activityId,
    isActive: branches.isActive,
    kitchenOutput: branches.kitchenOutput,
  })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
    .for('share')
  if (!branch) throw new DisplayPairingError(404, 'ROW_NOT_FOUND')
  const [activity] = await db.select({
    businessType: activities.businessType,
    isActive: activities.isActive,
  })
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), eq(activities.id, branch.activityId)))
    .limit(1)
    .for('share')
  if (!activity) throw new DisplayPairingError(404, 'ROW_NOT_FOUND')
  if (!branch.isActive || !activity.isActive) throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_BRANCH_INACTIVE')
  if (activity.businessType !== 'restaurant') throw new DisplayPairingError(400, 'CUSTOMER_DISPLAY_INELIGIBLE')
  if (!displayKitchenOutputs.includes(branch.kitchenOutput)) {
    throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_KDS_REQUIRED')
  }
}

/** The policy row locked FOR UPDATE, or null while the branch is unconfigured (§6.2). */
async function lockBranchPolicy(db: TenantDb, tenantId: string, branchId: string): Promise<LockedPolicy | null> {
  const [policy] = await db.select({
    enabled: policies.enabled,
    revision: policies.revision,
    authorizationGeneration: policies.authorizationGeneration,
  })
    .from(policies)
    .where(and(eq(policies.tenantId, tenantId), eq(policies.branchId, branchId)))
    .for('update')
  return policy ?? null
}

/** An absent policy resolves to disabled and publication answers 409 (AC-078). */
function requireEnabledPolicy(policy: LockedPolicy | null): LockedPolicy {
  if (!policy || !policy.enabled) throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_DISABLED')
  return policy
}

type DeviceLock = {
  tenantId: string
  branchId: string
  displayId: string
  expectedDeviceRevision: number
}

type LockedDisplay = {
  id: string
  label: string
}

/**
 * Hold the display row FOR UPDATE under the tenant and branch predicate and
 * refuse a missing one (404), a revoked one or a stale expected device
 * revision (both 409 CONFIGURATION_CHANGED, AC-079). Revocation wins before
 * the revision is judged, so a revoked row can never be revived through a
 * settings toggle (§6.3).
 */
async function lockDisplay(db: TenantDb, device: DeviceLock): Promise<LockedDisplay> {
  const [row] = await db.select({
    id: displays.id,
    label: displays.label,
    revokedAt: displays.revokedAt,
    deviceRevision: displays.deviceRevision,
  })
    .from(displays)
    .where(and(
      eq(displays.tenantId, device.tenantId),
      eq(displays.branchId, device.branchId),
      eq(displays.id, device.displayId),
    ))
    .for('update')
  if (!row) throw new DisplayPairingError(404, 'ROW_NOT_FOUND')
  if (row.revokedAt !== null || row.deviceRevision !== device.expectedDeviceRevision) {
    throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  }
  return { id: row.id, label: row.label }
}

/**
 * Replace whatever material the display holds with one fresh pairing chance:
 * the prior browser credential and pairing die together (§6.3), the device
 * revision advances by exactly one as `cd_device_guard` demands, and the
 * authorization generation follows the locked policy row. The row is located
 * by the branch it still lives on (`fromBranchId`) while `toBranchId` is
 * written in the same statement, so a reassignment moves the branch, pairing,
 * revision and generation atomically — `cd_device_guard` only allows a
 * branch or generation change while a fresh, different pairing digest rides
 * the same update. Returns the state together with the one-time activation
 * material — the only place a plaintext pairing token exists, and it never
 * reaches persistence or the audit.
 */
async function issuePairing(
  db: TenantDb,
  target: {
    tenantId: string
    fromBranchId: string
    toBranchId: string
    displayId: string
    authorizationGeneration: number
  },
  actorId: string,
): Promise<PairingIssued> {
  const { token, digest } = sealDisplayPairingLocator({
    tenantId: target.tenantId,
    branchId: target.toBranchId,
    displayId: target.displayId,
  })
  const [row] = await db.update(displays).set({
    branchId: target.toBranchId,
    credentialDigest: null,
    pairedAt: null,
    expiresAt: null,
    pairingDigest: digest,
    pairingExpiresAt: sql`statement_timestamp() + (${DISPLAY_PAIRING_TTL_MS} * interval '1 millisecond')`,
    deviceRevision: sql`${displays.deviceRevision} + 1`,
    authorizationGeneration: target.authorizationGeneration,
  })
    .where(and(
      eq(displays.tenantId, target.tenantId),
      eq(displays.branchId, target.fromBranchId),
      eq(displays.id, target.displayId),
    ))
    .returning({
      id: displays.id,
      branchId: displays.branchId,
      label: displays.label,
      deviceRevision: displays.deviceRevision,
      pairingExpiresAt: displays.pairingExpiresAt,
      updatedAt: displays.updatedAt,
    })
  // A pairing write without its expiry is a state the statement cannot have
  // produced: refuse inside the caller's transaction, before any audit row
  // or response, instead of answering a Date-less pairing.
  if (!row?.pairingExpiresAt) throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  await logActivityTx(db, {
    tenantId: target.tenantId,
    userId: actorId,
    action: 'update',
    entityType: 'restaurant_customer_display',
    entityId: row.id,
    createdAt: row.updatedAt,
    metadata: {
      branchId: row.branchId,
      label: row.label,
      authorizationGeneration: target.authorizationGeneration,
    },
  })
  return {
    display: {
      id: row.id,
      branchId: row.branchId,
      label: row.label,
      deviceRevision: row.deviceRevision,
      state: 'pending',
    },
    pairing: token,
    pairingExpiresAt: row.pairingExpiresAt,
  }
}

/**
 * Register a display for an eligible branch and issue its first pairing, in
 * the caller's transaction (plan §8.1). Precedence is §6.1's: the branch must
 * exist, be active, belong to a restaurant activity and drive a KDS-capable
 * output; only then must publication be enabled with the expected policy
 * revision in hand (AC-030, AC-031, AC-078, AC-079). The display row starts
 * pending with the policy's authorization generation, so a later disable of
 * the branch also kills it (AC-085).
 *
 * @param db      The tenant-scoped transaction of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param actorId The authenticated tenant user that registers the display
 * @param input   The validated registration, re-checked here
 */
export async function registerCustomerDisplay(
  db: TenantDb,
  tenantId: string,
  actorId: string,
  input: RegisterDisplay,
): Promise<PairingIssued> {
  const { branchId, label, expectedPolicyRevision } = parseRegister(input)
  await lockEligibleBranch(db, tenantId, branchId)
  const policy = requireEnabledPolicy(await lockBranchPolicy(db, tenantId, branchId))
  if (policy.revision !== expectedPolicyRevision) {
    throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  }
  const displayId = randomUUID()
  const { token, digest } = sealDisplayPairingLocator({ tenantId, branchId, displayId })
  const [row] = await db.insert(displays).values({
    tenantId,
    branchId,
    id: displayId,
    label,
    authorizationGeneration: policy.authorizationGeneration,
    deviceRevision: 1,
    pairingDigest: digest,
    pairingExpiresAt: sql`statement_timestamp() + (${DISPLAY_PAIRING_TTL_MS} * interval '1 millisecond')`,
    createdBy: actorId,
  })
    .returning({
      id: displays.id,
      branchId: displays.branchId,
      label: displays.label,
      deviceRevision: displays.deviceRevision,
      pairingExpiresAt: displays.pairingExpiresAt,
      createdAt: displays.createdAt,
    })
  // Same fail-closed guard as `issuePairing`: the insert cannot have landed
  // without its expiry, so refuse before audit and response.
  if (!row?.pairingExpiresAt) throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  await logActivityTx(db, {
    tenantId,
    userId: actorId,
    action: 'create',
    entityType: 'restaurant_customer_display',
    entityId: row.id,
    createdAt: row.createdAt,
    metadata: {
      branchId: row.branchId,
      label: row.label,
      authorizationGeneration: policy.authorizationGeneration,
    },
  })
  return {
    display: {
      id: row.id,
      branchId: row.branchId,
      label: row.label,
      deviceRevision: row.deviceRevision,
      state: 'pending',
    },
    pairing: token,
    pairingExpiresAt: row.pairingExpiresAt,
  }
}

/**
 * Replace the pairing of a display that stays on its branch, in the caller's
 * transaction (§8.1 pair). The branch must still be eligible and publication
 * enabled — a fresh pairing is a new authorization and must not survive a
 * disable or a degraded branch (AC-085) — while the display itself must be
 * present, unrevoked and at the expected revision (AC-079). The prior browser
 * credential, if any, dies here before the new pairing is consumed.
 *
 * @param db       The tenant-scoped transaction of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param actorId  The authenticated tenant user that reissues the pairing
 * @param displayId The display whose pairing is replaced
 * @param input    The validated branch and expected device revision
 */
export async function reissueDisplayPairing(
  db: TenantDb,
  tenantId: string,
  actorId: string,
  displayId: string,
  input: RevokeDisplay,
): Promise<PairingIssued> {
  const { branchId, expectedDeviceRevision } = parseDevice(input)
  await lockEligibleBranch(db, tenantId, branchId)
  const policy = requireEnabledPolicy(await lockBranchPolicy(db, tenantId, branchId))
  await lockDisplay(db, { tenantId, branchId, displayId, expectedDeviceRevision })
  return issuePairing(db, { tenantId, fromBranchId: branchId, toBranchId: branchId, displayId, authorizationGeneration: policy.authorizationGeneration }, actorId)
}

/**
 * Move a display to another eligible branch of the same tenant and issue the
 * fresh pairing of the destination (§8.1 reassign). Both policies are locked
 * in sorted branch-ID order before the device, the §12.3 order, so opposing
 * reassignments serialize instead of deadlocking; the target must be active,
 * restaurant, KDS-capable and enabled, while the source branch owes nothing —
 * a display may still leave a branch that has since been disabled (AC-032).
 * The move rewrites the branch and generation together with a fresh pairing
 * digest, which `cd_device_guard` requires, so the old credential and pairing
 * cannot authorize anything anywhere.
 *
 * @param db       The tenant-scoped transaction of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param actorId  The authenticated tenant user that reassigns the display
 * @param displayId The display that moves
 * @param input    The validated source branch, target branch and expected revision
 */
export async function reassignCustomerDisplay(
  db: TenantDb,
  tenantId: string,
  actorId: string,
  displayId: string,
  input: ReassignDisplay,
): Promise<PairingIssued> {
  const { branchId, targetBranchId, expectedDeviceRevision } = parseReassign(input)
  await lockEligibleBranch(db, tenantId, targetBranchId)
  let targetPolicy: LockedPolicy | null = null
  for (const branch of [branchId, targetBranchId].sort()) {
    const policy = await lockBranchPolicy(db, tenantId, branch)
    if (branch === targetBranchId) targetPolicy = policy
  }
  const target = requireEnabledPolicy(targetPolicy)
  await lockDisplay(db, { tenantId, branchId, displayId, expectedDeviceRevision })
  return issuePairing(db, { tenantId, fromBranchId: branchId, toBranchId: targetBranchId, displayId, authorizationGeneration: target.authorizationGeneration }, actorId)
}

/**
 * Revoke one display permanently, in the caller's transaction (§8.1 revoke).
 * No policy or eligibility is judged on purpose: a staff member must always
 * be able to clean a display up, even after its branch was disabled,
 * deactivated or turned ineligible (AC-085). The revocation clears the
 * browser credential and any unconsumed pairing in the same write, stamps the
 * actor, and advances the device revision — a revoked row refuses every later
 * pairing, reassignment or second revoke with 409 CONFIGURATION_CHANGED, both
 * in `lockDisplay` and in `cd_device_guard` (AC-028, AC-118).
 *
 * @param db       The tenant-scoped transaction of the trusted caller
 * @param tenantId The tenant of the caller, never taken from the request
 * @param actorId  The authenticated tenant user that revokes the display
 * @param displayId The display to revoke
 * @param input    The validated branch and expected device revision
 */
export async function revokeCustomerDisplay(
  db: TenantDb,
  tenantId: string,
  actorId: string,
  displayId: string,
  input: RevokeDisplay,
): Promise<StaffDisplay> {
  const { branchId, expectedDeviceRevision } = parseDevice(input)
  await lockDisplay(db, { tenantId, branchId, displayId, expectedDeviceRevision })
  const [row] = await db.update(displays).set({
    credentialDigest: null,
    pairedAt: null,
    expiresAt: null,
    pairingDigest: null,
    pairingExpiresAt: null,
    revokedAt: sql`statement_timestamp()`,
    revokedBy: actorId,
    deviceRevision: sql`${displays.deviceRevision} + 1`,
  })
    .where(and(
      eq(displays.tenantId, tenantId),
      eq(displays.branchId, branchId),
      eq(displays.id, displayId),
    ))
    .returning({
      id: displays.id,
      branchId: displays.branchId,
      label: displays.label,
      deviceRevision: displays.deviceRevision,
      updatedAt: displays.updatedAt,
    })
  if (!row) throw new DisplayPairingError(409, 'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED')
  await logActivityTx(db, {
    tenantId,
    userId: actorId,
    action: 'status_change',
    entityType: 'restaurant_customer_display',
    entityId: row.id,
    createdAt: row.updatedAt,
    metadata: {
      branchId: row.branchId,
      label: row.label,
      deviceRevision: row.deviceRevision,
    },
  })
  return {
    id: row.id,
    branchId: row.branchId,
    label: row.label,
    deviceRevision: row.deviceRevision,
    state: 'revoked',
  }
}

type ActivatedRow = {
  id: string
  branchId: string
  label: string
  deviceRevision: number
  expiresAt: Date | string
}

const TIMESTAMP_STRING = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-](\d{2})(?::?(\d{2}))?)$/i

function validDateFromMs(ms: number): Date | null {
  if (!Number.isFinite(ms)) return null
  const parsed = new Date(ms)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function parseDisplayTimestamp(value: unknown): Date | null {
  if (value instanceof Date) return validDateFromMs(value.getTime())
  if (typeof value === 'number') return validDateFromMs(value)
  if (typeof value === 'string') {
    const match = TIMESTAMP_STRING.exec(value)
    if (!match) return null
    const [, yStr, mStr, dStr, hStr, minStr, sStr, frac, rawOffset, rawOffH, rawOffM] = match
    const year = Number(yStr)
    const month = Number(mStr)
    const day = Number(dStr)
    const hour = Number(hStr)
    const minute = Number(minStr)
    const second = Number(sStr)
    if (
      month < 1 || month > 12 ||
      day < 1 || day > 31 ||
      hour > 23 || minute > 59 || second > 59
    ) return null
    const calendar = new Date(0)
    calendar.setUTCFullYear(year, month - 1, day)
    if (
      calendar.getUTCFullYear() !== year ||
      calendar.getUTCMonth() !== month - 1 ||
      calendar.getUTCDate() !== day
    ) return null
    let offset = 'Z'
    if (rawOffset.toUpperCase() !== 'Z') {
      const offH = Number(rawOffH)
      const offM = rawOffM ? Number(rawOffM) : 0
      if (offH > 23 || offM > 59) return null
      const sign = rawOffset[0]
      offset = `${sign}${rawOffH}:${rawOffM ?? '00'}`
    }
    const parsed = new Date(
      `${yStr}-${mStr}-${dStr}T${hStr}:${minStr}:${sStr}${frac ? `.${frac}` : ''}${offset}`,
    )
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { getTime?: unknown }).getTime === 'function'
  ) {
    const ms = (value as { getTime: () => number }).getTime()
    return typeof ms === 'number' ? validDateFromMs(ms) : null
  }
  return null
}

/**
 * Redeem a one-time pairing from the unattended browser, with no staff
 * session and no caller-chosen tenant, branch or display (plan §7.5). The
 * browser hands over the sealed pairing token alone: the locator inside names
 * the tenant and the one branch, and the transaction runs under the
 * application role with that single branch in scope, forced RLS, no system
 * tenant and no staff identity.
 *
 * One atomic UPDATE consumes the pairing and binds the browser credential:
 * the eligibility of the branch, the restaurant activity, the kitchen output,
 * the enabled policy, the authorization generation, the unconsumed digest and
 * the open pairing window are all re-judged in the statement's WHERE clause,
 * so a second redemption of the same token, an expired window, a consumed
 * opportunity, a revocation, a disable or a generation mismatch all update
 * zero rows (AC-027, AC-082, AC-085). Every failure answers null — the route
 * turns it into the neutral 401 CUSTOMER_DISPLAY_UNAUTHORIZED — while a
 * missing or unusable `CUSTOMER_DISPLAY_KEY` or `DATABASE_APP_ROLE` throws
 * `CUSTOMER_DISPLAY_UNAVAILABLE`, the environment refusal, before the token
 * is even judged.
 *
 * @param pairing The sealed pairing token issued by the management service
 * @returns The bound browser credential and its expiry, or null on any refusal
 */
export async function activateDisplayPairing(pairing: string): Promise<ActivatedDisplay | null> {
  requireDisplayKey()
  requireDisplayAppRole()
  const parsed = activateDisplay.safeParse({ pairing })
  if (!parsed.success) return null
  const locator = openDisplayPairingLocator(parsed.data.pairing)
  if (!locator) return null
  const { token, digest } = createDisplayCredential({
    tenantId: locator.tenantId,
    branchId: locator.branchId,
    displayId: locator.displayId,
  })
  return withCustomerDisplayActivation(locator, async tx => {
    // The credential is created first and only persisted by the UPDATE itself:
    // a refused redemption throws it away, so nothing is stored or returned.
    const { rows } = await tx.execute(sql`
      update restaurant_customer_displays as d
         set credential_digest = ${digest},
             device_revision = d.device_revision + 1,
             paired_at = statement_timestamp(),
             expires_at = statement_timestamp() + (${DISPLAY_CREDENTIAL_TTL_MS} * interval '1 millisecond'),
             pairing_digest = null,
             pairing_expires_at = null
        from restaurant_customer_display_policies as p, branches as b, activities as a
       where p.tenant_id = d.tenant_id and p.branch_id = d.branch_id
         and p.enabled and p.authorization_generation = d.authorization_generation
         and b.tenant_id = d.tenant_id and b.id = d.branch_id and b.is_active
         and b.kitchen_output in (${sql.join(displayKitchenOutputs.map(output => sql`${output}`), sql`, `)})
         and a.tenant_id = b.tenant_id and a.id = b.activity_id
         and a.is_active and a.business_type = 'restaurant'
         and d.tenant_id = ${locator.tenantId} and d.branch_id = ${locator.branchId}
         and d.id = ${locator.displayId}
         and d.pairing_digest = ${locator.digest}
         and d.pairing_expires_at > statement_timestamp()
         and d.revoked_at is null
      returning d.id::text as id,
                d.branch_id::text as "branchId",
                d.label as label,
                d.device_revision::int as "deviceRevision",
                d.expires_at as "expiresAt"
    `)
    const row = rows[0] as ActivatedRow | undefined
    if (!row) return null
    const expiresAt = parseDisplayTimestamp(row.expiresAt)
    if (!expiresAt) throw new Error('Invalid display credential expiry')
    return {
      display: {
        id: row.id,
        branchId: row.branchId,
        label: row.label,
        deviceRevision: row.deviceRevision,
        state: 'active',
      },
      credential: token,
      expiresAt,
    }
  })
}
