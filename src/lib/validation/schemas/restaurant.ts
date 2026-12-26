import { z } from 'zod'
import {
  uuidSchema, optionalUuid, paginatedSearchSchema,
  shortTextSchema, mediumTextSchema, longTextSchema,
  currencyAmountSchema, salePaymentReferenceSchema,
  kitchenOrderStatusSchema, orderTypeSchema, deliveryStatusSchema,
  reservationStatusSchema, tableStatusSchema,
  dateStringSchema, timeStringSchema,
} from './common'
import { withScheduledServiceGuard } from '@/lib/pos/delivery/scheduling'
// Station 5.8 (023 T011): the identity of a platform order and the confirmation
// of a platform collection.
import {
  normalizePlatformReference,
  platformCollectionInputSchema,
  platformOrderIdentityInputSchema,
  type DeliveryPlatformRefusalCode,
} from './delivery-platforms'

// ==================== KITCHEN ORDERS ====================

// GET /api/kitchen-orders
export const kitchenOutputQuery = z.object({ view: z.literal('outputs') }).strict()
export const kitchenOrdersListSchema = z.object({
  offlineDeliveryRequired:z.literal('true').optional(),
  status: kitchenOrderStatusSchema.optional(),
  sortBy: z.enum(['createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  activeOnly: z.string().optional().transform(v => v === 'true'),
  updatedSince:z.string().datetime().optional(),
  departedSince:z.string().datetime().optional(),
  afterUpdatedAt:z.string().datetime().optional(),
  afterId:z.string().uuid().optional(),
  pageSize:z.coerce.number().int().min(1).max(100).default(100),
  branchId: uuidSchema.toLowerCase().optional(),
  stationId: uuidSchema.toLowerCase().optional(),
}).strict().refine(v=>!!v.afterUpdatedAt===!!v.afterId && !(v.updatedSince && v.departedSince) &&
  (v.updatedSince || v.departedSince ? !v.activeOnly : !v.afterId) && (!v.stationId || !!v.branchId))

export const kitchenOrderDetailQuerySchema = z.object({
  branchId: uuidSchema.toLowerCase().optional(),
  stationId: uuidSchema.toLowerCase().optional(),
}).strict().refine(v => !v.stationId || !!v.branchId)

// PUT /api/kitchen-orders/[id]
const stationScopeFields = {
  stationId: uuidSchema.toLowerCase().optional(),
  allStations: z.boolean().optional(),
}
const noConflictingStationScope = (v: { stationId?: string; allStations?: boolean }) =>
  !(v.stationId !== undefined && v.allStations === true)
export const updateKitchenOrderSchema = z.object({
  action: z.enum(['bump','all_ready','mark_served']),
  ...stationScopeFields,
}).strict().refine(noConflictingStationScope, {
  message: 'KITCHEN_STATION_ASSIGNMENT_INVALID',
  path: ['stationId'],
}).or(z.object({action:z.literal('resolve_delivery'),revision:z.number().int().positive(),
 reason:z.string().trim().min(1).max(500),
 stationId: uuidSchema.toLowerCase().optional(),
 outcome: z.enum(['received', 'not_received']).optional()}).strict()
  .refine(v => (v.stationId === undefined) === (v.outcome === undefined), {
    message: 'KITCHEN_STATION_ASSIGNMENT_INVALID',
    path: ['stationId'],
  }))

// PUT /api/kitchen-orders/[id]/items/[itemId]
export const updateKitchenOrderItemSchema = z.object({
  expectedStatus: kitchenOrderStatusSchema,
  expectedRemainingQuantity: z.number().int().positive(),
  status: kitchenOrderStatusSchema,
  ...stationScopeFields,
}).strict().refine(noConflictingStationScope, {
  message: 'KITCHEN_STATION_ASSIGNMENT_INVALID',
  path: ['stationId'],
})

// GET /api/kitchen-orders/retractions
export const kitchenRetractionsQuerySchema = z.object({
  branchId: uuidSchema.toLowerCase().optional(),
  stationId: uuidSchema.toLowerCase().optional(),
}).strict().refine(v => !v.stationId || !!v.branchId)

// POST /api/kitchen-orders/retractions/[id]/acknowledge
export const acknowledgeRetractionSchema = z.object({
  ...stationScopeFields,
}).strict().refine(noConflictingStationScope, {
  message: 'KITCHEN_STATION_ASSIGNMENT_INVALID',
  path: ['stationId'],
})

// ==================== RAW-BODY GUARD (STATION 5.8, 023) ====================

/**
 * The key `validateBody` reads on a schema: a function that refuses the raw
 * body of a request, or answers null.
 *
 * The body is read before anything is stripped, so an explicit null and an
 * empty string are refused with the code of the station and are never removed
 * as empty values on the way to the schema, where the request would be read as
 * an ordinary one.
 *
 * The symbol is well known on purpose: this module reaches the client bundle
 * (`DeliveryOrderFields` reads the shape of the create schema), and the guard
 * of `validateBody` lives in a server module, so the two name the key the same
 * way instead of sharing an import.
 */
const RAW_BODY_GUARD: unique symbol = Symbol.for('pospay.validation.checkRaw')

/** The refusal a live schema of the station writes for a raw body. */
type RawBodyRefusal = { status: number; code: DeliveryPlatformRefusalCode; error: string }
type RawBodyGuard = (body: unknown) => RawBodyRefusal | null

/** True when the body is a JSON object that carries the key, whatever its value. */
function hasOwnJsonKey(body: unknown, key: string): boolean {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    && Object.prototype.hasOwnProperty.call(body, key)
}

/**
 * Gives a guarded schema its raw-body guard. The schema itself is returned,
 * with the type it had: the `shape` the guard of the scheduled service attached
 * stays where the POS reads it.
 */
function withRawBodyGuard<S extends z.ZodTypeAny>(schema: S, guard: RawBodyGuard): S {
  Object.assign(schema, { [RAW_BODY_GUARD]: guard })
  return schema
}

// ==================== RESTAURANT ORDERS ====================

// GET /api/restaurant-orders
const restaurantOrdersListBaseSchema = paginatedSearchSchema.extend({
  running:z.enum(['true','false']).optional().transform(v=>v==='true'),
  openRegisterBranchId: uuidSchema.optional(),
  staleOnly: z.literal('true').optional(),
  dispatch: z.literal('true').optional(),
  status: z.string().max(50).optional(),
  tableId: z.string().uuid().optional(),
  orderType: orderTypeSchema.optional(),
  createdBy: z.string().uuid().optional(),
  deliveryStatus: deliveryStatusSchema.optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
})

/**
 * The search of the list with the platform filters of station 5.8 (023 T011).
 * They narrow the list the way the status filters do, inside the scope of the
 * caller. The GET route reads this schema when it wires them (the third slice
 * of the station).
 */
export const platformAwareRestaurantOrdersListSchema = restaurantOrdersListBaseSchema.extend({
  platformId: uuidSchema.optional(),
  // The reference is read the way an order reads it (review round 5): its
  // length is counted in Unicode code points, the way the database counts it,
  // and a control character is refused. A blank reference answers
  // `PLATFORM_REFERENCE_REQUIRED`, and one that carries a control character or
  // is too long `PLATFORM_REFERENCE_INVALID`: the codes of the station.
  platformReference: z.string().transform((value, ctx) => {
    const normalized = normalizePlatformReference(value)
    if (!normalized.ok) {
      ctx.addIssue({ code: 'custom', message: normalized.code, params: { code: normalized.code }, input: undefined })
      return z.NEVER
    }
    return normalized.value
  }).optional(),
})

/**
 * The search of the list the GET route reads. It fails closed on the platform
 * filters until the route wires them: a search that sends one is refused with
 * the code of the station, whatever its value, instead of being answered by a
 * list that ignored it. A search that sends neither is read exactly as before.
 */
export const restaurantOrdersListSchema = restaurantOrdersListBaseSchema.extend({
  platformId: z.unknown().optional(),
  platformReference: z.unknown().optional(),
}).superRefine((data, ctx) => {
  for (const key of ['platformId', 'platformReference'] as const) {
    if (data[key] !== undefined) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'PLATFORM_INELIGIBLE',
        params: { code: 'PLATFORM_INELIGIBLE' }, input: undefined })
    }
  }
})

