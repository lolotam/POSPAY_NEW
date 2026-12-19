import { z } from 'zod'
import {
  SERVICE_CHARGE_ORIGINAL_POSTING_MISSING,
  SERVICE_CHARGE_REFUSAL_STATUS,
  isServiceChargeRefusalCode,
  type ServiceChargeRefusalCode,
} from '@/lib/pos/refusal'
import {
  GCC_SERVICE_CURRENCIES,
  SERVICE_CHARGE_REASON_MAX_LENGTH,
  formatServicePercentage,
  parseServicePercentage,
} from '@/lib/pos/restaurant-service-charge'

export { SERVICE_CHARGE_ORIGINAL_POSTING_MISSING }

const serviceMoney = z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/)
const revisionText = /^(0|[1-9]\d{0,18})$/
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export interface ServiceChargeInputRefusal {
  ok: false
  status: number
  code?: ServiceChargeRefusalCode
  error: string
}

const refuse = (code: ServiceChargeRefusalCode, message?: string): ServiceChargeInputRefusal => ({
  ok: false, status: SERVICE_CHARGE_REFUSAL_STATUS[code], code, error: message ?? code,
})

export const SERVICE_CHARGE_SETTINGS_ALLOWED_KEYS = ['enabled', 'percentage', 'expectedRevision'] as const
export const SERVICE_CHARGE_OVERRIDE_KEYS = [
  'serviceCharge', 'serviceChargeEnabled', 'serviceChargeRateBps', 'serviceChargeAmount',
  'serviceAmount', 'serviceBase', 'serviceRate', 'serviceRateBps', 'servicePolicyRevision',
  'serviceRemovalId', 'rateBps', 'rate', 'amount', 'removedAmount', 'removalId',
  'removed', 'restore', 'restoreService', 'actor', 'userId', 'branchId', 'accountId',
  'auditTime', 'policyRevision', 'removedAt',
] as const
const OVERRIDE = new Set<string>(SERVICE_CHARGE_OVERRIDE_KEYS)

export const serviceChargeUpdateSchema = z.object({
  enabled: z.boolean(),
  percentage: z.string().max(16).nullable().optional(),
  expectedRevision: z.union([
    z.string().regex(revisionText),
    z.number().int().nonnegative().transform((value) => String(value)),
  ]),
}).strict()

export type ServiceChargeSettingsParse =
  | { ok: true; value: { enabled: boolean; rateBps: number | null; percentage: string | null; expectedRevision: string } }
  | ServiceChargeInputRefusal

/** Strict parser of PUT /api/tenant/service-charge with the stable rate code. */
export function parseServiceChargeSettingsInput(raw: unknown): ServiceChargeSettingsParse {
  if (!isRecord(raw)) return refuse('SERVICE_CHARGE_RATE_INVALID', 'Invalid service charge settings')
  for (const key of Object.keys(raw)) {
    if (OVERRIDE.has(key)) return refuse('SERVICE_CHARGE_OVERRIDE_FORBIDDEN')
    if (!(SERVICE_CHARGE_SETTINGS_ALLOWED_KEYS as readonly string[]).includes(key)) {
      return refuse('SERVICE_CHARGE_RATE_INVALID', 'Invalid service charge settings')
    }
  }
  if (typeof raw.enabled !== 'boolean') return refuse('SERVICE_CHARGE_RATE_INVALID', 'Invalid service charge settings')
  let expectedRevision: string
  if (typeof raw.expectedRevision === 'string' && revisionText.test(raw.expectedRevision)) {
    expectedRevision = raw.expectedRevision
  } else if (typeof raw.expectedRevision === 'number' && Number.isSafeInteger(raw.expectedRevision) && raw.expectedRevision >= 0) {
    expectedRevision = String(raw.expectedRevision)
  } else {
    return { ok: false, status: 400, error: 'Invalid expectedRevision' }
  }
  const percentage = raw.percentage
  let rateBps: number | null = null
  if (percentage !== undefined && percentage !== null) {
    const parsed = parseServicePercentage(percentage)
    if (!parsed.ok) return refuse('SERVICE_CHARGE_RATE_INVALID')
    if (raw.enabled) rateBps = parsed.bps
  } else if (raw.enabled) {
    return refuse('SERVICE_CHARGE_RATE_INVALID')
  }
  return {
    ok: true,
    value: {
      enabled: raw.enabled,
      rateBps,
      percentage: rateBps === null ? null : formatServicePercentage(rateBps),
      expectedRevision,
    },
  }
}

