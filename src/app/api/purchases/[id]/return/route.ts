// POST /api/purchases/[id]/return - Create a purchase return against an existing purchase
// Fix #8: Implements purchase returns with stock reversal and supplier balance adjustment

import { z } from 'zod'
import { NextRequest, NextResponse } from 'next/server'
import { db as rawDb, withAuthTenantTransaction } from '@/lib/db'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import {
  purchases, purchaseItems, suppliers, warehouseStock, stockMovements, supplierBalanceAudit,
  items as itemsTable, users, itemSerialNumbers, serialNumberMovements,
  itemUnits, unitsOfMeasure,
} from '@/lib/db/schema'
import { eq, and, sql, inArray, ne } from 'drizzle-orm'
import { addMoney, allocate, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, proratedRefund } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import {
  aggregateTaxBreakdownForCurrency,
  toTaxBreakdownJson,
  type TaxBreakdownItem,
} from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createPurchaseReturnSchema } from '@/lib/validation/schemas/purchases'
import { catalogueItemNames, catalogueNameOf } from '@/lib/purchases/line-names'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { purchaseInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { amountFromMinor } from '@/lib/uom/money'
import { formatConversionFactor, parseConversionFactor } from '@/lib/uom/decimal'
import {
  convertToBaseExact,
  exactRatioOfDecimal,
  formatBaseQuantity,
  parseQuantity,
  requireInventoryQuantity,
} from '@/lib/uom/quantity'
import { mills, zero } from '@/lib/uom/cost'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/purchase'
import { uomPermissionError, uomUnauthorizedResponse } from '@/lib/uom/http'
import {
  allocatePurchaseReturnState,
  buildAllocatedComponentsForReturn,
  buildPurchaseLineStates,
  isUomPurchaseReturnPayload,
  loadPurchaseReturnEvidence,
  lockPurchaseReturnSources,
  parsePurchaseReturnPostRequest,
  planLockedPurchaseReturn,
  remainingReceiptBase,
  type PlannedPurchaseReturn,
  type PurchaseLineState,
  type PurchaseReturnEvidence,
  type PurchaseReturnPostRequest,
} from '@/lib/uom/returns'
import { isValidUuid } from '@/lib/uom/snapshot'
import { assertUniqueSerialIds, expectedWholeSerialCount, validatePhysicalSerials } from '@/lib/uom/serials'

const THOUSAND = BigInt(1000)

const purchaseReturnRequestSchema = createPurchaseReturnSchema.or(
  z.custom<PurchaseReturnPostRequest>((val) => isUomPurchaseReturnPayload(val))
    .transform((val) => parsePurchaseReturnPostRequest(val)),
)

const purchaseReturnBody = {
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

interface ReturnWriteLine {
  originalPurchaseItemId: string | null
  itemId: string | null
  itemNameFallback: string
  purchaseOrderItemId: string | null
  purchaseReceiptItemId: string | null
  quantity: string
  itemUnitId: string | null
  unitCode: string | null
  baseUnitCode: string | null
  conversionFactor: string | null
  quantityIncrement: string | null
  unitVersion: number | null
  baseQuantity: string | null
  stockPosted: boolean | null
  allocatedComponents: unknown | null
  unitPrice: string
  tax: string
  taxRate: string
  taxAmount: string
  taxBreakdown: TaxBreakdownItem[]
  total: string
  isStructuredLine: boolean
  shouldDeductStock: boolean
  isV1: boolean
  stockOrigin: 'purchase' | 'receipt' | 'none'
  returnQtyNumber: number
  returnBaseMills: bigint
  returnBaseQty: string
  serialIds: string[]
  serialNumbers: string[]
  resolvedSerialIds: string[]
  lockMappingIn11b: boolean
  itemUnitIdLock: string | null
  unitIdLock: string | null
  unitVersionLock: number | null
  conversionFactorLock: string | null
  createdPurchaseItemId?: string
}

interface LegacyReturnLine {
  item: typeof purchaseItems.$inferSelect
  returnQty: number
  lineTotal: string
  taxAmount: string
  total: string
  taxRate: number
  taxBreakdown: TaxBreakdownItem[]
  isStructuredLine: boolean
  returnBaseMills: bigint
  returnBaseQty: string | null
  shouldDeductStock: boolean
  stockOrigin: 'purchase' | 'receipt' | 'none'
  allocatedComponents: unknown | null
  createdPurchaseItemId?: string
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let rawBody: unknown
  try {
    rawBody = await request.clone().json()
  } catch {
    rawBody = undefined
  }
  const isV1 = isUomPurchaseReturnPayload(rawBody)

  const parsed = await validateBody(request, purchaseReturnRequestSchema, purchaseReturnBody)
  if (!parsed.success) return parsed.response

  const rawParams = await params
  let id: string
  if (isV1) {
    const rawId = typeof rawParams?.id === 'string' ? rawParams.id.trim().toLowerCase() : ''
    if (!isValidUuid(rawId)) {
      const invalid = uomErrorResponse(uomError('UOM_REFERENCE_INVALID', 'Invalid purchase identifier'))
      if (invalid) return invalid
    }
    id = rawId
  } else {
    const paramsParsed = validateParams(rawParams, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    id = paramsParsed.data.id
  }
  const legacyParsed = parsed.data as unknown as {
    items: Array<{ purchaseItemId: string; returnQuantity: number }>
    reason?: string
    returnReason?: string
  }

  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined

  try {
    const postRequest = isV1 ? parsePurchaseReturnPostRequest(rawBody) : null

    const preSession = await authWithCompany()
    if (!preSession) {
      return isV1 ? uomUnauthorizedResponse() : NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    requestTenantId = preSession.user.tenantId

    const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Pre-validate accounting config before starting transaction
    const acctError = await requireAccountingConfig(rawDb, preSession.user.tenantId, 'purchase')
    if (acctError) return acctError

    const result = await withAuthTenantTransaction(async (session, tx) => {
      const permError = requirePermission(session, 'managePurchases')
      if (permError) {
        if (isV1) return { error: uomPermissionError(permError) ?? permError }
        return { error: permError }
      }

      const tenantId = session.user.tenantId
      const scope = scopeOf(session)

      const locked = await lockPurchaseReturnSources(tx, tenantId, id, scope)
      if (locked.notFound) {
        if (isV1) throw uomError('UOM_REFERENCE_INVALID')
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }
      const originalPurchase = locked.purchase
      const originalItems = locked.originalItems

      if (originalPurchase.status === 'draft' || originalPurchase.status === 'cancelled') {
        if (isV1) throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original purchase cannot be returned')
        return { error: NextResponse.json({ error: 'Cannot return items from a draft or cancelled purchase' }, { status: 400 }) }
      }
      if (originalPurchase.isReturn) {
        if (isV1) throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original purchase cannot be returned')
        return { error: NextResponse.json({ error: 'Cannot return items from a purchase return' }, { status: 400 }) }
      }

      // Station 1.8: this return belongs to the invoice it returns against.
      // The invoice keeps the branch it was stamped with, and the goods go
      // back into the stock location of that invoice.
      let returnBranchId: string | null = originalPurchase.branchId
      let returnMovementBranchId: string | null = null
      try {
        if (originalPurchase.warehouseId) {
          // Station 1.8: a return of a historical invoice belongs to the
          // branch that invoice was stamped with. A branch that was
          // deactivated in the meantime does not stop the return (spec
          // section 5).
          const warehouseBranchId = await currentBranchOfWarehouse(
            tx,
            tenantId,
            originalPurchase.warehouseId
          )
          assertStampsAgree(
            originalPurchase.branchId,
            warehouseBranchId,
            'The stock location of this invoice is on another branch than the invoice itself.'
          )
          returnMovementBranchId = originalPurchase.branchId
          returnBranchId = returnMovementBranchId
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      // Validate returnReason if provided
      const validReturnReasons = ['defective', 'wrong_item', 'excess_quantity', 'damaged', 'expired', 'other']
      const requestReturnReason = isV1 ? postRequest?.returnReason : legacyParsed.returnReason
      if (requestReturnReason && !validReturnReasons.includes(requestReturnReason)) {
        if (isV1) throw uomError('UOM_SNAPSHOT_INVALID', 'Invalid return reason')
        return { error: NextResponse.json({ error: `Invalid return reason. Valid values: ${validReturnReasons.join(', ')}` }, { status: 400 }) }
      }

      // Station 1.9, K6: the return of an invoice belongs to the branch that
      // invoice was stamped with, so that branch has to be inside the scope of
      // the person. The movements of the return carry the same branch.
      requireBranchAccess(scope, returnBranchId)

      // The supplier of the invoice must belong to the company, checked
      // before any write (T105 batch A review).
      if (originalPurchase.supplierId) {
        const [ownSupplier] = await tx.select({ id: suppliers.id }).from(suppliers)
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, tenantId)))
        if (!ownSupplier) {
          if (isV1) throw uomError('UOM_REFERENCE_INVALID')
          return { error: NextResponse.json({ error: 'The supplier of this purchase was not found' }, { status: 409 }) }
        }
      }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, tenantId)

      let planned: PlannedPurchaseReturn | null = null
      let legacyReturnLines: LegacyReturnLine[] | null = null

      if (isV1) {
        if (!postRequest) throw uomError('UOM_SNAPSHOT_INVALID')
        planned = await planLockedPurchaseReturn(tx, {
          tenantId,
          scope,
          purchase: originalPurchase,
          originalItems,
          request: postRequest,
        })
      } else {
        const { items: returnItems } = legacyParsed
        const absMoney = (value: string) =>
          compareMoney(value, '0', currency) < 0 ? subMoney('0', value, currency) : roundMoney(value, currency)

        const detectStructuredOriginal = (oi: typeof originalItems[0]): boolean =>
          oi.itemUnitId != null && oi.conversionFactor != null &&
          oi.baseQuantity != null && oi.unitCode != null && oi.baseUnitCode != null &&
          oi.quantityIncrement != null && oi.unitVersion != null

        // Structured original lines share the exact evidence and allocation engine
        // of the v1 posting and preview paths (zero drift between them).
        const structuredOriginalItems = originalItems.filter(detectStructuredOriginal)
        const nonStructuredOriginalLines = originalItems.filter((oi) => !detectStructuredOriginal(oi))
        const structuredOriginalIdSet = new Set(structuredOriginalItems.map((line) => line.id))
        let structuredReturnStates: PurchaseLineState[] = []
        let structuredStateById = new Map<string, PurchaseLineState>()
        let structuredReturnEvidence: PurchaseReturnEvidence | null = null
        if (structuredOriginalItems.length > 0) {
          structuredReturnStates = buildPurchaseLineStates(structuredOriginalItems, currency)
          structuredStateById = new Map<string, PurchaseLineState>(
            structuredReturnStates.map((state) => [state.line.id.toLowerCase(), state]),
          )
          structuredReturnEvidence = await loadPurchaseReturnEvidence(tx, {
            tenantId,
            purchase: originalPurchase,
            states: structuredReturnStates,
            byOriginalId: structuredStateById,
            currency,
            requirePostingMovementEvidence: true,
            nonStructuredOriginalLines,
          })
        }

        // Check already-returned quantities and amounts from previous returns
        const existingReturns = await tx
          .select({ id: purchases.id })
          .from(purchases)
          .where(and(
            eq(purchases.tenantId, tenantId),
            eq(purchases.returnAgainst, id),
            eq(purchases.isReturn, true),
            ne(purchases.status, 'cancelled')
          ))

        let existingReturnItems: typeof originalItems = []
        if (existingReturns.length > 0) {
          existingReturnItems = await tx
            .select()
            .from(purchaseItems)
            .where(and(
              eq(purchaseItems.tenantId, tenantId),
              inArray(purchaseItems.purchaseId, existingReturns.map(r => r.id))
            ))
        }

        // Track original line identity (purchase_items.id), so same-SKU lines keep their
        // own stored amounts and repeated/batched returns update running totals in order.
        // Structured original lines reconcile every prior return (v1 or legacy, any unit)
        // in exact base mills and bigint minor units; pure legacy lines keep float path.
        interface LegacyNonStructuredState {
          item: typeof originalItems[0]
          isStructured: false
          origQty: number
          storedLineTotal: string
          storedTax: string
          storedBreakdown: TaxBreakdownItem[]
          returnedQty: number
          refundedLine: string
          refundedTax: string
        }
        const lineStates: LegacyNonStructuredState[] = originalItems
          .filter((oi) => !detectStructuredOriginal(oi))
          .map((oi): LegacyNonStructuredState => {
            const storedTotal = moneyText(oi.total, currency)
            const storedTax = moneyText(oi.taxAmount, currency)
            const storedBreakdown = (oi.taxBreakdown as TaxBreakdownItem[] | null) || []
            return {
              item: oi,
              isStructured: false,
              origQty: parseFloat(oi.quantity),
              storedLineTotal: subMoney(storedTotal, storedTax, currency),
              storedTax,
              storedBreakdown,
              returnedQty: 0,
              refundedLine: roundMoney('0', currency),
              refundedTax: roundMoney('0', currency),
            }
          })
        const lineStateById = new Map(lineStates.map((s) => [s.item.id, s]))
        const hasRemaining = (state: LegacyNonStructuredState): boolean =>
          state.origQty - state.returnedQty > 0

        // Attribute prior return lines to original legacy lines (matching itemId/itemName and
        // unitPrice first, then falling back to itemId/itemName). Legacy originals keep the
        // commercial quantity path; structured originals are reconciled by the shared engine.
        const attributeReturnItem = (eri: typeof originalItems[0], candidates: LegacyNonStructuredState[]) => {
          let remainingQty = Math.abs(parseFloat(eri.quantity))
          if (remainingQty <= 0 || candidates.length === 0) return

          const eriTotal = absMoney(moneyText(eri.total, currency))
          const eriTax = absMoney(moneyText(eri.taxAmount, currency))
          const eriLine = subMoney(eriTotal, eriTax, currency)
          const initialQty = remainingQty
          let remainingLine = eriLine
          let remainingTax = eriTax

          for (let idx = 0; idx < candidates.length && remainingQty > 0; idx++) {
            const state = candidates[idx]
            const available = state.origQty - state.returnedQty
            if (available <= 0) continue

            const takeQty = Math.min(available, remainingQty)
            const isLastSlice = takeQty >= remainingQty
            const sliceLine = isLastSlice
              ? remainingLine
              : mulDivMoney(eriLine, String(takeQty), String(initialQty), currency)
            const sliceTax = isLastSlice
              ? remainingTax
              : mulDivMoney(eriTax, String(takeQty), String(initialQty), currency)

            state.returnedQty += takeQty
            state.refundedLine = addMoney(state.refundedLine, sliceLine, currency)
            state.refundedTax = addMoney(state.refundedTax, sliceTax, currency)

            remainingQty -= takeQty
            remainingLine = subMoney(remainingLine, sliceLine, currency)
            remainingTax = subMoney(remainingTax, sliceTax, currency)
          }
        }

        for (const eri of existingReturnItems) {
          if (eri.originalPurchaseItemId && structuredOriginalIdSet.has(eri.originalPurchaseItemId)) continue
          if (eri.originalPurchaseItemId) {
            const direct = lineStateById.get(eri.originalPurchaseItemId)
            if (direct && hasRemaining(direct)) {
              attributeReturnItem(eri, [direct])
              continue
            }
          }
          const sameItem = (s: LegacyNonStructuredState) =>
            eri.itemId ? s.item.itemId === eri.itemId : s.item.itemName === eri.itemName
          const exactPriceMatches = lineStates.filter(
            (s) => sameItem(s) && compareMoney(s.item.unitPrice, eri.unitPrice, currency) === 0 && hasRemaining(s)
          )
          const fallbackMatches = lineStates.filter(
            (s) => sameItem(s) && hasRemaining(s)
          )
          attributeReturnItem(eri, exactPriceMatches.length > 0 ? exactPriceMatches : fallbackMatches)
        }

        // Validate return quantities per original line
        const originalItemMap = new Map(originalItems.map(i => [i.id, i]))
        const validatedItems: Array<{
          item: typeof originalItems[0]
          returnQty: number
          returnBaseMills?: bigint
        }> = []
        const batchReturnByLineId = new Map<string, number>()
        const batchReturnedBaseByLineId = new Map<string, bigint>()
        const batchReceiptBaseByReceiptKey = new Map<string, bigint>()

        for (const ri of returnItems) {
          const origItem = originalItemMap.get(ri.purchaseItemId)
          if (!origItem) {
            return { error: NextResponse.json({ error: `Purchase item ${ri.purchaseItemId} not found` }, { status: 404 }) }
          }

          if (ri.returnQuantity <= 0) {
            return { error: NextResponse.json({ error: 'Return quantity must be positive' }, { status: 400 }) }
          }

          if (detectStructuredOriginal(origItem)) {
            const sharedState = structuredStateById.get(origItem.id.toLowerCase())
            if (!sharedState) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'The original purchase line is unavailable')
            }
            const factor = parseConversionFactor(sharedState.line.conversionFactor!)
            const returnBaseMills = requireInventoryQuantity(
              convertToBaseExact(parseQuantity(String(ri.returnQuantity)), factor)
            ).mills
            const batchReturnedBaseMills = batchReturnedBaseByLineId.get(origItem.id) ?? zero
            const maxReturnableBaseMills = sharedState.baseMills - sharedState.returnedBaseMills - batchReturnedBaseMills
            if (returnBaseMills > maxReturnableBaseMills) {
              return { error: NextResponse.json({
                error: sharedState.returnedBaseMills > zero
                  ? `Cannot return ${ri.returnQuantity} of ${origItem.itemName}. Only ${formatBaseQuantity(maxReturnableBaseMills > zero ? maxReturnableBaseMills : zero)} remaining (${formatBaseQuantity(sharedState.returnedBaseMills)} already returned)`
                  : `Return quantity (${ri.returnQuantity}) exceeds original quantity (${formatBaseQuantity(sharedState.baseMills)}) for ${origItem.itemName}`,
              }, { status: 400 }) }
            }
            const receiptItemKey = sharedState.receiptItemId
            const receiptState = receiptItemKey && structuredReturnEvidence
              ? structuredReturnEvidence.receiptStates.get(receiptItemKey)
              : undefined
            if (receiptItemKey && receiptState) {
              const batchReceipt = batchReceiptBaseByReceiptKey.get(receiptItemKey) ?? zero
              const remainingReceipt = remainingReceiptBase(receiptState) - batchReceipt
              if (remainingReceipt <= zero || returnBaseMills > remainingReceipt) {
                throw uomError('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
              }
              batchReceiptBaseByReceiptKey.set(receiptItemKey, batchReceipt + returnBaseMills)
            }
            batchReturnedBaseByLineId.set(origItem.id, batchReturnedBaseMills + returnBaseMills)
            validatedItems.push({ item: origItem, returnQty: ri.returnQuantity, returnBaseMills })
            continue
          }

          const state = lineStateById.get(origItem.id)
          if (!state) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The original purchase line is unavailable')
          }
          const batchReturned = batchReturnByLineId.get(origItem.id) || 0
          const maxReturnable = state.origQty - state.returnedQty - batchReturned

          if (ri.returnQuantity > maxReturnable) {
            return { error: NextResponse.json({
              error: state.returnedQty > 0
                ? `Cannot return ${ri.returnQuantity} of ${origItem.itemName}. Only ${maxReturnable} remaining (${state.returnedQty} already returned)`
                : `Return quantity (${ri.returnQuantity}) exceeds original quantity (${state.origQty}) for ${origItem.itemName}`,
            }, { status: 400 }) }
          }

          batchReturnByLineId.set(origItem.id, batchReturned + ri.returnQuantity)
          validatedItems.push({ item: origItem, returnQty: ri.returnQuantity })
        }

        // The refund of every returned line: the stored line prorated by the returned
        // quantity, and the return that brings the returned quantity to the purchased
        // quantity takes the remainder (owner decision 3).
        const returnLines: LegacyReturnLine[] = []

        for (const validated of validatedItems) {
          const { item, returnQty } = validated
          const isStructuredLine = detectStructuredOriginal(item)
          let lineTotal: string
          let taxAmount: string
          let returnBaseMills = zero
          let returnBaseQty: string | null = null
          let shouldDeductStock: boolean
          let stockOrigin: 'purchase' | 'receipt' | 'none' = 'none'
          let taxBreakdown: TaxBreakdownItem[]
          let allocatedComponents: unknown | null = null

          if (isStructuredLine) {
            const sharedState = structuredStateById.get(item.id.toLowerCase())
            if (!sharedState || !structuredReturnEvidence) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'The original purchase line is unavailable')
            }
            returnBaseMills = validated.returnBaseMills ?? zero
            returnBaseQty = formatBaseQuantity(returnBaseMills)
            const originKind = structuredReturnEvidence.lineOriginKindById.get(sharedState.line.id.toLowerCase())
            if (originKind === undefined) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting origin of this purchase line is ambiguous')
            }
            stockOrigin = originKind
            shouldDeductStock = stockOrigin !== 'none'
            const receiptItemKey = sharedState.receiptItemId
            const receiptState = receiptItemKey
              ? structuredReturnEvidence.receiptStates.get(receiptItemKey)
              : undefined
            const invoiceRemainingBefore = sharedState.baseMills - sharedState.returnedBaseMills
            const receiptRemainingBefore = receiptState ? remainingReceiptBase(receiptState) : null
            let effectiveRemainingBefore = invoiceRemainingBefore
            if (receiptRemainingBefore !== null && receiptRemainingBefore < effectiveRemainingBefore) {
              effectiveRemainingBefore = receiptRemainingBefore
            }
            if (effectiveRemainingBefore <= zero || returnBaseMills > effectiveRemainingBefore) {
              throw uomError('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
            }
            const allocation = allocatePurchaseReturnState(sharedState, returnBaseMills, currency)
            if (receiptState) receiptState.returnedBaseMills += returnBaseMills
            lineTotal = amountFromMinor(allocation.allocatedNetExcludingTaxMinor, currency)
            taxAmount = amountFromMinor(allocation.allocatedTaxMinor, currency)
            const candidateComponents = buildAllocatedComponentsForReturn(allocation, currency)
            taxBreakdown = candidateComponents.taxComponents.map((component) => ({
              ...(component.id !== component.name ? { taxComponentId: component.id } : {}),
              taxName: component.name,
              rate: Number(component.rate),
              amount: Number(component.amount),
              accountId: component.accountId,
              includedInPrice: component.inclusive,
            }))
            allocatedComponents = sharedState.line.itemUnitId != null ? candidateComponents : null
          } else {
            const state = lineStateById.get(item.id)
            if (!state) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'The original purchase line is unavailable')
            }
            lineTotal = proratedRefund(
              state.storedLineTotal,
              state.origQty,
              returnQty,
              state.refundedLine,
              state.returnedQty,
              currency,
            )
            taxAmount = proratedRefund(
              state.storedTax,
              state.origQty,
              returnQty,
              state.refundedTax,
              state.returnedQty,
              currency,
            )

            // Update the line's running totals immediately so subsequent lines in the same
            // batch against the same original line see what this line already took.
            state.returnedQty += returnQty
            state.refundedLine = addMoney(state.refundedLine, lineTotal, currency)
            state.refundedTax = addMoney(state.refundedTax, taxAmount, currency)
            shouldDeductStock = Boolean(originalPurchase.warehouseId && item.itemId && returnMovementBranchId)

            // The tax components of the stored line are shared over the refund the same
            // way, so the components always add up to the tax of the return.
            taxBreakdown = state.storedBreakdown.map((component) => ({
              ...component,
              amount: Number(component.amount),
            }))
            if (taxBreakdown.length > 0) {
              const componentAmounts = taxBreakdown.map((component) => moneyText(component.amount, currency))
              const allocated = allocate(taxAmount, componentAmounts, currency)
              taxBreakdown.forEach((component, index) => {
                component.amount = Number(allocated[index])
              })
            }
          }

          returnLines.push({
            item,
            returnQty,
            lineTotal,
            taxAmount,
            total: addMoney(lineTotal, taxAmount, currency),
            taxRate: parseFloat(item.taxRate),
            taxBreakdown,
            isStructuredLine,
            returnBaseMills,
            returnBaseQty,
            shouldDeductStock,
            stockOrigin,
            allocatedComponents,
          })
        }
        legacyReturnLines = returnLines
      }

      let writeLines: ReturnWriteLine[]
      let returnSubtotal: string
      let returnTax: string
      let returnTotal: string
      let returnTaxBreakdown: TaxBreakdownItem[]
      let headerReason: string | undefined
      let headerReturnReason: string | undefined

      if (isV1 && planned) {
        writeLines = planned.lines.map((line) => {
          const taxText = amountFromMinor(line.lineTaxMinor, currency)
          return {
            originalPurchaseItemId: line.originalPurchaseItemId,
            itemId: line.itemId,
            itemNameFallback: line.itemName,
            purchaseOrderItemId: line.purchaseOrderItemId,
            purchaseReceiptItemId: line.purchaseReceiptItemId,
            quantity: `-${line.quantity}`,
            itemUnitId: line.itemUnitId,
            unitCode: line.unitCode,
            baseUnitCode: line.baseUnitCode,
            conversionFactor: line.conversionFactor,
            quantityIncrement: line.quantityIncrement,
            unitVersion: line.unitVersion,
            baseQuantity: `-${line.returnBaseQuantity}`,
            stockPosted: line.shouldDeductStock,
            allocatedComponents: line.allocatedComponents,
            unitPrice: line.unitPrice,
            tax: toDbAmount(subMoney('0', taxText, currency), currency, { integerDigits: 13 }),
            taxRate: line.taxRate.toString(),
            taxAmount: toDbAmount(subMoney('0', taxText, currency), currency, { integerDigits: 13 }),
            taxBreakdown: line.taxBreakdown,
            total: toDbAmount(
              subMoney('0', amountFromMinor(line.lineTotalMinor, currency), currency),
              currency,
              { integerDigits: 11 },
            ),
            isStructuredLine: true,
            shouldDeductStock: line.shouldDeductStock,
            isV1: true,
            stockOrigin: line.stockOrigin,
            returnQtyNumber: Number(line.quantity),
            returnBaseMills: line.returnBaseMills,
            returnBaseQty: line.returnBaseQuantity,
            serialIds: line.serialIds,
            serialNumbers: line.serialNumbers,
            resolvedSerialIds: [],
            lockMappingIn11b: line.lockMappingIn11b,
            itemUnitIdLock: line.itemUnitId,
            unitIdLock: line.unitId,
            unitVersionLock: line.unitVersion,
            conversionFactorLock: line.conversionFactor,
          }
        })
        returnSubtotal = planned.totals.subtotal
        returnTax = planned.totals.tax
        returnTotal = planned.totals.total
        returnTaxBreakdown = planned.totals.taxBreakdown
        headerReason = planned.reason ?? undefined
        headerReturnReason = planned.returnReason ?? undefined
      } else {
        const legacyReturnLinesList = legacyReturnLines ?? []
        returnSubtotal = sumMoney(legacyReturnLinesList.map((line) => line.lineTotal), currency)
        returnTax = sumMoney(legacyReturnLinesList.map((line) => line.taxAmount), currency)
        returnTotal = sumMoney(legacyReturnLinesList.map((line) => line.total), currency)
        returnTaxBreakdown = aggregateTaxBreakdownForCurrency(
          [legacyReturnLinesList.flatMap((line) => {
            if (line.taxBreakdown.length > 0) return line.taxBreakdown
            if (compareMoney(line.taxAmount, '0', currency) > 0) {
              return [{
                taxName: 'Flat tax',
                rate: line.taxRate,
                amount: Number(line.taxAmount),
                accountId: null,
                includedInPrice: false,
              }]
            }
            return []
          })],
          currency,
        )
        writeLines = legacyReturnLinesList.map((line): ReturnWriteLine => ({
          originalPurchaseItemId: line.item.id,
          itemId: line.item.itemId,
          itemNameFallback: line.item.itemName,
          purchaseOrderItemId: line.isStructuredLine ? line.item.purchaseOrderItemId ?? null : null,
          purchaseReceiptItemId: line.isStructuredLine ? line.item.purchaseReceiptItemId ?? null : null,
          quantity: (-line.returnQty).toString(),
          itemUnitId: line.isStructuredLine ? line.item.itemUnitId : null,
          unitCode: line.isStructuredLine ? line.item.unitCode : null,
          baseUnitCode: line.isStructuredLine ? line.item.baseUnitCode : null,
          conversionFactor: line.isStructuredLine ? line.item.conversionFactor : null,
          quantityIncrement: line.isStructuredLine ? line.item.quantityIncrement : null,
          unitVersion: line.isStructuredLine ? line.item.unitVersion : null,
          baseQuantity: line.isStructuredLine ? `-${line.returnBaseQty!}` : null,
          stockPosted: line.isStructuredLine ? line.shouldDeductStock : null,
          allocatedComponents: line.isStructuredLine ? line.allocatedComponents ?? null : null,
          unitPrice: toDbAmount(line.item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxRate: line.taxRate.toString(),
          taxAmount: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxBreakdown: line.taxBreakdown,
          total: toDbAmount(subMoney('0', line.total, currency), currency, { integerDigits: 11 }),
          isStructuredLine: line.isStructuredLine,
          shouldDeductStock: line.shouldDeductStock,
          isV1: false,
          stockOrigin: line.isStructuredLine ? line.stockOrigin : 'none',
          returnQtyNumber: line.returnQty,
          returnBaseMills: line.returnBaseMills,
          returnBaseQty: line.returnBaseQty ?? '',
          serialIds: [],
          serialNumbers: [],
          resolvedSerialIds: [],
          lockMappingIn11b: false,
          itemUnitIdLock: null,
          unitIdLock: null,
          unitVersionLock: null,
          conversionFactorLock: null,
        }))
        headerReason = legacyParsed.reason
        headerReturnReason = legacyParsed.returnReason
      }

      // Phase 1 - lock and validate only, before any write (LOCK_ORDER).
      // Slot 7: the actor.
      const [actor] = await tx
        .select({ id: users.id, isActive: users.isActive })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id)))
        .limit(1)
        .for('key share')
      if (isV1 && !actor?.isActive) throw uomError('UOM_PERMISSION_DENIED')

      let supplierReversal: {
        supplierId: string
        previousBalance: string
        newBalance: string
      } | null = null
      if (originalPurchase.supplierId) {
        const [currentSupplier] = await tx
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, tenantId)))
          .for('update')
        if (compareMoney(returnTotal, '0', currency) > 0) {
          const previousBalance = moneyText(currentSupplier?.balance || '0', currency)
          const newBalance = subMoney(previousBalance, returnTotal, currency)
          supplierReversal = {
            supplierId: originalPurchase.supplierId,
            previousBalance,
            newBalance,
          }
        }
      }

      // Acquire the daily counter (LOCK_ORDER slot 10, shared 'purchase_invoice_'
      // advisory lock with 'PI') BEFORE locking items (11a) and warehouse_stock (11c).
      const returnPurchaseNo = await nextDailyCounterNumber(tx, tenantId, 'PR', new Date())

      // 11a: items FOR UPDATE, sorted by id.
      const lockItemIds = Array.from(new Set(
        writeLines
          .map((line) => line.itemId)
          .filter((value): value is string => typeof value === 'string' && value.length > 0),
      )).sort()
      const itemMap = new Map<string, typeof itemsTable.$inferSelect>()
      if (lockItemIds.length > 0) {
        const lockedItems = await tx
          .select()
          .from(itemsTable)
          .where(and(eq(itemsTable.tenantId, tenantId), inArray(itemsTable.id, lockItemIds)))
          .orderBy(itemsTable.id)
          .for('update')
        for (const row of lockedItems) itemMap.set(row.id, row)
        if (itemMap.size !== lockItemIds.length) throw uomError('UOM_REFERENCE_INVALID')
        for (const line of writeLines) {
          const lineItemId = line.itemId
          if (!lineItemId) continue
          const catalogItem = itemMap.get(lineItemId)
          if (!catalogItem) throw uomError('UOM_REFERENCE_INVALID')
          if (line.isV1) {
            if ((catalogItem.requiresWholeQuantity || catalogItem.trackSerialNumbers)
              && line.returnBaseMills % THOUSAND !== zero) {
              throw uomError('UOM_QTY_NOT_DIVISIBLE')
            }
          } else if (line.isStructuredLine && line.shouldDeductStock) {
            if (catalogItem.trackSerialNumbers) {
              throw uomError('UOM_SERIAL_INVALID', 'Serialised UOM purchase returns must be reversed by cancelling the purchase.')
            }
            if (catalogItem.requiresWholeQuantity && line.returnBaseMills % THOUSAND !== zero) {
              throw uomError('UOM_QTY_NOT_DIVISIBLE')
            }
          }
        }
      }

      // 11b: referenced vocabulary and mappings FOR KEY SHARE, sorted by id.
      // Every v1 line's mapping and unit rows are locked (including historical
      // original mappings); active/current configuration is enforced only on
      // non-original alternative mappings.
      if (isV1) {
        const v1Lines = writeLines.filter((line) => line.isV1)
        const unitIds = Array.from(new Set(
          v1Lines
            .map((line) => line.unitIdLock)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        )).sort()
        const unitRows = unitIds.length > 0
          ? await tx
            .select({ id: unitsOfMeasure.id, isActive: unitsOfMeasure.isActive })
            .from(unitsOfMeasure)
            .where(and(eq(unitsOfMeasure.tenantId, tenantId), inArray(unitsOfMeasure.id, unitIds)))
            .orderBy(unitsOfMeasure.id)
            .for('key share')
          : []
        const unitMap = new Map(unitRows.map((row) => [row.id, row]))
        const mappingIds = Array.from(new Set(
          v1Lines
            .map((line) => line.itemUnitIdLock)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        )).sort()
        const mappingRows = mappingIds.length > 0
          ? await tx
            .select({
              id: itemUnits.id,
              itemId: itemUnits.itemId,
              unitId: itemUnits.unitId,
              conversionFactor: itemUnits.conversionFactor,
              isActive: itemUnits.isActive,
              allowPurchase: itemUnits.allowPurchase,
              version: itemUnits.version,
            })
            .from(itemUnits)
            .where(and(eq(itemUnits.tenantId, tenantId), inArray(itemUnits.id, mappingIds)))
            .orderBy(itemUnits.id)
            .for('key share')
          : []
        const mappingMap = new Map(mappingRows.map((row) => [row.id, row]))
        for (const line of v1Lines) {
          const itemUnitIdLock = line.itemUnitIdLock
          if (!itemUnitIdLock) {
            if (line.lockMappingIn11b) throw uomError('UOM_REFERENCE_INVALID')
            continue
          }
          const mapping = mappingMap.get(itemUnitIdLock)
          if (!mapping) throw uomError('UOM_REFERENCE_INVALID')
          if (line.itemId && mapping.itemId !== line.itemId) throw uomError('UOM_ITEM_MISMATCH')
          const unit = unitMap.get(mapping.unitId)
          if (!unit) throw uomError('UOM_REFERENCE_INVALID')
          if (line.unitIdLock && mapping.unitId !== line.unitIdLock) throw uomError('UOM_CONFIG_STALE')
          if (!line.lockMappingIn11b) continue
          if (!mapping.isActive || !unit.isActive) throw uomError('UOM_UNIT_INACTIVE')
          if (!mapping.allowPurchase) throw uomError('UOM_CONTEXT_NOT_ALLOWED')
          if (line.unitVersionLock === null || Number(mapping.version) !== line.unitVersionLock) {
            throw uomError('UOM_CONFIG_STALE')
          }
          if (line.conversionFactorLock === null) throw uomError('UOM_CONFIG_STALE')
          const lockedFactor = formatConversionFactor(parseConversionFactor(mapping.conversionFactor))
          if (lockedFactor !== line.conversionFactorLock) throw uomError('UOM_CONFIG_STALE')
        }
      }

      // 11c: warehouse_stock FOR UPDATE, sorted by item id.
      const stockWarehouseId = originalPurchase.warehouseId
      const stockItemIds = Array.from(new Set(
        writeLines
          .filter((line) => line.shouldDeductStock && line.itemId)
          .map((line) => line.itemId as string),
      )).sort()
      const stockByItem = new Map<string, typeof warehouseStock.$inferSelect>()
      const legacyAvailableByItem = new Map<string, bigint>()
      if (stockWarehouseId && stockItemIds.length > 0) {
        const lockedStocks = await tx
          .select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.tenantId, tenantId),
            eq(warehouseStock.warehouseId, stockWarehouseId),
            inArray(warehouseStock.itemId, stockItemIds),
          ))
          .orderBy(warehouseStock.itemId)
          .for('update')
        for (const row of lockedStocks) stockByItem.set(row.itemId, row)
        const structuredReservedByItem = new Map<string, bigint>()
        for (const line of writeLines) {
          const lineItemId = line.itemId
          if (!lineItemId || !line.shouldDeductStock) continue
          if (!line.isStructuredLine) continue
          structuredReservedByItem.set(
            lineItemId,
            (structuredReservedByItem.get(lineItemId) ?? zero) + line.returnBaseMills,
          )
        }
        for (const itemId of stockItemIds) {
          const beforeMills = mills(stockByItem.get(itemId)?.currentStock ?? '0')
          const structuredReserved = structuredReservedByItem.get(itemId) ?? zero
          if (structuredReserved > zero && beforeMills < structuredReserved) throw uomError('INSUFFICIENT_STOCK')
          legacyAvailableByItem.set(
            itemId,
            beforeMills > structuredReserved ? beforeMills - structuredReserved : zero,
          )
        }
      }

      // 11d: applicable serial rows FOR UPDATE, sorted by id.
      // Serial requirements come from historical posting evidence (the origin
      // serial movements), never from the current catalogue flags alone.
      const allSerialIds: string[] = []
      for (const line of writeLines) {
        if (!line.isV1 && !(line.isStructuredLine && line.shouldDeductStock)) continue
        const catalogItem = line.itemId ? itemMap.get(line.itemId) : undefined
        if (!catalogItem) throw uomError('UOM_REFERENCE_INVALID')
        const hasRequestedSerials = line.isV1 && (line.serialIds.length > 0 || line.serialNumbers.length > 0)
        if (!line.shouldDeductStock || line.stockOrigin === 'none') {
          if (line.isV1 && hasRequestedSerials) throw uomError('UOM_SERIAL_INVALID')
          line.resolvedSerialIds = []
          continue
        }
        let originSerialIds: Set<string>
        if (line.stockOrigin === 'purchase') {
          if (!line.originalPurchaseItemId) throw uomError('UOM_SERIAL_INVALID')
          const rows = await tx
            .select({ serialNumberId: serialNumberMovements.serialNumberId })
            .from(serialNumberMovements)
            .where(and(
              eq(serialNumberMovements.tenantId, tenantId),
              eq(serialNumberMovements.referenceType, 'purchase'),
              eq(serialNumberMovements.referenceId, originalPurchase.id),
              eq(serialNumberMovements.purchaseItemId, line.originalPurchaseItemId),
              eq(serialNumberMovements.toStatus, 'available'),
            ))
          originSerialIds = new Set(rows.map((row) => row.serialNumberId))
        } else if (line.stockOrigin === 'receipt') {
          if (!line.purchaseReceiptItemId) throw uomError('UOM_SERIAL_INVALID')
          const rows = await tx
            .select({ serialNumberId: serialNumberMovements.serialNumberId })
            .from(serialNumberMovements)
            .where(and(
              eq(serialNumberMovements.tenantId, tenantId),
              eq(serialNumberMovements.referenceType, 'purchase_order_receive'),
              eq(serialNumberMovements.purchaseReceiptItemId, line.purchaseReceiptItemId),
              eq(serialNumberMovements.toStatus, 'available'),
            ))
          originSerialIds = new Set(rows.map((row) => row.serialNumberId))
        } else {
          throw uomError('UOM_SERIAL_INVALID')
        }
        const hasOriginSerials = originSerialIds.size > 0

        if (!line.isV1) {
          // Legacy structured returns cannot identify individual physical serials.
          if (hasOriginSerials || catalogItem.trackSerialNumbers) {
            throw uomError('UOM_SERIAL_INVALID', 'Serialised UOM purchase returns must be reversed by cancelling the purchase.')
          }
          line.resolvedSerialIds = []
          continue
        }

        if (!hasOriginSerials) {
          if (hasRequestedSerials) throw uomError('UOM_SERIAL_INVALID')
          line.resolvedSerialIds = []
          continue
        }

        const expectedCount = expectedWholeSerialCount(line.returnBaseMills)
        if (line.serialIds.length > 0 && line.serialNumbers.length > 0) {
          throw uomError('UOM_SERIAL_INVALID')
        }
        let candidateIds: string[]
        if (line.serialNumbers.length > 0) {
          const uniqueNumbers = Array.from(new Set(line.serialNumbers))
          if (uniqueNumbers.length !== line.serialNumbers.length) throw uomError('UOM_SERIAL_INVALID')
          const rows = await tx
            .select({ id: itemSerialNumbers.id })
            .from(itemSerialNumbers)
            .where(and(
              eq(itemSerialNumbers.tenantId, tenantId),
              eq(itemSerialNumbers.itemId, catalogItem.id),
              inArray(itemSerialNumbers.serialNumber, uniqueNumbers),
            ))
          if (rows.length !== uniqueNumbers.length) throw uomError('UOM_SERIAL_INVALID')
          candidateIds = rows.map((row) => row.id)
        } else {
          candidateIds = [...line.serialIds]
        }
        if (candidateIds.length !== expectedCount) throw uomError('UOM_SERIAL_COUNT_MISMATCH')
        if (candidateIds.some((serialId) => !originSerialIds.has(serialId))) {
          throw uomError('UOM_SERIAL_INVALID')
        }
        line.resolvedSerialIds = candidateIds
        allSerialIds.push(...candidateIds)
      }
      if (allSerialIds.length > 0) {
        assertUniqueSerialIds(allSerialIds)
        const serialIdsSorted = Array.from(new Set(allSerialIds)).sort()
        const lockedSerials = await tx
          .select()
          .from(itemSerialNumbers)
          .where(and(
            eq(itemSerialNumbers.tenantId, tenantId),
            inArray(itemSerialNumbers.id, serialIdsSorted),
          ))
          .orderBy(itemSerialNumbers.id)
          .for('update')
        const serialMap = new Map(lockedSerials.map((row) => [row.id, row]))
        if (serialMap.size !== serialIdsSorted.length) throw uomError('UOM_SERIAL_INVALID')
        for (const line of writeLines) {
          if (!line.isV1 || line.resolvedSerialIds.length === 0) continue
          const serialItemId = line.itemId
          if (!serialItemId) throw uomError('UOM_SERIAL_INVALID')
          validatePhysicalSerials({
            baseMills: line.returnBaseMills,
            serialIds: line.resolvedSerialIds,
            serials: lockedSerials,
            tenantId,
            itemId: serialItemId,
            warehouseId: originalPurchase.warehouseId,
            requireAvailable: true,
          })
          let movementRows: Array<{ serialNumberId: string }>
          if (line.stockOrigin === 'purchase') {
            if (!line.originalPurchaseItemId) throw uomError('UOM_SERIAL_INVALID')
            movementRows = await tx
              .select({ serialNumberId: serialNumberMovements.serialNumberId })
              .from(serialNumberMovements)
              .where(and(
                eq(serialNumberMovements.tenantId, tenantId),
                eq(serialNumberMovements.referenceType, 'purchase'),
                eq(serialNumberMovements.referenceId, originalPurchase.id),
                eq(serialNumberMovements.purchaseItemId, line.originalPurchaseItemId),
                eq(serialNumberMovements.toStatus, 'available'),
                inArray(serialNumberMovements.serialNumberId, line.resolvedSerialIds),
              ))
          } else if (line.stockOrigin === 'receipt') {
            if (!line.purchaseReceiptItemId) throw uomError('UOM_SERIAL_INVALID')
            movementRows = await tx
              .select({ serialNumberId: serialNumberMovements.serialNumberId })
              .from(serialNumberMovements)
              .where(and(
                eq(serialNumberMovements.tenantId, tenantId),
                eq(serialNumberMovements.referenceType, 'purchase_order_receive'),
                eq(serialNumberMovements.purchaseReceiptItemId, line.purchaseReceiptItemId),
                eq(serialNumberMovements.toStatus, 'available'),
                inArray(serialNumberMovements.serialNumberId, line.resolvedSerialIds),
              ))
          } else {
            throw uomError('UOM_SERIAL_INVALID')
          }
          const foundSerials = new Set(movementRows.map((row) => row.serialNumberId))
          if (line.resolvedSerialIds.some((serialId) => !foundSerials.has(serialId))) {
            throw uomError('UOM_SERIAL_INVALID')
          }
        }
      }

      // Slot 12: all writes happen after the locks of 11a-11d are held.
      const [returnPurchase] = await tx.insert(purchases).values(purchaseInsert({
        tenantId,
        purchaseNo: returnPurchaseNo,
        supplierId: originalPurchase.supplierId,
        warehouseId: originalPurchase.warehouseId,
        // Station 1.8: the return carries the branch of the invoice it
        // returns against.
        branchId: returnBranchId,
        supplierInvoiceNo: originalPurchase.supplierInvoiceNo ? `RET-${originalPurchase.supplierInvoiceNo}` : null,
        paymentTerm: originalPurchase.paymentTerm,
        subtotal: toDbAmount(subMoney('0', returnSubtotal, currency), currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(subMoney('0', returnTax, currency), currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(
          returnTaxBreakdown
            ? returnTaxBreakdown.map((b) => ({ ...b, amount: -b.amount }))
            : null
        ),
        total: toDbAmount(subMoney('0', returnTotal, currency), currency, { integerDigits: 11 }),
        paidAmount: '0',
        status: 'pending',
        isReturn: true,
        returnAgainst: id,
        returnReason: headerReturnReason || null,
        notes: headerReason || `Return against ${originalPurchase.purchaseNo}`,
        costCenterId: originalPurchase.costCenterId,
        createdBy: session.user.id,
      })).returning()

      // Create the return purchase items. The amounts are the stored line's share (see
      // above), so repeated partial returns sum exactly to the stored line.
      // R33: a linked return line carries the catalogue name, not a name the
      // original line may have stored wrongly.
      const returnItemNames = await catalogueItemNames(
        tx,
        tenantId,
        writeLines.map((line) => line.itemId).filter((value): value is string => Boolean(value))
      )
      for (const line of writeLines) {
        const [createdItem] = await tx.insert(purchaseItems).values({
          tenantId,
          purchaseId: returnPurchase.id,
          itemId: line.itemId,
          itemName: line.itemId
            ? catalogueNameOf(returnItemNames, line.itemId) ?? line.itemNameFallback
            : line.itemNameFallback,
          quantity: line.quantity,
          originalPurchaseItemId: line.originalPurchaseItemId,
          ...(line.isV1 || line.isStructuredLine ? {
            purchaseOrderItemId: line.purchaseOrderItemId,
            purchaseReceiptItemId: line.purchaseReceiptItemId,
            allocatedComponents: line.allocatedComponents,
          } : {}),
          stockPosted: line.stockPosted,
          ...(line.isStructuredLine ? {
            itemUnitId: line.itemUnitId,
            unitCode: line.unitCode,
            baseUnitCode: line.baseUnitCode,
            conversionFactor: line.conversionFactor,
            quantityIncrement: line.quantityIncrement,
            unitVersion: line.unitVersion,
            baseQuantity: line.baseQuantity,
          } : {}),
          unitPrice: line.unitPrice,
          tax: line.tax,
          taxRate: line.taxRate,
          taxAmount: line.taxAmount,
          taxBreakdown: toTaxBreakdownJson(line.taxBreakdown.length > 0 ? line.taxBreakdown : null),
          total: line.total,
        }).returning({ id: purchaseItems.id })
        line.createdPurchaseItemId = createdItem.id
      }

      // Reverse stock for returned items
      const reversalWarehouseId = originalPurchase.warehouseId
      if (reversalWarehouseId) {
        for (const line of writeLines) {
          const stockItemId = line.itemId
          if (!line.shouldDeductStock || !stockItemId || !returnMovementBranchId) continue
          const existingStock = stockByItem.get(stockItemId)
          let movementQty: string
          if (line.isStructuredLine) {
            movementQty = line.returnBaseQty
          } else {
            const availableMills = legacyAvailableByItem.get(stockItemId) ?? zero
            const requestedMills = requireInventoryQuantity(
              exactRatioOfDecimal(parseQuantity(String(line.returnQtyNumber))),
            ).mills
            const actualMills = availableMills < requestedMills ? availableMills : requestedMills
            legacyAvailableByItem.set(stockItemId, availableMills - actualMills)
            if (actualMills <= zero) continue
            movementQty = formatBaseQuantity(actualMills)
          }

          if (existingStock) {
            const existingMills = mills(existingStock.currentStock)
            const baselineMills = existingMills < zero ? zero : existingMills
            const movementMills = line.isStructuredLine
              ? line.returnBaseMills
              : mills(movementQty)
            const nextStockText = formatBaseQuantity(baselineMills - movementMills)
            await tx.update(warehouseStock)
              .set({
                currentStock: line.isStructuredLine
                  ? sql`${warehouseStock.currentStock} - ${movementQty}`
                  : nextStockText,
                updatedAt: new Date(),
              })
              .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, tenantId)))
            stockByItem.set(stockItemId, { ...existingStock, currentStock: nextStockText })
          }

          // Create stock movement record
          await tx.insert(stockMovements).values(stockMovementInsert({
            tenantId,
            warehouseId: reversalWarehouseId,
            itemId: stockItemId,
            type: 'out',
            quantity: movementQty,
            purchaseItemId: line.createdPurchaseItemId,
            ...(line.isStructuredLine && line.stockOrigin === 'receipt' && line.purchaseReceiptItemId
              ? { purchaseReceiptItemId: line.purchaseReceiptItemId }
              : {}),
            // Station 1.8: the movement carries the branch of its own stock
            // location.
            branchId: returnMovementBranchId,
            notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
            referenceType: 'purchase',
            referenceId: returnPurchase.id,
            createdBy: session.user.id,
          }))
        }
      }

      // Serial numbers of returned physical units move to returned.
      const returnedSerialIds = Array.from(new Set(
        writeLines.flatMap((line) => (line.isV1 ? line.resolvedSerialIds : [])),
      )).sort()
      if (returnedSerialIds.length > 0) {
        await tx.update(itemSerialNumbers)
          .set({ status: 'returned', updatedAt: new Date() })
          .where(and(
            eq(itemSerialNumbers.tenantId, tenantId),
            inArray(itemSerialNumbers.id, returnedSerialIds),
          ))
        const serialMovementValues = writeLines.flatMap((line) => (
          line.isV1
            ? line.resolvedSerialIds.map((serialNumberId) => ({
              tenantId,
              serialNumberId,
              fromStatus: 'available' as const,
              toStatus: 'returned' as const,
              fromWarehouseId: reversalWarehouseId,
              referenceType: 'purchase',
              referenceId: returnPurchase.id,
              ...(line.createdPurchaseItemId ? { purchaseItemId: line.createdPurchaseItemId } : {}),
              ...(line.stockOrigin === 'receipt' && line.purchaseReceiptItemId
                ? { purchaseReceiptItemId: line.purchaseReceiptItemId }
                : {}),
              changedBy: session.user.id,
              notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
            }))
            : []
        ))
        if (serialMovementValues.length > 0) {
          await tx.insert(serialNumberMovements).values(serialMovementValues)
        }
      }

      // Reverse supplier balance (deferred until after the stock reversal)
      if (supplierReversal) {
        await tx.update(suppliers)
          .set({ balance: toDbAmount(supplierReversal.newBalance, currency, { integerDigits: 11 }) })
          .where(and(eq(suppliers.id, supplierReversal.supplierId), eq(suppliers.tenantId, tenantId)))

        await tx.insert(supplierBalanceAudit).values({
          tenantId,
          supplierId: supplierReversal.supplierId,
          type: 'return',
          amount: toDbAmount(subMoney('0', returnTotal, currency), currency, { integerDigits: 11 }),
          previousBalance: toDbAmount(supplierReversal.previousBalance, currency, { integerDigits: 11 }),
          newBalance: toDbAmount(supplierReversal.newBalance, currency, { integerDigits: 11 }),
          referenceType: 'purchase',
          referenceId: returnPurchase.id,
          notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
          createdBy: session.user.id,
        })
      }

      // Post return to GL with template breakdown for per-account entries
      // Use positive amounts + isReturn flag (GL function handles reversal)
      await postPurchaseToGL(tx, tenantId, {
        purchaseId: returnPurchase.id,
        invoiceNumber: returnPurchaseNo,
        purchaseDate: new Date().toISOString().split('T')[0],
        subtotal: Number(returnSubtotal),
        tax: Number(returnTax),
        discount: 0,
        total: Number(returnTotal),
        amountPaid: 0,
        supplierId: originalPurchase.supplierId || null,
        costCenterId: originalPurchase.costCenterId || null,
        taxBreakdown: returnTaxBreakdown || undefined,
        isReturn: true,
      })

      return {
        data: returnPurchase,
        tenantId,
        supplierId: originalPurchase.supplierId,
      }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    logAndBroadcast(result.tenantId, 'purchase', 'created', result.data.id, { branchIds: [result.data.branchId] })
    if (result.supplierId) {
      logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId)
    }
    logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [result.data.branchId] })

    return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom

    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // return is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/purchases/[id]/return', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/purchases/[id]/return', error)
    return NextResponse.json({ error: 'Failed to create purchase return' }, { status: 500 })
  }
}
