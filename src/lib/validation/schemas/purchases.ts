import { z } from 'zod'
import {
  uuidSchema, optionalUuid, paginatedSearchSchema,
  purchaseStatusSchema, purchaseOrderStatusSchema,
  purchaseRequisitionStatusSchema, supplierQuotationStatusSchema,
  purchaseReceiptStatusSchema, sortOrderSchema, optimisticLockSchema,
  recordablePaymentMethodSchema, positiveCurrencySchema,
} from './common'
import {
  isUomPurchaseReturnPayload,
  parsePurchaseReturnPostRequest,
  type PurchaseReturnPostRequest,
} from '@/lib/uom/returns'
import { uomErrorResponse } from '@/lib/uom/purchase'

// ==================== SHARED PURCHASE ITEM SCHEMAS ====================

const decimal = z.union([z.string().trim().min(1).max(40), z.number()]).transform(String)
const contract = { uomContractVersion: z.unknown().optional(), total: decimal.optional() }
const selection = {
  itemUnitId: z.unknown().optional(), unitVersion: z.unknown().optional(),
  conversionFactor: z.unknown().optional(), baseQuantity: z.unknown().optional(),
  total: decimal.optional(), unitCode: z.unknown().optional(), quantityIncrement: z.unknown().optional(),
  stockPosted: z.never().optional(), allocatedComponents: z.never().optional(),
  orderedComponents: z.never().optional(), receivedComponents: z.never().optional(), acceptedComponents: z.never().optional(),
}
const command = {
  ...contract, poCommandId: z.never().optional(), poCommandActorId: z.never().optional(),
  poCommandHash: z.never().optional(), poCommandResult: z.never().optional(),
}

const claim = z.object({
  serialNumbers: z.array(z.string().trim().min(1).max(255)).optional(),
  serialIds: z.array(uuidSchema).optional(),
  purchaseReceiptItemId: uuidSchema, purchaseOrderItemId: uuidSchema.optional(),
  baseQuantity: decimal, total: decimal.optional(), components: z.unknown().optional(),
  itemId: uuidSchema.optional(), itemName: z.string().optional(), quantity: decimal.optional(),
  unitPrice: decimal.optional(), tax: decimal.optional(), itemUnitId: uuidSchema.optional(),
  unitVersion: z.number().int().positive().optional(), conversionFactor: decimal.optional(),
}).strict()
const claimEdit = claim.extend({ uomContractVersion: z.literal(1) })

/** Item for purchases and purchase orders */
const purchaseItemSchema = z.object({
  ...selection,
  uomContractVersion: z.never().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: decimal,
  unitPrice: decimal,
  tax: decimal.optional(),
})

// ==================== PURCHASES (Purchase Invoices) ====================

// GET /api/purchases
export const purchasesListSchema = paginatedSearchSchema.extend({
  status: purchaseStatusSchema.optional(),
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  sortBy: z.enum(['createdAt', 'purchaseNo', 'status', 'total', 'supplierName']).default('createdAt'),
  sortOrder: sortOrderSchema,
})

// POST /api/purchases
const directPurchase = z.object({
  ...command,
  supplierId: uuidSchema,
  warehouseId: uuidSchema,
  purchaseOrderId: z.null().optional(),
  supplierInvoiceNo: z.string().max(100).optional(),
  supplierBillDate: z.string().optional(),
  paymentTerm: z.string().max(50).optional(),
  notes: z.string().max(2000).optional(),
  costCenterId: optionalUuid,
  items: z.array(purchaseItemSchema.strict()).max(500, 'Maximum 500 items').optional(),
})
export const createPurchaseSchema = directPurchase.or(directPurchase.extend({
  purchaseOrderId: uuidSchema, items: z.array(claim).min(1).max(500),
}).strict()).or(directPurchase.extend({
  purchaseOrderId: uuidSchema, items: z.array(purchaseItemSchema.strict()).min(1).max(500),
}).strict().transform(({ items, ...header }) => ({ ...header, legacyLines: items, items: undefined })))

// ==================== PURCHASE ORDERS ====================

// GET /api/purchase-orders
export const purchaseOrdersListSchema = paginatedSearchSchema.extend({
  status: purchaseOrderStatusSchema.optional(),
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  sortBy: z.enum(['createdAt', 'orderNo', 'status', 'total', 'supplierName']).default('createdAt'),
  sortOrder: sortOrderSchema,
})

