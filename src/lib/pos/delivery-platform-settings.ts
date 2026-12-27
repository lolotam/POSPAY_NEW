import { NextResponse } from 'next/server'
import { and, eq, inArray } from 'drizzle-orm'
import { AbortWrite } from '@/lib/idempotency'
import {
  findScopedPlatformBranchConfig,
  findScopedPlatformById,
  isPlatformNameDuplicateError,
  platformRefusalBody,
  type PlatformRow,
} from '@/lib/pos/delivery-platform'
import { activities, branches, restaurantDeliveryPlatformBranches, restaurantDeliveryPlatforms, tenants } from '@/lib/db/schema'
import { requireBranchAccess, branchFilter, type BranchScope } from '@/lib/branches/scope'
import { logActivityTx } from '@/lib/utils/activity-log'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { DeliveryPlatformInput, DeliveryPlatformUpdateInput } from '@/lib/validation/schemas/delivery-platforms'
import { DELIVERY_PLATFORM_REFUSAL_STATUS, type DeliveryPlatformRefusalCode } from '@/lib/validation/schemas/delivery-platforms'

// ==================== DELIVERY PLATFORM SETTINGS SERVICE (STATION 5.8, 023 T020) ====================
//
// The owner catalogue: the platforms of the tenant, the terms of every branch,
// and the writes that keep the accepted revisions honest. Every refusal is a
// typed station answer carried on `AbortWrite`, so the caller transaction
// rolls back and the route answers the refusal it caught. Nothing here names
// a rate in a description: the rates live in the metadata of the audit rows
// alone.

/** One branch of the tenant the owner may assign a platform to. */
export interface DeliveryPlatformCatalogueBranch {
  id: string
  name: string
}

/** The accepted terms of a platform in one branch, as the owner reads them. */
export interface DeliveryPlatformCatalogueBranchRow {
  branchId: string
  enabled: boolean
  commissionPercent: string
  revision: number
}

/** One platform of the catalogue with the branch rows it already has. */
export interface DeliveryPlatformCataloguePlatform {
  id: string
  name: string
  active: boolean
  revision: number
  branches: DeliveryPlatformCatalogueBranchRow[]
}

export interface DeliveryPlatformCatalogue {
  branches: DeliveryPlatformCatalogueBranch[]
  platforms: DeliveryPlatformCataloguePlatform[]
}

/** The exact percent text of a basis-point rate: 2250 is `22.50`. */
function commissionPercentOf(bps: number): string {
  return `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}`
}

/** A platform id that is not even a UUID is a platform the caller cannot reach. */
const PLATFORM_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Throws the typed refusal of the station; the caller transaction rolls back. */
function abortRefusal(code: DeliveryPlatformRefusalCode, message?: string): never {
  throw new AbortWrite(NextResponse.json(platformRefusalBody(code, message), {
    status: DELIVERY_PLATFORM_REFUSAL_STATUS[code],
  }))
}

/** The accepted-values conflict of AC-081: the first writer wins. */
function conflict(): never {
  throw new AbortWrite(NextResponse.json(
    { error: 'The platform configuration changed before it was saved', code: 'CONFLICT' },
    { status: 409 },
  ))
}

/** Station 0189: the tenants row FOR KEY SHARE strictly first. */
async function lockTenantKeyShare(db: TenantDb, tenantId: string): Promise<void> {
  await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .for('key share')
    .limit(1)
}

/**
 * Every branch the payload names must exist, be active, carry an active
 * activity and belong to a restaurant, inside the scope of the caller. A
 * foreign, missing, disabled or non-restaurant branch is refused before any
 * row is written.
 */
