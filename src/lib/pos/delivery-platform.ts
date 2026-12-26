import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { isUniqueViolation } from '@/lib/branches/errors'
import { branchFilter, requireBranchAccess, visibleRow, type BranchScope } from '@/lib/branches/scope'
import {
  restaurantDeliveryPlatformBranches,
  restaurantDeliveryPlatforms,
  restaurantOrders,
  restaurantPlatformFinancials,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { errorResponse } from '@/lib/errors/response'
import { AbortWrite } from '@/lib/idempotency'
import {
  DELIVERY_PLATFORM_REFUSAL_STATUS,
  extractPlatformValidationRefusal,
  type DeliveryPlatformRefusalCode,
  type PlatformValidationRefusal,
} from '@/lib/validation/schemas/delivery-platforms'

// ==================== DELIVERY PLATFORMS (STATION 5.8, 023 T013) ====================
//
// The shared readers and refusals of the restaurant delivery platforms.
//
// Every reader names the tenant of its rows in its own predicate and then
// narrows by the branch scope of the caller: the RLS policies are the second
// line, never the only one. A row of a branch the caller may not act in is
// answered like a row that is not there, so the answer never tells the reader
// that the row exists somewhere.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

// ==================== REFUSALS ====================

/** The body of a refusal of the station: the sentence, and the code of the station. */
export type PlatformRefusalBody = {
  error: string
  code: DeliveryPlatformRefusalCode
}

export function platformRefusalBody(code: DeliveryPlatformRefusalCode, message?: string): PlatformRefusalBody {
  return { error: message ?? code, code }
}

/**
 * The response of a refusal of the station. Its status is the status of its
 * code. The response goes through the error contract when a request is given,
 * so a client that asked for the new representation declares the header it
 * varies by; the legacy body is the same for every client.
 */
export function platformRefusalResponse(
  code: DeliveryPlatformRefusalCode,
  message?: string,
  request?: Request | null,
): NextResponse {
  const body = platformRefusalBody(code, message)
  const status = DELIVERY_PLATFORM_REFUSAL_STATUS[code]
  return request ? errorResponse(request, body, { status }) : NextResponse.json(body, { status })
}

/** Refuses the write with a code of the station: the transaction is abandoned and the response is sent. */
export function refusePlatform(code: DeliveryPlatformRefusalCode, message?: string, request?: Request | null): never {
  throw new AbortWrite(platformRefusalResponse(code, message, request))
}

/**
 * Reads a failed validation and abandons the write when the validation refused
 * the request with a code of the station.
 *
 * The reader takes the error of `safeParse`, its issues, or one issue. The
 * answer is the refusal it wrote, and null when the validation carried no code
 * of the station: an ordinary validation error is answered by the route the
 * way it answers every other one.
 */
export function abortPlatformValidation(error: unknown, request?: Request | null): PlatformValidationRefusal | null {
  const refusal = extractPlatformValidationRefusal(error)
  if (refusal) {
    throw new AbortWrite(platformRefusalResponse(refusal.code, refusal.message, request))
  }
  return null
}

// ==================== THE MARK OF A PLATFORM ====================

/** A row that may carry the mark of a platform. */
export interface PlatformMarkedRow {
  deliveryPlatformId?: string | null
}

export type PlatformRow = typeof restaurantDeliveryPlatforms.$inferSelect
export type PlatformBranchConfigRow = typeof restaurantDeliveryPlatformBranches.$inferSelect
export type PlatformOrderRow = typeof restaurantOrders.$inferSelect
export type PlatformFinancialRow = typeof restaurantPlatformFinancials.$inferSelect

/** An order row that carries the mark of a platform: every column of the row. */
export type PlatformOrder = PlatformOrderRow & { deliveryPlatformId: string }

/**
 * True when the order is a platform order.
 *
 * The answer narrows the row it was given and nothing more: a row that carries
 * the mark and a few other columns is read as that row with the mark, never as
 * a whole order row.
 */
export function isPlatformOrder<T extends PlatformMarkedRow>(
  order: T | null | undefined,
): order is T & { deliveryPlatformId: string } {
  return typeof order?.deliveryPlatformId === 'string'
}

/** True when the sale is the invoice, or the refund, of a platform order. */
export function isPlatformSale(sale: PlatformMarkedRow | null | undefined): boolean {
  return typeof sale?.deliveryPlatformId === 'string'
}

/**
 * The identity a platform order carries. It is saved when the order is
 * accepted, from the platform, its configuration and the reference the
 * platform gave the order, and it never changes afterwards.
 */
export interface PlatformOrderSource {
  deliveryPlatformId: string
  platformReference: string
  platformNameSnapshot: string
  platformOrigin: string
  platformCommissionBps: number
  platformPolicyRevision: number
  platformCurrency: string
  platformAcceptedAt: Date
}

/**
 * The columns of the identity of a platform order, the way the table declares
 * them: nullable. A platform order always carries all seven, which the database
 * requires.
 */
export interface PlatformOrderSourceRow extends PlatformMarkedRow {
  platformReference?: string | null
  platformNameSnapshot?: string | null
  platformOrigin?: string | null
  platformCommissionBps?: number | null
  platformPolicyRevision?: number | null
  platformCurrency?: string | null
  platformAcceptedAt?: Date | null
}

/**
 * The identity of a platform order, or null for an ordinary order. The answer
 * is a new object: changing it never changes the row it was read from.
 *
 * The columns of the identity are read as nullable, the way the table declares
 * them; a platform order always carries all of them, which the database
 * requires. A row that carries the mark and not the whole identity is not read
 * as one.
 */
export function platformOrderSourceOf(order: PlatformOrderSourceRow | null | undefined): PlatformOrderSource | null {
  if (!isPlatformOrder(order)) return null
  const { platformReference, platformNameSnapshot, platformOrigin, platformCommissionBps, platformPolicyRevision, platformCurrency, platformAcceptedAt } = order
  if (!platformReference || !platformNameSnapshot || !platformOrigin
    || typeof platformCommissionBps !== 'number' || typeof platformPolicyRevision !== 'number'
    || !platformCurrency || !platformAcceptedAt) return null
  return {
    deliveryPlatformId: order.deliveryPlatformId,
    platformReference,
    platformNameSnapshot,
    platformOrigin,
    platformCommissionBps,
    platformPolicyRevision,
    platformCurrency,
    // A copy of the instant: the answer is a new object, and the row it was
    // read from keeps its own.
    platformAcceptedAt: new Date(platformAcceptedAt.getTime()),
  }
}

/** The fields of an order that say what it is and where it came from. */
export interface PlatformIdentityRow {
  branchId?: string | null
  deliveryPlatformId?: string | null
  platformReference?: string | null
  platformOrigin?: string | null
}

/**
 * Refuses the write when the order is not a platform order.
 *
 * A missing order is answered as a row that is not there, never as a refusal
 * that would tell the reader it exists in another branch. An ordinary order
 * is answered with the code of the caller: the code says why a platform write
 * cannot run on it.
 */
export function assertPlatformOrder<T extends PlatformMarkedRow>(
  request: Request | null | undefined,
  order: T | null | undefined,
  code: DeliveryPlatformRefusalCode = 'PLATFORM_PAYMENT_INELIGIBLE',
): asserts order is T & { deliveryPlatformId: string } {
  if (!order) refusePlatform('PLATFORM_NOT_FOUND', undefined, request)
  if (!isPlatformOrder(order)) refusePlatform(code, undefined, request)
}

/**
 * Refuses the write when the order is a platform order. It is the guard of a
 * restaurant operation a platform order never takes: a dispatch, a split, a
 * change of its identity.
 */
export function assertNotPlatformOrder(
  request: Request | null | undefined,
  order: PlatformMarkedRow | null | undefined,
  code: DeliveryPlatformRefusalCode,
  message?: string,
): void {
  if (isPlatformOrder(order)) refusePlatform(code, message, request)
}

/**
 * Refuses the write when the order it read is not the order it would leave:
 * the branch, the platform, the reference and the origin of an order are
 * fixed when it is accepted.
 *
 * Only a field the update carries is compared. A field it leaves out says
 * nothing: the route writes the fields of its request alone, so an update that
 * sends one field of the order is never read as a change of the others.
 */
export function assertPlatformIdentityUnchanged(
  request: Request | null | undefined,
  current: PlatformIdentityRow,
  incoming: PlatformIdentityRow,
  message?: string,
): void {
  const same = (left: string | null | undefined, right: string | null | undefined) => (left ?? null) === (right ?? null)
  const changed = (incoming.branchId !== undefined && !same(current.branchId, incoming.branchId))
    || (incoming.deliveryPlatformId !== undefined && !same(current.deliveryPlatformId, incoming.deliveryPlatformId))
    || (incoming.platformReference !== undefined && !same(current.platformReference, incoming.platformReference))
    || (incoming.platformOrigin !== undefined && !same(current.platformOrigin, incoming.platformOrigin))
  if (changed) refusePlatform('PLATFORM_IDENTITY_LOCKED', message, request)
}

// ==================== READERS ====================

/**
 * A platform of the tenant, by its id. The answer is null when the platform
 * is not there: a malformed id, the platform of another tenant, or none.
 */
export async function findScopedPlatformById(
  tx: TenantDb,
  tenantId: string,
  platformId: string,
): Promise<PlatformRow | null> {
  if (!isUuid(platformId)) return null
  const [platform] = await tx.select().from(restaurantDeliveryPlatforms).where(and(
    eq(restaurantDeliveryPlatforms.tenantId, tenantId),
    eq(restaurantDeliveryPlatforms.id, platformId),
  ))
  return platform ?? null
}

/**
 * The terms of a platform in one branch of the tenant. The answer is null when
 * the caller may not act in the branch, and when the platform has no row for
 * the branch: both read the same to the caller.
 */
export async function findScopedPlatformBranchConfig(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  platformId: string,
  branchId: string,
): Promise<PlatformBranchConfigRow | null> {
  if (!isUuid(platformId) || !isUuid(branchId)) return null
  const [config] = await tx.select().from(restaurantDeliveryPlatformBranches).where(and(
    eq(restaurantDeliveryPlatformBranches.tenantId, tenantId),
    eq(restaurantDeliveryPlatformBranches.platformId, platformId),
    eq(restaurantDeliveryPlatformBranches.branchId, branchId),
    branchFilter(scope, restaurantDeliveryPlatformBranches.branchId),
  ))
  return visibleRow(scope, config ?? null)
}

/** A platform a cashier may take an order for: its id and the name the staff know. */
export interface AvailableDeliveryPlatform {
  id: string
  name: string
}

/**
 * The platforms a cashier may take an order for in a branch: the active
 * platforms whose configuration enables the branch.
 *
 * The answer carries the id and the display name of each platform and nothing
 * else: the commission is a commercial term, and it never reaches a cashier
 * catalogue. A branch outside the scope of the caller is refused.
 */
export async function listAvailablePlatformsForBranch(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  branchId: string,
): Promise<AvailableDeliveryPlatform[]> {
  requireBranchAccess(scope, branchId)
  if (!isUuid(branchId)) return []
  const platforms = await tx
    .select({ id: restaurantDeliveryPlatforms.id, name: restaurantDeliveryPlatforms.name })
    .from(restaurantDeliveryPlatforms)
    .innerJoin(restaurantDeliveryPlatformBranches, and(
      eq(restaurantDeliveryPlatformBranches.tenantId, restaurantDeliveryPlatforms.tenantId),
      eq(restaurantDeliveryPlatformBranches.platformId, restaurantDeliveryPlatforms.id),
    ))
    .where(and(
      eq(restaurantDeliveryPlatforms.tenantId, tenantId),
      eq(restaurantDeliveryPlatforms.active, true),
      eq(restaurantDeliveryPlatformBranches.tenantId, tenantId),
      eq(restaurantDeliveryPlatformBranches.branchId, branchId),
      eq(restaurantDeliveryPlatformBranches.enabled, true),
      branchFilter(scope, restaurantDeliveryPlatformBranches.branchId),
    ))
    .orderBy(restaurantDeliveryPlatforms.name, restaurantDeliveryPlatforms.id)
  return platforms.map((platform) => ({ id: platform.id, name: platform.name }))
}

/** The identity a cashier submits with an order: the platform, the branch and the reference of the platform. */
export interface PlatformOrderIdentity {
  platformId: string
  branchId: string
  platformReference: string
}

/**
 * The platform order that already carries an identity, in the branch the
 * caller may act in.
 *
 * The identity is the one the permanent unique index arbitrates: the tenant,
 * the platform, the branch and the reference the platform gave the order.
 * The answer is null when no order the caller may see carries it: an order of
 * another branch, or another tenant, reads like no order at all.
 */
export async function findScopedPlatformOrderByIdentity(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  identity: PlatformOrderIdentity,
): Promise<PlatformOrderRow | null> {
  if (!isUuid(identity.platformId) || !isUuid(identity.branchId)) return null
  const reference = identity.platformReference.trim()
  if (reference === '') return null
  const [order] = await tx.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.deliveryPlatformId, identity.platformId),
    eq(restaurantOrders.branchId, identity.branchId),
    eq(restaurantOrders.platformReference, reference),
    branchFilter(scope, restaurantOrders.branchId),
  ))
  return visibleRow(scope, order ?? null)
}