const restaurantMoney = z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/)
const restaurantLine = z.object({
  itemId: uuidSchema,
  itemName: shortTextSchema.optional(),
  quantity: z.number().int().positive().max(2147483647),
  unitPrice: restaurantMoney,
  notes: z.string().max(500).nullable().optional(),
  modifiers: z.array(z.object({ id: uuidSchema })).max(100).optional(),
  performers: z.array(z.object({ userId: uuidSchema, shareBps: z.number().int().positive().max(10000) })).optional(),
})

const previewVersion = {
  action: z.enum(['preview', 'confirm','replace','resplit_unpaid']),
  operation:z.enum(['replace','resplit_unpaid']).optional(), expectedUpdatedAt: z.string().datetime(),
  previewDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}
const allocationRequest = z.discriminatedUnion('mode', [
  z.object({ ...previewVersion, mode: z.literal('equal'), partCount: z.number().int().min(2).max(50) }).strict(),
  z.object({
    ...previewVersion, mode: z.literal('item'),
    parts: z.array(z.object({
      partNo: z.number().int().min(1).max(50),
      lines: z.array(z.object({
        restaurantOrderItemId: uuidSchema, quantity: z.string().regex(/^[1-9]\d{0,9}$/),
      }).strict()).min(1).max(200),
    }).strict()).min(2).max(50),
  }).strict(),
])

