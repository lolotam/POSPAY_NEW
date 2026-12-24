import { z } from 'zod'
import { refundMethods } from '@/lib/sales/refund-methods'
import {
  uuidSchema, optionalUuid, paginatedSearchSchema,
  cartItemSchema, recordablePaymentMethodSchema, salePaymentReferenceSchema, discountTypeSchema,
  salesOrderStatusSchema, optimisticLockSchema, positiveCurrencySchema,
  currencyAmountSchema, performersSchema, dateStringSchema, branchIdParamSchema,
  saleQuantitySchema, orderTypeValues,
} from './common'
import {
  DELIVERY_SCHEDULING_MESSAGE,
  DELIVERY_SCHEDULING_REFUSAL_CODE,
  findScheduledServiceInput,
} from '@/lib/pos/delivery/scheduling'

// ==================== SALES ====================

// GET /api/sales
export const salesListSchema = paginatedSearchSchema.extend({
  status: z.string().max(50).optional(),
  customerId: z.string().uuid().optional(),
})

// Tax breakdown item schema (per-component tax detail)
const taxBreakdownItemSchema = z.object({
  // The stable id of the component (tax_template_items.id); a legacy screen
  // sends none and is matched by name, rate, inclusion and order.
  taxComponentId: z.string().uuid().nullable().optional(),
  taxName: z.string().max(100),
  rate: z.coerce.number().min(0),
  amount: z.coerce.number(),
  accountId: z.string().uuid().nullable().optional(),
  includedInPrice: z.boolean(),
})

/**
 * The weight of a weighed line of the cart, in kilograms (QA-014).
 *
 * It is only the shape of the request: whether the item may be weighed at
 * all is decided by the catalogue row of the item (`items.is_weighable`),
 * which the server reads from the database. A weight on an item that is not
 * weighed never changes the price the line must carry.
 *
 * The scale of the POS weighs at the gram: three decimals. A weight that
 * carries more decimals is refused instead of being rounded silently, and
 * the noise of a float (0.1 + 0.2) is not a fourth decimal.
 */
const weighedLineWeightSchema = z
  .coerce.number()
  .positive('Weight must be greater than zero')
  .max(9999, 'Weight is too large')
  .refine(
    (value) => Math.abs(value - Number(value.toFixed(3))) < 1e-9,
    'Weight accepts at most three decimals',
  )
  .optional()

// POST /api/sales - cart item with sales-specific fields
const saleCartItemSchema = cartItemSchema.extend({
  itemId: z.string().uuid().optional(), // Optional for returns of deleted items
  name: z.string().max(255),
  sku: z.string().max(100).optional(),
  // Station 4.5: the quantity is read as integer thousandths and has to fit the
  // numeric(12,3) column; a non-zero fourth fractional digit is refused here.
  quantity: saleQuantitySchema,
  unitPrice: z.coerce.number(),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  taxRate: z.coerce.number().min(0).optional(),
  taxTemplateId: z.string().uuid().optional(),
  taxBreakdown: z.array(taxBreakdownItemSchema).optional(),
  taxAmount: z.coerce.number().min(0).optional(),
  serialNumberIds: z.array(uuidSchema).optional(),
  batchId: optionalUuid,
  notes: z.string().max(500).optional(),
  // Station 4.3: the people who served this line, with their share of it.
  // A line without performers is not assigned.
  performers: performersSchema,
  // Station 4.3: the line of the original sale a return line comes from. The
  // performers of a return line are copied from that exact line, never chosen
  // again and never matched by item and price.
  originalSaleItemId: optionalUuid,
  quantityShare:z.object({numerator:z.string().regex(/^[1-9]\d{0,127}$/),denominator:z.string().regex(/^[1-9]\d{0,127}$/)}).strict().optional(),
  // QA-014: the modifiers of the line. Only their id is read: the price
  // of a modifier is the price of the database, never a price of the
  // client.
  modifiers: z.array(z.object({ id: z.string().uuid() })).optional(),
  // QA-014: the weight of a weighed line, in kilograms. The rules of the
  // register read it together with the catalogue row of the item.
  weight: weighedLineWeightSchema,
})

