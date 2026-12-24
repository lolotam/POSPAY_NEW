/**
 * Authoritative branch delivery policy storage and publication (spec FR-001 to
 * FR-005; plan §5.2, §8.2, §6.5; T020).
 *
 * Every configuration write takes slot 2b FOR UPDATE through the shared lock
 * helper, checks the expected revision, writes the policy, its areas and its
 * dated replacements in one transaction and records the transactional audit.
 */
import { and, asc, eq } from 'drizzle-orm'
import type { z } from 'zod'
import {
  activities,
  branches,
  restaurantDeliveryAreas,
  restaurantDeliveryCalendarExceptions,
  restaurantDeliveryPolicies,
  tenants,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { deliveryPolicyConfigSchema } from '@/lib/validation/schemas/restaurant-delivery'
import {
  duplicateActiveDeliveryAreaNames,
  normalizedDeliveryAreaIdentity,
  normalizeDeliveryAreaName,
} from './coverage'
import { lockDeliveryPolicy } from './locks'
import {
  recordDeliveryPolicyAudit,
  type DeliveryPolicyAuditOperation,
} from './audit'
import type { DeliveryDayHours, WeeklyHours } from './types'

export { normalizeDeliveryAreaName }

export type DeliveryPolicyConfig = z.infer<ReturnType<typeof deliveryPolicyConfigSchema>>

export type DeliveryPolicyRefusalCode =
  | 'DELIVERY_ZONE_INVALID'
  | 'DELIVERY_ZONE_OVERLAP'
  | 'DELIVERY_HOURS_INVALID'
  | 'DELIVERY_CONFIG_INCOMPLETE'

export interface DeliveryPolicyIssue {
  field: string
  message: string
}

export type DeliveryPolicyParseResult =
  | { ok: true; config: DeliveryPolicyConfig }
  | { ok: false; code: DeliveryPolicyRefusalCode; issues: DeliveryPolicyIssue[] }

/**
 * Classify validation issues of a configuration request into the stable
 * delivery refusal vocabulary of spec §7.
 */
export function classifyDeliveryPolicyIssues(
  issues: ReadonlyArray<{ field?: string; message?: string }>,
): DeliveryPolicyRefusalCode {
  const normalized = issues.map((issue) => ({
    field: issue.field ?? '',
    message: issue.message ?? '',
  }))
  if (normalized.some((issue) =>
    issue.message.includes('complete weekly calendar') ||
    issue.message.includes('at least one active delivery area')
  )) {
    return 'DELIVERY_CONFIG_INCOMPLETE'
  }
  if (normalized.some((issue) =>
    issue.field === 'weeklyHours' ||
    issue.field.startsWith('weeklyHours.') ||
    issue.field.startsWith('weeklyHours[') ||
    issue.field === 'calendarExceptions' ||
    issue.field.startsWith('calendarExceptions.')
  )) {
    return 'DELIVERY_HOURS_INVALID'
  }
  if (normalized.some((issue) =>
    (issue.field === 'areas' || issue.field.startsWith('areas.')) &&
    /unique|duplicate|overlap/i.test(issue.message)
  )) {
    return 'DELIVERY_ZONE_OVERLAP'
  }
  return 'DELIVERY_ZONE_INVALID'
}

/** Validate a complete configuration request for one company currency. */
export function parseDeliveryPolicyConfig(
  currency: string,
  input: unknown,
): DeliveryPolicyParseResult {
  let schema: ReturnType<typeof deliveryPolicyConfigSchema>
  try {
    schema = deliveryPolicyConfigSchema(currency)
  } catch {
    return {
      ok: false,
      code: 'DELIVERY_ZONE_INVALID',
      issues: [{ field: 'currency', message: 'Unsupported currency' }],
    }
  }
  const result = schema.safeParse(input)
  if (!result.success) {
    const issues: DeliveryPolicyIssue[] = result.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }))
    return { ok: false, code: classifyDeliveryPolicyIssues(issues), issues }
  }
  const duplicates = duplicateActiveDeliveryAreaNames(result.data.areas)
  if (duplicates.length > 0) {
    return {
      ok: false,
      code: 'DELIVERY_ZONE_OVERLAP',
      issues: duplicates.map((key) => ({
        field: 'areas',
        message: `Duplicate active delivery area: ${key}`,
      })),
    }
  }
  return { ok: true, config: result.data }
}

