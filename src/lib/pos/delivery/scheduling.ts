/**
 * Scheduled-service rejection for delivery requests (spec FR-026; T034).
 *
 * Delivery is immediate only. Any request that names a future service time is
 * refused with DELIVERY_SCHEDULING_UNSUPPORTED before it can create a
 * commitment, including requests accompanied by exceptions. Dispatch ETA
 * fields (estimatedDeliveryTime, eta, driverEta) remain dispatch information
 * and are never treated as scheduled service.
 */
import { z } from 'zod'

export const DELIVERY_SCHEDULING_REFUSAL_CODE = 'DELIVERY_SCHEDULING_UNSUPPORTED' as const
export const DELIVERY_SCHEDULING_MESSAGE =
  'DELIVERY_SCHEDULING_UNSUPPORTED: Scheduled delivery service is not supported; delivery is immediate only.'

const ALLOWED_DISPATCH_FIELDS = new Set([
  'eta',
  'drivereta',
  'estimateddeliverytime',
  'estimateddeliveryat',
  'deliveryeta',
])

const FORBIDDEN_EXACT_FIELDS = new Set([
  'deliveryat',
  'deliverydate',
  'deliverytime',
  'deliverydatetime',
  'deliverywindow',
  'deliverywindowstart',
  'deliverywindowend',
  'deliveryscheduledat',
  'deliveryscheduledfor',
  'deliveryrequestedat',
  'deliveryrequestedfor',
  'requestedat',
  'requestedfor',
  'requesteddate',
  'requestedtime',
  'requesteddeliveryat',
  'requesteddeliverydate',
  'requesteddeliverytime',
  'serviceat',
  'servicetime',
  'servicedatetime',
  'servicefor',
  'fulfilat',
  'fulfillat',
  'fulfilmentat',
  'fulfillmentat',
  'preorder',
  'preorders',
  'preorderservice',
  'ispreorder',
  'isscheduled',
  'futureat',
  'futuretime',
  'futuredate',
  'pickupat',
  'pickuptime',
  'pickupdatetime',
])

const FORBIDDEN_PREFIXES = [
  'scheduled',
  'schedule',
  'requesteddelivery',
  'serviceon',
]

function normalizedKey(key: string): string {
  return key.replace(/[_\-\s]/g, '').toLowerCase()
}

/** Whether a field name represents requested future service. */
export function isScheduledServiceField(key: string): boolean {
  const normalized = normalizedKey(key)
  if (!normalized) return false
  if (ALLOWED_DISPATCH_FIELDS.has(normalized)) return false
  if (FORBIDDEN_EXACT_FIELDS.has(normalized)) return true
  return FORBIDDEN_PREFIXES.some((prefix) => normalized.startsWith(prefix))
}

export interface ScheduledServiceInputMatch {
  field: string
  path: string[]
}

/** Find the first scheduling field anywhere in a request payload. */
export function findScheduledServiceInput(
  value: unknown,
  path: string[] = [],
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): ScheduledServiceInputMatch | null {
  if (depth > 8 || value === null || typeof value !== 'object') return null
  if (seen.has(value as object)) return null
  seen.add(value as object)
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const match = findScheduledServiceInput(value[index], [...path, String(index)], depth + 1, seen)
      if (match) return match
    }
    return null
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (isScheduledServiceField(key)) {
      return { field: key, path: [...path, key] }
    }
    if (nested !== null && typeof nested === 'object') {
      const match = findScheduledServiceInput(nested, [...path, key], depth + 1, seen)
      if (match) return match
    }
  }
  return null
}

type ShapeOf<T extends z.ZodTypeAny> = T extends { shape: infer S } ? { shape: S } : unknown

/**
 * Wrap a schema so that unknown scheduling fields are refused with the stable
 * scheduling code before normal parsing could strip or ignore them. An object
 * schema keeps its `shape` so existing shape consumers stay valid.
 */
export function withScheduledServiceGuard<T extends z.ZodTypeAny>(
  schema: T,
): z.ZodType<z.output<T>> & ShapeOf<T> {
  const guarded = z.unknown().transform((raw, ctx) => {
    const match = findScheduledServiceInput(raw)
    if (match) {
      ctx.issues.push({
        code: 'custom',
        path: match.path,
        message: DELIVERY_SCHEDULING_MESSAGE,
        params: { code: DELIVERY_SCHEDULING_REFUSAL_CODE },
        input: raw,
      })
      return z.NEVER
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.issues.push({ ...issue, input: undefined })
      }
      return z.NEVER
    }
    return parsed.data
  }) as unknown as z.ZodType<z.output<T>> & ShapeOf<T>
  if (schema && typeof schema === 'object' && 'shape' in schema) {
    ;(guarded as unknown as { shape: unknown }).shape =
      (schema as unknown as { shape: unknown }).shape
  }
  return guarded
}