// POST /api/purchase-orders
export const createPurchaseOrderSchema = z.object({
  ...contract,
  supplierId: uuidSchema,
  warehouseId: uuidSchema,
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  documentDiscount: decimal.optional(),
  items: z.array(purchaseItemSchema.extend({ lineDiscount: decimal.optional() })).optional(),
})

// POST /api/purchase-orders/bulk-action
const bulkActionValues = ['submit', 'confirm', 'cancel', 'delete'] as const
export const purchaseOrderBulkActionSchema = z.object({
  action: z.enum(bulkActionValues),
  orderIds: z.array(uuidSchema).min(1, 'At least one order is required').max(100, 'Maximum 100 orders per batch'),
  cancellationReason: z.string().max(1000).optional(),
})

// ==================== PURCHASE REQUISITIONS ====================

// GET /api/purchase-requisitions
export const purchaseRequisitionsListSchema = paginatedSearchSchema.extend({
  status: purchaseRequisitionStatusSchema.optional(),
  sortBy: z.enum(['createdAt', 'requisitionNo', 'status', 'estimatedTotal', 'requiredByDate']).default('createdAt'),
  sortOrder: sortOrderSchema,
})

/** Item for purchase requisitions */
const requisitionItemSchema = z.object({
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  estimatedUnitPrice: z.coerce.number().min(0).optional(),
  preferredSupplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  notes: z.string().max(500).optional(),
})

// POST /api/purchase-requisitions
export const createPurchaseRequisitionSchema = z.object({
  department: z.string().max(100).optional(),
  costCenterId: optionalUuid,
  requiredByDate: z.string().optional(),
  purpose: z.string().max(1000).optional(),
  notes: z.string().max(2000).optional(),
  items: z.array(requisitionItemSchema).optional(),
})

// POST /api/purchase-requisitions/[id]/approve
export const approveRequisitionSchema = z.object({
  approvalNotes: z.string().max(1000).optional(),
}).optional().default({})

// POST /api/purchase-requisitions/[id]/reject
export const rejectRequisitionSchema = z.object({
  rejectionReason: z.string().trim().min(1, 'Rejection reason is required').max(1000),
})

// POST /api/purchase-requisitions/[id]/convert-to-po
export const convertRequisitionToPOSchema = z.object({
  supplierId: uuidSchema,
  warehouseId: uuidSchema,
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
  itemIds: z.array(uuidSchema).optional(),
})

// PUT /api/purchase-requisitions/[id]/items (bulk update)
const updateRequisitionItemEntrySchema = z.object({
  id: uuidSchema,
  quantity: z.coerce.number().positive().optional(),
  estimatedUnitPrice: z.coerce.number().min(0).optional(),
  preferredSupplierId: z.string().uuid().nullish(),
  warehouseId: z.string().uuid().nullish(),
  notes: z.string().max(500).nullish(),
})

export const updateRequisitionItemsSchema = z.array(updateRequisitionItemEntrySchema).min(1, 'At least one item is required')

// POST /api/purchase-requisitions/[id]/items
export const addRequisitionItemSchema = z.object({
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  estimatedUnitPrice: z.coerce.number().min(0).optional(),
  preferredSupplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  notes: z.string().max(500).optional(),
})

// ==================== SUPPLIER QUOTATIONS ====================

// GET /api/supplier-quotations
export const supplierQuotationsListSchema = paginatedSearchSchema.extend({
  status: supplierQuotationStatusSchema.optional(),
  supplierId: z.string().uuid().optional(),
  sortBy: z.enum(['createdAt', 'quotationNo', 'status', 'total', 'supplierName']).default('createdAt'),
  sortOrder: sortOrderSchema,
})

/** Item for supplier quotations */
const quotationItemSchema = z.object({
  ...selection,
  uomContractVersion: z.never().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: decimal,
  unitPrice: decimal.optional(),
  tax: decimal.optional(),
  deliveryDays: z.coerce.number().int().min(0).optional(),
  notes: z.string().max(500).optional(),
})

// POST /api/supplier-quotations
export const createSupplierQuotationSchema = z.object({
  ...contract,
  supplierId: uuidSchema,
  requisitionId: optionalUuid,
  validUntil: z.string().optional(),
  deliveryDays: z.coerce.number().int().min(0).optional(),
  paymentTerms: z.string().max(200).optional(),
  supplierReference: z.string().max(100).optional(),
  notes: z.string().max(2000).optional(),
  items: z.array(quotationItemSchema).optional(),
})