async function assertConfigurableBranches(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope,
  branchIds: string[],
): Promise<void> {
  const unique = [...new Set(branchIds)]
  for (const branchId of unique) requireBranchAccess(scope, branchId)
  if (unique.length === 0) return

  const rows = await db
    .select({ id: branches.id })
    .from(branches)
    .innerJoin(activities, and(
      eq(activities.tenantId, branches.tenantId),
      eq(activities.id, branches.activityId),
    ))
    .where(and(
      eq(branches.tenantId, tenantId),
      inArray(branches.id, unique),
      eq(branches.isActive, true),
      eq(activities.isActive, true),
      eq(activities.businessType, 'restaurant'),
    ))
  const configurable = new Set(rows.map((row) => row.id))
  for (const branchId of unique) {
    if (!configurable.has(branchId)) abortRefusal('PLATFORM_INELIGIBLE')
  }
}

/**
 * The platform a cashier may take an order for in one branch, or the typed
 * `PLATFORM_INACTIVE` refusal: a disabled platform and a disabled branch
 * assignment read the same to the caller, and the open orders of the branch
 * are never rewritten by the disable.
 */
export async function requireActiveDeliveryPlatform(
  db: TenantDb,
  args: {
    tenantId: string
    scope: BranchScope
    platformId: string
    branchId: string
  },
): Promise<PlatformRow> {
  const platform = await findScopedPlatformById(db, args.tenantId, args.platformId)
  if (!platform || !platform.active) abortRefusal('PLATFORM_INACTIVE')
  const config = await findScopedPlatformBranchConfig(
    db,
    args.tenantId,
    args.scope,
    args.platformId,
    args.branchId,
  )
  if (!config || !config.enabled) abortRefusal('PLATFORM_INACTIVE')
  return platform
}

/** The catalogue the owner configures: the eligible branches of the tenant and every platform with its branch rows.
 *
 * The read is branch-filtered by the scope of the caller (disposition F): the
 * branch list carries only the branches the caller may act in — active
 * branches of an active restaurant activity — and the platform rows are
 * filtered to those branches the same way. A company-scoped owner reads the
 * whole catalogue; a scoped reader sees only its own branches.
 */
export async function readDeliveryPlatformCatalogue(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope,
): Promise<DeliveryPlatformCatalogue> {
  const branchRows = await db
    .select({ id: branches.id, name: branches.name })
    .from(branches)
    .innerJoin(activities, and(
      eq(activities.tenantId, branches.tenantId),
      eq(activities.id, branches.activityId),
    ))
    .where(and(
      eq(branches.tenantId, tenantId),
      eq(branches.isActive, true),
      eq(activities.isActive, true),
      eq(activities.businessType, 'restaurant'),
      branchFilter(scope, branches.id),
    ))
    .orderBy(branches.name, branches.id)
  const branchIds = branchRows.map((branch) => branch.id)
  const platforms = await db
    .select()
    .from(restaurantDeliveryPlatforms)
    .where(eq(restaurantDeliveryPlatforms.tenantId, tenantId))
    .orderBy(restaurantDeliveryPlatforms.name, restaurantDeliveryPlatforms.id)
  const configs = branchIds.length > 0
    ? await db
      .select()
      .from(restaurantDeliveryPlatformBranches)
      .where(and(
        eq(restaurantDeliveryPlatformBranches.tenantId, tenantId),
        inArray(restaurantDeliveryPlatformBranches.branchId, branchIds),
        branchFilter(scope, restaurantDeliveryPlatformBranches.branchId),
      ))
      .orderBy(restaurantDeliveryPlatformBranches.platformId, restaurantDeliveryPlatformBranches.branchId)
    : []

  const rowsByPlatform = new Map<string, typeof configs>()
  for (const row of configs) {
    const rows = rowsByPlatform.get(row.platformId)
    if (rows) rows.push(row)
    else rowsByPlatform.set(row.platformId, [row])
  }
  return {
    branches: branchRows,
    platforms: platforms.map((platform) => ({
      id: platform.id,
      name: platform.name,
      active: platform.active,
      revision: platform.revision,
      branches: (rowsByPlatform.get(platform.id) ?? []).map((row) => ({
        branchId: row.branchId,
        enabled: row.enabled,
        commissionPercent: commissionPercentOf(row.commissionBps),
        revision: row.revision,
      })),
    })),
  }
}

