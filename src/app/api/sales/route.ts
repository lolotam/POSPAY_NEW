import { attemptWhere, paymentAttemptView, refuseAttempt, verifyPaymentAttempt } from '@/lib/pos/payment-attempts'
import {direct,isPrepared} from '@/lib/pos/offline/replay'
import { randomUUID } from 'node:crypto'
import { finishDepositCheckout, planDepositCheckoutPosting, prepareDepositCheckout } from '@/lib/appointments/deposits/checkout'
import { depositCollectionAccount } from '@/lib/appointments/deposits/posting'
import { setBookingLockTimeout } from '@/lib/appointments/booking/http'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { hasReservedSerialConflict } from '@/lib/inventory/serial-numbers'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'
import {settlementContext} from '@/lib/pos/offline/settlement'
import {saleFingerprint} from '@/lib/pos/offline/sale-fingerprint'
import {deferIfCollecting} from '@/lib/effects/scope'
import {computeSplitReturn,splitReturnGoods,splitReturnService,type Restored} from '@/lib/sales/split-return'
import {terminalReferenceConflict,reviewedShift,managerResolutions,recordAppliedAttempt,recoveredSettlement} from '@/lib/pos/split-terminal'
import {priceRedemption, redemptionPreTipBasis} from '@/lib/sales/loyalty-redemption'
import { lineTotalOf, loyaltyReturnBasis, loyaltyReturnMoney, returnedLineTotalOf } from '@/lib/sales/loyalty-return'
import { invoiceAfterRedemption } from '@/lib/sales/invoice-total'
import { hasPositiveServiceCharge, serviceChargeReturnSaleItemValues, serviceChargeSaleHeader, serviceChargeSaleItemValues } from '@/lib/sales/service-charge-line'
import { originalServiceChargeEvidence, ServiceChargeMismatch, serviceChargeEntitlementForReturn, sumPriorServiceReversals } from '@/lib/sales/service-charge-return'
import { splitPartServiceEvidence, splitPartServiceSaleHeader } from '@/lib/pos/split-service'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { splitReturnFields, finishSplit, partReservationError, partReservationIssue, reserveSerialShare } from '@/lib/pos/split-issuance'
import { verifyCheckout, nextBillVersion, lockBill, readSplit, refuse, splitSettlementResult } from '@/lib/pos/restaurant-bill'
import { discountableSubtotal, discountedLineTotals } from '@/lib/pos/gift-discount'
import { giftFaceSeparatedSaleGlTax } from '@/lib/accounting/gift-face-tax'
import { resolveIssuedGiftEvidence } from '@/lib/sales/gift-issuance-evidence'
import { canActOnStoredOrderType } from '@/lib/pos/restaurant-order-type-access'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { settleKitchen } from '@/lib/pos/restaurant-kitchen'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { sales, saleItems, saleItemPerformers, items, payments, customers, customerCreditTransactions, workOrders, vehicles, warehouseStock, warehouses, loyaltyPrograms, loyaltyTiers, loyaltyTransactions, refunds, heldSales, salesOrders, posOpeningEntries, posPaymentAttempts, giftCards, giftCardTransactions, restaurantBillPartLines, restaurantBillParts, restaurantOrders, activities, branches, users, serviceDeposits, costCenters, itemUnits, unitsOfMeasure, modifiers, type PaymentMethod } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { eq, and, asc, desc, sql, or, ilike, inArray, ne } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { generateActivityDescription, logActivityTx, logServiceChargePostingExceptionTx } from '@/lib/utils/activity-log'
import { requirePermission } from '@/lib/auth/roles'
import { sameHoldRevision } from '@/lib/held-sales/revision'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { DEFAULT_CURRENCY_CODE, absMoney, addMoney, compareMoney, mulMoney, parseMoneyInput, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { fromMinor } from '@/lib/money/money'
import { depositReturnLegs, readDepositReturnShare, restoreDepositOnReturn } from '@/lib/appointments/deposits/return'
import { depositRouteRefusal } from '@/lib/appointments/deposits/route-error'
import { depositPriorReturnedTotal as sumPriorReturnedTotals } from '@/lib/appointments/deposits/return-share'
import { lockAppointmentDeposit } from '@/lib/appointments/deposits/transaction'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { computePosExclusiveTax } from '@/lib/pos/cart-money'
import { computePhysicalAvailability } from '@/lib/pos/hold-stock'
import { checkAvailability } from '@/lib/uom/availability'
import { exactDecimalToString, normalizeExactDecimal, parseConversionFactor, parseExactDecimal, pow10 } from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import { validateLockedHeldSaleForResume, type ValidatedResumedHold } from '@/lib/uom/holds'
import { uomErrorResponse } from '@/lib/uom/http'
import { prelockInventory } from '@/lib/uom/locks'
import { allocateReturnEntitlement, amountFromMinor, minorFromAmount } from '@/lib/uom/money'
import { formatBaseQuantity, parseBaseQuantityText, parseQuantity } from '@/lib/uom/quantity'
import { parseCommercialUomRequestWithClient } from '@/lib/uom/resolve'
import {
  extractUomClient, lockAndValidateSaleUnits, prepareSaleUnits, saleBodyOptions, saleLineCost,
  saleStockLine, saleUnitSnapshot, type AcceptedSaleSnapshotInput, type LockedSalePlan, type SaleLineInput,
} from '@/lib/uom/sale'
import { assertBaseQuantityAssertion, assertFactorAssertion, hasOwnKey, isValidUuid } from '@/lib/uom/snapshot'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { getAccountingConfig, postGiftCardSaleToGL, postSaleToGL, resolveGiftCardSaleAccountIds, resolveServiceChargeReturnPosting } from '@/lib/accounting/auto-post'
import { planGLPosting } from '@/lib/accounting/gl'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { requireAccountingConfig, requireOverpaymentAdvanceAccount } from '@/lib/accounting/validate-config'
import { checkSaleAnomalies, checkRefundAnomalies, checkDuplicateTransaction } from '@/lib/ai/anomaly-detector'
import { auditSaleCalculation } from '@/lib/ai/calculation-auditor'
import { auditSaleIntegrity } from '@/lib/audit/realtime-hooks'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax, type PerItemTaxResult } from '@/lib/utils/tax-recalculate'
import { aggregateTaxBreakdownForCurrency, calculateItemTaxForCurrency, type TaxBreakdownItem, type TaxBreakdownJson, toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { salesListSchema, createSaleSchema, type UomSaleEvidence } from '@/lib/validation/schemas/sales'
import { isRefundMethod } from '@/lib/sales/refund-methods'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type IdempotencyReservation } from '@/lib/idempotency'
import { branchIdOf, findOpenShiftOfCashier, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, COMPANY_SCOPE, isRowInScope, requireBranchAccess, scopeOf, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { paymentInsert, refundInsert, salesInsert, type SalesInsert } from '@/lib/branches/inserts'
import { computeReturnRefundPlan, computeStoreCreditRefundPlan, computeTenderChannels, planSplitTenders, planTenders, saleRefundRows, splitRefundByTender, validateRefundSplit, type RefundableTender, type ReturnRefundPlan, type TenderPlan } from '@/lib/sales/tenders'
import {
  readSalePaymentAllocations,
  readSalePaymentAllocationsBatch,
  notLegacyHeaderPinRow,
  saleOutstanding,
  type SaleReturnInputRow,
} from '@/lib/sales/outstanding'
import { readSalePaymentMethods } from '@/lib/sales/payment-methods'
import { earnedPoints as loyaltyEarnedPoints, reversalTargetPoints } from '@/lib/loyalty/points'
import { consumeReservation } from '@/lib/pos/offline/credit-server'
import { creditCapacity } from '@/lib/customers/credit-limit'
import { errorResponse as catalogueErrorResponse } from '@/lib/errors/response'
import { substituteLayawayTenders } from '@/lib/layaways/summary-payment'
import { paymentRowsInTenderOrder } from '@/lib/sales/payment-order'
import { computeReturnAmount, type ExpandedCartItem } from '@/lib/sales/return-amount'
import { planStructuredSaleReturn, type StructuredSaleReturnPlan } from '@/lib/uom/sale-return-posting'
import { computeRefundedByMethod } from '@/lib/sales/refund-consumption'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { normalizePerformers, publicPerformers, validatePerformerShares, type PerformerShare } from '@/lib/sales/performers'
import { cashOfTenders, checkOpenShiftForCash } from '@/lib/pos/open-shift'
import { createFreshHoldCache, finaliseSaleLineStock, issueGiftCardsForSale, loadRecipeStockImpactItemIds, postSaleVoucherToGL, prepareRecipeReturnRestores, recordSaleTenders, resolveSaleCostCenter, restoreRecipeStockForReturn, saleStockPairKey, type LockedSaleItemRow, type LockedSaleStockRow, type SaleStockPrelock } from '@/lib/sales/sale-finalisation'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { checkPosProfileRules, resolveCartLinePrices, resolveSalePosProfileRules } from '@/lib/pos/profile-rules'
import { computeSalonPostingBasis, postSalonCommission, SalonPostingError } from '@/lib/commissions/posting'
import { isSalonReversalSource, postSalonReversals, prepareSalonReturnReversals, SalonReversalError, validateSalonReturnLinks } from '@/lib/commissions/reversals'
import { acquireSalonRuleLock, sampleOperationClock } from '@/lib/commissions/posting-rules'
import { authorizeReturnReplay, hasOriginRegisterAssignment, ReturnReplayRefusal } from '@/lib/sales/return-replay'
import { CommissionBasisError, type ClientTaxEvidence } from '@/lib/commissions/engine'
import { lineTaxFacts, resolveLineTaxFacts } from '@/lib/commissions/posting-tax'
import { readSalonActivation, SalonActivationError } from '@/lib/commissions/activation'
import { assertWorkOrderHasNoLegacyCommission, SalonOwnershipError, type SalonInvoiceOwner } from '@/lib/commissions/ownership'

/**
 * The tax evidence a client sent for a line, or null when it sent none.
 *
 * The evidence never decides what a line earns: the basis prices the line on
 * the facts the server resolved and only checks the evidence against them.
 */
function clientTaxEvidence(
  cartItem:
    | {
        taxAmount?: number | null
        taxTemplateId?: string | null
        taxBreakdown?: unknown
      }
    | undefined
    | null,
): ClientTaxEvidence | null {
  if (!cartItem) return null
  const breakdown = Array.isArray(cartItem.taxBreakdown) ? cartItem.taxBreakdown : null
  const sentAmount = cartItem.taxAmount !== undefined && cartItem.taxAmount !== null
  if (breakdown === null && !sentAmount && (cartItem.taxTemplateId === undefined || cartItem.taxTemplateId === null)) {
    return null
  }
  return {
    taxTemplateId: cartItem.taxTemplateId ?? null,
    taxExempt: null,
    taxAmount: cartItem.taxAmount ?? null,
    breakdown: breakdown as ClientTaxEvidence['breakdown'],
  }
}

type LegacyTaxComponent = Omit<TaxBreakdownItem, 'accountId'> & { accountId?: string | null }

/**
 * The method of a return: the method of the money that was paid back.
 *
 * The header of a return carries one method, so a refund that is split over
 * several methods is written with the method of its largest share. The store
 * credit of the customer is one of the ways the money went back, so it is a
 * share like the others: a refund that went to the credit of the customer is
 * not money of the drawer, and it is written as `credit`: the list of the
 * sales shows the method of the refund beside the amount of the return, so a
 * store credit refund is never shown as a cash refund.
 *
 * A return that paid nothing back at all (the refund only reduced what the
 * customer still owes) has no share at all. Its method is then the method
 * of the original sale, and never a method that was not used: such a return
 * is never labelled `credit` by default.
 */
function methodOfReturn(
  shares: readonly { method: string; amount: string }[],
  storeCreditPart: string,
  currency: string,
  fallbackMethod: string | null,
): PaymentMethod {
  const allShares = [...shares]
  if (compareMoney(storeCreditPart, '0', currency) > 0) {
    allShares.push({ method: 'credit', amount: storeCreditPart })
  }

  // Station QA (fix round 3, P1-3): the store credit of the customer is not
  // money of the drawer: a refund that went to the credit of the customer is
  // a refund to the credit, whatever the size of the other shares. The
  // header names `credit` as soon as one share went to the credit of the
  // customer. The list of the sales shows the split of the refund beside
  // this header, so the split is never lost.
  for (const share of allShares) {
    if (share.method !== 'credit') continue
    if (compareMoney(share.amount, '0', currency) > 0) return 'credit' as PaymentMethod
  }

  let best: { method: string; amount: string } | null = null
  for (const share of allShares) {
    if (compareMoney(share.amount, '0', currency) <= 0) continue
    if (!best || compareMoney(share.amount, best.amount, currency) > 0) best = share
  }
  if (best) return best.method as PaymentMethod

  return ((fallbackMethod ?? 'credit') as PaymentMethod)
}

/** Reprice pre-template VAT using the rates declared by the legacy checkout. */
function repriceLegacySaleTax(
  lines: readonly { itemId: string | null; lineTotal: number | string }[],
  currency: string,
  header: readonly LegacyTaxComponent[],
  lineBreakdowns: readonly (readonly LegacyTaxComponent[] | undefined)[],
) {
  const perItemTax: PerItemTaxResult[] = lines.map((line, index) => {
    const components = lineBreakdowns[index] ?? header
    const priced = calculateItemTaxForCurrency(toAmountText(line.lineTotal), currency, {
      id: '',
      name: '',
      items: components.map((component) => ({ ...component, accountId: component.accountId ?? null })),
    })
    return {
      itemId: line.itemId,
      taxTemplateId: null,
      taxRate: priced.effectiveRate,
      taxAmount: priced.totalTax,
      taxBreakdown: priced.breakdown.length ? priced.breakdown : null,
      baseAmount: priced.baseAmount,
      totalAmount: priced.totalAmount,
    }
  })
  const taxBreakdown = aggregateTaxBreakdownForCurrency(perItemTax.map((line) => line.taxBreakdown ?? []), currency)
  const declared = aggregateTaxBreakdownForCurrency([header.map((component) => ({ ...component, accountId: component.accountId ?? null }))], currency)
  const matches = declared.length === taxBreakdown.length && declared.every((component) =>
    taxBreakdown.some((priced) =>
      priced.accountId === component.accountId &&
      priced.includedInPrice === component.includedInPrice &&
      compareMoney(priced.amount, component.amount, currency) === 0,
    ),
  )
  return matches ? { perItemTax, taxBreakdown } : null
}

async function readSaleBranchBusinessType(db: TenantDb, tenantId: string, branchId: string) {
  const [branch] = await db
    .select({ businessType: activities.businessType })
    .from(branches)
    .innerJoin(
      activities,
      and(eq(activities.tenantId, branches.tenantId), eq(activities.id, branches.activityId)),
    )
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1)
  return branch?.businessType
}

const EXPONENT_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

/** The work order statuses that may still be invoiced (the same list the invoice route accepts). */
const INVOICEABLE_WORK_ORDER_STATUSES: readonly string[] = ['draft', 'confirmed', 'in_progress', 'completed']

/**
 * The restaurant order statuses that may still be invoiced. A cancelled order and a
 * terminal order (completed) may not be sold again.
 */
const INVOICEABLE_RESTAURANT_ORDER_STATUSES: readonly string[] = ['open', 'closed']

/**
 * Expands any scientific-notation number text so precision checks see every decimal
 * digit (including tiny values like 1e-7) before any rounding happens.
 */
function toExactDecimalText(value: number | string): string {
  const raw = typeof value === 'string' ? value.trim() : String(value)
  const match = EXPONENT_PATTERN.exec(raw)
  if (!match) return raw

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = intPart + fracPart
  const pointPosition = intPart.length + exponent

  if (pointPosition <= 0) return `${sign}0.${'0'.repeat(-pointPosition)}${digits}`
  if (pointPosition >= digits.length) return `${sign}${digits}${'0'.repeat(pointPosition - digits.length)}`
  return `${sign}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`
}

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toExactDecimalText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

function absMoneyText(value: string, currency: string): string {
  return compareMoney(value, '0', currency) < 0 ? subMoney('0', value, currency) : roundMoney(value, currency)
}

// GET all sales for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, salesListSchema)
    if (!parsed.success) return parsed.response

    const { search, status, customerId, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the decimals of the amounts compared below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Station 1.9b, disposition F: the list is filtered by the branches of the
      // person, on the count as well as on the rows (B10).
      const scope = scopeOf(session)

      const conditions = [eq(sales.tenantId,session.user.tenantId)]

      const scopedSales = branchFilter(scope, sales.branchId)
      if (scopedSales) conditions.push(scopedSales)

      // Filter by customer
      if (customerId) {
        conditions.push(eq(sales.customerId, customerId))
      }

      // Filter by status
      if (status && status !== 'all') {
        conditions.push(eq(sales.status, status as 'pending' | 'partial' | 'completed' | 'void'))
      }

      // Server-side search filter (invoice number or customer name)
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(sales.offlineReceiptNo, `%${escaped}%`),
            ilike(sales.invoiceNo, `%${escaped}%`),
            ilike(sales.customerName, `%${escaped}%`)
          )!
        )
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(sales)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100) // Max 100 per page
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.sales.findMany({
        where: whereClause,
        with: {
          customer: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            where:(line,{eq})=>eq(line.tenantId,session.user.tenantId),
            with: {
              item: true,
              // Station 4.3: the people who served the line. The lookup of a
              // return reads them, so a return line knows the people of the
              // line it comes from.
              performers: {
                where:(person,{eq})=>eq(person.tenantId,session.user.tenantId),
                with: {
                  user: { columns: { id: true, fullName: true } },
                },
              },
            },
          },
        },
        orderBy: [desc(sales.createdAt)],
        limit,
        offset,
      })

      // Fix round 2 (R20): the header of a sale carries ONE method, so an
      // invoice that was settled with several tenders (3.000 in cash and 2.000
      // on a card) says only the first one and the list of the sales showed a
      // lie about the money that came in. The methods that were really
      // received are read here, in ONE query for the whole page: a query per
      // row would be an N+1 on every page of the list.
      //
      // The reading is tenant-scoped like the rest of the query, and it runs
      // under the scope of the person: a payment row always carries the branch
      // of its sale, so the rows of the sales of the page are the rows of the
      // branches the person may see.
      const methodsBySaleId = await readSalePaymentMethods(
        db,
        session.user.tenantId,
        result.map((sale: typeof result[0]) => sale.id),
      )

      // Get returns only for original sales on the current page (not all returns in DB)
      const originalSaleIds = result
        .filter((s: { isReturn: boolean | null }) => !s.isReturn)
        .map((s: { id: string }) => s.id)

      // Station 1.9c.ii (R-B9): the header of a sale is the denormalised sum of
      // every branch, so it is never answered to a scoped person. The list
      // answers the money of the branches of the person instead, the same way
      // the detail routes do. A payment row can never belong to another branch
      // than its sale, so this is the money of the sales the page already
      // filtered by scope and nothing else.
      const isScoped = scope.mode !== 'company'

      const { bySaleId: returnsBySaleId, moneyRows: pageReturnRows, refundMethodsByReturnId } = await pageReturns(
        db,
        session.user.tenantId,
        originalSaleIds,
        // Station 1.9c.ii (review round 3): the refunds are read in a query of
        // their own, never inside the query of the returns of the page, so the
        // order the returns come back in is the order of PR A.
        //
        // Station QA (shift prefill): that money is the money of the balance
        // of every sale of the page, a company person included. The `all=true`
        // array of a company person carries no balance, so it reads no refund.
        //
        // Station QA (fix round 3, P1-3): the rows of the refund also say how
        // the money of every return of the page went back, and the list names
        // that split. The ids of the returns of the page travel in the same
        // query, so the refunds of the page are read once.
        {
          withRefundMoney: isScoped || !all,
          pageReturnIds: all
            ? []
            : result
                .filter((s: { isReturn: boolean | null }) => s.isReturn)
                .map((s: { id: string }) => s.id),
        },
      )

      const paidInScopeBySaleId = new Map<string, string>()
      const balanceDueBySaleId = new Map<string, string>()
      if (isScoped && result.length > 0) {
        const paymentConditions = [
          eq(payments.tenantId, session.user.tenantId),
          inArray(payments.saleId, result.map((s: { id: string }) => s.id)),
        ]
        const scopedPayments = branchFilter(scope, payments.branchId)
        if (scopedPayments) paymentConditions.push(scopedPayments)
        // The money of the header of a sale is the sum of every branch, so it
        // is never part of the money of the branches of the person. The rows
        // that pin that money (station 3.4, fix rounds 2 and 3) are the money
        // of the header, so they are left out the same way the header is. A
        // receipt of a cashier that carries the same free text has a receiver,
        // so it is money of the branch like any other (station 1.9c.ii, review
        // round 2).
        const notHeaderMoney = notLegacyHeaderPinRow()
        if (notHeaderMoney) paymentConditions.push(notHeaderMoney)

        const paymentRows = await db
          .select({
            saleId: payments.saleId,
            amount: payments.amount,
            appliedAmount: payments.appliedAmount,
            voidedAt: payments.voidedAt,
          })
          .from(payments)
          .where(and(...paymentConditions))

        const amountsBySaleId = new Map<string, string[]>()
        for (const row of paymentRows) {
          // A payment that was voided is not money of the sale.
          if (row.voidedAt) continue
          const amounts = amountsBySaleId.get(row.saleId) ?? []
          // Station 3.4, fix round 7: a payment row carries what the invoice
          // was paid with (applied_amount); the rest of the receipt is the
          // change the cashier gave back or the money that was credited to the
          // customer. A row that was written before the column existed settles
          // the invoice with its whole amount.
          amounts.push(moneyText(row.appliedAmount ?? row.amount, currency))
          amountsBySaleId.set(row.saleId, amounts)
        }
        for (const [saleId, amounts] of amountsBySaleId) {
          paidInScopeBySaleId.set(saleId, sumMoney(amounts, currency))
        }

        // Station 1.9c.ii (review round 2): the amount that is still due is a
        // property of the sale and not of the branches of the person, so the
        // server answers the real one and the screens never work it out from
        // the total and the money of the branches. It is the reading of the
        // money of the sale itself (the payment entries, the journal entries,
        // the money of the header and the returns that took the receivable
        // down), in one aggregate read. The returns were read with the branch
        // scope lifted above: a return may live in another branch.
        //
        // Station 1.9c.ii (payments lead): the money of the sale is read from
        // EVERY branch. The rows that pin the money of the header
        // (LEGACY_HEADER, LEGACY_HEADER_PRIOR_ROWS) and the payments that were
        // taken in another branch are money of the sale, so the balance counts
        // every row of the sale and never the rows of the branches of the
        // person. The read therefore runs with the branch scope of the
        // transaction lifted and with the company scope: a balance that
        // leaves one row out is a balance that is too big, and a cashier that
        // works with it collects the same money twice. The money of the
        // branches of the person is a figure of its own (paidAmountInScope,
        // read above with the scope of the person), and it never feeds the
        // balance.
      }

      // Station QA (shift prefill): the amount that is still due is answered
      // for EVERY sale of the page, a company person included. The collection
      // works from the list, so a row without a balance asks the screen to
      // work it out from the total and from the money it can see. The read is
      // restricted to the ids of the sales of the page and reads the money of
      // the sale itself from every branch, whatever the scope of the person is.
      //
      // The query of the returns of the page is the query of PR A and it is
      // the only read of the returns of the page (review round 3, BLOCK): the
      // refunds were read in a query of their own, restricted to the ids of
      // those returns, and their rows only feed the balance below. The
      // returns of the page are handed over, so the reading of the money never
      // joins the refunds itself.
      //
      // The `all=true` array of a company person keeps the answer of PR A:
      // that legacy shape carries no balance from the server, so the read is
      // not run for it at all.
      if (result.length > 0 && (isScoped || !all)) {
        // Scope lift (ratchet 3 -> 4, payments lead): balanceDue must count legacy pin rows and other-branch payments; only the balance number leaves this block.
        const allocationsBySaleId = await withScopeElevated(
          db as unknown as ScopeElevationClient,
          async () =>
            readSalePaymentAllocationsBatch(
              // The scope of the company: the money of the sale is read from
              // every branch, whatever the scope of the person is.
              COMPANY_SCOPE,
              db,
              session.user.tenantId,
              result,
              currency,
              // The returns of the page were read with the branch scope
              // lifted above, and the refunds of those returns were read in a
              // query of their own, so they are handed over instead of being
              // read a second time with a join on the refunds.
              { returns: pageReturnRows },
            ),
        )
        for (const sale of result) {
          const allocations = allocationsBySaleId.get(sale.id)
          if (!allocations) continue
          balanceDueBySaleId.set(
            sale.id,
            saleOutstanding(moneyText(sale.total, currency), allocations, currency).outstanding,
          )
        }
      }

      // Add return information to each sale
      //
      // Station QA (fix round 3, P1-3): the ways the money of a return went
      // back. The money tenders come first, in the order of the tenders of
      // the return, and the store credit of the customer comes last: it is
      // not money of a drawer, it is the credit of the customer.
      const returnMethodsOf = (saleId: string): string[] => {
        const methods = [...(methodsBySaleId.get(saleId) ?? [])]
        // The store credit of the customer is not money of a drawer: it comes
        // last, whatever the order the rows of the refund came back in.
        const refundMethods = refundMethodsByReturnId.get(saleId) ?? []
        for (const method of refundMethods) {
          if (method === 'credit') continue
          if (!methods.includes(method)) methods.push(method)
        }
        if (refundMethods.includes('credit') && !methods.includes('credit')) {
          methods.push('credit')
        }
        return methods
      }

      const salesWithReturnInfo = result.map((sale: typeof result[0]) => {
        // For returns, get the original sale info
        let originalSale = null
        if (sale.isReturn && sale.returnAgainst) {
          const original = result.find(s => s.id === sale.returnAgainst)
          if (original) {
            originalSale = {
              id: original.id,
              invoiceNo: original.invoiceNo,
            }
          }
        }

        // For original sales, calculate return status
        let returnStatus: 'none' | 'partial' | 'full' = 'none'
        let linkedReturns: { id: string; invoiceNo: string; total: string }[] = []

        if (!sale.isReturn) {
          const returns = returnsBySaleId.get(sale.id) || []
          if (returns.length > 0) {
            // A return of another branch counts in the status of the sale (B12) but
            // is never handed out as a row: the list only shows what the person may see.
            linkedReturns = returns
              .filter(r => isRowInScope(scope, r))
              .map(r => ({
                id: r.id,
                invoiceNo: r.invoiceNo,
                total: r.total,
              }))

            // Calculate total returned amount (handle both positive and legacy negative return totals).
            const totalReturned = sumMoney(
              returns.map(r => absMoneyText(moneyText(r.total, currency), currency)),
              currency,
            )
            const originalTotal = moneyText(sale.total, currency)

            // RC-1: Use proper currency comparison instead of hardcoded epsilon
            // Full return if returned amount >= original total (within currency precision)
            if (compareMoney(totalReturned, originalTotal, currency) >= 0) {
              returnStatus = 'full'
            } else if (compareMoney(totalReturned, '0', currency) > 0) {
              returnStatus = 'partial'
            }
          }
        }

        const row = {
          ...sale,
          // Station 4.3: the performers of a line are answered as the person
          // and their share. The rows of the table (the tenant, the line and
          // the moment) stay in the database.
          items: (sale.items ?? []).map((item) => ({
            ...item,
            restaurantAllocatedCost:undefined,
            performers: publicPerformers(item.performers),
          })),
          // Fix round 2 (R20): the methods the invoice really received. A
          // sale that carries no payment row (old data, paid before the
          // tenders existed) carries none, and the screen falls back to the
          // method of the header.
          // Station QA (fix round 3, P1-3): a return names the tenders its
          // refund was paid back with, read from the refund rows of the
          // return. A return that paid nothing back carries none, and the
          // screen falls back to the method of its header.
          paymentMethods: sale.isReturn
            ? returnMethodsOf(sale.id)
            : (methodsBySaleId.get(sale.id) ?? []),
          originalSale,
          returnStatus,
          linkedReturns,
        }

        // Station QA (shift prefill): the amount that is still due is the
        // exact decimal text at the decimals of the currency, whatever the
        // scope of the person is (a number would drop the fils of a dinar).
        const balanceDue = roundMoney(balanceDueBySaleId.get(sale.id) ?? '0', currency)

        // Station 1.9c.ii (R-B9): a scoped person reads the money of their own
        // branches; the header of the sale is the sum of every branch, so it is
        // not answered.
        if (!isScoped) {
          // The `all=true` array of a company person is the answer of PR A: it
          // carries no balance from the server.
          if (all) return row
          return { ...row, balanceDue }
        }

        const scopedRow: typeof row = { ...row }
        delete (scopedRow as { paidAmount?: unknown }).paidAmount
        return {
          ...scopedRow,
          paidAmountInScope: paidInScopeBySaleId.get(sale.id) ?? roundMoney('0', currency),
          // Station 1.9c.ii (review round 2): the real amount that is still
          // due, computed by the server.
          balanceDue,
        }
      })

      // Fetch linked sales order numbers for sales created from SOs
      const soIds = [...new Set(
        salesWithReturnInfo
          .map((s: { salesOrderId?: string | null }) => s.salesOrderId)
          .filter(Boolean) as string[]
      )]

      let soMap: Record<string, string> = {}
      if (soIds.length > 0) {
        const soRecords = await db
          .select({ id: salesOrders.id, orderNo: salesOrders.orderNo })
          .from(salesOrders)
          .where(sql`${salesOrders.id} IN ${soIds}`)
        soMap = Object.fromEntries(soRecords.map(so => [so.id, so.orderNo]))
      }

      const salesWithSource = salesWithReturnInfo.map((sale: { salesOrderId?: string | null }) => ({
        ...sale,
        salesOrderNo: sale.salesOrderId ? soMap[sale.salesOrderId] || null : null,
      }))

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(salesWithSource)
      }

      return NextResponse.json({
        data: salesWithSource,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
        // Station 1.9c.ii (R-B9): the answer says that the money of the rows
        // is the money of the branches of the person and not the money of the
        // company.
        ...(isScoped ? { scope: { mode: 'scoped', partial: true } } : {}),
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales', error)
    return NextResponse.json({ error: 'Failed to fetch sales' }, { status: 500 })
  }
}

/**
 * The returns posted against the sales of the current page (station 1.9b, B12).
 *
 * The branch policies of `sales` hide the returns of the other branches from a
 * scoped person, but the list still has to say that a sale of the person was
 * returned: the read runs under `withScopeElevated` and is restricted to the
 * ids of the sales the page already filtered by scope, so it never widens the
 * list. Only the columns the answer needs are read, and a return outside the
 * scope of the person is counted in `returnStatus` without being handed out
 * as a row.
 *
 * Station 1.9c.ii (review round 3): the query of the returns is the query of
 * PR A, unchanged. The refunds are read in a second query, of the refunds
 * table alone: a `LEFT JOIN refunds` inside the query of the returns changes
 * the order the rows come back in, and the answer has to list the returns in
 * the order PR A answered them. That second query filters on
 * `refunds.tenant_id` (never on RLS alone) and binds the ids of the returns
 * of the sales of the page as one `uuid[]` parameter; its rows feed the
 * balance of the page and nothing else.
 *
 * This is the second allowed caller of the elevation; the ratchet pins it by
 * name.
 */
async function pageReturns(
  db: TenantDb,
  tenantId: string,
  originalSaleIds: string[],
  options: { withRefundMoney: boolean; pageReturnIds?: string[] }
): Promise<{
  bySaleId: Map<string, Array<{ id: string; invoiceNo: string; total: string; branchId: string | null }>>
  /**
   * The rows of the money of the returns, one row per refund of a return (a
   * return without a refund is one row with no refund).
   *
   * Station 1.9c.ii (review round 2): the amount that is still due on a sale
   * is reduced by what the returns took down, and the part of a return that
   * was paid back in money or credited to the customer is not the receivable.
   * The rows are read here, with the branch scope lifted, because a return may
   * live in another branch than the sale it answers. They stay empty for the
   * answer of a company person, which reads no refund.
   */
  moneyRows: SaleReturnInputRow[]
  /**
   * The ways the money of every return of the page went back, read from the
   * rows of the refund (fix round 3, P1-3). A return that was paid back to
   * the store credit of the customer has a row of its own there.
   */
  refundMethodsByReturnId: Map<string, string[]>
}> {
  const bySaleId = new Map<
    string,
    Array<{ id: string; invoiceNo: string; total: string; branchId: string | null }>
  >()
  const moneyRows: SaleReturnInputRow[] = []
  const refundMethodsByReturnId = new Map<string, string[]>()
  if (originalSaleIds.length === 0 && (options.pageReturnIds?.length ?? 0) === 0) {
    return { bySaleId, moneyRows, refundMethodsByReturnId }
  }

  // One elevation for both reads: the returns of the page and, for the answer
  // of a scoped person, the refunds of those returns.
  const { rows, refundRows } = await withScopeElevated(
    db as unknown as ScopeElevationClient,
    async (): Promise<{
      rows: Array<{
        id: string
        invoiceNo: string
        total: string
        returnAgainst: string | null
        branchId: string | null
      }>
      refundRows: Array<{ saleId: string; method: string | null; amount: string | null }>
    }> => {
      const returnRows = await db
        .select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          total: sales.total,
          returnAgainst: sales.returnAgainst,
          branchId: sales.branchId,
        })
        .from(sales)
        .where(and(
          eq(sales.isReturn, true),
          // A return that was voided took nothing back: it is not a return of
          // the sale any more (station 3.4, decision D5). The list tells the
          // same story as the screen of the sale and as the server that
          // refuses the void of a sale that has an active return.
          ne(sales.status, 'void'),
          inArray(sales.returnAgainst, originalSaleIds),
        ))

      const returnIds = returnRows.map((row) => row.id)
      // The ids of the returns whose refunds are read: the returns of the
      // sales of the page (the money of the page) and the returns that are
      // rows of the page themselves (the ways their money went back).
      const idsWithRefunds = [...new Set([...returnIds, ...(options.pageReturnIds ?? [])])]
      // The rows of the refund are read for the money of the page, and for
      // the ways the money of the returns of the page went back. The array of
      // the dropdowns of a company person reads no refund at all: it carries
      // no balance and no method.
      const wantsRefunds = options.withRefundMoney || (options.pageReturnIds?.length ?? 0) > 0
      if (!wantsRefunds || idsWithRefunds.length === 0) {
        return { rows: returnRows, refundRows: [] }
      }

      // The tenant is filtered by the query itself and never by RLS alone
      // (WSR-012), and the ids of the returns of the page travel as ONE
      // `uuid[]` parameter (`= ANY($n::uuid[])`), the way
      // `readSalePaymentAllocationsBatch` binds the ids of the sales of a
      // batch: a statement binds at most 65,535 parameters, so the number of
      // parameters never grows with the number of returns of the page
      // (station 1.9c.ii, review round 3, P1).
      const refundsOfReturns = await db
        .select({
          saleId: refunds.saleId,
          method: refunds.method,
          amount: refunds.amount,
        })
        .from(refunds)
        .where(and(
          eq(refunds.tenantId, tenantId),
          sql`${refunds.saleId} = ANY(${sql.param([...idsWithRefunds])}::uuid[])`,
        ))
        // The refunds are read in the order they were made, the way the
        // screen of the invoice reads them: the split of a return is the
        // order the money went back in.
        .orderBy(asc(refunds.createdAt), asc(refunds.id))

      return { rows: returnRows, refundRows: refundsOfReturns }
    }
  )

  // The refunds of every return, as the money of the return reads them.
  const refundsByReturnId = new Map<
    string,
    Array<{ method: string | null; amount: string | null }>
  >()
  // The ways the money of every return went back (fix round 3, P1-3): the
  // rows of the refund are the truth of the split, and the store credit of
  // the customer is one of them.
  for (const row of refundRows) {
    const existing = refundsByReturnId.get(row.saleId) ?? []
    existing.push({
      method: row.method ?? null,
      amount: row.amount === null || row.amount === undefined ? null : String(row.amount),
    })
    refundsByReturnId.set(row.saleId, existing)

    if (!row.method) continue
    const methods = refundMethodsByReturnId.get(row.saleId) ?? []
    if (!methods.includes(row.method)) methods.push(row.method)
    refundMethodsByReturnId.set(row.saleId, methods)
  }

  for (const row of rows) {
    if (!row.returnAgainst) continue
    const existing = bySaleId.get(row.returnAgainst) ?? []
    existing.push({
      id: row.id,
      invoiceNo: row.invoiceNo,
      total: row.total,
      branchId: row.branchId,
    })
    bySaleId.set(row.returnAgainst, existing)

    // A return that carries several refunds is one row per refund: the list
    // hands every return once, the money of the return keeps every row. A
    // return without a refund is one row with no refund.
    const refundsOfReturn = refundsByReturnId.get(row.id) ?? [{ method: null, amount: null }]
    for (const refund of refundsOfReturn) {
      moneyRows.push({
        saleId: row.returnAgainst,
        returnId: row.id,
        returnTotal: String(row.total),
        method: refund.method,
        amount: refund.amount,
      })
    }
  }

  return { bySaleId, moneyRows, refundMethodsByReturnId }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function matchResumedHoldSnapshots(
  cartItems: readonly { itemId?: string | null; quantity: number }[],
  uomEvidence: UomSaleEvidence | null,
  resumedHold: ValidatedResumedHold | null,
): Map<number, AcceptedSaleSnapshotInput> {
  const matches = new Map<number, AcceptedSaleSnapshotInput>()
  if (resumedHold?.mode !== 'structured') return matches
  if (!uomEvidence) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Resuming a structured held sale requires uomContractVersion: 1')
  }
  const remaining = resumedHold.lines.slice()
  for (const [index, item] of cartItems.entries()) {
    const evidence = uomEvidence.lines[index]
    if (!evidence?.itemUnitId || evidence.unitVersion === undefined) continue
    const matchIndex = remaining.findIndex((held) => {
      if (held.mode !== 'structured' || held.itemId.toLowerCase() !== item.itemId?.toLowerCase()
          || held.snapshot.itemUnitId.toLowerCase() !== evidence.itemUnitId?.toLowerCase()
          || held.snapshot.unitVersion !== evidence.unitVersion) return false
      const { quantity, measuredQuantity, measurementUnitCode } = held.line
      return exactDecimalToString(parseQuantity(quantity)) === evidence.quantity
        && (measuredQuantity === undefined ? undefined : exactDecimalToString(parseQuantity(measuredQuantity)))
          === (evidence.measuredQuantity === undefined ? undefined : exactDecimalToString(parseQuantity(evidence.measuredQuantity)))
        && (typeof measurementUnitCode === 'string' ? measurementUnitCode.trim().toLowerCase() : undefined)
          === evidence.measurementUnitCode?.toLowerCase()
    })
    if (matchIndex === -1) continue
    const [held] = remaining.splice(matchIndex, 1)
    if (held.mode !== 'structured') continue
    if (evidence.conversionFactor !== undefined) assertFactorAssertion(parseConversionFactor(evidence.conversionFactor), held.factor)
    if (evidence.baseQuantity !== undefined) assertBaseQuantityAssertion(parseExactDecimal(evidence.baseQuantity), held.baseMills)
    const { pricingBaseAmount, unitPrice, measuredQuantity, measurementUnitCode } = held.line
    if (pricingBaseAmount !== null && typeof pricingBaseAmount !== 'string') {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Stored hold has no valid pricing basis')
    }
    matches.set(index, {
      ...held.snapshot,
      itemId: held.itemId,
      pricingBaseAmount,
      unitPrice: typeof unitPrice === 'string' ? unitPrice : undefined,
      measuredQuantity: typeof measuredQuantity === 'string' ? measuredQuantity : undefined,
      measurementUnitCode: typeof measurementUnitCode === 'string' ? measurementUnitCode : undefined,
    })
  }
  if (remaining.length > 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Resumed structured hold lines must match the locked held snapshot')
  }
  return matches
}

