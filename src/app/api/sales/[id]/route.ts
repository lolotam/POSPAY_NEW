import {isRunningTableConflict} from '@/lib/pos/restaurant-table-conflict'
import { lockDepositCheckoutSale } from '@/lib/appointments/deposits/checkout'
import { readSaleOpenRefundTotal } from '@/lib/appointments/deposits/liability'
import { readSaleDepositApplied, readSaleDepositReturnBasis } from '@/lib/appointments/deposits/return'
import { depositPriorReturnedTotal as sumPriorReturnedTotals } from '@/lib/appointments/deposits/return-share'
import { setBookingLockTimeout } from '@/lib/appointments/booking/http'
import { serviceDeposits } from '@/lib/db/schema'
import {lockDiningTables, nextBillVersion} from '@/lib/pos/restaurant-bill'
import {
  hasPendingSplitAttempt,
  lockVoidedSplitAncestry,
  materializeVoidedSplitPartReplacement,
  planVoidedSplitPartReplacement,
  type LockedSplitVoidAncestry,
  type PlannedVoidedSplitPartReplacement,
} from '@/lib/pos/restaurant-bill-void-split'
import {SplitError} from '@/lib/pos/restaurant-bill-split'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { flushEffects, withDeferredEffects, type DeferredEffect } from '@/lib/effects/scope'
import { restaurantBillPartLines, posOpeningEntries, posProfiles, tenants, sales, saleItems, stockMovements, payments, customers, customerCreditTransactions, warehouseStock, items, itemSerialNumbers, salesOrders, salesOrderItems, refunds, giftCards, giftCardTransactions, restaurantTables, restaurantOrders, loyaltyTransactions } from '@/lib/db/schema'
import { eq, and, asc, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { hasPermission, requirePermission } from '@/lib/auth/roles'
import { allocateSerials } from '@/lib/inventory/serial-numbers'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { compareMoney, DEFAULT_CURRENCY_CODE, fromMinor, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { receiptDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { assertNoActiveAccountingAllocations, prepareSaleVoid, SaleHasAccountingAllocationsError, SpentOverpaymentError } from '@/lib/accounting/void-sale-credit'
import { reverseSaleLoyalty } from '@/lib/accounting/void-sale-loyalty'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { postVoidToGL } from '@/lib/accounting/auto-post'
import { lockTenantUsageForGL, planGLReversals } from '@/lib/accounting/gl'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { voidSaleSchema } from '@/lib/validation/schemas/sales'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import type { TenantDb } from '@/lib/db/tenant-context'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { parseMoney } from '@/lib/commissions/engine'
import { formatMinorUnits } from '@/lib/commissions/rules'
import { currentBranchOfWarehouse } from '@/lib/branches/writers'
import { computeReturnRefundPlan, computeTenderChannels, saleRefundRows, type ReturnRefundBasis } from '@/lib/sales/tenders'
import { paymentRowsInTenderOrder } from '@/lib/sales/payment-order'
import { computeRefundedByMethod } from '@/lib/sales/refund-consumption'
import { branchFilter, requireBranchAccess, COMPANY_SCOPE, scopeOf, visibleRow, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { publicPerformers } from '@/lib/sales/performers'
import { isLegacyHeaderPinRow } from '@/lib/utils/pos-calculations'
import { substituteLayawayTenders } from '@/lib/layaways/summary-payment'
import {
  assertNoActiveReturn,
  postSalonReversals,
  prepareSalonVoidReversals,
  SalonReversalError,
} from '@/lib/commissions/reversals'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import { errorResponse } from '@/lib/errors/response'
import { splitIssueCode } from '@/lib/errors/split-issue'
import { AbortWrite } from '@/lib/idempotency'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { readBranchTimeZone } from '@/lib/branches/read-timezone'
import {
  countCompleteSaleUnitSnapshots,
  planSaleVoidStockRestore,
  planSalesOrderInvoiceVoid,
  type SalesOrderInvoiceVoidPlan,
} from '@/lib/uom/fulfilment'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'

/**
 * The movements of the history of a gift card that are its own issuance: they
 * do not touch the card, so they do not stop the void of the invoice that
 * issued it.
 */
const GIFT_CARD_ISSUANCE_TYPES = new Set(['issuance', 'issue'])

/**
 * The payment rows of a sale, in the order the cashier gave them in.
 *
 * The read runs with the scope of the branch lifted, so the rows of the money
 * of a sale are all of them read, whatever branch they live in: the summary
 * of a layaway is the row that proves the tenders of the invoice, and a
 * reader that cannot see it cannot prove anything (station 1.9c.ii).
 */
async function readSaleTenderRows(
  db: TenantDb,
  tenantId: string,
  saleId: string,
  currency: string,
) {
  const rows = await db
    .select({
      method: payments.method,
      amount: payments.amount,
      appliedAmount: payments.appliedAmount,
      voidedAt: payments.voidedAt,
      reference: payments.reference,
      receivedBy: payments.receivedBy,
    })
    .from(payments)
    .where(and(eq(payments.saleId, saleId), eq(payments.tenantId, tenantId)))
    .orderBy(...paymentRowsInTenderOrder)

  return rows.map((payment) => ({
    method: payment.method,
    amount: moneyText(payment.amount, currency),
    appliedAmount:
      payment.appliedAmount === null || payment.appliedAmount === undefined
        ? null
        : moneyText(payment.appliedAmount, currency),
    voidedAt: payment.voidedAt,
    reference: payment.reference,
    receivedBy: payment.receivedBy,
  }))
}

// GET single sale
/**
 * The rows of the basis of a refund, one per method: the money and the
 * settled part of every live row of the method, added up. The rows of a
 * layaway are the instalments of a contract of the company, and a scoped
 * person may read the money of a method, never the instalments.
 */
function totalsPerMethod(
  rows: ReturnRefundBasis['rows'],
  currency: string,
): ReturnRefundBasis['rows'] {
  const byMethod = new Map<string, { amounts: string[]; applied: string[] }>()
  for (const row of rows) {
    if (row.voidedAt) continue
    const entry = byMethod.get(row.method) ?? { amounts: [], applied: [] }
    entry.amounts.push(row.amount)
    entry.applied.push(row.appliedAmount ?? row.amount)
    byMethod.set(row.method, entry)
  }
  return Array.from(byMethod, ([method, entry]) => ({
    method,
    amount: sumMoney(entry.amounts, currency),
    appliedAmount: sumMoney(entry.applied, currency),
  }))
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const sale = await db.query.sales.findFirst({
        where: and(eq(sales.tenantId,session.user.tenantId),eq(sales.id, id)),
        with: {
          customer: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            where:(line,{eq})=>eq(line.tenantId,session.user.tenantId),
            with: {
              item: true,
              // Station 4.3: the people who served the line, with their name
              // (the name comes from the join to the user, so a renamed
              // person shows the new name).
              performers: {
                where:(person,{eq})=>eq(person.tenantId,session.user.tenantId),
                with: {
                  user: { columns: { id: true, fullName: true } },
                },
              },
            },
          },
          // Station 3.4 (decision D3): the tenders in one order, the same
          // the return of the sale reads them in. The remainder of a
          // proportional split of a refund therefore lands on the same
          // tender on both sides.
          payments: {
            where:(payment,{eq})=>eq(payment.tenantId,session.user.tenantId),
            orderBy: () => paymentRowsInTenderOrder,
          },
        },
      })

      // Station 1.9b, disposition D: a sale of a branch outside the scope of the
      // person answers like a sale that does not exist.
      const scope = scopeOf(session)
      if (!sale || !visibleRow(scope, sale)) {
        return errorResponse(
          request,
          { error: 'Sale not found' },
          { status: 404, issue: { code: 'SALE_NOT_FOUND' } }
        )
      }

      const branchTimeZone = await readBranchTimeZone(db, session.user.tenantId, sale.branchId)
      const printMetadata = branchTimeZone
        ? { headers: { 'X-PosPay-Branch-Timezone': branchTimeZone } }
        : undefined

      // The currency of the tenant decides the decimals of every amount of the
      // answer, the receipts of the sale included (QA-049).
      const tenantId = session.user.tenantId
      const business = await db.query.tenants.findFirst({
        where: eq(tenants.id,tenantId),
        columns: {currency:true,name:true,address:true,phone:true},
      })
      // Same rule as getTenantCurrency: the stored currency decides the decimals (QA-049).
      const currency = business?.currency || DEFAULT_CURRENCY_CODE
      const [destination] = sale.restaurantOrderType === 'delivery' && sale.restaurantOrderId && sale.branchId
        ? await db.select({
            area: restaurantOrders.deliveryAreaName, address: restaurantOrders.deliveryAddress,
            acceptedAt: restaurantOrders.deliveryAcceptedAt,
          }).from(restaurantOrders).where(and(
            eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.branchId, sale.branchId),
            eq(restaurantOrders.id, sale.restaurantOrderId), eq(restaurantOrders.orderType, 'delivery'),
          )).limit(1)
        : []
      const receiptDeliveryFees = {
        deliveryFeeCharged: sale.isReturn ? undefined : sale.deliveryFeeCharged,
        restaurantDeliveryFee: receiptDeliveryFee(sale, currency),
        restaurantDelivery: destination,
      }
      const [profile] = sale.posOpeningEntryId && sale.branchId ? await db.select({
        receiptPrintFormat:posProfiles.receiptPrintFormat,receiptHeader:posProfiles.receiptHeader,receiptFooter:posProfiles.receiptFooter,
      }).from(posOpeningEntries).innerJoin(posProfiles,and(eq(posProfiles.tenantId,tenantId),
        eq(posProfiles.id,posOpeningEntries.posProfileId),eq(posProfiles.branchId,sale.branchId)))
        .where(and(eq(posOpeningEntries.tenantId,tenantId),eq(posOpeningEntries.id,sale.posOpeningEntryId),
          eq(posOpeningEntries.branchId,sale.branchId))) : []
      // Read exact decimal strings outside the relational JSON aggregate and before any elevation.
      const receiptPayments = await db.select({id:payments.id,method:payments.method,amount:payments.amount,
        reference:payments.reference,receivedBy:payments.receivedBy})
        .from(payments).where(and(eq(payments.tenantId,tenantId),eq(payments.saleId,id),
          branchFilter(scope,payments.branchId),isNull(payments.voidedAt))).orderBy(...paymentRowsInTenderOrder)
      const receipt = {
        business, profile, currency:business?.currency ?? null,
        payments:receiptPayments.filter(row=>!isLegacyHeaderPinRow(row))
          .map(({id,amount,method})=>({id,amount,method})),
      }
      // The money the salon still owes on the deposit of this sale: EVERY open
      // request of it. The receipt of the customer carries that money.
      const depositRefundAmount = await readSaleOpenRefundTotal(db, tenantId, sale.id)
      // Station 4.11: the money of the deposit of the appointment that the sale
      // still holds. The screen of the return plans the return with it, the
      // way the server plans it: the share of the return that goes back to the
      // deposit is never more than the money the deposit still holds.
      const depositApplied = await readSaleDepositApplied(db, tenantId, sale.id)
      // Station 4.11 (Carbon round 4, finding 1): the screen of the return
      // plans the share of the return the way the server plans it, and the
      // share is a share of the goods that came back SO FAR: the screen needs
      // the money the deposit applied before the returns took it back, and the
      // total of the returns that were already posted against the sale.
      const depositReturnBasis = await readSaleDepositReturnBasis(db, tenantId, sale.id, currency)

      // Filter payment data to only include safe fields. The amount of a
      // receipt is written at the decimals of the currency, so the answer
      // carries the same text the money module works with (QA-049).
      // One definition decides what is paid: the payments of the sale, the
      // payment entries that were allocated to it and the journal entries
      // that were reconciled with it. A journal entry that was cancelled is
      // not a payment of the sale.
      // Station 1.9, K7 and station 3.4, D4: the payments that were allocated to the sale, the
      // refunds that were already made against it and the overpayment that
      // was credited to the customer may live in ANOTHER branch (a payment
      // made from another branch, a cross-branch return), and the money
      // tables hide the rows of the other branches from a scoped person. The
      // read therefore runs with the branch scope lifted, so what the
      // customer still owes on the sale and the tenders that can still be
      // refunded are the real ones. The three reads run in one block: the
      // scope of the transaction is restored right after them.
      //
      // Station 1.9c.ii (payments lead): the balance that is still due counts
      // EVERY row of the sale: the payments of every branch (the rows that
      // pin the money of the header, LEGACY_HEADER and
      // LEGACY_HEADER_PRIOR_ROWS, as well), the payment entries, the journal
      // entries, the money of the header and the returns that took the
      // receivable down. It is never worked out from the rows of the branches
      // of the person: a balance that leaves one row out is a balance that is
      // too big, and a cashier that works with it collects the same money
      // twice. The money of the branches of the person is a figure of its own
      // (paidAmountInScope, read below with the scope of the person), and it
      // never feeds the balance.
      const { allocations, earlierRefunds, saleOverpayments, earlierReturns, layawaySubstitution } = await withScopeElevated(
        db as unknown as ScopeElevationClient,
        async () => ({
          // The tenders of the sale, with the summary of a layaway replaced by
          // the instalments it stands for (R06, R08).
          //
          // The summary of a layaway is NOT a tender: the money of the
          // layaway came in through its instalments, and the completion took
          // no money at all. A reader of the money of a tender therefore
          // reads the instalments, so the money of a layaway is capped by the
          // tenders that really brought it in. The read of the rows runs with
          // the scope of the branch lifted, so the row that carries the link
          // is read whatever branch it lives in: a reader that cannot see it
          // cannot prove the instalments (fix round 3, P1-c).
          layawaySubstitution: await substituteLayawayTenders(
            db,
            session.user.tenantId,
            {
              id: sale.id,
              customerId: sale.customerId,
              total: moneyText(sale.total, currency),
            },
            await readSaleTenderRows(db, session.user.tenantId, sale.id, currency),
            currency,
          ),
          allocations: await readSalePaymentAllocations(
            // Station 1.9c.ii (R-B2): the mode is named. This read runs
            // with the branch scope of the transaction lifted, so the
            // money of the sale is read from every branch on purpose: the
            // payments that were allocated to the sale and the refunds that
            // were already made against it may live in another branch
            // (station 3.4, decision D4).
            { elevated: true },
            COMPANY_SCOPE,
            db,
            session.user.tenantId,
            id,
            currency,
          ),
          // Station 3.4 (decision D3): the refunds that were already made
          // against this sale: what they took off every tender is not
          // refundable any more.
          earlierRefunds: await db
            .select({ method: refunds.method, amount: refunds.amount })
            .from(refunds)
            .innerJoin(
              sales,
              and(eq(sales.id, refunds.saleId), eq(sales.tenantId, session.user.tenantId)),
            )
            .where(and(
              eq(refunds.tenantId, session.user.tenantId),
              eq(refunds.originalSaleId, id),
              // A return that was voided is not a refund of the sale any
              // more: the money it took is not taken.
              ne(sales.status, 'void'),
            ))
            // The refunds are read in the order they were made: a refund
            // that went to the store credit of the customer takes the money
            // of the tenders of the sale in that order (station 3.4,
            // decision D4).
            .orderBy(asc(refunds.createdAt), asc(refunds.id)),
          saleOverpayments: await db
            .select({ amount: customerCreditTransactions.amount })
            .from(customerCreditTransactions)
            .where(and(
              eq(customerCreditTransactions.tenantId, session.user.tenantId),
              eq(customerCreditTransactions.referenceType, 'sale'),
              eq(customerCreditTransactions.referenceId, id),
              eq(customerCreditTransactions.type, 'overpayment'),
            )),
          // Station 3.4 (decision D4): the returns that were already posted
          // against this sale. The screen of the return computes the amount
          // of the return with the same function the server runs, and it
          // needs these returns to know what is left of the sale.
          earlierReturns: await db.query.sales.findMany({
            where: and(
              eq(sales.tenantId, tenantId),
              eq(sales.returnAgainst, id),
              eq(sales.isReturn, true),
              // A return that was voided took nothing back.
              ne(sales.status, 'void'),
            ),
            with: { items: {where:eq(saleItems.tenantId,tenantId)} },
          }),
        }),
      )
      const { totalPaid, outstanding } = saleOutstanding(
        moneyText(sale.total, currency),
        allocations,
        currency,
      )

      // The receipts of the sale, as the cashier sees them. The summary of a
      // layaway is not a tender and its reference is an internal marker: the
      // answer shows the instalments the summary stands for, and never the
      // marker itself.
      const filteredPayments = layawaySubstitution.isLayawaySale
        ? layawaySubstitution.receipts.map((receipt) => ({
            id: receipt.id,
            amount: moneyText(receipt.amount, currency),
            method: receipt.paymentMethod,
            reference: null,
            receivedBy: null,
            createdAt: receipt.createdAt,
            voidedAt: null,
          }))
        : (sale.payments || []).map(p => ({
            id: p.id,
            amount: moneyText(p.amount, currency),
            method: p.method,
            reference: p.reference,
            receivedBy: p.receivedBy,
            createdAt: p.createdAt,
            voidedAt: p.voidedAt,
          }))

      const creditedOverpayment = sumMoney(
        saleOverpayments.map((row) => moneyText(row.amount, currency)),
        currency,
      )

      // Station 3.4 (decision D4): the plan of a return of this sale. The
      // screen of the return and the return itself run the same function over
      // the same basis, so the money that is paid back and the part that
      // reduces what the customer owes are the same numbers on both sides.
      // The voided rows are kept: the plan of the return drops them, so
      // the screen of the sale and the return itself read the same rows
      // and never disagree.
      const basisRows = layawaySubstitution.rows

      // Station 3.4 (decision D4, fix round 6): a sale that was paid
      // without a tender list carries no payment row at all: its money is
      // read from the header of the sale, exactly the way the engine of the
      // shift reads it. The plan of the return and the consumption of the
      // refunds that were already made run the same function, so the screen
      // and the return itself read the very same tenders.
      const refundRows = saleRefundRows({
        rows: basisRows,
        // A summary that could not be proven is not a tender, and the header
        // of the sale may not stand in for it either: the tenders of such a
        // sale are unknown, so no money is paid back on it.
        headerPaymentMethod: layawaySubstitution.unverified
          ? undefined
          : (sale.paymentMethod ?? undefined),
        headerPaidAmount: layawaySubstitution.unverified
          ? undefined
          : subMoney(sale.paidAmount, allocations.appointmentAdvance ?? '0', currency),
        // The money of the sale that was paid before the tenders existed: it
        // is a tender of the sale like any other, and a return may pay it
        // back (station 3.4, fix round 7).
        legacyHeaderAmount: allocations.legacyHeaderPaid,
        currency,
      })

      // Station 3.4 (decision D4): the tenders of the sale that carry money,
      // in the order the cashier gave them in.
      const channels = computeTenderChannels({
        rows: refundRows,
        saleTotal: moneyText(sale.total, currency),
        creditedOverpayment,
        currency,
      })

      // The money of the tenders of the sale that was already given back: a
      // refund that was paid back in money takes the money of the tender it
      // was paid on, and a refund that went to the store credit of the
      // customer takes the money of the tenders of the sale, in the order
      // they were paid. That money is never paid back in money a second
      // time.
      const refundedByMethod = channels.ok
        ? computeRefundedByMethod({
            channels: channels.channels,
            refunds: earlierRefunds.map((row) => ({
              method: row.method,
              amount: moneyText(row.amount, currency),
            })),
            currency,
          })
        : []

      const refundBasis: ReturnRefundBasis = {
        // Station 3.4 (decision D4, fix round 6): the rows the plan of the
        // return reads are the payment rows of the sale. The plan turns them
        // into the tenders of the sale itself, once: rows that are already
        // transformed would carry the money of the legacy header a second
        // time.
        rows: basisRows,
        saleTotal: moneyText(sale.total, currency),
        creditedOverpayment,
        refundedByMethod,
        receivableOutstanding: outstanding,
        // A sale that was paid without a tender list can carry no payment
        // row: the engine of the shift reads the money of such a sale from
        // the header of the sale. A layaway whose tenders could not be proven
        // is the other way round: the header may NOT stand in for the
        // instalments it cannot name.
        headerPaymentMethod: layawaySubstitution.unverified
          ? undefined
          : (sale.paymentMethod ?? undefined),
        // The money of the deposit of an appointment is never a tender of
        // the sale: it is paid back to the customer advance, never out of the
        // drawer of the till.
        headerPaidAmount: layawaySubstitution.unverified
          ? undefined
          : subMoney(sale.paidAmount, allocations.appointmentAdvance ?? '0', currency),
        // The money of the sale that was paid before the tenders existed.
        legacyHeaderAmount: allocations.legacyHeaderPaid,
      }

      const refundable = computeReturnRefundPlan({
        ...refundBasis,
        // The screen does not know yet how much is returned: the amount of the
        // return is the one the cashier builds in the cart.
        returnTotal: roundMoney('0', currency),
        currency,
      })

      // Station QA (fix round 1, item 2): the serial numbers that the returns
      // that were already posted took back. A serial that one of them took
      // cannot be returned again, so the screen of the return never offers it.
      const returnedSerialIds = new Set<string>()
      for (const returned of earlierReturns) {
        for (const returnedItem of returned.items ?? []) {
          for (const serialId of (returnedItem.serialNumberIds as string[] | null) ?? []) {
            returnedSerialIds.add(serialId)
          }
        }
      }

      // Station 4.11 (Carbon round 4, finding 1): the total of the returns
      // that were already posted against the sale. The share of a return is a
      // share of the goods that came back SO FAR, so the screen of the return
      // needs this total, the way the server needs it.
      const depositPriorReturnedTotal = fromMinor(
        sumPriorReturnedTotals(earlierReturns.map(row => row.total), currency), currency)

      // Station 4.3: the performers of a line are answered as the person
      // and their share. The rows of the table (the tenant, the line and the
      // moment) stay in the database.
      // Station 5.2: the dedicated service_charge line is a financial
      // classification and not merchandise: it is not answered as an ordinary
      // product line. Its header fields travel on the sale itself.
      const publicItems = (sale.items ?? [])
        .filter((item) => item.lineKind !== 'service_charge')
        .map((item) => ({
          ...item,
          restaurantAllocatedCost:undefined,
          performers: publicPerformers(item.performers),
          // The serial numbers of this line that are still sold, and so can
          // still be returned: the ones that are not on an earlier return.
          returnableSerialNumberIds: ((item.serialNumberIds as string[] | null) ?? []).filter(
            (serialId) => !returnedSerialIds.has(serialId),
          ),
        }))

      // Station 3.4 (decision D4): the returns that were already posted
      // against this sale, with their lines. The screen of the return
      // computes the amount of the return with them, exactly the way the
      // server computes it.
      const publicReturns = earlierReturns.map((returned) => ({
        id: returned.id,
        ...(sale.restaurantBillPartId&&returned.branchId===sale.branchId?{invoiceNo:returned.invoiceNo}:{}),
        total: returned.total,
        // Station 5.2: the effective service reversal of this return, in the
        // space of the proportion of the points and of the split return.
        serviceAmount: returned.serviceAmount,
        // Station 3.4 (loyalty returns): the subtotal of the return is the
        // value of the goods that came back, and the screen of the return
        // needs it to run the same proportion of the money the server runs.
        subtotal: returned.subtotal,
        discountAmount: returned.discountAmount,
        // Station 3.4 (loyalty returns): the tax of the return that is not
        // in the price is part of the lines the screen reads the proportion
        // on, exactly as the server reads it.
        taxBreakdown: returned.taxBreakdown,
        items: (returned.items || [])
          .filter((item) => item.lineKind !== 'service_charge')
          .map((item) => ({
          itemId: item.itemId,
          itemName: item.itemName,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          baseQuantity: item.baseQuantity,
          total: item.total,
          discount: item.discount,
          taxAmount: item.taxAmount,
          taxBreakdown: item.taxBreakdown,
          // Station 5.2: classification of the return line.
          lineKind: item.lineKind,
          // Station 4.3: the id of the line and the line of the original
          // sale it comes from. The screen of the return matches the lines
          // on them, the way the server does.
          id: item.id,
          originalSaleItemId: item.originalSaleItemId,
          restaurantReturnQuantityNumerator:item.restaurantReturnQuantityNumerator,
          restaurantReturnQuantityDenominator:item.restaurantReturnQuantityDenominator,
        })),
      }))

      // Station 3.4 (loyalty returns): the points the original sale redeemed.
      // A sale that redeemed none keeps every rule of the return it had
      // before; a sale that redeemed some is refunded in the proportion of the
      // goods that come back. The screen of the return runs the same
      // functions over this number, so the amount it sends and the amount the
      // server accepts are the same number. The rows carry no branch, so a
      // scoped person reads the same number as a company person.
      const redeemRows = await db
        .select({ points: loyaltyTransactions.points })
        .from(loyaltyTransactions)
        .where(and(
          eq(loyaltyTransactions.tenantId, tenantId),
          eq(loyaltyTransactions.saleId, id),
          eq(loyaltyTransactions.type, 'redeem'),
        ))
      const redeemedPoints = redeemRows.reduce((sum, row) => sum - row.points, 0)

      const splitRefundBasis=sale.restaurantBillPartId&&!sale.isReturn ? {
        invoice:{total:sale.total,restaurantLoyaltyReduction:sale.restaurantLoyaltyReduction,restaurantAllocatedTotal:sale.restaurantAllocatedTotal,
          restaurantAllocatedTip:sale.restaurantAllocatedTip,restaurantAddedTip:sale.restaurantAddedTip,
          serviceAmount:sale.serviceAmount,serviceBase:sale.serviceBase,serviceRateBps:sale.serviceRateBps,
          servicePolicyRevision:sale.servicePolicyRevision,serviceRemovalId:sale.serviceRemovalId,
          restaurantReceiptEvidence:sale.restaurantReceiptEvidence},
        items:(sale.items??[]).map(i=>({id:i.id,restaurantBillPartLineId:i.restaurantBillPartLineId,quantity:i.quantity,
          serialNumberIds:i.serialNumberIds,itemId:i.itemId,itemName:i.itemName,unitPrice:i.unitPrice,taxTemplateId:i.taxTemplateId,
          total:i.total,lineKind:i.lineKind,serviceEligibleBase:i.serviceEligibleBase})),
        history:earlierReturns.flatMap(r=>r.items.filter(i=>i.lineKind!=='service_charge').map(i=>({originalSaleItemId:i.originalSaleItemId,
          lineKind:i.lineKind,
          restaurantReturnQuantityNumerator:i.restaurantReturnQuantityNumerator,
          restaurantReturnQuantityDenominator:i.restaurantReturnQuantityDenominator}))),
        allocations:(await db.select().from(restaurantBillPartLines).where(and(
          eq(restaurantBillPartLines.tenantId,session.user.tenantId),eq(restaurantBillPartLines.branchId,sale.branchId),
          eq(restaurantBillPartLines.partId,sale.restaurantBillPartId)))).map(l=>({id:l.id,quantityNumerator:l.quantityNumerator,
            quantityDenominator:l.quantityDenominator,total:l.total,taxAmount:l.taxAmount,discountAmount:l.discountAmount,
            taxBreakdown:l.taxBreakdown,allocatedCost:null,serviceEligibleBase:l.serviceEligibleBase})),
      }:undefined
      // A company person reads the answer of today, unchanged.
      if (scope.mode === 'company') {
        return NextResponse.json({
          ...sale,
          appointmentAdvance: allocations.appointmentAdvance,
          depositRefundAmount,
          depositApplied,
          // Station 4.11: the basis of the share of the return that goes back
          // to the deposit: the money the deposit applied before the returns
          // took it back, and the total of the returns that were already
          // posted against the sale.
          depositReturnBasis,
          depositPriorReturnedTotal,
          ...receiptDeliveryFees,
          splitRefundBasis,
          receipt,
          items: publicItems,
          payments: filteredPayments,
          // Station 3.4 (decision D3): what can still be refunded on every
          // tender of the sale.
          refundableTenders: refundable.ok ? refundable.plan.tenders : [],
          // Station 3.4 (decision D4): the basis of the plan of the return.
          // The screen of the return runs the same function over it, so the
          // money that is paid back and the part that reduces what the
          // customer owes are the same numbers on the screen and on the
          // server.
          refundBasis,
          // Station 3.4 (decision D4): the money that can still be paid back
          // over the money tenders of the sale.
          refundableMoneyTotal: refundable.ok ? refundable.plan.refundableMoneyTotal : '0',
          // The tenders of the sale could not be proven: no money is paid
          // back on it, a return of it goes to the store credit of the
          // customer.
          tendersUnverified: layawaySubstitution.unverified,
          // Station QA (shift prefill): the money of the invoice travels as
          // exact decimal text at the decimals of the currency, so a fil is
          // never rounded away by a number on the way out.
          totalPaid: moneyText(totalPaid, currency),
          balanceDue: moneyText(outstanding, currency),
          returns: publicReturns,
          // Station 3.4 (loyalty returns): the points the original sale
          // redeemed. The screen of the return computes the amount of the
          // return with them, the way the server does.
          redeemedPoints,
        }, printMetadata)
      }

      // Station 1.9c.ii (R-B4): a scoped person reads the money of their own
      // branches and the real amount that is still due. The plan of the
      // return stays elevated only for a person who may post a return: it
      // carries the tenders of the sale, which may belong to another branch.
      const inScopeAllocations = await readSalePaymentAllocations(
        { elevated: false },
        scope,
        db,
        session.user.tenantId,
        id,
        currency,
      )
      const { totalPaid: paidInScope } = saleOutstanding(
        moneyText(sale.total, currency),
        inScopeAllocations,
        currency,
      )

      // Station 1.9c.ii (R-B7): the server says whether a part of the sale was
      // settled with money the person does not see. The screen never works it
      // out on its own: a return that took the receivable down is not money
      // that was paid, so it never makes the flag true, whatever branch posted
      // it.
      const settledOutsideScope = compareMoney(totalPaid, paidInScope, currency) > 0

      const mayPostReturn = hasPermission(
        session.user.role,
        'processReturns',
        session.user.tenantId,
        ((session.user as Record<string, unknown>)?.customRoleId as string | undefined) ?? null,
      )

      // The header of the sale is the denormalised sum of every branch, so
      // it is not answered to a scoped person.
      const saleWithoutHeader = { ...(sale as unknown as Record<string, unknown>) }
      delete saleWithoutHeader.paidAmount

      // Station 1.9c.ii (review round 2): the row that pins the money of the
      // header of an old sale is written on the branch of the invoice, so the
      // scope lets it through; it is the money of every branch, so it is
      // answered the way the header is: not at all. A receipt of a cashier
      // that carries the same free text is a real receipt and stays.
      //
      // The receipts of a layaway are the instalments of a contract of the
      // company, read with the scope lifted for the balance and the plan of
      // the refund only: their details are a company screen
      // (/api/layaways/[id]/payments refuses a scoped person), so a scoped
      // person gets the totals and no rows.
      // The same rule holds for the basis of the plan of the return: a scoped
      // person gets the money of every method of the layaway, never the
      // instalments one by one (Codex bot on PR #240). The plan reads the
      // totals the same way, and they are the totals refundableTenders
      // already answers.
      const scopedRefundBasis: ReturnRefundBasis = layawaySubstitution.isLayawaySale
        ? { ...refundBasis, rows: totalsPerMethod(refundBasis.rows, currency) }
        : refundBasis

      const scopedPayments = layawaySubstitution.isLayawaySale
        ? []
        : filteredPayments.filter((payment) => !isLegacyHeaderPinRow(payment))

      return NextResponse.json({
        ...saleWithoutHeader,
        appointmentAdvance: inScopeAllocations.appointmentAdvance,
        depositRefundAmount,
        depositApplied,
        depositReturnBasis,
        depositPriorReturnedTotal,
        ...receiptDeliveryFees,
        splitRefundBasis:mayPostReturn?splitRefundBasis:undefined,
        receipt,
        items: publicItems,
        payments: scopedPayments,
        layawayReceiptsHidden: layawaySubstitution.isLayawaySale,
        ...(mayPostReturn
          ? {
              // Station 3.4 (loyalty returns): the points the original sale
              // redeemed. The screen of the return needs them for the
              // proportion of the money of a return, so they are answered
              // where the basis of the return is answered, and nowhere else.
              redeemedPoints,
              refundableTenders: refundable.ok ? refundable.plan.tenders : [],
              refundBasis: scopedRefundBasis,
              refundableMoneyTotal: refundable.ok ? refundable.plan.refundableMoneyTotal : '0',
              // The tenders of the sale could not be proven: no money is paid
              // back on it, a return of it goes to the store credit of the
              // customer.
              tendersUnverified: layawaySubstitution.unverified,
            }
          : {}),
        // Station QA (shift prefill): the money of the invoice travels as
        // exact decimal text at the decimals of the currency.
        totalPaid: moneyText(paidInScope, currency),
        balanceDue: moneyText(outstanding, currency),
        ...(mayPostReturn ? { returns: publicReturns } : {}),
        paidAmountInScope: moneyText(inScopeAllocations.directPaid, currency),
        settledOutsideScope,
        // Station 1.9c.ii (review round 2): a person who may not process a
        // return never receives the returns themselves, but the void of an
        // invoice that has an active return is refused by the server: the
        // screen has to know it, so the answer says it without the details.
        hasActiveReturn: earlierReturns.length > 0,
        scope: { mode: 'scoped', partial: true },
      }, printMetadata)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales/[id]', error)
    return errorResponse(
      request,
      { error: 'Failed to fetch sale' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

/**
 * The rows of the stock the two loops of a void are going to write, locked
 * before the first insert of those loops.
 *
 * A line of the first loop locks one row of `warehouse_stock` and then inserts
 * into `stock_movements`, `serial_number_movements` or `warehouse_stock`. Those
 * inserts fire the `track_storage` trigger, which updates the row of
 * `tenant_usage` (docs/pospay/LOCK_ORDER.md, rule 12), and the foreign key of
 * `stock_movements` takes `FOR KEY SHARE` on the row of `items`. The lock of the
 * NEXT line would therefore come after `tenant_usage` and after `items`, while
 * `POST /api/sales` takes `items` FOR UPDATE before the rows of
 * `warehouse_stock` (`src/lib/sales/sale-finalisation.ts:145`).
 *
 * So the whole set is taken here, once: the items by identifier with FOR KEY
 * SHARE (the lock the inserts take anyway, so a stock writer that holds
 * warehouse_stock and then inserts never waits on it), then the rows of
 * `warehouse_stock` by item.
 * The per-line `FOR UPDATE` selects of the loops stay: they re-lock rows this
 * transaction already holds.
 */
async function lockVoidStockRows(
  tx: TenantDb,
  input: { tenantId: string; warehouseId: string | null; itemIds: string[]; serialNumberIds?: string[] },
): Promise<void> {
  const { tenantId, warehouseId } = input
  const itemIds = [...new Set(input.itemIds)].sort()
  if (itemIds.length > 0) {
    await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      .orderBy(asc(items.id))
      .for('key share')

    if (warehouseId) {
      await tx
        .select({ id: warehouseStock.id })
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.warehouseId, warehouseId),
          inArray(warehouseStock.itemId, itemIds),
        ))
        .orderBy(asc(warehouseStock.itemId))
        .for('update')
    }
  }

  const sortedSerialIds = [...new Set(input.serialNumberIds)].sort()
  if (sortedSerialIds.length > 0) {
    await tx
      .select({ id: itemSerialNumbers.id })
      .from(itemSerialNumbers)
      .where(and(eq(itemSerialNumbers.tenantId, tenantId), inArray(itemSerialNumbers.id, sortedSerialIds)))
      .orderBy(asc(itemSerialNumbers.id))
      .for('update')
  }
}
// Issue 19: PUT to void a sale directly
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    // Check permission to void sales
    const permError = requirePermission(session, 'voidSales')
    if (permError) return permError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, voidSaleSchema)
    if (!parsed.success) return parsed.response
    const { voidReason } = parsed.data

    // Execute with RLS tenant context
    const { value: result, effects } = await withDeferredEffects(() => withTenant(session, async (db) => {
      // Use transaction for atomic operations
      return db.transaction(async (tx) => {
        await setBookingLockTimeout(tx)
        // The currency of the tenant decides the decimals of every amount below.
        const currency = await getTenantCurrency(tx, session.user.tenantId)

        // B8 (HIGH-2): a void changes the payment state of an invoice, and the
        // invoice of a table order decides whether that table is an open bill.
        // The branch lock of the open table bills is therefore taken BEFORE
        // the row of the sale, in the order every writer of the set uses
        // (shift -> branch bills -> order): the close of a shift can never
        // decide on a list that a void has already changed, and a void can
        // never change the list after the close has read it.
        //
        // Fix round 3 (R2 HIGH-2): EVERY writer of the payment state of an
        // invoice takes this lock, the branch of the invoice and nothing else:
        // the void of an invoice, the collection of the drawer and the
        // cancellation of a payment entry of the accounting. The lock is not
        // taken for a table order only any more: a change of the payment
        // state of an invoice of a branch can change the set of the open
        // bills of that branch, whatever the invoice is the invoice of.
        const [saleBranch] = await tx
          .select({
            branchId: sales.branchId,
            restaurantOrderId: sales.restaurantOrderId,
            restaurantBillPartId: sales.restaurantBillPartId,
            restaurantOrderType: sales.restaurantOrderType,
            salesOrderId: sales.salesOrderId,
          })
          .from(sales)
          .where(and(
            eq(sales.id, id),
            eq(sales.tenantId, session.user.tenantId),
          ))
          .limit(1)
        if (!saleBranch || !visibleRow(scopeOf(session), saleBranch)) {
          throw new Error('NOT_FOUND')
        }
        // A linked dine-in split part is provably refused with SPLIT_VOID. Every
        // order-linked void takes NO KEY UPDATE on the order and on the split
        // parts, so the deferred FK KEY SHARE of a concurrent receipt can still
        // pass at COMMIT; the part lines and the sale stay FOR UPDATE.
        const refusedDineInSplit = Boolean(saleBranch.restaurantOrderId && saleBranch.restaurantBillPartId &&
          saleBranch.restaurantOrderType === 'dine_in')
        // The branch of the table order of this invoice, when it has one. The
        // void may reopen that order, so its branch is locked as well.
        const voidOrderLinks: SQL[] = []
        if (saleBranch?.restaurantOrderId) {
          voidOrderLinks.push(eq(restaurantOrders.id, saleBranch.restaurantOrderId))
        }
        voidOrderLinks.push(eq(restaurantOrders.saleId, id))
        const [voidOrderBranch] = await tx
          .select({ branchId: restaurantOrders.branchId })
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.tenantId, session.user.tenantId),
            or(...voidOrderLinks),
          ))
          .limit(1)
        // The locks are taken in the order of the ids of the branches, so two
        // writers of two branches never wait for each other.
        const voidBranchIds = new Set<string>()
        if (saleBranch?.branchId) voidBranchIds.add(saleBranch.branchId)
        if (voidOrderBranch?.branchId) voidBranchIds.add(voidOrderBranch.branchId)
        for (const branchId of [...voidBranchIds].sort()) {
          await lockBranchTableBills(tx, session.user.tenantId, branchId)
        }

        // Match drawer settlement: branch, order and dining table before ledger locks.
        const [voidLinkedOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.tenantId, session.user.tenantId),
            or(...voidOrderLinks),
          ))
          .limit(1)
          .for('no key update')
        if (voidLinkedOrder) requireBranchAccess(scopeOf(session), voidLinkedOrder.branchId)
        const [table] = voidLinkedOrder?.status === 'completed' &&
          voidLinkedOrder.orderType === 'dine_in' && voidLinkedOrder.tableId
          ? await lockDiningTables(tx as unknown as TenantDb, session.user.tenantId, [voidLinkedOrder.tableId])
          : []

        const splitAncestry: LockedSplitVoidAncestry | null = voidLinkedOrder?.splitMode
          ? await lockVoidedSplitAncestry(tx as unknown as TenantDb, {
              tenantId: session.user.tenantId,
              branchId: voidLinkedOrder.branchId,
              order: voidLinkedOrder,
              scope: scopeOf(session),
            })
          : null

        // Match create-invoice: lock the sales order before the invoice,
        // customer and stock. Keep this lock through fulfillment restoration.
        const [linkedOrder] = saleBranch.salesOrderId
          ? await tx.select({ id: salesOrders.id, status: salesOrders.status }).from(salesOrders)
              .where(and(
                eq(salesOrders.tenantId, session.user.tenantId),
                eq(salesOrders.id, saleBranch.salesOrderId),
              ))
              .for('update')
          : []

        await lockDepositCheckoutSale(tx, session.user.tenantId, id)
        // Lock and get current sale (RLS scopes the query)
        const [sale] = await tx
          .select()
          .from(sales)
          .where(and(
            eq(sales.id, id),
            eq(sales.tenantId, session.user.tenantId),
          ))
          .for('update')

        if (!sale) {
          throw new Error('NOT_FOUND')
        }
        if (sale.salesOrderId !== saleBranch.salesOrderId ||
          (sale.restaurantOrderId ?? null) !== (saleBranch.restaurantOrderId ?? null)) {
          throw new HierarchyConflictError('RESOURCE_BUSY', 'The invoice changed orders. Retry the void.')
        }
        if ((sale.restaurantBillPartId ?? null) !== (saleBranch.restaurantBillPartId ?? null)) {
          throw new HierarchyConflictError('RESOURCE_BUSY', 'The invoice changed split parts. Retry the void.')
        }
        if (sale.restaurantBillPartId && voidLinkedOrder && !splitAncestry) {
          throw new HierarchyConflictError('RESOURCE_BUSY', 'The invoice split state changed. Retry the void.')
        }

        if (sale.customerId) await tx.select({ id: customers.id }).from(customers)
          .where(and(eq(customers.tenantId, session.user.tenantId), eq(customers.id, sale.customerId))).for('update')

        // Station 1.9, K6: an invoice of another branch is invisible to a
        // scoped person, so it is answered like an invoice that does not
        // exist. The movements of the void carry the branch of the invoice
        // they undo, so that branch has to be inside the scope of the person
        // as well. The payments and the invoice itself carry the same branch.
        if (!visibleRow(scopeOf(session), sale)) {
          throw new Error('NOT_FOUND')
        }

        requireBranchAccess(scopeOf(session), sale.branchId)
        const [deposit] = await tx.select({ id: serviceDeposits.id }).from(serviceDeposits)
          .where(and(eq(serviceDeposits.tenantId, session.user.tenantId), eq(serviceDeposits.saleId, sale.id)))
        if (deposit) throw new Error('DEPOSIT_SALE_REQUIRES_RETURN')

        // Station 1.8: the movements of the void carry the branch of the
        // invoice they undo. Every invoice carries that branch after the
        // contract step of station 1.8.

        if (refusedDineInSplit) {
          const splitPart = sale.restaurantBillPartId && splitAncestry
            ? splitAncestry.parts.find(part => part.id === sale.restaurantBillPartId)
            : null
          if (sale.restaurantOrderType !== saleBranch.restaurantOrderType ||
            sale.restaurantOrderType !== 'dine_in' ||
            sale.restaurantOrderId !== saleBranch.restaurantOrderId ||
            sale.branchId !== saleBranch.branchId ||
            !voidLinkedOrder ||
            voidLinkedOrder.id !== sale.restaurantOrderId ||
            voidLinkedOrder.orderType !== 'dine_in' ||
            voidLinkedOrder.branchId !== sale.branchId ||
            !splitAncestry ||
            splitAncestry.orderId !== voidLinkedOrder.id ||
            splitAncestry.branchId !== sale.branchId ||
            !splitPart ||
            splitPart.branchId !== sale.branchId ||
            splitPart.orderId !== sale.restaurantOrderId) {
            throw new HierarchyConflictError('RESOURCE_BUSY', 'The invoice split state changed. Retry the void.')
          }
        }

        const deliveryPart = Boolean(sale.restaurantBillPartId && voidLinkedOrder?.orderType === 'delivery' &&
          sale.restaurantOrderType === 'delivery')
        if (sale.restaurantBillPartId && !deliveryPart) throw new Error('SPLIT_VOID')
          // Can't void an already voided sale
        if (sale.status === 'void') {
          throw new Error('ALREADY_VOIDED')
        }

        // Can't void return sales - they need to be handled differently
        if (sale.isReturn) {
          throw new Error('CANNOT_VOID_RETURN')
        }

        if (deliveryPart && splitAncestry && hasPendingSplitAttempt(splitAncestry)) {
          const code = 'SPLIT_DELIVERY_VOID_PENDING'
          throw new AbortWrite(errorResponse(request, { error: code, code }, { status: 409, issue: { code } }))
        }

        // Fix round 4 (HIGH-1): the customer row is locked BEFORE the gift
        // cards of this invoice, in the order every other writer of a sale
        // uses (station 1.10, D2): original sale -> customer -> gift card ->
        // counter. A sale that is paid with the card of the customer locks the
        // customer first and the card after it, so a void that took the card
        // first and the customer after it would deadlock with it.
        //
        // The credit and the loyalty of the customer are read and reversed
        // under this lock, so the row is locked once and stays locked for the
        // whole transaction.
        const { customer, creditReversal } = await prepareSaleVoid(
          scopeOf(session),
          tx,
          sale,
          currency,
        )

        // Fix round 3 (HIGH-6): the gift cards this invoice issued are closed
        // with it, inside the same transaction.
        //
        // A gift card item is a liability of the company, and the liability
        // exists only while the card exists: a card that stays active after
        // the void of the invoice that issued it is a card that can be spent
        // against money that was never paid.
        //
        // A card that was ALREADY used cannot be closed: its money was given
        // to a customer, and the void of the invoice would take it back a
        // second time. The void is refused with a clear error, and nothing is
        // written at all.
        const issuedGiftCards = await tx
          .select({
            id: giftCards.id,
            cardNumber: giftCards.cardNumber,
            initialBalance: giftCards.initialBalance,
            currentBalance: giftCards.currentBalance,
          })
          .from(giftCards)
          .where(and(
            eq(giftCards.tenantId, session.user.tenantId),
            eq(giftCards.purchaseSaleId, id),
          ))
          .for('update')

        // Fix round 4 (HIGH-2): the history of the card decides whether it was
        // used, and not the sign of its balance. A card that was spent 30 and
        // topped up 50 carries more than it was issued with, and a comparison
        // of the balances alone would let it through.
        //
        // A card is untouched when it has no movement of its history other
        // than its own issuance AND its balance is still the amount this
        // invoice issued on it: `initialBalance` is the amount of the gift
        // card item of this invoice.
        const cardMovements = issuedGiftCards.length > 0
          ? await tx
              .select({
                giftCardId: giftCardTransactions.giftCardId,
                type: giftCardTransactions.type,
              })
              .from(giftCardTransactions)
              .where(and(
                eq(giftCardTransactions.tenantId, session.user.tenantId),
                inArray(
                  giftCardTransactions.giftCardId,
                  issuedGiftCards.map((card) => card.id),
                ),
              ))
          : []

        const usedGiftCard = issuedGiftCards.find((card) => {
          const moved = cardMovements.some(
            (movement) =>
              movement.giftCardId === card.id &&
              !GIFT_CARD_ISSUANCE_TYPES.has(movement.type),
          )
          const balanceChanged = compareMoney(
            String(card.currentBalance),
            String(card.initialBalance),
            currency,
          ) !== 0
          return moved || balanceChanged
        })
        if (usedGiftCard) {
          throw new Error(
            `GIFT_CARD_SPENT:The gift card ${usedGiftCard.cardNumber} of this invoice was already used, so the invoice cannot be voided`,
          )
        }
        // Station 1.8 (spec section 5): the void puts the goods back into the
        // stock location of the invoice, so that stock location has to sit on
        // the branch of the invoice. A stock location that was moved to
        // another branch makes the void fail BEFORE anything is written: the
        // whole transaction rolls back, so no stock, no money and no document
        // moves.
        if (sale.warehouseId) {
          const warehouseBranchId = await currentBranchOfWarehouse(
            tx as unknown as TenantDb,
            session.user.tenantId,
            sale.warehouseId
          )
          if (warehouseBranchId !== sale.branchId) {
            throw new HierarchyConflictError(
              'BRANCH_MISMATCH',
              'The stock location of this invoice is on another branch than the invoice itself.'
            )
          }
        }

        // Station 3.4 (decision D4) and station 4.5 (section 1.6, item 3): an
        // invoice that has an active return cannot be voided. The return has
        // already paid the money back and has already given the store credit
        // of the customer back; the void would take the store credit of the
        // original sale a second time and the customer would end up with twice
        // the credit. Both void routes call the same guard: it runs under the
        // lock of the verified original and before any mutation, so no return
        // can slip in between the check and the void.
        await assertNoActiveReturn(tx as unknown as TenantDb, {
          tenantId: session.user.tenantId,
          originalSaleId: id,
        })

        // Owner decision 06.07: an active accounting allocation keeps the sale
        // from being voided until the accountant releases it.
        await assertNoActiveAccountingAllocations(tx as unknown as TenantDb, sale)

        const instant = await sampleOperationClock(tx)
        const eventTime = new Date(instant)
        const preparedVoid = await prepareSalonVoidReversals(tx, sale, instant)
        const plannedSplitReplacement: PlannedVoidedSplitPartReplacement | null =
          deliveryPart && voidLinkedOrder && splitAncestry && sale.restaurantBillPartId
            ? await planVoidedSplitPartReplacement(tx as unknown as TenantDb, {
                tenantId: sale.tenantId,
                branchId: voidLinkedOrder.branchId,
                order: voidLinkedOrder,
                ancestry: splitAncestry,
                saleId: id,
                partId: sale.restaurantBillPartId,
                scope: scopeOf(session),
              })
            : null

        // Get sale items to restore stock (RLS scopes the query)
        // Lines are read in the order of the warehouse_stock row they lock (itemId,
        // then id), so two voids that share items lock them in the same order
        // (docs/pospay/LOCK_ORDER.md, rule 11).
        const saleItemsList = await tx.query.saleItems.findMany({
          where: and(
            eq(saleItems.tenantId, session.user.tenantId),
            eq(saleItems.saleId, id),
          ),
          with: {
            item: true,
          },
          orderBy: [asc(saleItems.itemId), asc(saleItems.id)],
        })

        const snapshottedSaleLineCount = countCompleteSaleUnitSnapshots(saleItemsList)

        // Lock the full inventory set in item, warehouse stock, then serial order
        // before any tracked write. Include items whose SO reservations may be restored.
        await lockVoidStockRows(tx as unknown as TenantDb, {
          tenantId: session.user.tenantId,
          warehouseId: sale.warehouseId,
          itemIds: saleItemsList
            .filter((line) =>
              line.itemId !== null &&
              (sale.salesOrderId !== null ||
                (Array.isArray(line.item) ? line.item[0] : line.item)?.trackStock === true)
            )
            .map((line) => line.itemId as string),
          serialNumberIds: saleItemsList.flatMap(line => line.serialNumberIds ?? []),
        })

        // Station 6.1 (T110): an invoice of a sales order whose lines carry the
        // accepted UOM snapshot is reversed from its stored base quantities and
        // exact source order lines. A stored snapshot is complete or absent;
        // a partially filled line is refused and never reaches the legacy path,
        // while historical invoices whose lines carry none keep the legacy
        // contract below. The order was locked above, before the invoice; the
        // plan links every line by its stored salesOrderItemId only, and a
        // refusal throws before any stock write.
        let salesOrderVoidPlan: SalesOrderInvoiceVoidPlan | null = null
        const saleItemStockTargets = new Map<string, { itemId: string; trackStock: boolean }>()
        for (const saleItem of saleItemsList) {
          if (!saleItem.itemId) continue
          const itemKey = saleItem.itemId.toLowerCase()
          if (saleItemStockTargets.has(itemKey)) continue
          const item = Array.isArray(saleItem.item) ? saleItem.item[0] : saleItem.item
          saleItemStockTargets.set(itemKey, { itemId: saleItem.itemId, trackStock: item?.trackStock === true })
        }
        // Only an invoice carrying at least one accepted UOM snapshot takes
        // planSalesOrderInvoiceVoid. Legacy pre-upgrade invoices and pure
        // non-catalogue invoices (zero UOM snapshots) take the legacy reversal
        // branch below, where salesOrderItemId is matched first so non-catalogue
        // lines also restore fulfilledQuantity and salesOrders.status while
        // migration 0183's uom_sales_order_items_counter_sync_trg keeps
        // fulfilled_base_quantity synced.
        if (sale.salesOrderId && snapshottedSaleLineCount > 0) {
          const sourceSalesOrderId = sale.salesOrderId
          if (!linkedOrder) {
            throw uomError('UOM_REFERENCE_INVALID', 'The source sales order is missing')
          }
          // Every writer of the source order holds its parent row lock first;
          // locking the source lines FOR UPDATE in id order here, after the
          // stock locks, keeps them stable from the plan through the counter
          // writes and never reverses the order of create-invoice, which
          // writes these rows after its stock locks as well.
          const orderLines = await tx
            .select({
              id: salesOrderItems.id,
              salesOrderId: salesOrderItems.salesOrderId,
              itemId: salesOrderItems.itemId,
              quantity: salesOrderItems.quantity,
              baseQuantity: salesOrderItems.baseQuantity,
              fulfilledQuantity: salesOrderItems.fulfilledQuantity,
              fulfilledBaseQuantity: salesOrderItems.fulfilledBaseQuantity,
            })
            .from(salesOrderItems)
            .where(and(
              eq(salesOrderItems.tenantId, session.user.tenantId),
              eq(salesOrderItems.salesOrderId, sourceSalesOrderId),
            ))
            .orderBy(asc(salesOrderItems.id))
            .for('update')
          salesOrderVoidPlan = planSalesOrderInvoiceVoid({
            salesOrderId: sourceSalesOrderId,
            orderStatus: linkedOrder.status,
            saleLines: saleItemsList.map((line) => ({
              salesOrderItemId: line.salesOrderItemId,
              itemId: line.itemId,
              quantity: line.quantity,
              baseQuantity: line.baseQuantity,
            })),
            orderLines: orderLines.map((line) => ({
              id: line.id,
              salesOrderId: line.salesOrderId,
              itemId: line.itemId,
              quantity: line.quantity,
              baseQuantity: line.baseQuantity,
              fulfilledQuantity: line.fulfilledQuantity,
              fulfilledBaseQuantity: line.fulfilledBaseQuantity,
            })),
          })
        }

        // Station 6.1 (T110): the physical restore of the void is planned once
        // and written once, grouped, before the serials and the order counters.
        // Restore the saved base quantities where present; only legacy lines
        // fall back to their stored commercial quantities.
        // Both run through the single loop below: one stock read, one stock
        // update or insert and one movement per item.
        const stockRestores: Array<{ itemId: string; qty: string }> = []
        if (sale.warehouseId) {
          if (salesOrderVoidPlan) {
            for (const [itemKey, restoreMills] of [...salesOrderVoidPlan.stockRestore.entries()].sort(([left], [right]) => left.localeCompare(right))) {
              const target = saleItemStockTargets.get(itemKey)
              if (!target?.trackStock || restoreMills <= BigInt(0)) continue
              stockRestores.push({ itemId: target.itemId, qty: formatBaseQuantity(restoreMills) })
            }
          } else {
            const plannedRestores = planSaleVoidStockRestore(saleItemsList.map(line => {
              const item = Array.isArray(line.item) ? line.item[0] : line.item
              return {
                itemId: line.itemId, trackStock: item?.trackStock === true,
                quantity: line.quantity, baseQuantity: line.baseQuantity,
              }
            }))
            for (const restore of plannedRestores) {
              stockRestores.push({ itemId: restore.itemId, qty: restore.quantity })
            }
          }
        }

        // Only a card that nobody touched is closed with the invoice.
        if (issuedGiftCards.length > 0) {
          await tx.update(giftCards)
            .set({ status: 'inactive' })
            .where(and(
              eq(giftCards.tenantId, session.user.tenantId),
              eq(giftCards.purchaseSaleId, id),
            ))
        }

        if (sale.warehouseId) {
          const voidWarehouseId = sale.warehouseId
          for (const restore of stockRestores) {
            // Lock and get warehouse stock (RLS scopes the query)
            const [existingStock] = await tx
              .select()
              .from(warehouseStock)
              .where(and(
                eq(warehouseStock.tenantId, session.user.tenantId),
                eq(warehouseStock.itemId, restore.itemId),
                eq(warehouseStock.warehouseId, voidWarehouseId)
              ))
              .for('update')

            if (existingStock) {
              // Update existing warehouse stock
              await tx.update(warehouseStock)
                .set({
                  currentStock: sql`${warehouseStock.currentStock} + ${restore.qty}::numeric`,
                  updatedAt: new Date(),
                })
                .where(and(eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.id, existingStock.id)))
            } else {
              // Create warehouse stock record
              await tx.insert(warehouseStock).values({
                tenantId: session.user.tenantId,
                warehouseId: voidWarehouseId,
                itemId: restore.itemId,
                currentStock: restore.qty,
                minStock: '0',
              })
            }

            // Create stock movement record
            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId: voidWarehouseId,
              // Station 1.8: the movement carries the branch of the invoice it
              // undoes.
              branchId: sale.branchId,
              itemId: restore.itemId,
              type: 'in',
              quantity: restore.qty,
              referenceType: 'sale_void',
              referenceId: id,
              notes: `Stock restored from voided sale ${sale.invoiceNo}`,
              createdBy: userId,
            }))
          }
        }

        // The active-return guard ran under the invoice lock, so the void restores the entire quantity.
        // The physical stock restore above already covered every line; this loop keeps the serials.
        for (const saleItem of saleItemsList) {
          const item = Array.isArray(saleItem.item) ? saleItem.item[0] : saleItem.item

          // Restore serial numbers to 'available' status
          const serialIds = saleItem.serialNumberIds as string[] | null
          if (serialIds?.length) {
            await allocateSerials(scopeOf(session), tx, {
              tenantId: session.user.tenantId,
              serialNumberIds: serialIds,
              newStatus: 'available',
              referenceType: 'sale_void',
              referenceId: id,
              changedBy: userId,
              notes: `Serials restored from voided sale ${sale.invoiceNo}`,
            })
            // A part of a split bill hands its serial numbers back to the
            // split: the part that replaces the voided one is collected later
            // and needs them. The reservation of the split takes the serial
            // numbers back, so the sibling part keeps the one of its own and
            // the stock of the branch carries them as reserved again.
            if (saleItem.restaurantBillPartId && saleItem.restaurantOrderItemId) {
              await allocateSerials(scopeOf(session), tx, {
                tenantId: session.user.tenantId,
                serialNumberIds: serialIds,
                newStatus: 'reserved',
                referenceType: 'split_reservation',
                referenceId: saleItem.restaurantOrderItemId,
                changedBy: userId,
                notes: `Serials re-reserved for the split after the void of sale ${sale.invoiceNo}`,
              })
              if (item?.trackStock && sale.warehouseId && saleItem.itemId) {
                await tx.update(warehouseStock).set({
                  reservedStock: sql`${warehouseStock.reservedStock} + ${serialIds.length}::numeric`,
                  updatedAt: new Date(),
                }).where(and(
                  eq(warehouseStock.tenantId, session.user.tenantId),
                  eq(warehouseStock.itemId, saleItem.itemId),
                  eq(warehouseStock.warehouseId, sale.warehouseId)
                ))
              }
            }
          }
        }

        // Reverse customer credit transactions if any
        if (sale.customerId && creditReversal) {
          const { newBalance, balanceChange } = creditReversal

          // Update customer balance
          await tx.update(customers)
            .set({
              balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
              updatedAt: new Date(),
            })
            .where(and(eq(customers.tenantId, session.user.tenantId), eq(customers.id, sale.customerId)))

          // Create reversal credit transaction record
          if (compareMoney(balanceChange, '0', currency) !== 0) {
            await tx.insert(customerCreditTransactions).values({
              tenantId: session.user.tenantId,
              customerId: sale.customerId,
              type: 'adjustment',
              amount: toDbAmount(balanceChange, currency, { integerDigits: 11 }),
              balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
              referenceType: 'sale_void',
              referenceId: id,
              notes: `Credit adjusted from voided sale ${sale.invoiceNo}`,
              createdBy: userId,
            })
          }
        }

        // Reverse loyalty points earned/redeemed from this sale
        await reverseSaleLoyalty(
          scopeOf(session),
          tx,
          sale,
          customer,
          `Loyalty points reversed from voided sale ${sale.invoiceNo}`
        )

        // RC-12: Void all associated payments with full audit trail.
        //
        // Station 3.4: a sale that was paid with several tenders has one row
        // per tender. A row that was voided earlier keeps the moment it was
        // voided: it is voided once, and its voucher is not reversed twice.
        const voidedPayments = await tx.update(payments)
          .set({
            voidedAt: eventTime,
            voidedBy: userId,
            voidReason: voidReason || 'Parent sale voided',
          })
          .where(and(
            eq(payments.saleId, id),
            eq(payments.tenantId, session.user.tenantId),
            isNull(payments.voidedAt),
          ))
          .returning({ id: payments.id })

        // Restore SO state when voiding an SO-linked invoice. Both contracts
        // plan their writes first and write them through one update per table:
        // the exact plan of a snapshotted (or line-linked) invoice restores
        // both counters of each invoiced source line, the exact eligible
        // reservation and (only for an eligible order) the order status, with
        // no itemId matching and no clamping; a legacy invoice keeps its
        // itemId matching, its clamp to zero and its current-stock cap.
        let restoredSalesOrderId: string | null = null
        if (sale.salesOrderId && (salesOrderVoidPlan || linkedOrder)) {
          const voidSalesOrderId = sale.salesOrderId
          const soLineUpdates: Array<{
            salesOrderItemId: string
            set: { fulfilledQuantity: string; fulfilledBaseQuantity?: string }
          }> = []
          const reservationRestores: Array<{ itemId: string; qty: string; capToCurrentStock: boolean }> = []

          if (salesOrderVoidPlan) {
            for (const line of salesOrderVoidPlan.lines) {
              soLineUpdates.push({
                salesOrderItemId: line.salesOrderItemId,
                set: {
                  fulfilledQuantity: line.newFulfilledQuantity,
                  ...(line.newFulfilledBaseQuantity !== null ? { fulfilledBaseQuantity: line.newFulfilledBaseQuantity } : {}),
                },
              })
            }
            if (salesOrderVoidPlan.orderEligible && sale.warehouseId) {
              for (const [itemKey, restoreMills] of [...salesOrderVoidPlan.reservationRestore.entries()].sort(([left], [right]) => left.localeCompare(right))) {
                const target = saleItemStockTargets.get(itemKey)
                if (!target?.trackStock || restoreMills <= BigInt(0)) continue
                reservationRestores.push({ itemId: target.itemId, qty: formatBaseQuantity(restoreMills), capToCurrentStock: false })
              }
            }
          } else {
            // Get SO items for matching, locked in a stable id order (LOCK_ORDER:
            // every writer of the source lines locks them FOR UPDATE in id order)
            const soItems = await tx
              .select()
              .from(salesOrderItems)
              .where(and(eq(salesOrderItems.tenantId, session.user.tenantId), eq(salesOrderItems.salesOrderId, voidSalesOrderId)))
              .orderBy(asc(salesOrderItems.id))
              .for('update')

            // For each voided sale item, decrement fulfilledQuantity and plan
            // the re-reservation. A non-catalogue line (itemId null) matches
            // its source line by the stored salesOrderItemId alone.
            const pendingSoFulfilled = new Map<string, string>()
            for (const saleItem of saleItemsList) {
              if (!saleItem.itemId && !saleItem.salesOrderItemId) continue

              // Station 4.5, section 1.6: the stored quantity is decimal text
              // at scale three; the arithmetic below stays exact.
              const restoreMinor = parseMoney(saleItem.quantity)

              if (restoreMinor <= BigInt(0)) continue
              const restoreQty = formatMinorUnits(restoreMinor)

              // Match the source line by its stored identifier first; itemId
              // matching stays only for a line that lost its link.
              const soItem = saleItem.salesOrderItemId
                ? soItems.find(si => si.id === saleItem.salesOrderItemId)
                : (saleItem.itemId ? soItems.find(si => si.itemId === saleItem.itemId) : undefined)
              if (soItem) {
                const currentFulfilled = parseMoney(soItem.fulfilledQuantity || '0')
                const rawNewFulfilled = currentFulfilled - restoreMinor
                if (rawNewFulfilled < BigInt(0)) {
                  console.warn(`Data inconsistency: fulfilledQuantity would go negative for SO item ${soItem.id} (current: ${currentFulfilled}, restore: ${restoreMinor}). Clamping to 0.`)
                }
                const newFulfilled = rawNewFulfilled < BigInt(0) ? BigInt(0) : rawNewFulfilled
                const nextFulfilled = formatMinorUnits(newFulfilled)
                soItem.fulfilledQuantity = nextFulfilled
                pendingSoFulfilled.set(soItem.id, nextFulfilled)
              }

              // Re-reserve stock on warehouseStock (cap to currentStock to
              // prevent over-reservation); a non-catalogue line holds no stock.
              if (sale.warehouseId && saleItem.itemId) {
                reservationRestores.push({ itemId: saleItem.itemId, qty: restoreQty, capToCurrentStock: true })
              }
            }

            // One update per source line, in the stable id order, however many
            // invoice lines referenced the same source line.
            for (const soItem of soItems) {
              const nextFulfilled = pendingSoFulfilled.get(soItem.id)
              if (nextFulfilled !== undefined) {
                soLineUpdates.push({
                  salesOrderItemId: soItem.id,
                  set: { fulfilledQuantity: nextFulfilled },
                })
              }
            }
          }

          // One update writes every restored source-line counter. The plan
          // verified its lines before any write; a legacy line that lost its
          // source row between the read above and this write is refused the
          // same way.
          for (const line of soLineUpdates) {
            const updatedLines = await tx.update(salesOrderItems)
              .set(line.set)
              .where(and(
                eq(salesOrderItems.tenantId, session.user.tenantId),
                eq(salesOrderItems.id, line.salesOrderItemId),
                eq(salesOrderItems.salesOrderId, voidSalesOrderId),
              ))
              .returning({ id: salesOrderItems.id })
            if (updatedLines.length !== 1) {
              throw uomError('UOM_REFERENCE_INVALID', 'The invoiced source order line is no longer available')
            }
          }

          // One locked read and one update restore every eligible reservation:
          // the plan path adds the exact restored base quantity, the legacy
          // path caps the addition at the current stock.
          if (sale.warehouseId) {
            const voidWarehouseId = sale.warehouseId
            for (const restore of reservationRestores) {
              const [stock] = await tx
                .select()
                .from(warehouseStock)
                .where(and(
                  eq(warehouseStock.tenantId, session.user.tenantId),
                  eq(warehouseStock.itemId, restore.itemId),
                  eq(warehouseStock.warehouseId, voidWarehouseId)
                ))
                .for('update')
              if (!stock) continue
              await tx.update(warehouseStock)
                .set({
                  reservedStock: restore.capToCurrentStock
                    ? sql`LEAST(${warehouseStock.reservedStock} + ${restore.qty}::numeric, ${warehouseStock.currentStock})`
                    : sql`${warehouseStock.reservedStock} + ${restore.qty}::numeric`,
                  updatedAt: new Date(),
                })
                .where(and(eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.id, stock.id)))
            }
          }

          // Recalculate SO status based on updated fulfilled quantities: the
          // exact plan path (only for an eligible order) and the legacy path
          // both read the counters they just wrote.
          const applySoStatusRestore = salesOrderVoidPlan
            ? salesOrderVoidPlan.orderEligible
            : true
          if (applySoStatusRestore) {
            const updatedSoItems = await tx
              .select()
              .from(salesOrderItems)
              .where(and(eq(salesOrderItems.tenantId, session.user.tenantId), eq(salesOrderItems.salesOrderId, voidSalesOrderId)))
              .orderBy(asc(salesOrderItems.id))

            // A fulfilled quantity is a count, not money: the plan path
            // compares the stored scale-three quantities as exact thousandths,
            // never as floats.
            const allZero = updatedSoItems.every(item =>
              salesOrderVoidPlan
                ? parseBaseQuantityText(item.fulfilledQuantity || '0', { allowNegative: false }).mills === BigInt(0)
                : parseFloat(item.fulfilledQuantity || '0') === 0
            )
            const allFulfilled = updatedSoItems.every(item =>
              salesOrderVoidPlan
                ? parseBaseQuantityText(item.fulfilledQuantity || '0', { allowNegative: false }).mills >=
                  parseBaseQuantityText(item.quantity, { allowNegative: false }).mills
                : parseFloat(item.fulfilledQuantity || '0') >= parseFloat(item.quantity)
            )
            let newStatus: 'confirmed' | 'partially_fulfilled' | 'fulfilled'
            if (allZero) {
              newStatus = 'confirmed'
            } else if (allFulfilled) {
              newStatus = 'fulfilled'
            } else {
              newStatus = 'partially_fulfilled'
            }

            await tx.update(salesOrders)
              .set({ status: newStatus, updatedAt: new Date() })
              .where(and(eq(salesOrders.tenantId, session.user.tenantId), eq(salesOrders.id, voidSalesOrderId)))
          }

          restoredSalesOrderId = voidSalesOrderId
        }

        // Void the sale
        const [voidedSale] = await tx.update(sales)
          .set({
            status: 'void',
            voidReason: voidReason || 'Sale voided',
            voidedAt: eventTime,
          })
          .where(and(eq(sales.tenantId, session.user.tenantId), eq(sales.id, id)))
          .returning()

        // Fix round 3 (MEDIUM): the void of the invoice of a table leaves the
        // table owing its money again, so the order is reopened and unlinked
        // inside the same transaction.
        //
        // An order that stays completed with the id of a void invoice can
        // never be invoiced again: the POS refuses an order that already
        // carries an invoice, and the table would owe money that nobody can
        // collect. The order goes back to the state the drawer settles from
        // ('closed'), and the link to the void invoice is cut.
        let needsTable = false
        let reclaimedTableId: string | null = null
        let updatedOrder: { id: string; branchId: string } | null = null
        if (deliveryPart && voidLinkedOrder) {
          // The voided invoice still owns its immutable allocation. Only the
          // other, unissued parts can be collected or redistributed.
          //
          // An order that was completed owed its money no more: the void
          // writes the part that replaces the voided one, so the order owes
          // that money again. The order goes back to the state the drawer
          // settles from ('closed'), so it shows up in the running bills and
          // the part that replaces the voided one can be collected.
          const [version] = await tx.update(restaurantOrders).set({
            updatedAt: nextBillVersion,
            ...(voidLinkedOrder.status === 'completed' ? { status: 'closed' } : {}),
          }).where(and(
            eq(restaurantOrders.id, voidLinkedOrder.id), eq(restaurantOrders.tenantId, sale.tenantId),
            eq(restaurantOrders.branchId, voidLinkedOrder.branchId),
          )).returning({ updatedAt: restaurantOrders.updatedAt })
          // The amount of the voided part is still owed by the customer, so the
          // void writes the part that replaces it in the same transaction: the
          // part carries the amount of the voided part, the fee of the delivery
          // moves to it and the digest of the allocation is written again.
          if (plannedSplitReplacement) {
            await materializeVoidedSplitPartReplacement(tx as unknown as TenantDb, {
              tenantId: sale.tenantId, branchId: voidLinkedOrder.branchId, order: voidLinkedOrder,
              plan: plannedSplitReplacement, actor: userId,
              version: version.updatedAt.toISOString(), scope: scopeOf(session),
            })
          }
          updatedOrder = voidLinkedOrder
        } else if (voidLinkedOrder && voidLinkedOrder.status === 'completed') {
          const {tableId,orderType} = voidLinkedOrder
          const tenantId = session.user.tenantId
          const reopen = (db: typeof tx, detach: boolean) =>
            db.update(restaurantOrders).set({
              ...(detach && {tableId:null}),
              status: 'closed',
              saleId: null,
              updatedAt: nextBillVersion,
            }).where(and(eq(restaurantOrders.id,voidLinkedOrder.id),eq(restaurantOrders.tenantId,tenantId),
              eq(restaurantOrders.branchId,voidLinkedOrder.branchId)))
          if (orderType === 'dine_in' && tableId) {
            const [other] = await tx.select({id:restaurantOrders.id}).from(restaurantOrders)
              .where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.tableId,tableId),
                eq(restaurantOrders.orderType,'dine_in'),inArray(restaurantOrders.status,['open','closed']),
                ne(restaurantOrders.id,voidLinkedOrder.id))).limit(1)
            if (table?.isActive && !other && (table.currentOrderId === voidLinkedOrder.id ||
              (!table.currentOrderId && ['available','reserved'].includes(table.status)))) {
              // A unique violation aborts the statement's transaction. Use a savepoint
              // so a late table collision cannot undo the invoice reversal.
              try {
                await tx.transaction(async savepoint => {
                  await reopen(savepoint, false)
                })
                reclaimedTableId = tableId
              } catch (error) {
                if (!isRunningTableConflict(error)) throw error
              }
              if (reclaimedTableId) {
                await tx.update(restaurantTables).set({status:'occupied',currentOrderId:voidLinkedOrder.id,occupiedAt:new Date()})
                  .where(and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,tableId)))
              }
            }
            needsTable = !reclaimedTableId
          }
          if (!reclaimedTableId) await reopen(tx, needsTable)
          updatedOrder = voidLinkedOrder
        }

        // Station 021 (T080): under the already-held restaurant_orders FOR UPDATE
        // lock, sync readiness (locks restaurant_customer_display_readiness FOR
        // UPDATE at readiness.ts:44; zero track_storage/tenant_usage trigger).
        if (voidLinkedOrder) {
          await syncOrderReadiness(tx as unknown as TenantDb, session.user.tenantId, voidLinkedOrder.branchId, voidLinkedOrder.id)
        }

        // Station 4.5 (section 1.6, item 4): the earnings of the invoice are
        // reversed in the same transaction as the status change. An invoice the
        // salon commission does not own writes nothing at all. Take Slot 12
        // tenant_usage before postSalonReversals locks salon_commission_periods
        // so service-only voids share POST /api/sales's tenant_usage ->
        // salon_commission_periods order while keeping GL planning and writes
        // strictly last (Slot 13).
        if (preparedVoid && preparedVoid.rows.length > 0) {
          await lockTenantUsageForGL(tx, session.user.tenantId)
          await postSalonReversals(tx, preparedVoid, { saleId: sale.id, branchId: sale.branchId })
        }

        // The ledger writes of this transaction span every fiscal year of the
        // vouchers that are reversed. The plan of the transaction collects them
        // BEFORE the first write, so the locks are taken in one order (the
        // years by identifier, then the accounts by identifier) and the
        // transaction never waits for the closing of a year while it holds an
        // account (P1-2 of the fourth review).
        await planGLReversals(tx, session.user.tenantId, [
          { voucherType: 'sale', voucherId: id },
          { voucherType: 'gift_card_sale', voucherId: id },
          { voucherType: 'payment', voucherId: id },
          ...voidedPayments.map((payment) => ({
            voucherType: 'payment',
            voucherId: payment.id,
          })),
          { voucherType: 'credit_payment', voucherId: id },
          ...(sale.workOrderId
            ? [{ voucherType: 'work_order_invoice', voucherId: sale.workOrderId }]
            : []),
        ])

        // Reverse GL entries for all voucher types associated with this sale
        await postVoidToGL(tx, session.user.tenantId, 'sale', id)
        await postVoidToGL(tx, session.user.tenantId, 'gift_card_sale', id)
        await postVoidToGL(tx, session.user.tenantId, 'payment', id)
        for (const voidedPayment of voidedPayments) {
          await postVoidToGL(tx, session.user.tenantId, 'payment', voidedPayment.id)
        }
        await postVoidToGL(tx, session.user.tenantId, 'credit_payment', id)
        // If this sale was from a work order invoice, also reverse WIP-to-COGS entries
        if (sale.workOrderId) {
          await postVoidToGL(tx, session.user.tenantId, 'work_order_invoice', sale.workOrderId)
        }

        // WS-2/WS-3: Return affected itemIds and warehouseId for specific broadcasts
        const affectedItemIds = [...new Set(saleItemsList.map(i => i.itemId).filter(Boolean))] as string[]
        return { voidedSale, affectedItemIds, warehouseId: sale.warehouseId, restoredSalesOrderId, updatedOrder, reclaimedTableId, needsTable }
      })
    }))

    const { voidedSale, reclaimedTableId, updatedOrder, affectedItemIds, warehouseId, restoredSalesOrderId } = result
    const tenantId = session.user.tenantId
    const branchIds = [voidedSale.branchId]
    const postVoidEffects: DeferredEffect[] = [
      () => broadcastChange(tenantId, 'sale', 'updated', id, undefined, { branchIds }),
      // Record the cancellation even if the sale publisher fails synchronously.
      () => {
        void import('@/lib/utils/activity-log').then(({ logActivity }) => logActivity({
          tenantId,
          userId,
          action: 'cancel',
          entityType: 'sale',
          entityId: id,
          entityName: voidedSale.invoiceNo,
          description: `Voided sale ${voidedSale.invoiceNo}${voidReason ? `: ${voidReason}` : ''}`,
        })).catch(error => logError('api/sales/[id]/void-activity', error))
      },
    ]
    // Fix round 3 (MEDIUM): the order of a voided invoice was reopened, so
    // the Orders screen sees the table that can be invoiced again.
    if (reclaimedTableId) {
      postVoidEffects.push(() => logAndBroadcast(tenantId, 'table', 'updated', reclaimedTableId))
    }
    if (updatedOrder) {
      postVoidEffects.push(() => logAndBroadcast(tenantId, 'restaurant-order', 'updated', updatedOrder.id, {
        branchIds: [updatedOrder.branchId],
      }))
    }
    // WS-3: Broadcast specific item stock updates (not 'all')
    for (const itemId of affectedItemIds) {
      postVoidEffects.push(() => logAndBroadcast(tenantId, 'item', 'updated', itemId, { branchIds }))
    }
    // WS-2: Broadcast warehouse-stock updates
    if (warehouseId) {
      postVoidEffects.push(() => logAndBroadcast(tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds }))
    }
    // Broadcast SO update if we restored its state
    if (restoredSalesOrderId) {
      postVoidEffects.push(() => logAndBroadcast(tenantId, 'sales-order', 'updated', restoredSalesOrderId))
    }
    flushEffects(effects)
    flushEffects(postVoidEffects)

    return NextResponse.json(result.needsTable ? {...result.voidedSale,warningCode:'TABLE_REASSIGN_REQUIRED'} : result.voidedSale)
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const message = error instanceof Error ? error.message : ''

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    // Station 6.1 (T110): a stable UOM refusal of the reversal plan is thrown
    // inside the transaction and reaches this catch only after the rollback.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    if (error instanceof SpentOverpaymentError) {
      return errorResponse(
        request,
        { error: error.message },
        { status: 409, issue: { code: 'SALE_OVERPAYMENT_SPENT' } }
      )
    }
    if (error instanceof SaleHasAccountingAllocationsError) {
      return errorResponse(
        request,
        { error: error.message, code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' },
        { status: 409, issue: { code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' } }
      )
    }
    if (message === 'USER_NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'User not found for this tenant. Please log out and log in again.' },
        { status: 400, issue: { code: 'TENANT_USER_NOT_FOUND' } }
      )
    }
    // Station 4.5: the reversal of the earnings refused the void. Nothing was
    // written: the transaction of the void rolled back with it.
    if (error instanceof SalonReversalError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    // Fix round 3 (HIGH-6): a gift card of this invoice was already spent, so
    // the void is refused. Nothing was written: the transaction rolled back
    // with the refusal.
    if (message.startsWith('GIFT_CARD_SPENT')) {
      return NextResponse.json({
        error: message.replace('GIFT_CARD_SPENT:', ''),
        code: 'GIFT_CARD_SPENT',
      }, { status: 409 })
    }
    // The allocation of the part that replaces a voided part failed: the
    // money of the bill does not add up, so the void is refused with the
    // reason of the refusal. Nothing was written: the transaction rolled back
    // with it.
    if (error instanceof SplitError) {
      // The refusal of the split names itself with a code of the split. The
      // contract only knows the codes of its catalogue, so the code of the
      // refusal is mapped to one of them: a code the catalogue knows is kept,
      // and any other refusal is a conflict of the bill.
      const code = splitIssueCode(error.message)
      return errorResponse(
        request,
        { error: error.message, code },
        { status: 409, issue: { code } },
      )
    }
    logError('api/sales/[id]', error)

    if (message === 'NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'Sale not found' },
        { status: 404, issue: { code: 'SALE_NOT_FOUND' } }
      )
    }
    if(message==='SPLIT_VOID')return NextResponse.json({error:'SPLIT_VOID'},{status:409})
    if (message === 'DEPOSIT_SALE_REQUIRES_RETURN') {
      return NextResponse.json({ code: message, error: 'Use a return for an invoice funded by a booking deposit.' }, { status: 409 })
    }
    if (message === 'ALREADY_VOIDED') {
      return errorResponse(
        request,
        { error: 'This sale has already been voided' },
        { status: 400, issue: { code: 'SALE_ALREADY_VOIDED' } }
      )
    }
    if (message === 'CANNOT_VOID_RETURN') {
      return errorResponse(
        request,
        { error: 'Return transactions cannot be voided directly' },
        { status: 400, issue: { code: 'RETURN_CANNOT_BE_VOIDED' } }
      )
    }
    // Station 3.4 (decision D4): the invoice has a return that is not voided.
    // Voiding it would give the store credit of the customer back a second
    // time.
    if (message === 'SALE_HAS_ACTIVE_RETURN') {
      return errorResponse(
        request,
        { error: 'This sale has returns and cannot be voided', code: 'SALE_HAS_ACTIVE_RETURN' },
        { status: 409, issue: { code: 'SALE_HAS_ACTIVE_RETURN' } },
      )
    }

    return errorResponse(
      request,
      { error: 'Failed to void sale' },
      { status: 500, issue: { code: 'SALE_VOID_FAILED' } }
    )
  }
}
