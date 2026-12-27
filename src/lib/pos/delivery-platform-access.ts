import { and, eq, inArray } from 'drizzle-orm'
import {
  arePermissionOverridesUnavailable,
  getEffectivePermissions,
  sessionEffectiveRole,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'
import {
  PERMISSION_MODULE,
  requireFreshPermission,
} from '@/lib/auth/require-fresh-permission'
import { allowedOrderTypesFor } from '@/lib/pos/restaurant-order-type-policy'
import { customRoles, moduleAccess, tenants, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

// ==================== DELIVERY PLATFORM AUTHORITY (STATION 5.8, 023 T018) ====================
//
// The authority boundary of owner decision 5.8-Q1: the owner configures the
// platforms, the owner, manager and cashier take the orders, the kitchen
// prepares, and the commercial reports belong to the owner and the manager.
// Nothing here reads a rate, a catalogue row or a branch: the answer is the
// eight eligibility booleans of the server and nothing else.

/** The actions whose authority the platform surfaces ask about. */
export type DeliveryPlatformAction =
  | 'configure'
  | 'takeOrders'
  | 'settle'
  | 'prepare'
  | 'cancelSubmitted'
  | 'refund'
  | 'void'
  | 'viewCommercialReports'

/** The eight eligibility booleans of the server, in the shape of plan §6.3. */
export interface DeliveryPlatformAccess {
  configure: boolean
  takeOrders: boolean
  settle: boolean
  prepare: boolean
  cancelSubmitted: boolean
  refund: boolean
  void: boolean
  viewCommercialReports: boolean
}

/** A session as the authority reads it; the fields stay unknown until validated. */
export interface PlatformAccessSessionUser {
  id?: unknown
  tenantId?: unknown
  role?: unknown
  customRoleId?: unknown
  businessType?: unknown
  isOwner?: unknown
  accountId?: unknown
}

export interface PlatformAccessSession {
  user?: PlatformAccessSessionUser
}

export type PlatformAccessInput = PlatformAccessSession | null | undefined

/** The roles owner decision Q1 admits to take a platform order at all. */
const PLATFORM_TAKE_ORDER_ROLES: ReadonlySet<string> = new Set(['owner', 'manager', 'cashier'])
/** The roles owner decision Q1 admits to the commercial terms and reports. */
const PLATFORM_COMMERCIAL_ROLES: ReadonlySet<string> = new Set(['owner', 'manager'])

const DENIED: DeliveryPlatformAccess = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

function denied(): DeliveryPlatformAccess {
  return { ...DENIED }
}

/** The validated identity fields of a session, or null when any of them is missing. */
function identityOf(
  user: PlatformAccessSessionUser | undefined,
): { tenantId: string; userId: string; role: string; customRoleId: string | null; businessType: string } | null {
  if (!user) return null
  const tenantId = typeof user.tenantId === 'string' ? user.tenantId : ''
  const userId = typeof user.id === 'string' ? user.id : ''
  const role = typeof user.role === 'string' ? user.role : ''
  if (!tenantId || !userId || !role) return null
  return {
    tenantId,
    userId,
    role,
    customRoleId: typeof user.customRoleId === 'string' && user.customRoleId ? user.customRoleId : null,
    businessType: typeof user.businessType === 'string' ? user.businessType : '',
  }
}

/**
 * The module keys the platform permissions live in, from the shared map of
 * `require-fresh-permission` — the same modules the fresh route admission
 * checks, so a capability hint and a route refusal can never disagree about
 * what a closed module means.
 */
const PLATFORM_MODULE_KEYS = [
  ...new Set(
    ([
      'takeRestaurantOrders',
      'createSales',
      'manageRestaurantOrders',
      'processReturns',
      'voidSales',
      'viewReports',
      'manageSettings',
    ] as Permission[]).map((permission) => PERMISSION_MODULE[permission] ?? ''),
  ),
].filter((key) => key.length > 0)

/**
 * Strips the `platformClearingAccountId` entries from the before/after audit
 * metadata of an `accounting_settings` row (023 T023, plan §5.9): the field
 * itself — even a `null` value — discloses the mapping, so a reader without
 * the fresh genuine-owner authority receives the stored audit without it,
 * and every unrelated accounting key is preserved untouched.
 */
export function redactPlatformClearingAuditMetadata(metadata: unknown): unknown {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return metadata
  const record = metadata as Record<string, unknown>
  const withoutClearing = (part: unknown): unknown => {
    if (typeof part !== 'object' || part === null || Array.isArray(part)) return part
    const { platformClearingAccountId: _omitted, ...rest } = part as Record<string, unknown>
    return rest
  }
  return {
    ...record,
    ...(Object.prototype.hasOwnProperty.call(record, 'before') && { before: withoutClearing(record.before) }),
    ...(Object.prototype.hasOwnProperty.call(record, 'after') && { after: withoutClearing(record.after) }),
  }
}

/**
 * Whether an explicit `module_access` row closes each platform module for the
 * effective role. A company with no row for a module has it enabled (owner
 * decision, 2026-12-13) — only an explicit `is_enabled = false` row closes it.
 */
export async function readDeliveryPlatformModuleDisabled(
  db: Pick<TenantDb, 'select'>,
  tenantId: string,
  role: UserRole,
): Promise<Record<string, boolean>> {
  const rows = await db
    .select({ moduleKey: moduleAccess.moduleKey, isEnabled: moduleAccess.isEnabled })
    .from(moduleAccess)
    .where(and(
      eq(moduleAccess.tenantId, tenantId),
      eq(moduleAccess.role, role),
      inArray(moduleAccess.moduleKey, PLATFORM_MODULE_KEYS),
    ))
  const disabled: Record<string, boolean> = {}
  for (const row of rows) disabled[row.moduleKey] = row.isEnabled === false
  return disabled
}

/**
 * The eight eligibility booleans of the person of the session, projected from
 * the effective permission map the server already resolved.
 *
 * `moduleDisabled` is the hint the caller read from `module_access` for the
 * effective role (see `readDeliveryPlatformModuleDisabled`) — without it the
 * projection cannot see a closed module and stays silent about it, which is
 * why the routes always decide with the fresh engine below and the effective
 * API passes the hint in.
 *
 * A generic grant never widens the boundary of Q1: a cashier with
 * `manageSettings`, `processReturns` or `viewReports` still configures
 * nothing, reports nothing and refunds nothing, and only a genuine owner —
 * the effective role `owner` with no custom role — configures at all. The
 * `isOwner` flag of the session is set from the membership role alone and is
 * never trusted here. Everything fails closed: no identity, a non-restaurant
 * company, an unreadable custom role or unavailable permission overrides
 * answers all false.
 */
export function deliveryPlatformAccess(
  session: PlatformAccessInput,
  moduleDisabled?: Record<string, boolean>,
): DeliveryPlatformAccess {
  const user = session?.user
  const identity = identityOf(user)
  if (!identity || identity.businessType !== 'restaurant') return denied()

  const isOwner = identity.role === 'owner' && identity.customRoleId === null
  // SEC-PERM-2: the grants of a company whose overrides are unknown are
  // unknown too. Only the genuine owner keeps its own baseline; every other
  // role fails closed until the server can read the state again.
  if (!isOwner && arePermissionOverridesUnavailable(identity.tenantId)) return denied()

  // The effective role is the base role of the custom role, decided by the
  // same public fail-closed resolver the rest of the server uses: an
  // unreadable custom role answers an empty role and everything stays denied.
  // The shape was validated by `identityOf` above.
  const effectiveRole = sessionEffectiveRole(session as PlatformEffectiveRoleSession)
  if (!effectiveRole) return denied()

  const permissions = getEffectivePermissions(identity.role, identity.tenantId, identity.customRoleId)
  const granted = (permission: Permission): boolean => permissions[permission] === true
  const moduleClosed = (permission: Permission): boolean => {
    const key = PERMISSION_MODULE[permission]
    return key !== undefined && moduleDisabled?.[key] === true
  }

  const takeOrders = PLATFORM_TAKE_ORDER_ROLES.has(effectiveRole)
    && granted('takeRestaurantOrders')
    && !moduleClosed('takeRestaurantOrders')
  const commercial = PLATFORM_COMMERCIAL_ROLES.has(effectiveRole)

  return {
    configure: isOwner && !moduleClosed('manageSettings'),
    takeOrders,
    settle: takeOrders && granted('createSales') && !moduleClosed('createSales'),
    prepare: granted('manageRestaurantOrders') && !moduleClosed('manageRestaurantOrders'),
    cancelSubmitted: takeOrders && granted('manageRestaurantOrders') && !moduleClosed('manageRestaurantOrders'),
    refund: commercial && granted('processReturns') && !moduleClosed('processReturns'),
    void: commercial && granted('voidSales') && !moduleClosed('voidSales'),
    viewCommercialReports: commercial && granted('viewReports') && !moduleClosed('viewReports'),
  }
}

/** The session shape `sessionEffectiveRole` reads; the fields were validated above. */
type PlatformEffectiveRoleSession = Parameters<typeof sessionEffectiveRole>[0]

// ==================== FRESH AUTHORITY INSIDE THE TENANT TRANSACTION ====================
//
// Live write gates and trading actions are decided by `requireFreshPermission`
// — one call per needed permission, each with its own savepoint, so an
// unreadable state answers `PERMISSION_UNREADABLE`, a missing, deactivated,
// ambiguous or foreign actor answers `NO_ACTIVE_ACTOR`, a closed module
// answers `MODULE_DISABLED`, and the authorized account fallback of the
// helper is preserved untouched.

/** The stable refusal of the fresh authority; a caller maps each code to its own answer. */
export type PlatformAuthorityCode =
  | 'PLATFORM_SETTINGS_FORBIDDEN'
  | 'PLATFORM_ORDER_FORBIDDEN'
  | 'ORDER_TYPE_NOT_ALLOWED'
  | 'PLATFORM_SETTLEMENT_FORBIDDEN'
  | 'PLATFORM_KITCHEN_FORBIDDEN'
  | 'PLATFORM_CANCELLATION_FORBIDDEN'
  | 'PLATFORM_REFUND_FORBIDDEN'
  | 'PLATFORM_VOID_FORBIDDEN'
  | 'PLATFORM_REPORT_FORBIDDEN'
  | 'PLATFORM_INELIGIBLE'
  | 'PERMISSION_NOT_HELD'
  | 'MODULE_DISABLED'
  | 'PERMISSION_UNREADABLE'
  | 'NO_ACTIVE_ACTOR'

export type FreshDeliveryPlatformDecision =
  | { kind: 'granted'; action: DeliveryPlatformAction; role: UserRole; customRoleId: string | null }
  | { kind: 'refused'; action: DeliveryPlatformAction; code: PlatformAuthorityCode }

/** The permission whose fresh decision carries each action's actor, module and override state. */
const ACTION_PERMISSION: Record<DeliveryPlatformAction, Permission> = {
  configure: 'manageSettings',
  takeOrders: 'takeRestaurantOrders',
  settle: 'createSales',
  prepare: 'manageRestaurantOrders',
  cancelSubmitted: 'manageRestaurantOrders',
  refund: 'processReturns',
  void: 'voidSales',
  viewCommercialReports: 'viewReports',
}

function refused(action: DeliveryPlatformAction, code: PlatformAuthorityCode): FreshDeliveryPlatformDecision {
  return { kind: 'refused', action, code }
}

/**
 * The refusal of an action the effective role may never take, whatever its
 * grants say: a chef never takes a platform order and a cashier never reads a
 * commercial report, even when a company granted them the generic permission.
 */
function boundaryOf(action: DeliveryPlatformAction, role: string): PlatformAuthorityCode | null {
  switch (action) {
    case 'configure':
      return role === 'owner' ? null : 'PLATFORM_SETTINGS_FORBIDDEN'
    case 'takeOrders':
    case 'settle':
      if (PLATFORM_TAKE_ORDER_ROLES.has(role)) return null
      return role === 'waiter' ? 'ORDER_TYPE_NOT_ALLOWED' : 'PLATFORM_ORDER_FORBIDDEN'
    case 'prepare':
      return null
    case 'cancelSubmitted':
      return PLATFORM_TAKE_ORDER_ROLES.has(role) ? null : 'PLATFORM_CANCELLATION_FORBIDDEN'
    case 'refund':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? null : 'PLATFORM_REFUND_FORBIDDEN'
    case 'void':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? null : 'PLATFORM_VOID_FORBIDDEN'
    case 'viewCommercialReports':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? null : 'PLATFORM_REPORT_FORBIDDEN'
  }
}

/**
 * The refusal when the base permission itself is not held. A role the owner
 * decision never admits keeps its own station code; a role inside the
 * boundary simply does not hold the permission.
 */
function notHeldCodeOf(action: DeliveryPlatformAction, role: string): PlatformAuthorityCode {
  switch (action) {
    case 'configure':
      return 'PERMISSION_NOT_HELD'
    case 'takeOrders': {
      // A waiter lacks the delivery order type itself; owner, manager and
      // cashier are in-boundary roles that simply do not hold the permission
      // (or whose company revoked it); every other role is outside the Q1
      // boundary outright. Reuses the boundary mapping for all three.
      return boundaryOf('takeOrders', role) ?? 'PERMISSION_NOT_HELD'
    }
    case 'settle':
      return 'PERMISSION_NOT_HELD'
    case 'prepare':
      return 'PLATFORM_KITCHEN_FORBIDDEN'
    case 'cancelSubmitted':
      return 'PERMISSION_NOT_HELD'
    case 'refund':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? 'PERMISSION_NOT_HELD' : 'PLATFORM_REFUND_FORBIDDEN'
    case 'void':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? 'PERMISSION_NOT_HELD' : 'PLATFORM_VOID_FORBIDDEN'
    case 'viewCommercialReports':
      return PLATFORM_COMMERCIAL_ROLES.has(role) ? 'PERMISSION_NOT_HELD' : 'PLATFORM_REPORT_FORBIDDEN'
  }
}

/**
 * The effective role of the actor, read inside the transaction of the
 * request: the base role of its custom role when it carries a valid one, its
 * own role otherwise, and null when the actor is missing, deactivated or its
 * custom role is missing. This is the role the refusal mapping needs when
 * `requireFreshPermission` answers `PERMISSION_NOT_HELD` — that refusal
 * carries no role of its own.
 */
async function freshEffectiveRole(
  tx: TenantDb,
  tenantId: string,
  userId: string,
): Promise<string | null> {
  const [actor] = await tx
    .select({ role: users.role, customRoleId: users.customRoleId, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .limit(1)
  if (!actor || !actor.isActive) return null
  if (!actor.customRoleId) return actor.role
  const [custom] = await tx
    .select({ baseRole: customRoles.baseRole })
    .from(customRoles)
    .where(and(eq(customRoles.tenantId, tenantId), eq(customRoles.id, actor.customRoleId)))
    .limit(1)
  return custom?.baseRole ?? null
}

/**
 * The authority of one platform action, decided from the state of the company
 * at the instant of the transaction — never from the session or a cache.
 *
 * The entry actions (`settle`, `cancelSubmitted`) stand on `takeOrders`: the
 * delivery order type of the FRESH effective role is composed with the fresh
 * grant (`allowedOrderTypesFor(decision.role, true)`), so a waiter without
 * the delivery type answers `ORDER_TYPE_NOT_ALLOWED`, a stale waiter→cashier
 * role change is honored from the database, and a chef outside the Q1
 * boundary answers `PLATFORM_ORDER_FORBIDDEN`, whatever a company granted
 * them or the cached session still claims.
 */
export async function freshDeliveryPlatformAuthority(
  tx: TenantDb,
  session: PlatformAccessInput,
  action: DeliveryPlatformAction,
): Promise<FreshDeliveryPlatformDecision> {
  const identity = identityOf(session?.user)
  if (!identity) return refused(action, 'NO_ACTIVE_ACTOR')

  const [tenant] = await tx
    .select({ businessType: tenants.businessType })
    .from(tenants)
    .where(eq(tenants.id, identity.tenantId))
    .limit(1)
  if (!tenant || tenant.businessType !== 'restaurant') {
    return refused(action, 'PLATFORM_INELIGIBLE')
  }

  // Entry and settlement stand on taking the order: the delivery order type
  // of the effective role and the Q1 boundary are decided there.
  if (action === 'settle' || action === 'cancelSubmitted') {
    const entry = await freshDeliveryPlatformAuthority(tx, session, 'takeOrders')
    if (entry.kind === 'refused') return refused(action, entry.code)
  }

  const decision = await requireFreshPermissionForPlatform(tx, session, ACTION_PERMISSION[action])

  if (decision.kind === 'refused') {
    // The module and the unreadable state are answered by the helper itself.
    if (
      decision.code === 'PERMISSION_UNREADABLE'
      || decision.code === 'MODULE_DISABLED'
    ) {
      return refused(action, decision.code)
    }
    // Every identity failure of the helper — a missing, deactivated,
    // ambiguous or foreign actor, a deleted or deactivated membership, a
    // request without a tenant context — is the same answer here: there is
    // no active actor to decide on.
    if (decision.code !== 'PERMISSION_NOT_HELD') {
      return refused(action, 'NO_ACTIVE_ACTOR')
    }
    // The refusal carries no role, so the effective role of the actor is
    // read in the same transaction: a manager whose `processReturns` was
    // revoked keeps `PERMISSION_NOT_HELD`, while a chef or a waiter outside
    // the Q1 boundary keeps its own station code whatever its grants say.
    const effectiveRole = await freshEffectiveRole(tx, identity.tenantId, identity.userId)
    if (!effectiveRole) return refused(action, 'NO_ACTIVE_ACTOR')
    return refused(action, notHeldCodeOf(action, effectiveRole))
  }

  const boundary = boundaryOf(action, decision.role)
  if (boundary) return refused(action, boundary)
  // Configuration belongs to the genuine owner alone: an owner-based custom
  // role holds every grant of the owner and still configures nothing.
  if (action === 'configure' && decision.customRoleId) {
    return refused(action, 'PLATFORM_SETTINGS_FORBIDDEN')
  }
  // The delivery entry of the effective role: composed over the FRESH role
  // the helper just verified from the database — never over the cached
  // session order rights, so a stale waiter→cashier role change is honored
  // and an opposite revocation stays refused (023 R5 finding 4).
  if (action === 'takeOrders'
    && !allowedOrderTypesFor(decision.role, true).includes('delivery')) {
    return refused(action, 'ORDER_TYPE_NOT_ALLOWED')
  }
  return { kind: 'granted', action, role: decision.role, customRoleId: decision.customRoleId }
}

/**
 * `requireFreshPermission` of the platform permission an action is taken on.
 * A thin named wrapper so every caller reads the same intent; the identity,
 * membership, override, module and savepoint semantics are the helper's own.
 */
function requireFreshPermissionForPlatform(
  tx: TenantDb,
  session: PlatformAccessInput,
  permission: Permission,
) {
  const identity = identityOf(session?.user)
  return requireFreshPermission(tx, {
    permission,
    userId: identity?.userId ?? null,
    accountId: typeof session?.user?.accountId === 'string' && session.user.accountId
      ? session.user.accountId
      : null,
  })
}