/**
 * One tender of a sale that is paid with several methods (station 3.4).
 *
 * The amount is money: it is read as an exact decimal text at the decimals of
 * the currency of the company, and the route refuses an amount that does not
 * fit them. A card or a KNET tender carries the reference of the terminal.
 */
const saleTenderSchema = z.object({
  method: recordablePaymentMethodSchema,
  amount: positiveCurrencySchema,
  reference: salePaymentReferenceSchema.max(255).optional(),
  giftCardId: optionalUuid,
})

/**
 * One share of a refund (station 3.4, decision D3).
 *
 * The cashier chooses how the refund of a sale that was paid with several
 * tenders is spread over them. The server checks the split against what is
 * left of every tender.
 *
 * A share may be zero: the cashier zeroes a tender of the original sale to
 * pay the whole refund on another one. The server drops the share that
 * carries no money, so the split it writes is one share per tender.
 */
const refundTenderSchema = z.object({
  method: recordablePaymentMethodSchema,
  amount: currencyAmountSchema,
})

import { appointmentCheckoutSchema } from '@/lib/appointments/deposits/checkout-plan'

const genericSaleSchema = z.object({
  appointment: appointmentCheckoutSchema.optional(),
  customerId: optionalUuid,
  vehicleId: optionalUuid,
  customerName: z.string().max(255).optional(),
  vehiclePlate: z.string().max(50).optional(),
  vehicleDescription: z.string().max(500).optional(),
  cartItems: z.array(saleCartItemSchema).min(1, 'Cart cannot be empty').max(200, 'Maximum 200 items'),
  paymentMethod: recordablePaymentMethodSchema.optional(),
  // Station 3.4: the list of tenders of the sale. When it is there, it is the
  // list the server works with; the single `paymentMethod` above is the way
  // the older clients pay in one method.
  payments: z.array(saleTenderSchema).min(1).max(20).optional(),
  subtotal: z.coerce.number(),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  discountReason: z.string().max(500).optional(),
  tax: z.coerce.number().min(0).default(0),
  taxRate: z.coerce.number().min(0).optional(),
  taxInclusive: z.boolean().optional(),
  taxBreakdown: z.array(taxBreakdownItemSchema).optional(),
  total: z.coerce.number(),
  amountPaid: z.coerce.number().min(0).optional(),
  creditAmount: z.coerce.number().min(0).default(0),
  addOverpaymentToCredit: z.boolean().optional(),
  isReturn: z.boolean().default(false),
  returnAgainst: optionalUuid,
  refundAmount: z.coerce.number().min(0).optional(),
  // Station 3.4: KNET is a method of return as well.
  refundMethod: z.enum(refundMethods).optional(),
  // Station 3.4 (decision D3): the split of the refund, chosen by the cashier.
  // When it is not there, the server splits the refund over the tenders of the
  // original sale in proportion to what each of them paid.
  refundTenders: z.array(refundTenderSchema).min(1).max(20).optional(),
  warehouseId: optionalUuid,
  posOpeningEntryId: optionalUuid,
  attemptKey: z.string().uuid().optional(),
  costCenterId: optionalUuid,
  loyaltyPointsRedeemed: z.coerce.number().int().min(0).optional(),
  workOrderId: optionalUuid,
  restaurantOrderId: optionalUuid,
  tipAmount: z.coerce.number().min(0).optional(),
  // A generic sale may never establish a service charge; it is parsed only so the route can refuse a forged positive value.
  serviceAmount: z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/).optional(),
  giftCardId: optionalUuid,
  // K4: the POS sends the id of the hold it recalls. The hold is consumed by this
  // sale, inside the same transaction, so the field is part of the request hash.
  heldSaleId: optionalUuid,
  // R2: the revision of the hold this sale consumes: the moment the hold expires. Every
  // re-hold renews it, so a sale of a hold that another cashier changed in the meantime is
  // refused instead of deleting the newer hold (station 1.10, R2).
  heldSaleRevision: z.iso.datetime().optional(),
}).superRefine((data, ctx) => {
  // A hold is consumed by a sale, never by a return.
  if (data.heldSaleId && (data.isReturn || data.returnAgainst)) {
    ctx.addIssue({
      code: 'custom',
      path: ['heldSaleId'],
      message: 'A return cannot consume a held sale',
    })
  }

  // A sale that consumes a hold must say which revision of the hold it pays: without it a
  // stale copy of the hold would delete the newer one (station 1.10, R2).
  if (data.heldSaleId && !data.heldSaleRevision) {
    ctx.addIssue({
      code: 'custom',
      path: ['heldSaleRevision'],
      message: 'A sale that consumes a held sale must carry the revision of the hold',
    })
  }

  // Returns carry negative totals; keep >= 0 enforced for regular sales.
  if (!data.isReturn) {
    if (data.subtotal < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['subtotal'],
        message: 'Too small: expected number to be >=0',
      })
    }
    if (data.total < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['total'],
        message: 'Too small: expected number to be >=0',
      })
    }
  }
})