export const splitOrderSchema = z.union([
  allocationRequest.refine(v => (v.action !== 'preview') === (v.previewDigest !== undefined) &&
    (!v.operation || v.action==='preview')),
  z.object({action:z.literal('preview'),operation:z.literal('merge_unpaid'),expectedUpdatedAt:z.string().datetime()}).strict(),
  z.object({action:z.literal('merge_unpaid'),previewDigest:z.string().regex(/^[a-f0-9]{64}$/),expectedUpdatedAt:z.string().datetime()}).strict(),
  z.object({ action: z.literal('undo'), expectedUpdatedAt: z.string().datetime() }).strict(),
])

export const sendRestaurantOrderSchema = z.object({ expectedUpdatedAt: z.string().datetime() }).strict()
export const resumeRestaurantOrderSchema = sendRestaurantOrderSchema.extend({ branchId: uuidSchema })

// POST /api/restaurant-orders
const createRestaurantOrderBaseSchema = z.object({
  tableId: optionalUuid,
  customerId: optionalUuid,
  serverId: optionalUuid,
  posOpeningEntryId: optionalUuid,
  orderType: orderTypeSchema.default('dine_in'),
  customerCount: z.coerce.number().int().positive().default(1),
  deliveryAddress: z.string().max(500).nullish(),
  deliveryPhone: z.string().max(20).nullish(),
  deliveryNotes: z.string().max(1000).nullish(),
  deliveryFee: restaurantMoney.optional(),
  tipAmount: restaurantMoney.optional(),
  discountType: z.enum(['fixed','percentage']).optional(),
  discountValue: restaurantMoney.optional(),
  discountReason: z.string().trim().max(500).optional(),
  total: restaurantMoney.optional(),
  items: z.array(restaurantLine).min(1).max(500),
  // Station 5.8 (023 T011): the identity of a platform order. An ordinary
  // order sends none.
  platform: platformOrderIdentityInputSchema.optional(),
}).strict()
  // Station 5.8 (023 T011): a platform order is a delivery the platform
  // brought. It is no other type of order, has no table and no customer of its
  // own, carries no destination of its own, and the restaurant charges it no
  // delivery fee and no tip. The rule runs before the rules of the ordinary
  // request, so the refusal carries the code of the station. An ordinary order
  // sends no platform and the rule says nothing.
  .superRefine((data, ctx) => {
    if (data.platform === undefined) return
    const refuse = (path: string, code: DeliveryPlatformRefusalCode) => {
      ctx.addIssue({ code: 'custom', path: [path], message: code, params: { code }, input: undefined })
    }
    if (data.orderType !== 'delivery') refuse('orderType', 'PLATFORM_INELIGIBLE')
    if (data.tableId) refuse('tableId', 'PLATFORM_INELIGIBLE')
    if (data.customerId) refuse('customerId', 'PLATFORM_INELIGIBLE')
    // A platform order carries no destination of its own, not even an empty
    // one: the database keeps the three columns NULL on a platform order.
    const destinationKeys = ['deliveryAddress', 'deliveryPhone', 'deliveryNotes'] as const
    for (const key of destinationKeys) {
      if (data[key] !== undefined && data[key] !== null) refuse(key, 'PLATFORM_INELIGIBLE')
    }
    const chargeKeys = ['deliveryFee', 'tipAmount'] as const
    for (const key of chargeKeys) {
      if (data[key] !== undefined && Number(data[key]) > 0) refuse(key, 'PLATFORM_CHARGE_NOT_ALLOWED')
    }
  })
  .refine(data => !data.tableId || data.orderType === 'dine_in', { message: 'Invalid table assignment' })
  .refine(data => !!data.discountType === (data.discountValue !== undefined), { message: 'Invalid discount' })

/**
 * The schema of POST /api/restaurant-orders with the platform identity of an
 * order. The route reads it when it creates platform orders (station 5.8, the
 * slices after the first).
 *
 * Its raw-body guard (review round 4) reads the body before anything is
 * stripped: a `platform` that is not an object (an explicit null, an empty
 * string, a boolean or a list) is refused with the code of the station, and is
 * never removed on the way to the schema, where the request would be read as an
 * ordinary order. The guard is attached to the schema itself, so the `shape`
 * the guard of the scheduled service attached stays where the POS reads it.
 */
export const createPlatformAwareRestaurantOrderSchema = withRawBodyGuard(
  withScheduledServiceGuard(createRestaurantOrderBaseSchema),
  (body) => {
    const record = body as Record<string, unknown>
    return hasOwnJsonKey(body, 'platform') && record.platform !== undefined
      && (typeof record.platform !== 'object' || record.platform === null || Array.isArray(record.platform))
      ? { status: 400, code: 'PLATFORM_INELIGIBLE', error: 'PLATFORM_INELIGIBLE' }
      : null
  },
)

/**
 * The schema POST /api/restaurant-orders reads until its route creates a
 * platform order. It fails closed: an order that sends a platform is refused
 * with the code of the station, so the live route never writes a platform
 * order through its ordinary path, with the defaults of an ordinary payment.
 * An order that sends no platform is read exactly as before.
 *
 * The refusal refines the base schema, before the guard wraps it. The guard
 * carries the `shape` of its schema, and the POS reads `shape.deliveryFee` of
 * the exported schema: a refinement made after the guard answers another
 * schema, without that `shape`.
 */