/** Effective time zone of a branch: the valid branch zone, else the valid tenant zone. */
export function effectiveDeliveryTimeZone(
  branchTimeZone: string | null | undefined,
  tenantTimeZone: string | null | undefined,
): string | null {
  const branch = typeof branchTimeZone === 'string' ? branchTimeZone.trim() : ''
  if (branch && isValidTimeZone(branch)) return branch
  const tenant = typeof tenantTimeZone === 'string' ? tenantTimeZone.trim() : ''
  if (tenant && isValidTimeZone(tenant)) return tenant
  return null
}

export interface DeliveryBranchContext {
  branchId: string
  branchName: string
  branchNameAr: string | null
  branchCode: string
  currency: string
  timeZone: string | null
}

export interface DeliveryPolicyAreaView {
  id: string
  nameAr: string
  nameEn: string
  normalizedNameAr: string
  normalizedNameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
}

export interface DeliveryCalendarExceptionView {
  localDate: string
  hours: DeliveryDayHours
}

export interface DeliveryPolicyView {
  branch: {
    id: string
    name: string
    nameAr: string | null
    code: string
  }
  currency: string
  timeZone: string | null
  revision: number
  isActive: boolean
  activatedAt: string | null
  weeklyHours: WeeklyHours | null
  areas: DeliveryPolicyAreaView[]
  calendarExceptions: DeliveryCalendarExceptionView[]
  updatedAt: string | null
  updatedBy: string | null
}

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

/**
 * Resolve the restaurant branch context (identity, currency and effective time
 * zone). A branch of another activity type has no delivery controls and is
 * reported as absent.
 */
