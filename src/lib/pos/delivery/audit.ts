/**
 * Transactional audit construction for branch delivery policy changes
 * (spec FR-035; plan §5.5, T021).
 *
 * The audit rows belong to the configuration transaction: a failure to record
 * the event rolls the publication back with it.
 */
import type { TenantDb } from '@/lib/db/tenant-context'
import { logActivityTx } from '@/lib/utils/activity-log'
import type {
  DeliveryDayHours,
  DeliveryPolicyMode,
  MinimumWaiverEvidence,
  DeliveryTimeIntervalEvidence,
  WeeklyHours,
} from './types'

export const DELIVERY_POLICY_AUDIT_ENTITY = 'restaurant_delivery_policy'
export const RESTAURANT_ORDER_AUDIT_ENTITY = 'restaurant_order'

export type DeliveryPolicyAuditOperation =
  | 'delivery.policy.publish'
  | 'delivery.policy.activate'
  | 'delivery.policy.deactivate'

export interface DeliveryPolicyAuditArea {
  id?: string
  nameAr: string
  nameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
}

export interface DeliveryPolicyAuditCalendarException {
  localDate: string
  hours: DeliveryDayHours
}

export interface DeliveryPolicyAuditInput {
  tenantId: string
  branchId: string
  branchCode: string
  branchName: string
  actorUserId: string
  previous: { revision: number; isActive: boolean } | null
  next: {
    revision: number
    isActive: boolean
    activatedAt: Date | null
    weeklyHours: WeeklyHours | null
    areas: ReadonlyArray<DeliveryPolicyAuditArea>
    calendarExceptions: ReadonlyArray<DeliveryPolicyAuditCalendarException>
  }
  operations: ReadonlyArray<DeliveryPolicyAuditOperation>
  occurredAt?: Date
}

/** The operation metadata recorded for one policy event. */
export function buildDeliveryPolicyAuditMetadata(
  input: DeliveryPolicyAuditInput,
  operation: DeliveryPolicyAuditOperation,
): Record<string, unknown> {
  return {
    operation,
    branchId: input.branchId,
    branchCode: input.branchCode,
    previousRevision: input.previous?.revision ?? 0,
    revision: input.next.revision,
    previousActive: input.previous?.isActive ?? false,
    isActive: input.next.isActive,
    activatedAt: input.next.activatedAt ? input.next.activatedAt.toISOString() : null,
    weeklyHours: input.next.weeklyHours,
    areas: input.next.areas.map((area) => ({
      id: area.id ?? null,
      nameAr: area.nameAr,
      nameEn: area.nameEn,
      fee: area.fee,
      minimumOrder: area.minimumOrder,
      freeDeliveryFrom: area.freeDeliveryFrom,
      isActive: area.isActive,
    })),
    areaCount: input.next.areas.length,
    activeAreaCount: input.next.areas.filter((area) => area.isActive).length,
    calendarExceptions: input.next.calendarExceptions.map((exception) => ({
      localDate: exception.localDate,
      hours: exception.hours,
    })),
    calendarExceptionCount: input.next.calendarExceptions.length,
  }
}

export interface DeliveryAcceptanceAuditInput {
  tenantId: string
  branchId: string
  actorUserId: string
  orderId: string
  orderNo: string
  decisionRevision: number
  policyMode: DeliveryPolicyMode
  policyRevision: number | null
  currency: string
  timeZone: string | null
  areaId: string | null
  areaNameAr: string | null
  areaNameEn: string | null
  uncoveredDestination: string | null
  interval: DeliveryTimeIntervalEvidence | null
  eligibleAmount: string | null
  minimumOrder: string | null
  shortfall: string | null
  baseFee: string | null
  freeDeliveryFrom: string | null
  ordinaryFee: string | null
  deliveryFee: string
  amountDue: string | null
  quoteFingerprint: string | null
  exceptionTypes: readonly string[]
  exception?: {
    reason: string
    confirmationId?: string
    minimumWaiver?: MinimumWaiverEvidence
    cutoffLocal: string | null
    closingLocal: string | null
  }
  occurredAt?: Date
}

/**
 * Record the transactional acceptance evidence of one delivery order (FR-024,
 * FR-035). The audit carries the commercial decision and never the customer
 * address, phone or notes.
 */
export async function recordDeliveryAcceptanceAudit(
  tx: Pick<TenantDb, 'insert'>,
  input: DeliveryAcceptanceAuditInput,
): Promise<void> {
  const event = {
    ...(input.occurredAt ? { createdAt: input.occurredAt } : {}),
    tenantId: input.tenantId,
    userId: input.actorUserId,
    action: 'update' as const,
    entityType: RESTAURANT_ORDER_AUDIT_ENTITY,
    entityId: input.orderId,
    entityName: input.orderNo,
    description: `delivery.accept for order ${input.orderNo}`,
    metadata: {
      operation: 'delivery.accept',
      branchId: input.branchId,
      decisionRevision: input.decisionRevision,
      policyMode: input.policyMode,
      policyRevision: input.policyRevision,
      currency: input.currency,
      timeZone: input.timeZone,
      areaId: input.areaId,
      areaNameAr: input.areaNameAr,
      areaNameEn: input.areaNameEn,
      uncoveredDestination: input.uncoveredDestination,
      interval: input.interval,
      eligibleAmount: input.eligibleAmount,
      minimumOrder: input.minimumOrder,
      shortfall: input.shortfall,
      baseFee: input.baseFee,
      freeDeliveryFrom: input.freeDeliveryFrom,
      ordinaryFee: input.ordinaryFee,
      deliveryFee: input.deliveryFee,
      amountDue: input.amountDue,
      quoteFingerprint: input.quoteFingerprint,
      exceptionTypes: [...input.exceptionTypes],
    },
  }
  await logActivityTx(tx, event)
  if (input.exception) {
    await logActivityTx(tx, {
      ...event,
      description: `delivery.exception for order ${input.orderNo}`,
      metadata: {
        ...event.metadata,
        ...input.exception,
        operation: 'delivery.exception',
        previousFee: input.ordinaryFee,
        finalFee: input.deliveryFee,
        occurredAt: input.occurredAt?.toISOString(),
      },
    })
  }
}

/** Write one activity row per operation through the committing transaction. */
export async function recordDeliveryPolicyAudit(
  tx: Pick<TenantDb, 'insert'>,
  input: DeliveryPolicyAuditInput,
): Promise<void> {
  for (const operation of input.operations) {
    await logActivityTx(tx, {
      ...(input.occurredAt ? { createdAt: input.occurredAt } : {}),
      tenantId: input.tenantId,
      userId: input.actorUserId,
      action: operation === 'delivery.policy.publish' ? 'update' : 'status_change',
      entityType: DELIVERY_POLICY_AUDIT_ENTITY,
      entityId: input.branchId,
      entityName: input.branchCode || input.branchName,
      description: `${operation} for branch ${input.branchCode || input.branchName}`,
      metadata: buildDeliveryPolicyAuditMetadata(input, operation),
    })
  }
}