const createRestaurantOrderClosedSchema = createRestaurantOrderBaseSchema.superRefine((data, ctx) => {
  if (data.platform !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['platform'],
      message: 'Delivery platform orders are not enabled on this endpoint yet',
      params: { code: 'PLATFORM_INELIGIBLE' },
      input: undefined,
    })
  }
})

/**
 * The guarded schema above, with its raw-body guard (station 5.8, review
 * round 2). A request that carries the key `platform`, even as an explicit null
 * or an empty string, is refused with the code of the station before the
 * preprocessing of the route removes the key: it never reaches the schema as
 * an ordinary order. The guard is attached to the schema itself, so the
 * `shape` the POS reads (`shape.deliveryFee`) stays.
 */
export const createRestaurantOrderSchema = withRawBodyGuard(
  withScheduledServiceGuard(createRestaurantOrderClosedSchema),
  (body) => hasOwnJsonKey(body, 'platform')
    ? { status: 400, code: 'PLATFORM_INELIGIBLE', error: 'Delivery platform orders are not enabled on this endpoint yet' }
    : null,
)

export const issuePartSchema=z.object({
  confirmZero:z.boolean().optional(),
  attemptKey:uuidSchema.optional(),intentDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  status:z.literal('completed'),restaurantBillPartId:uuidSchema,expectedUpdatedAt:z.string().datetime(),
  allocationDigest:z.string().regex(/^[a-f0-9]{64}$/),posOpeningEntryId:uuidSchema.optional(),
  total:restaurantMoney,additionalTipAmount:restaurantMoney.optional(),creditAmount:restaurantMoney.optional(),
  loyaltyPointsRedeemed:z.number().int().nonnegative().optional(),
  payments:z.array(z.object({method:z.enum(['cash','credit','gift_card','bank_transfer','card','knet']),
    amount:restaurantMoney,reference:salePaymentReferenceSchema.optional(),giftCardId:uuidSchema.optional()}).strict()).max(20)
}).strict()

/**
 * The keys that carry the identity of a platform order on an update. The
 * identity is fixed when the order is accepted, so a request that sends one is
 * refused with the code of the station, as a parsed key and as a raw one.
 */
const PLATFORM_IDENTITY_LOCKED_KEYS = ['platform', 'deliveryPlatformId', 'platformReference', 'platformOrigin', 'platformNameSnapshot',
  'platformCommissionBps', 'platformPolicyRevision', 'platformCurrency', 'platformAcceptedAt'] as const