function unitPriceWithoutModifiers(unitPrice: string, modifiersPerUnit: string): string {
  const price = parseExactDecimal(unitPrice)
  const modifiersPrice = parseExactDecimal(modifiersPerUnit)
  const scale = Math.max(price.scale, modifiersPrice.scale)
  return exactDecimalToString({
    scale,
    coefficient: price.coefficient * pow10(scale - price.scale)
      - modifiersPrice.coefficient * pow10(scale - modifiersPrice.scale),
  })
}

function assertUomSaleTotal(submitted: string, calculated: string, currency: string): void {
  let matches: boolean
  try {
    matches = minorFromAmount(submitted, currency) === minorFromAmount(calculated, currency)
  } catch {
    throw uomError('UOM_TOTAL_MISMATCH')
  }
  if (!matches) throw uomError('UOM_TOTAL_MISMATCH')
}

// POST create new sale
export async function POST(request: NextRequest) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const binding=settlementContext(request)
    if(!binding && await isPrepared(request))return direct(request,'sale.create')
    const session = binding?.session ?? await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    requestTenantId = session.user.tenantId

    // The idempotency key is read before the body: a malformed key is refused before
    // any write. A missing key is accepted (owner decision C4) and logged once below for ordinary sales only; returns require a key.
    const parsedKey = parseIdempotencyKey(request)
    if ('error' in parsedKey) return parsedKey.error

    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json') {
      const raw: unknown = await request.clone().json().catch(() => undefined)
      if (isPlainObject(raw) && !hasOwnKey(raw, 'uomContractVersion') && !hasOwnKey(raw, 'itemUnitId')
          && Array.isArray(raw.cartItems) && raw.cartItems.some((line: unknown) =>
            isPlainObject(line) && hasOwnKey(line, 'itemUnitId') && isValidUuid(line.itemUnitId))) {
        const permError = requirePermission(session, raw.isReturn === true ? 'processReturns' : 'createSales')
        if (permError) return permError
        const rawRefusal = saleBodyOptions.checkRaw(raw)
        if (rawRefusal) return rawRefusal
        const envelope = { items: raw.cartItems }
        const checkReferences = (db: TenantDb) =>
          parseCommercialUomRequestWithClient(extractUomClient(db), session.user.tenantId, envelope)
        if (binding) await checkReferences(binding.db)
        else await withTenant(session, checkReferences)
      }
    }

    let capturedRawBody: unknown
    const parsed = await validateBody(request, createSaleSchema, {
      preserveNullFields: ['depositVersion'],
      preserveIdentifierFields: saleBodyOptions.preserveIdentifierFields,
      checkRaw(raw) {
        capturedRawBody = raw
        return saleBodyOptions.checkRaw(raw)
      },
    })
    if (!parsed.success) return parsed.response
    const uomEvidence = parsed.data.uom ?? null
    const { attemptKey } = parsed.data
    const idempotencyKey = parsedKey.key ?? attemptKey
    if (attemptKey && (parsed.data.isReturn || binding)) refuseAttempt('POS_ATTEMPT_TERMS')
    // Station 3.4 (attempt-backed sales): the sale of a protected terminal
    // attempt is settled under the key of the attempt itself, so an
    // attempt-backed sale has to carry that very key and no other one. A
    // different key would settle the same attempt twice.
    if (attemptKey && parsedKey.key !== attemptKey.toLowerCase()) {
      refuseAttempt('POS_ATTEMPT_TERMS')
    }

    const { customerId, vehicleId, customerName, vehiclePlate, vehicleDescription, cartItems, paymentMethod, subtotal, discount, discountType, discountReason, tax, taxRate: _bodyTaxRate, taxInclusive: _bodyTaxInclusive, taxBreakdown: bodyTaxBreakdown, total, amountPaid, creditAmount, addOverpaymentToCredit, isReturn, returnAgainst, refundAmount, refundMethod, warehouseId: providedWarehouseId, posOpeningEntryId, loyaltyPointsRedeemed, costCenterId: providedCostCenterId, workOrderId, restaurantOrderId, tipAmount, giftCardId, heldSaleId, heldSaleRevision, payments: bodyPayments, refundTenders: bodyRefundTenders } = parsed.data

    // Station 3.4: the list of tenders. When the request carries one, it is
    // the list the server works with; the older clients pay in one method and
    // send `paymentMethod` and `amountPaid`.
    const usesTenderList = !isReturn && Array.isArray(bodyPayments) && bodyPayments.length > 0

    // A legacy request that names no method is a cash sale: that is the method
    // the sale is recorded with, so the method is resolved here, before the
    // cash of the sale and the change are worked out (stage 3 critique,
    // non-blocking item). Every later read of the method uses this one.
    const effectivePaymentMethod = paymentMethod ?? 'cash'

    // Check permission: createSales for regular sales, processReturns for returns
    if (isReturn) {
      const permError = requirePermission(session, 'processReturns')
      if (permError) return permError
      if (parsedKey.key === null) return NextResponse.json({ error: 'Idempotency-Key is required for returns' }, { status: 400 })
    } else {
      const permError = requirePermission(session, 'createSales')
      if (permError) return permError
    }
    // Note: gift_card is NOT in refundMethod enum (Zod blocks it at validation)

    // Station 5.2: a generic sale can never establish a service charge; a
    // positive value is refused before any financial effect. A linked return
    // may carry the expected service reversal, which is validated against the
    // invoice's stored service entitlement later; a manual return has no
    // invoice and can never carry a service charge.
    const earlyPositiveService = parsed.data.serviceAmount !== undefined &&
      /[1-9]/.test(parsed.data.serviceAmount)
    if (earlyPositiveService && (isReturn ? !returnAgainst : !parsed.data.restaurant)) {
      return NextResponse.json(
        { error: 'Service charge not allowed', code: 'SERVICE_CHARGE_INELIGIBLE' },
        { status: 400 },
      )
    }

    // Early client-side discount sanity check (skip for returns)
    // Server-side validation with calculated subtotal happens after cart expansion (line ~492)
    if (!isReturn && discount && discount < 0) {
      return NextResponse.json({ error: 'Discount cannot be negative' }, { status: 400 })
    }

    // A return with no invoice is the manual entry of the POS (owner
    // decision): the cashier adds the lines from the grid and prices them,
    // and the server computes the amount from those lines. The request may
    // not carry the links of an invoice-backed return, and every line has to
    // be a return line with a positive price, a negative quantity and no
    // discount. No line may name a line of a sale: without an invoice there
    // is no original line to answer to.
    const isManualReturn = isReturn && !returnAgainst
    if (isManualReturn) {
      if (restaurantOrderId || workOrderId) {
        return NextResponse.json(
          {
            error: 'A return that is not tied to an invoice cannot carry an order link',
            code: 'RETURN_LINK_NOT_ALLOWED',
          },
          { status: 400 }
        )
      }
      for (const [index, cartItem] of (cartItems ?? []).entries()) {
        const lineName = (cartItem.name || '').trim() || `line ${index + 1}`
        if (cartItem.originalSaleItemId) {
          return NextResponse.json(
            {
              error: `The return line "${lineName}" cannot point at a line of a sale without an invoice`,
              code: 'RETURN_LINE_ORIGIN_WITHOUT_INVOICE',
              line: index + 1,
            },
            { status: 400 }
          )
        }
        if (cartItem.quantityShare) {
          return NextResponse.json(
            {
              error: `The return line "${lineName}" cannot carry a quantity share without an invoice`,
              code: 'SPLIT_RETURN_SOURCE',
              line: index + 1,
            },
            { status: 400 }
          )
        }
        if (!cartItem.itemId || !cartItem.itemId.trim()) {
          return NextResponse.json({ error: 'Invalid items in cart' }, { status: 400 })
        }
        if (!Number.isFinite(cartItem.unitPrice) || cartItem.unitPrice <= 0) {
          return NextResponse.json(
            {
              error: `Price must be positive for "${lineName}"`,
              code: 'RETURN_PRICE_NOT_POSITIVE',
              line: index + 1,
            },
            { status: 400 }
          )
        }
        if (!(cartItem.quantity < 0)) {
          return NextResponse.json(
            {
              error: `Quantity must be negative for "${lineName}"`,
              code: 'RETURN_QUANTITY_NOT_NEGATIVE',
              line: index + 1,
            },
            { status: 400 }
          )
        }
        if ((cartItem.discount ?? 0) !== 0) {
          return NextResponse.json(
            {
              error: `A manual return line cannot carry a discount ("${lineName}")`,
              code: 'RETURN_DISCOUNT_NOT_ALLOWED',
              line: index + 1,
            },
            { status: 400 }
          )
        }
      }
    }

    const effectiveRefundMethod = refundMethod ?? 'cash'

    if (isReturn && effectiveRefundMethod === 'credit' && !customerId) {
      return NextResponse.json(
        { error: 'A customer is required for a credit refund' },
        { status: 400 }
      )
    }

    if (isReturn && ((amountPaid ?? 0) > 0 || creditAmount > 0 || Boolean(giftCardId))) {
      return NextResponse.json(
        { error: 'A return cannot carry a payment' },
        { status: 400 }
      )
    }

    // Station 4.3: the performers of a line. The shares are checked before the
    // transaction, so a line with a wrong sum never reaches the database. The
    // rule of the branch (who may serve a line) is a separate check, inside the
    // transaction of the sale, once the branch of the sale is known.
    //
    // The performers of a return line are not read from the request: they are
    // copied from the original line of the sale the return answers.
    if (!isReturn) {
      for (const [index, cartItem] of (cartItems ?? []).entries()) {
        const validation = validatePerformerShares(cartItem.performers)
        if (!validation.ok) {
          return NextResponse.json({
            error: validation.message,
            code: 'PERFORMERS_INVALID',
            reason: validation.reason,
            line: index + 1,
          }, { status: 400 })
        }
      }
    }

    if (!idempotencyKey) {
      console.warn('[idempotency] idempotency_key_missing', {
        operation: 'POST /api/sales',
        tenantId: session.user.tenantId,
      })
    }

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs).
    // K7: the user is resolved only after the request is known to be valid, so an
    // invalid request provisions no user.
    const userId = binding?.userId ?? await resolveUserIdRequired(session)

    // The scope and the fingerprint of the request: a retry of the same key must carry
    // the same body, and a return is a different write than a sale.
    const scope = isReturn ? 'sale.return' : 'sale.create'
    // Station 4.3: the fingerprint of the request ignores the order of the
    // performers and an empty list of performers, so the same cart always has
    // the same fingerprint and a retry is never a different write.
    const decision=managerResolutions.get(request)
    const requestHash = decision ? hashRequest('split.manager.sale',{id:decision.attemptKey},decision) : saleFingerprint(parsed.data)
    // A manual return has no original invoice: its key carries no origin, so
    // a replay proves the return from the row it wrote alone.
    const routeResources: Record<string, unknown> = isReturn && returnAgainst ? { returnAgainst } : {}

    // The anomaly and the audit checks run after the commit, and never on a replay.
    const afterCommit: { effect: (() => void) | null } = { effect: null }

    // Execute with RLS tenant context. The write and its idempotency key share one
    // transaction: an error rolls both back, so the same key can be retried.
    const execute = async (db: TenantDb) => {
        // The type of the STORED order is the one that counts: a person never
        // settles a bill of a type his role does not take, whatever the
        // request claims. The check runs BEFORE the first write, so a refused
        // bill leaves nothing half settled and no key reserved.
        if (restaurantOrderId && !isReturn) {
            const [storedOrder] = await db
                .select({ orderType: restaurantOrders.orderType, branchId: restaurantOrders.branchId })
                .from(restaurantOrders)
                .where(and(
                    eq(restaurantOrders.id, restaurantOrderId),
                    eq(restaurantOrders.tenantId, session.user.tenantId),
                ))
                .limit(1)
            if (!storedOrder) {
                return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
            }
            // The scope of the branch comes before the type of the order: an
            // order of another branch is answered like an order that does not
            // exist, and never as a refusal of its type.
            if (!isRowInScope(scopeOf(session), storedOrder)) {
                return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
            }
            if (!canActOnStoredOrderType(session, storedOrder.orderType)) {
                return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
            }
        }

        // The timeout of the lock of the booking: a sale that books an
        // appointment waits for the lock of the appointment instead of
        // failing at once.
        if (parsed.data.appointment) await setBookingLockTimeout(db)

        // Station 3.4 (attempt-backed sales): the attempt is read BEFORE the
        // idempotency key is reserved, and the person who may settle it is
        // checked before the key is read at all.
        //
        // A manager settles the attempt of a cashier from his own session, so
        // the key of the attempt used to be written under the id of the
        // manager. The retry of the cashier, on his own device, was then
        // refused by the key (403) before this route could answer him, and the
        // screen of the cashier stayed locked on the attempt for ever. The
        // attempt owns the sale: the key belongs to the actor of the attempt,
        // whoever settles it, and an attempt that is already settled answers
        // with the sale it settled.
        const attemptPreview = attemptKey
          ? (await db.select().from(posPaymentAttempts)
              .where(attemptWhere(session.user.tenantId, attemptKey)))[0]
          : undefined
        if (attemptKey) {
          if (!attemptPreview) refuseAttempt('POS_ATTEMPT_APPROVAL_REQUIRED', 409)
          // The cashier owns his attempt; a manager may settle it for him.
          if (attemptPreview.actor !== userId && requirePermission(session, 'manageSales')) {
            refuseAttempt('POS_ATTEMPT_APPROVAL_REQUIRED', 409)
          }
          // The sale of an attempt that is already settled is answered inside
          // the idempotent write below: the branch of the attempt, the
          // membership of the actor and the fingerprint of the request are
          // checked before the sale of another person, of another branch or of
          // another request may be read at all.
        }

        // The membership of the actor (K2): a replay must come from the same
        // membership. The actor of an attempt-backed sale is the cashier who
        // protected the attempt, whoever settles it.
        const [attemptActorRow] = attemptKey
          ? await db.select({ accountId: users.accountId }).from(users).where(and(
              eq(users.id, attemptPreview!.actor),
              eq(users.tenantId, session.user.tenantId),
            )).limit(1)
          : []
        // The membership of the actor (K2): a replay must come from the same membership.
        const membership = idempotencyKey
          ? await resolveMembership(
              db,
              attemptKey ? (attemptActorRow?.accountId ?? null) : session.user.accountId,
              session.user.tenantId,
            )
          : null

        const reservation: IdempotencyReservation | null = idempotencyKey
          ? {
              tenantId: session.user.tenantId,
              scope,
              key: idempotencyKey,
              userId: attemptKey ? attemptPreview!.actor : (binding?.reviewerId??userId),
              membershipId: membership?.id ?? null,
              membershipActive: membership?.isActive ?? true,
              routeResources,
              requestHash,
            }
          : null

        // Station 1.8: the branch of the operation. It is written on the sale,
        // on its payments, on its refunds and on its stock movements, and it is
        // stored on the idempotency key row (K6). It is never taken from the
        // request: it is resolved by the server from the shift, the linked
        // document or the default branch of the company.
        let operationBranchId!: string

        return runIdempotentWrite(db, reservation, async () => {
          // Station 3.4 (attempt-backed sales): an attempt that is already
          // settled answers with the sale it settled, whatever key the retry
          // carries.
          //
          // It runs INSIDE the idempotent write, so it never runs before the
          // membership of the actor and the fingerprint of the request were
          // checked (a deactivated membership is a 403 and the same key with
          // another body is a 422), and it checks the branch of the attempt
          // against the scope of the person itself: the answer of an attempt of
          // another branch is a 403 and never a sale.
          if (attemptKey && attemptPreview?.state === 'settled' && attemptPreview.saleId) {
            if (membership && !membership.isActive) {
              return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
            }
            requireBranchAccess(scopeOf(session), attemptPreview.branchId)
            const [settledSale] = await db.select().from(sales).where(and(
              eq(sales.id, attemptPreview.saleId),
              eq(sales.tenantId, session.user.tenantId),
            ))
            if (settledSale) {
              // The gift cards the sale issued are part of the answer of the
              // sale: a retry that lost the first answer must not lose their
              // numbers.
              const settledCurrency = await getTenantCurrency(db, session.user.tenantId)
                .catch(() => DEFAULT_CURRENCY_CODE)
              const issuedCards = await db
                .select({ cardNumber: giftCards.cardNumber, currentBalance: giftCards.currentBalance })
                .from(giftCards)
                .where(and(
                  eq(giftCards.tenantId, session.user.tenantId),
                  eq(giftCards.purchaseSaleId, settledSale.id),
                ))
              return NextResponse.json({
                ...settledSale,
                generatedGiftCards: issuedCards.map((card) => ({
                  cardNumber: card.cardNumber,
                  balance: moneyNumber(card.currentBalance, settledCurrency),
                })),
              }, { status: 200 })
            }
          }

          // A revision-bound hold must still report the original shift conflict.
          const restaurantCheckout = !isReturn && (restaurantOrderId || session.user.businessType === 'restaurant')
          const validateHoldFirst = restaurantCheckout && heldSaleId && heldSaleRevision && !restaurantOrderId
          if (restaurantCheckout && !validateHoldFirst) {
            const denied = requirePermission(session,'takeRestaurantOrders')
            if (denied) return denied
            if (!restaurantOrderId || !parsed.data.restaurant || heldSaleId || !idempotencyKey) {
              return NextResponse.json({error:'A confirmed restaurant bill is required'}, {status:400})
            }
          }
          const evidence=parsed.data.restaurant
          if(!decision&&!attemptKey&&evidence?.attemptKey&&restaurantOrderId){
            if(evidence.attemptKey!==idempotencyKey)refuse('SPLIT_TERMS',409)
            if(session.user.accountId&&!membership?.isActive)refuse('Forbidden',403)
            const recovered=await recoveredSettlement(db,session.user.tenantId,scopeOf(session),userId,
              evidence.attemptKey,evidence.intentDigest,{orderId:restaurantOrderId,partId:evidence.restaurantBillPartId})
            if(recovered){
              operationBranchId=recovered.branchId
              return NextResponse.json(recovered.result)
            }
          }
          // The currency of the tenant decides the number of decimals of every
          // amount in this request. The lookup is one query; when the database
          // cannot answer it the request continues with the default currency
          // and the write checks the amount against the column again.
          const currency = await getTenantCurrency(db, session.user.tenantId).catch(() => DEFAULT_CURRENCY_CODE)

          // A walk-in cannot use store credit. The check runs before the shift
          // and the stock of this write are read, so a request that is already
          // invalid is refused without touching the database (station 1.10,
          // E-2). The totals of the request are only trusted when the cart of
          // the request adds up to the subtotal of the request; otherwise the
          // authoritative check after the cart expansion answers.
          if (!isReturn && !customerId) {
            const requestCartTotal = moneyNumber(
              sumMoney(
                (cartItems ?? []).map((item) => mulMoney(item.unitPrice, item.quantity, currency)),
                currency
              ),
              currency
            )
            const requestIsConsistent =
              compareMoney(requestCartTotal, moneyNumber(subtotal, currency), currency) === 0
            const requestOverpayment =
              compareMoney(amountPaid ?? 0, moneyNumber(total, currency), currency) > 0
            if (
              moneyNumber(creditAmount, currency) > 0 ||
              (addOverpaymentToCredit && requestOverpayment && requestIsConsistent)
            ) {
              return NextResponse.json(
                { error: 'A customer is required to use or add store credit' },
                { status: 400 }
              )
            }
          }

          // Station 1.8, K2: the shift is the FIRST lock of this write. The
          // resolver locks the shift row, the assignment of the cashier and
          // the stock location of the shift FOR SHARE, and it checks the
          // tenant, the cashier, the open state, the register and the stock
          // location BEFORE this route prices the cart or looks at the
          // stock. A request that names another stock location than the one of
          // the shift is refused, even inside the same branch.
          // The shift the sale happens in (station 1.8, K2).
          //
          // A request that names no shift while the cashier has one open is
          // taken in that shift (fix round 2, R2-02): the sale carries the id
          // of the shift, so the cash of the sale lands in the drawer of
          // that shift and the reconciliation of that shift sees it. The
          // rule of the shift used to accept the write after it found an
          // open shift, and the sale was then recorded outside the drawer of
          // every shift.
          // Station 3.4 (attempt-backed sales): the attempt is read BEFORE the
          // shift, for two reasons. A manager who settles the attempt of a
          // cashier resolves the shift of the cashier and not his own, and an
          // attempt that is already settled answers with the sale it settled
          // instead of a refusal (the sale is settled once, whatever key the
          // retry carries).
          // The attempt was read, and the person who may settle it was
          // checked, before the key of the attempt was reserved.
          // The person the shift of this sale belongs to.
          const saleActorId = attemptKey ? attemptPreview!.actor : userId

          const reviewed=decision?await reviewedShift(db,session.user.tenantId,request):undefined
          if (parsed.data.appointment) {
            if (isReturn || workOrderId || restaurantOrderId || binding || !idempotencyKey) {
              return NextResponse.json({ code: 'DEPOSIT_CHECKOUT_CHANGED' }, { status: 409 })
            }
            // Station 4.11 (Carbon round 5, finding 7): the money of the
            // deposit of an appointment is the money of the SERVICE, never
            // the money of a tip. A tip that the deposit funded would stay
            // in the deposit for ever: the return of the goods gives the
            // money of the service back, never the money of the tip. The
            // invoice of an appointment carries no tip at all.
            if (compareMoney(moneyText(tipAmount ?? 0, currency), '0', currency) > 0) {
              return NextResponse.json({ code: 'DEPOSIT_TIP_NOT_ALLOWED' }, { status: 422 })
            }
          }
          let effectiveShiftId: string | null = reviewed?.openingId ?? posOpeningEntryId ?? null
          if (!effectiveShiftId && !decision) {
            // The search takes the lock of the shift FOR UPDATE (fix round 3,
            // P1-NEW-1): the shift is the first lock of this write, and a
            // lock that is taken weakly here and upgraded later deadlocks
            // two writers of the same shift.
            const openShift = await findOpenShiftOfCashier(
              db,
              session.user.tenantId,
              saleActorId
            )
            effectiveShiftId = openShift?.id ?? null
          }

          let shiftBranchId: string | null = null
          let shiftWarehouseId: string | null = null

          if (effectiveShiftId) {
            // Station 3.4 (decision D3): the cash of a return has to fit the
            // cash that is in the drawer of the shift, so the shift row is
            // locked FOR UPDATE before anything else is locked. The lock is
            // taken here, at the place where every write of a sale locks the
            // shift, so the order of the locks stays "shift -> customer" and
            // two writers of the same shift cannot deadlock.
            //
            // The shift that the search found is already locked FOR UPDATE
            // (fix round 3, P1-NEW-1); this lock is the one of the shift
            // that the REQUEST named, which the search did not read. It is
            // taken BEFORE the resolver locks the row FOR SHARE: a share
            // lock that is upgraded to an update lock later deadlocks two
            // returns of the same shift.
            if (isReturn) {
              await db
                .select({ id: posOpeningEntries.id })
                .from(posOpeningEntries)
                .where(and(
                  eq(posOpeningEntries.id, effectiveShiftId),
                  eq(posOpeningEntries.tenantId, session.user.tenantId),
                ))
                .for('update')
            }

            const shift = reviewed ?? binding?.approvedShift ?? await resolveBranch(
              db,
              session.user.tenantId,
              {
                kind: 'shift',
                openingEntryId: effectiveShiftId,
                openingLock: binding ? 'no key update' : undefined,
                actorUserId: saleActorId,
                requestedWarehouseId: providedWarehouseId ?? null,
              }
            )

            if (shift.kind !== 'shift') {
              throw new Error('BRANCH_SOURCE_MISMATCH')
            }

            shiftBranchId = shift.branchId
            shiftWarehouseId = shift.warehouseId
          }

          const paymentAttempt = attemptKey ? (await db.select().from(posPaymentAttempts).where(and(
            attemptWhere(session.user.tenantId, attemptKey),
            eq(posPaymentAttempts.actor, saleActorId),
            shiftBranchId ? eq(posPaymentAttempts.branchId, shiftBranchId) : sql`false`,
          )).for('update'))[0] : undefined
          if (attemptKey && (!paymentAttempt || paymentAttempt.state !== 'approved' || !effectiveShiftId ||
            paymentAttemptView(paymentAttempt, false).terms.posOpeningEntryId !== effectiveShiftId)) {
            refuseAttempt('POS_ATTEMPT_APPROVAL_REQUIRED', 409)
          }

          // Read the hold's operation context first. A shift that opened after
          // the first search must still be locked before the hold is locked.
          const readHold = (id: string, lock: boolean) => {
            const query = db
              .select({
                id: heldSales.id,
                expiresAt: heldSales.expiresAt,
                isExpired: sql<boolean>`${heldSales.expiresAt} <= NOW()`,
                branchId: heldSales.branchId,
                posOpeningEntryId: heldSales.posOpeningEntryId,
                warehouseId: heldSales.warehouseId,
                cartItems: heldSales.cartItems,
              })
              .from(heldSales)
              .where(and(eq(heldSales.id, id), eq(heldSales.tenantId, session.user.tenantId)))

            return lock ? query.for('update') : query
          }
          const [holdSnapshot] = heldSaleId ? await readHold(heldSaleId, false) : []
          if (heldSaleId && (!holdSnapshot || holdSnapshot.isExpired)) {
            return NextResponse.json({ error: 'Held sale is no longer available' }, { status: 409 })
          }
          if (holdSnapshot && !sameHoldRevision(holdSnapshot.expiresAt, heldSaleRevision)) {
            return NextResponse.json({ error: 'Held sale was changed by another cashier' }, { status: 409 })
          }
          const holdBranchId = holdSnapshot?.branchId
          const holdWarehouseId = holdSnapshot?.warehouseId
          const holdOpeningEntryId = holdSnapshot?.posOpeningEntryId

          // K6: the quota and the accounting configuration are mutable rows, so they are
          // read after the reservation: a committed sale replays even when the quota ran
          // out or the configuration changed meanwhile.
          // A cold quota read must not queue for another pool connection while
          // this transaction holds the shift and still needs the customer lock.
          const quotaError = await requireQuota(session.user.tenantId, 'essential', undefined, db)
          if (quotaError) return quotaError

          // The cash account of the company is only required when this sale
          // moves money of the drawer: a card, KNET or bank transfer sale
          // posts to the account of its own method and never touches the cash
          // account, so a company that keeps none can still sell.
          const cashTenderInvolved = isReturn
            || (usesTenderList
              ? bodyPayments!.some((tender) => tender.method.trim().toLowerCase() === 'cash')
              : effectivePaymentMethod === 'cash')
          const acctError = await requireAccountingConfig(db, session.user.tenantId, 'sale', {
            readThroughHandle: true,
            ...(cashTenderInvolved ? {} : { skipAccounts: ['defaultCashAccountId'] }),
          })
          if (acctError) return acctError

          // A money amount must fit the decimals of the currency of the tenant.
          const hasUomSelection = uomEvidence !== null && !isReturn && !restaurantOrderId
          const moneyInputs: Array<[string, number | string]> = [
            ['discount', discount],
            ['tax', tax],
            ['amountPaid', amountPaid ?? 0],
            ['creditAmount', creditAmount ?? 0],
          ]
          // A return's header subtotal and total are never used: the amounts come from the original sale.
          if (!isReturn) moneyInputs.push(['subtotal', subtotal], ['total', total])
          if (refundAmount !== undefined) moneyInputs.push(['refundAmount', refundAmount])
          if (tipAmount !== undefined) moneyInputs.push(['tipAmount', tipAmount])
          for (const [name, value] of moneyInputs) {
            const error = moneyError(name, value, currency)
            if (error) {
              if (hasUomSelection && name !== 'tipAmount') throw uomError('UOM_TOTAL_MISMATCH', error)
              return NextResponse.json({ error }, { status: 400 })
            }
          }
          // Station 3.4: the amount of a tender and the amount of a share of
          // a refund are money too: they have to fit the decimals of the
          // currency of the tenant, like every other amount of the request.
          // The request schema cannot know the currency, so the route checks
          // them here.
          if (bodyPayments) {
            for (const [index, tender] of bodyPayments.entries()) {
              const tenderError = moneyError(`Payment ${index + 1} amount`, tender.amount, currency)
              if (tenderError) return NextResponse.json({ error: tenderError }, { status: 400 })
            }
          }
          if (bodyRefundTenders) {
            for (const [index, share] of bodyRefundTenders.entries()) {
              const shareError = moneyError(`Refund tender ${index + 1} amount`, share.amount, currency)
              if (shareError) return NextResponse.json({ error: shareError }, { status: 400 })
            }
          }
          for (const [index, cartItem] of cartItems.entries()) {
            // The UOM adapter validates exact rates and percentage discounts before rounding money.
            if (!hasUomSelection) {
              const priceError = moneyError(`Cart item ${index + 1} unit price`, cartItem.unitPrice, currency)
              if (priceError) return NextResponse.json({ error: priceError }, { status: 400 })
              const discountError = moneyError(`Cart item ${index + 1} discount`, cartItem.discount, currency)
              if (discountError) return NextResponse.json({ error: discountError }, { status: 400 })
            }
            if (cartItem.taxBreakdown) {
              for (const [tbIndex, tb] of cartItem.taxBreakdown.entries()) {
                const tbError = moneyError(`Cart item ${index + 1} tax breakdown ${tbIndex + 1} amount`, tb.amount, currency)
                if (tbError) return NextResponse.json({ error: tbError }, { status: 400 })
              }
            }
          }
          if (bodyTaxBreakdown) {
            for (const [index, tb] of bodyTaxBreakdown.entries()) {
              const error = moneyError(`Tax breakdown ${index + 1} amount`, tb.amount, currency)
              if (error) return NextResponse.json({ error }, { status: 400 })
            }
          }
          if (!isReturn) {
            const hasNegativeBreakdown =
              bodyTaxBreakdown?.some((tb) => tb.amount < 0) ||
              cartItems.some((ci) => ci.taxBreakdown?.some((tb) => tb.amount < 0))
            if (hasNegativeBreakdown) {
              return NextResponse.json({ error: 'Tax breakdown amounts cannot be negative' }, { status: 400 })
            }
          }

          // Station 1.8, section 3: the branch of the operation.
          //
          // The sources, in order: the shift (resolved above), the linked
          // document or the consumed hold, the validated requested stock
          // location, and finally the default branch of the company. Every
          // linked document and the consumed hold have to agree with the
          // answer, otherwise the sale is refused.
          const branchCandidates: { source: string; branchId: string }[] = []
          if (shiftBranchId) {
            branchCandidates.push({ source: 'shift', branchId: shiftBranchId })
          }

          // The linked documents are read here to decide the branch before the
          // pricing of the cart; their locks are taken inside the
          // transaction below and their stamps are checked again there.
          let workOrderBranchId: string | null = null
          let workOrderWarehouseId: string | null = null
          if (workOrderId && !isReturn) {
            const [linkedWorkOrder] = await db
              .select({ branchId: workOrders.branchId, warehouseId: workOrders.warehouseId })
              .from(workOrders)
              .where(and(
                eq(workOrders.id, workOrderId),
                eq(workOrders.tenantId, session.user.tenantId),
              ))
              .limit(1)
            workOrderBranchId = linkedWorkOrder?.branchId ?? null
            workOrderWarehouseId = linkedWorkOrder?.warehouseId ?? null
            if (workOrderBranchId) {
              branchCandidates.push({ source: 'work order', branchId: workOrderBranchId })
            }
          }

          let orderBranchId: string | null = null
          if (restaurantOrderId) {
            const [linkedOrder] = await db
              .select({ branchId: restaurantOrders.branchId })
              .from(restaurantOrders)
              .where(and(
                eq(restaurantOrders.id, restaurantOrderId),
                eq(restaurantOrders.tenantId, session.user.tenantId),
              ))
              .limit(1)
            orderBranchId = linkedOrder?.branchId ?? null
            if (orderBranchId) {
              branchCandidates.push({ source: 'restaurant order', branchId: orderBranchId })
              // B8: this invoice settles the table order it is linked to, so it
              // takes that order out of the set of the open table bills of its
              // branch, the set the close of a shift reads under the branch
              // lock. The lock itself is taken LATER in this transaction,
              // after the shift of the sale is reserved and before the order
              // is locked: the order every writer of these three rows uses is
              // shift -> branch bills -> order, and a lock that is taken
              // before the shift is reserved deadlocks with the close of the
              // shift that is waiting for the branch.
            }
          }

          if (holdBranchId) {
            branchCandidates.push({ source: 'hold', branchId: holdBranchId })
          }

          // The stock location of the request.
          let warehouseId = providedWarehouseId

          // Validate provided warehouse exists and is active
          if (warehouseId) {
            const warehouse = await db.query.warehouses.findFirst({
              where: and(
                eq(warehouses.id, warehouseId),
                eq(warehouses.tenantId, session.user.tenantId),
                eq(warehouses.isActive, true),
              ),
            })
            if (!warehouse) {
              return NextResponse.json({ error: 'Selected warehouse not found or inactive' }, { status: 400 })
            }
          }

          // The branch of the requested stock location.
          let requestedWarehouseBranchId: string | null = null
          if (warehouseId) {
            const requested = await resolveBranch(
              db,
              session.user.tenantId,
              { kind: 'warehouse', warehouseId }
            )
            requestedWarehouseBranchId = branchIdOf(requested)
          }

          // The answer: the first candidate wins, and every other candidate
          // has to agree with it.
          let resolvedBranchId: string
          if (branchCandidates.length > 0) {
            resolvedBranchId = branchCandidates[0].branchId
            for (const candidate of branchCandidates) {
              if (candidate.branchId !== resolvedBranchId) {
                return NextResponse.json(
                  {
                    error: `The ${candidate.source} of this sale belongs to another branch.`,
                    reason: 'BRANCH_MISMATCH',
                  },
                  { status: 409 }
                )
              }
            }
          } else if (requestedWarehouseBranchId) {
            resolvedBranchId = requestedWarehouseBranchId
          } else {
            const defaultBranch = await resolveBranch(
              db,
              session.user.tenantId,
              { kind: 'default' }
            )
            resolvedBranchId = branchIdOf(defaultBranch)
          }

          // A stock location of another branch does not belong to this sale.
          if (
            requestedWarehouseBranchId &&
            requestedWarehouseBranchId !== resolvedBranchId
          ) {
            return NextResponse.json(
              {
                error: 'The selected stock location belongs to another branch.',
                reason: 'BRANCH_MISMATCH',
              },
              { status: 409 }
            )
          }

          operationBranchId = resolvedBranchId

          // Station 1.9, K6: the sale, its payments, its refunds and its stock
          // movements all land in this branch, so the branch has to be inside
          // the scope of the person. The check runs before the write, so the
          // answer of a scoped person is a 403 and not a row the database
          // refuses with a WITH CHECK error.
          requireBranchAccess(scopeOf(session), resolvedBranchId)

          // Station 4.3: the people who served the lines of this sale must be
          // allowed in the branch of the sale. The rule is the rule of the
          // branch scope of station 1.9 (the owner, a company user, or a
          // scoped person with a grant for the branch or for its activity),
          // and it is fail closed.
          //
          // The check runs one query for every line of the cart, inside the
          // transaction of the sale and before any write, so a refused line
          // never leaves a half-written sale behind. The performers of a
          // return line are not checked here: they are copied from the
          // original line and are not checked against the branch of the
          // return.
          if (!isReturn) {
            const performerIds = Array.from(new Set(
              (cartItems ?? []).flatMap((cartItem) =>
                (cartItem.performers ?? []).map((performer) => performer.userId)),
            ))

            if (performerIds.length > 0) {
              const staffCheck = await checkStaffAllowedInBranch(
                db,
                session.user.tenantId,
                resolvedBranchId,
                performerIds,
              )

              if (!staffCheck.ok) {
                const refused = new Set(staffCheck.refused)
                const refusedLine = (cartItems ?? []).findIndex((cartItem) =>
                  (cartItem.performers ?? []).some((performer) => refused.has(performer.userId)),
                )
                return NextResponse.json({
                  error: 'A performer of this sale may not work in the branch of the sale.',
                  code: 'PERFORMERS_INVALID',
                  reason: 'NOT_ALLOWED',
                  line: refusedLine + 1,
                }, { status: 400 })
              }
            }
          }

          // The stock location of the sale: the one of the shift, else the one
          // of the hold, else the one of the work order, else the requested
          // one, else an active stock location of the branch of this sale.
          if (shiftWarehouseId) {
            // The shift has the stock location of its register; the resolver
            // already refused another one.
            warehouseId = shiftWarehouseId
          } else if (holdWarehouseId) {
            // A hold that is bound to a stock location is paid at that stock
            // location and nowhere else (K7).
            if (warehouseId && warehouseId !== holdWarehouseId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            warehouseId = holdWarehouseId
          } else if (workOrderWarehouseId) {
            if (warehouseId && warehouseId !== workOrderWarehouseId) {
              return NextResponse.json(
                {
                  error: 'The work order of this sale has another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            warehouseId = workOrderWarehouseId
          }

          if (!warehouseId) {
            // An active stock location of the branch of this operation: the
            // default one first, then the lowest id.
            const branchWarehouses = await db
              .select({ id: warehouses.id })
              .from(warehouses)
              .where(and(
                eq(warehouses.tenantId, session.user.tenantId),
                eq(warehouses.isActive, true),
                eq(warehouses.branchId, resolvedBranchId),
              ))
              .orderBy(desc(warehouses.isDefault), asc(warehouses.id))
              .limit(1)

            warehouseId = branchWarehouses[0]?.id ?? null

            if (!warehouseId) {
              return NextResponse.json(
                {
                  error: 'This company has no active stock location on the branch of this operation.',
                  reason: 'HIERARCHY_NOT_READY',
                },
                { status: 409 }
              )
            }
          }

          // The branch of the stock location of this sale: every movement of
          // the sale carries the branch of its own stock location, so it has
          // to be the branch of the sale.
          const saleWarehouse = await resolveBranch(
            db,
            session.user.tenantId,
            { kind: 'warehouse', warehouseId }
          )
          const warehouseBranchId = branchIdOf(saleWarehouse)

          if (saleWarehouse.kind !== 'warehouse' || warehouseBranchId !== resolvedBranchId) {
            return NextResponse.json(
              {
                error: 'The stock location of this sale belongs to another branch.',
                reason: 'BRANCH_MISMATCH',
              },
              { status: 409 }
            )
          }

          // Cash uses the same locked shift resolution as a named checkout.
          // Defer the refusal until the hold checks have had their usual priority.
          const cashOfSaleText = isReturn ? '0' : usesTenderList
            ? cashOfTenders(bodyPayments, currency)
            : effectivePaymentMethod === 'cash' ? moneyText(amountPaid ?? 0, currency) : '0'
          const shiftCheck = (reviewed||binding?.approvedShift)?{ok:true as const,shiftId:effectiveShiftId}:await checkOpenShiftForCash({
            db,
            tenantId: session.user.tenantId,
            validatedOpenShiftId: effectiveShiftId,
            branchId: resolvedBranchId,
            warehouseId,
            userId: saleActorId,
            hasCashTender: compareMoney(cashOfSaleText, '0', currency) > 0,
          })
          if (shiftCheck.ok && shiftCheck.shiftId && !effectiveShiftId) {
            await resolveBranch(db, session.user.tenantId, {
              kind: 'shift',
              openingEntryId: shiftCheck.shiftId,
              actorUserId: saleActorId,
              requestedWarehouseId: warehouseId,
            })
            effectiveShiftId = shiftCheck.shiftId
          }

          // Recheck the hold under its lock before writing, including any changes
          // since its branch and stock location were used to resolve the shift.
          let resumedHold: ValidatedResumedHold | null = null
          if (heldSaleId) {
            const [lockedHold] = await readHold(heldSaleId, true)
            if (!lockedHold || lockedHold.isExpired) {
              return NextResponse.json({ error: 'Held sale is no longer available' }, { status: 409 })
            }
            if (
              !sameHoldRevision(lockedHold.expiresAt, heldSaleRevision) ||
              lockedHold.branchId !== holdBranchId ||
              lockedHold.warehouseId !== holdWarehouseId ||
              lockedHold.posOpeningEntryId !== holdOpeningEntryId
            ) {
              return NextResponse.json({ error: 'Held sale was changed by another cashier' }, { status: 409 })
            }

            // The consumed hold has to agree with this sale: its branch, its
            // shift and its stock location (K7).
            if ((holdBranchId ?? null) !== resolvedBranchId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another branch.',
                  reason: 'BRANCH_MISMATCH',
                },
                { status: 409 }
              )
            }
            if (holdWarehouseId && holdWarehouseId !== warehouseId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another stock location.',
                  reason: 'WAREHOUSE_MISMATCH',
                },
                { status: 409 }
              )
            }
            // A hold that is bound to a shift is paid in that exact shift
            // (K7). A request without a shift never consumes a hold of a
            // shift: the two ids have to be the same one.
            if (holdOpeningEntryId && holdOpeningEntryId !== effectiveShiftId) {
              return NextResponse.json(
                {
                  error: 'The held cart belongs to another shift.',
                  reason: 'HELD_SHIFT_MISMATCH',
                },
                { status: 409 }
              )
            }
            const isLegacyEmptyHold = Array.isArray(lockedHold.cartItems) && lockedHold.cartItems.length === 0 && uomEvidence === null
            if (!isReturn && !restaurantOrderId && !validateHoldFirst && !isLegacyEmptyHold) {
              resumedHold = await validateLockedHeldSaleForResume(db, {
                tenantId: session.user.tenantId,
                heldSaleId,
                warehouseId: lockedHold.warehouseId,
                cartItems: lockedHold.cartItems,
              })
            }
          }

          if (validateHoldFirst) {
            return NextResponse.json({error:'A confirmed restaurant bill is required'}, {status:400})
          }

          if (!shiftCheck.ok) {
            return NextResponse.json(
              shiftCheck.reason
                ? { error: shiftCheck.error, code: shiftCheck.code, reason: shiftCheck.reason }
                : { error: shiftCheck.error, code: shiftCheck.code },
              { status: shiftCheck.status },
            )
          }

          // B8: the branch lock of the open table bills, taken AFTER the shift
          // of this sale is reserved and BEFORE the order is locked. The
          // close of a shift takes the row of the shift first and the branch
          // lock second, so a sale that took the branch lock before it
          // reserved its shift and the close that took the shift row would
          // wait for each other for ever. The order of the locks is the same
          // in every writer of these three rows: shift -> branch bills ->
          // order.
          if (orderBranchId) {
            await lockBranchTableBills(db, session.user.tenantId, orderBranchId)
          }

          if(isReturn && returnAgainst){
            const [source]=await db.select({order:sales.restaurantOrderId,part:sales.restaurantBillPartId,branch:sales.branchId})
              .from(sales).where(and(eq(sales.tenantId,session.user.tenantId),eq(sales.id,returnAgainst)))
            if(source?.part && source.order){
              if(source.branch!==operationBranchId)refuse('SPLIT_RETURN_BRANCH',409)
              await lockBranchTableBills(db,session.user.tenantId,source.branch)
              const parent=await lockBill(db,session.user.tenantId,scopeOf(session),source.order,undefined,false,true)
              if((await readSplit(db,parent))?.protected)refuse('SPLIT_APPROVAL_REQUIRED',409)
            }
          }
          const restaurant = restaurantOrderId && !isReturn
            ? await verifyCheckout(db, session.user.tenantId, scopeOf(session), parsed.data,userId,decision?.attemptKey??idempotencyKey,decision, { acquireRouting: !binding }) : null
          const part=restaurant?.part
          const isUomSale = !isReturn && !part && !restaurant && (uomEvidence !== null || resumedHold?.mode === 'structured')
          if (paymentAttempt) {
            const rawProtectedOrder = paymentAttempt.restaurantOrderId ?? paymentAttemptView(paymentAttempt, false).terms.sale?.restaurantOrderId
            if (rawProtectedOrder != null && typeof rawProtectedOrder !== 'string') refuseAttempt('POS_ATTEMPT_TERMS', 409)
            const protectedOrder = typeof rawProtectedOrder === 'string' ? rawProtectedOrder.toLowerCase() : undefined
            const targetOrder = (restaurant?.order.id ?? restaurantOrderId)?.toLowerCase()
            if ((protectedOrder != null || restaurant?.order.orderType === 'delivery') &&
                protectedOrder !== targetOrder) refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          const saleDeliveryFee = restaurant?.order.orderType === 'delivery'
            ? (part ? part.deliveryFee : restaurant.deliveryFee)
            : undefined
          // Station 5.2: the accepted service of a non-split restaurant bill enters
          // the payable exactly once, before the voluntary tip.
          const serviceForTotal = restaurant
            ? (part ? part.serviceAmount ?? '0' : restaurant.service.available ? restaurant.service.amount : '0')
            : '0'
          if(decision&&!part?.terminal)refuse('SPLIT_ATTEMPT_CHANGED',409)
          if(part?.terminal&&(part.terminal.openingId??null)!==effectiveShiftId)refuse('SPLIT_OPENING_CHANGED',409)
          if (part && restaurant) {
            const code = await partReservationIssue(db, restaurant.order, part.id, {
              warehouseId: saleWarehouse.warehouseId, excludeHeldSaleId: heldSaleId ?? undefined,
            })
            if (code) throw new AbortWrite(partReservationError(request, code, { checkout: true }))
          }
          let automaticBatchId=restaurant?.order.splitAutomaticBatchId
          let restaurantOrderUpdatedAt: Date | undefined

          // Resolve denormalized names
          let resolvedCustomerName = customerName
          let resolvedVehiclePlate = vehiclePlate
          let resolvedVehicleDescription = vehicleDescription

          // Load the tenant's customer for tax status, loyalty and any missing name.
          const customer = customerId && (!isReturn || !resolvedCustomerName)
            ? await db.query.customers.findFirst({
                where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)),
              })
            : undefined
          if (customer && !resolvedCustomerName) {
            resolvedCustomerName = customer.name
          }

          // Get vehicle info if not provided (RLS scopes the query)
          if (vehicleId && (!resolvedVehiclePlate || !resolvedVehicleDescription)) {
            const vehicle = await db.query.vehicles.findFirst({
              where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)),
            })
            if (vehicle) {
              if (!resolvedVehiclePlate) {
                resolvedVehiclePlate = vehicle.licensePlate ?? undefined
              }
              if (!resolvedVehicleDescription) {
                resolvedVehicleDescription = `${vehicle.year ? `${vehicle.year} ` : ''}${vehicle.make} ${vehicle.model}`
              }
            }
          }

          // Issue #10: Validate vehicle belongs to customer (if both provided)
          if (customerId && vehicleId) {
            const vehicle = await db.query.vehicles.findFirst({
              where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)),
            })
            if (vehicle && vehicle.customerId && vehicle.customerId !== customerId) {
              return NextResponse.json({
                error: 'Selected vehicle does not belong to the selected customer',
                code: 'VEHICLE_CUSTOMER_MISMATCH'
              }, { status: 400 })
            }
          }

          // Returns linked to an original sale are validated and priced atomically inside
          // the transaction under a row lock on the original sale so concurrent returns cannot
          // race or under-refund the remainder.

          if (!isReturn && cartItems.some((item) => !item.itemId || item.itemId.trim() === '')) {
            return NextResponse.json({ error: 'Invalid items in cart' }, { status: 400 })
          }

          // Verify all items belong to this tenant before processing (RLS scopes)
          // Issue #3: For returns, skip validation for items with null/empty itemId (deleted items)
          const uniqueItemIds = Array.from(new Set(
            cartItems
              .map((item) => item.itemId)
              .filter((id): id is string => !!id && id.trim() !== ''),
          ))
          const tenantItems = uniqueItemIds.length > 0
            ? await db.query.items.findMany({
                where: and(eq(items.tenantId, session.user.tenantId), inArray(items.id, uniqueItemIds)),
              })
            : []

        // A sale and a manual return price lines of the catalogue: every item
        // of the request has to be an item of the company. An invoice-backed
        // return may name a deleted item of the original sale.
        if ((!isReturn || !returnAgainst) && tenantItems.length !== uniqueItemIds.length) {
          if (isUomSale) throw uomError('UOM_REFERENCE_INVALID')
          return NextResponse.json({ error: 'Invalid items in cart' }, { status: 400 })
        }

        // A manual return carries no invoice and therefore no serial numbers to
        // put back. Returning a serial-tracked item without its serials would
        // increase the stock with no serial row behind it (GR-002), so the item
        // is refused and the cashier is sent to the original invoice.
        if (isManualReturn) {
          for (const [index, cartItem] of cartItems.entries()) {
            const item = tenantItems.find(i => i.id === cartItem.itemId)
            if (item?.trackSerialNumbers) {
              return NextResponse.json(
                {
                  error: `Serial-tracked item "${cartItem.name}" requires the original invoice to be returned`,
                  code: 'SERIAL_ITEM_REQUIRES_INVOICE',
                  line: index + 1,
                },
                { status: 400 }
              )
            }
          }
        }

        // Block returns of gift card items — gift cards are non-returnable
        if (isReturn) {
          for (const cartItem of cartItems) {
            const item = tenantItems.find(i => i.id === cartItem.itemId)
            if (item?.isGiftCard) {
              return NextResponse.json({
                error: `Gift card item "${cartItem.name}" cannot be returned`,
                code: 'GIFT_CARD_NOT_RETURNABLE'
              }, { status: 400 })
            }
          }
        }

        const loadProfileRules = () => resolveSalePosProfileRules(db, {
          tenantId: session.user.tenantId,
          userId,
          posOpeningEntryId: effectiveShiftId,
          branchId: resolvedBranchId,
          scope: scopeOf(session),
        })
        const uomProfileRules = isUomSale ? await loadProfileRules() : null
        const allowPriceChange = uomProfileRules?.allowRateChange ?? true
        const allowDiscount = uomProfileRules?.allowDiscountChange ?? true
        const loadCataloguePrices = () => new Map(tenantItems.map((item) => [item.id, moneyText(item.sellingPrice, currency)]))
        const uomCataloguePrices = isUomSale ? loadCataloguePrices() : null
        const resumedSnapshots = matchResumedHoldSnapshots(cartItems, uomEvidence, resumedHold)
        const uomLinePrices = uomCataloguePrices ? await resolveCartLinePrices({
          db,
          tenantId: session.user.tenantId,
          currency,
          cataloguePrices: uomCataloguePrices,
          lines: cartItems.map((line, cartIndex) => ({
            cartIndex, itemId: line.itemId || null, name: line.name, modifiers: line.modifiers,
          })),
        }) : null
        const modifierIds = isUomSale ? [...new Set(cartItems.flatMap((line) => (line.modifiers ?? []).map(({ id }) => id)))] : []
        for (const line of uomLinePrices?.values() ?? []) {
          if (line.error) throw uomError('MODIFIER_SELECTION_INVALID', line.error)
        }
        const modifierRows = modifierIds.length ? await db.select({ id: modifiers.id, name: modifiers.name, price: modifiers.price })
          .from(modifiers)
          .where(and(eq(modifiers.tenantId, session.user.tenantId), eq(modifiers.isActive, true), inArray(modifiers.id, modifierIds))) : []
        const modifiersById = new Map(modifierRows.map((modifier) => [modifier.id, modifier]))
        const modifiersPerUnit = (index: number) => uomLinePrices?.get(index)?.modifiersTotal ?? '0'
        const uomSaleLines: SaleLineInput[] = isUomSale ? cartItems.map((item, index) => {
          const evidence = uomEvidence?.lines[index]
          const quantity = evidence?.quantity ?? item.quantity
          const submittedUnitPrice = evidence?.unitPrice ?? String(item.unitPrice)
          const verifiedModifiers = [...new Set((item.modifiers ?? []).map(({ id }) => id))].map((id) => {
            const modifier = modifiersById.get(id)
            if (!modifier || !uomLinePrices?.has(index)) throw uomError('MODIFIER_SELECTION_INVALID')
            return { id, name: modifier.name, serverPrice: modifier.price, quantity }
          })
          if (verifiedModifiers.length > 0 && compareMoney(
            sumMoney(verifiedModifiers.map((modifier) => modifier.serverPrice), currency), modifiersPerUnit(index), currency,
          ) !== 0) {
            throw uomError('MODIFIER_SELECTION_INVALID', 'Modifier prices changed during checkout')
          }
          return {
            ...evidence,
            itemId: item.itemId,
            name: item.name,
            quantity,
            unitPrice: unitPriceWithoutModifiers(submittedUnitPrice, modifiersPerUnit(index)),
            total: evidence?.total,
            discountType: item.discountType ?? 'fixed',
            discount: evidence?.discount ?? moneyText(item.discount || 0, currency),
            taxRate: '0',
            serialNumberIds: item.serialNumberIds,
            modifiers: verifiedModifiers,
            modifiersValid: true,
            acceptedSnapshot: resumedSnapshots.get(index),
          }
        }) : []
        const uomInput = {
          tenantId: session.user.tenantId,
          currency,
          uomContractVersion: uomEvidence?.uomContractVersion,
          rawRoot: capturedRawBody,
          lines: uomSaleLines,
          allowPriceChange,
          allowDiscount,
          allowProjectedDisplayRateMatch: true,
        }
        const preparedUomSale = isUomSale ? await prepareSaleUnits({ ...uomInput, client: extractUomClient(db) }) : null
        const expandedCartItems: ExpandedCartItem[] = preparedUomSale?.lines.map((line, index) => {
          const pricing = line.pricing!
          // Reject quantities that the current numeric columns would silently round.
          try {
            parseBaseQuantityText(line.commercialQuantity)
            if (line.measuredQuantity !== null) {
              const reading = normalizeExactDecimal(parseQuantity(line.measuredQuantity))
              parseExactDecimal(exactDecimalToString(reading), { maxIntegerDigits: 8, maxScale: 4 })
            }
          } catch {
            throw uomError('UOM_QTY_NOT_REPRESENTABLE', 'Sale quantity cannot be stored exactly')
          }
          return {
            cartIndex: index,
            expandedIndex: index,
            itemId: line.itemId ?? '',
            name: line.name,
            quantity: Number(line.commercialQuantity),
            unitPrice: moneyNumber(addMoney(line.measuredQuantity === null ? pricing.unitPrice : pricing.subtotal, modifiersPerUnit(index), currency), currency),
            discount: moneyNumber(pricing.discountAmount, currency),
            total: moneyNumber(pricing.total, currency),
            costPrice: moneyNumber(tenantItems.find((item) => item.id === line.itemId)?.costPrice ?? '0', currency),
            serialNumberIds: [...line.serialNumberIds],
            performers: normalizePerformers(cartItems[index].performers),
          }
        }) ?? []

        for (const [cartIndex, cartItem] of (isUomSale ? [] : cartItems).entries()) {
          const item = tenantItems.find(i => i.id === cartItem.itemId)
          // Issue #3: For returns, allow items with no matching item record (deleted items)
          if (!item && !isReturn) continue

          const unitPrice = moneyNumber(cartItem.unitPrice, currency)
          const quantity = part ? Number(restaurant!.ordered[cartIndex].fields.quantity) : cartItem.quantity
          const itemDiscount = moneyNumber(cartItem.discount || 0, currency)

          // Issue #20: Validate negative prices (only for non-returns)
          if (!isReturn && unitPrice < 0) {
            return NextResponse.json({ error: `Price cannot be negative for "${cartItem.name}"` }, { status: 400 })
          }

          // Issue #15: Validate item-level discount doesn't exceed item subtotal
          const itemSubtotal = moneyNumber(mulMoney(unitPrice, Math.abs(quantity), currency), currency)
          if (itemDiscount > itemSubtotal && !isReturn) {
            return NextResponse.json({ error: `Discount exceeds item total for "${cartItem.name}"` }, { status: 400 })
          }

          const itemTotal = moneyNumber(subMoney(mulMoney(unitPrice, quantity, currency), itemDiscount, currency), currency)
          expandedCartItems.push({
            cartIndex,
            expandedIndex: expandedCartItems.length,
            itemId: cartItem.itemId || '',
            name: cartItem.name || '',
            quantity: quantity,
            unitPrice: unitPrice,
            discount: itemDiscount,
            total: part ? moneyNumber(restaurant!.ordered[cartIndex].fields.total,currency) : itemTotal,
            costPrice: item ? moneyNumber(item.costPrice, currency) : 0,
            serialNumberIds: cartItem.serialNumberIds || undefined,
            // Station 4.3: the people who served this line, in their canonical
            // order, and the line of the original sale a return line comes from.
            performers: normalizePerformers(cartItem.performers),
            originalSaleItemId: cartItem.originalSaleItemId ?? undefined,
          })
        }

        const catalogGiftCardItemIds = new Set(
          tenantItems.filter((item) => item.isGiftCard).map((item) => item.id),
        )
        // A restaurant bill is priced by priceBill before this route builds the
        // sale lines. Its gift classification is the one the pricing (discount
        // shares and tax bases) was accepted with; the lock check below refuses
        // any catalogue change between that pricing and issuance.
        const pricedRestaurantGiftByOrderItemId = restaurant
          ? new Map(restaurant.lines.map((line, index) => [line.id, restaurant.giftFlags[index] === true]))
          : null
        const giftFlags = restaurant
          ? expandedCartItems.map((line, index) => {
              const orderItemId = restaurant.ordered[index]?.fields.restaurantOrderItemId
              return orderItemId ? pricedRestaurantGiftByOrderItemId?.get(orderItemId) === true : false
            })
          : expandedCartItems.map((line) => catalogGiftCardItemIds.has(line.itemId))
        const netLineTotalsText = expandedCartItems.map((line) => moneyText(line.total, currency))
        const regularNetText = discountableSubtotal(netLineTotalsText, giftFlags, currency)
        if (!isReturn) {
          for (const [index, line] of expandedCartItems.entries()) {
            if (!giftFlags[index]) continue
            if (compareMoney(moneyText(line.discount, currency), '0', currency) !== 0) {
              return NextResponse.json(
                { error: `Gift card "${line.name}" cannot carry a discount`, code: 'GIFT_LINE_DISCOUNT' },
                { status: 400 },
              )
            }
          }
        }

        // The amounts the client sends are rounded at the currency's decimals.
        let finalSubtotal = isReturn ? 0 : moneyNumber(subtotal, currency)
        const finalDiscount = moneyNumber(discount || 0, currency)
        let finalTax = moneyNumber(tax || 0, currency)
        let finalTotal = isReturn ? 0 : moneyNumber(total, currency)

        // F3: the tier the loyalty discount was priced with. The discount is computed before
        // the customer row is locked, so the tier is checked again under the lock before the
        // sale is written (see the check after lockCustomerRow below).
        let loyaltyPricedTier: 'bronze' | 'silver' | 'gold' | 'platinum' | null = null

        let perItemTax: PerItemTaxResult[] | undefined
        // Station 4.5 (decision E1): the separately recorded redeemed loyalty value
        // is carried as evidence of the posting; it never reduces a base.
        let salonLoyaltyRedeemed = '0'
        let storedBreakdown = (bodyTaxBreakdown || null) as TaxBreakdownItem[] | null

        // The tip of this sale, at the decimals of the currency. It is derived once, here,
        // while the total is priced, and stored on the restaurant order the sale invoices
        // (see the link below). A tip is never reconstructed from the totals of a sale:
        // a loyalty redemption, a rounding of the total or any other amount inside the
        // total would give another number.
        let saleTipText = '0'

        // Issue #4: Server-side total validation
        if (!isReturn) {
          const subtotalText = preparedUomSale?.total ?? sumMoney(expandedCartItems.map(item => item.total), currency)
          const calculatedSubtotal = moneyNumber(subtotalText, currency)
          if (isUomSale && uomEvidence) assertUomSaleTotal(uomEvidence.subtotal, subtotalText, currency)
          // The subtotal must equal the stored line totals at currency precision.
          if (compareMoney(calculatedSubtotal, finalSubtotal, currency) !== 0) {
            if (isUomSale) throw uomError('UOM_TOTAL_MISMATCH')
            return NextResponse.json({
              error: 'Cart total mismatch. Please refresh and try again.',
              code: 'SALE_TOTAL_MISMATCH',
            }, { status: 400 })
          }

          // An invoice discount is measured on the eligible ordinary lines only;
          // gift-card issuance amounts never carry it.
          if (compareMoney(finalDiscount, regularNetText, currency) > 0) {
            return NextResponse.json(
              { error: 'Discount exceeds the eligible regular merchandise subtotal', code: 'DISCOUNT_EXCEEDS_REGULAR_NET' },
              { status: 400 },
            )
          }

          // The tax of the document, computed by the server from the templates
          // of the company. It is always computed: the tax of every line of
          // the sale is stored with it, so a partial return of a line carries
          // the tax of that line even when the screen sent only the tax of
          // the document (review round 2, P1-2).
          if (customer?.taxExempt === true && compareMoney(finalTax, '0', currency) !== 0) {
            if (isUomSale) throw uomError('UOM_TOTAL_MISMATCH')
            return NextResponse.json({ error: 'Tax calculation mismatch. Please refresh and try again.', code: 'TAX_TOTAL_MISMATCH' }, { status: 400 })
          }
          const taxableLineTotals = restaurant
            ? restaurant.ordered.map(row => row.taxable)
            : discountedLineTotals(netLineTotalsText, giftFlags, moneyText(finalDiscount, currency), currency)
          const taxLines = expandedCartItems.map((line, index) => ({
            itemId: line.itemId || null,
            lineTotal: taxableLineTotals[index],
          }))
          const serverTaxResult = await recalculateDocumentTax(db, session.user.tenantId, taxLines, {
            type: 'sales',
            taxExempt: customer?.taxExempt === true,
          })
          perItemTax = serverTaxResult.perItemTax
          storedBreakdown = part ? part.taxBreakdown as TaxBreakdownItem[] : serverTaxResult.taxBreakdown
          // Older checkouts can declare taxes for a sale with no resolved templates.
          // Recompute those taxes on the same discounted bases as template taxes.
          if (!isUomSale && !restaurant && customer?.taxExempt !== true && bodyTaxBreakdown?.length &&
              perItemTax?.every((line) => line.taxTemplateId === null) &&
              !bodyTaxBreakdown.some((component) => component.taxComponentId) &&
              !cartItems.some((line) => line.taxTemplateId || line.taxBreakdown?.some((component) => component.taxComponentId))) {
            const legacy = repriceLegacySaleTax(
              taxLines, currency, bodyTaxBreakdown,
              expandedCartItems.map((line) => cartItems[line.cartIndex]?.taxBreakdown),
            )
            if (!legacy || compareMoney(sumMoney(legacy.taxBreakdown.map((part) => part.amount), currency), finalTax, currency) !== 0) {
              return NextResponse.json({ error: 'Tax calculation mismatch. Please refresh and try again.', code: 'TAX_TOTAL_MISMATCH' }, { status: 400 })
            }
            perItemTax = legacy.perItemTax
            storedBreakdown = legacy.taxBreakdown
          }
          const serverTax = sumMoney((storedBreakdown ?? []).map((part) => part.amount), currency)
          if (isUomSale) assertUomSaleTotal(uomEvidence?.tax ?? moneyText(finalTax, currency), serverTax, currency)
          finalTax = moneyNumber(serverTax, currency)
          const exclusiveTax = restaurant?.tax.exclusiveTax ?? computePosExclusiveTax(storedBreakdown ?? [], currency)
          const payableSubtotal = addMoney(moneyText(calculatedSubtotal,currency),saleDeliveryFee??'0',currency)
          const preTipPayable = part
            ? subMoney(part.total, part.tipAmount, currency)
            : redemptionPreTipBasis({
                subtotal: payableSubtotal, discount: moneyText(finalDiscount, currency),
                exclusiveTax: moneyText(exclusiveTax, currency), service: serviceForTotal, currency,
              })
          let loyaltyValue = '0'
          if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
            const quote = await priceRedemption(db, session.user.tenantId, customer, loyaltyPointsRedeemed, currency, preTipPayable)
            if ('error' in quote) return NextResponse.json({ error: quote.error, code: quote.code }, { status: 400 })
            if(part?.terminal && JSON.stringify(part.terminal.redemption,Object.keys(quote).sort())!==JSON.stringify(quote,Object.keys(quote).sort()))
              refuse('SPLIT_LOYALTY_CHANGED',409)
            loyaltyPricedTier=quote.tier
            loyaltyValue=quote.value
            salonLoyaltyRedeemed = loyaltyValue
          }
          if (customerId && !customer) {
            return NextResponse.json({ error: 'Invalid customer' }, { status: 400 })
          }
          const tip = part?.tip ?? toAmountText(tipAmount ?? 0)
          saleTipText = moneyText(tip, currency)
          const serverTotal = invoiceAfterRedemption(payableSubtotal,moneyText(finalDiscount,currency),
            moneyText(exclusiveTax,currency),loyaltyValue,tip,currency,serviceForTotal)
          // The part reconciles including its allocated tip and any added tip.
          if(part){
            const payable=addMoney(part.total,part.addedTip,currency)
            if(compareMoney(addMoney(serverTotal,salonLoyaltyRedeemed,currency),payable,currency)!==0)
              refuse('SPLIT_TOTAL_CHANGED',409)
          }
          if (isUomSale && uomEvidence) assertUomSaleTotal(uomEvidence.total, serverTotal, currency)
          if (compareMoney(serverTotal, finalTotal, currency) !== 0) {
            if (isUomSale) throw uomError('UOM_TOTAL_MISMATCH')
            // Preserve the salon tax-conflict response when contradictory line
            // evidence also changed the amount the checkout expected to collect.
            const lineEvidence = expandedCartItems.map((line) => clientTaxEvidence(cartItems[line.cartIndex]))
            const tenantId = session.user.tenantId
            if (lineEvidence.some(Boolean) && await readSaleBranchBusinessType(db, tenantId, operationBranchId) === 'salon') {
              const taxFacts = await resolveLineTaxFacts(db, {
                tenantId,
                itemIds: taxLines.map((line) => line.itemId),
                taxExempt: customer?.taxExempt === true,
              })
              computeSalonPostingBasis({
                currency,
                invoiceDiscount: toAmountText(finalDiscount),
                discountPolicy: restaurant ? 'restaurant' : 'retail',
                lines: expandedCartItems.map((line, index) => ({
                  lineId: String(index + 1),
                  ordinal: index,
                  gross: toAmountText(line.total),
                  giftCard: giftFlags[index] === true,
                  taxFacts: lineTaxFacts(taxFacts, taxLines[index].itemId),
                  clientTax: lineEvidence[index],
                })),
              })
            }
            return NextResponse.json({ error: 'Cart total mismatch. Please refresh and try again.', code: 'SALE_TOTAL_MISMATCH' }, { status: 400 })
          }
          finalSubtotal = calculatedSubtotal
          finalTotal = moneyNumber(serverTotal, currency)
        }

        // QA-014: the rules of the register of the cashier are enforced on
        // the server. The screen hides the controls the register forbids,
        // but the screen is not the rule: the price of an item may not be
        // changed and a discount may not be applied unless the register
        // allows it, and a discount never goes over the maximum of the
        // register.
        if (!isReturn) {
          const profileRules = isUomSale ? uomProfileRules : await loadProfileRules()
          if (profileRules) {
            const cataloguePrices = uomCataloguePrices ?? loadCataloguePrices()
            // QA-014: a line that carries modifiers is worth the price of
            // the item plus the price of its modifiers, and the price of a
            // modifier is the price of the database, never the price the
            // client sent.
            const linePrices = uomLinePrices ?? (restaurant ? new Map<number, {price:string;error?:string}>(
              restaurant.ordered.map((entry,index)=>[index,{price:entry.fields.unitPrice}])
            ) : await resolveCartLinePrices({
              db,
              tenantId: session.user.tenantId,
              currency,
              cataloguePrices,
              lines: expandedCartItems.map((item) => ({
                cartIndex: item.cartIndex,
                itemId: item.itemId || null,
                name: item.name,
                modifiers: cartItems[item.cartIndex]?.modifiers,
              })),
            }))
            for (const line of linePrices.values()) {
              if (!line.error) continue
              return NextResponse.json(
                { error: line.error, code: 'MODIFIER_SELECTION_INVALID' },
                { status: 400 },
              )
            }
            // QA-014: the items of the catalogue that may be weighed, read
            // from the database. The request may carry a weight on any line;
            // only an item the catalogue says may be weighed is priced by
            // its weight.
            const weighableItemIds = new Set(
              tenantItems
                .filter((item) => item.isWeighable === true)
                .map((item) => item.id),
            )
            // verifyCheckout already matches the submitted discounts to the saved
            // split. The cap uses the original bill amounts.
            const splitBill = part ? restaurant : null
            const profileLines = splitBill ? splitBill.accepted.map((line, index) => ({
              itemId: splitBill.lines[index].itemId,
              name: line.itemName,
              unitPrice: line.unitPrice,
              discount: line.discount,
              quantity: Number(line.quantity),
              cataloguePrice: line.unitPrice,
            })) : preparedUomSale ? preparedUomSale.lines.map((line, index) => {
              const pricing = line.pricing!
              const accepted = resumedSnapshots.get(index)
              const measured = line.measuredQuantity !== null
              return {
                itemId: line.itemId,
                name: line.name,
                unitPrice: moneyText(expandedCartItems[index].unitPrice, currency),
                quantity: line.commercialQuantity,
                discount: pricing.discountAmount,
                selectedUnitPrice: pricing.priceSource === 'explicit' ? pricing.unitPrice : null,
                baseUnitPrice: pricing.pricingBaseAmount,
                conversionFactor: line.conversionFactor,
                measuredQuantity: line.measuredQuantity,
                measurementUnitCode: line.measurementUnitCode,
                modifiersPrice: modifiersPerUnit(index),
                lineTotal: addMoney(pricing.subtotal, pricing.modifiersTotal, currency),
                // The adapter already validated measured prices in the selected unit,
                // which can differ from the unit reported by the scale.
                authorisedUnitPrice: measured ? pricing.subtotal : accepted?.pricingBaseAmount === null ? accepted.unitPrice : null,
              }
            }) : expandedCartItems.map((item) => ({
              itemId: item.itemId || null,
              name: item.name,
              unitPrice: moneyText(item.unitPrice, currency),
              discount: moneyText(item.discount, currency),
              quantity: item.quantity,
              cataloguePrice: linePrices.get(item.cartIndex)?.price ?? null,
              // QA-014: the weight the request carries on the line of the
              // cart the item was expanded from.
              weight: cartItems[item.cartIndex]?.weight ?? null,
            }))
            const refusal = checkPosProfileRules({
              rules: profileRules,
              currency,
              lines: profileLines,
              cataloguePrices,
              weighableItemIds,
              headerDiscount: splitBill?.header.discountAmount ?? moneyText(finalDiscount, currency),
              subtotal: splitBill?.header.subtotal ?? moneyText(finalSubtotal, currency),
            })
            if (!refusal.ok) {
              return NextResponse.json(
                { error: refusal.error, code: refusal.code },
                { status: refusal.status },
              )
            }
            // The maximum discount is a share of the eligible ordinary lines
            // only: a gift-card line never widens the discount limit.
            const profileGiftFlags = splitBill
              ? splitBill.lines.map((_, index) => splitBill.giftFlags[index] === true)
              : preparedUomSale
                ? preparedUomSale.lines.map((line) => line.itemId ? catalogGiftCardItemIds.has(line.itemId) : false)
                : expandedCartItems.map((_, index) => giftFlags[index] === true)
            const ordinaryProfileLines = profileLines.filter((_, index) => !profileGiftFlags[index])
            const ordinaryProfileSubtotal = splitBill
              ? discountableSubtotal(splitBill.totals.map((total) => moneyText(total, currency)), splitBill.giftFlags, currency)
              : regularNetText
            const ordinaryRefusal = checkPosProfileRules({
              rules: profileRules,
              currency,
              lines: ordinaryProfileLines,
              cataloguePrices,
              weighableItemIds,
              headerDiscount: splitBill?.header.discountAmount ?? moneyText(finalDiscount, currency),
              subtotal: ordinaryProfileSubtotal,
            })
            if (!ordinaryRefusal.ok) {
              return NextResponse.json(
                { error: ordinaryRefusal.error, code: ordinaryRefusal.code },
                { status: ordinaryRefusal.status },
              )
            }
          }
        }

          // PRE-TRANSACTION STOCK CHECK (for early validation and user feedback)
          // Note: This check uses a snapshot of reserved quantities and may be slightly stale.
          // The authoritative check happens INSIDE the transaction with FOR UPDATE locks.
          // This pre-check provides early validation and better error messages.
          // Skip for returns (they add stock back; reservations could otherwise make available < negative return qty).
          // B9: the reservations against the stock of the location of the sale:
          // the draft work orders, the estimates that hold stock and the holds.
          // The Orders drawer reads them through the same module, so a bill
          // settled there can never take goods another document reserved.
          //
          // The part that comes from the holds is kept apart: it is computed
          // again inside the transaction, after the stock rows are locked, so a
          // hold that was consumed meanwhile is not subtracted twice
          // (station 1.10, F5).
          const {
            snapshot: reservedMap, heldSnapshot: heldReservedMap,
            snapshotMills: reservedSnapshotMills, heldSnapshotMills: heldReservedSnapshotMills,
          } = !isReturn
            ? await loadSaleStockReservations(db, {
                tenantId: session.user.tenantId,
                warehouseId: warehouseId!,
                excludeHeldSaleId: heldSaleId ?? null,
              })
            : {
                snapshot: new Map<string, number>(), heldSnapshot: new Map<string, number>(),
                snapshotMills: new Map<string, bigint>(), heldSnapshotMills: new Map<string, bigint>(),
              }

          // B9: the pre-check of the stock runs for a sale only: a return adds
          // stock back, so a reservation may never refuse it (the reservations
          // themselves are read above for a sale only).
          if (preparedUomSale) {
            const zero = BigInt(0)
            const demand = preparedUomSale.groupedDemandByItem
            const stockRows = demand.size === 0 ? [] : await db.select({
              itemId: warehouseStock.itemId, currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock,
            }).from(warehouseStock).where(and(
              eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.warehouseId, saleWarehouse.warehouseId),
              inArray(warehouseStock.itemId, [...demand.keys()]),
            ))
            const stockByItemId = new Map(stockRows.map((row) => [row.itemId.toLowerCase(), row]))
            for (const [itemId, demandMills] of demand) {
              const stock = stockByItemId.get(itemId)
              const held = heldReservedSnapshotMills.get(itemId) ?? zero
              const reserved = (reservedSnapshotMills.get(itemId) ?? zero) - held
              const locationReserved = stock ? parseBaseQuantityText(stock.reservedStock, { allowNegative: true }).mills : zero
              const available = computePhysicalAvailability({
                physicalStockMills: stock ? parseBaseQuantityText(stock.currentStock, { allowNegative: true }).mills : zero,
                persistentReservedMills: (locationReserved > zero ? locationReserved : zero) + (reserved > zero ? reserved : zero),
                dynamicHeldMills: held,
              })
              checkAvailability(available.availableMills, demandMills)
            }
          } else if (!isReturn) {
          const insufficientStockItems: string[] = []
          const serialDemand = new Map<string, number>()
          for (const cartItem of expandedCartItems) {
            const item = await db.query.items.findFirst({
              where: and(eq(items.id, cartItem.itemId), eq(items.tenantId, session.user.tenantId)),
            })
            if (item && item.trackStock) {
              // Split issuance checks the source line and releases the part's own share.
              if (part && item.trackSerialNumbers) continue
              // Get stock from warehouseStock table (RLS scopes)
              const stock = await db.query.warehouseStock.findFirst({
                where: and(
                  eq(warehouseStock.itemId, item.id),
                  eq(warehouseStock.warehouseId, warehouseId)
                ),
              })
              const currentStock = stock ? parseFloat(stock.currentStock) : 0
              const reserved = reservedMap.get(item.id) || 0
              const availableStock = item.trackSerialNumbers
                ? availableSerialStock(currentStock, Number(stock?.reservedStock ?? 0), reserved)
                : currentStock - reserved
              const quantity = item.trackSerialNumbers
                ? (serialDemand.get(item.id) ?? 0) + cartItem.quantity
                : cartItem.quantity
              if (item.trackSerialNumbers) serialDemand.set(item.id, quantity)
              if (availableStock < quantity) {
                insufficientStockItems.push(`${cartItem.name} (need: ${quantity}, available: ${availableStock})`)
              }
            }
          }

          if (insufficientStockItems.length > 0) {
            return NextResponse.json({
              error: `Insufficient stock for: ${insufficientStockItems.join(', ')}`,
              code: 'INSUFFICIENT_STOCK',
              insufficientStockItems,
            }, { status: 400 })
          }
          }

          // Calculate payment amounts using final totals
          const totalAmount = finalTotal
          const requestedCredit = moneyNumber(creditAmount || 0, currency)
          let creditUsed = requestedCredit
          const appointment = parsed.data.appointment
          const appointmentSaleId = appointment ? randomUUID() : undefined
          const checkout = appointment && appointmentSaleId ? await prepareDepositCheckout(db, session, scopeOf(session), {
            appointment, saleId: appointmentSaleId, actorId: userId, branchId: operationBranchId,
            customerId, currency, bill: moneyText(totalAmount, currency), lines: expandedCartItems,
          }) : null
          const appliedDeposit = checkout?.amount ?? '0'
          const tenderTotal = subMoney(totalAmount, appliedDeposit, currency)
          if (checkout && compareMoney(creditUsed, tenderTotal, currency) > 0) {
            return NextResponse.json({ code: 'DEPOSIT_CHECKOUT_BALANCE' }, { status: 409 })
          }

          // Station 3.4: the plan of the list of tenders. The server decides
          // what every tender is, how much cash was handed over and how much
          // change is given back; the cashier only builds the list.
          let tenderPlan: TenderPlan | null = null
          if (usesTenderList) {
            if (paymentMethod) {
              return NextResponse.json(
                { error: 'A sale with a list of payments must not name a single payment method', code: 'TENDER_LIST_AND_METHOD' },
                { status: 400 },
              )
            }
            if (moneyNumber(amountPaid ?? 0, currency) > 0) {
              return NextResponse.json(
                { error: 'A sale with a list of payments must not carry a single paid amount', code: 'TENDER_LIST_AND_AMOUNT' },
                { status: 400 },
              )
            }

            const tenderInput = {
              tenders: bodyPayments!,
              total: moneyText(tenderTotal, currency),
              creditUsed: moneyText(creditUsed, currency),
              currency,
            }
            const planned=part ? planSplitTenders({...tenderInput,customerId:customerId??null},'issue') : planTenders(tenderInput)
            if (!planned.ok) {
              return NextResponse.json(
                { error: planned.error.message, code: planned.error.code },
                { status: 400 },
              )
            }
            tenderPlan = planned.plan

            // The change and the overpayment to the credit of a customer are
            // two different things: one sale cannot have both.
            if (compareMoney(tenderPlan.change, '0', currency) > 0 && addOverpaymentToCredit) {
              return NextResponse.json(
                {
                  error: 'A sale that gives change cannot add the overpayment to the credit of the customer',
                  code: 'CHANGE_AND_CREDIT_OVERPAYMENT',
                },
                { status: 400 },
              )
            }

            // A part of the sale that is put on the account of a customer needs
            // a customer: without one nobody owes the money.
            if (tenderPlan.onAccountTenders.length > 0 && !customerId) {
              return NextResponse.json(
                { error: 'A customer must be selected for a sale that is put on account', code: 'ON_ACCOUNT_NEEDS_CUSTOMER' },
                { status: 400 },
              )
            }
          }

          // Credit payment method means "sell on credit" — no money received now
          const cashCardAmount = tenderPlan
            ? moneyNumber(tenderPlan.moneyTotal, currency)
            : (effectivePaymentMethod === 'credit' ? 0 : moneyNumber(amountPaid || 0, currency))
          // 033 FR-012: on eligible legacy single-tender sales only, cap applied
          // store credit at the unpaid balance after deposit and eligible tender so
          // excess credit is never consumed or posted into negative receivables.
          // Excludes returns, tenderPlan, paymentAttempt, new gift-card sales,
          // gift_card tender, and non-cash booking settlements.
          const hasGiftCardItem = tenantItems.some((item) => item.isGiftCard)
          const isLegacySingleTenderSale =
            !isReturn &&
            !tenderPlan &&
            !paymentAttempt &&
            (!checkout || effectivePaymentMethod === 'cash') &&
            effectivePaymentMethod !== 'gift_card' &&
            !hasGiftCardItem &&
            requestedCredit > 0
          if (isLegacySingleTenderSale) {
            const remainingBill = subMoney(tenderTotal, cashCardAmount, currency)
            if (compareMoney(remainingBill, '0', currency) <= 0) {
              creditUsed = 0
            } else if (compareMoney(requestedCredit, remainingBill, currency) > 0) {
              creditUsed = moneyNumber(remainingBill, currency)
            }
          }
          // The deposit of the appointment is money of the customer that was
          // collected before the sale: it is part of what was paid.
          const totalPaid = moneyNumber(addMoney(addMoney(cashCardAmount, creditUsed, currency), appliedDeposit, currency), currency)
          const protectedTenders = paymentAttempt && verifyPaymentAttempt(paymentAttempt, {
            total: moneyText(totalAmount, currency), depositApplied: moneyText(appliedDeposit, currency),
            credit: moneyText(creditUsed, currency), currency,
            points: loyaltyPointsRedeemed ?? 0,
            saleSnapshot: capturedRawBody,
            orderId: restaurant?.order.id ?? restaurantOrderId ?? undefined,
            ...(restaurant && !part && restaurant.service.available ? {
              serviceAmount: restaurant.service.amount,
              serviceBase: restaurant.service.base,
              serviceRateBps: restaurant.service.rateBps ?? undefined,
              servicePolicyRevision: restaurant.service.policyRevision !== null ? String(restaurant.service.policyRevision) : undefined,
              serviceRemovalId: restaurant.service.removalId ?? undefined,
            } : {}),
            legs: tenderPlan?.tenders ?? [{
              method: effectivePaymentMethod, amount: moneyText(cashCardAmount, currency), giftCardId,
            }],
          })
          // A return never produces a customer overpayment, and a sale with a
          // list of tenders does not either: the excess of the tenders is the
          // change, and the change is never credited to a customer.
          const overpayment = !isReturn && !tenderPlan && compareMoney(totalPaid, totalAmount, currency) > 0
            ? moneyNumber(subMoney(totalPaid, totalAmount, currency), currency)
            : 0
          const actualPaidAmount = compareMoney(totalPaid, totalAmount, currency) < 0 ? totalPaid : totalAmount

          // The cash the cashier handed over and the change he gave back
          // (station 3.4, decision D2). They are for the audit and for the
          // receipt; the cash payment row stays gross.
          const cashTenderedText = isReturn
            ? null
            : tenderPlan
              ? moneyText(tenderPlan.cashTendered, currency)
              : moneyText(effectivePaymentMethod === 'cash' ? cashCardAmount : 0, currency)
          const changeText = isReturn
            ? null
            : tenderPlan
              ? moneyText(tenderPlan.change, currency)
              : moneyText(effectivePaymentMethod === 'cash' && !addOverpaymentToCredit ? overpayment : 0, currency)

          // Credit sales require a customer (need to know who owes the money)
          if (paymentMethod === 'credit' && !customerId) {
            return NextResponse.json({ error: 'A customer must be selected for credit sales' }, { status: 400 })
          }

          // Legacy sales can leave a receivable with any payment method.
          // Both the money paid and any store credit applied reduce that debt.
          const onAccountTotalText = isReturn
            ? roundMoney('0', currency)
            : tenderPlan?.onAccountTotal ?? subMoney(totalAmount, actualPaidAmount, currency)
          const createsReceivable = compareMoney(onAccountTotalText, '0', currency) > 0
          if(part && createsReceivable && !customerId){
            return NextResponse.json({error:'SPLIT_CUSTOMER_REQUIRED'},{status:400})
          }

          // Store credit can only be used or added against a customer account; without one the
          // payment would be recorded but never debited (or the overpayment would vanish)
          if (!customerId && (requestedCredit > 0 || (addOverpaymentToCredit && overpayment > 0))) {
            return NextResponse.json({ error: 'A customer is required to use or add store credit' }, { status: 400 })
          }

          // If using customer credit balance, verify customer has enough balance (RLS scopes)
          if (creditUsed > 0 && customerId) {
            const customer = await db.query.customers.findFirst({
              where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)),
            })
            if (!customer || compareMoney(customer.balance, creditUsed, currency) < 0) {
              return NextResponse.json({ error: 'Insufficient customer credit balance' }, { status: 400 })
            }
          }

          // Station 3.4 (gift card funding): the money of a NEW gift card is
          // money the company receives now, and only a tender that brings money
          // in may fund it: cash, card, KNET and bank transfer. A sale put on
          // the account of the customer, the store credit of the customer and
          // the balance of a gift card may settle the REST of the invoice, and
          // never the gift card itself: the liability the sale creates would
          // have no money behind it.
          //
          // The check runs HERE, before the transaction of the sale opens, so a
          // refused sale writes nothing at all (an answer returned from inside
          // the transaction commits what was written before it).
          if (!isReturn) {
            const giftCardItemIdsOfRequest = new Set(
              tenantItems.filter((item) => item.isGiftCard).map((item) => item.id),
            )
            const giftCardAmountText = sumMoney(
              expandedCartItems
                .filter((line) => giftCardItemIdsOfRequest.has(line.itemId))
                .map((line) => moneyText(line.total, currency)),
              currency,
            )
            if (compareMoney(giftCardAmountText, '0', currency) > 0) {
              const methodKeyOf = (method: string) => method.trim().toLowerCase()
              const giftCardTenderText = tenderPlan
                ? sumMoney(
                    tenderPlan.tenders
                      .filter((tender) => methodKeyOf(tender.method) === 'gift_card')
                      .map((tender) => moneyText(tender.amount, currency)),
                    currency,
                  )
                : methodKeyOf(effectivePaymentMethod) === 'gift_card'
                  ? moneyText(cashCardAmount, currency)
                  : roundMoney('0', currency)
              // What the invoice still owes once the sources that bring no
              // money in are taken off the part that is NOT a gift card. When
              // it is negative, one of them would fund the new gift card. The
              // deposit of an appointment is already held as the liability of
              // the customer, so it is one of those sources too: after the
              // face value of the new gift card, the real tender must still
              // cover the retained excess credited to the customer.
              const fundedWithoutMoney = subMoney(
                subMoney(
                  subMoney(
                    subMoney(moneyText(totalAmount, currency), giftCardAmountText, currency),
                    moneyText(creditUsed, currency),
                    currency,
                  ),
                  moneyText(appliedDeposit, currency),
                  currency,
                ),
                addMoney(moneyText(onAccountTotalText, currency), giftCardTenderText, currency),
                currency,
              )
              if (compareMoney(fundedWithoutMoney, '0', currency) < 0) {
                return NextResponse.json(
                  {
                    error: 'A new gift card can only be paid with cash, card, KNET or bank transfer.',
                    code: 'GIFT_CARD_TENDER_IS_LIABILITY',
                  },
                  { status: 400 },
                )
              }
            }
          }

          // Resolve cost center from POS profile (GL account now resolved from Modes of Payment in auto-post)
          //
          // The cost center of the register of the shift is read through the
          // shared helper, so the drawer that settles the same bill posts on
          // the same cost center and the two never drift apart.
          const costCenterId = providedCostCenterId
            || await resolveSaleCostCenter({
              tx: db,
              tenantId: session.user.tenantId,
              shiftId: effectiveShiftId,
            })
            || null

          // Create sale and items in transaction (RLS scopes)
          type SalesTxResult =
            | { errorResponse: NextResponse }
            | {
                sale: typeof sales.$inferSelect & { generatedGiftCards: { cardNumber: string; balance: number }[] }
                refundAmount: number
                depositReturned: number
                originalSaleTotal: number
                affectedItemIds: string[]
              }
          const txResult: SalesTxResult = await db.transaction(async (tx): Promise<SalesTxResult> => {
            // Lock order (station 1.10, F5/F6/F7): work order / restaurant order /
            // original sale -> customer -> nextCounterNumber -> the insert of the sale
            // -> the delete of the hold -> the usage row. Every writer of a sale takes
            // the locks in this order, so two sales of the same tenant cannot deadlock.
            //
            // The hold this sale consumes is NOT deleted here: its deletion fires the
            // storage trigger, which locks the tenant_usage row. Deleting it here would
            // take tenant_usage before the counter, while an ordinary sale takes the
            // counter before tenant_usage. The hold is deleted after the sale was
            // written (see below), so both paths take counter -> tenant_usage.

            // K5: the work order is locked before the invoice number is taken, like the
            // invoice route does: a work order that is already invoiced or not ready
            // must not burn a number.
            if (workOrderId && !isReturn) {
              const [lockedWorkOrder] = await tx
                .select({
                  saleId: workOrders.saleId,
                  status: workOrders.status,
                  branchId: workOrders.branchId,
                })
                .from(workOrders)
                .where(and(
                  eq(workOrders.id, workOrderId),
                  eq(workOrders.tenantId, session.user.tenantId),
                ))
                .for('update')

              const invoiceable =
                lockedWorkOrder &&
                !lockedWorkOrder.saleId &&
                INVOICEABLE_WORK_ORDER_STATUSES.includes(lockedWorkOrder.status)

              if (!invoiceable) {
                return { errorResponse: NextResponse.json({ error: 'Work order already invoiced' }, { status: 409 }) }
              }

              // Station 1.8: the work order and this sale have to sit on the
              // same branch. The stamp is read under the lock of the work
              // order, so it cannot change between the decision and the
              // write.
              if ((lockedWorkOrder.branchId ?? null) !== (workOrderBranchId ?? null)) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The work order of this sale belongs to another branch.',
                      reason: 'BRANCH_MISMATCH',
                    },
                    { status: 409 }
                  )
                }
              }
            }

            // Station 0189: hold accounting_settings (FOR SHARE) and cost_centers (FOR KEY SHARE) before any tracked insert.
            await readCustomerAdvancesAccount(tx, session.user.tenantId)
            if (costCenterId) {
              await tx.select({ id: costCenters.id }).from(costCenters).where(and(eq(costCenters.tenantId, session.user.tenantId), eq(costCenters.id, costCenterId))).for('key share').limit(1)
            }

            // F3: the restaurant order is linked inside the sale transaction. The order is
            // locked, an order that is already invoiced is refused, and the sale id is written
            // back to the order in the same transaction. A lost answer can therefore neither
            // leave the order open nor create a second invoice for it.
            let linkedRestaurantOrderId: string | null = null
            if (restaurantOrderId) {
              const [lockedOrder] = await tx
                .select({
                  id: restaurantOrders.id,
                  saleId: restaurantOrders.saleId,
                  status: restaurantOrders.status,
                  branchId: restaurantOrders.branchId,
                })
                .from(restaurantOrders)
                .where(and(
                  eq(restaurantOrders.id, restaurantOrderId),
                  eq(restaurantOrders.tenantId, session.user.tenantId),
                ))
                .for('update')

              if (!lockedOrder) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 }) }
              }

              if (lockedOrder.saleId) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order already invoiced' }, { status: 409 }) }
              }

              // F4: only an order that can still be invoiced may be sold. A cancelled or
              // a terminal order is refused here, before any money is written.
              if (!INVOICEABLE_RESTAURANT_ORDER_STATUSES.includes(lockedOrder.status)) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order cannot be invoiced' }, { status: 409 }) }
              }

              // Station 1.8: the restaurant order and this sale have to sit on
              // the same branch, and the stamp of the order is read under its
              // lock.
              if ((lockedOrder.branchId ?? null) !== (orderBranchId ?? null)) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The restaurant order of this sale belongs to another branch.',
                      reason: 'BRANCH_MISMATCH',
                    },
                    { status: 409 }
                  )
                }
              }

              const [existingOrderSale] = await tx
                .select({ id: sales.id })
                .from(sales)
                .where(and(
                  eq(sales.tenantId, session.user.tenantId),
                  eq(sales.restaurantOrderId, restaurantOrderId),
                  ne(sales.status, 'void'),
                ))
                .limit(1)

              if (existingOrderSale && !part) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order already invoiced' }, { status: 409 }) }
              }

              // Station 0189: unsplit settleKitchen runs after counter, items, and stock locks below.
              linkedRestaurantOrderId = lockedOrder.id
            }

            // F6: the loyalty path locks the customer for update. When a sale can earn
            // points, that lock must be taken before the counter: two sales of the same
            // loyalty customer would otherwise take a key-share lock, wait for the
            // counter and deadlock when the first one upgrades the lock.
            // The program is read here, before the counter, and reused below.
            const activeLoyaltyProgram = customerId && !isReturn
              ? await tx.query.loyaltyPrograms.findFirst({
                  where: and(
                    eq(loyaltyPrograms.tenantId, session.user.tenantId),
                    eq(loyaltyPrograms.status, 'active'),
                  ),
                })
              : null

            // Lock order (station 1.10, F4/F6/F7): work order / restaurant order /
            // original sale -> customer -> nextCounterNumber -> the insert of the sale
            // -> the delete of the hold -> the usage row. Every writer of a sale takes
            // the locks in this order, so two sales of the same customer cannot deadlock.
            //
            // The customer row is locked before the counter: a cash return that waits for the
            // counter must not hold a key-share lock that a credit return waits for. The lock
            // is only as strong as the request needs: a request that changes the balance, the
            // credit or the loyalty of the customer locks the row for update, every other
            // request only locks it for key share (the foreign key of the sale needs that).
            const customerRowChanges =
              creditUsed > 0 ||
              appointment?.excess?.method === 'credit' ||
              (overpayment > 0 && addOverpaymentToCredit) ||
              (loyaltyPointsRedeemed ?? 0) > 0 ||
              // Earning loyalty points writes the row of the customer, so the lock must
              // be the strong one, and it must be taken before the counter (F6).
              !!activeLoyaltyProgram ||
              // R3: a sale that puts an amount on account reads the credit limit of
              // the customer and the debt of the customer under the lock of the row,
              // so the lock must be the strong one (owner decision A, 2026-12-14).
              createsReceivable ||
              (isReturn && !!customerId && (effectiveRefundMethod === 'credit' || !!returnAgainst))

            // R3: take the customer lock after any shift, branch-bill and source
            // document locks, and before gift-card, invoice-counter and ledger
            // locks. Payments and returns take the invoice before the customer.
            // Layaway create uses the customer FK, instalments only lock the
            // layaway, and completion/forfeit take the layaway before the customer.
            // Gift-card reload only locks the card. See the R3 plan lock table.
            const lockCustomerRow = async () => {
              if (!customerId) return undefined
              const [locked] = await tx
                .select({ id: customers.id, creditLimit: customers.creditLimit })
                .from(customers)
                .where(and(
                  eq(customers.id, customerId),
                  eq(customers.tenantId, session.user.tenantId),
                ))
                .for(customerRowChanges ? 'update' : 'key share')
              return locked
            }

            // F7: a return that is linked to an original sale locks that sale first and
            // the customer after it, exactly like the payment route (sale then customer)
            // and the void route do. Every other write locks the customer here.
            const customerLocksAfterOriginalSale = isReturn && !!returnAgainst
            if (!customerLocksAfterOriginalSale) {
              const lockedCustomerRow = await lockCustomerRow()

              // A manual return names its customer directly (there is no
              // invoice to take it from), so the customer row has to belong to
              // the company of the session. Without this check a foreign or
              // unknown uuid reached the insert of the sale and the GL with a
              // party that is not a customer of the company (GR-001).
              if (isManualReturn && customerId && !lockedCustomerRow) {
                return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
              }

              // R3 (owner decision A of 2026-12-14): the credit limit of a
              // customer that is set is a rule. A sale that puts an amount on the
              // account of the customer is refused when the money the customer
              // would owe after it is more than the limit of the customer.
              //
              // The check runs under the lock of the row of the customer, so two
              // sales of the same customer cannot both pass it: the second one
              // waits for the lock and then reads the debt the first one left.
              // A customer with no limit (NULL) is never refused.
              if (binding?.credit) {
                if (!customerId || !createsReceivable || !lockedCustomerRow ||
                    !await consumeReservation(tx as unknown as TenantDb, {
                      tenantId: session.user.tenantId, actorId: binding.reviewerId ?? userId,
                      credit: binding.credit, customerId, amount: onAccountTotalText, currency,
                    })) {
                  return { errorResponse: NextResponse.json({ error: 'CREDIT_MISMATCH', code: 'CREDIT_MISMATCH' }, { status: 409 }) }
                }
              } else if (customerId && createsReceivable && lockedCustomerRow) {
                if (!await creditCapacity(tx as unknown as TenantDb, {
                  tenantId: session.user.tenantId, customerId, currency, limit: lockedCustomerRow.creditLimit,
                  increase: onAccountTotalText, mode: 'sale',
                })) {
                  return {
                    errorResponse: catalogueErrorResponse(
                      request,
                      {
                        error: "This sale would exceed the customer's credit limit.",
                        code: 'CREDIT_LIMIT_EXCEEDED',
                      },
                      { status: 409, issue: { code: 'CREDIT_LIMIT_EXCEEDED' } },
                    ),
                  }
                }
              }

              // F3: the loyalty discount was priced from a read of the customer that was
              // taken before the lock. The points and the tier are checked again here, under
              // the lock of the row, so two sales of the same customer cannot both pass the
              // check: the second one waits for the lock and then sees the balance of the
              // first one. The answer is a 409 and the idempotency wrapper rolls the whole
              // write back.
              if (customerId && loyaltyPricedTier && loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                const [lockedCustomer] = await tx
                  .select({
                    id: customers.id,
                    loyaltyPoints: customers.loyaltyPoints,
                    loyaltyTier: customers.loyaltyTier,
                  })
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))

                if (!lockedCustomer) {
                  return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
                }
                if ((lockedCustomer.loyaltyPoints || 0) < loyaltyPointsRedeemed) {
                  return { errorResponse: NextResponse.json({ error: 'Insufficient loyalty points' }, { status: 409 }) }
                }
                if ((lockedCustomer.loyaltyTier || 'bronze') !== loyaltyPricedTier) {
                  return { errorResponse: NextResponse.json({ error: 'Loyalty tier changed. Please refresh and try again.' }, { status: 409 }) }
                }
              }
            }

            if (!isReturn && addOverpaymentToCredit && overpayment > 0) {
              const errorResponse = await requireOverpaymentAdvanceAccount(tx, session.user.tenantId)
              if (errorResponse) return { errorResponse }
            }

            let txSubtotal = finalSubtotal
            let txDiscount = finalDiscount
            let txTax = finalTax
            let txTotal = finalTotal
            let txTaxBreakdown: TaxBreakdownItem[] | null = storedBreakdown
            let txRefundAmountText = isReturn ? moneyText(refundAmount ?? 0, currency) : roundMoney('0', currency)
            let txCartItems: ExpandedCartItem[] = expandedCartItems
            let txOriginalSaleTotal = finalTotal

            let originalSaleBranchId: string | null = null
            let deliveryFeeReturnAgainst: string | undefined
            let refundedDeliveryFee: string | null = null
            let returnPart:typeof sales.$inferSelect|undefined
            const restored=new Map<string,Restored>()
            let partSources: (typeof saleItems.$inferSelect)[]=[]
            let originalSaleItems: (typeof saleItems.$inferSelect)[] = []
            let existingReturnItems: (typeof saleItems.$inferSelect)[] = []
            let structuredReturnPlan: StructuredSaleReturnPlan | null = null
            let originalSaleRestaurantOrderId: string | null = null
            let originalLoyaltySaleTotal = '0'
            let allOriginalLinesReturned = false
            let priorLoyaltyReturns: { id: string; total: string; subtotal?: string | null; discountAmount?: string | null;
              deliveryFeeCharged?: string | null; taxBreakdown?: unknown; serviceAmount?: string | null }[] = []
            // Station 5.2: the stored service evidence of the original invoice
            // and the service reversal of this return. The commercial
            // entitlement is settled before any historical GL lookup.
            let returnServiceEvidence: ReturnType<typeof originalServiceChargeEvidence> | null = null
            let returnServiceReversal = roundMoney('0', currency)
            let returnServiceEligibleReturned = roundMoney('0', currency)
            let returnServicePosting: Awaited<ReturnType<typeof resolveServiceChargeReturnPosting>> | null = null
            let originalInvoiceNo: string | null = null
            let returnHadServiceSnapshot = false
            // Station 4.11 (Carbon round 4, finding 1): the total of the returns
            // that were already posted against the sale. The share of a return
            // that goes back to the deposit is a share of the goods that came
            // back SO FAR, never a share of the goods of this return alone.
            let priorReturnedTotalText = '0'
            // Station 3.4 (loyalty returns): a sale that was paid partly with
            // points is refunded in the proportion of the GOODS that come back,
            // and not in the proportion of the money that was left once the
            // points were redeemed. The value of the goods of the original sale,
            // before the redemption, is the basis of both the money that is paid
            // back and the points that are restored; a return that returns one
            // item of three restores a third of the points and a third of the
            // money, and the other two items can still be returned later.
            let originalRedeemedPoints = 0
            let originalLineTotalText = '0'
            let returnedLineTotalText = '0'
            let loyaltyProportionApplies = false
            /**
             * Station 3.4 (loyalty returns): the points of a sale that was
             * paid partly with points are restored (and its earnings are
             * reversed) in the proportion of the GOODS that come back, for a
             * part of a split bill as well: the money of a part is already
             * settled by the split return, its points were not.
             */
            let loyaltyPointsProportionApplies = false
            /** The lines of the sale before the redemption: the basis of the points. */
            let loyaltyLineBaseText = '0'
            /** The lines that came back so far, this return included. */
            let loyaltyLineReturnedText = '0'
            // Station QA (fix round 1, item 4): the method of the original
            // sale. A return that pays nothing back keeps it.
            let originalSalePaymentMethod: string | null = null

            // Station 4.3: the performers of the original lines, by line. A
            // return line copies them, so the report of the staff sales
            // counts the return against the people who served the line.
            const performersByOriginalLine = new Map<string, PerformerShare[]>()
            // Station 3.4 (decision D3): the channels of the refund. They come
            // from the payment rows of the original sale. The cashier chooses
            // how the refund is spread over them and the server enforces it;
            let refundChannels: { method: string; amount: string }[] = []
  // Station 3.4 (decision D3): the tenders of the original sale that can still be refunded.
  let refundableTenders: RefundableTender[] = []
            // Station 3.4 (decision D4): the plan of the return, once the
            // amount of the return is known.
            let returnPlan: ReturnRefundPlan | null = null
            // The share of the return that the deposit of the appointment paid
            // for (station 4.11).
            let depositReturn: Awaited<ReturnType<typeof readDepositReturnShare>> | null = null
            // The share of the return that a deposit funded: it goes back to the
            // deposit, where it waits for the choice of the staff, so it never
            // follows the path of the return (station 4.11).
            let depositShareText = roundMoney('0', currency)
            // The total of the original sale: it says whether the sale was
            // paid in money or put on the account of the customer.
            let returnSaleTotalText = roundMoney('0', currency)

            let returnInstant: string | undefined
            let preparedReturn: Awaited<ReturnType<typeof prepareSalonReturnReversals>> | undefined

            // LOCK-RETURN-DEPOSIT (station 4.11): the deposit of the invoice
            // that is returned is taken in the order of
            // docs/pospay/LOCK_ORDER.md: the appointment/deposit key (slot 3)
            // BEFORE the invoice (slot 6) and the customer (slot 8). The payout
            // of a deposit takes the same key and then the row of the deposit,
            // so a return that held the customer and asked for the deposit at
            // the end of the transaction met it on the two rows in the opposite
            // order (40P01). The row of the deposit is locked here as well, so
            // the money of the deposit is read and written under its own lock.
            if (isReturn && returnAgainst) {
              const [depositHint] = await tx.select({ appointmentId: serviceDeposits.appointmentId })
                .from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, session.user.tenantId),
                  eq(serviceDeposits.saleId, returnAgainst)))
              if (depositHint) {
                try {
                  await lockAppointmentDeposit(tx as unknown as TenantDb, session.user.tenantId,
                    depositHint.appointmentId)
                } catch {
                  return { errorResponse: NextResponse.json(
                    { error: 'The deposit of the invoice changed. Please refresh and try again.',
                      code: 'DEPOSIT_CHANGED' }, { status: 409 }) }
                }
                await tx.select().from(serviceDeposits).where(and(
                  eq(serviceDeposits.tenantId, session.user.tenantId),
                  eq(serviceDeposits.saleId, returnAgainst))).for('update')
              }
            }

            if (isReturn && !returnAgainst) {
              // The manual return of the POS (owner decision): the cashier adds
              // the lines from the grid with a quantity and a price, without an
              // invoice to match. The server computes the amount of the return
              // from those lines and never from the totals or the refund amount
              // of the request: every line is a negative quantity at a positive
              // price, with no discount, no tax, no serial numbers and no
              // performers, and it never points at a line of a sale.
              const manualLines: ExpandedCartItem[] = expandedCartItems.map((line) => ({
                ...line,
                discount: 0,
                total: moneyNumber(
                  mulMoney(toAmountText(line.unitPrice), String(line.quantity), currency),
                  currency,
                ),
                taxRate: 0,
                taxAmount: 0,
                taxTemplateId: null,
                taxBreakdown: null,
                serialNumberIds: undefined,
                performers: undefined,
                originalSaleItemId: undefined,
              }))
              const manualTotalText = sumMoney(
                manualLines.map((line) => absMoney(moneyText(line.total, currency), currency)),
                currency,
              )
              if (compareMoney(manualTotalText, '0', currency) <= 0) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The total of a return must be more than zero',
                      code: 'RETURN_TOTAL_NOT_POSITIVE',
                    },
                    { status: 400 },
                  ),
                }
              }
              const zeroText = roundMoney('0', currency)
              const manualTender: RefundableTender = {
                method: effectiveRefundMethod,
                amount: manualTotalText,
                refunded: zeroText,
                refundable: manualTotalText,
              }
              txSubtotal = moneyNumber(manualTotalText, currency)
              txDiscount = 0
              txTax = 0
              txTotal = moneyNumber(manualTotalText, currency)
              txTaxBreakdown = null
              txRefundAmountText = manualTotalText
              txCartItems = manualLines
              txOriginalSaleTotal = moneyNumber(manualTotalText, currency)
              // A manual return has no invoice behind it: its own amount is the
              // whole of what the plan of the return answers, so a refund to the
              // credit of the customer takes the classic path and the whole
              // amount is credited to him.
              returnSaleTotalText = manualTotalText
              refundableTenders = [manualTender]
              refundChannels = [{ method: effectiveRefundMethod, amount: manualTotalText }]
              returnPlan = {
                tenders: [manualTender],
                refundableMoneyTotal: manualTotalText,
                moneyTotal: manualTotalText,
                nonMoneyTotal: zeroText,
                receivableTotal: zeroText,
                storeCreditTotal: zeroText,
              }
            }

            if (isReturn && returnAgainst) {
              // Station 1.9, K7: the origin of the return and the returns that are
              // already posted against it are read with the branch scope of the
              // transaction lifted. The money tables hide the rows of the other
              // branches, so a scoped person could neither read the invoice the
              // return answers nor the refunds that already reduce its cap. The
              // scope of the transaction is restored right after the read, also
              // when the read fails.
              const origin = await withScopeElevated(tx, async () => {
                // LOCK-RETURN-WO-FK: the return row carries the work order of the
                // invoice (the insert below writes `workOrderId`), so the foreign
                // key `sales_work_order_id_work_orders_id_fk` takes a FOR KEY SHARE
                // on that work order AT THE INSERT. The cancellation of a work order
                // locks the work order first and its invoice after it, so a return
                // that held the invoice and only then asked for the work order met
                // it on the two rows in the opposite order (40P01). The work order
                // is therefore locked here, BEFORE the invoice, in the order the
                // document lists (work_orders, then sales).
                //
                // The work order of the invoice is read WITHOUT a lock first: the
                // row that is locked is the row the invoice names, and the invoice
                // is locked right after it, so the answer of the read cannot have
                // moved under the write.
                const [originRow] = await tx
                  .select({ workOrderId: sales.workOrderId })
                  .from(sales)
                  .where(and(
                    eq(sales.id, returnAgainst),
                    eq(sales.tenantId, session.user.tenantId),
                  ))
                const originalWorkOrderId = originRow?.workOrderId ?? null
                // The row the insert will point at is the work order of the BODY
                // (`workOrderId`), so it is asked for as well when the body names
                // one the invoice does not carry: no foreign key of this insert
                // may ever wait for a row this transaction does not hold.
                const requestedWorkOrderIds = [...new Set(
                  [originalWorkOrderId, workOrderId ?? null].filter((value): value is string => !!value),
                )].sort()
                // FOR KEY SHARE is what the foreign key of the insert takes: it
                // conflicts with the FOR UPDATE of the cancellation, so the return
                // waits for the work order up front instead of holding the invoice
                // while it waits. The rows are locked in ONE statement, ordered by
                // identifier, so two returns never meet on them in another order.
                //
                // Review round 1, P1-b: the ids this statement RETURNS are the rows
                // this transaction holds, so they are kept and the refusal of a
                // work order the body names is decided on them. Carbon round 2 (P2):
                // the branch of each row is returned as well, so the rows a person
                // may not act in are told apart from the rows that are missing.
                const lockedWorkOrderRows = requestedWorkOrderIds.length > 0
                  ? await tx
                    .select({ id: workOrders.id, branchId: workOrders.branchId })
                    .from(workOrders)
                    .where(and(
                      eq(workOrders.tenantId, session.user.tenantId),
                      inArray(workOrders.id, requestedWorkOrderIds),
                    ))
                    .orderBy(asc(workOrders.id))
                    .for('key share')
                  : []

                // F7: the original sale is locked before the customer row, the same order
                // the payment route (sale then customer) and the void route use.
                const [lockedSale] = await tx
                  .select()
                  .from(sales)
                  .where(and(
                    eq(sales.id, returnAgainst),
                    eq(sales.tenantId, session.user.tenantId),
                  ))
                  .for('update')

                return {
                  sale: lockedSale,
                  originalWorkOrderId,
                  lockedWorkOrderRows,
                }
              })

              const originalSale = origin.sale

              // Station 1.9, K7: a return may be posted in another branch. The
              // scope of the person has to contain the branch of the original
              // sale AND the branch the return is posted in, and the 1.8 proof
              // has to hold for the origin: the actor is assigned to an active
              // register of the branch the invoice was sold in. The original
              // sale is locked above, so the branch it carries cannot change
              // between these checks and the write; all of them run before any
              // refund and before any stock change.
              //
              // The check on the origin runs BEFORE the answers about the
              // state of the invoice: those answers tell the reader that the
              // invoice exists and whether it is a return or a voided sale, so
              // they must not be given to a person who may not work in the
              // branch of that invoice (station 1.9, fix round 1, item 6).
              const branchScope = scopeOf(session)
              if (originalSale) {
                requireBranchAccess(branchScope, originalSale.branchId)
              }
              requireBranchAccess(branchScope, operationBranchId)

              // Carbon round 2 (P2): the rows the KEY SHARE statement returned are
              // the rows this transaction holds, and only the ones inside the
              // branch scope of the person are available to this request. The
              // statement still locks every row it names, so the order of the
              // locks does not change.
              const availableWorkOrderIds = origin.lockedWorkOrderRows
                .filter((row) => isRowInScope(branchScope, row))
                .map((row) => row.id)

              // The work order was locked for the row the unlocked read named. An
              // invoice that names another work order now is a concurrent change:
              // the return would insert a row that points at a work order this
              // transaction never locked, so it is refused instead. The branch
              // access is answered first (review round 1, P1-b): a person who may
              // not work in the branch of the invoice is told so before anything
              // about the state of that invoice.
              if (originalSale && (originalSale.workOrderId ?? null) !== origin.originalWorkOrderId) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'The original invoice changed. Please refresh and try again.' },
                    { status: 409 },
                  ),
                }
              }

              if (!originalSale) {
                return { errorResponse: NextResponse.json({ error: 'Original sale not found' }, { status: 400 }) }
              }
              originalSaleRestaurantOrderId = originalSale.restaurantOrderId ?? null
              if (originalSale.isReturn) {
                return { errorResponse: NextResponse.json({ error: 'A return cannot be made against another return' }, { status: 400 }) }
              }
              if (originalSale.status === 'void') {
                return { errorResponse: NextResponse.json({ error: 'Cannot process return against a voided sale' }, { status: 400 }) }
              }

              // Review round 1, P1-b: the rows the KEY SHARE statement returned
              // are the rows this transaction holds. A work order the body names
              // that is not among them (it belongs to another company, or it does
              // not exist) would be asked for by the foreign key of the insert at
              // the very end, while this transaction holds the invoice: the
              // refusal comes here, before the RTN counter and before the insert.
              // A work order that is not the one of the original invoice is
              // refused as well — the return answers that invoice, and the row it
              // would write would point at another work order. A body that names
              // no work order keeps the row it writes today (no work order).
              const bodyWorkOrderId = workOrderId ? workOrderId.toLowerCase() : null
              if (bodyWorkOrderId && !availableWorkOrderIds.includes(bodyWorkOrderId)) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'The work order of this return is not available to this request.' },
                    { status: 400 },
                  ),
                }
              }
              if (bodyWorkOrderId && (originalSale.workOrderId ?? null) !== bodyWorkOrderId) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'The work order of this return does not match the original invoice.' },
                    { status: 400 },
                  ),
                }
              }

              originalSaleBranchId = originalSale.branchId
              originalSalePaymentMethod = originalSale.paymentMethod

              if (originalSaleBranchId !== operationBranchId &&
                  !(await hasOriginRegisterAssignment(tx, session.user.tenantId, userId, originalSaleBranchId))) {
                throw new BranchScopeError(
                  'RETURN_ORIGIN_NOT_ASSIGNED',
                  'This return leaves the branch of the original sale, and you are not assigned to an active register of that branch.'
                )
              }
              // Station 4.5: the original is locked and both branches are authorized.
              returnInstant = await sampleOperationClock(tx)

              const existingReturns = await withScopeElevated(tx, () => tx
                .select({ id: sales.id, total: sales.total, subtotal: sales.subtotal, discountAmount: sales.discountAmount,
                  taxBreakdown: sales.taxBreakdown, deliveryFeeCharged: sales.deliveryFeeCharged,
                  serviceAmount: sales.serviceAmount })
                .from(sales)
                .where(and(
                  eq(sales.tenantId, session.user.tenantId),
                  eq(sales.returnAgainst, originalSale.id),
                  eq(sales.isReturn, true),
                  ne(sales.status, 'void'),
                )))
              originalLoyaltySaleTotal = originalSale.total
              priorLoyaltyReturns = existingReturns
              priorReturnedTotalText = fromMinor(
                sumPriorReturnedTotals(existingReturns.map(row => row.total), currency), currency)

              // The points the original sale redeemed. A sale that redeemed
              // none keeps every rule of the return it had before.
              const originalRedeemRows = await tx
                .select({ points: loyaltyTransactions.points })
                .from(loyaltyTransactions)
                .where(and(
                  eq(loyaltyTransactions.tenantId, session.user.tenantId),
                  eq(loyaltyTransactions.saleId, originalSale.id),
                  eq(loyaltyTransactions.type, 'redeem'),
                ))
              originalRedeemedPoints = originalRedeemRows.reduce((sum, row) => sum - row.points, 0)
              originalLineTotalText = lineTotalOf(originalSale, currency)

              // Station QA (fix round 1, item 2): the serial numbers that the
              // returns that were already posted took back. A serial that one
              // of them took cannot be returned again: the customer keeps one
              // unit, and the second return would put a unit that was never
              // sold back into the stock. The check runs here, inside the lock
              // of the original sale, so two returns that race for the same
              // serial cannot both pass it.
              const returnedSerialIds = new Set<string>()
              // The returns of the original sale were read above under the
              // lifted scope; their lines are read by their ids, the way the
              // amount of the return reads them, so no second lift is needed.
              const priorReturnIds = existingReturns.map((r) => r.id)
              const returnedSerialRows = priorReturnIds.length > 0
                ? await tx
                  .select({ serialNumberIds: saleItems.serialNumberIds })
                  .from(saleItems)
                  .where(and(
                    eq(saleItems.tenantId, session.user.tenantId),
                    inArray(saleItems.saleId, priorReturnIds),
                  ))
                : []
              for (const row of returnedSerialRows) {
                for (const serialId of (row.serialNumberIds as string[] | null) ?? []) {
                  returnedSerialIds.add(serialId)
                }
              }

              if (returnedSerialIds.size > 0) {
                const repeatedSerialId = cartItems
                  .flatMap((cartItem) => cartItem.serialNumberIds ?? [])
                  .find((serialId) => returnedSerialIds.has(serialId))
                if (repeatedSerialId) {
                  return {
                    errorResponse: NextResponse.json(
                      {
                        error: 'This serial number was already returned on an earlier return of this invoice.',
                        code: 'RETURN_SERIAL_ALREADY_RETURNED',
                      },
                      { status: 400 },
                    ),
                  }
                }
              }

              // Prevent crediting or reversing loyalty on a different or missing customer than the original sale.
              if (originalSale.customerId && originalSale.customerId !== customerId) {
                return { errorResponse: NextResponse.json({ error: 'The return must use the customer of the original sale' }, { status: 400 }) }
              }

              // F7: the customer row is locked after the original sale and before the
              // counter, so the locks of this route and of the payment route do not
              // contradict each other.
              const lockedReturnCustomer = await lockCustomerRow()
              if (customerId && !lockedReturnCustomer) {
                return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
              }

              if (effectiveRefundMethod === 'credit' && customerId) {
                // The customer row is already locked before the counter, a plain read is enough.
                const [refundCustomer] = await tx
                  .select({ id: customers.id })
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                if (!refundCustomer) {
                  return { errorResponse: NextResponse.json({ error: 'Customer not found' }, { status: 400 }) }
                }
              }

              originalSaleItems = await tx
                .select()
                .from(saleItems)
                .where(and(
                  eq(saleItems.saleId, returnAgainst),
                  eq(saleItems.tenantId, session.user.tenantId),
                ))
                .orderBy(asc(saleItems.restaurantOrderItemId), asc(saleItems.id))

              // Station 5.2: the stored service evidence of the original
              // invoice is read from its single service_charge line. The
              // commercial entitlement of a return depends on it and never on
              // the current policy, the current rate or a historical GL posting.
              originalInvoiceNo = originalSale.invoiceNo
              returnHadServiceSnapshot = originalSale.serviceAmount !== null ||
                originalSale.serviceRateBps !== null || originalSale.servicePolicyRevision !== null ||
                originalSale.serviceBase !== null
              const serviceEvidence = originalServiceChargeEvidence({
                originalSale: {
                  servicePolicyRevision: originalSale.servicePolicyRevision,
                  serviceRateBps: originalSale.serviceRateBps,
                  serviceBase: originalSale.serviceBase,
                  serviceAmount: originalSale.serviceAmount,
                  serviceRemovalId: originalSale.serviceRemovalId,
                },
                originalLines: originalSaleItems,
                currency,
              })
              returnServiceEvidence = serviceEvidence
              const submittedService = parsed.data.serviceAmount !== undefined
                ? absMoney(parsed.data.serviceAmount, currency)
                : null
              if (submittedService !== null && compareMoney(submittedService, '0', currency) > 0 &&
                  !serviceEvidence.hasPositiveService) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'Service charge not allowed', code: 'SERVICE_CHARGE_INELIGIBLE' },
                    { status: 400 },
                  ),
                }
              }
              const priorServiceReversalsText = sumPriorServiceReversals(existingReturns, currency)
              const remainingServiceRaw = subMoney(serviceEvidence.originalService, priorServiceReversalsText, currency)
              const remainingServiceText = compareMoney(remainingServiceRaw, '0', currency) > 0
                ? remainingServiceRaw
                : roundMoney('0', currency)
              // AC-031/AC-085: an excess service refund is refused with its
              // own code before the fully-returned refusal of the amount.
              if (submittedService !== null && compareMoney(submittedService, '0', currency) > 0 &&
                  compareMoney(submittedService, remainingServiceText, currency) > 0) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'Requested service reversal exceeds remaining entitlement', code: 'SERVICE_CHARGE_REFUND_EXCEEDED' },
                    { status: 409 },
                  ),
                }
              }

              // Station 4.3: the gift cards of the original sale. The block on
              // a gift card applies to the line the return comes from, not only
              // to the item the request names: a request may name a service and
              // point at the line of a gift card.
              // SAL-P06-GIFT: the persisted issuance evidence of the original
              // sale protects its gift-card lines even when the catalogue item
              // is later reclassified. The current catalogue classification is
              // still combined with it for historical sales issued before the
              // gift-card rows existed.
              const originalGiftEvidence = await resolveIssuedGiftEvidence(
                tx as unknown as TenantDb,
                session.user.tenantId,
                originalSale.id,
                originalSaleItems,
                currency,
              )
              const originalGiftCardItemIds = new Set(originalGiftEvidence.itemIds)

              // Station 4.3 keeps its precedence over station 4.5: the refusal
              // of a gift card is answered before the source-link validation of
              // the salon ledger runs. A return line that points at the line of
              // a gift card is refused as a gift card, whatever the catalog item
              // of the request says about the line it comes from.
              if (originalGiftCardItemIds.size > 0 || originalGiftEvidence.lineIds.size > 0) {
                for (const cartItem of cartItems) {
                  const sourceLine = cartItem.originalSaleItemId
                    ? originalSaleItems.find((line) => line.id === cartItem.originalSaleItemId)
                    : undefined
                  const blockedItemId = sourceLine ? sourceLine.itemId : cartItem.itemId
                  const blockedLine = sourceLine
                    ? originalGiftEvidence.lineIds.has(sourceLine.id)
                    : false
                  if (blockedLine || (blockedItemId && originalGiftCardItemIds.has(blockedItemId))) {
                    return {
                      errorResponse: NextResponse.json({
                        error: `Gift card item "${cartItem.name}" cannot be returned`,
                        code: 'GIFT_CARD_NOT_RETURNABLE',
                      }, { status: 400 }),
                    }
                  }
                }
              }

              if(originalSale.restaurantBillPartId){
                returnPart=originalSale
                partSources=originalSaleItems
                if(cartItems.some(c=>!originalSaleItems.some(i=>i.id===c.originalSaleItemId && i.itemId===c.itemId))){
                  return {errorResponse:NextResponse.json({error:'SPLIT_RETURN_SOURCE'},{status:400})}
                }
              }
              const coveredSource = isSalonReversalSource(originalSale)
              if (coveredSource) validateSalonReturnLinks(originalSaleItems, cartItems)

              // Station 4.3: the performers of the original lines. A return
              // line copies the performers of the exact line it comes from,
              // so the staff report and the future commission see the same
              // people on the sale and on its return.
              const originalSaleItemIds = originalSaleItems.map((si) => si.id)
              const originalPerformers = originalSaleItemIds.length > 0
                ? await tx
                    .select({
                      saleItemId: saleItemPerformers.saleItemId,
                      userId: saleItemPerformers.userId,
                      shareBps: saleItemPerformers.shareBps,
                    })
                    .from(saleItemPerformers)
                    .where(and(
                      eq(saleItemPerformers.tenantId, session.user.tenantId),
                      inArray(saleItemPerformers.saleItemId, originalSaleItemIds),
                    ))
                : []
              for (const row of originalPerformers) {
                const list = performersByOriginalLine.get(row.saleItemId) ?? []
                list.push({ userId: row.userId, shareBps: row.shareBps })
                performersByOriginalLine.set(row.saleItemId, list)
              }

              const existingReturnIds = existingReturns.map((r) => r.id)
              existingReturnItems = existingReturnIds.length > 0
                ? await tx.select().from(saleItems).where(and(
                    eq(saleItems.tenantId, session.user.tenantId),
                    inArray(saleItems.saleId, existingReturnIds),
                  ))
                : []
              if (coveredSource) {
                try {
                  validateSalonReturnLinks(originalSaleItems, existingReturnItems)
                } catch {
                  throw new SalonReversalError('SALON_HISTORY_INCONSISTENT', 'A prior return does not identify its original invoice line')
                }
              }

              // Station 3.4 (decision D3): the payment rows of the original
              // sale, read under its lock and with the scope of the branch
              // lifted: the money tables hide the rows of another branch.
              // Station 3.4 (decision D4): what a return of the original sale
              // gives back. One definition decides it: the payment rows of
              // the sale, the change that came out of the cash, the refunds
              // that were already made against it and what the customer
              // still owes on the sale. The screen of the sale reads the same
              // basis and runs the same function on it.
              //
              // Every read of this block may live in another branch, so they
              // all run with the scope of the transaction lifted: the scope
              // is restored right after the read, also when the read fails.
              const { originalRows, refundBasis, tendersUnverified } = await withScopeElevated(tx, async () => {
                // The payment rows of the original sale, read under its lock:
                // the money tables hide the rows of another branch.
                const originalPaymentRows = await tx.select({
                  id: payments.id,
                  method: payments.method,
                  amount: payments.amount,
                  // Station 3.4, fix round 7: the part of the receipt that
                  // settled the invoice. The rest of it is the change the
                  // cashier gave back or the money that was credited to the
                  // customer, and it is never paid back in money.
                  appliedAmount: payments.appliedAmount,
                  voidedAt: payments.voidedAt,
                  createdAt: payments.createdAt,
                  // The marker of the summary of a layaway and the receiver
                  // of the row: the row of the system carries no receiver, a
                  // receipt of a cashier carries one (R06, R08).
                  reference: payments.reference,
                  receivedBy: payments.receivedBy,
                })
                  .from(payments)
                  .where(and(
                    eq(payments.saleId, returnAgainst),
                    eq(payments.tenantId, session.user.tenantId),
                  ))
                  // The tenders of the sale in one order, the same the sale
                  // screen shows: the moment they were made, the order of the
                  // tender inside the sale, then their id.
                  .orderBy(...paymentRowsInTenderOrder)

                // The overpayment that was credited to the credit of the
                // customer is not money of the drawer: the change of the
                // original sale is what the tenders hold above the total.
                const overpaymentRows = await tx
                  .select({ amount: customerCreditTransactions.amount })
                  .from(customerCreditTransactions)
                  .where(and(
                    eq(customerCreditTransactions.tenantId, session.user.tenantId),
                    eq(customerCreditTransactions.referenceType, 'sale'),
                    eq(customerCreditTransactions.referenceId, returnAgainst),
                    eq(customerCreditTransactions.type, 'overpayment'),
                  ))

                // The refunds that were already made against the original
                // sale: what they took off every method is not refundable any
                // more.
                const earlierRefundRows = await tx
                  .select({ method: refunds.method, amount: refunds.amount })
                  .from(refunds)
                  .innerJoin(
                    sales,
                    and(eq(sales.id, refunds.saleId), eq(sales.tenantId, session.user.tenantId)),
                  )
                  .where(and(
                    eq(refunds.tenantId, session.user.tenantId),
                    eq(refunds.originalSaleId, returnAgainst),
                    // A return that was voided is not a refund of the sale any
                    // more: the money it took is not taken.
                    ne(sales.status, 'void'),
                  ))
                  // The refunds are read in the order they were made: a
                  // refund that went to the store credit of the customer
                  // takes the money of the tenders of the sale in that
                  // order (station 3.4, decision D4).
                  .orderBy(asc(refunds.createdAt), asc(refunds.id))

                // What the customer still owes on the sale: its receivable.
                // A sale that is settled owes nothing, and the rest of the
                // return then goes to the store credit of the customer.
                const allocations = await readSalePaymentAllocations(
                  // Station 1.9c.ii (R-B2): the mode is named. This read
                  // runs with the branch scope of the transaction lifted,
                  // so the money of the original sale is read from every
                  // branch on purpose (station 3.4, decision D4).
                  { elevated: true },
                  COMPANY_SCOPE,
                  tx,
                  session.user.tenantId,
                  returnAgainst,
                  currency,
                )

                const creditedOverpayment = sumMoney(
                  overpaymentRows.map((row) => moneyText(row.amount, currency)),
                  currency,
                )

                // Station 3.4 (decision D4, fix round 6): the tenders of
                // the sale that carry money, in the order the cashier gave
                // them in. A sale that was paid without a tender list carries
                // no payment row at all: its money is read from the header of
                // the sale, exactly the way the engine of the shift reads it.
                // The plan of the return and the consumption of the refunds
                // that were already made run the same function, so the two
                // paths read the very same tenders.
                // The payment rows of the original sale, as they are. The
                // plan of the return turns them into the tenders of the sale
                // itself, and it does it once: the rows that are already
                // transformed would carry the money of the legacy header a
                // second time.
                // The tenders of the original sale, with the summary of a
                // layaway replaced by the instalments it stands for (R06,
                // R08).
                //
                // The summary is not a tender: the money of the layaway came
                // in through its instalments, and the completion took no
                // money at all. A return may therefore only pay back the
                // tenders that really brought the money in, and a summary
                // that cannot be proven pays nothing back at all: the return
                // goes to the store credit of the customer.
                const layawaySubstitution = await substituteLayawayTenders(
                  tx,
                  session.user.tenantId,
                  {
                    id: originalSale.id,
                    customerId: originalSale.customerId,
                    total: moneyText(originalSale.total, currency),
                  },
                  originalPaymentRows.map((row) => ({
                    method: row.method,
                    amount: moneyText(row.amount, currency),
                    appliedAmount:
                      row.appliedAmount === null || row.appliedAmount === undefined
                        ? null
                        : moneyText(row.appliedAmount, currency),
                    voidedAt: row.voidedAt,
                    reference: row.reference,
                    receivedBy: row.receivedBy,
                  })),
                  currency,
                )

                const originalRows = layawaySubstitution.rows
                const refundRows = saleRefundRows({
                  rows: originalRows,
                  // A summary that could not be proven is not a tender, and
                  // the header of the sale may not stand in for it either.
                  headerPaymentMethod: layawaySubstitution.unverified
                    ? undefined
                    : (originalSale.paymentMethod ?? undefined),
                  headerPaidAmount: layawaySubstitution.unverified
                    ? undefined
                    : subMoney(originalSale.paidAmount, allocations.appointmentAdvance ?? '0', currency),
                  // The money of the sale that was paid before the tenders
                  // existed: it is a tender of the sale like any other, and a
                  // return may pay it back (station 3.4, fix round 7).
                  legacyHeaderAmount: allocations.legacyHeaderPaid,
                  currency,
                })

                const channels = computeTenderChannels({
                  rows: refundRows,
                  saleTotal: moneyText(originalSale.total, currency),
                  creditedOverpayment,
                  currency,
                })

                // The money of the tenders of the sale that was already given
                // back: a refund that was paid back in money takes the money
                // of the tender it was paid on, and a refund that went to the
                // store credit of the customer takes the money of the tenders
                // of the sale, in the order they were paid. That money is
                // never paid back in money a second time.
                const refundedByMethod = channels.ok
                  ? computeRefundedByMethod({
                      channels: channels.channels,
                      refunds: earlierRefundRows.map((row) => ({
                        method: row.method,
                        amount: moneyText(row.amount, currency),
                      })),
                      currency,
                    })
                  : []

                return {
                  originalRows,
                  refundRows,
                  // The tenders of the sale could not be proven: no money is
                  // paid back on it, the return goes to the store credit of
                  // the customer.
                  tendersUnverified: layawaySubstitution.unverified,
                  refundBasis: {
                    creditedOverpayment,
                    refundedByMethod,
                    // The money of the sale that was paid before the
                    // tenders existed: it is a tender of the sale.
                    legacyHeaderPaid: allocations.legacyHeaderPaid,
                    // The money of the deposit of an appointment that settled
                    // the sale: it is never a tender of the sale.
                    appointmentAdvance: allocations.appointmentAdvance ?? '0',
                    receivableOutstanding: saleOutstanding(
                      moneyText(originalSale.total, currency),
                      allocations,
                      currency,
                    ).outstanding,
                  },
                }
              })

              // The tenders of the original sale could not be proven: the
              // money of a layaway comes in through its instalments, and a
              // reader that cannot prove them knows nothing about the money
              // of the invoice. No money is paid back on such an invoice, and
              // the return is refused here, BEFORE anything is written (fix
              // round 3, P1-c).
              if (tendersUnverified) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The tenders of the original sale cannot be proven, so the return is refused.',
                      code: 'SALE_TENDERS_UNVERIFIED',
                    },
                    { status: 400 },
                  ),
                }
              }

              const basis = {
                // Station 3.4 (decision D4, fix round 6): the rows the plan of
                // the return reads are the very same rows the consumption of
                // the refunds that were already made read.
                // The rows the plan of the return reads are the payment
                // rows of the original sale: the plan turns them into the
                // tenders of the sale itself, once.
                rows: originalRows,
                saleTotal: moneyText(originalSale.total, currency),
                creditedOverpayment: refundBasis.creditedOverpayment,
                refundedByMethod: refundBasis.refundedByMethod,
                receivableOutstanding: refundBasis.receivableOutstanding,
                // A sale that was paid without a tender list can carry no
                // payment row: the engine of the shift reads the money of
                // such a sale from the header of the sale. A layaway whose
                // tenders could not be proven is the other way round: the
                // header may NOT stand in for the instalments it cannot name.
                headerPaymentMethod: tendersUnverified
                  ? undefined
                  : (originalSale.paymentMethod ?? undefined),
                // The money of the deposit of an appointment is never a tender
                // of the sale: it is paid back to the customer advance, never
                // out of the drawer of the till.
                headerPaidAmount: tendersUnverified
                  ? undefined
                  : subMoney(originalSale.paidAmount, refundBasis.appointmentAdvance, currency),
                // The money of the sale that was paid before the tenders
                // existed.
                legacyHeaderAmount: refundBasis.legacyHeaderPaid,
              }

              // The total of the original sale: it says whether the sale was
              // paid in money or put on the account of the customer.
              returnSaleTotalText = basis.saleTotal

              // The plan of the return with an amount of zero: it checks
              // that the rows of the sale add up and it holds the tenders
              // that can still be refunded. The plan with the amount of the
              // return is computed below, when the amount is known.
              const refundable = computeReturnRefundPlan({
                ...basis,
                returnTotal: roundMoney('0', currency),
                currency,
              })

              if (!refundable.ok) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The payments of the original sale do not add up',
                      code: 'SALE_PAYMENTS_INCONSISTENT',
                    },
                    { status: 400 },
                  ),
                }
              }

              // The channels of the tenders that can still be refunded: the
              // proportional split of the refund is spread over them.
              refundableTenders = refundable.plan.tenders
              refundChannels = refundable.plan.tenders.map((tender) => ({
                method: tender.method,
                amount: tender.refundable,
              }))

              // Station 3.4 (decision D4): the amount of the return is the
              // amount the server computes: the discount of the invoice and
              // the tax of the lines are prorated over the quantity that is
              // returned, and the last return settles the balance that is
              // left of the original sale. The screen of the return runs the
              // same function over the same data, so the two never disagree.
              if(!returnPart&&cartItems.some(l=>l.quantityShare))refuse('SPLIT_RETURN_SOURCE')
              // Station 3.4 (loyalty returns): when the original sale was paid
              // partly with points, the cap of the return and the check of a
              // fully returned sale run on the GOODS of the sale. Without it a
              // return of one item of three would take the whole of the money
              // that was left after the redemption, and no later return would
              // be possible.
              const loyaltyBasis = loyaltyReturnBasis({
                redeemedPoints: originalRedeemedPoints,
                originalSubtotal: originalSale.subtotal,
                originalDiscount: originalSale.discountAmount,
                originalTaxBreakdown: originalSale.taxBreakdown,
                originalTotal: originalSale.total,
                originalTip: originalSale.tipAmount,
                // The delivery fee is read on BOTH sides of the proportion: it
                // is part of the base of the sale and it comes back only with
                // the return that takes the last line, the way the ordinary
                // return gives it back.
                originalDeliveryFee: includedDeliveryFee(originalSale),
                // Station 5.2: the stored service of the original invoice is
                // read on both sides of the proportion of the points.
                originalService: serviceEvidence.hasPositiveService ? serviceEvidence.originalService : null,
                currency,
              })
              // The points of the sale are restored (and the points it earned
              // are reversed) in the proportion of the goods that come back,
              // for a part of a split bill as well.
              loyaltyPointsProportionApplies = loyaltyBasis.applies
              // The money of a part of a split bill is settled by the split
              // return, which already takes the loyalty redemption of the part
              // off what it gives back: the proportion of the goods below runs
              // on an ordinary sale only.
              loyaltyProportionApplies = loyaltyBasis.applies && !returnPart
              // Station 6.1 (018 FR-050–053): a linked return whose original
              // line carries a published unit snapshot runs in physical base
              // units. The selected unit of every structured line is resolved
              // under the lock of the original sale, the physical quantity is
              // allocated against the prior accepted returns and the original
              // line, and the historical components of the line are allocated
              // to this return. A return with no structured original line
              // keeps the commercial computation below.
              // A sale that is already fully returned keeps its own refusal
              // (SALE_FULLY_RETURNED) ahead of any line allocation.
              const guardOriginalTotal = absMoney(loyaltyProportionApplies
                ? originalLineTotalText
                : moneyText(originalSale.total, currency), currency)
              const guardPriorTotal = sumMoney(existingReturns.map((returned) => absMoney(
                loyaltyProportionApplies ? lineTotalOf(returned, currency) : moneyText(returned.total, currency),
                currency,
              )), currency)
              const saleAlreadyFullyReturned = compareMoney(
                guardOriginalTotal, roundMoney('0', currency), currency,
              ) > 0 && compareMoney(guardPriorTotal, guardOriginalTotal, currency) >= 0
              if (!returnPart && !saleAlreadyFullyReturned) {
                structuredReturnPlan = await planStructuredSaleReturn({
                  db: tx as unknown as TenantDb,
                  tenantId: session.user.tenantId,
                  currency,
                  originalSale: originalSale,
                  originalLines: originalSaleItems,
                  priorReturns: existingReturns,
                  priorReturnLines: existingReturnItems,
                  giftItemIds: originalGiftCardItemIds,
                  giftLineIds: originalGiftEvidence.lineIds,
                  discountPolicy: (
                    originalSale.restaurantOrderId !== null ||
                    originalSale.restaurantBillPartId !== null ||
                    originalSaleItems.some((line) => line.restaurantOrderItemId !== null)
                  ) ? 'restaurant' : 'retail',
                  uomEvidence,
                  cartItems: cartItems.map((requestLine, cartIndex) => ({ cartIndex, requestLine })),
                })
              }
              const returnCartLines = structuredReturnPlan
                ? cartItems.map((requestLine, cartIndex) => {
                    const planLine = structuredReturnPlan!.byCartIndex.get(cartIndex)
                    return planLine
                      ? {
                          itemId: requestLine.itemId,
                          name: requestLine.name,
                          unitPrice: requestLine.unitPrice,
                          quantity: requestLine.quantity,
                          serialNumberIds: requestLine.serialNumberIds,
                          originalSaleItemId: requestLine.originalSaleItemId,
                          baseQuantity: structuredReturnPlan!.baseQuantityByCartIndex.get(cartIndex),
                        }
                      : requestLine
                  })
                : cartItems
              const computedReturn = returnPart ? computeSplitReturn(returnPart,originalSaleItems,existingReturnItems,
                existingReturns,returnCartLines,await tx.select().from(restaurantBillPartLines).where(and(
                  eq(restaurantBillPartLines.tenantId,session.user.tenantId),eq(restaurantBillPartLines.branchId,returnPart.branchId),
                  eq(restaurantBillPartLines.orderId,returnPart.restaurantOrderId!),eq(restaurantBillPartLines.partId,returnPart.restaurantBillPartId!)
                )),performersByOriginalLine,currency,restored) : computeReturnAmount({
                originalTotal: loyaltyProportionApplies
                  ? originalLineTotalText
                  : moneyText(originalSale.total, currency),
                originalSubtotal: moneyText(originalSale.subtotal, currency),
                originalDiscount: moneyText(originalSale.discountAmount || '0', currency),
                originalLines: originalSaleItems,
                exactSourceLinks: coveredSource || !!returnPart,
                existingReturns: existingReturns.map((returned) => ({
                  total: loyaltyProportionApplies
                    ? lineTotalOf(returned, currency)
                    : moneyText(returned.total, currency),
                  discountAmount: returned.discountAmount
                    ? moneyText(returned.discountAmount, currency)
                    : null,
                })),
                existingReturnLines: existingReturnItems,
                cartLines: returnCartLines,
                costPriceOf: (itemId) =>
                  tenantItems.find((item) => item.id === itemId)?.costPrice ?? 0,
                // Station 4.3: the people of the original lines and the gift
                // cards of the original sale. The function of the return copies
                // the people of the line the request names and refuses a gift
                // card line.
                performersOf: (saleItemId) => performersByOriginalLine.get(saleItemId) ?? [],
                giftCardItemIds: originalGiftCardItemIds,
                giftCardLineIds: originalGiftEvidence.lineIds,
                discountPolicy: (
                  originalSale.restaurantOrderId !== null ||
                  originalSale.restaurantBillPartId !== null ||
                  originalSaleItems.some((line) => line.restaurantOrderItemId !== null)
                ) ? 'restaurant' : 'retail',
                currency,
              })

              if (!computedReturn.ok) {
                return {
                  errorResponse: NextResponse.json(
                    { error: computedReturn.error.message, code: computedReturn.error.code },
                    { status: 400 },
                  ),
                }
              }

              // Station 6.1 (018 FR-053.AC-4): a v1 return that submits the
              // refund total it expects is checked against the entitlement the
              // server calculated from the original line's stored evidence. The
              // submitted amount never decides the refund.
              if (isReturn && uomEvidence && uomEvidence.refundAmount !== undefined
                  && !loyaltyProportionApplies && !serviceEvidence.hasPositiveService) {
                let submittedRefundMinor: bigint
                try {
                  submittedRefundMinor = minorFromAmount(absMoney(uomEvidence.refundAmount, currency), currency)
                } catch {
                  throw uomError('UOM_TOTAL_MISMATCH')
                }
                if (submittedRefundMinor !== minorFromAmount(computedReturn.amount.total, currency)) {
                  throw uomError('UOM_TOTAL_MISMATCH')
                }
              }

              // Station 5.2 (D4): the commercial service entitlement of the
              // return comes from the stored service line of the original
              // invoice. It is settled before any historical GL lookup: a
              // missing original posting never refuses the return.
              let serviceReversalText = roundMoney('0', currency)
              let serviceEligibleReturnedText = roundMoney('0', currency)
              const splitService = splitReturnService(computedReturn)
              if (returnPart && splitService) {
                serviceReversalText = splitService.serviceReversal
                serviceEligibleReturnedText = splitService.serviceEligibleReturned
              } else if (serviceEvidence.hasPositiveService) {
                const entitlement = serviceChargeEntitlementForReturn({
                  evidence: serviceEvidence,
                  // Station 6.1: a structured return measures the goods in
                  // physical base units, so the original and prior lines are
                  // read in the same space, the way the preview reads them.
                  originalLines: structuredReturnPlan
                    ? originalSaleItems.map((line) => line.lineKind === 'service_charge'
                      ? line
                      : { ...line, quantity: line.baseQuantity ?? line.quantity })
                    : originalSaleItems,
                  priorReturnLines: structuredReturnPlan
                    ? existingReturnItems.map((line) => line.lineKind === 'service_charge'
                      ? line
                      : { ...line, quantity: line.baseQuantity ?? line.quantity })
                    : existingReturnItems,
                  currentReturnLines: computedReturn.amount.lines.map((line) => line.expanded),
                  priorReversals: priorServiceReversalsText,
                  currency,
                })
                serviceReversalText = entitlement.currentReversal
                serviceEligibleReturnedText = entitlement.eligibleReturnedAfter
              }
              returnServiceReversal = serviceReversalText
              returnServiceEligibleReturned = serviceEligibleReturnedText
              if (submittedService !== null) {
                if (compareMoney(submittedService, serviceReversalText, currency) > 0) {
                  return {
                    errorResponse: NextResponse.json(
                      { error: 'Requested service reversal exceeds remaining entitlement', code: 'SERVICE_CHARGE_REFUND_EXCEEDED' },
                      { status: 409 },
                    ),
                  }
                }
                if (compareMoney(submittedService, serviceReversalText, currency) < 0) {
                  return {
                    errorResponse: NextResponse.json(
                      { error: 'Service charge mismatch', code: 'SERVICE_CHARGE_MISMATCH' },
                      { status: 409 },
                    ),
                  }
                }
              }
              if (serviceEvidence.hasPositiveService) {
                returnServicePosting = await resolveServiceChargeReturnPosting(tx, session.user.tenantId, {
                  originalSaleId: originalSale.id,
                  originalServiceLineId: serviceEvidence.serviceLineId,
                  originalServiceAmount: serviceEvidence.originalService,
                })
              }

              allOriginalLinesReturned = computedReturn.allOriginalLinesReturned
              // The delivery fee of the original sale comes back only with the
              // return that takes the last line, the way the ordinary return
              // gives it back. It is read here, before the base of the points is
              // built, because the points read the sale in the same space.
              const originalDeliveryFee = includedDeliveryFee(originalSale)
              if ('allOriginalLinesReturned' in computedReturn && computedReturn.allOriginalLinesReturned &&
                  originalDeliveryFee !== '0' && !existingReturns.some(row => includedDeliveryFee(row) !== '0')) {
                deliveryFeeReturnAgainst = originalSale.id
                refundedDeliveryFee = originalDeliveryFee
              }
              let returnTotalText = computedReturn.amount.total
              // The lines of this return: its lines without the discount of
              // the invoice, the tax that is not in the price included, so
              // both sides of the proportion are read in the same space
              // (station 3.4, loyalty returns).
              returnedLineTotalText = returnedLineTotalOf({
                subtotal: computedReturn.amount.subtotal,
                discount: computedReturn.amount.discount,
                exclusiveLineTaxRefunds: computedReturn.amount.lines.map((line) => line.exclusiveLineTaxRefund),
                currency,
              })
              // The goods the proportion of the points runs on: the goods of
              // the sale before the redemption, and the goods that came back
              // so far. A part of a split bill reads them from the split
              // return, which computes them in the space of its own
              // allocations.
              const splitGoods = splitReturnGoods(computedReturn)
              // The points read the sale in the same space as the money: the
              // goods of the sale and the delivery fee it charged, against the
              // goods that came back and the fee that came back with them. The
              // fee is refunded only by the return that takes the last line.
              // Station 5.2: the points proportion stays on goods and delivery
              // fee only; the service charge is a financial classification and
              // is not part of the points basis.
              const goodsOriginalLineTotal = lineTotalOf({
                subtotal: originalSale.subtotal,
                discountAmount: originalSale.discountAmount,
                taxBreakdown: originalSale.taxBreakdown,
              }, currency)
              loyaltyLineBaseText = splitGoods?.goodsBase ?? addMoney(goodsOriginalLineTotal, originalDeliveryFee, currency)
              loyaltyLineReturnedText = splitGoods?.goodsReturned ?? sumMoney(
                [
                  ...priorLoyaltyReturns.map((row) => addMoney(
                    lineTotalOf({
                      subtotal: row.subtotal,
                      discountAmount: row.discountAmount,
                      taxBreakdown: row.taxBreakdown,
                    }, currency),
                    includedDeliveryFee({ deliveryFeeCharged: row.deliveryFeeCharged ?? null }),
                    currency,
                  )),
                  addMoney(returnedLineTotalText, refundedDeliveryFee ?? roundMoney('0', currency), currency),
                ],
                currency,
              )
              // Station 5.2: a partial ordinary return of an invoice with a
              // stored service line adds the service reversal of this return
              // to its commercial amount, capped at what is left of the
              // original invoice. A full return already settles the remaining
              // balance that includes the residual service, and a loyalty
              // return lets loyaltyReturnMoney read the service on both sides.
              if (!returnPart && !loyaltyProportionApplies && serviceEvidence.hasPositiveService &&
                  !allOriginalLinesReturned && compareMoney(serviceReversalText, '0', currency) > 0) {
                const priorReturnedTotals = sumMoney(
                  existingReturns.map((row) => absMoney(row.total, currency)),
                  currency,
                )
                const remainingOriginalTotal = subMoney(
                  moneyText(originalSale.total, currency),
                  priorReturnedTotals,
                  currency,
                )
                const withService = addMoney(returnTotalText, serviceReversalText, currency)
                returnTotalText = compareMoney(withService, remainingOriginalTotal, currency) > 0
                  ? remainingOriginalTotal
                  : withService
              }
              if (loyaltyProportionApplies) {
                // Station 3.4 (loyalty returns): the money the customer gets
                // back is what he really paid for the goods that come back:
                // the money tenders, the store credit he spent and what was
                // put on his account, without the tip. The plan of the return
                // below still decides which of the three it is, and caps it at
                // what is still refundable over the tenders of the sale.
                returnTotalText = loyaltyReturnMoney({
                  basis: loyaltyBasis,
                  priorReturnedLineTotals: priorLoyaltyReturns.map((row) => lineTotalOf(row, currency)),
                  priorReturnedMoney: priorLoyaltyReturns.map((row) => moneyText(row.total, currency)),
                  returnedLineTotal: addMoney(returnedLineTotalText, serviceReversalText, currency),
                  allOriginalLinesReturned,
                  currency,
                }).money
              }
              if(returnPart && compareMoney(sumMoney([absMoney(returnTotalText,currency),
                ...existingReturns.map(r=>absMoney(r.total,currency))],currency),originalSale.total,currency)>0){
                return {errorResponse:NextResponse.json({error:'SPLIT_RETURN_CAP'},{status:409})}
              }

              txSubtotal = moneyNumber(computedReturn.amount.subtotal, currency)
              txDiscount = moneyNumber(computedReturn.amount.discount, currency)
              txTax = moneyNumber(computedReturn.amount.tax, currency)
              txTotal = moneyNumber(returnTotalText, currency)
              txTaxBreakdown = computedReturn.amount.taxBreakdown
              txRefundAmountText = returnTotalText

              // Station 3.4 (decision D4): the plan of the return with the
              // amount that is returned. The money that is paid back is the
              // smaller of the amount of the return and the money that is
              // still refundable over the tenders of the sale; the rest
              // reduces what the customer still owes, and what is left of it
              // goes to the store credit of the customer.
              // Station 4.11: the money of a deposit is money of the customer.
              // The part of the return that the deposit of the appointment
              // paid for is never paid out of the drawer: it goes back to the
              // liability of the customer, and the salon decides afterwards
              // how it is paid out.
              depositReturn = await readDepositReturnShare(tx, session.user.tenantId, returnAgainst, {
                returnTotal: returnTotalText,
                saleTotal: moneyText(originalSale.total, currency),
                currency,
                // The last return of the sale takes the exact money that is left
                // of the deposit: the rounding of the shares never leaves a fil
                // of the deposit behind.
                allOriginalLinesReturned,
                // The goods that came back so far: the returns that were
                // already posted against the sale are part of the proportion
                // of the deposit that this return takes.
                priorReturnedTotal: priorReturnedTotalText,
              })
              depositShareText = fromMinor(depositReturn.share, currency)
              const planned = computeReturnRefundPlan({
                ...basis,
                returnTotal: subMoney(returnTotalText, depositShareText, currency),
                currency,
              })

              if (!planned.ok) {
                return {
                  errorResponse: NextResponse.json(
                    {
                      error: 'The payments of the original sale do not add up',
                      code: 'SALE_PAYMENTS_INCONSISTENT',
                    },
                    { status: 400 },
                  ),
                }
              }

              returnPlan = planned.plan
              txCartItems = computedReturn.amount.lines.map((line) => {
                const planLine = structuredReturnPlan?.byCartIndex.get(line.expanded.cartIndex)
                if (!planLine) return line.expanded
                const structured = {
                  commercialQuantity: planLine.commercialQuantityText,
                  unitPrice: planLine.unitPrice,
                  baseMills: planLine.signedBaseMills,
                  baseQuantity: planLine.snapshot.baseQuantity,
                  itemUnitId: planLine.snapshot.itemUnitId,
                  unitCode: planLine.snapshot.unitCode,
                  baseUnitCode: planLine.snapshot.baseUnitCode,
                  conversionFactor: planLine.snapshot.conversionFactor,
                  quantityIncrement: planLine.snapshot.quantityIncrement,
                  unitVersion: planLine.snapshot.unitVersion,
                  pricingBaseAmount: planLine.snapshot.pricingBaseAmount,
                }
                return {
                  ...line.expanded,
                  // The money of the line stays what the shared return amount
                  // computed from the original line's stored evidence; the
                  // price is the selected unit's price derived from that same
                  // original line.
                  unitPrice: moneyNumber(planLine.unitPrice, currency),
                  structuredReturn: structured,
                }
              })
              txOriginalSaleTotal = moneyNumber(computedReturn.amount.originalTotal, currency)

              if (coveredSource) {
                preparedReturn = await prepareSalonReturnReversals(
                  tx, originalSale, originalSaleItems,
                  txCartItems.map((line) => ({
                    ...line,
                    quantity: structuredReturnPlan?.byCartIndex.has(line.cartIndex)
                      ? line.structuredReturn!.commercialQuantity
                      : String(line.quantity),
                    ...(line.structuredReturn ? { baseQuantity: line.structuredReturn.baseQuantity } : {}),
                  })),
                  currency, returnInstant,
                )
              }
            }

            // Gift card redemption: the card is locked and checked before the
            // counter, as required by docs/pospay/LOCK_ORDER.md. The redeem route takes the lock of the card
            // before it writes its transaction, so a POS sale and a
            // redemption of the same card cannot deadlock. The balance of
            // the card is written below, where the sale exists.
            // The card stays locked for the rest of the transaction, so a
            // reload, an activation or a redemption of the same card waits
            // for this transaction to finish. This is on purpose: the
            // balance of the card is checked once, under the lock.
            const giftCardRedemptions: {
              giftCardId: string
              /** The money the card is redeemed for, in total. */
              amount: string
              /** The balance of the card after the redemption. */
              newBalance: number
              newStatus: 'used' | 'active'
              /**
               * The tenders of the card, each with the balance that was left
               * after it: the row of the transaction carries it.
               */
              tenders: { amount: string; balanceAfter: string }[]
            }[] = []

            // The tenders that are paid with a gift card. A sale may carry
            // several cards (station 3.4): every one of them is a tender of its
            // own with its own balance check.
            const giftCardTenders: { giftCardId: string; amount: string }[] = tenderPlan
              ? tenderPlan.tenders
                  .filter((tender) => tender.method === 'gift_card')
                  .map((tender) => ({
                    giftCardId: tender.giftCardId ?? '',
                    amount: tender.amount,
                  }))
              : (paymentMethod === 'gift_card' && giftCardId && cashCardAmount > 0
                  ? [{ giftCardId, amount: moneyText(cashCardAmount, currency) }]
                  : [])

            // A gift card tender without a card is refused: the money of the
            // tender would never be taken from a card.
            for (const tender of giftCardTenders) {
              if (!tender.giftCardId) {
                throw new Error('GIFT_CARD_REQUIRED')
              }
            }

            // Station 3.4: the tenders of every card, in the order the
            // cashier gave them. A card that is given twice is redeemed once,
            // for the sum of its tenders: the balance of the card is taken off
            // once, and the card is locked once. Two tenders of the same card
            // never spend the balance of the card twice.
            const giftCardTendersByCard = new Map<string, string[]>()
            for (const tender of giftCardTenders) {
              const list = giftCardTendersByCard.get(tender.giftCardId) ?? []
              list.push(tender.amount)
              giftCardTendersByCard.set(tender.giftCardId, list)
            }

            // The cards are locked in the order of their ids, so two sales that
            // use the same cards cannot deadlock on each other.
            const lockedGiftCardIds = [...giftCardTendersByCard.keys()].sort((left, right) =>
              left < right ? -1 : left > right ? 1 : 0,
            )

            for (const giftCardId of lockedGiftCardIds) {
              const [currentCard] = await tx
                .select()
                .from(giftCards)
                .where(and(eq(giftCards.id, giftCardId), eq(giftCards.tenantId, session.user.tenantId)))
                .for('update')

              if (!currentCard) {
                throw new Error('GIFT_CARD_NOT_FOUND')
              }
              if (currentCard.status !== 'active') {
                throw new Error('GIFT_CARD_NOT_ACTIVE')
              }
              if (currentCard.expiryDate) {
                const expiryDate = new Date(currentCard.expiryDate)
                const today = new Date()
                today.setHours(0, 0, 0, 0)
                if (expiryDate < today) {
                  await tx.update(giftCards)
                    .set({ status: 'expired' })
                    .where(and(eq(giftCards.id, giftCardId), eq(giftCards.tenantId, session.user.tenantId)))
                  throw new Error('GIFT_CARD_EXPIRED')
                }
              }

              const cardBalance = moneyText(currentCard.currentBalance, currency)
              const tenderAmounts = giftCardTendersByCard.get(giftCardId)!
              const totalAmount = sumMoney(tenderAmounts, currency)
              // The balance is compared as money, at the decimals of the
              // currency: no tolerance, no lost fil. The balance has to carry
              // every tender of the card, not one of them.
              if (compareMoney(cardBalance, totalAmount, currency) < 0) {
                throw new Error('GIFT_CARD_INSUFFICIENT_BALANCE')
              }

              const newBalanceText = compareMoney(cardBalance, totalAmount, currency) > 0
                ? subMoney(cardBalance, totalAmount, currency)
                : roundMoney('0', currency)
              const newBalance = moneyNumber(newBalanceText, currency)
              // A card that still carries a balance is still a card.
              const newStatus = compareMoney(newBalance, '0', currency) <= 0 ? 'used' as const : 'active' as const

              // The balance that is left after every tender of the card: the
              // row of the transaction of a tender carries it.
              let runningText = cardBalance
              const cardTenders = tenderAmounts.map((amount) => {
                runningText = compareMoney(runningText, amount, currency) < 0
                  ? roundMoney('0', currency)
                  : subMoney(runningText, amount, currency)
                return { amount, balanceAfter: runningText }
              })

              giftCardRedemptions.push({
                giftCardId,
                amount: totalAmount,
                newBalance,
                newStatus,
                tenders: cardTenders,
              })
            }

            // Station 4.5 (section 1.8): the marks of the invoice. A company that
            // carries an activation record is on the live side: every invoice it
            // writes carries epoch 1, the writer that wrote it and the classified
            // owner of its commission. An original salon invoice is owned by the
            // salon commission even when it earns nothing, and a return takes the
            // ownership of the invoice it answers.
            const salonActivation = await readSalonActivation(
              tx as unknown as TenantDb,
              session.user.tenantId,
            )
            const saleBranchBusinessType = await readSaleBranchBusinessType(tx as unknown as TenantDb, session.user.tenantId, operationBranchId)
            const isSalonSale = !isReturn && saleBranchBusinessType === 'salon'

            // A salon invoice of a company without an activation record is an
            // integrity error: the writer never creates the record it is missing
            // and never downgrades the invoice to epoch 0.
            if (isSalonSale && salonActivation === null) {
              throw new SalonActivationError(
                'SALON_ACTIVATION_MISSING',
                'The company has no salon commission activation record and cannot post a salon invoice',
              )
            }

            // Station 4.5 (sections 1.2 and 1.5): the shared side of the tenant
            // rule lock comes before the counter, the insert of the invoice and
            // every mutable pricing or calendar input of the commission, and
            // the instant of the operation is sampled once, after the lock, in
            // a statement of its own. The sale and its earnings carry that T.
            let salonInstant: string | undefined
            if (isSalonSale) {
              await acquireSalonRuleLock(
                tx as unknown as TenantDb,
                session.user.tenantId,
                'shared',
              )
              salonInstant = await sampleOperationClock(tx as unknown as TenantDb)
            }

            // A salon invoice of a work order that already carries a legacy
            // entitlement is refused before the ownership is stamped: the legacy
            // calculation that committed first keeps the commission.
            if (isSalonSale && workOrderId) {
              await assertWorkOrderHasNoLegacyCommission(tx as unknown as TenantDb, {
                tenantId: session.user.tenantId,
                workOrderId,
              })
            }

            let salonOwner: SalonInvoiceOwner | null = null
            if (salonActivation !== null) {
              if (isReturn && returnAgainst) {
                const [originalSale] = await tx
                  .select({ owner: sales.salonCommissionOwner })
                  .from(sales)
                  .where(and(
                    eq(sales.tenantId, session.user.tenantId),
                    eq(sales.id, returnAgainst),
                  ))
                  .limit(1)
                salonOwner = (originalSale?.owner as SalonInvoiceOwner | null) ?? 'legacy'
              } else {
                salonOwner = isSalonSale ? 'salon_v1' : 'legacy'
              }
            }

            // Recipe returns discover the immutable original outbound movements
            // and warehouses before any stock prelock or tracked write. The
            // invoice (and the split order, when there is one) is already held
            // by the caller, so this read runs under that protection.
            const recipeReturnRestoreRequests = isReturn && returnAgainst
              && originalSaleRestaurantOrderId && !part && !returnPart
              ? txCartItems.flatMap((line, cartIndex) => {
                  if (!line.originalSaleItemId) return []
                  const originalSaleLine = originalSaleItems.find((candidate) => candidate.id === line.originalSaleItemId)
                  if (!originalSaleLine) return []
                  const structuredRecipeLine = structuredReturnPlan?.byCartIndex.has(cartIndex) ?? false
                  return [{
                    cartIndex,
                    originalSaleLine: {
                      id: originalSaleLine.id,
                      itemId: originalSaleLine.itemId,
                      restaurantOrderItemId: originalSaleLine.restaurantOrderItemId,
                      quantity: structuredRecipeLine
                        ? String(originalSaleLine.baseQuantity ?? originalSaleLine.quantity)
                        : String(originalSaleLine.quantity),
                    },
                    returnQuantity: structuredReturnPlan?.baseQuantityByCartIndex.get(cartIndex)
                      ?? String(Math.abs(line.quantity)),
                  }]
                })
              : []
            const recipeReturnRestorePlan = recipeReturnRestoreRequests.length > 0
              ? await prepareRecipeReturnRestores({
                  tx,
                  tenantId: session.user.tenantId,
                  originalOrderId: originalSaleRestaurantOrderId!,
                  originalOrderItemIds: [...new Set(originalSaleItems
                    .map((line) => line.restaurantOrderItemId)
                    .filter((id): id is string => typeof id === 'string' && id.length > 0))],
                  lines: recipeReturnRestoreRequests,
                })
              : null

            // Follow docs/pospay/LOCK_ORDER.md: reserve the document number before locking inventory.
            const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, isReturn ? 'RTN' : 'INV')
            const lockedItemIds = [...new Set(txCartItems.flatMap(line => line.itemId ? [line.itemId] : []))].sort()
            const saleTenantId = session.user.tenantId
            let lockedUomPlan: LockedSalePlan | null = null
            let uomSalePrelock: SaleStockPrelock | undefined
            let recipeReturnRestorePrelock: SaleStockPrelock | undefined
            let lockedGiftCardItemIds: Set<string> | null = null
            const legacyBaseMappings = new Map<string, {
              itemUnitId: string; unitCode: string; quantityIncrement: string; unitVersion: number
            }>()
            const legacyLockedCosts = new Map<string, Pick<typeof items.$inferSelect, 'costPrice' | 'trackStock' | 'isGiftCard'>>()
            if (preparedUomSale) {
              lockedUomPlan = await lockAndValidateSaleUnits(tx as unknown as TenantDb, {
                ...uomInput,
                branchId: operationBranchId,
                warehouseId: saleWarehouse.warehouseId,
                scope: scopeOf(session),
                excludeHeldSaleId: heldSaleId ?? null,
                allowNegativeStock: false,
              })
              // The invoice subtotal adds modifiers and already subtracts line discounts.
              if (compareMoney(lockedUomPlan.total, txSubtotal, currency) !== 0
                  || compareMoney(lockedUomPlan.subtotal, preparedUomSale.subtotal, currency) !== 0) {
                throw uomError('UOM_TOTAL_MISMATCH')
              }
              for (const [index, lockedLine] of lockedUomPlan.lines.entries()) {
                const prior = preparedUomSale.lines[index]
                const before = prior.pricing!
                const after = lockedLine.pricing!
                if (before.unitPriceMinor !== after.unitPriceMinor || before.subtotalMinor !== after.subtotalMinor
                    || before.modifiersMinor !== after.modifiersMinor || before.discountMinor !== after.discountMinor
                    || before.totalMinor !== after.totalMinor) {
                  throw uomError('UOM_TOTAL_MISMATCH')
                }
              }
              const itemRows = lockedItemIds.length ? await tx.select({
                id: items.id, name: items.name, trackStock: items.trackStock, trackSerialNumbers: items.trackSerialNumbers,
                isGiftCard: items.isGiftCard,
              }).from(items).where(and(eq(items.tenantId, saleTenantId), inArray(items.id, lockedItemIds))) : []
              lockedGiftCardItemIds = new Set(itemRows.filter((row) => row.isGiftCard).map((row) => row.id))
              const stockRows = lockedItemIds.length ? await tx.select({
                id: warehouseStock.id, itemId: warehouseStock.itemId, warehouseId: warehouseStock.warehouseId,
                currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock,
              }).from(warehouseStock).where(and(
                eq(warehouseStock.tenantId, saleTenantId), eq(warehouseStock.warehouseId, saleWarehouse.warehouseId),
                inArray(warehouseStock.itemId, lockedItemIds),
              )) : []
              uomSalePrelock = {
                itemsById: new Map(itemRows.map((row) => [row.id.toLowerCase(), row])),
                stockByItemId: new Map(stockRows.map((row) => [row.itemId.toLowerCase(), row])),
              }
            } else if (lockedItemIds.length || (recipeReturnRestorePlan?.itemIds.length ?? 0) > 0) {
              const recipeRestoreItemIds = recipeReturnRestorePlan?.itemIds ?? []
              const itemIdsToLock = [...new Set([...lockedItemIds, ...recipeRestoreItemIds])].sort()
              const lockedItems = await tx.select({
                id: items.id, name: items.name, costPrice: items.costPrice, trackStock: items.trackStock,
                trackSerialNumbers: items.trackSerialNumbers, isGiftCard: items.isGiftCard,
              }).from(items).where(and(eq(items.tenantId, saleTenantId),
                inArray(items.id, itemIdsToLock))).orderBy(items.id).for('update')
              lockedGiftCardItemIds = new Set(lockedItems.filter((item) => item.isGiftCard).map((item) => item.id))
              if (!isReturn && !part && !restaurant) {
                for (const item of lockedItems) legacyLockedCosts.set(item.id, item)
                const readBaseMappings = () => tx.select({
                  itemId: itemUnits.itemId, itemUnitId: itemUnits.id, unitId: itemUnits.unitId,
                  unitCode: unitsOfMeasure.code, unitVersion: itemUnits.version, quantityIncrement: itemUnits.quantityIncrement,
                }).from(itemUnits).innerJoin(unitsOfMeasure, and(
                  eq(itemUnits.unitId, unitsOfMeasure.id), eq(unitsOfMeasure.tenantId, saleTenantId),
                )).where(and(eq(itemUnits.tenantId, saleTenantId), inArray(itemUnits.itemId, lockedItemIds),
                  eq(itemUnits.isBase, true), eq(itemUnits.isActive, true), eq(unitsOfMeasure.isActive, true)))
                const baseMappings = await readBaseMappings()
                if (baseMappings.length) {
                  await prelockInventory(extractUomClient(tx as unknown as TenantDb), {
                    tenantId: saleTenantId,
                    itemIds: [],
                    unitIds: baseMappings.map((row) => row.unitId),
                    itemUnitIds: baseMappings.map((row) => row.itemUnitId),
                  })
                  const lockedMappingIds = new Set(baseMappings.map((row) => row.itemUnitId))
                  for (const mapping of await readBaseMappings()) {
                    if (!lockedMappingIds.has(mapping.itemUnitId)) throw uomError('UOM_CONFIG_STALE')
                    legacyBaseMappings.set(mapping.itemId, mapping)
                  }
                }
              }
              if (recipeRestoreItemIds.length > 0) {
                const pairMap = new Map<string, { itemId: string; warehouseId: string }>()
                for (const itemId of lockedItemIds) {
                  const pair = { itemId: itemId.toLowerCase(), warehouseId: saleWarehouse.warehouseId.toLowerCase() }
                  pairMap.set(`${pair.itemId}|${pair.warehouseId}`, pair)
                }
                for (const pair of recipeReturnRestorePlan?.stockPairs ?? []) {
                  const normalized = { itemId: pair.itemId.toLowerCase(), warehouseId: pair.warehouseId.toLowerCase() }
                  pairMap.set(`${normalized.itemId}|${normalized.warehouseId}`, normalized)
                }
                const sortedPairs = [...pairMap.values()].sort((left, right) =>
                  left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1
                    : left.warehouseId < right.warehouseId ? -1 : left.warehouseId > right.warehouseId ? 1 : 0)
                const lockedStockByPair = new Map<string, LockedSaleStockRow>()
                for (const pair of sortedPairs) {
                  const [stockRow] = await tx.select({
                    id: warehouseStock.id, itemId: warehouseStock.itemId, warehouseId: warehouseStock.warehouseId,
                    currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock,
                  }).from(warehouseStock).where(and(
                    eq(warehouseStock.tenantId, saleTenantId),
                    eq(warehouseStock.itemId, pair.itemId),
                    eq(warehouseStock.warehouseId, pair.warehouseId),
                  )).for('update')
                  if (stockRow) lockedStockByPair.set(saleStockPairKey(stockRow.itemId, stockRow.warehouseId), stockRow)
                }
                const stockByItemId = new Map<string, LockedSaleStockRow>()
                for (const stockRow of lockedStockByPair.values()) {
                  stockByItemId.set(stockRow.itemId.toLowerCase(), stockRow)
                }
                const itemsById = new Map<string, LockedSaleItemRow>()
                for (const item of lockedItems) {
                  itemsById.set(item.id.toLowerCase(), {
                    id: item.id, name: item.name, trackStock: item.trackStock,
                    trackSerialNumbers: item.trackSerialNumbers,
                  })
                }
                recipeReturnRestorePrelock = { itemsById, stockByItemId, stockByPair: lockedStockByPair }
              } else {
                await tx.select({ id: warehouseStock.id }).from(warehouseStock).where(and(
                  eq(warehouseStock.tenantId, saleTenantId), eq(warehouseStock.warehouseId, saleWarehouse.warehouseId),
                  inArray(warehouseStock.itemId, lockedItemIds))).orderBy(warehouseStock.itemId).for('update')
              }
            }

            // The catalogue row is locked with the inventory of the sale. If an
            // item became (or stopped being) a gift card after the pre-check,
            // the discount priced before the lock is stale: refuse before any
            // sale row or ledger entry is written, with the gift code when the
            // stale discount now hits a gift line or the regular net.
            if (!isReturn && lockedGiftCardItemIds) {
              const lockedGiftSet = lockedGiftCardItemIds
              const lockedGiftFlags = expandedCartItems.map((line) => lockedGiftSet.has(line.itemId))
              if (lockedGiftFlags.some((flag, index) => flag !== giftFlags[index])) {
                for (const [index, line] of expandedCartItems.entries()) {
                  if (lockedGiftFlags[index] && compareMoney(moneyText(line.discount, currency), '0', currency) !== 0) {
                    throw new AbortWrite(NextResponse.json(
                      { error: `Gift card "${line.name}" cannot carry a discount`, code: 'GIFT_LINE_DISCOUNT' },
                      { status: 400 },
                    ))
                  }
                }
                const lockedRegularNet = discountableSubtotal(netLineTotalsText, lockedGiftFlags, currency)
                if (compareMoney(moneyText(finalDiscount, currency), lockedRegularNet, currency) > 0) {
                  throw new AbortWrite(NextResponse.json(
                    { error: 'Discount exceeds the eligible regular merchandise subtotal', code: 'DISCOUNT_EXCEEDS_REGULAR_NET' },
                    { status: 400 },
                  ))
                }
                throw new AbortWrite(NextResponse.json(
                  { error: 'An item changed while the sale was being processed. Please refresh and try again.', code: 'CATALOG_CHANGED' },
                  { status: 409 },
                ))
              }
            }

            if (linkedRestaurantOrderId && restaurant && !part) {
              await settleKitchen(tx as unknown as TenantDb, restaurant.order, false, binding?.automatic, undefined, true, restaurant.kitchenRouting ?? binding?.kitchenRouting)
            } else if (restaurant && part && (part.first || part.last)) {
              const batch = await settleKitchen(tx as unknown as TenantDb, restaurant.order, false, binding?.automatic,
                { last: part.last, keep: automaticBatchId ?? null }, true, restaurant.kitchenRouting ?? binding?.kitchenRouting)
              automaticBatchId = batch?.id ?? automaticBatchId
            }
            // Create sale
            const saleResult = await tx.insert(sales).values(salesInsert({
              id: appointmentSaleId,
              tenantId: session.user.tenantId,
              // The invoice belongs to the person who owns the shift of the
              // sale: the cashier who protected the attempt, also when a
              // manager settles it from his own session (the report of the
              // sales by staff must not credit the manager for it).
              createdBy: reviewed?.actor ?? saleActorId,
              customerId: customerId || null,
              vehicleId: vehicleId || null,
              warehouseId: warehouseId,
              posOpeningEntryId: effectiveShiftId || null,
              // Station 1.8: the branch of the operation, and the branch of
              // the invoice a return answers to.
              branchId: operationBranchId,
              originalBranchId: originalSaleBranchId,
              // Denormalized fields for historical accuracy
              customerName: resolvedCustomerName || null,
              vehiclePlate: resolvedVehiclePlate || null,
              vehicleDescription: resolvedVehicleDescription || null,
              invoiceNo,
              subtotal: toDbAmount(txSubtotal, currency, { integerDigits: 11 }),
              discountAmount: toDbAmount(txDiscount, currency, { integerDigits: 11 }),
              discountType: part ? restaurant!.order.discountType : isManualReturn ? null : discountType || null,
              discountReason: part ? restaurant!.order.discountReason : isManualReturn ? null : discountReason || null,
              taxAmount: toDbAmount(txTax, currency, { integerDigits: 11 }),
              taxBreakdown: toTaxBreakdownJson(txTaxBreakdown),
              total: toDbAmount(txTotal, currency, { integerDigits: 11 }),
              deliveryFeeCharged: isReturn ? refundedDeliveryFee : saleDeliveryFee ?? null,
              // The tip this invoice charged, recorded on the invoice itself. A
              // return settles an earlier invoice and has no tip of its own.
              tipAmount: isReturn ? null : toDbAmount(saleTipText, currency, { integerDigits: 11 }),
              paidAmount: toDbAmount(isReturn ? 0 : actualPaidAmount, currency, { integerDigits: 11 }), // Returns don't have payments received
              // Station 3.4: the method of the sale is the method of its
              // largest tender. The reports do not rely on it: they read the
              // payment rows, one per tender.
              paymentMethod: isReturn
                ? 'cash'
                : tenderPlan
                  ? (creditUsed > 0 && tenderPlan.moneyTotal === '0.000'
                      ? 'credit'
                      : (tenderPlan.largestMethod as PaymentMethod))
                  : (creditUsed > 0 && cashCardAmount === 0 ? 'credit' : effectivePaymentMethod),
              // The cash the cashier handed over and the change he gave back
              // (decision D2): for the audit and for the receipt.
              cashTendered: cashTenderedText === null
                ? null
                : toDbAmount(cashTenderedText, currency, { integerDigits: 11 }),
              changeAmount: changeText === null
                ? null
                : toDbAmount(changeText, currency, { integerDigits: 11 }),
              // Issue #13: Differentiate between pending (no payment) and partial payment
              status: isReturn ? 'completed' : (actualPaidAmount >= totalAmount ? 'completed' : actualPaidAmount > 0 ? 'partial' : 'pending'),
              isReturn: isReturn || false,
              returnAgainst: isReturn ? returnAgainst : null,
              costCenterId: costCenterId || null,
              workOrderId: workOrderId || null,
              restaurantOrderId: returnPart?.restaurantOrderId ?? restaurantOrderId ?? null,
              restaurantBillPartId:part?.id??returnPart?.restaurantBillPartId??null,
              ...(restaurant && part && {
                restaurantPartNo:part.partNo,restaurantPartCount:part.count,restaurantPartMode:part.mode,
                restaurantAllocatedTotal:part.total,restaurantAllocatedTip:part.tipAmount,restaurantAddedTip:part.addedTip,
                restaurantLoyaltyReduction:salonLoyaltyRedeemed,
                restaurantReceiptEvidence:{loyaltyReduction:salonLoyaltyRedeemed,lines:part.lines.map(l=>({
                  id:l.id,source:l.restaurantOrderItemId,numerator:l.quantityNumerator,denominator:l.quantityDenominator,
                  gross:l.grossAmount,discount:l.discountAmount,tax:l.taxAmount,total:l.total,
                  ...(restaurant.service.available ? {serviceEligibleBase:l.serviceEligibleBase??'0.000'} : {})
                })),
                ...(restaurant.service.available ? (splitPartServiceEvidence(restaurant.order,part,part.lines,currency)??{}) : {})}
              }),
              ...restaurant?.snapshot,
              ...(restaurant ? (part
                ? splitPartServiceSaleHeader(restaurant.order, part, part.lines, currency)
                : serviceChargeSaleHeader(restaurant.service, restaurant.order)) : {}),
              // Station 5.2: the linked return mirrors the stored service
              // evidence of the original invoice: the reversal is a positive
              // magnitude on the header, the eligible returned value is stored
              // as the base, and the posting basis and exception marker record
              // the historical posting disposition of this return.
              ...(isReturn && returnAgainst && returnServiceEvidence?.hasPositiveService ? {
                servicePolicyRevision: returnServiceEvidence.originalPolicyRevision,
                serviceRateBps: returnServiceEvidence.originalRateBps,
                serviceBase: returnServiceEligibleReturned,
                serviceAmount: returnServiceReversal,
                serviceRemovalId: returnServiceEvidence.originalRemovalId,
                serviceReturnPostingBasis: returnServicePosting?.postingBasis ?? null,
                ...(returnServicePosting?.exception && returnServicePosting.marker ? {
                  servicePostingException: returnServicePosting.marker,
                  servicePostingEvidenceStatus: returnServicePosting.evidenceStatus,
                } : {}),
              } : {}),
              // Station 4.5: the marks of the invoice (section 2.2).
              salonPostingEpoch: salonActivation === null ? 0 : 1,
              salonPostingWriter: salonActivation === null ? null : 'pos',
              salonCommissionOwner: salonOwner,
              // Station 4.5: the instant of the operation, written as the UTC wall
              // clock of a timestamp without time zone. `salesInsert` types
              // `createdAt` as a Date (the branch-stamp ratchet of station 1.8),
              // while the value written here is a SQL expression, so it is cast to
              // that type: the runtime value is the expression itself.
              createdAt: (returnInstant ?? salonInstant
                ? sql`${(returnInstant ?? salonInstant) as string}::timestamptz AT TIME ZONE 'UTC'`
                : undefined) as unknown as SalesInsert['createdAt'],
            })).returning()
            const newSale = (saleResult as typeof sales.$inferSelect[])[0]
            // The row the answer carries. A return writes its method again
            // once the money that was paid back is known, and the answer
            // carries the row that was really written.
            let saleRow = newSale
            if (paymentAttempt) {
              await tx.update(posPaymentAttempts).set({
                state: 'settled', saleId: newSale.id, version: paymentAttempt.version + 1, updatedAt: new Date(),
              }).where(attemptWhere(session.user.tenantId, paymentAttempt.attemptKey))
            }

            // K4 / F5: the hold this sale consumes is deleted here, after the invoice
            // number was taken and the sale was written. The deletion fires the storage
            // trigger, which locks the tenant_usage row: taking it after the counter
            // keeps the order counter -> tenant_usage the same as for an ordinary
            // sale, so a held checkout and an ordinary checkout cannot deadlock.
            // The deletion is part of this transaction: a failure keeps the hold.
            if (heldSaleId) {
              const deletedHolds = await tx
                .delete(heldSales)
                .where(and(
                  eq(heldSales.id, heldSaleId),
                  eq(heldSales.tenantId, session.user.tenantId),
                ))
                .returning({ id: heldSales.id })

              if (deletedHolds.length !== 1) {
                return {
                  errorResponse: NextResponse.json(
                    { error: 'Held sale is no longer available' },
                    { status: 409 },
                  ),
                }
              }

              // The broadcast waits for the commit: a client must never see a hold that
              // was rolled back.
              // Station 1.9b, review round 2: the hold event is published only when
              // the branch of the hold is known, so no event of a branch-bound
              // type is ever sent with an empty branch list (B17).
              if (holdBranchId) {
                broadcastChange(session.user.tenantId, 'held-sale', 'deleted', heldSaleId, undefined, { branchIds: [holdBranchId] })
              }
            }

            // The activity row of the sale belongs to the write: it is written through the
            // transaction and awaited, so a sale without its row is never committed (R15).
            await logActivityTx(tx, {
              tenantId: session.user.tenantId,
              userId,
              action: 'create',
              entityType: 'sale',
              entityId: newSale.id,
              entityName: newSale.invoiceNo,
              description: isReturn
                ? `Processed return ${newSale.invoiceNo}${returnAgainst ? ' against original sale' : ''}`
                : generateActivityDescription('create', 'sale', newSale.invoiceNo),
            })

            // Station 5.2 (T078, plan §1.8): the durable accounting exception
            // of a linked return whose original service posting is missing or
            // unusable is written once in the same transaction as the return.
            if (isReturn && returnAgainst && returnServiceEvidence?.hasPositiveService &&
                returnServicePosting?.exception && returnServicePosting.marker) {
              const evidenceStatus: 'missing' | 'unusable' =
                returnServicePosting.evidenceStatus === 'unusable' ? 'unusable' : 'missing'
              const postingBasis: 'current_income_mapping' | 'posting_disabled' =
                returnServicePosting.postingBasis === 'current_income_mapping'
                  ? 'current_income_mapping'
                  : 'posting_disabled'
              await logServiceChargePostingExceptionTx(tx, {
                tenantId: session.user.tenantId,
                userId,
                returnId: newSale.id,
                returnInvoiceNo: newSale.invoiceNo,
                branchId: newSale.branchId ?? operationBranchId ?? null,
                currency,
                originalSaleId: returnAgainst,
                originalInvoiceNumber: originalInvoiceNo ?? '',
                originalServiceLineId: returnServiceEvidence.serviceLineId,
                originalServiceAmount: returnServiceEvidence.originalService,
                refundedServiceAmount: returnServiceReversal,
                evidenceStatus,
                postingBasis,
                autoPostSales: returnServicePosting.autoPostSales,
              })
            }

            // The work order is invoiced in the same transaction as the sale: a work order
            // that is not invoiced with its sale must not be invoiced at all.
            if (workOrderId && !isReturn) {
              const updatedWorkOrders = await tx.update(workOrders)
                .set({
                  saleId: newSale.id,
                  status: 'invoiced',
                  updatedAt: new Date(),
                })
                .where(and(
                  eq(workOrders.id, workOrderId),
                  eq(workOrders.tenantId, session.user.tenantId),
                ))
                .returning({ id: workOrders.id })

              if (updatedWorkOrders.length !== 1) {
                return { errorResponse: NextResponse.json({ error: 'Work order could not be invoiced' }, { status: 409 }) }
              }
            }

            // F3: the restaurant order points at the sale in the same transaction, so an
            // order and its invoice always commit together.
            if(part?.terminal){
              await tx.update(restaurantBillParts).set({pendingAttemptKey:null,pendingAttempt:null}).where(and(
                eq(restaurantBillParts.tenantId,session.user.tenantId),eq(restaurantBillParts.branchId,newSale.branchId),
                eq(restaurantBillParts.orderId,restaurant!.order.id),eq(restaurantBillParts.id,part.id),
                eq(restaurantBillParts.pendingAttemptKey,part.terminal.terms.attemptKey)))
            }
            if (linkedRestaurantOrderId) {
              const updatedOrders = await tx
                .update(restaurantOrders)
                .set({
                  ...(part ? {splitAutomaticBatchId:automaticBatchId,status:part.last?'completed' as const:'closed' as const}
                    : {saleId:newSale.id}),
                  // The tip of the invoice is stored on the order in the transaction that
                  // writes the sale, so the completion of the order reads it back instead
                  // of deriving it from the totals of the sale. A return settles an earlier
                  // invoice and leaves the tip of the order alone.
                  ...(isReturn || part
                    ? {}
                    : { tipAmount: toDbAmount(saleTipText, currency, { integerDigits: 11 }) }),
                  updatedAt: nextBillVersion,
                })
                .where(and(
                  eq(restaurantOrders.id, linkedRestaurantOrderId),
                  eq(restaurantOrders.tenantId, session.user.tenantId),
                  eq(restaurantOrders.branchId, newSale.branchId),
                ))
                .returning({ id: restaurantOrders.id,updatedAt:restaurantOrders.updatedAt })
              restaurantOrderUpdatedAt = updatedOrders[0]?.updatedAt

              if (updatedOrders.length !== 1) {
                return { errorResponse: NextResponse.json({ error: 'Restaurant order could not be invoiced' }, { status: 409 }) }
              }
            }

            // AUTHORITATIVE STOCK CHECK: Create sale items and update stock
            // This section uses FOR UPDATE locks to prevent race conditions.
            // Even if the pre-transaction check passed, we re-verify here with exclusive locks.
            // This ensures consistency even with concurrent bundle sales.
            //
            // The reservations of the holds are read again here, right before the check and
            // after the stock rows are locked: a hold that was consumed meanwhile must not be
            // subtracted a second time (station 1.10, F5).
            // Station 4.5: the facts of every finalized line, in the persisted
            // checkout order, as the commission basis reads them.
            const returnLineIds: string[] = []

            const salonPostingLines: {
              lineId: string
              ordinal: number
              itemId: string | null
              gross: string
              quantity: string
              giftCard: boolean
              clientTax: ClientTaxEvidence | null
            }[] = []

            const freshHolds = createFreshHoldCache()
            const giftCardItemIds = !isReturn && lockedGiftCardItemIds
              ? lockedGiftCardItemIds
              : new Set(tenantItems.filter((item) => item.isGiftCard).map((item) => item.id))
            const cogsItemRows = lockedItemIds.length > 0
              ? await tx
                  .select({
                    id: items.id,
                    costPrice: items.costPrice,
                    trackStock: items.trackStock,
                    isGiftCard: items.isGiftCard,
                  })
                  .from(items)
                  .where(and(
                    eq(items.tenantId, session.user.tenantId),
                    inArray(items.id, lockedItemIds),
                  ))
              : []
            const cogsItemById = new Map(cogsItemRows.map((row) => [row.id, row]))
            const recipeStockItemIds = await loadRecipeStockImpactItemIds(
              tx as unknown as TenantDb,
              session.user.tenantId,
              lockedItemIds,
            )
            const persistedLineCogs: string[] = []
            for (const [cartItemIndex, cartItem] of txCartItems.entries()) {

            // Calculate per-item tax: use server-resolved return tax, client-provided per-item data, or server-computed template data
            const clientCartItem = cartItems[cartItem.cartIndex]
            let itemTaxRate = cartItem.taxRate ?? clientCartItem?.taxRate ?? 0
            let itemTaxAmount = cartItem.taxAmount ?? clientCartItem?.taxAmount ?? 0
            let itemTaxTemplateId = cartItem.taxTemplateId !== undefined ? cartItem.taxTemplateId : (clientCartItem?.taxTemplateId ?? null)
            let itemTaxBreakdown = cartItem.taxBreakdown !== undefined ? cartItem.taxBreakdown : (clientCartItem?.taxBreakdown ?? null)

            // A manual return carries no tax of the client: its lines are
            // priced at the price the cashier set, and the tax the request
            // sent is never written on the line.
            if (isReturn && !returnAgainst) {
              itemTaxRate = 0
              itemTaxAmount = 0
              itemTaxTemplateId = null
              itemTaxBreakdown = null
            }

            const perItem = cartItem.expandedIndex === undefined ? undefined : perItemTax?.[cartItem.expandedIndex]
            if (!isReturn && perItem) {
              itemTaxAmount = perItem.taxAmount
              itemTaxRate = perItem.taxRate
              itemTaxBreakdown = perItem.taxBreakdown
              itemTaxTemplateId = perItem.taxTemplateId
            }

            // B9: the row of the item is locked FOR UPDATE BEFORE the line is
            // inserted. The insert itself takes a KEY SHARE lock on the item
            // (the foreign key of the line), and the shared finalisation asks
            // for FOR UPDATE afterwards: a lock that is upgraded after the
            // insert can deadlock with a concurrent sale or return of the same
            // item. The finalisation re-reads the row it already owns.
            if (cartItem.itemId && !uomSalePrelock) {
              await tx
                .select({ id: items.id })
                .from(items)
                .where(and(eq(items.id, cartItem.itemId), eq(items.tenantId, session.user.tenantId)))
                .for('update')
            }

            if(part && restaurant && tenantItems.find(i=>i.id===cartItem.itemId)?.trackSerialNumbers){
              const source=restaurant.lines.find(l=>l.id===restaurant.ordered[cartItem.cartIndex].fields.restaurantOrderItemId)!
              cartItem.serialNumberIds=await reserveSerialShare(request,tx as unknown as TenantDb,scopeOf(session),source,
                saleWarehouse,cartItem.quantity,cartItem.serialNumberIds??[],userId,reservedMap.get(cartItem.itemId)??0)
            }
            const lockedLine = lockedUomPlan?.lines[cartItem.cartIndex]
            const legacyMapping = legacyBaseMappings.get(cartItem.itemId)
            const legacyItem = legacyLockedCosts.get(cartItem.itemId)
            const legacyBaseMills = legacyMapping ? parseBaseQuantityText(String(cartItem.quantity)).mills : null
            const legacySnapshot = legacyMapping && legacyBaseMills !== null ? {
              itemUnitId: legacyMapping.itemUnitId,
              unitCode: legacyMapping.unitCode,
              baseUnitCode: legacyMapping.unitCode,
              conversionFactor: '1.000000000',
              quantityIncrement: legacyMapping.quantityIncrement,
              unitVersion: legacyMapping.unitVersion,
              baseQuantity: formatBaseQuantity(legacyBaseMills),
              pricingBaseAmount: null,
            } : null
            const cogsMeta = cartItem.itemId ? cogsItemById.get(cartItem.itemId) : undefined
            const recipeImpact = Boolean(cartItem.itemId && recipeStockItemIds.has(cartItem.itemId.toLowerCase()))
            const stockImpact = Boolean(
              cogsMeta
              && !cogsMeta.isGiftCard
              && (cogsMeta.trackStock || recipeImpact),
            )
            let lineCogs: string | null = null
            let returnedCogs: string | null = null
            const structuredReturnLine = structuredReturnPlan?.byCartIndex.get(cartItem.cartIndex)
            if (isReturn) {
              let reversalMinor = BigInt(0)
              const returnQuantityMills = (() => {
                try {
                  return parseBaseQuantityText(String(Math.abs(Number(cartItem.quantity)))).mills
                } catch {
                  return BigInt(0)
                }
              })()
              if (structuredReturnLine) {
                // Station 6.1: the exact historical cost allocated to the
                // physical base quantity this structured return restores.
                reversalMinor = structuredReturnLine.allocated.cost
              } else if (returnPart) {
                const restoredCost = restored.get(cartItem.originalSaleItemId!)?.cost
                reversalMinor = restoredCost !== undefined && restoredCost !== null
                  ? minorFromAmount(restoredCost, currency)
                  : BigInt(0)
              } else {
                const originalLine = cartItem.originalSaleItemId
                  ? originalSaleItems.find((row) => row.id === cartItem.originalSaleItemId)
                  : undefined
                if (originalLine) {
                  const originalMeta = originalLine.itemId ? cogsItemById.get(originalLine.itemId) : undefined
                  const originalRecipeImpact = Boolean(
                    originalLine.itemId && recipeStockItemIds.has(originalLine.itemId.toLowerCase()),
                  )
                  const originalStockImpact = Boolean(
                    originalMeta
                    && !originalMeta.isGiftCard
                    && (originalMeta.trackStock || originalRecipeImpact),
                  )
                  const originalCogsText = originalLine.lineCogs !== null && originalLine.lineCogs !== undefined
                    ? moneyText(originalLine.lineCogs, currency)
                    : originalStockImpact && originalMeta
                      ? mulMoney(originalMeta.costPrice, Math.abs(Number(originalLine.quantity)), currency)
                      : roundMoney('0', currency)
                  const originalMinor = minorFromAmount(originalCogsText, currency)
                  if (originalMinor > BigInt(0)) {
                    let originalBaseMills = BigInt(0)
                    try {
                      originalBaseMills = parseBaseQuantityText(
                        String(originalLine.baseQuantity ?? originalLine.quantity),
                      ).mills
                    } catch {
                      originalBaseMills = BigInt(0)
                    }
                    const priorReturns = existingReturnItems.filter((row) =>
                      row.originalSaleItemId === originalLine.id)
                    let priorMills = BigInt(0)
                    let priorAllocatedMinor = BigInt(0)
                    let hasStoredPrior = false
                    for (const prior of priorReturns) {
                      try {
                        priorMills += parseBaseQuantityText(
                          String(Math.abs(Number(prior.baseQuantity ?? prior.quantity))),
                        ).mills
                      } catch {
                        // An unreadable prior quantity leaves no cumulative slice.
                      }
                      if (prior.returnedCogs !== null && prior.returnedCogs !== undefined) {
                        priorAllocatedMinor += minorFromAmount(prior.returnedCogs, currency)
                        hasStoredPrior = true
                      }
                    }
                    if (originalBaseMills > BigInt(0)) {
                      if (!hasStoredPrior && priorMills > BigInt(0)) {
                        priorAllocatedMinor = allocateReturnEntitlement({
                          originalMinor,
                          originalBaseMills,
                          cumulativeReturnedBaseMills: priorMills,
                          previouslyAllocatedMinor: BigInt(0),
                        })
                      }
                      const cumulative = priorMills + returnQuantityMills
                      reversalMinor = allocateReturnEntitlement({
                        originalMinor,
                        originalBaseMills,
                        cumulativeReturnedBaseMills: cumulative > originalBaseMills ? originalBaseMills : cumulative,
                        previouslyAllocatedMinor: priorAllocatedMinor,
                      })
                    }
                  }
                } else if (stockImpact && cogsMeta) {
                  reversalMinor = minorFromAmount(
                    mulMoney(cogsMeta.costPrice, String(Math.abs(cartItem.quantity)), currency),
                    currency,
                  )
                }
              }
              returnedCogs = amountFromMinor(reversalMinor, currency)
              persistedLineCogs.push(returnedCogs)
            } else if (lockedLine) {
              lineCogs = giftCardItemIds.has(cartItem.itemId)
                ? toDbAmount('0', currency, { integerDigits: 13 })
                : !lockedLine.trackStock && recipeImpact && lockedLine.unitCostLocked
                  ? saleLineCost({
                      mode: 'issue',
                      currency,
                      baseMills: lockedLine.baseMills,
                      baseCost: lockedLine.unitCostLocked,
                      trackStock: true,
                      hasUnitSnapshot: true,
                    }).lineCogs
                  : lockedLine.cost.lineCogs
            } else if (legacyBaseMills !== null && legacyItem) {
              lineCogs = saleLineCost({
                mode: 'issue', currency, baseMills: legacyBaseMills,
                baseCost: moneyText(legacyItem.costPrice, currency),
                trackStock: (legacyItem.trackStock || recipeImpact) && !legacyItem.isGiftCard,
                hasUnitSnapshot: true,
              }).lineCogs
            } else if (legacyBaseMappings.size > 0) {
              // A mixed legacy invoice still accounts for the lines with no base mapping.
              lineCogs = giftCardItemIds.has(cartItem.itemId)
                ? '0'
                : stockImpact
                  ? mulMoney(cartItem.costPrice, Math.abs(cartItem.quantity), currency)
                  : '0.000'
            } else if (!part && stockImpact && cogsMeta) {
              lineCogs = mulMoney(cogsMeta.costPrice, Math.abs(cartItem.quantity), currency)
            }
            if (lineCogs !== null) persistedLineCogs.push(lineCogs)

            // Create sale item
            const [insertedSaleItem] = await tx.insert(saleItems).values({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              itemId: cartItem.itemId || null,
              itemName: cartItem.name,
              quantity: structuredReturnLine?.commercialQuantityText
                ?? lockedLine?.commercialQuantity ?? String(cartItem.quantity), // Negative for returns; a quantity is not money
              unitPrice: toDbAmount(lockedLine?.measuredQuantity != null
                ? addMoney(lockedLine.pricing!.subtotal, modifiersPerUnit(cartItem.cartIndex), currency)
                : cartItem.unitPrice, currency, { integerDigits: 11 }),
              ...(structuredReturnLine
                ? {
                    itemUnitId: structuredReturnLine.snapshot.itemUnitId,
                    unitCode: structuredReturnLine.snapshot.unitCode,
                    baseUnitCode: structuredReturnLine.snapshot.baseUnitCode,
                    conversionFactor: structuredReturnLine.snapshot.conversionFactor,
                    quantityIncrement: structuredReturnLine.snapshot.quantityIncrement,
                    unitVersion: structuredReturnLine.snapshot.unitVersion,
                    baseQuantity: structuredReturnLine.snapshot.baseQuantity,
                    pricingBaseAmount: structuredReturnLine.snapshot.pricingBaseAmount,
                  }
                : lockedLine ? saleUnitSnapshot(lockedLine) : legacySnapshot),
              ...(lineCogs !== null ? { lineCogs } : {}),
              ...(returnedCogs !== null ? { returnedCogs } : {}),
              discount: toDbAmount(cartItem.discount || 0, currency, { integerDigits: 11 }),
              taxRate: String(itemTaxRate), // A tax rate is a percentage, not money
              taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
              taxTemplateId: itemTaxTemplateId,
              taxBreakdown: toTaxBreakdownJson(itemTaxBreakdown ?? null),
              total: toDbAmount(cartItem.total, currency, { integerDigits: 11 }), // Negative for returns
              ...restaurant?.ordered[cartItem.cartIndex]?.fields,
              // Station 5.2: a return of an invoice with a stored service
              // line classifies its merchandise lines as goods.
              ...(isReturn && returnServiceEvidence?.hasPositiveService ? { lineKind: 'goods' as const } : {}),
              ...(returnPart && splitReturnFields(partSources,cartItem.originalSaleItemId,restored)),
              serialNumberIds: cartItem.serialNumberIds?.length ? cartItem.serialNumberIds : null,
              // Station 4.3: a return line keeps the line of the original sale
              // it comes from. The next return of the same invoice is matched
              // on this id and not on the item and the price.
              //
              // Only a return line carries that id. A sold line has no line
              // of an original sale: the id of the request is ignored, so a
              // sold line can never point at another line.
              // A manual return has no invoice: a line of it never points at a
              // line of a sale, whatever the request sent.
              originalSaleItemId: returnPart || (returnAgainst && Number(cartItem.quantity) < 0)
                ? (cartItem.originalSaleItemId ?? null)
                : null,
            }).returning({ id: saleItems.id })

            // Station 4.3: the people who served this line. A line without
            // performers is not assigned and has no row. The rows are written
            // inside the transaction of the sale, so the shares of a line are
            // complete when the transaction commits.
            const linePerformers = cartItem.performers ?? []
            if (insertedSaleItem && linePerformers.length > 0) {
              await tx.insert(saleItemPerformers).values(
                linePerformers.map((performer) => ({
                  tenantId: session.user.tenantId,
                  saleItemId: insertedSaleItem.id,
                  userId: performer.userId,
                  shareBps: performer.shareBps,
                })),
              )
            }

            if (preparedReturn) returnLineIds.push(insertedSaleItem.id)

            // Station 4.5: the line the basis prices. The ordinal is the
            // persisted checkout order of the line and the gross is its total
            // after its own discount, before the invoice discount.
            if (!isReturn && insertedSaleItem) {
              salonPostingLines.push({
                lineId: insertedSaleItem.id,
                ordinal: salonPostingLines.length,
                itemId: cartItem.itemId || null,
                gross: toAmountText(cartItem.total),
                quantity: String(cartItem.quantity),
                giftCard: giftCardItemIds.has(cartItem.itemId),
                clientTax: clientTaxEvidence(clientCartItem),
              })
            }

              // The stock this line takes out, its serial numbers and the
              // movement that explains it: the shared finalisation of a sale
              // (B9 P1). The drawer settles a bill through the same call.
              if((!part&&!returnPart) || cartItem.quantity!==0) await finaliseSaleLineStock({
                tx,
                tenantId: session.user.tenantId,
                userId,
                warehouseId: warehouseId as string,
                warehouseBranchId,
                line: lockedLine ? {
                  ...saleStockLine(lockedLine),
                  saleItemId: insertedSaleItem.id,
                  // Serial allocation still counts physical units on non-stock items.
                  ...(!lockedLine.trackStock && lockedLine.serialNumberIds.length > 0 ? {
                    baseMills: lockedLine.baseMills,
                    baseQuantity: lockedLine.baseQuantity,
                    serialNumberIds: [...lockedLine.serialNumberIds],
                  } : {}),
                } : {
                  itemId: cartItem.itemId,
                  name: cartItem.name,
                  quantity: cartItem.quantity,
                  ...(structuredReturnLine ? { baseMills: structuredReturnLine.signedBaseMills } : {}),
                  serialNumberIds: cartItem.serialNumberIds ?? null,
                  ...(!isReturn && !part && !restaurant ? { saleItemId: insertedSaleItem.id } : {}),
                },
                prelock: recipeReturnRestorePrelock ?? uomSalePrelock,
                referenceType: isReturn ? 'return' : 'sale',
                referenceId: newSale.id,
                isReturn,
                scope: scopeOf(session),
                reservations: {
                  snapshot: reservedMap,
                  heldSnapshot: heldReservedMap,
                  ...(lockedLine ? { snapshotMills: reservedSnapshotMills, heldSnapshotMills: heldReservedSnapshotMills } : {}),
                  excludeHeldSaleId: heldSaleId ?? null,
                },
                freshHolds,
              })
              if (isReturn && originalSaleRestaurantOrderId && cartItem.originalSaleItemId && !part && !returnPart) {
                const restoreOperations = recipeReturnRestorePlan?.byCartIndex.get(cartItemIndex) ?? []
                if (restoreOperations.length > 0 && recipeReturnRestorePrelock) {
                  await restoreRecipeStockForReturn({
                    tx,
                    tenantId: session.user.tenantId,
                    userId,
                    scope: scopeOf(session),
                    returnSaleId: newSale.id,
                    returnInvoiceNo: newSale.invoiceNo,
                    operations: restoreOperations,
                    prelock: recipeReturnRestorePrelock,
                    freshHolds,
                  })
                }
              }
            }

          // Station 5.2: the single positive service_charge line of a restaurant
          // invoice. It is not merchandise: no stock, serial, product quantity or
          // commission reads it.
          if (restaurant && (part
            ? compareMoney(part.serviceAmount ?? '0', '0', currency) > 0
            : hasPositiveServiceCharge(restaurant.service))) {
            await tx.insert(saleItems).values(serviceChargeSaleItemValues({
              tenantId: session.user.tenantId, saleId: newSale.id,
              amount: part ? part.serviceAmount ?? '0' : restaurant.service.amount,
            }))
          }

          // Station 5.2: the single service_charge line of a linked return.
          // It points at the original invoice's service line and carries the
          // positive reversal magnitude as its negative return-line amount.
          const returnServiceLineId = returnServiceEvidence?.serviceLineId ?? null
          if (isReturn && returnAgainst && returnServiceEvidence?.hasPositiveService &&
              returnServiceLineId && compareMoney(returnServiceReversal, '0', currency) > 0) {
            await tx.insert(saleItems).values(serviceChargeReturnSaleItemValues({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              amount: returnServiceReversal,
              originalSaleItemId: returnServiceLineId,
            }))
          }

          // Station 3.4, fix round 7: the part of every receipt that
          // settled the invoice. The gross amount of the row stays what the
          // cashier handed over: it is the money of the drawer.
          const invoiceTotalText = moneyText(totalAmount, currency)
          const saleChangeText = isReturn ? '0' : (changeText ?? '0')

          // Station 3.4: one payment row per tender, in the order the cashier
          // gave them. The cash row stays gross: it holds the cash the
          // cashier handed over, the change is taken out of it by the shift
          // engine. Only a cash row names the shift of the drawer (owner
          // decision B). The shared finalisation writes the rows.
          const tenderRows = tenderPlan
            ? tenderPlan.moneyTenders.map((tender) => ({
                method: tender.method,
                amount: tender.amount,
                reference: tender.reference ?? null,
              }))
            : cashCardAmount > 0
              ? [{
                  method: effectivePaymentMethod,
                  amount: moneyText(cashCardAmount, currency),
                  reference: null,
                }]
              : []
          const { nextOrder: tenderOrder, appliedCreditText } = await recordSaleTenders({
            tx,
            tenantId: session.user.tenantId,
            userId: reviewed?.actor ?? saleActorId,
            saleId: newSale.id,
            branchId: newSale.branchId,
            currency,
            tenders: tenderRows.map((row,i)=>{
              const protectedTender = protectedTenders?.[i]
              if (protectedTender) return { ...row, ...protectedTender }
              const leg=part?.terminal?.terms.payments.filter(p=>p.method!=='credit')[i]
              return leg && (leg.method==='card'||leg.method==='knet') ?
                {...row,terminalId:leg.terminalId,terminalBusinessDate:leg.businessDate}:row
            }),
            invoiceTotal: subMoney(invoiceTotalText, appliedDeposit, currency),
            change: saleChangeText,
            appliedCredit: moneyText(creditUsed, currency),
            shiftId: effectiveShiftId ?? null,
            lateTerminalOpeningId: reviewed?.late ? reviewed.openingId : undefined,
            isReturn,
            scope: scopeOf(session),
          })

          // Create payment record for credit used
          if (creditUsed > 0) {
            await tx.insert(payments).values(paymentInsert({
              tenantId: session.user.tenantId,
              saleId: newSale.id,
              branchId: newSale.branchId,
              // Store credit is not money of a drawer: the row names no
              // shift and is read through its sale (fix round 2, P2-9).
              posOpeningEntryId: null,
              amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
              // Station 3.4, fix round 7: the part of the receipt that
              // settled the invoice.
              appliedAmount: toDbAmount(appliedCreditText, currency, { integerDigits: 11 }),
              method: 'credit',
              receivedBy: saleActorId,
              // The credit of the customer comes after the tenders of the
              // sale, in the order of the tenders.
              sortOrder: tenderOrder,
            }))
          }

          // Gift card redemption: the cards were locked and checked before the
          // counter (station 1.10, D2). Their balances are deducted here, and
          // the transaction rows are written here too, because they point at
          // the sale that the insert above created.
          for (const redemption of giftCardRedemptions) {
            await tx.update(giftCards)
              .set({ currentBalance: toDbAmount(redemption.newBalance, currency, { integerDigits: 11 }), status: redemption.newStatus })
              .where(and(eq(giftCards.id, redemption.giftCardId), eq(giftCards.tenantId, session.user.tenantId)))

            // One row of the transaction per tender of the card: the balance
            // that is left after the tender is the balance of the row, so the
            // history of the card shows every tender of the sale.
            for (const tender of redemption.tenders) {
              await tx.insert(giftCardTransactions).values({
                tenantId: session.user.tenantId,
                giftCardId: redemption.giftCardId,
                type: 'redemption',
                amount: toDbAmount(tender.amount, currency, { integerDigits: 11 }),
                balanceAfter: toDbAmount(tender.balanceAfter, currency, { integerDigits: 11 }),
                saleId: newSale.id,
                createdBy: userId,
              })
            }
          }

            // Handle customer credit transactions (RLS scopes inside transaction)
            let overpaymentCredited = 0
            if (customerId) {
              // The customer row was locked before the counter, so concurrent sales cannot
              // both spend the same credit. The row is read again only when this request
              // changes the balance of the customer: a stronger lock here would be an upgrade
              // after the counter (station 1.10, F4).
              let customer: typeof customers.$inferSelect | undefined
              if (customerRowChanges) {
                const customerQuery = tx
                  .select()
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                const [lockedCustomerRow] = await customerQuery.for('update')
                customer = lockedCustomerRow
              }

            if (customer) {
              let newBalance = moneyNumber(customer.balance, currency)

              // Deduct credit if used (re-verify against the locked balance)
              if (creditUsed > 0) {
                if (compareMoney(newBalance, creditUsed, currency) < 0) {
                  throw new Error('INSUFFICIENT_CREDIT')
                }
                newBalance = moneyNumber(subMoney(newBalance, creditUsed, currency), currency)
                await tx.insert(customerCreditTransactions).values({
                  tenantId: session.user.tenantId,
                  customerId,
                  type: 'use',
                  amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
                  balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                  referenceType: 'sale',
                  referenceId: newSale.id,
                  notes: `Payment for ${invoiceNo}`,
                  createdBy: userId,
                })
              }

              // Add overpayment as credit (only if customer requested)
              if (overpayment > 0 && addOverpaymentToCredit) {
                overpaymentCredited = overpayment
                newBalance = moneyNumber(addMoney(newBalance, overpayment, currency), currency)
                await tx.insert(customerCreditTransactions).values({
                  tenantId: session.user.tenantId,
                  customerId,
                  type: 'overpayment',
                  amount: toDbAmount(overpayment, currency, { integerDigits: 11 }),
                  balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                  referenceType: 'sale',
                  referenceId: newSale.id,
                  notes: `Overpayment from ${invoiceNo}`,
                  createdBy: userId,
                })
              }

              // Update customer balance if changed
              if (creditUsed > 0 || (overpayment > 0 && addOverpaymentToCredit)) {
                await tx.update(customers)
                  .set({
                    balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    updatedAt: new Date(),
                  })
                  .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))
              }
            }
          }

            // Auto-create gift cards for gift card items sold
            //
            // The cards are issued by the shared helper, inside the
            // transaction of the sale: the liability the voucher of the sale
            // books is the liability of a card that exists.
            const generatedGiftCards: { cardNumber: string; balance: number }[] = isReturn
              ? []
              : await issueGiftCardsForSale({
                  tx,
                  tenantId: session.user.tenantId,
                  userId,
                  saleId: newSale.id,
                  customerId: customerId || null,
                  currency,
                  lines: expandedCartItems.map((cartItem) => ({
                    itemId: cartItem.itemId,
                    unitPrice: cartItem.unitPrice,
                    quantity: cartItem.quantity,
                  })),
                  giftCardItemIds,
                })

            // Station 3.4 (decision D3): the split of the refund, one share
            // per method of the original sale.
            const refundShares: { method: string; amount: string }[] = []

            // Station 3.4 (decision D4): the money that is paid back and the
            // part of the return that is not money. The plan of the return
            // holds both: the money that was never handed over is never paid
            // back, and the rest of the return reduces what the customer still
            // owes (or goes to the store credit of the customer).
            // A refund to the credit of the customer keeps its own path
            // (decision D3): the whole refund goes to the credit of the
            // customer, that is where the money goes, not a split.
            const zeroText = roundMoney('0', currency)
            const moneyPartText = returnPlan?.moneyTotal ?? zeroText
            // Station 3.4 (decision D4): a refund that goes to the store credit
            // of the customer never pays out money. The part of the return
            // that was really paid for becomes store credit, and the part the
            // customer never paid reduces what the customer still owes on the
            // sale: the debt of the customer is never turned into spendable
            // money. The screen of the return runs the same function over the
            // same plan, so the two never disagree.
            // Station 4.11: the share of the return that a deposit funded is
            // money of the customer that waits in the deposit: it never
            // reaches the drawer and it never becomes store credit before the
            // staff choose it. Only the rest of the return follows the path of
            // station 3.4, so the money of the deposit is never counted twice.
            const depositFreeText = subMoney(txRefundAmountText, depositShareText, currency)
            const refundPathTotalText = compareMoney(depositFreeText, '0', currency) > 0 ? depositFreeText : zeroText
            const storeCreditPlan = effectiveRefundMethod === 'credit' && returnPlan
              ? computeStoreCreditRefundPlan({
                  plan: returnPlan,
                  returnTotal: refundPathTotalText,
                  saleTotal: returnSaleTotalText,
                  currency,
                })
              : null
            // The part of the return that reduces what the customer still owes.
            const receivablePartText = storeCreditPlan
              ? storeCreditPlan.receivableTotal
              : returnPlan?.receivableTotal ?? zeroText
            // The part of the return that goes to the store credit of the
            // customer. On the classic path (a sale that was paid in money)
            // the store credit is written with the share of the refund, so
            // this part stays empty there.
            const storeCreditPartText = storeCreditPlan
              ? (storeCreditPlan.classic ? zeroText : storeCreditPlan.storeCreditTotal)
              : returnPlan?.storeCreditTotal ?? zeroText

            // Station 3.4 (decision D3): the cashier chooses the split of the
            // refund and the server enforces it. When the request carries no
            // split, the server spreads the money that is paid back over the
            // tenders of the original sale in the proportion each of them paid.
            // Station QA (fix round 1, item 4): the shares are read after the
            // block, because the method of the return is decided from them.
            const sharesByMethod = new Map<string, string>()
            if (isReturn && compareMoney(txRefundAmountText, '0', currency) > 0) {
              let shares: { method: string; amount: string }[] = []
              // An explicit single-method split refund must meet the same receipt
              // cap as a tender list, even when the entire invoice is unpaid.
              // A manual return has no invoice behind it: its channel is the
              // method the cashier picked alone, never a split sent by the
              // request.
              const requestedShares = !returnAgainst
                ? undefined
                : bodyRefundTenders?.length ? bodyRefundTenders
                  : returnPart && isRefundMethod(refundMethod) && refundMethod !== 'credit' && refundAmount !== undefined
                    ? [{ method: refundMethod, amount: refundAmount }]
                    : undefined

              if (effectiveRefundMethod === 'credit') {
                // The classic path (decision D3): the whole refund goes to the
                // store credit of the customer, as it did before D4. On the
                // D4 path the store credit is written below, with the part
                // that was really paid, and the unpaid part of the return
                // reduces the receivable of the customer.
                shares = storeCreditPlan?.classic
                  ? [{ method: 'credit', amount: refundPathTotalText }]
                  : []
              } else if (requestedShares) {
                const checked = validateRefundSplit({
                  shares: requestedShares.map((share) => ({
                    method: share.method,
                    amount: moneyText(share.amount, currency),
                  })),
                  refundableTenders,
                  // Station 3.4 (decision D4): the split adds up to the money
                  // that is paid back, not to the whole return. The rest of
                  // the return is not money: it reduces what the customer
                  // still owes.
                  refundAmount: moneyPartText,
                  currency,
                })

                if (!checked.ok) {
                  return {
                    errorResponse: NextResponse.json(
                      { error: checked.error.message, code: checked.error.code },
                      { status: 400 },
                    ),
                  }
                }

                shares = checked.shares
              } else if (compareMoney(moneyPartText, '0', currency) > 0 && refundChannels.length > 0) {
                // The proportional split of the money that is paid back. The
                // split the server makes on its own goes through the same
                // check as the split the cashier makes: a share is never more
                // than what is left of the tender it belongs to, and the
                // shares add up exactly to the money that is paid back.
                const checked = validateRefundSplit({
                  shares: splitRefundByTender(moneyPartText, refundChannels, currency),
                  refundableTenders,
                  refundAmount: moneyPartText,
                  currency,
                })

                if (!checked.ok) {
                  return {
                    errorResponse: NextResponse.json(
                      { error: checked.error.message, code: checked.error.code },
                      { status: 400 },
                    ),
                  }
                }

                shares = checked.shares
              } else {
                // Station 3.4 (decision D4): the sale was paid with money that
                // was never handed over (a sale that was put on the account of
                // a customer, or a sale that was paid with the store credit of
                // the customer). Nothing is paid back in money: the whole
                // return reduces what the customer still owes, or goes to the
                // store credit of the customer.
                shares = []
              }

              // Station 3.4 (decision D3): a cash refund has to fit the cash
              // that is in the drawer of the shift. The drawer is read with the
              // engine of the shift, fed the same way as the close of the
              // shift feeds it, so the figure of the close and the figure of
              // this check can never drift. The shift row is locked FOR
              // UPDATE before this point (the shift is the first lock of this
              // write), so no sale of the shift can slip in between the
              // reading of the drawer and the writing of the refund.
              // A manual return of the POS is a refund like the return that
              // answers an invoice: the cash of the drawer is the cash of a
              // shift of the cashier, so it needs one too.
              if((returnPart||isManualReturn)&&!effectiveShiftId&&shares.some(share=>share.method==='cash'&&compareMoney(share.amount,'0',currency)>0))
                refuse('Shift closed',409)
              if (effectiveShiftId) {
                const cashShare = sumMoney(
                  shares
                    .filter((share) => share.method === 'cash')
                    .map((share) => share.amount),
                  currency,
                )

                if (compareMoney(cashShare, '0', currency) > 0) {
                  const shiftEntry = await loadShiftDrawerEntry(
                    tx,
                    session.user.tenantId,
                    effectiveShiftId,
                  )

                  if((returnPart||isManualReturn)&&!shiftEntry)refuse('Shift closed',409)
                  if (shiftEntry) {
                    const drawer = await computeShiftDrawerSummary({
                      db: tx,
                      tenantId: session.user.tenantId,
                      entry: shiftEntry,
                      currency,
                      // The return of this transaction is not part of the
                      // drawer yet: its payment rows and its refund rows are
                      // written below.
                      excludeSaleId: newSale.id,
                    })

                    if (compareMoney(cashShare, drawer.expectedCash, currency) > 0) {
                      // The return is refused as a whole: the write is rolled
                      // back, so nothing of this return is kept (the sale
                      // row, the payment rows and the refund rows).
                      throw new AbortWrite(
                        NextResponse.json(
                          {
                            error: 'The cash refund is more than the cash in the drawer of the shift',
                            code: 'REFUND_CASH_EXCEEDS_DRAWER',
                            requestedCash: cashShare,
                            availableCash: drawer.expectedCash,
                          },
                          { status: 400 },
                        ),
                      )
                    }
                  }
                }
              }

              // Station 3.4 (decision D3): one share per method. The shares of
              // the same method are added up, so a method is written once: one
              // negative payment row and one refund row per method.
              for (const share of shares) {
                if (compareMoney(share.amount, '0', currency) <= 0) continue
                sharesByMethod.set(
                  share.method,
                  addMoney(
                    sharesByMethod.get(share.method) ?? roundMoney('0', currency),
                    share.amount,
                    currency,
                  ),
                )
              }

              for (const [shareIndex, [shareMethod, shareAmount]] of [...sharesByMethod.entries()].entries()) {
                const share = { method: shareMethod, amount: shareAmount }

                if (share.method === 'credit') {
                  // The store credit of the customer is restored.
                  if (!customerId) {
                    return {
                      errorResponse: NextResponse.json(
                        { error: 'A customer is required to restore the store credit', code: 'REFUND_CREDIT_NEEDS_CUSTOMER' },
                        { status: 400 },
                      ),
                    }
                  }

                  // Use row lock to prevent race conditions on credit balance update - RLS scopes
                  const [refundCustomer] = await tx
                    .select()
                    .from(customers)
                    .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))
                    .for('update')

                  if (!refundCustomer) refuse('Customer not found', 400)
                  if (refundCustomer) {
                    const newBalance = moneyNumber(
                      addMoney(refundCustomer.balance || '0', share.amount, currency),
                      currency,
                    )
                    await tx.insert(customerCreditTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'refund',
                      amount: toDbAmount(share.amount, currency, { integerDigits: 11 }),
                      balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                      referenceType: 'return',
                      referenceId: newSale.id,
                      notes: `Refund from ${invoiceNo}`,
                      createdBy: userId,
                    })

                    await tx.update(customers)
                      .set({
                        balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                        updatedAt: new Date(),
                      })
                      .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))
                  }
                } else {
                  // Issue 7: Create payment record for cash/card refunds (negative amount for audit trail)
                  await tx.insert(payments).values(paymentInsert({
                    tenantId: session.user.tenantId,
                    saleId: newSale.id,
                    branchId: newSale.branchId,
                    // The money a refund takes out of the drawer of the shift
                    // the return happens in (owner decision B).
                    posOpeningEntryId: effectiveShiftId ?? null,
                    // Negative to indicate money out
                    amount: toDbAmount(subMoney('0', share.amount, currency), currency, { integerDigits: 11 }),
                    method: share.method as PaymentMethod,
                    receivedBy: userId,
                    // The order of the shares, so the tenders of the return
                    // are read in the order they were paid back in.
                    sortOrder: shareIndex,
                  }))
                }

                // 8K: Insert refund audit record, one per method
                await tx.insert(refunds).values(refundInsert({
                  tenantId: session.user.tenantId,
                  saleId: newSale.id,
                  branchId: newSale.branchId,
                  originalSaleId: returnAgainst || null,
                  amount: toDbAmount(share.amount, currency, { integerDigits: 11 }),
                  method: share.method,
                  processedBy: userId,
                  reason: `Return ${newSale.invoiceNo}${returnAgainst ? ' against original sale' : ''}`,
                }))

                refundShares.push(share)
              }

              // Station 3.4 (decision D4): the part of the return that is not
              // money and that goes to the store credit of the customer. It
              // is written like a refund to the credit: the balance of the
              // customer grows and the row of the history says where it comes
              // from. The part that reduces what the customer still owes is
              // not money either, but it never touches the balance of the
              // customer: it is the receivable of the sale that goes down.
              if (compareMoney(storeCreditPartText, '0', currency) > 0) {
                if (!customerId) {
                  return {
                    errorResponse: NextResponse.json(
                      { error: 'A customer is required to restore the store credit', code: 'REFUND_CREDIT_NEEDS_CUSTOMER' },
                      { status: 400 },
                    ),
                  }
                }

                // The row of the customer is already locked by this
                // transaction, so the balance cannot change under it.
                const [creditCustomer] = await tx
                  .select()
                  .from(customers)
                  .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))
                  .for('update')

                if (!creditCustomer) refuse('Customer not found', 400)
                if (creditCustomer) {
                  const newBalance = moneyNumber(
                    addMoney(creditCustomer.balance || '0', storeCreditPartText, currency),
                    currency,
                  )
                  await tx.insert(customerCreditTransactions).values({
                    tenantId: session.user.tenantId,
                    customerId,
                    type: 'refund',
                    amount: toDbAmount(storeCreditPartText, currency, { integerDigits: 11 }),
                    balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    referenceType: 'return',
                    referenceId: newSale.id,
                    notes: `Refund from ${invoiceNo}`,
                    createdBy: userId,
                  })

                  await tx.update(customers)
                    .set({
                      balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                      updatedAt: new Date(),
                    })
                    .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))
                }

                // The audit row of the part that went to the credit of the
                // customer. The store credit is not money of the drawer, so
                // the engine of the shift keeps it out of the drawer.
                await tx.insert(refunds).values(refundInsert({
                  tenantId: session.user.tenantId,
                  saleId: newSale.id,
                  branchId: newSale.branchId,
                  originalSaleId: returnAgainst || null,
                  amount: toDbAmount(storeCreditPartText, currency, { integerDigits: 11 }),
                  method: 'credit',
                  processedBy: userId,
                  reason: `Return ${newSale.invoiceNo}${returnAgainst ? ' against original sale' : ''}`,
                }))
              }
          }

            // Station QA (fix round 1, item 4): the method of the return is
            // the method of the money that was paid back. The header of the
            // row of the return used to say 'cash' for every return, so a
            // refund to the credit of the customer was shown as a cash
            // refund, and a return that only reduced the debt of the customer
            // was shown as a credit refund too. The shares are known here, so
            // the header is written with the real method, and the answer
            // carries the row that was really written.
            if (isReturn) {
              const method = methodOfReturn(
                [...sharesByMethod.entries()].map(([shareMethod, shareAmount]) => ({
                  method: shareMethod,
                  amount: shareAmount,
                })),
                storeCreditPartText,
                currency,
                // A return that paid nothing back keeps the method of the
                // original sale: it did not pay out money, it only reduced
                // what the customer still owes.
                originalSalePaymentMethod ?? effectiveRefundMethod,
              )
              if (method !== saleRow.paymentMethod) {
                const [updatedSale] = await tx
                  .update(sales)
                  .set({ paymentMethod: method })
                  .where(and(eq(sales.tenantId, session.user.tenantId), eq(sales.id, saleRow.id)))
                  .returning()
                if (updatedSale) saleRow = updatedSale
              }
            }

            // === LOYALTY PROGRAM INTEGRATION ===
            if (customerId && !isReturn) {
              // F6: the active program was read before the counter, because the lock of
              // the customer row depends on it. It is not read again here.
              const activeLoyalty = activeLoyaltyProgram

              if (activeLoyalty) {
                // Fetch tiers for this program
                const tiers = await tx
                  .select()
                  .from(loyaltyTiers)
                  .where(and(
                    eq(loyaltyTiers.tenantId, session.user.tenantId),
                    eq(loyaltyTiers.isActive, true)
                  ))

                // Get current customer data. The row was already locked for update
                // before the counter (F6), so the lock is never upgraded here.
                const [currentCustomer] = await tx
                  .select()
                  .from(customers)
                  .where(and(
                    eq(customers.id, customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))

                if (currentCustomer) {
                  let currentPoints = currentCustomer.loyaltyPoints || 0
                  let currentTier = currentCustomer.loyaltyTier || 'bronze'

                  // 1. Process redemption FIRST (before earning to prevent inflation)
                  if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                    // F3: the points were checked under the lock of the customer row, so the
                    // whole amount that was discounted is redeemed. A lower balance here means
                    // the row was changed without the lock: the sale is refused instead of
                    // keeping a discount that was not paid for with points.
                    if (currentPoints < loyaltyPointsRedeemed) {
                      throw new Error('LOYALTY_POINTS_CHANGED')
                    }
                    currentPoints -= loyaltyPointsRedeemed
                    await tx.insert(loyaltyTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'redeem',
                      points: -loyaltyPointsRedeemed,
                      balanceAfter: currentPoints,
                      saleId: newSale.id,
                      notes: `Redeemed ${loyaltyPointsRedeemed} points for ${invoiceNo}`,
                    })
                  }

                  // 2. Calculate and add earned points
                  // Fix #13: Default to 0 if collectionFactor/earnRate are null/undefined to prevent NaN
                  // The factors and the earned points are counts and rates, not money.
                  //
                  // R2 (2026-12-14): a point is a count, and a count is never a
                  // float. The money of the sale is read in the minor units of
                  // the currency and the factors are read as the exact decimals
                  // of the database, so the product is one exact rational and
                  // it is floored once. The float arithmetic lost a point
                  // whenever the product landed just below an integer
                  // (`1 × 0.29 × 100` is `28.999999999999996` in binary
                  // floating point and `29` in decimal).
                  const customerTier = tiers.find(t => t.tier === currentTier)
                  const earnRate = customerTier ? customerTier.earnRate : '1'
                  const saleAmount = absMoney(moneyText(finalTotal, currency), currency)
                  const earnedPoints = loyaltyEarnedPoints(
                    saleAmount,
                    activeLoyalty.collectionFactor,
                    earnRate,
                    currency,
                  )

                  if (earnedPoints > 0) {
                    currentPoints += earnedPoints
                    await tx.insert(loyaltyTransactions).values({
                      tenantId: session.user.tenantId,
                      customerId,
                      type: 'earn',
                      points: earnedPoints,
                      balanceAfter: currentPoints,
                      saleId: newSale.id,
                      notes: `Earned ${earnedPoints} points from ${invoiceNo}`,
                    })
                  }

                  // 3. Check for tier upgrade
                  const sortedTiers = [...tiers].sort((a, b) => b.minPoints - a.minPoints)
                  for (const tier of sortedTiers) {
                    if (currentPoints >= tier.minPoints) {
                      currentTier = tier.tier
                      break
                    }
                  }

                  // 4. Update customer loyalty data
                  if (earnedPoints > 0 || (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0)) {
                    await tx.update(customers)
                      .set({
                        loyaltyPoints: currentPoints,
                        loyaltyTier: currentTier as 'bronze' | 'silver' | 'gold' | 'platinum',
                        updatedAt: new Date(),
                      })
                      .where(and(
                        eq(customers.id, customerId),
                        eq(customers.tenantId, session.user.tenantId),
                      ))
                  }
                } else if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                  // F3: the row was locked and checked above, so it must be here. Without it the
                  // redemption cannot be written and the discount would stay on the sale.
                  throw new Error('LOYALTY_CUSTOMER_NOT_FOUND')
                }
              } else if (loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
                // F3: the discount was priced with an active program. Without one the redemption
                // cannot be written, so the sale must not keep the discount.
                throw new Error('LOYALTY_PROGRAM_NOT_ACTIVE')
              }
            }

            // Handle loyalty point reversal and redemption restoration for returns
            if (isReturn && returnAgainst && customerId) {
              // Find loyalty transactions from the original sale
              const originalLoyaltyTxns = await tx
                .select()
                .from(loyaltyTransactions)
                .where(and(
                  eq(loyaltyTransactions.tenantId, session.user.tenantId),
                  eq(loyaltyTransactions.customerId, customerId),
                  eq(loyaltyTransactions.saleId, returnAgainst),
                  inArray(loyaltyTransactions.type, ['earn', 'redeem']),
                ))

              if (originalLoyaltyTxns.length > 0) {
                const totalEarnedFromOriginal = originalLoyaltyTxns
                  .filter(row => row.type === 'earn').reduce((sum, row) => sum + row.points, 0)
                const totalRedeemedFromOriginal = originalLoyaltyTxns
                  .filter(row => row.type === 'redeem').reduce((sum, row) => sum - row.points, 0)
                // Issue #17: Calculate proportional reversal based on return amount vs original sale total
                // The proportion drives a number of points; it is not a money amount.
                //
                // R2 (2026-12-14): the reversal is CUMULATIVE. The target is the
                // points the whole of what was returned so far takes back, and
                // only the part that the earlier returns did not take is taken
                // now. The float arithmetic reversed every return on its own
                // and floored every one of them, so three returns of a third
                // each reversed 3 + 3 + 3 = 9 of the 10 points the sale earned
                // and the customer kept a point that was never his.
                // Reuse the non-void returns already read with branch scope lifted.
                const cumulativeReturnedTotal = sumMoney(
                  [
                    ...priorLoyaltyReturns.map((row) => absMoney(row.total, currency)),
                    absMoney(txRefundAmountText, currency),
                  ],
                  currency,
                )

                // The points the earlier returns already took back. The row of a
                // reversal names the return it belongs to, so the rows of the
                // returns against this sale are the ones to read.
                const returnIds = priorLoyaltyReturns.map((row) => row.id)
                const priorAdjustments = returnIds.length > 0
                  ? await tx
                      .select({ type: loyaltyTransactions.type, points: loyaltyTransactions.points })
                      .from(loyaltyTransactions)
                      .where(and(
                        eq(loyaltyTransactions.tenantId, session.user.tenantId),
                        eq(loyaltyTransactions.customerId, customerId),
                        inArray(loyaltyTransactions.type, ['reversal', 'restore']),
                        inArray(loyaltyTransactions.saleId, returnIds),
                      ))
                  : []
                // Station 3.4 (loyalty returns): the goods that came back so far,
                // the basis of both the points that are restored and the points
                // that are reversed when the original sale was paid partly with
                // points (the money that was left after the redemption is not
                // the value of the goods).
                // The two sides of the proportion of the points, read in the
                // same space: the goods of the sale before the redemption, and
                // the goods that came back so far (this return included).
                const cumulativeReturnedLineTotal = absMoney(loyaltyLineReturnedText, currency)
                const loyaltyLineBase = absMoney(loyaltyLineBaseText, currency)

                const alreadyReversed = priorAdjustments
                  .filter(row => row.type === 'reversal').reduce((sum, row) => sum + Math.abs(row.points), 0)
                const alreadyRestored = priorAdjustments
                  .filter(row => row.type === 'restore').reduce((sum, row) => sum + row.points, 0)

                // The target is never more than the points the sale earned, and
                // only the part that is still owed is taken now.
                const reversalTarget = loyaltyPointsProportionApplies
                  ? reversalTargetPoints(
                      totalEarnedFromOriginal,
                      cumulativeReturnedLineTotal,
                      loyaltyLineBase,
                      currency,
                    )
                  : reversalTargetPoints(
                      totalEarnedFromOriginal,
                      cumulativeReturnedTotal,
                      absMoney(originalLoyaltySaleTotal, currency),
                      currency,
                    )
                const pointsToReverse = Math.max(0, reversalTarget - alreadyReversed)

                // Station 3.4 (loyalty returns): the points that come back are
                // the points the goods that come back were paid with. The
                // proportion runs on the goods of the sale (before the
                // redemption), it is cumulative over the returns of the sale and
                // it is capped at the points the sale redeemed, so the points
                // of a sale that was paid with points only are restored in the
                // proportion of what comes back too.
                const restoreTarget = allOriginalLinesReturned
                  ? totalRedeemedFromOriginal
                  : loyaltyPointsProportionApplies
                    ? reversalTargetPoints(
                        totalRedeemedFromOriginal,
                        cumulativeReturnedLineTotal,
                        loyaltyLineBase,
                        currency,
                      )
                    : reversalTargetPoints(
                        totalRedeemedFromOriginal,
                        cumulativeReturnedTotal,
                        absMoney(originalLoyaltySaleTotal, currency),
                        currency,
                      )
                const pointsToRestore = Math.max(0, restoreTarget - alreadyRestored)

                if (pointsToReverse > 0 || pointsToRestore > 0) {
                  // The row of the customer was already locked for update after the
                  // original sale and before the counter (F7), so the lock is never
                  // upgraded here.
                  const [currentCustomer] = await tx
                    .select()
                    .from(customers)
                    .where(and(
                      eq(customers.id, customerId),
                      eq(customers.tenantId, session.user.tenantId),
                    ))

                  if (currentCustomer) {
                    let newPoints = currentCustomer.loyaltyPoints || 0
                    if (pointsToReverse > 0) {
                      newPoints = Math.max(0, newPoints - pointsToReverse)
                      await tx.insert(loyaltyTransactions).values({
                        tenantId: session.user.tenantId,
                        customerId,
                        type: 'reversal',
                        points: -pointsToReverse,
                        balanceAfter: newPoints,
                        saleId: newSale.id,
                        notes: `Reversed ${pointsToReverse} points due to return ${invoiceNo}`,
                      })
                    }
                    if (pointsToRestore > 0) {
                      newPoints += pointsToRestore
                      await tx.insert(loyaltyTransactions).values({
                        tenantId: session.user.tenantId,
                        customerId,
                        type: 'restore',
                        points: pointsToRestore,
                        balanceAfter: newPoints,
                        saleId: newSale.id,
                        notes: `Restored ${pointsToRestore} redeemed points for ${invoiceNo}`,
                      })
                    }
                    await tx.update(customers)
                      .set({
                        loyaltyPoints: newPoints,
                        updatedAt: new Date(),
                      })
                      .where(and(
                        eq(customers.id, customerId),
                        eq(customers.tenantId, session.user.tenantId),
                      ))
                  }
                }
              }
            }

            if(part?.last && restaurant) await finishSplit(tx as unknown as TenantDb,scopeOf(session),restaurant.order,restaurant.lines,userId)
            // Auto-post to General Ledger
            {
              // One UTC posting date for both vouchers of this transaction: a
              // clock that crosses midnight after the first insert must not
              // split the gift face and the retained settlement across days.
              const postingDate = new Date().toISOString().split('T')[0]
              // Separate gift card items from regular items for GL posting
              const giftCardItems = txCartItems.filter((ci) => giftCardItemIds.has(ci.itemId))
              const giftCardItemTotal = moneyNumber(sumMoney(giftCardItems.map((ci) => ci.total), currency), currency)
              const regularTotal = moneyNumber(subMoney(txTotal, giftCardItemTotal, currency), currency)
              const deliveryFee = saleDeliveryFee
              const hasDeliveryFee = compareMoney(deliveryFee ?? '0', '0', currency) > 0

              // A legacy gift-card sale retaining an excess posts a sale
              // voucher and a gift-card sale voucher in this transaction: read
              // one configuration and declare the gift-card voucher accounts
              // on this transaction before the sale voucher writes, so both
              // vouchers' accounts are locked together in identifier order
              // with one fiscal year.
              const retainedGiftCardSale = !isReturn && !part && giftCardItemTotal > 0 && overpaymentCredited > 0
              // The gift face is carried as a liability on every sale path:
              // single tender, tender list and split part. Its inclusive tax
              // is separated once from the sale voucher's tax; the standalone
              // gift-card voucher (when used) carries the face gross.
              const giftFaceSeparatedSaleTax = !isReturn && giftCardItemTotal > 0
                ? giftFaceSeparatedSaleGlTax(
                    perItemTax,
                    txCartItems.map((line) => giftCardItemIds.has(line.itemId)),
                    currency,
                  )
                : null
              const saleGlTax = giftFaceSeparatedSaleTax ? giftFaceSeparatedSaleTax.tax : txTax
              const saleGlTaxBreakdown: (TaxBreakdownItem | TaxBreakdownJson)[] | null =
                giftFaceSeparatedSaleTax ? giftFaceSeparatedSaleTax.taxBreakdown : txTaxBreakdown
              const postingConfig = retainedGiftCardSale
                ? await getAccountingConfig(tx, session.user.tenantId)
                : undefined
              let retainedGiftCardAccounts: { paymentAccountId: string; liabilityAccountId: string } | undefined
              if (retainedGiftCardSale && postingConfig?.autoPostSales && postingConfig.currentFiscalYearId) {
                retainedGiftCardAccounts = await resolveGiftCardSaleAccountIds(
                  tx,
                  session.user.tenantId,
                  effectivePaymentMethod,
                  postingConfig,
                )
                planGLPosting(tx, {
                  fiscalYearIds: [postingConfig.currentFiscalYearId],
                  accountIds: [
                    retainedGiftCardAccounts.paymentAccountId,
                    retainedGiftCardAccounts.liabilityAccountId,
                  ].sort(),
                })
              }

              // Calculate COGS for regular (non-gift-card) items (also needed for returns to reverse COGS)
              //
              // Station 3.4: the cost of the goods of the cart is exact decimal
              // TEXT at the decimals of the currency, from the sum of the
              // money module to the voucher of the sale. It is never carried
              // as a float: a third decimal of a Kuwaiti dinar would be lost
              // on the way (fix round 3, item 9).
              const totalCOGS = lockedUomPlan || persistedLineCogs.length > 0
                ? sumMoney(persistedLineCogs, currency)
                : sumMoney(txCartItems.map((ci) => {
                    if (giftCardItemIds.has(ci.itemId)) return '0'
                    if(returnPart)return restored.get(ci.originalSaleItemId!)?.cost??'0'
                    if(part)return part.lines.find(l=>l.restaurantOrderItemId===restaurant!.ordered[ci.cartIndex].fields.restaurantOrderItemId)?.allocatedCost??'0'
                    // A return line with no linked original sale (manual
                    // return) reverses the cost only when its stock really
                    // moves: a tracked item or the ingredients of its recipe.
                    const meta = ci.itemId ? cogsItemById.get(ci.itemId) : undefined
                    const recipeImpact = Boolean(ci.itemId && recipeStockItemIds.has(ci.itemId.toLowerCase()))
                    const stockImpact = Boolean(meta && !meta.isGiftCard && (meta.trackStock || recipeImpact))
                    return stockImpact && meta
                      ? mulMoney(meta.costPrice, Math.abs(ci.quantity), currency)
                      : '0'
                  }), currency)

              // Station 3.4: a sale that is paid with several tenders is one
              // voucher. The tenders are debited on the account of their own
              // method, the change leaves the cash account, and the money of
              // the gift card items of the sale is credited to the liability
              // of the gift cards instead of the revenue. The tenders are
              // never taken off the amount of the gift card items: the money
              // of the gift card items is paid by the tenders of the sale,
              // and the liability of the gift cards is what the sale creates.
              const saleCreditAmount = addMoney(creditUsed, appliedDeposit, currency)
              let creditAllocations: { accountId: string; amount: string }[] | undefined
              // The accounts of the money of the deposit that the sale applies
              // are part of the plan of the locks of the transaction.
              const depositAccounts: string[] = []
              if (checkout?.allocations.length) {
                const settings = await readCustomerAdvancesAccount(tx, session.user.tenantId)
                if (settings?.autoPostSales) {
                  creditAllocations = []
                  for (const { event, amount } of checkout.allocations) {
                    if (event.postingState === 'posted') {
                      // The money of a collection that WAS booked is the money
                      // of the liability of the customer: only the share of the
                      // receipts that were booked is debited on the account of
                      // the advance, and that account is never debited without
                      // the credit that booked it.
                      if (!event.advanceAccountId) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
                      creditAllocations.push({ accountId: event.advanceAccountId, amount })
                      depositAccounts.push(event.advanceAccountId)
                      continue
                    }
                    // The money of a collection that was never booked is booked
                    // as the money that came in, on the account it came in
                    // through: no liability is invented for a collection that
                    // never had one. The drawer carries the money of the
                    // drawer, and the bank carries the money of the bank.
                    const tender = await depositCollectionAccount(tx, session.user.tenantId, currency,
                      event.method, event.tenderAccountId)
                    if (!tender) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
                    creditAllocations.push({ accountId: tender, amount })
                    depositAccounts.push(tender)
                  }
                  if (creditUsed > 0) {
                    if (!settings.advanceAccountId) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
                    creditAllocations.push({ accountId: settings.advanceAccountId, amount: moneyText(creditUsed, currency) })
                    depositAccounts.push(settings.advanceAccountId)
                  }
                }
              }
              // The accounts the checkout of the deposit writes are taken with
              // the accounts of the voucher of the sale: every account of the
              // ledger is then locked once, in the order of its identifier
              // (docs/pospay/LOCK_ORDER.md).
              if (checkout) {
                await planDepositCheckoutPosting(tx, session.user.tenantId, checkout, appointment?.excess?.method,
                  currency, depositAccounts)
              }
              // Station 4.11: the money of the deposit of the appointment goes
              // back to the deposit when the sale it paid for is returned.
              // The customer is owed it, and the salon decides afterwards how
              // it is paid out: the money of a deposit never leaves the drawer
              // of the till.
              const depositRefundLegs = isReturn && depositReturn?.allocations.length
                ? await depositReturnLegs(tx as unknown as TenantDb, session.user.tenantId, currency,
                  depositReturn.allocations)
                : []
              const returnBranch = newSale.branchId ?? depositReturn?.deposit?.collectingBranchId ?? null
              if (isReturn && depositReturn?.deposit && returnBranch && depositReturn.allocations.length) {
                await restoreDepositOnReturn(tx, {
                  tenantId: session.user.tenantId, deposit: depositReturn.deposit,
                  allocations: depositReturn.allocations, saleId: newSale.id, branchId: returnBranch,
                  actorId: userId, now: new Date(), currency,
                })
              }
              // Station 5.2: the accepted service of the invoice or the actual
              // service reversal of the return is passed to the voucher. A
              // legacy invoice without any service snapshot passes nothing and
              // keeps its legacy voucher shape.
              const saleServicePosting: string | undefined = isReturn
                ? (returnServiceEvidence?.hasPositiveService
                    ? returnServiceReversal
                    : (returnHadServiceSnapshot ? roundMoney('0', currency) : undefined))
                : (restaurant
                    ? (part
                        ? (part.serviceAmount ?? undefined)
                        : (restaurant.service.available ? restaurant.service.amount : undefined))
                    : undefined)
              const originalServicePosting = isReturn
                ? (returnServicePosting?.originalPosting ?? null)
                : null
              // The excess-only settlement voucher is reserved for a sale made
              // of gift cards alone, with no other economic leg: delivery (even
              // when a discount offsets it), service, tip, discount, loyalty,
              // cost of goods or credit/deposit settlement keeps the ordinary
              // voucher path so its own posting is never suppressed.
              const allLinesAreGiftCards = txCartItems.length > 0 && txCartItems.every((line) =>
                giftCardItemIds.has(line.itemId)
                && compareMoney(line.discount, '0', currency) === 0)
              const retainedGiftCardSettlementOnly = retainedGiftCardSale
                && compareMoney(regularTotal, '0', currency) === 0
                && allLinesAreGiftCards
                && compareMoney(deliveryFee ?? '0', '0', currency) === 0
                && compareMoney(txDiscount, '0', currency) === 0
                && compareMoney(saleTipText, '0', currency) === 0
                && compareMoney(saleServicePosting ?? '0', '0', currency) === 0
                && compareMoney(salonLoyaltyRedeemed, '0', currency) === 0
                && compareMoney(totalCOGS, '0', currency) === 0
                && compareMoney(saleCreditAmount, '0', currency) === 0
              if (tenderPlan) {
                await postSaleVoucherToGL({
                  splitInvoice:Boolean(part||returnPart),
                  late:reviewed?.late??binding?.late,
                  tx,
                  tenantId: session.user.tenantId,
                  currency,
                  sale: { id: newSale.id, invoiceNo: newSale.invoiceNo },
                  totals: {
                    subtotal: txSubtotal,
                    tax: saleGlTax,
                    discount: txDiscount,
                    total: txTotal,
                  },
                  tenderPlan,
                  costOfGoodsSold: totalCOGS,
                  creditAmount: saleCreditAmount,
                  creditAllocations,
                  refundAllocations: depositRefundLegs,
                  giftCardItemAmount: giftCardItemTotal,
                  deliveryFee,
                  customerId: customerId || null,
                  costCenterId: costCenterId || null,
                  taxBreakdown: saleGlTaxBreakdown ?? null,
                  isReturn,
                  serviceAmount: saleServicePosting,
                  originalServicePosting,
                })
              } else if (regularTotal > 0 || hasDeliveryFee || isReturn || compareMoney(totalCOGS,"0",currency)>0 ||
                compareMoney(saleServicePosting ?? '0', '0', currency) > 0 || retainedGiftCardSale) {
                // The money of the gift card items is posted by the voucher
                // of the gift cards, so it is taken off the amount the
                // tenders settle. It never goes below zero.
                const deliveryCashChange = hasDeliveryFee ? changeText ?? '0' : '0'
                const netAfterGiftCards = subMoney(
                  subMoney(cashCardAmount, deliveryCashChange, currency), giftCardItemTotal, currency,
                )
                const glAmountPaid = moneyNumber(
                  compareMoney(netAfterGiftCards, '0', currency) < 0 ? '0' : netAfterGiftCards,
                  currency,
                )

                await postSaleToGL(tx, session.user.tenantId, {
                  splitInvoice:Boolean(part||returnPart),
                  saleId: newSale.id,
                  invoiceNumber: newSale.invoiceNo,
                  saleDate: postingDate,
                  subtotal: moneyNumber(subMoney(txSubtotal, giftCardItemTotal, currency), currency),
                  tax: saleGlTax,
                  discount: txDiscount,
                  total: regularTotal,
                  deliveryFee,
                  deliveryFeeReturnAgainst,
                  amountPaid: glAmountPaid,
                  creditAmount: saleCreditAmount,
                  creditAllocations,
                  // 033 FR-013: forward retained overpayment credited to Customer Advances on
                  // mixed gift-card sales as well, so net AR stays 0.000 and the advance
                  // liability is booked once without changing gift-card value.
                  overpaymentCredit: !isReturn && overpaymentCredited > 0
                    ? overpaymentCredited
                    : undefined,
                  ...(postingConfig !== undefined ? { accountingConfig: postingConfig } : {}),
                  ...(retainedGiftCardSettlementOnly ? { excessSettlement: true } : {}),
                  ...(retainedGiftCardAccounts !== undefined
                    ? { preparedPaymentAccountId: retainedGiftCardAccounts.paymentAccountId }
                    : {}),
                  costOfGoodsSold: totalCOGS,
                  paymentMethod: effectivePaymentMethod,
                  // GL-CASH-CHANGE: a single cash tender posts its change as a line
                  // of its own, like a list of tenders. A delivery keeps its own
                  // path: its change is already taken off the amount paid above.
                  // If store credit alone overpays the invoice, keep the original
                  // settlement instead of treating the excess as cash change.
                  changeAmount: !hasDeliveryFee && changeText !== null
                    && compareMoney(changeText, glAmountPaid, currency) <= 0
                    ? changeText : undefined,
                  refundMethod: isReturn ? effectiveRefundMethod : undefined,
                  // Station 3.4 (decision D3): the refund of a sale that was
                  // paid with several tenders is split, and every method gets
                  // its own credit line.
                  refundTenders: isReturn && refundShares.length > 0
                    ? refundShares.map((share) => ({
                        method: share.method,
                        amount: moneyNumber(share.amount, currency),
                      }))
                    : undefined,
                  refundAllocations: depositRefundLegs,
                  // Station 3.4 (decision D4): the part of the return that is
                  // not money: the part that reduces what the customer still
                  // owes and the part that goes to the store credit of the
                  // customer.
                  refundReceivableAmount: isReturn
                    ? moneyNumber(receivablePartText, currency)
                    : undefined,
                  refundStoreCreditAmount: isReturn
                    ? moneyNumber(storeCreditPartText, currency)
                    : undefined,
                  customerId: customerId || null,
                  isReturn,
                  costCenterId: costCenterId || null,
                  taxBreakdown: saleGlTaxBreakdown ?? undefined,
                  serviceAmount: saleServicePosting,
                  originalServicePosting,
                })
              }

              // Post gift card items as liability (not revenue). A sale that
              // is paid with several tenders carries the liability of its
              // gift card items in the voucher of the sale itself.
              if (!tenderPlan && giftCardItemTotal > 0 && !isReturn) {
                await postGiftCardSaleToGL(tx, session.user.tenantId, {
                  saleId: newSale.id,
                  invoiceNumber: newSale.invoiceNo,
                  saleDate: postingDate,
                  amount: giftCardItemTotal,
                  paymentMethod: effectivePaymentMethod,
                  customerId: customerId || null,
                  costCenterId: costCenterId || null,
                  ...(postingConfig !== undefined ? { accountingConfig: postingConfig } : {}),
                  ...(retainedGiftCardAccounts !== undefined ? { preparedAccounts: retainedGiftCardAccounts } : {}),
                })
              }
            }

            if(part?.terminal)await recordAppliedAttempt(tx as unknown as TenantDb,restaurant!.order,
              part.terminal,userId,newSale.id,decision,null,reviewed?.late)

            // Station 4.5 (section 1.6): the reversals of a return are posted
            // inside this transaction, once the return and its lines exist and
            // before the transaction can succeed. A refusal rolls the return,
            // its refund, its stock, its GL, its counter, its idempotency key
            // and the ledger back together.
            if (preparedReturn) {
              await postSalonReversals(tx, preparedReturn, {
                saleId: newSale.id, branchId: newSale.branchId, lineIds: returnLineIds,
              })
            }

            // Station 4.5 (sections 1.2, 1.4 and 1.5): the earnings of a salon
            // invoice are posted inside this transaction, once the invoice, its
            // lines and its performers exist and before the transaction can
            // succeed. A refusal rolls the invoice, its stock, its tender, its
            // GL, its counter, its hold, its idempotency key and the ledger back
            // together.
            if (isSalonSale) {
              const taxFacts = await resolveLineTaxFacts(tx as unknown as TenantDb, {
                tenantId: session.user.tenantId,
                itemIds: salonPostingLines.map((line) => line.itemId),
                taxExempt: customer?.taxExempt === true,
              })

              const posted = await postSalonCommission(tx as unknown as TenantDb, {
                tenantId: session.user.tenantId,
                saleId: newSale.id,
                currency,
                invoiceDiscount: toAmountText(txDiscount),
                loyaltyRedeemed: salonLoyaltyRedeemed,
                operationInstant: salonInstant,
                discountPolicy: restaurant ? 'restaurant' : 'retail',
                lines: salonPostingLines.map((line) => ({
                  lineId: line.lineId,
                  ordinal: line.ordinal,
                  gross: line.gross,
                  quantity: line.quantity,
                  giftCard: line.giftCard,
                  taxFacts: lineTaxFacts(taxFacts, line.itemId),
                  clientTax: line.clientTax,
                })),
              })

              // Every line of a salon invoice carries the staff it was expected
              // to earn for: the people the writer posted an earn for, with their
              // original share. A line nobody earned for carries a checked count
              // of zero and an empty list.
              const earnersByLine = new Map<string, Set<string>>()
              for (const entry of posted.entries) {
                const earners = earnersByLine.get(entry.lineId) ?? new Set<string>()
                earners.add(entry.userId)
                earnersByLine.set(entry.lineId, earners)
              }

              for (const [index, line] of salonPostingLines.entries()) {
                const roster = txCartItems[index]?.performers ?? []
                const expected = roster
                  .filter((performer) => earnersByLine.get(line.lineId)?.has(performer.userId) === true)
                  .map((performer) => ({ userId: performer.userId, shareBps: performer.shareBps }))
                  .sort((left, right) =>
                    left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0,
                  )

                await tx
                  .update(saleItems)
                  .set({
                    salonCommissionExpectedCount: expected.length,
                    salonCommissionExpectedStaff: expected,
                  })
                  .where(and(
                    eq(saleItems.id, line.lineId),
                    eq(saleItems.tenantId, session.user.tenantId),
                  ))
              }
            }

            return {
              // The row that was really written: a return writes its method
              // again once the money that was paid back is known.
              sale: { ...saleRow, generatedGiftCards },
              // The money that is paid back now: the share of the return that
              // a deposit funded goes back to the deposit and waits there for
              // the choice of the staff, so it is never paid out of the drawer
              // (station 4.11).
              refundAmount: moneyNumber(refundPathTotalText, currency),
              // The share of the return that went back to the deposit: the
              // cashier sees it, so nobody pays it twice.
              depositReturned: moneyNumber(depositShareText, currency),
              originalSaleTotal: txOriginalSaleTotal,
              affectedItemIds: [...new Set(txCartItems.map((i) => i.itemId).filter(Boolean))],
            }
          })

          if ('errorResponse' in txResult) {
            return txResult.errorResponse
          }
          const result = txResult.sale
          if(part && restaurant)logAndBroadcast(session.user.tenantId,'restaurant-order','updated',restaurant.order.id,{branchIds:[restaurant.order.branchId]})

          // The activity row of the sale is written inside the transaction (R15), so only
          // the broadcast is left here. It waits for the commit of the write.
          broadcastChange(session.user.tenantId, 'sale', 'created', result.id, undefined, { branchIds: [result.branchId] })
          // WS-3: Broadcast specific item stock updates (not 'all')
          for (const itemId of txResult.affectedItemIds) {
            logAndBroadcast(session.user.tenantId, 'item', 'updated', itemId, { branchIds: [result.branchId] })
          }
          // WS-2: Broadcast warehouse-stock updates
          if (warehouseId) {
            logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [warehouseBranchId] })
          }
          // Broadcast gift card update (payment with gift card)
          if (giftCardId && paymentMethod === 'gift_card') {
            logAndBroadcast(session.user.tenantId, 'gift-card', 'updated', giftCardId)
          }
          // Broadcast gift card creation (gift card items sold)
          if (result.generatedGiftCards?.length) {
            logAndBroadcast(session.user.tenantId, 'gift-card', 'created', result.id)
          }

          // The work order was invoiced inside the transaction; only its broadcast is left.
          if (workOrderId && workOrderBranchId) {
            logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId, branchIds: [workOrderBranchId] })
          }

          // The anomaly and the audit checks run after the commit: they read a sale that
          // is really written, and a replay runs none of them.
          const depositResult = checkout && appointmentSaleId ? await finishDepositCheckout(db, checkout, session, scopeOf(session), {
            saleId: appointmentSaleId, actorId: userId, openingId: effectiveShiftId,
            method: appointment?.excess?.method, usedStoreCredit: creditUsed > 0,
          }) : undefined
          afterCommit.effect = () => {
            depositResult?.publish()
            // AI: Anomaly detection (fire-and-forget)
            if (!isReturn) {
              checkSaleAnomalies(COMPANY_SCOPE, session.user.tenantId, {
                id: result.id,
                invoiceNo: result.invoiceNo,
                subtotal: finalSubtotal,
                discountAmount: finalDiscount,
                taxAmount: finalTax,
                totalAmount: finalTotal,
                createdByName: session.user.name || undefined,
                items: expandedCartItems.map(i => ({
                  itemName: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  costPrice: i.costPrice,
                  // The discount percentage is a percentage, not a money amount.
                  discountPercent: (i.unitPrice * i.quantity) > 0 ? (i.discount / (i.unitPrice * i.quantity)) * 100 : 0,
                })),
              })

              // Integrity audit (fire-and-forget)
              auditSaleIntegrity(result.id, session.user.tenantId)

              // AI: Calculation audit (fire-and-forget)
              auditSaleCalculation({
                id: result.id,
                invoiceNo: result.invoiceNo,
                tenantId: session.user.tenantId,
                subtotal: finalSubtotal,
                discountAmount: finalDiscount,
                taxAmount: part && restaurant ? moneyNumber(restaurant.tax.exclusiveTax, currency) : finalTax,
                deliveryFee: saleDeliveryFee,
                ...(part && {splitSettlement:{tip:saleTipText,loyaltyReduction:salonLoyaltyRedeemed}}),
                totalAmount: finalTotal,
                items: expandedCartItems.map(i => ({
                  itemName: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  discount: i.discount,
                  total: i.total,
                })),
              })

              // AI: Duplicate transaction detection (fire-and-forget)
              checkDuplicateTransaction(COMPANY_SCOPE, session.user.tenantId, {
                id: result.id,
                invoiceNo: result.invoiceNo,
                customerId: customerId || null,
                totalAmount: finalTotal,
                createdAt: new Date(),
              })
            } else {
              // AI: Refund anomaly detection (fire-and-forget)
              if (txResult.refundAmount > 0) {
                checkRefundAnomalies(COMPANY_SCOPE, session.user.tenantId, {
                  id: result.id,
                  saleId: result.id,
                  invoiceNo: result.invoiceNo,
                  refundAmount: txResult.refundAmount,
                  refundMethod: effectiveRefundMethod,
                  originalSaleTotal: txResult.originalSaleTotal,
                  originalSaleDate: new Date().toISOString(),
                  // A manual return has no original sale: there is no original
                  // payment method to compare the refund method with.
                  originalPaymentMethod: returnAgainst ? paymentMethod : undefined,
                  cashierName: session.user.name || undefined,
                })
              }
            }

          }
          // Station 4.11: the money the return paid back now, and the share
          // that went back to the deposit of the booking. The cashier sees
          // both numbers, so nobody pays the same money twice.
          const returnFields = isReturn
            ? { refundAmount: txResult.refundAmount, depositReturned: txResult.depositReturned }
            : {}
          return NextResponse.json({ ...returnFields, ...(part ? {...result,restaurantOrderUpdatedAt,updatedAt:restaurantOrderUpdatedAt,partNo:part.partNo,
            partCount:part.count,allocatedTotal:part.total,remainingTotal:sumMoney(part.remaining,currency),
            ...splitSettlementResult(result.id, part.remaining),completionRequired:false,automaticBatchId} :
            restaurant ? {...result,restaurantOrderUpdatedAt} : checkout ? { ...result, appointmentAdvance: checkout.amount,
              depositRefundDue: depositResult?.refundDue === true,
              // The money the salon still owes on the deposit of this sale: every
              // open request of it, the one that was already open and the one of
              // the excess of the sale.
              depositRefundAmount: depositResult?.refundAmount } : result) })
        }, {
          operationBranch: () => operationBranchId,
          scope: scopeOf(session),
          // Station 4.5, section 1.7: a replay of a return re-authorizes the
          // write it repeats before the stored answer is released. The key, the
          // actor, the membership and the fingerprint were already checked; what
          // is checked here is what may have changed since: the branch of the
          // return, the branch of the original and the register of the origin.
          authorizeReplay: isReturn
            ? async (key) => {
                try {
                  await authorizeReturnReplay(db as unknown as TenantDb, {
                    tenantId: session.user.tenantId,
                    userId,
                    scope: scopeOf(session),
                    resourceId: key.resourceId,
                    branchId: key.branchId,
                    routeResources: key.routeResources,
                  })
                  return null
                } catch (error) {
                  if (error instanceof ReturnReplayRefusal) {
                    return NextResponse.json(
                      { error: error.message, code: error.code },
                      { status: error.status },
                    )
                  }
                  throw error
                }
              }
            : undefined,
        })
    }
    const {value:response,effects}=await withDeferredEffects(()=>binding?execute(binding.db):withTenant(session,execute))
    const publish=()=>{flushEffects(effects);afterCommit.effect?.()}
    if(binding) deferIfCollecting(publish)
    else publish()

    return response
  } catch (error) {
    const conflict = terminalReferenceConflict(request, error)
    if (conflict) return conflict
    if(settlementContext(request)?.late)throw error
    // The write was refused on purpose: the transaction is rolled back and the answer
    // of the route is the one the write produced.
    if (error instanceof AbortWrite) return error.response
    if (error instanceof ServiceChargeMismatch) {
      return NextResponse.json({ error: 'Service charge mismatch', code: error.message }, { status: 409 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // sale is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/sales', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 4.11 (Carbon round 4, finding 7): the refusals of the writes of
    // the deposit are mapped by the shared helper: a conflict of the deposit
    // is a 409, and a refusal of the accounts, of the input or of the policy
    // is a 422. The refusal of the database (P4012, P4017 and the constraint
    // of the money of the deposit) is wrapped by the driver, and the helper
    // reads it through the chain of the causes.
    const depositRefusal = depositRouteRefusal(error)
    if (depositRefusal) return depositRefusal

    logError('api/sales', error, { method: 'POST', path: '/api/sales' })
    const message = error instanceof Error ? error.message : ''

    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 4.5: the reversals of the return refused the write. Nothing was
    // written: the transaction of the return rolled back with the refusal.
    if (error instanceof SalonReversalError) {
      const invalidLink = error.code === 'SALON_SOURCE_LINK_REQUIRED' || error.code === 'SALON_SOURCE_LINK_INVALID'
      return NextResponse.json({ error: error.message, code: error.code }, { status: invalidLink ? 400 : 409 })
    }

    // Handle insufficient stock error from inside transaction
    // Station 3.4: the accounts of the ledger are missing. The sale is
    // refused because of the settings of the company, not because of the
    // request: the cashier reads the message and fixes the settings.
    if (message.startsWith('GL_ACCOUNTS_MISSING:')) {
      return NextResponse.json(
        {
          error: message.replace('GL_ACCOUNTS_MISSING: ', ''),
          code: 'GL_ACCOUNTS_MISSING',
        },
        { status: 400 },
      )
    }

    // A concurrent reservation can win after checkout reads the cart.
    if (hasReservedSerialConflict(message)) {
      return NextResponse.json({ error: 'Insufficient stock: the selected serial is reserved', code: 'INSUFFICIENT_STOCK' }, { status: 400 })
    }

    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({
        code: 'INSUFFICIENT_STOCK',
        error: `Insufficient stock: ${message.replace('INSUFFICIENT_STOCK:', '')}`,
      }, { status: 400 })
    }

    if (message.startsWith('SERIAL_MISMATCH:')) {
      return NextResponse.json({ error: message.replace('SERIAL_MISMATCH:', ''), code: 'SERIAL_MISMATCH' }, { status: 400 })
    }

    // Gift card errors
    if (message === 'GIFT_CARD_NOT_FOUND') {
      return NextResponse.json({ error: 'Gift card not found' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_NOT_ACTIVE') {
      return NextResponse.json({ error: 'Gift card is not active' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_EXPIRED') {
      return NextResponse.json({ error: 'Gift card has expired' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_INSUFFICIENT_BALANCE') {
      return NextResponse.json({ error: 'Insufficient gift card balance' }, { status: 400 })
    }
    if (message === 'GIFT_CARD_REQUIRED') {
      return NextResponse.json({ error: 'A gift card payment needs the card' }, { status: 400 })
    }
    if (message === 'INSUFFICIENT_CREDIT') {
      return NextResponse.json({ error: 'Insufficient customer credit balance' }, { status: 400 })
    }

    // F3: the loyalty of the customer changed under the lock of the customer row. The write
    // was rolled back and nothing was written; the sale is refused.
    if (message === 'LOYALTY_POINTS_CHANGED') {
      return NextResponse.json({ error: 'Insufficient loyalty points' }, { status: 409 })
    }
    if (message === 'LOYALTY_CUSTOMER_NOT_FOUND') {
      return NextResponse.json({ error: 'Customer not found' }, { status: 400 })
    }
    if (message === 'LOYALTY_PROGRAM_NOT_ACTIVE') {
      return NextResponse.json({ error: 'No active loyalty program' }, { status: 409 })
    }

    // Station 4.5: a refusal of the commission posting. The transaction was
    // rolled back with everything it wrote.
    if (error instanceof SalonPostingError) {
      if (error.code === 'NO_PLAN' || error.code === 'NO_SALARY') {
        return NextResponse.json({
          error: error.message,
          code: error.code,
          reason: error.code,
          lineId: error.details.lineId ?? null,
          userId: error.details.userId ?? null,
        }, { status: 409 })
      }
      return NextResponse.json({ error: error.message, code: 'SALON_' + error.code }, { status: 500 })
    }

    if (error instanceof CommissionBasisError) {
      // A fact the client forged is a conflict; a fact the server could not
      // establish is a fault of the company data.
      const status = error.code === 'COMMISSION_BASIS_TAX_CONTRADICTION' ? 409 : 500
      return NextResponse.json({ error: error.message, code: error.code }, { status })
    }

    if (error instanceof SalonActivationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 500 })
    }

    if (error instanceof SalonOwnershipError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }

    return NextResponse.json({ error: 'Failed to create sale' }, { status: 500 })
  }
}