// ==================== SALES ORDERS ====================

// GET /api/reports/sales-by-staff
// The dates are checked here: a date that is not a date is a bad request and
// never a failed query.
// Preserve the normalized legacy request for replay. New restaurant evidence
// is read from the original JSON before numeric retail coercion.
const exactAmount = z.string().regex(/^\d{1,11}(?:\.\d{1,3})?$/)
const restaurantEvidence = z.object({
  confirmZero:z.boolean().optional(),
  attemptKey:z.string().uuid().optional(),intentDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  additionalTipAmount:exactAmount.optional(),
  restaurantBillPartId:z.string().uuid().optional(), allocationDigest:z.string().regex(/^[0-9a-f]{64}$/).optional(),
  expectedUpdatedAt: z.string().datetime(),
  orderType: z.enum(orderTypeValues),
  restaurantOrderId: z.string().uuid(),
  subtotal:exactAmount,discount:exactAmount.optional(),tax:exactAmount.optional(),total:exactAmount,
  tipAmount:exactAmount.optional(),amountPaid:exactAmount.optional(),creditAmount:exactAmount.optional(),
  serviceAmount:exactAmount.optional(),serviceBase:exactAmount.optional(),serviceRateBps:z.number().int().min(0).max(10000).optional(),
  servicePolicyRevision:z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),serviceRemovalId:z.string().uuid().optional(),
  serviceRemovalActionId:z.string().uuid().optional(),
  cartItems:z.array(z.object({
    restaurantOrderItemId:z.string().uuid(),unitPrice:exactAmount,total:exactAmount,
    restaurantBillPartLineId:z.string().uuid().optional(),
    quantityShare:z.object({numerator:z.string().regex(/^[1-9]\d{0,127}$/),denominator:z.string().regex(/^[1-9]\d{0,127}$/)}).strict().optional(),
    discount:exactAmount.optional(),taxAmount:exactAmount.optional(),
  })),
})
export const createSaleSchema = z.unknown().transform((raw,ctx)=>{
  const scheduled=findScheduledServiceInput(raw)
  if(scheduled){
    ctx.issues.push({code:'custom',path:scheduled.path,message:DELIVERY_SCHEDULING_MESSAGE,
      params:{code:DELIVERY_SCHEDULING_REFUSAL_CODE},input:undefined})
    return z.NEVER
  }
  if(raw && typeof raw==='object' && ('restaurantBillPartId' in raw || 'allocationDigest' in raw ||
    ('cartItems' in raw && Array.isArray(raw.cartItems) && raw.cartItems.some(line=>line && typeof line==='object' && 'restaurantBillPartLineId' in line)))){
    const part=restaurantEvidence.required({restaurantBillPartId:true,allocationDigest:true}).safeParse(raw)
    if(!part.success || ('payments' in raw && raw.payments!==undefined && (!Array.isArray(raw.payments)||
        raw.payments.some(p=>!p||!exactAmount.safeParse(p.amount).success)))||
      ('loyaltyPointsRedeemed' in raw && raw.loyaltyPointsRedeemed!==undefined&&!Number.isSafeInteger(raw.loyaltyPointsRedeemed))||
      ('isReturn' in raw && raw.isReturn) || ('workOrderId' in raw && raw.workOrderId) ||
      ('cartItems' in raw && Array.isArray(raw.cartItems) && raw.cartItems.some(l=>l?.quantityShare && l.quantity!==undefined))){
      ctx.issues.push({code:'custom',message:'INVALID_SPLIT_IDENTITY',input:undefined})
      return z.NEVER
    }
  }
  // The retail parser expects a nonzero physical quantity. A financial fraction
  // is verified under the parent lock and replaced with its stored posting ticks.
  const normalized=raw && typeof raw==='object' && 'restaurantBillPartId' in raw &&
    'cartItems' in raw && Array.isArray(raw.cartItems) ? {...raw,cartItems:raw.cartItems.map(line=>({
      ...line,name:line.name??'',quantity:line.quantityShare && line.quantity===undefined ? 1 : line.quantity,
    }))}:raw
  if(normalized&&typeof normalized==='object'&&'cartItems' in normalized&&Array.isArray(normalized.cartItems)&&
     normalized.cartItems.some(line=>line?.quantityShare&&line.quantity!==undefined)&&!('restaurantBillPartId' in normalized)){
    ctx.issues.push({code:'custom',message:'INVALID_SPLIT_QUANTITY',input:undefined})
    return z.NEVER
  }
  const returns=normalized&&typeof normalized==='object'&&'isReturn' in normalized&&normalized.isReturn&&
    'cartItems' in normalized&&Array.isArray(normalized.cartItems)?{...normalized,cartItems:normalized.cartItems.map(line=>
      line?.quantityShare&&line.quantity===undefined?{...line,quantity:-1}:line)}:normalized
  const sale=genericSaleSchema.safeParse(returns)
  if(!sale.success) {
    for (const issue of sale.error.issues) ctx.issues.push({...issue,input:undefined})
    return z.NEVER
  }
  let restaurant: z.infer<typeof restaurantEvidence> | undefined
  if (raw && typeof raw==='object' && 'expectedUpdatedAt' in raw && sale.data.restaurantOrderId && !sale.data.isReturn) {
    const parsed=restaurantEvidence.safeParse(raw)
    if(!parsed.success) {
      for (const issue of parsed.error.issues) ctx.issues.push({...issue,input:undefined})
      return z.NEVER
    }
    restaurant=parsed.data
  }
  const { attemptKey, ...legacySale } = sale.data
  return {...legacySale, ...(!restaurant?.restaurantBillPartId && attemptKey && {attemptKey}), ...(restaurant && {restaurant})}
})

