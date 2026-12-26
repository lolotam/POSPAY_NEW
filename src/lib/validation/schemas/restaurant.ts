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

// ==================== RESTAURANT ORDERS ====================

// GET /api/restaurant-orders
export const restaurantOrdersListSchema = paginatedSearchSchema.extend({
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
}).strict().refine(data => !data.tableId || data.orderType === 'dine_in', { message: 'Invalid table assignment' })
  .refine(data => !!data.discountType === (data.discountValue !== undefined), { message: 'Invalid discount' })

export const createRestaurantOrderSchema = withScheduledServiceGuard(createRestaurantOrderBaseSchema)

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
}).strict().refine(data => !data.tableId || !data.orderType || data.orderType === 'dine_in',
  { message: 'Only dine-in orders can have a table' })

export const updateRestaurantOrderSchema = withScheduledServiceGuard(updateRestaurantOrderBaseSchema)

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