/**
 * The financial statement of the platform invoice a sale is: its collection,
 * or one of its refunds. The answer is null when the sale is not a platform
 * sale, and when its branch is outside the scope of the caller.
 */
export async function findScopedPlatformFinancialBySaleId(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  saleId: string,
): Promise<PlatformFinancialRow | null> {
  if (!isUuid(saleId)) return null
  const [financial] = await tx.select().from(restaurantPlatformFinancials).where(and(
    eq(restaurantPlatformFinancials.tenantId, tenantId),
    eq(restaurantPlatformFinancials.saleId, saleId),
    branchFilter(scope, restaurantPlatformFinancials.branchId),
  ))
  return visibleRow(scope, financial ?? null)
}

// ==================== CONSTRAINTS ====================

/**
 * The unique constraints that make a platform write a duplicate: the identity
 * of an order, the live invoice of an order, the collection of an order, the
 * statement of an invoice, the line of a statement, a command that reached the
 * server twice, and the waste evidence of a line of an invoice.
 */
const PLATFORM_UNIQUE_CONSTRAINTS = [
  'ro_platform_identity_uidx',
  'sale_live_order',
  'sales_platform_order_once_uidx',
  'rpf_collection_order_uidx',
  'rpf_operation_key',
  'rpf_branch_sale_key',
  'rpf_pk',
  'rpfl_branch_sale_item_key',
  'rpfl_pk',
  'waste_log_platform_operation_line_uidx',
  'waste_log_platform_source_line_uidx',
] as const

/**
 * True when the database refused a platform write because the row it writes is
 * already there. The database is the final arbiter of a duplicate: two
 * registers that submit the same identity at the same moment both pass their
 * reads, and only the constraint settles which one is written.
 */
export function isPlatformDuplicateConstraintError(error: unknown): boolean {
  return PLATFORM_UNIQUE_CONSTRAINTS.some((constraint) => isUniqueViolation(error, constraint))
}

/** True when the database refused a platform because the tenant already has one with that name. */
export function isPlatformNameDuplicateError(error: unknown): boolean {
  return isUniqueViolation(error, 'rdp_tenant_name_key')
}