export const salesByStaffQuerySchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
  branchId: branchIdParamSchema,
}).refine(
  (data) => data.fromDate <= data.toDate,
  { message: 'fromDate must be before toDate', path: ['toDate'] },
)

// GET /api/sales-orders
export const salesOrdersListSchema = paginatedSearchSchema.extend({
  status: salesOrderStatusSchema.optional(),
  customerId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  sortBy: z.enum(['createdAt', 'orderNo', 'status', 'total']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
})

// Station 6.1: the UOM request fields of a sales order. They are carried
// through untouched, so the route can read the raw keys (an absent marker
// versus null, blank or malformed values) before any numeric coercion; the
// route owns the refusal contract for them.
const salesOrderUomSelection = {
  itemUnitId: z.unknown().optional(),
  unitCode: z.unknown().optional(),
  baseUnitCode: z.unknown().optional(),
  unitVersion: z.unknown().optional(),
  conversionFactor: z.unknown().optional(),
  quantityIncrement: z.unknown().optional(),
  baseQuantity: z.unknown().optional(),
  pricingBaseAmount: z.unknown().optional(),
  measuredQuantity: z.unknown().optional(),
  measurementUnitCode: z.unknown().optional(),
}

const salesOrderItemSchema = z.object({
  ...salesOrderUomSelection,
  itemId: optionalUuid,
  itemName: z.string().max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitPrice: z.coerce.number().min(0),
  discount: z.coerce.number().min(0).default(0),
  discountType: discountTypeSchema.optional(),
  tax: z.coerce.number().min(0).optional(),
  taxAmount: z.coerce.number().min(0).optional(),
  taxRate: z.coerce.number().min(0).optional(),
})

// POST /api/sales-orders
export const createSalesOrderSchema = z.object({
  uomContractVersion: z.unknown().optional(),
  customerId: optionalUuid,
  customerName: z.string().max(255).optional(),
  vehicleId: optionalUuid,
  vehiclePlate: z.string().max(50).optional(),
  vehicleDescription: z.string().max(500).optional(),
  warehouseId: uuidSchema,
  expectedDeliveryDate: z.string().optional(),
  deliveryAddress: z.string().max(500).optional(),
  notes: z.string().max(2000).optional(),
  items: z.array(salesOrderItemSchema).optional(),
})

// ==================== DETAIL / ACTION SCHEMAS ====================

// PUT /api/sales/[id] - void a sale
export const voidSaleSchema = z.object({
  voidReason: z.string().max(1000).optional(),
})

// POST /api/sales/[id]/payments
export const addSalePaymentSchema = z.object({
  expectedOutstanding:exactAmount.optional(),
  attemptKey:z.string().uuid().optional(),intentDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  amount: z.coerce.number().min(0, 'Amount cannot be negative').default(0),
  method: recordablePaymentMethodSchema.default('cash'),
  reference: salePaymentReferenceSchema.max(255).optional(),
  creditAmount: z.coerce.number().min(0).default(0),
  addOverpaymentToCredit: z.boolean().optional().default(false),
})

// PUT /api/sales-orders/[id]
export const updateSalesOrderSchema = z.object({
  uomContractVersion: z.unknown().optional(),
  customerId: optionalUuid,
  customerName: z.string().max(255).nullish(),
  vehicleId: optionalUuid,
  vehiclePlate: z.string().max(50).nullish(),
  vehicleDescription: z.string().max(500).nullish(),
  warehouseId: z.string().uuid().optional(),
  expectedDeliveryDate: z.string().nullish(),
  deliveryAddress: z.string().max(500).nullish(),
  notes: z.string().max(2000).nullish(),
  status: salesOrderStatusSchema.optional(),
  cancellationReason: z.string().max(1000).optional(),
  items: z.array(salesOrderItemSchema.extend({
    id: z.string().uuid().optional(),
  })).optional(),
  changesSummary: z.string().max(2000).optional(),
}).merge(optimisticLockSchema)

// POST /api/sales-orders/[id]/create-invoice
export const createSalesInvoiceSchema = z.object({
  customerId: optionalUuid,
  total: z.union([z.number(),z.string()]).optional(),
  fulfilledQuantities: z.record(z.string().uuid(), z.coerce.number().min(0)).optional(),
  notes: z.string().max(2000).optional(),
  costCenterId: optionalUuid,
})

// POST /api/sales/[id]/payment-link
//
// The customer pays on the page of the provider. The provider is one of the
// three the product knows, and the amount is the money of the sale: it is
// read as text so that no decimal is lost on the way.
//
// The email of the customer may travel with the request: a provider that
// requires it (Tap) refuses a checkout without one, so the member of the
// company types it for this link. It is written on the customer only when the
// request says so, and the shape of the address is checked by the route, which
// answers with a stable code the screen has words for.
export const createPaymentLinkSchema = z.object({
  provider: z.enum(['myfatoorah', 'tap', 'upayments']),
  amount: z.union([z.string(), z.number()]).optional(),
  customerEmail: z.string().max(254).optional(),
  saveCustomerEmail: z.boolean().optional(),
})