// POST /api/supplier-quotations/[id]/convert-to-po
export const convertQuotationToPOSchema = z.object({
  warehouseId: uuidSchema,
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
})

// POST /api/supplier-quotations/[id]/items
export const addQuotationItemSchema = z.object({
  ...selection,
  uomContractVersion: z.unknown().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: decimal,
  unitPrice: decimal.optional(),
  tax: decimal.optional(),
  deliveryDays: z.coerce.number().int().min(0).optional(),
  notes: z.string().max(500).optional(),
})

// ==================== PURCHASE RECEIPTS ====================

// GET /api/purchase-receipts
export const purchaseReceiptsListSchema = paginatedSearchSchema.extend({
  status: purchaseReceiptStatusSchema.optional(),
  purchaseOrderId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
})

// ==================== DETAIL / ACTION SCHEMAS ====================

// PUT /api/purchases/[id] - update purchase (edit draft, submit, or cancel)
export const updatePurchaseSchema = z.object({
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  supplierInvoiceNo: z.string().max(100).optional(),
  supplierBillDate: z.string().optional(),
  paymentTerm: z.string().max(50).optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  costCenterId: optionalUuid,
  status: z.enum(['pending', 'cancelled']).optional(),
  cancellationReason: z.string().max(1000).optional(),
  itemSerials: z.record(z.string(), z.string()).optional(),
  changesSummary: z.string().max(2000).optional(),
}).merge(optimisticLockSchema)

// POST /api/purchases/[id]/items
// POST /api/purchase-orders/[id]/items
export const addPurchaseOrderItemSchema = z.object({
  ...selection,
  uomContractVersion: z.unknown().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  quantity: decimal,
  unitPrice: decimal,
  tax: decimal.optional(),
})

// R33: a line linked to a catalogue item takes the name of that item on the
// server, so only a free-text line has to name itself.
export const addPurchaseItemSchema = z.object({
  ...selection,
  uomContractVersion: z.unknown().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().max(255).optional(),
  quantity: decimal,
  unitPrice: decimal,
  tax: decimal.optional(),
}).refine((line) => Boolean(line.itemId) || Boolean(line.itemName), {
  message: 'Item name is required',
  path: ['itemName'],
}).strict().or(claimEdit)

// PUT /api/purchases/[id]/items/[itemId]
export const updatePurchaseItemSchema = z.object({
  ...selection,
  uomContractVersion: z.unknown().optional(),
  quantity: decimal.optional(),
  unitPrice: decimal.optional(),
  tax: decimal.optional(),
}).strict().or(claimEdit)

// POST /api/purchases/[id]/payments
export const addPurchasePaymentSchema = z.object({
  amount: positiveCurrencySchema,
  paymentMethod: recordablePaymentMethodSchema.default('cash'),
  paymentReference: z.string().max(255).optional(),
  notes: z.string().max(2000).optional(),
})

// POST /api/purchases/[id]/return
const purchaseReturnItemSchema = z.object({
  purchaseItemId: uuidSchema,
  returnQuantity: z.coerce.number().positive('Return quantity must be greater than zero'),
})
const legacyPurchaseReturnSchema = z.object({
  items: z.array(purchaseReturnItemSchema).min(1, 'At least one item is required').max(200),
  reason: z.string().max(1000).optional(),
  returnReason: z.string().max(1000).optional(),
})
export const createPurchaseReturnSchema = legacyPurchaseReturnSchema.or(
  z.custom<PurchaseReturnPostRequest>((val) => isUomPurchaseReturnPayload(val))
    .transform((val) => parsePurchaseReturnPostRequest(val)),
)
export const purchaseReturnBody = {
  preserveIdentifierFields: [
    'uomContractVersion', 'originalPurchaseItemId', 'itemUnitId', 'unitId', 'unitCode',
    'unitVersion', 'conversionFactor', 'baseQuantity', 'quantity', 'total', 'supplierCredit',
    'components', 'serialIds', 'serialNumbers', 'itemId', 'stockPosted', 'allocatedComponents',
    'orderedComponents', 'receivedComponents', 'acceptedComponents', 'poCommandId',
    'poCommandActorId', 'poCommandHash', 'poCommandResult', 'baseUnitCode', 'quantityIncrement',
    'measurementUnitCode', 'measuredQuantity', 'pricingBaseAmount',
  ],
  checkRaw(raw: unknown) {
    if (!isUomPurchaseReturnPayload(raw)) return null
    try {
      parsePurchaseReturnPostRequest(raw)
      return null
    } catch (error) {
      return uomErrorResponse(error)
    }
  },
}

