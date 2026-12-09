// Salon station 4.2: the rules that tell a product from a service.
//
// A service is something the company performs, not a good it keeps: it has a
// duration in minutes and it is never stock-tracked. The API routes, the
// import and the screens all use these rules, so they live in one place.

export const ITEM_KINDS = ['product', 'service'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const MIN_DURATION_MINUTES = 1
export const MAX_DURATION_MINUTES = 1440

/** Everything of an item that decides whether it may be a service. */
export interface ItemKindInput {
  kind?: string | null
  durationMinutes?: number | null
  trackStock?: boolean | null
  trackBatches?: boolean | null
  trackSerialNumbers?: boolean | null
  currentStock?: number | null
  minStock?: number | null
  reorderQty?: number | null
  binLocation?: string | null
}

export type ItemKindResult =
  | { ok: true; kind: ItemKind; durationMinutes: number | null }
  | { ok: false; error: string }

/**
 * Check the kind of an item and the fields that go with it.
 *
 * `existingKind` is the kind the item has today; it is used when the request
 * does not name a kind. A product never carries a duration, so the duration
 * of a product is cleared and the duration of a service has to be given.
 */
export function resolveItemKind(
  input: ItemKindInput,
  existingKind: ItemKind = 'product'
): ItemKindResult {
  const named = input.kind === undefined || input.kind === null
    ? ''
    : String(input.kind).trim().toLowerCase()

  const kind: ItemKind = named === '' ? existingKind : (named as ItemKind)

  if (kind !== 'product' && kind !== 'service') {
    return { ok: false, error: `Unknown item kind "${input.kind}". Use "product" or "service".` }
  }

  if (kind === 'service') {
    const duration = input.durationMinutes
    const durationGiven = duration !== undefined && duration !== null && Number.isFinite(duration)

    if (!durationGiven || duration < MIN_DURATION_MINUTES || duration > MAX_DURATION_MINUTES) {
      return {
        ok: false,
        error: `A service needs a duration between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`,
      }
    }

    if (input.trackStock === true || input.trackBatches === true || input.trackSerialNumbers === true) {
      return { ok: false, error: 'A service cannot track stock, batches or serial numbers.' }
    }

    const hasOpeningStock =
      (input.currentStock !== undefined && input.currentStock !== null && input.currentStock > 0) ||
      (input.minStock !== undefined && input.minStock !== null && input.minStock > 0) ||
      (input.reorderQty !== undefined && input.reorderQty !== null && input.reorderQty > 0) ||
      (input.binLocation !== undefined && input.binLocation !== null && String(input.binLocation).trim() !== '')

    if (hasOpeningStock) {
      return { ok: false, error: 'A service cannot be given an opening stock.' }
    }

    return { ok: true, kind, durationMinutes: Math.round(duration) }
  }

  // A product never carries a duration. The preparation time of a restaurant
  // dish is its own column and is not a service duration.
  if (input.durationMinutes !== undefined && input.durationMinutes !== null) {
    return { ok: false, error: 'Only a service can have a duration.' }
  }

  return { ok: true, kind, durationMinutes: null }
}

/** The code a route returns when a service reaches a route that writes stock. */
export const SERVICE_ITEM_ERROR_CODE = 'SERVICE_ITEM'

/** The answer of a route that refuses to give a service a stock. */
export function serviceItemError(name: string): { error: string; code: string } {
  return {
    error: `"${name}" is a service and cannot be given a stock.`,
    code: SERVICE_ITEM_ERROR_CODE,
  }
}

/**
 * True when the database refused a row because of one of the check constraints
 * of the service rules. Such a refusal is a bad request, not a server fault.
 */
export function isItemKindCheckViolation(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error

  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown }
    if (candidate.code === '23514') return true
    if (typeof candidate.message === 'string') {
      if (
        candidate.message.includes('items_service_duration') ||
        candidate.message.includes('items_product_no_duration') ||
        candidate.message.includes('items_service_no_stock')
      ) {
        return true
      }
    }
    current = candidate.cause
  }

  return false
}