export async function loadDeliveryBranchContext(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<DeliveryBranchContext | null> {
  const [row] = await tx
    .select({
      id: branches.id,
      name: branches.name,
      nameAr: branches.nameAr,
      code: branches.code,
      timezone: branches.timezone,
      activityBusinessType: activities.businessType,
      tenantTimezone: tenants.timezone,
      currency: tenants.currency,
    })
    .from(branches)
    .innerJoin(
      activities,
      and(eq(activities.tenantId, branches.tenantId), eq(activities.id, branches.activityId)),
    )
    .innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  if (!row || row.activityBusinessType !== 'restaurant') return null
  return {
    branchId: row.id,
    branchName: row.name,
    branchNameAr: row.nameAr,
    branchCode: row.code,
    currency: row.currency,
    timeZone: effectiveDeliveryTimeZone(row.timezone, row.tenantTimezone),
  }
}

/** Administrative view of the current configuration, or of an empty draft. */
export async function getDeliveryPolicyView(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
): Promise<DeliveryPolicyView | null> {
  const context = await loadDeliveryBranchContext(tx, tenantId, branchId)
  if (!context) return null

  const [policy] = await tx
    .select()
    .from(restaurantDeliveryPolicies)
    .where(
      and(
        eq(restaurantDeliveryPolicies.tenantId, tenantId),
        eq(restaurantDeliveryPolicies.branchId, branchId),
      ),
    )
    .limit(1)

  const areas = await tx
    .select()
    .from(restaurantDeliveryAreas)
    .where(
      and(
        eq(restaurantDeliveryAreas.tenantId, tenantId),
        eq(restaurantDeliveryAreas.branchId, branchId),
      ),
    )
    .orderBy(asc(restaurantDeliveryAreas.nameEn), asc(restaurantDeliveryAreas.id))

  const exceptions = await tx
    .select()
    .from(restaurantDeliveryCalendarExceptions)
    .where(
      and(
        eq(restaurantDeliveryCalendarExceptions.tenantId, tenantId),
        eq(restaurantDeliveryCalendarExceptions.branchId, branchId),
      ),
    )
    .orderBy(asc(restaurantDeliveryCalendarExceptions.localDate))

  return {
    branch: {
      id: context.branchId,
      name: context.branchName,
      nameAr: context.branchNameAr,
      code: context.branchCode,
    },
    currency: context.currency,
    timeZone: context.timeZone,
    revision: policy?.revision ?? 0,
    isActive: policy?.isActive ?? false,
    activatedAt: isoDate(policy?.activatedAt),
    weeklyHours: policy?.weeklyHours ?? null,
    areas: areas.map((area) => ({
      id: area.id,
      nameAr: area.nameAr,
      nameEn: area.nameEn,
      normalizedNameAr: area.normalizedNameAr,
      normalizedNameEn: area.normalizedNameEn,
      fee: area.fee,
      minimumOrder: area.minimumOrder,
      freeDeliveryFrom: area.freeDeliveryFrom,
      isActive: area.isActive,
    })),
    calendarExceptions: exceptions.map((exception) => ({
      localDate: exception.localDate,
      hours: exception.hours,
    })),
    updatedAt: isoDate(policy?.updatedAt),
    updatedBy: policy?.updatedBy ?? null,
  }
}

export type PublishDeliveryPolicyResult =
  | {
      kind: 'saved'
      view: DeliveryPolicyView
      revision: number
      previousRevision: number
      operations: DeliveryPolicyAuditOperation[]
    }
  | { kind: 'not_found' }
  | { kind: 'conflict'; currentRevision: number }
  | { kind: 'refused'; code: DeliveryPolicyRefusalCode; issues: DeliveryPolicyIssue[] }

export interface PublishDeliveryPolicyParams {
  tenantId: string
  branchId: string
  actorUserId: string
  config: DeliveryPolicyConfig
  now?: Date
}

/**
 * Publish a complete configuration atomically under slot 2b FOR UPDATE.
 *
 * The expected revision is checked after the lock is held. Areas keep their
 * stable identifiers; omitted areas are deactivated rather than removed so
 * accepted orders keep their references.
 */
export async function publishDeliveryPolicy(
  tx: TenantDb,
  params: PublishDeliveryPolicyParams,
): Promise<PublishDeliveryPolicyResult> {
  const { tenantId, branchId, actorUserId, config } = params
  const now = params.now ?? new Date()

  const lock = await lockDeliveryPolicy(tx, tenantId, branchId, 'update')
  if (!lock.branchFound) return { kind: 'not_found' }

  const context = await loadDeliveryBranchContext(tx, tenantId, branchId)
  if (!context) return { kind: 'not_found' }

  const previousRevision = lock.policy?.revision ?? 0
  if (config.expectedRevision !== previousRevision) {
    return { kind: 'conflict', currentRevision: previousRevision }
  }

  const duplicates = duplicateActiveDeliveryAreaNames(config.areas)
  if (duplicates.length > 0) {
    return {
      kind: 'refused',
      code: 'DELIVERY_ZONE_OVERLAP',
      issues: duplicates.map((key) => ({
        field: 'areas',
        message: `Duplicate active delivery area: ${key}`,
      })),
    }
  }

  const existingAreas = await tx
    .select()
    .from(restaurantDeliveryAreas)
    .where(
      and(
        eq(restaurantDeliveryAreas.tenantId, tenantId),
        eq(restaurantDeliveryAreas.branchId, branchId),
      ),
    )
  const existingById = new Map(existingAreas.map((area) => [area.id, area]))
  const submittedIds = new Set<string>()
  for (const area of config.areas) {
    if (area.id === undefined) continue
    if (submittedIds.has(area.id) || !existingById.has(area.id)) {
      return {
        kind: 'refused',
        code: 'DELIVERY_ZONE_INVALID',
        issues: [{
          field: 'areas',
          message: area.id && !existingById.has(area.id)
            ? 'Unknown delivery area for this branch'
            : 'A delivery area may be saved once',
        }],
      }
    }
    submittedIds.add(area.id)
  }

  const previousActive = lock.policy?.isActive ?? false
  const operations: DeliveryPolicyAuditOperation[] = ['delivery.policy.publish']
  if (config.isActive && !previousActive) operations.push('delivery.policy.activate')
  if (!config.isActive && previousActive) operations.push('delivery.policy.deactivate')

  const weeklyHours: WeeklyHours | null = config.weeklyHours
  const activatedAt: Date | null = config.isActive
    ? (previousActive && lock.policy?.activatedAt ? new Date(lock.policy.activatedAt) : now)
    : null

  let savedPolicy: typeof restaurantDeliveryPolicies.$inferSelect
  if (lock.policy) {
    const [updated] = await tx
      .update(restaurantDeliveryPolicies)
      .set({
        isActive: config.isActive,
        revision: previousRevision + 1,
        weeklyHours,
        activatedAt,
        updatedBy: actorUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(restaurantDeliveryPolicies.tenantId, tenantId),
          eq(restaurantDeliveryPolicies.branchId, branchId),
        ),
      )
      .returning()
    savedPolicy = updated
  } else {
    const [created] = await tx
      .insert(restaurantDeliveryPolicies)
      .values({
        tenantId,
        branchId,
        isActive: config.isActive,
        revision: 1,
        weeklyHours,
        activatedAt,
        updatedBy: actorUserId,
        updatedAt: now,
      })
      .returning()
    savedPolicy = created
  }

  // Deactivate first so renames and swaps never hit the partial unique indexes transiently.
  await tx
    .update(restaurantDeliveryAreas)
    .set({ isActive: false, updatedAt: now })
    .where(
      and(
        eq(restaurantDeliveryAreas.tenantId, tenantId),
        eq(restaurantDeliveryAreas.branchId, branchId),
        eq(restaurantDeliveryAreas.isActive, true),
      ),
    )

  for (const area of config.areas) {
    const identity = normalizedDeliveryAreaIdentity(area)
    const values = {
      nameAr: area.nameAr,
      nameEn: area.nameEn,
      normalizedNameAr: identity.normalizedNameAr,
      normalizedNameEn: identity.normalizedNameEn,
      fee: area.fee,
      minimumOrder: area.minimumOrder,
      freeDeliveryFrom: area.freeDeliveryFrom,
      isActive: area.isActive,
      updatedAt: now,
    }
    if (area.id !== undefined) {
      await tx
        .update(restaurantDeliveryAreas)
        .set(values)
        .where(
          and(
            eq(restaurantDeliveryAreas.tenantId, tenantId),
            eq(restaurantDeliveryAreas.branchId, branchId),
            eq(restaurantDeliveryAreas.id, area.id),
          ),
        )
    } else {
      await tx
        .insert(restaurantDeliveryAreas)
        .values({ tenantId, branchId, ...values })
    }
  }

  await tx
    .delete(restaurantDeliveryCalendarExceptions)
    .where(
      and(
        eq(restaurantDeliveryCalendarExceptions.tenantId, tenantId),
        eq(restaurantDeliveryCalendarExceptions.branchId, branchId),
      ),
    )
  if (config.calendarExceptions.length > 0) {
    await tx
      .insert(restaurantDeliveryCalendarExceptions)
      .values(
        config.calendarExceptions.map((exception) => ({
          tenantId,
          branchId,
          localDate: exception.localDate,
          hours: exception.hours,
          updatedAt: now,
        })),
      )
  }

  const view = await getDeliveryPolicyView(tx, tenantId, branchId)
  if (!view) return { kind: 'not_found' }

  await recordDeliveryPolicyAudit(tx, {
    tenantId,
    branchId,
    branchCode: context.branchCode,
    branchName: context.branchName,
    actorUserId,
    previous: lock.policy
      ? { revision: lock.policy.revision, isActive: lock.policy.isActive }
      : null,
    next: {
      revision: savedPolicy.revision,
      isActive: savedPolicy.isActive,
      activatedAt: savedPolicy.activatedAt ? new Date(savedPolicy.activatedAt) : null,
      weeklyHours: savedPolicy.weeklyHours,
      areas: view.areas,
      calendarExceptions: view.calendarExceptions,
    },
    operations,
    occurredAt: now,
  })

  return {
    kind: 'saved',
    view,
    revision: savedPolicy.revision,
    previousRevision,
    operations,
  }
}