/**
 * One platform of the catalogue, freshly read after its write.
 *
 * Mirrors `readDeliveryPlatformCatalogue` (disposition F): the returned branch
 * rows are restricted to the caller's scope and to active branches of an
 * active restaurant activity of the tenant. A disabled assignment
 * (`enabled = false`) stays visible; a branch that left the eligible set is
 * hidden here while its stored terms remain untouched.
 */
async function readDeliveryPlatformPayload(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope,
  platformId: string,
): Promise<DeliveryPlatformCataloguePlatform> {
  const [platform] = await db
    .select()
    .from(restaurantDeliveryPlatforms)
    .where(and(
      eq(restaurantDeliveryPlatforms.tenantId, tenantId),
      eq(restaurantDeliveryPlatforms.id, platformId),
    ))
    .limit(1)
  const rows = await db
    .select({
      branchId: restaurantDeliveryPlatformBranches.branchId,
      enabled: restaurantDeliveryPlatformBranches.enabled,
      commissionBps: restaurantDeliveryPlatformBranches.commissionBps,
      revision: restaurantDeliveryPlatformBranches.revision,
    })
    .from(restaurantDeliveryPlatformBranches)
    .innerJoin(branches, and(
      eq(branches.tenantId, restaurantDeliveryPlatformBranches.tenantId),
      eq(branches.id, restaurantDeliveryPlatformBranches.branchId),
    ))
    .innerJoin(activities, and(
      eq(activities.tenantId, branches.tenantId),
      eq(activities.id, branches.activityId),
    ))
    .where(and(
      eq(restaurantDeliveryPlatformBranches.tenantId, tenantId),
      eq(restaurantDeliveryPlatformBranches.platformId, platformId),
      eq(branches.tenantId, tenantId),
      eq(branches.isActive, true),
      eq(activities.tenantId, tenantId),
      eq(activities.isActive, true),
      eq(activities.businessType, 'restaurant'),
      branchFilter(scope, branches.id),
    ))
    .orderBy(restaurantDeliveryPlatformBranches.branchId)
  return {
    id: platform.id,
    name: platform.name,
    active: platform.active,
    revision: platform.revision,
    branches: rows.map((row) => ({
      branchId: row.branchId,
      enabled: row.enabled,
      commissionPercent: commissionPercentOf(row.commissionBps),
      revision: row.revision,
    })),
  }
}

/**
 * Creates a platform and the branch rows it is born with. Lock order (slot 2c
 * of docs/pospay/LOCK_ORDER.md): `tenants FOR KEY SHARE`, the branch reads,
 * then the parent row and its assignments sorted by
 * `(platform_id, branch_id)`. The audit row of `logActivityTx` closes the
 * transaction: an audit that cannot be written rolls the whole creation back.
 */
export async function createDeliveryPlatform(
  db: TenantDb,
  args: {
    tenantId: string
    userId: string
    scope: BranchScope
    input: DeliveryPlatformInput
  },
): Promise<DeliveryPlatformCataloguePlatform> {
  await lockTenantKeyShare(db, args.tenantId)
  await assertConfigurableBranches(
    db,
    args.tenantId,
    args.scope,
    args.input.branches.map((branch) => branch.branchId),
  )

  let platform
  try {
    [platform] = await db
      .insert(restaurantDeliveryPlatforms)
      .values({
        tenantId: args.tenantId,
        name: args.input.name,
        nameKey: args.input.nameKey,
        active: args.input.active,
        createdBy: args.userId,
        updatedBy: args.userId,
      })
      .returning()
  } catch (error) {
    if (isPlatformNameDuplicateError(error)) abortRefusal('PLATFORM_ALREADY_EXISTS')
    throw error
  }

  const sorted = [...args.input.branches].sort((a, b) => (a.branchId < b.branchId ? -1 : 1))
  const rows = sorted.length > 0
    ? await db
      .insert(restaurantDeliveryPlatformBranches)
      .values(sorted.map((branch) => ({
        tenantId: args.tenantId,
        platformId: platform.id,
        branchId: branch.branchId,
        enabled: branch.enabled,
        commissionBps: branch.commissionBps,
        updatedBy: args.userId,
      })))
      .returning()
    : []

  await logActivityTx(db, {
    tenantId: args.tenantId,
    userId: args.userId,
    action: 'create',
    entityType: 'delivery_platform',
    entityId: platform.id,
    entityName: platform.name,
    metadata: {
      before: null,
      after: {
        name: platform.name,
        active: platform.active,
        revision: platform.revision,
        branches: rows.map((row) => ({
          branchId: row.branchId,
          enabled: row.enabled,
          commissionBps: row.commissionBps,
        })),
      },
      branchIds: rows.map((row) => row.branchId),
    },
  })

  return readDeliveryPlatformPayload(db, args.tenantId, args.scope, platform.id)
}