export type RemovalReasonParse = { ok: true; value: string } | ServiceChargeInputRefusal

/** Trimmed mandatory reason of 1..500 characters. */
export function normalizeRemovalReason(value: unknown): RemovalReasonParse {
  if (value === undefined || value === null) return refuse('SERVICE_CHARGE_REASON_REQUIRED')
  if (typeof value !== 'string') return refuse('SERVICE_CHARGE_REASON_INVALID')
  const trimmed = value.trim()
  if (!trimmed) return refuse('SERVICE_CHARGE_REASON_REQUIRED')
  if (Array.from(trimmed).length > SERVICE_CHARGE_REASON_MAX_LENGTH) {
    return refuse('SERVICE_CHARGE_REASON_INVALID')
  }
  return { ok: true, value: trimmed }
}

export const ONLINE_SERVICE_REMOVAL_ALLOWED_KEYS = ['expectedUpdatedAt', 'reason'] as const

export const onlineServiceRemoveSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  reason: z.string(),
}).strict()

export type OnlineServiceRemovalParse =
  | { ok: true; value: { expectedUpdatedAt: string; reason: string } }
  | ServiceChargeInputRefusal

/** Strict online removal body: only the expected version and the reason are accepted. */
export function parseOnlineServiceRemovalInput(raw: unknown): OnlineServiceRemovalParse {
  if (!isRecord(raw)) return { ok: false, status: 400, error: 'Invalid removal request' }
  for (const key of Object.keys(raw)) {
    if (!(ONLINE_SERVICE_REMOVAL_ALLOWED_KEYS as readonly string[]).includes(key)) {
      return refuse('SERVICE_CHARGE_OVERRIDE_FORBIDDEN')
    }
  }
  const reason = normalizeRemovalReason(raw.reason)
  if (!reason.ok) return reason
  if (typeof raw.expectedUpdatedAt !== 'string' ||
      !z.string().datetime().safeParse(raw.expectedUpdatedAt).success) {
    return { ok: false, status: 400, error: 'Invalid expectedUpdatedAt' }
  }
  return { ok: true, value: { expectedUpdatedAt: raw.expectedUpdatedAt, reason: reason.value } }
}

/** Immutable offline service.remove body (plan section 6.2). */
export const offlineServiceRemoveBody = z.object({
  reason: z.string(),
  removedAmount: serviceMoney,
  currency: z.enum(GCC_SERVICE_CURRENCIES),
  serviceBase: serviceMoney,
  serviceRateBps: z.number().int().min(1).max(10000),
  policyRevision: z.string().regex(revisionText),
  beforeTotal: serviceMoney,
  afterTotal: serviceMoney,
  localRevision: z.number().int().nonnegative(),
  billEvidenceDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
export type OfflineServiceRemoveBody = z.infer<typeof offlineServiceRemoveBody>

export type OfflineServiceRemoveParse =
  | { ok: true; value: OfflineServiceRemoveBody }
  | ServiceChargeInputRefusal

/** Validates the offline removal body; reason errors keep their specific codes. */
export function parseOfflineServiceRemoveBody(raw: unknown): OfflineServiceRemoveParse {
  if (!isRecord(raw)) return refuse('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
  const reason = normalizeRemovalReason(raw.reason)
  if (!reason.ok) return reason
  const parsed = offlineServiceRemoveBody.safeParse({ ...raw, reason: reason.value })
  if (!parsed.success) return refuse('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
  return { ok: true, value: parsed.data }
}

/** Durable accounting marker helper: the marker is never a refusal. */
export function isServiceChargeAccountingMarker(value: unknown): value is typeof SERVICE_CHARGE_ORIGINAL_POSTING_MISSING {
  return value === SERVICE_CHARGE_ORIGINAL_POSTING_MISSING
}

export function isServiceChargeRefusal(value: unknown): value is ServiceChargeRefusalCode {
  return typeof value === 'string' && isServiceChargeRefusalCode(value)
}
