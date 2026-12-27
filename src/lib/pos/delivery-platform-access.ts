import { eq } from 'drizzle-orm'
import {
  arePermissionOverridesUnavailable,
  getCustomRoleBaseRole,
  getEffectivePermissions,
  requireFreshPermission,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'
import { tenants } from '@/lib/db/schema'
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
 * The eight eligibility booleans of the person of the session, from the
 * effective permission map the server already resolved.
 *
 * A generic grant never widens the boundary of Q1: a cashier with
 * `manageSettings`, `processReturns` or `viewReports` still configures
 * nothing, reports nothing and refunds nothing, and only a genuine owner —
 * the role `owner` with no custom role — configures at all. Everything fails
 * closed: no identity, a non-restaurant company, an unreadable custom role or
 * unavailable permission overrides answers all false.
 */
export function deliveryPlatformAccess(session: PlatformAccessInput): DeliveryPlatformAccess {
  const user = session?.user
  const identity = identityOf(user)
  if (!identity || identity.businessType !== 'restaurant') return denied()

  const isOwner = user!.isOwner === true
    || (identity.role === 'owner' && identity.customRoleId === null)
  // SEC-PERM-2: the grants of a company whose overrides are unknown are
  // unknown too. Only the genuine owner keeps its own baseline; every other
  // role fails closed until the server can read the state again.
  if (!isOwner && arePermissionOverridesUnavailable(identity.tenantId)) return denied()

  const effectiveRole: string | null = identity.customRoleId
    ? getCustomRoleBaseRole(identity.tenantId, identity.customRoleId) ?? null
    : identity.role
  if (!effectiveRole) return denied()

  const permissions = getEffectivePermissions(
    identity.role as UserRole,
    identity.tenantId,
    identity.customRoleId,
  )
  const granted = (permission: Permission): boolean => permissions[permission] === true

  const takeOrders = PLATFORM_TAKE_ORDER_ROLES.has(effectiveRole) && granted('takeRestaurantOrders')
  const commercial = PLATFORM_COMMERCIAL_ROLES.has(effectiveRole)

  return {
    configure: isOwner,
    takeOrders,
    settle: takeOrders && granted('createSales'),
    prepare: granted('manageRestaurantOrders'),
    cancelSubmitted: takeOrders && granted('manageRestaurantOrders'),
    refund: commercial && granted('processReturns'),
    void: commercial && granted('voidSales'),
    viewCommercialReports: commercial && granted('viewReports'),
  }
}

// ==================== FRESH AUTHORITY INSIDE THE TENANT TRANSACTION ====================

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

/** The permission whose fresh decision carries the actor, module and override state of an action. */
const FRESH_BASE_PERMISSION: Record<DeliveryPlatformAction, Permission> = {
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
    case 'takeOrders':
      return role === 'waiter' ? 'ORDER_TYPE_NOT_ALLOWED' : 'PLATFORM_ORDER_FORBIDDEN'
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
 * The authority of one platform action, decided from the state of the company
 * at the instant of the transaction — never from the session or a cache.
 *
 * The actor, its custom role, the overrides and the module state come from
 * `requireFreshPermission` (one snapshot, one savepoint), so an unreadable
 * state answers `PERMISSION_UNREADABLE`, a deactivated or foreign actor
 * answers `NO_ACTIVE_ACTOR`, and a closed module answers `MODULE_DISABLED`.
 * The business type of the tenant is read in the same transaction, so a
 * company that is not a restaurant is refused with `PLATFORM_INELIGIBLE`
 * before anything else is decided.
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

  // Entry and settlement stand on taking the order: a waiter without the
  // delivery order type or a chef outside the Q1 boundary is refused there.
  if (action === 'settle' || action === 'cancelSubmitted') {
    const entry = await freshDeliveryPlatformAuthority(tx, session, 'takeOrders')
    if (entry.kind === 'refused') return entry
  }

  const decision = await requireFreshPermission(tx, {
    permission: FRESH_BASE_PERMISSION[action],
    userId: identity.userId,
    accountId: typeof session?.user?.accountId === 'string' && session.user.accountId
      ? session.user.accountId
      : null,
  })

  if (decision.kind === 'refused') {
    if (
      decision.code === 'NO_ACTIVE_ACTOR'
      || decision.code === 'PERMISSION_UNREADABLE'
      || decision.code === 'MODULE_DISABLED'
    ) {
      return refused(action, decision.code)
    }
    return refused(action, notHeldCodeOf(action, decision.role))
  }

  const boundary = boundaryOf(action, decision.role)
  if (boundary) return refused(action, boundary)
  // Configuration belongs to the genuine owner alone: an owner-based custom
  // role holds every grant of the owner and still configures nothing.
  if (action === 'configure' && decision.customRoleId) {
    return refused(action, 'PLATFORM_SETTINGS_FORBIDDEN')
  }
  return { kind: 'granted', action, role: decision.role, customRoleId: decision.customRoleId }
}