// PUT /api/restaurant-orders/[id]
const updateRestaurantOrderBaseSchema = z.object({
  status: z.enum(['open', 'closed', 'completed', 'cancelled']).optional(),
  orderType: orderTypeSchema.optional(),
  tableId: optionalUuid,
  customerId: optionalUuid,
  tipAmount: restaurantMoney.optional(),
  discountType: z.enum(['fixed','percentage']).nullish(),
  discountValue: restaurantMoney.nullish(),
  discountReason: z.string().trim().max(500).nullish(),
  cancellationReason: z.string().trim().max(1000).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
  deliveryStatus: deliveryStatusSchema.optional(),
  deliveryAddress: z.string().max(500).nullish(),
  deliveryPhone: z.string().max(20).nullish(),
  deliveryNotes: z.string().max(1000).nullish(),
  driverName: z.string().max(255).optional(),
  driverPhone: z.string().max(20).optional(),
  estimatedDeliveryTime: z.string().optional().nullable(),
  deliveryFee: restaurantMoney.optional(),
  skipSaleCreation: z.boolean().optional(),
  saleId: optionalUuid,
  // B9: the tenders the cashier chose when settling the bill in the Orders
  // drawer. The methods are the money tenders of the POS; a gift card is not
  // offered here, because redeeming one needs the card the tender names.
  payments: z.array(z.object({
    method: z.enum(['cash', 'card', 'knet', 'bank_transfer']),
    amount: currencyAmountSchema,
    // The reference is free text, but two values are reserved for the rows the
    // system writes itself (the pins of the money of the header of a sale).
    // A tender that carries one of them is refused here, the way every other
    // payment of a sale is refused.
    reference: salePaymentReferenceSchema.max(255).optional(),
  })).optional(),
  // Station 5.8 (023 T011): the identity of a platform order is fixed when the
  // order is accepted. The keys are named here so that a request that sends one
  // is refused with the code of the station, and not as an unknown key.
  platform: z.unknown().optional(),
  deliveryPlatformId: z.unknown().optional(),
  platformReference: z.unknown().optional(),
  platformOrigin: z.unknown().optional(),
  platformNameSnapshot: z.unknown().optional(),
  platformCommissionBps: z.unknown().optional(),
  platformPolicyRevision: z.unknown().optional(),
  platformCurrency: z.unknown().optional(),
  platformAcceptedAt: z.unknown().optional(),
  // The confirmation of a platform collection, when an order is collected from
  // the Orders screen instead of the sale screen (station 5.8).
  platformCollection: platformCollectionInputSchema.optional(),
}).strict().refine(data => !data.tableId || !data.orderType || data.orderType === 'dine_in',
  { message: 'Only dine-in orders can have a table' })
  // Station 5.8 (023 T011): the identity of a platform order never changes, and
  // a platform invoice is never paid with the tenders of the restaurant.
  .superRefine((data, ctx) => {
    for (const key of PLATFORM_IDENTITY_LOCKED_KEYS) {
      if (data[key] !== undefined) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'PLATFORM_IDENTITY_LOCKED',
          params: { code: 'PLATFORM_IDENTITY_LOCKED' }, input: undefined })
      }
    }
    const refuse = (path: string, code: DeliveryPlatformRefusalCode) => {
      ctx.addIssue({ code: 'custom', path: [path], message: code, params: { code }, input: undefined })
    }
    if (data.platformCollection !== undefined && data.payments !== undefined) {
      refuse('payments', 'PLATFORM_TENDER_NOT_ALLOWED')
    }
    // Station 5.8 (review round 2; strict allowlist in review round 4): a
    // collection settles a platform order at the revision the cashier read, and
    // its invoice is the one the server writes for the platform. The
    // confirmation accepts only `platformCollection`, `expectedUpdatedAt` and a
    // `status` of `completed`. Every other key of the ordinary update is
    // refused, whatever its value (a null and the delivery type included): the
    // order it settles is a platform order, which has no table, no customer, no
    // driver, no destination, no discount and no charge of the restaurant, and
    // which is never collected through a sale the request names or says to
    // skip. Each rule names the key it reads.
    if (data.platformCollection !== undefined) {
      if (data.expectedUpdatedAt === undefined) refuse('expectedUpdatedAt', 'PLATFORM_PAYMENT_INELIGIBLE')
      if (data.status !== undefined && data.status !== 'completed') refuse('status', 'PLATFORM_PAYMENT_INELIGIBLE')
      for (const key of ['skipSaleCreation', 'saleId', 'cancellationReason', 'discountType', 'discountValue', 'discountReason'] as const) {
        if (data[key] !== undefined) refuse(key, 'PLATFORM_PAYMENT_INELIGIBLE')
      }
      for (const key of ['orderType', 'tableId', 'customerId', 'deliveryStatus', 'deliveryAddress', 'deliveryPhone',
        'deliveryNotes', 'driverName', 'driverPhone', 'estimatedDeliveryTime'] as const) {
        if (data[key] !== undefined) refuse(key, 'PLATFORM_INELIGIBLE')
      }
      for (const key of ['deliveryFee', 'tipAmount'] as const) {
        if (data[key] !== undefined) {
          refuse(key, Number(data[key]) > 0 ? 'PLATFORM_CHARGE_NOT_ALLOWED' : 'PLATFORM_PAYMENT_INELIGIBLE')
        }
      }
    }
  })

/**
 * The schema of PUT /api/restaurant-orders/[id] with the confirmation of a
 * platform collection. The route reads it when it collects a platform order
 * from the Orders screen (station 5.8, the slices after the first).
 *
 * Its raw-body guard (review round 4) reads the body before anything is
 * stripped, as the guard of the live update schema below does: a key of the
 * identity of a platform order is refused with the locked code, whatever its
 * value, and a `platformCollection` that is not an object (an explicit null, an
 * empty string, a boolean or a list) with the code of the confirmation. Neither
 * is read as an ordinary update after the key was removed.
 *
 * The guard reads the allowlist of the base schema too (review round 5). A
 * body that sends a collection and a key the confirmation does not allow is
 * refused there, with the code the base schema gives the key: the
 * preprocessing of a route removes a null and an empty string before the
 * schema reads the request, and the schema would then read an update that was
 * never sent.
 */