// PUT /api/purchase-orders/[id]
export const updatePurchaseOrderSchema = z.object({
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  status: purchaseOrderStatusSchema.optional(),
  cancellationReason: z.string().max(1000).optional(),
  items: z.array(purchaseItemSchema.extend({
    id: z.string().uuid().optional(),
  })).optional(),
  changesSummary: z.string().max(2000).optional(),
}).merge(optimisticLockSchema)

// PUT /api/purchase-orders/[id]/items/[itemId]
export const updatePurchaseOrderItemSchema = z.object({
  ...selection,
  uomContractVersion: z.unknown().optional(),
  itemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1).max(255).optional(),
  quantity: decimal.optional(),
  unitPrice: decimal.optional(),
  tax: decimal.optional(),
})

// POST /api/purchase-orders/[id]/receive
const receiveItemSchema = z.object({
  ...selection,
  receivedAssertion: z.unknown().optional(), acceptedAssertion: z.unknown().optional(),
  itemId: uuidSchema,
  receivedQuantity: decimal,
  acceptedQuantity: decimal.optional(), rejectedQuantity: decimal.optional(),
  baseQuantityReceived: decimal.optional(), baseQuantityAccepted: decimal.optional(), baseQuantityRejected: decimal.optional(),
  receivedValue: decimal.optional(), acceptedValue: decimal.optional(), rejectionReason: z.string().max(500).optional(),
  serialNumbers: z.array(z.string().trim().min(1).max(255)).optional(),
  serialIds: z.array(uuidSchema).optional(),
  notes: z.string().max(500).optional(),
}).strict()
export const receivePurchaseOrderSchema = z.object({
  ...contract,
  items: z.array(receiveItemSchema).min(1, 'At least one item is required'),
  notes: z.string().max(2000).optional(),
  warehouseId: z.string().uuid().optional(),
  updateStock: z.boolean().optional().default(false),
  supplierInvoiceNo: z.string().max(100).optional(),
  supplierBillDate: z.string().optional(),
})

// POST /api/purchase-orders/[id]/create-invoice
export const createPurchaseInvoiceSchema = z.object({
  ...command,
  items: z.array(claim).min(1).max(500).optional(),
  receiveItems: z.array(receiveItemSchema).min(1).max(500).optional(),
  supplierInvoiceNo: z.string().max(100).optional(),
  supplierBillDate: z.string().optional(),
  paymentTerm: z.string().max(50).optional(),
  notes: z.string().max(2000).optional(),
  costCenterId: optionalUuid,
  updateStock: z.boolean().optional().default(false),
  receivedQuantities: z.record(z.string(), z.string()).optional(),
})

// PUT /api/purchase-requisitions/[id]
export const updatePurchaseRequisitionSchema = z.object({
  department: z.string().max(100).optional(),
  costCenterId: optionalUuid,
  requiredByDate: z.string().optional(),
  purpose: z.string().max(1000).optional(),
  notes: z.string().max(2000).optional(),
  status: purchaseRequisitionStatusSchema.optional(),
})

// PUT /api/supplier-quotations/[id]
export const updateSupplierQuotationSchema = z.object({
  validUntil: z.string().optional(),
  deliveryDays: z.coerce.number().int().min(0).optional(),
  paymentTerms: z.string().max(200).optional(),
  supplierReference: z.string().max(100).optional(),
  notes: z.string().max(2000).optional(),
  status: supplierQuotationStatusSchema.optional(),
  cancellationReason: z.string().max(1000).optional(),
})

// GET /api/supplier-quotations/compare
export const compareQuotationsSchema = z.object({
  ids: z.string().min(1, 'ids parameter is required'),
  requisitionId: z.string().uuid().optional(),
})

// DELETE /api/purchase-receipts/[id]
export const deletePurchaseReceiptSchema = z.object({
  cancellationReason: z.string().max(1000).optional(),
})