/**
 * Applies one owner change to a platform. Lock order (slot 2c): `tenants FOR
 * KEY SHARE`, the parent platform row `FOR UPDATE`, the targeted branch rows
 * `FOR UPDATE` sorted by `(platform_id, branch_id)`, then the writes and the
 * audit row (slot 12).
 *
 * AC-081: every accepted change — including one that touches branches only —
 * checks the parent revision the owner read, checks the revision of every
 * targeted branch row, and raises `restaurant_delivery_platforms.revision` by
 * one atomically with the rows it changes. A branch row without an
 * `expectedRevision` is an add: it inserts the row when the branch has none
 * and conflicts when the branch already has one.
 */
export async function updateDeliveryPlatform(
  db: TenantDb,
  args: {
    tenantId: string
    userId: string
    scope: BranchScope
    platformId: string
    input: DeliveryPlatformUpdateInput
  },
): Promise<DeliveryPlatformCataloguePlatform> {
  await lockTenantKeyShare(db, args.tenantId)
  if (!PLATFORM_ID_PATTERN.test(args.platformId)) abortRefusal('PLATFORM_NOT_FOUND')

  const [platform] = await db
    .select()
    .from(restaurantDeliveryPlatforms)
    .where(and(
      eq(restaurantDeliveryPlatforms.tenantId, args.tenantId),
      eq(restaurantDeliveryPlatforms.id, args.platformId),
    ))
    .for('update')
    .limit(1)
  if (!platform) abortRefusal('PLATFORM_NOT_FOUND')
  if (platform.revision !== args.input.expectedRevision) conflict()

  const branchWrites = args.input.branches ?? []
  await assertConfigurableBranches(
    db,
    args.tenantId,
    args.scope,
    branchWrites.map((branch) => branch.branchId),
  )

  const existingRows = branchWrites.length > 0
    ? await db
      .select()
      .from(restaurantDeliveryPlatformBranches)
      .where(and(
        eq(restaurantDeliveryPlatformBranches.tenantId, args.tenantId),
        eq(restaurantDeliveryPlatformBranches.platformId, args.platformId),
        inArray(restaurantDeliveryPlatformBranches.branchId, branchWrites.map((branch) => branch.branchId)),
      ))
      .orderBy(restaurantDeliveryPlatformBranches.branchId)
      .for('update')
    : []
  const existingByBranch = new Map(existingRows.map((row) => [row.branchId, row]))

  interface BranchPlan {
    branchId: string
    existing: (typeof existingRows)[number] | null
    enabled: boolean
    commissionBps: number
  }
  const plans: BranchPlan[] = []
  for (const write of branchWrites) {
    const existing = existingByBranch.get(write.branchId) ?? null
    const addIntent = write.expectedRevision === null || write.expectedRevision === 0
    if (existing) {
      if (addIntent || write.expectedRevision !== existing.revision) conflict()
      plans.push({
        branchId: write.branchId,
        existing,
        enabled: write.enabled ?? existing.enabled,
        commissionBps: write.commissionBps ?? existing.commissionBps,
      })
      continue
    }
    if (!addIntent) conflict()
    if (write.commissionBps === undefined) {
      abortRefusal('PLATFORM_RATE_INVALID', 'commissionPercent is required when a platform gains a new branch')
    }
    plans.push({ branchId: write.branchId, existing: null, enabled: write.enabled ?? true, commissionBps: write.commissionBps })
  }

  const changed = plans.filter((plan) => plan.existing === null
    || plan.existing.enabled !== plan.enabled
    || plan.existing.commissionBps !== plan.commissionBps)

  const inserted = changed.filter((plan) => plan.existing === null)
    .sort((a, b) => (a.branchId < b.branchId ? -1 : 1))
  if (inserted.length > 0) {
    await db
      .insert(restaurantDeliveryPlatformBranches)
      .values(inserted.map((plan) => ({
        tenantId: args.tenantId,
        platformId: args.platformId,
        branchId: plan.branchId,
        enabled: plan.enabled,
        commissionBps: plan.commissionBps,
        updatedBy: args.userId,
      })))
  }
  const updated = changed.filter((plan) => plan.existing !== null)
    .sort((a, b) => (a.branchId < b.branchId ? -1 : 1))
  for (const plan of updated) {
    await db
      .update(restaurantDeliveryPlatformBranches)
      .set({
        enabled: plan.enabled,
        commissionBps: plan.commissionBps,
        revision: plan.existing!.revision + 1,
        updatedBy: args.userId,
        updatedAt: new Date(),
      })
      .where(and(
        eq(restaurantDeliveryPlatformBranches.tenantId, args.tenantId),
        eq(restaurantDeliveryPlatformBranches.platformId, args.platformId),
        eq(restaurantDeliveryPlatformBranches.branchId, plan.branchId),
      ))
  }

  let updatedPlatform
  try {
    [updatedPlatform] = await db
      .update(restaurantDeliveryPlatforms)
      .set({
        ...(args.input.name !== undefined && { name: args.input.name, nameKey: args.input.nameKey }),
        ...(args.input.active !== undefined && { active: args.input.active }),
        revision: platform.revision + 1,
        updatedBy: args.userId,
        updatedAt: new Date(),
      })
      .where(and(
        eq(restaurantDeliveryPlatforms.tenantId, args.tenantId),
        eq(restaurantDeliveryPlatforms.id, args.platformId),
      ))
      .returning()
  } catch (error) {
    // A rename that lands on the canonical name of another platform — active
    // or disabled alike (AC-005) — is the duplicate refusal, never a fault.
    if (isPlatformNameDuplicateError(error)) abortRefusal('PLATFORM_ALREADY_EXISTS')
    throw error
  }

  await logActivityTx(db, {
    tenantId: args.tenantId,
    userId: args.userId,
    action: 'update',
    entityType: 'delivery_platform',
    entityId: platform.id,
    entityName: updatedPlatform.name,
    metadata: {
      branchIds: changed.map((plan) => plan.branchId),
      before: {
        revision: platform.revision,
        ...(args.input.name !== undefined && { name: platform.name }),
        ...(args.input.active !== undefined && { active: platform.active }),
        branches: changed
          .filter((plan) => plan.existing !== null)
          .map((plan) => ({
            branchId: plan.branchId,
            enabled: plan.existing!.enabled,
            commissionBps: plan.existing!.commissionBps,
          })),
      },
      after: {
        revision: updatedPlatform.revision,
        ...(args.input.name !== undefined && { name: updatedPlatform.name }),
        ...(args.input.active !== undefined && { active: updatedPlatform.active }),
        branches: changed.map((plan) => ({
          branchId: plan.branchId,
          enabled: plan.enabled,
          commissionBps: plan.commissionBps,
        })),
      },
    },
  })

  return readDeliveryPlatformPayload(db, args.tenantId, args.scope, args.platformId)
}