export const updatePlatformAwareRestaurantOrderSchema = withRawBodyGuard(
  withScheduledServiceGuard(updateRestaurantOrderBaseSchema),
  (body) => {
    const record = body as Record<string, unknown>
    if (PLATFORM_IDENTITY_LOCKED_KEYS.some((key) => hasOwnJsonKey(body, key))) {
      return { status: 409, code: 'PLATFORM_IDENTITY_LOCKED', error: 'PLATFORM_IDENTITY_LOCKED' }
    }
    if (hasOwnJsonKey(body, 'platformCollection') && record.platformCollection !== undefined
      && (typeof record.platformCollection !== 'object' || record.platformCollection === null
        || Array.isArray(record.platformCollection))) {
      return { status: 400, code: 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED',
        error: 'Confirm that the delivery platform collected payment for this order' }
    }
    // The allowlist of a collection, read on the raw body with the codes of
    // the base schema: the keys it refuses, in its order, are refused whatever
    // their value (an explicit null and an empty string included). After the
    // preprocessing of a route the base schema would not see the key at all.
    if (hasOwnJsonKey(body, 'platformCollection') && record.platformCollection !== undefined) {
      const hasRawKey = (key: string): boolean => hasOwnJsonKey(body, key) && record[key] !== undefined
      const refusal = (code: DeliveryPlatformRefusalCode): RawBodyRefusal => ({ status: 400, code, error: code })
      if (hasRawKey('status') && record.status !== 'completed') return refusal('PLATFORM_PAYMENT_INELIGIBLE')
      if (hasRawKey('payments')) return refusal('PLATFORM_TENDER_NOT_ALLOWED')
      for (const key of ['deliveryFee', 'tipAmount'] as const) {
        if (hasRawKey(key)) {
          const value: unknown = record[key]
          const charged = (typeof value === 'number' || typeof value === 'string') && Number(value) > 0
          return refusal(charged ? 'PLATFORM_CHARGE_NOT_ALLOWED' : 'PLATFORM_PAYMENT_INELIGIBLE')
        }
      }
      for (const key of ['skipSaleCreation', 'saleId', 'cancellationReason', 'discountType', 'discountValue', 'discountReason'] as const) {
        if (hasRawKey(key)) return refusal('PLATFORM_PAYMENT_INELIGIBLE')
      }
      for (const key of ['orderType', 'tableId', 'customerId', 'deliveryStatus', 'deliveryAddress', 'deliveryPhone',
        'deliveryNotes', 'driverName', 'driverPhone', 'estimatedDeliveryTime'] as const) {
        if (hasRawKey(key)) return refusal('PLATFORM_INELIGIBLE')
      }
    }
    return null
  },
)

/**
 * The schema PUT /api/restaurant-orders/[id] reads until its route collects a
 * platform order. It fails closed: a request that sends a platform collection
 * is refused with the code of the station, so the live route never answers it
 * the way it answers an ordinary update, with the tenders of the restaurant.
 * The identity of a platform order is still refused by the base schema, with
 * its own code, before this rule runs. A request that sends no platform
 * collection is read exactly as before.
 *
 * The refusal refines the base schema, before the guard wraps it, for the
 * reason the create schema gives.
 */
const updateRestaurantOrderClosedSchema = updateRestaurantOrderBaseSchema.superRefine((data, ctx) => {
  if (data.platformCollection !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['platformCollection'],
      message: 'Delivery platform settlement is not enabled on this endpoint yet',
      params: { code: 'PLATFORM_PAYMENT_INELIGIBLE' },
      input: undefined,
    })
  }
})

/**
 * The guarded schema above, with its raw-body guard (station 5.8, review
 * round 2). The body is read before the preprocessing of the route: a request
 * that carries a key of the identity of a platform order, even as an explicit
 * null or an empty string, is refused with the locked code, and one that
 * carries `platformCollection` with the code of the settlement. Neither is
 * read as an ordinary update after the key was removed.
 */
export const updateRestaurantOrderSchema = withRawBodyGuard(
  withScheduledServiceGuard(updateRestaurantOrderClosedSchema),
  (body) => {
    if (PLATFORM_IDENTITY_LOCKED_KEYS.some((key) => hasOwnJsonKey(body, key))) {
      return { status: 409, code: 'PLATFORM_IDENTITY_LOCKED', error: 'PLATFORM_IDENTITY_LOCKED' }
    }
    if (hasOwnJsonKey(body, 'platformCollection')) {
      return { status: 400, code: 'PLATFORM_PAYMENT_INELIGIBLE', error: 'Delivery platform settlement is not enabled on this endpoint yet' }
    }
    return null
  },
)

// POST /api/restaurant-orders/[id]/items
export const addRestaurantOrderItemSchema = restaurantLine.extend({ expectedUpdatedAt: z.string().datetime() })

// PUT /api/restaurant-orders/[id]/items/[itemId]
export const removeRestaurantOrderItemSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  cancellationReason: z.string().trim().min(1).max(500).optional(),
}).strict()

export const updateRestaurantOrderItemSchema = removeRestaurantOrderItemSchema.extend({
  quantity: z.number().int().min(0).max(2147483647).optional(),
  unitPrice: restaurantMoney.optional(),
  modifiers: restaurantLine.shape.modifiers,
  performers: restaurantLine.shape.performers,
  notes: restaurantLine.shape.notes,
  affectedQuantity: z.number().int().positive().optional(),
  affectedSentQuantity: z.number().int().nonnegative().optional(),
}).refine(data => {
  if (data.notes !== undefined || data.modifiers !== undefined) {
    return data.affectedQuantity !== undefined && data.affectedSentQuantity !== undefined &&
      data.affectedSentQuantity <= data.affectedQuantity && data.quantity === undefined &&
      data.unitPrice === undefined && data.performers === undefined
  }
  return data.affectedQuantity === undefined && data.affectedSentQuantity === undefined &&
    [data.quantity, data.unitPrice, data.performers].filter(value => value !== undefined).length === 1
}, { message: 'Ambiguous correction' })

// ==================== RESTAURANT TABLES ====================

// GET /api/restaurant-tables
export const restaurantTablesListSchema = paginatedSearchSchema.extend({
  status: tableStatusSchema.optional(),
  area: z.string().max(100).optional(),
})

const tableShapeSchema = z.enum(['rectangle', 'circle', 'square', 'oval']).optional()

// POST /api/restaurant-tables
export const createRestaurantTableSchema = z.object({
  name: shortTextSchema,
  area: z.string().max(100).optional(),
  capacity: z.coerce.number().int().min(1).default(4),
  positionX: z.coerce.number().optional().nullable(),
  positionY: z.coerce.number().optional().nullable(),
  width: z.coerce.number().optional().nullable(),
  height: z.coerce.number().optional().nullable(),
  shape: tableShapeSchema,
  rotation: z.coerce.number().min(0).max(360).default(0),
})

// PUT /api/restaurant-tables/[id]
export const updateRestaurantTableSchema = z.object({
  name: shortTextSchema.optional(),
  area: z.string().max(100).optional().nullable(),
  capacity: z.coerce.number().int().min(1).optional(),
  status: tableStatusSchema.optional(),
  positionX: z.coerce.number().optional().nullable(),
  positionY: z.coerce.number().optional().nullable(),
  width: z.coerce.number().optional().nullable(),
  height: z.coerce.number().optional().nullable(),
  shape: tableShapeSchema,
  rotation: z.coerce.number().min(0).max(360).optional(),
})

// PUT /api/restaurant-tables/[id]/assign-server
export const assignServerSchema = z.object({
  serverId: optionalUuid,
})

// PUT /api/restaurant-tables/layout
const tableLayoutItemSchema = z.object({
  id: uuidSchema,
  positionX: z.coerce.number(),
  positionY: z.coerce.number(),
  width: z.coerce.number(),
  height: z.coerce.number(),
  shape: z.string().max(50),
  rotation: z.coerce.number().min(0).max(360),
})

export const updateTableLayoutSchema = z.object({
  tables: z.array(tableLayoutItemSchema).min(1, 'At least one table is required'),
})

// POST /api/restaurant-tables/merge
export const mergeTablesSchema = z.object({
  tableIds: z.array(uuidSchema).min(2, 'At least 2 tables are required to merge'),
  name: z.string().max(255).optional(),
  serverId: optionalUuid,
  notes: z.string().max(1000).optional(),
})

// PUT /api/restaurant-tables/merge/[id]
export const updateTableGroupSchema = z.object({
  name: z.string().max(255).optional(),
  serverId: optionalUuid,
  notes: z.string().max(1000).optional().nullable(),
})

// ==================== RESERVATIONS ====================

const reservationSourceSchema = z.enum(['walk_in', 'phone', 'online', 'app'])

// GET /api/reservations
export const reservationsListSchema = paginatedSearchSchema.extend({
  status: reservationStatusSchema.optional(),
  tableId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

// POST /api/reservations
export const createReservationSchema = z.object({
  customerId: optionalUuid,
  customerName: z.string().max(255).optional(),
  customerPhone: z.string().max(20).optional(),
  customerEmail: z.string().max(255).optional(),
  tableId: optionalUuid,
  reservationDate: dateStringSchema,
  reservationTime: timeStringSchema,
  partySize: z.coerce.number().int().min(1, 'Party size must be at least 1').default(2),
  estimatedDuration: z.coerce.number().int().min(1).default(60),
  notes: z.string().max(1000).optional(),
  specialRequests: z.string().max(1000).optional(),
  source: reservationSourceSchema.default('walk_in'),
}).refine(
  (data) => !!(data.customerName || data.customerId),
  { message: 'Customer name or customer is required', path: ['customerName'] }
)

// PUT /api/reservations/[id]
export const updateReservationSchema = z.object({
  customerName: z.string().max(255).optional().nullable(),
  customerPhone: z.string().max(20).optional().nullable(),
  customerEmail: z.string().max(255).optional().nullable(),
  tableId: optionalUuid,
  reservationDate: dateStringSchema.optional(),
  reservationTime: timeStringSchema.optional(),
  partySize: z.coerce.number().int().min(1).optional(),
  estimatedDuration: z.coerce.number().int().min(1).optional(),
  status: reservationStatusSchema.optional(),
  notes: z.string().max(1000).optional().nullable(),
  specialRequests: z.string().max(1000).optional().nullable(),
  source: reservationSourceSchema.optional(),
  cancellationReason: z.string().trim().max(1000).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
})

// DELETE /api/reservations/[id]
export const deleteReservationSchema = z.object({
  cancellationReason: z.string().max(1000).optional(),
}).optional()

// ==================== RECIPES ====================

// GET /api/recipes
export const recipesListSchema = paginatedSearchSchema

// POST /api/recipes
export const createRecipeSchema = z.object({
  name: shortTextSchema,
  description: z.string().max(1000).optional(),
  itemId: optionalUuid,
  yieldQuantity: z.coerce.number().positive().optional(),
  yieldUnit: z.string().max(50).optional(),
  preparationTime: z.coerce.number().int().min(0).optional().nullable(),
  instructions: longTextSchema.optional(),
})

// PUT /api/recipes/[id]
export const updateRecipeSchema = z.object({
  name: shortTextSchema,
  description: z.string().max(1000).optional().nullable(),
  itemId: optionalUuid,
  yieldQuantity: z.coerce.number().positive().optional(),
  yieldUnit: z.string().max(50).optional(),
  preparationTime: z.coerce.number().int().min(0).optional().nullable(),
  instructions: longTextSchema.optional().nullable(),
  isActive: z.boolean().optional(),
})

// POST /api/recipes/[id]/ingredients
// Station 6.1: the UOM selection fields are validated lightly and resolved by
// resolveConsumptionLineSnapshot, which owns the stable refusal contract for
// them (UOM_REFERENCE_INVALID, UOM_FACTOR_MISMATCH, UOM_QTY_INVALID, ...).
// The quantity stays a raw string or number, so an exact decimal is never
// narrowed to a float before the base conversion (FR-080), and `unit` carries
// no forced default: a structured line is written with the resolved unit code
// and a plain label line with the label the screen sent.
export const addRecipeIngredientSchema = z.object({
  ingredientItemId: uuidSchema,
  quantity: z.union([z.string().trim().min(1), z.number()]),
  unit: z.string().max(50).nullish(),
  wastePercentage: z.coerce.number().min(0).max(100).optional(),
  notes: z.string().max(500).optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  // Lightly validated on purpose: "" and a malformed uuid must reach
  // resolveConsumptionLineSnapshot so it refuses with UOM_REFERENCE_INVALID,
  // and 0 / negative / fractional unitVersion must reach it so it refuses
  // with UOM_SNAPSHOT_INVALID (review round 1, M7) — not a silent strip or a
  // generic 400.
  itemUnitId: z.string().max(100).nullish(),
  conversionFactor: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  unitVersion: z.number().nullish(),
  baseQuantity: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  uomContractVersion: z
    .union([z.string().trim().min(1).max(10), z.number().int().transform(String)])
    .nullish(),
})

// PUT /api/recipes/[id]/ingredients/[ingredientId]
export const updateRecipeIngredientSchema = z.object({
  ingredientItemId: uuidSchema.optional(),
  quantity: z.union([z.string().trim().min(1), z.number()]).optional(),
  unit: z.string().max(50).nullish(),
  wastePercentage: z.coerce.number().min(0).max(100).optional(),
  notes: z.string().max(500).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  // Same light validation as addRecipeIngredientSchema (review round 1, M7).
  itemUnitId: z.string().max(100).nullish(),
  conversionFactor: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  unitVersion: z.number().nullish(),
  baseQuantity: z.union([z.string().trim().min(1).max(40), z.number()]).nullish(),
  uomContractVersion: z
    .union([z.string().trim().min(1).max(10), z.number().int().transform(String)])
    .nullish(),
})

// ==================== MODIFIER GROUPS ====================

// GET /api/modifier-groups
export const modifierGroupsListSchema = paginatedSearchSchema.extend({
  isActive: z.string().optional(),
})

// POST /api/modifier-groups
export const createModifierGroupSchema = z.object({
  name: shortTextSchema,
  description: mediumTextSchema.optional(),
  minSelections: z.coerce.number().int().min(0).default(0),
  maxSelections: z.coerce.number().int().min(0).optional().nullable(),
  isRequired: z.boolean().default(false),
  sortOrder: z.coerce.number().int().min(0).default(0),
})

// PUT /api/modifier-groups/[id]
export const updateModifierGroupSchema = z.object({
  name: shortTextSchema,
  description: mediumTextSchema.optional(),
  minSelections: z.coerce.number().int().min(0).default(0),
  maxSelections: z.coerce.number().int().min(0).optional().nullable(),
  isRequired: z.boolean().default(false),
  isActive: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).default(0),
})

// POST /api/modifier-groups/[id]/modifiers
export const createModifierSchema = z.object({
  name: shortTextSchema,
  description: mediumTextSchema.optional(),
  price: z.coerce.number().min(0).default(0),
  sku: z.string().max(100).optional(),
  isDefault: z.boolean().default(false),
  allergens: z.array(z.string()).optional().nullable(),
  calories: z.coerce.number().int().min(0).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).optional(),
})

// PUT /api/modifier-groups/[id]/modifiers/[modifierId]
export const updateModifierSchema = z.object({
  name: shortTextSchema,
  description: mediumTextSchema.optional(),
  price: z.coerce.number().min(0).default(0),
  sku: z.string().max(100).optional(),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().optional(),
  allergens: z.array(z.string()).optional().nullable(),
  calories: z.coerce.number().int().min(0).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).default(0),
})

// POST /api/modifier-groups/[id]/items
export const updateModifierGroupItemsSchema = z.object({
  itemIds: z.array(uuidSchema),
})

export const preparedLine=restaurantLine.extend({id:uuidSchema}).strict()
