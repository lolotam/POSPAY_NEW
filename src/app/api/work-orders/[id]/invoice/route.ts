import { CustomerError, customerRefusal } from '@/lib/customers/policy'
import { guardReservedInvoice } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db'
import { workOrders, workOrderParts, sales, saleItems, stockMovements, heldSales, insuranceEstimates, insuranceEstimateItems, warehouseStock, warehouses, payments, customers, customerCreditTransactions, appointments, itemSerialNumbers, items } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { auditWorkOrderInvoiceIntegrity } from '@/lib/audit/realtime-hooks'
import { MoneyRangeError, MoneyScaleError, addMoney, compareMoney, mulMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import { allocateSerials } from '@/lib/inventory/serial-numbers'
import { logError } from '@/lib/ai/error-logger'
import { postSaleToGL, postWorkOrderInvoiceWipToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { requireAccountingConfig, requireOverpaymentAdvanceAccount } from '@/lib/accounting/validate-config'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createWorkOrderInvoiceSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchIdOf, findOpenShiftOfCashier, resolveBranch } from '@/lib/branches/operations'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { HierarchyConflictError } from '@/lib/branches/errors'
import type { TenantDb } from '@/lib/db/tenant-context'
import { paymentInsert, salesInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { checkOpenShiftForCash, openShiftRequiredRefusal, type OpenShiftCheck } from '@/lib/pos/open-shift'
import { assertRowFoundInScope, requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import {
  lockReferences,
  referenceErrorResponse,
  ReferenceUnavailableError,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { parseConversionFactor } from '@/lib/uom/decimal'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'
import { lockItems } from '@/lib/uom/purchase'
import { resolveItemUnits, type ResolvedItemUnit, type UomQueryable } from '@/lib/uom/resolve'
import { buildStructuredSnapshot } from '@/lib/uom/snapshot'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'

/**
 * The exact base-mill balances the parts availability of an invoice is judged
 * on (audit HIGH #5): the stock of the parts, the persistent reserved_stock
 * column of the stock rows, the parts of the other active work orders with the
 * stock-holding estimates, and the alive holds.
 */
interface AvailabilityMills {
  stockMills: Map<string, bigint>
  reservedColumnMills: Map<string, bigint>
  persistentMills: Map<string, bigint>
  heldMills: Map<string, bigint>
}

// POST convert work order to invoice
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, kept for the catch: the refusal of the
  // ledger is logged with the company of the operation.
  let requestTenantId: string | undefined
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    requestTenantId = session.user.tenantId

    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data
    // Execute with RLS tenant context
    const outcome = await withTenantTransaction(session, async (db, client) => {
      // Get work order with services and parts (RLS scopes to tenant)
      const workOrder = await db.query.workOrders.findFirst({
        where: and(
          eq(workOrders.id, workOrderId),
          eq(workOrders.tenantId, session.user.tenantId),
        ),
        with: {
          services: {
            where: (line, { eq }) => eq(line.tenantId, session.user.tenantId),
            with: {
              serviceType: true,
            },
          },
          parts: {
            where: (line, { eq }) => eq(line.tenantId, session.user.tenantId),
            with: {
              item: true,
            },
          },
        },
      })

      // Station 1.9b, B27: fail when RLS hides the work order.
      assertRowFoundInScope(scopeOf(session), workOrder)

      // LOCK-WO-INVOICE-SHIFT: the shift is the FIRST lock of this write and
      // the branch lock of the open table bills the second, the order the sale
      // route and the payment route use
      // (findOpenShiftOfCashier, FOR UPDATE -> lockBranchTableBills -> the
      // document -> the customer -> the counter -> the items). This invoice
      // used to lock the work order and the customer first and the shift last,
      // so a payment (shift, then customer) and this invoice (customer, then
      // shift) met on the two locks in the opposite order and PostgreSQL
      // answered one of them with 40P01.
      //
      // The row this statement locks is the shift the invoice belongs to: the
      // rule of the cash below is answered from it (validatedOpenShiftId) and
      // never reads pos_opening_entries again. The branch is the one the
      // unlocked read carries; a locked work order that names another branch
      // or another stock location is refused with the 409 of the optimistic
      // locking, so the branch of the shift and the branch of the locked row
      // cannot differ.
      const openShift = await findOpenShiftOfCashier(
        db as unknown as TenantDb,
        session.user.tenantId,
        userId,
        workOrder.branchId,
      )
      if (workOrder.branchId) {
        await lockBranchTableBills(db as unknown as TenantDb, session.user.tenantId, workOrder.branchId)
      }

      // Spec 007, review round 3, finding CB-R3-03: the work order is locked
      // FOR UPDATE before the customer and the appointments are locked. The
      // update of a work order locks the work order first as well, and this
      // invoice locked the customer first and the work order after five
      // statements of stock and shifts: two requests that shared a customer
      // met on the two locks in the opposite order, and PostgreSQL answered
      // one of them with 40P01.
      const [lockedWorkOrderRow] = await db
        .select({
          id: workOrders.id,
          customerId: workOrders.customerId,
          creditHeld: workOrders.creditHeld,
          creditCurrency: workOrders.creditCurrency,
        })
        .from(workOrders)
        .where(and(
          eq(workOrders.id, workOrderId),
          eq(workOrders.tenantId, session.user.tenantId),
        ))
        .for('update')
      if (!lockedWorkOrderRow) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }
      if (lockedWorkOrderRow.customerId !== workOrder.customerId) throw new CustomerError('CUSTOMER_SOURCE_STALE')

      const parsed = await validateBody(request, createWorkOrderInvoiceSchema)
      if (!parsed.success) return parsed.response
      const { expectedUpdatedAt, paymentMethod, paidAmount, creditAmount, reference, addOverpaymentToCredit } = parsed.data

      // Validate accounting configuration for the authorized order
      const acctError = await requireAccountingConfig(db, session.user.tenantId, 'work_order_invoice', { readThroughHandle: true })
      if (acctError) return acctError

      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the paid amounts are checked against it.
      const paidAmountText = parseMoneyInput(toAmountText(paidAmount ?? 0), currency)
      if (!paidAmountText.ok) {
        return NextResponse.json(
          { error: `Paid amount is not valid for ${currency}: ${paidAmountText.reason}` },
          { status: 400 },
        )
      }
      const creditAmountText = parseMoneyInput(toAmountText(creditAmount ?? 0), currency)
      if (!creditAmountText.ok) {
        return NextResponse.json(
          { error: `Credit amount is not valid for ${currency}: ${creditAmountText.reason}` },
          { status: 400 },
        )
      }

      // W2: Optimistic locking - check if work order was modified since client fetched it
      if (expectedUpdatedAt) {
        const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
        const serverUpdatedAt = workOrder.updatedAt ? new Date(workOrder.updatedAt).getTime() : 0
        if (serverUpdatedAt > clientUpdatedAt) {
          return NextResponse.json({
            error: 'Work order was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 })
        }
      }

      // Allow invoicing from any active status (draft, confirmed, in_progress, completed)
      const invoiceableStatuses = ['draft', 'confirmed', 'in_progress', 'completed']
      if (!invoiceableStatuses.includes(workOrder.status)) {
        return NextResponse.json({ error: `Work order cannot be invoiced in '${workOrder.status}' status` }, { status: 400 })
      }

      // Check if already invoiced
      if (workOrder.saleId) {
        return NextResponse.json({ error: 'Work order already invoiced' }, { status: 400 })
      }

      // Validate that there are services or parts
      if (workOrder.services.length === 0 && workOrder.parts.length === 0) {
        return NextResponse.json({ error: 'Work order must have at least one service or part' }, { status: 400 })
      }

      // Spec 007 (T042): every relationship this invoice consumes — the stored
      // customer, stock location and cost center of the work order, the service
      // type and the inventory item of every line, and the linked appointments it
      // marks — has to be available to this request before a stock query, a
      // financial effect or a write.
      // The amounts are money: the total of the work order and the amounts paid.
      const { customerId } = workOrder
      const totalAmount = moneyText(workOrder.total, currency)
      const cashCardAmount = paidAmountText.value
      const creditUsed = creditAmountText.value
      const totalPaid = addMoney(cashCardAmount, creditUsed, currency)
      const overpayment = subMoney(totalPaid, totalAmount, currency)
      const keepOverpayment = Boolean(
        addOverpaymentToCredit &&
          customerId &&
          compareMoney(cashCardAmount, '0', currency) > 0 &&
          compareMoney(overpayment, '0', currency) > 0,
      )
      const usesCredit = compareMoney(creditUsed, '0', currency) > 0
      // Review round 1, R1-06: this invoice changes the balance of the
      // customer when it uses credit or keeps an overpayment, so the customer
      // is locked FOR UPDATE at its FIRST read. A FOR SHARE followed by the
      // UPDATE of the balance deadlocks two invoices of the same customer.
      if (usesCredit && !customerId) throw new CustomerError('ON_ACCOUNT_NEEDS_CUSTOMER')
      if (compareMoney(cashCardAmount, '0', currency) > 0 && (paymentMethod === 'credit' || paymentMethod === 'gift_card'))
        throw new CustomerError('INVALID_ORDER_COVERAGE')

      const consumed: TenantReference[] = []
      if (workOrder.customerId) {
        consumed.push({
          kind: 'customer',
          id: workOrder.customerId,
          lock: 'update',
        })
      }
      if (workOrder.warehouseId) consumed.push({ kind: 'warehouse', id: workOrder.warehouseId })
      if (workOrder.costCenterId) consumed.push({ kind: 'costCenter', id: workOrder.costCenterId })
      for (const service of workOrder.services) {
        if (service.serviceTypeId) consumed.push({ kind: 'serviceType', id: service.serviceTypeId })
      }
      // The item of every part is NOT locked with the other references: the
      // lock of an item row comes AFTER the INV counter, the order the sale
      // route follows (the counter, then the items). The item rows are read
      // without a lock below and locked after the counter. The lock that
      // follows the counter is FOR UPDATE — the mode the inventory prelock of
      // the same rows takes right after it — so the two locks of one request
      // never meet as FOR SHARE and then FOR UPDATE, which deadlocked two
      // invoices that share an item (PostgreSQL answered one of them with
      // 40P01).
      const itemReferences: TenantReference[] = []
      for (const part of workOrder.parts) {
        if (part.itemId) itemReferences.push({ kind: 'item', id: part.itemId, lock: 'update' })
      }
      const linkedAppointmentRows = await db
        .select({ id: appointments.id })
        .from(appointments)
        .where(and(eq(appointments.workOrderId, workOrderId), eq(appointments.tenantId, session.user.tenantId)))
      for (const linked of linkedAppointmentRows) {
        // The invoice marks the linked appointments as completed.
        consumed.push({ kind: 'appointment', id: linked.id, lock: 'update' })
      }
      const locked = await lockReferences(db as unknown as TenantDb, session, consumed)

      // Spec 007 (T042), the item of every part: the row is read WITHOUT a
      // lock here, because the lock of an item row comes after the INV
      // counter (the order of the sale route). The refusal of an item that is
      // not available therefore has to happen HERE, before the counter: a
      // refused invoice never burns a number (station 1.10, K8).
      //
      // The rule is the rule of the reference contract for an item: the row
      // belongs to the tenant of this request. The rows are read again, under
      // their lock, after the counter, and the invoice writes from the locked
      // rows.
      const itemRowsById = new Map<string, typeof items.$inferSelect>()
      if (itemReferences.length > 0) {
        const itemRows = await db
          .select()
          .from(items)
          .where(and(
            eq(items.tenantId, session.user.tenantId),
            inArray(items.id, itemReferences.map((reference) => reference.id)),
          ))
        for (const row of itemRows) itemRowsById.set(row.id, row)
        if (itemRowsById.size !== new Set(itemReferences.map((reference) => reference.id)).size) {
          // An item of a part is not available to this request.
          throw new ReferenceUnavailableError()
        }
      }

      // Issue 8: Verify stock using available stock (currentStock - reservations from OTHER sources)
      // Calculate reserved stock from other work orders, held sales, and estimates (RLS scopes)
      // Audit HIGH #5: every balance below is exact at base mills — the stored
      // quantities, the persistent reserved_stock column and the held lines are
      // parsed with the shared parsers, and the repeated demand of one item is
      // aggregated, so two part lines of the same item never pass on a float
      // rounding of their sum. The reader is a closure of the handle it reads
      // on: the check before the counter reads the unlocked connection, and the
      // recheck under the inventory locks reads the transaction.
      const partItemIds = workOrder.parts
        .filter((part) => part.itemId)
        .map((part) => part.itemId as string)

      const readAvailabilityMills = async (handle: TenantDb): Promise<AvailabilityMills> => {
        const stockMills = new Map<string, bigint>()
        const reservedColumnMills = new Map<string, bigint>()
        const persistentMills = new Map<string, bigint>()
        const heldMills = new Map<string, bigint>()
        const tenantId = session.user.tenantId

        // The stock of EVERY part is read, tracked or not: the check is made
        // again on the locked rows after the counter, and an item that turned
        // to a tracked item after the first read needs its stock then.
        if (partItemIds.length > 0) {
          if (workOrder.warehouseId) {
            // Get stock from specific warehouse
            const stockData = await handle
              .select({
                itemId: warehouseStock.itemId,
                currentStock: sql<string>`COALESCE(${warehouseStock.currentStock}, '0')`,
                reservedStock: sql<string>`COALESCE(${warehouseStock.reservedStock}, '0')`,
              })
              .from(warehouseStock)
              .where(
                and(
                  eq(warehouseStock.warehouseId, workOrder.warehouseId),
                  eq(warehouseStock.tenantId, tenantId),
                  sql`${warehouseStock.itemId} IN (${sql.join(partItemIds.map(id => sql`${id}`), sql`, `)})`
                )
              )

            for (const s of stockData) {
              stockMills.set(s.itemId.toLowerCase(), parseBaseQuantityText(s.currentStock).mills)
              reservedColumnMills.set(s.itemId.toLowerCase(), parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
            }
          } else {
            // No warehouse assigned - aggregate stock across all warehouses (fallback).
            //
            // Station 1.9b, review round 2 (finding 3): a scoped person reads the
            // warehouses of their own branches only, so the stock of the other
            // branches neither allows the invoice nor reaches the answer.
            // Every row is validated by itself (the single-row storage bound) and
            // the sums accumulate as unbounded bigints, so a sum of many rows
            // never fails the bound of one row.
            const stockData = await handle
              .select({
                itemId: warehouseStock.itemId,
                currentStock: warehouseStock.currentStock,
                reservedStock: warehouseStock.reservedStock,
              })
              .from(warehouseStock)
              .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
              .where(and(
                eq(warehouseStock.tenantId, tenantId),
                sql`${warehouseStock.itemId} IN (${sql.join(partItemIds.map(id => sql`${id}`), sql`, `)})`,
                warehouseBranchFilter(scopeOf(session), warehouses.branchId)
              ))

            for (const s of stockData) {
              const key = s.itemId.toLowerCase()
              stockMills.set(key, (stockMills.get(key) ?? BigInt(0)) + parseBaseQuantityText(s.currentStock).mills)
              reservedColumnMills.set(key, (reservedColumnMills.get(key) ?? BigInt(0)) +
                parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
            }
          }
        }

        // The reservations of the OTHER active work orders, this order
        // excluded: its own parts are the demand being checked.
        const workOrderReservedWhere = workOrder.warehouseId
          ? and(
              sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
              eq(workOrders.warehouseId, workOrder.warehouseId),
              eq(workOrders.tenantId, tenantId),
              eq(workOrderParts.tenantId, tenantId),
              sql`${workOrders.id} != ${workOrderId}`
            )
          : and(
              sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
              eq(workOrders.tenantId, tenantId),
              eq(workOrderParts.tenantId, tenantId),
              sql`${workOrders.id} != ${workOrderId}`
            )

        const reservedFromOtherWorkOrders = await handle
          .select({
            itemId: workOrderParts.itemId,
            reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
          })
          .from(workOrderParts)
          .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, tenantId)))
          .where(workOrderReservedWhere)
          .groupBy(workOrderParts.itemId)
        for (const r of reservedFromOtherWorkOrders) {
          if (!r.itemId) continue
          const key = r.itemId.toLowerCase()
          persistentMills.set(key, (persistentMills.get(key) ?? BigInt(0)) + parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
        }

        // Only count non-expired held sales for stock reservation. A corrupt
        // hold refuses the invoice: it is never counted as zero.
        const heldSalesWhere = workOrder.warehouseId
          ? and(
              eq(heldSales.warehouseId, workOrder.warehouseId),
              eq(heldSales.tenantId, tenantId),
              sql`${heldSales.expiresAt} > NOW()`
            )
          : and(
              eq(heldSales.tenantId, tenantId),
              sql`${heldSales.expiresAt} > NOW()`
            )

        const heldSalesData = await handle.query.heldSales.findMany({
          where: heldSalesWhere,
        })
        for (const held of heldSalesData) {
          const cartItems = held.cartItems as unknown
          if (!Array.isArray(cartItems)) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
          }
          for (const item of cartItems) {
            if (typeof item !== 'object' || item === null || Array.isArray(item)) {
              throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
            }
            const itemId = item.itemId
            if (typeof itemId !== 'string' || itemId.length === 0) continue
            const key = itemId.toLowerCase()
            heldMills.set(key, (heldMills.get(key) ?? BigInt(0)) + readHeldLineBaseMills(item))
          }
        }

        // The estimates that hold their stock on the location.
        const estimatesReservedWhere = workOrder.warehouseId
          ? and(
              eq(insuranceEstimates.holdStock, true),
              eq(insuranceEstimates.warehouseId, workOrder.warehouseId),
              eq(insuranceEstimates.tenantId, tenantId),
              eq(insuranceEstimateItems.tenantId, tenantId),
              sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
              sql`${insuranceEstimateItems.itemId} IS NOT NULL`
            )
          : and(
              eq(insuranceEstimates.holdStock, true),
              eq(insuranceEstimates.tenantId, tenantId),
              eq(insuranceEstimateItems.tenantId, tenantId),
              sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
              sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
              // Station 1.9b, review round 2 (finding 3): the reservations of the
              // estimates of the stock locations of the other branches are not
              // part of the available stock of a scoped person.
              warehouseBranchFilter(scopeOf(session), warehouses.branchId)
            )

        const reservedFromEstimates = await handle
          .select({
            itemId: insuranceEstimateItems.itemId,
            reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
          })
          .from(insuranceEstimateItems)
          .innerJoin(insuranceEstimates, and(eq(insuranceEstimateItems.estimateId, insuranceEstimates.id), eq(insuranceEstimates.tenantId, tenantId)))
          .leftJoin(warehouses, and(
            eq(insuranceEstimates.warehouseId, warehouses.id),
            eq(warehouses.tenantId, tenantId),
          ))
          .where(estimatesReservedWhere)
          .groupBy(insuranceEstimateItems.itemId)
        for (const r of reservedFromEstimates) {
          if (!r.itemId) continue
          const key = r.itemId.toLowerCase()
          persistentMills.set(key, (persistentMills.get(key) ?? BigInt(0)) + parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
        }

        return { stockMills, reservedColumnMills, persistentMills, heldMills }
      }

      // The repeated demand of the parts of this work order, aggregated per
      // item in exact base mills: two lines of the same item are one demand.
      const requiredMillsByItem = new Map<string, bigint>()
      for (const part of workOrder.parts) {
        if (!part.itemId) continue
        const key = part.itemId.toLowerCase()
        requiredMillsByItem.set(
          key,
          (requiredMillsByItem.get(key) ?? BigInt(0)) + parseBaseQuantityText(part.quantity, { allowNegative: false }).mills,
        )
      }

      // C2: Verify stock for all parts before invoicing using available stock (RLS scopes)
      /**
       * The parts whose stock is not enough, as the rows of the items say it.
       *
       * The rows are the ones the check is made on: the rows that were read
       * before the counter, and the rows that were locked after it. The
       * comparison is exact at base mills: the available stock is the current
       * stock minus the persistent reserved_stock column, minus the
       * reservations of the other work orders and of the holding estimates,
       * minus the alive holds.
       */
      const partsWithoutStock = (
        rows: ReadonlyMap<string, Pick<typeof items.$inferSelect, 'id' | 'name' | 'trackStock'>>,
        availability: AvailabilityMills,
      ): string[] => {
        const insufficient: string[] = []
        for (const part of workOrder.parts) {
          if (!part.itemId) continue
          const item = rows.get(part.itemId)
          if (!item || !item.trackStock) continue
          const key = part.itemId.toLowerCase()
          const requiredMills = requiredMillsByItem.get(key) ?? BigInt(0)
          const availableMills =
            (availability.stockMills.get(key) ?? BigInt(0)) -
            (availability.reservedColumnMills.get(key) ?? BigInt(0)) -
            (availability.persistentMills.get(key) ?? BigInt(0)) -
            (availability.heldMills.get(key) ?? BigInt(0))
          if (availableMills < requiredMills) {
            // The available stock is a quantity, not money: it keeps two decimals.
            insufficient.push(`${item.name} (need: ${Number(requiredMills) / 1000}, available: ${(Number(availableMills) / 1000).toFixed(2)})`)
          }
        }
        return insufficient
      }

      const insufficientStockParts = partsWithoutStock(itemRowsById, await readAvailabilityMills(db))

      if (insufficientStockParts.length > 0) {
        return NextResponse.json({
          error: `Insufficient stock for parts: ${insufficientStockParts.join(', ')}`,
          insufficientStockParts,
        }, { status: 400 })
      }

      // Fix round 2, P1-2 (owner decision A): the cash of this invoice is
      // taken in the open shift of the cashier. The shift was locked at the
      // first lock of this request (findOpenShiftOfCashier, FOR UPDATE), so an
      // invoice never waits for a shift behind a work order another request
      // already holds. The refusal comes before the transaction, so it writes
      // nothing at all.
      const cashMethod = (paymentMethod || 'cash') === 'cash'
      const hasCashTender = cashMethod && compareMoney(paidAmountText.value, '0', currency) > 0
      // Review round 1, P1-a: the rule of the cash is answered from the row
      // that was locked above and never reads pos_opening_entries a second
      // time. A cash invoice whose cashier has no open shift is refused here
      // with the refusal of the rule itself.
      const invoiceShiftCheck: OpenShiftCheck = hasCashTender && !openShift
        ? openShiftRequiredRefusal()
        : await checkOpenShiftForCash({
          db,
          tenantId: session.user.tenantId,
          branchId: workOrder.branchId,
          userId,
          hasCashTender,
          // Only a cash invoice belongs to the drawer of a shift: an invoice
          // that takes no cash keeps the answer it had (no shift at all), so
          // the validated row is passed for the cash alone.
          validatedOpenShiftId: hasCashTender ? openShift?.id ?? null : null,
        })
      if (!invoiceShiftCheck.ok) {
        return NextResponse.json(
          {
            error: invoiceShiftCheck.error,
            code: invoiceShiftCheck.code,
            ...(invoiceShiftCheck.reason ? { reason: invoiceShiftCheck.reason } : {}),
          },
          { status: invoiceShiftCheck.status },
        )
      }

      // Create sale and items in transaction
      const result = await db.transaction(async (tx) => {
        // Lock work order row to prevent double invoicing race condition
        const [lockedWO] = await tx
          .select({
            saleId: workOrders.saleId,
            status: workOrders.status,
            total: workOrders.total,
            customerId: workOrders.customerId,
            updatedAt: workOrders.updatedAt,
            // Station 1.8: the site of the work order and its stock location.
            branchId: workOrders.branchId,
            warehouseId: workOrders.warehouseId,
          })
          .from(workOrders)
          .where(and(
            eq(workOrders.id, workOrderId),
            eq(workOrders.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the work order under lock.
        assertRowFoundInScope(scopeOf(session), lockedWO)

        if (
          lockedWO.total !== workOrder.total ||
          lockedWO.customerId !== workOrder.customerId ||
          lockedWO.updatedAt.getTime() !== workOrder.updatedAt.getTime() ||
          // Review round 1, P1-a: the shift was locked for the branch the
          // unlocked read carried and the stock was checked for the stock
          // location it carried. A locked row that names another branch or
          // another stock location is a concurrent change, refused like
          // every other one instead of being re-resolved.
          lockedWO.branchId !== workOrder.branchId ||
          lockedWO.warehouseId !== workOrder.warehouseId
        ) {
          return NextResponse.json({
            error: 'Work order changed. Please refresh and try again.',
            code: 'CONFLICT',
          }, { status: 409 })
        }

        if (lockedWO.saleId) {
          throw new Error('ALREADY_INVOICED')
        }

        if (!['draft', 'confirmed', 'in_progress', 'completed'].includes(lockedWO.status)) {
          throw new Error('INVALID_STATUS')
        }

        // The money of this invoice belongs to the drawer of that shift.
        const invoiceShiftId = invoiceShiftCheck.ok ? invoiceShiftCheck.shiftId : null

        // Station 1.8: the branch of this operation.
        //
        // The work order is the parent of this invoice: the branch of the
        // invoice is the branch the work order was taken at. A work order
        // without a stamp falls back to the branch of its own stock
        // location, and a work order without a stock location to the default
        // branch of the company.
        const saleBranchId = lockedWO.branchId
        // The parts-issue movements move the goods of the stock location of
        // the work order, so they carry the branch of THAT stock location.
        let movementBranchId: string = lockedWO.branchId

        if (lockedWO.warehouseId) {
          const warehouseBranch = await resolveBranch(
            tx as unknown as TenantDb,
            session.user.tenantId,
            { kind: 'warehouse', warehouseId: lockedWO.warehouseId }
          )
          movementBranchId = branchIdOf(warehouseBranch)
          if (movementBranchId !== saleBranchId) {
            // The stock location of the parts and the site of the work order
            // have to agree: another branch is a site conflict, not a silent
            // re-stamp of the invoice.
            throw new HierarchyConflictError(
              'BRANCH_MISMATCH',
              'The stock location of this work order is on another branch than the work order itself.'
            )
          }
        }

        // Calculate payment amounts
        const saleStatus = compareMoney(totalPaid,totalAmount,currency)>=0 ? 'completed'
          : compareMoney(totalPaid,'0',currency)>0 ? 'partial' : 'pending'

        if (keepOverpayment) {
          const errorResponse = await requireOverpaymentAdvanceAccount(tx, session.user.tenantId)
          if (errorResponse) return errorResponse
        }

        // Lock order (station 1.10, F4): the counter is taken after the customer row is
        // locked, so an invoice that waits for the counter cannot block a return that holds
        // the customer row.
        //
        // Review round 1, R1-06: the customer is locked at its FIRST read, by the validator,
        // with the mode this request needs: FOR UPDATE for debt or balance changes and FOR SHARE
        // otherwise. The row locked there is the row this invoice reads, so the balance
        // cannot change between the two.
        const lockedCustomer = customerId ? locked.row('customer', customerId) : undefined
        let creditBalance = moneyText(lockedCustomer?.balance || '0', currency)
        if (usesCredit && customerId) {
          if (!lockedCustomer) throw new Error('CUSTOMER_NOT_FOUND')
          if (compareMoney(creditBalance, creditUsed, currency) < 0) {
            throw new Error('INSUFFICIENT_CREDIT')
          }
        }

        // The invoice number comes from the per-tenant counter. It is taken right before the
        // insert, after every check that returns an error, so a refused invoice never burns a
        // number (station 1.10, K8).
        await guardReservedInvoice(tx as unknown as TenantDb, {
          tenantId: session.user.tenantId, customerId, total: totalAmount, paid: totalPaid, currency,
          supplied: parsed.data.customerId, clientTotal: parsed.data.total,
          release: lockedWorkOrderRow.creditHeld,
          nextHold: '0',
          sourceCurrency: lockedWorkOrderRow.creditCurrency,
        })
        const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'INV')

        // The rows of the items are locked AFTER the counter: the sale route
        // takes the INV counter before it locks the items, and two writers
        // that take the same two locks in the opposite order meet on a
        // deadlock (PostgreSQL answers one of them with 40P01).
        //
        // The order of the locks of this invoice is the order of the
        // documents: work order -> customer -> appointment -> counter ->
        // item.
        //
        // The rows that were read before the move are verified here: the
        // invoice writes from the locked rows, and the stock check made
        // before the counter is confirmed against the row that was locked
        // (the stock of the item is verified again, under its own lock,
        // before the movement is written).
        const lockedItems = await lockReferences(tx as unknown as TenantDb, session, itemReferences)
        const lockedItemRows = new Map<string, typeof items.$inferSelect>()
        for (const reference of itemReferences) {
          const row = lockedItems.row('item', reference.id)
          if (!row) {
            // The validator refuses an item that is not available, so a row
            // that is missing here is a contradiction: the invoice refuses
            // itself instead of writing a sale without the line of the part.
            throw new ReferenceUnavailableError()
          }
          lockedItemRows.set(reference.id, row)
        }

        // Station 6.1 (T071): a work-order part is entered in the base unit.
        // Its invoice line freezes the accepted factor-one snapshot and the
        // historical cost at issue. Lock the referenced mappings after the
        // items (lock order 11a -> 11b) and before the first tracked write,
        // then resolve the active base mapping with the shared resolver.
        // Legacy work-order lines carry no unit metadata; they resolve to the
        // active base mapping of the item and never receive a synthetic one.
        const trackedPartItemIds = Array.from(new Set(
          workOrder.parts
            .filter((part) => part.itemId && lockedItemRows.get(part.itemId)?.trackStock)
            .map((part) => part.itemId as string),
        ))
        const resolvedBaseByItem = new Map<string, ResolvedItemUnit>()
        if (trackedPartItemIds.length > 0) {
          await lockItems(tx as unknown as TenantDb, client as unknown as UomQueryable, session.user.tenantId, trackedPartItemIds, workOrder.warehouseId ?? undefined)
          const resolvedUnits = await resolveItemUnits(client as unknown as UomQueryable, trackedPartItemIds.map((itemId) => ({
            tenantId: session.user.tenantId,
            itemId,
            context: 'sale' as const,
            allowLegacyOmission: true,
          })))
          const oneFactor = parseConversionFactor('1')
          resolvedUnits.forEach((unit, index) => {
            if (!unit.isBase || parseConversionFactor(unit.conversionFactor).scaled9 !== oneFactor.scaled9) {
              throw uomError('UOM_BASE_FACTOR_INVALID')
            }
            resolvedBaseByItem.set(trackedPartItemIds[index], unit)
          })
        }

        // Build every tracked part's immutable snapshot and exact issue cost
        // from the locked item and mapping before the first header or line is
        // written. Zero is an explicit cost, never null; a non-stock part
        // keeps its existing unsnapshotted treatment.
        const partEvidenceById = new Map<string, {
          snapshot: ReturnType<typeof buildStructuredSnapshot>
          lineCogs: string
        }>()
        for (const part of workOrder.parts) {
          if (!part.itemId) continue
          const item = lockedItemRows.get(part.itemId)
          if (!item?.trackStock) continue
          const unit = resolvedBaseByItem.get(part.itemId)
          if (!unit) throw uomError('UOM_UNIT_REQUIRED')
          const snapshot = buildStructuredSnapshot({
            itemUnitId: unit.itemUnitId,
            unitCode: unit.unitCode,
            baseUnitCode: unit.baseUnitCode,
            conversionFactor: unit.conversionFactor,
            quantityIncrement: unit.quantityIncrement,
            unitVersion: unit.unitVersion,
            quantity: part.quantity,
            whole: item.requiresWholeQuantity || item.trackSerialNumbers,
          })
          const lineCogs = mulMoney(snapshot.baseQuantity, moneyText(item.costPrice, currency), currency)
          partEvidenceById.set(part.id, { snapshot, lineCogs })
        }

        // The stock check above was made on the rows that were read before
        // the move. It is made again under the inventory locks: the stock
        // rows of the tracked parts were locked FOR UPDATE by the prelock
        // (11c), and the reservations are read again inside the transaction,
        // so a concurrent sale or hold that passed the first check is caught
        // here before the sale is written. An item that turned to a tracked
        // item after the first read is checked for the first time here, so
        // the invoice refuses it instead of writing a movement it never
        // verified. The refusal rolls the transaction back, so the number of
        // the counter is not burned.
        if (trackedPartItemIds.length > 0) {
          const lockedAvailability = await readAvailabilityMills(tx as unknown as TenantDb)
          const insufficientAfterLock = partsWithoutStock(lockedItemRows, lockedAvailability)
          if (insufficientAfterLock.length > 0) {
            throw new Error(`INSUFFICIENT_STOCK:${insufficientAfterLock.join(', ')}`)
          }
        }

        // Station 1.9, K6: the invoice lands in the branch of the work order,
        // so that branch has to be inside the scope of the person.
        requireBranchAccess(scopeOf(session), saleBranchId)

        const saleResult = await tx.insert(sales).values(salesInsert({
          tenantId: session.user.tenantId,
          invoiceNo,
          workOrderId,
          customerId,
          warehouseId: workOrder.warehouseId,
          // Station 1.8: the branch of the operation.
          branchId: saleBranchId,
          costCenterId: workOrder.costCenterId || null,
          subtotal: toDbAmount(workOrder.subtotal, currency, { integerDigits: 11 }),
          discountAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(workOrder.taxAmount, currency, { integerDigits: 11 }),
          total: toDbAmount(totalAmount, currency, { integerDigits: 11 }),
          paidAmount: toDbAmount(totalPaid, currency, { integerDigits: 11 }),
          paymentMethod: (paymentMethod || 'cash') as typeof sales.$inferInsert['paymentMethod'],
          status: saleStatus,
          createdBy: userId,
          // Fix round 2, P1-2: the money of this invoice belongs to the
          // drawer of the shift of the cashier.
          posOpeningEntryId: invoiceShiftId,
          // Station 4.5 (section 1.8): the marks of the invoice. This writer is not
          // the salon one, so its invoice stays claimable by the legacy calculator.
          ...(await invoiceMarksFor(tx as unknown as TenantDb, {
            tenantId: session.user.tenantId,
            writer: 'work_order_invoice',
            owner: 'legacy',
          })),
        })).returning()
        const newSale = (saleResult as typeof sales.$inferSelect[])[0]

        // Create sale items from services (labor)
        for (const service of workOrder.services) {
          const serviceName = service.serviceType?.name || service.description || 'Labor'
          await tx.insert(saleItems).values({
            tenantId: session.user.tenantId,
            saleId: newSale.id,
            itemId: null, // Services don't have item IDs
            itemName: `Labor: ${serviceName}`,
            quantity: service.hours,
            unitPrice: toDbAmount(service.rate, currency, { integerDigits: 11 }),
            discount: toDbAmount('0', currency, { integerDigits: 11 }),
            tax: toDbAmount('0', currency, { integerDigits: 11 }),
            total: toDbAmount(service.amount, currency, { integerDigits: 11 }),
          })
        }

        // Create sale items from parts and update stock
        // Use row-level locking to prevent race conditions in multi-user scenarios
        for (const part of workOrder.parts) {
          const item = part.itemId ? lockedItemRows.get(part.itemId) : undefined
          if (!item) continue
          const evidence = partEvidenceById.get(part.id)
          const snapshot = evidence?.snapshot ?? null
          const lineCogs = evidence?.lineCogs ?? null
          const physicalQuantity = snapshot?.baseQuantity ?? part.quantity

          // Auto-pick serial numbers for serial-tracked items
          let pickedSerialIds: string[] | null = null
          if (item.trackSerialNumbers && workOrder.warehouseId) {
            const requiredQty = Math.ceil(parseFloat(physicalQuantity))
            const availableSerials = await tx.select()
              .from(itemSerialNumbers)
              .where(and(
                eq(itemSerialNumbers.itemId, part.itemId),
                eq(itemSerialNumbers.warehouseId, workOrder.warehouseId),
                eq(itemSerialNumbers.status, 'available'),
                eq(itemSerialNumbers.tenantId, session.user.tenantId),
              ))
              .limit(requiredQty)

            if (availableSerials.length > 0) {
              pickedSerialIds = availableSerials.map(s => s.id)
              await allocateSerials(scopeOf(session), tx, {
                tenantId: session.user.tenantId,
                serialNumberIds: pickedSerialIds,
                newStatus: 'sold',
                referenceType: 'work_order',
                referenceId: workOrderId,
                changedBy: userId,
              })
            }
          }

          // Create sale item
          await tx.insert(saleItems).values({
            tenantId: session.user.tenantId,
            saleId: newSale.id,
            itemId: part.itemId,
            itemName: item.name,
            quantity: part.quantity,
            ...(snapshot ? {
              itemUnitId: snapshot.itemUnitId,
              unitCode: snapshot.unitCode,
              baseUnitCode: snapshot.baseUnitCode,
              conversionFactor: snapshot.conversionFactor,
              quantityIncrement: snapshot.quantityIncrement,
              unitVersion: snapshot.unitVersion,
              baseQuantity: snapshot.baseQuantity,
            } : {}),
            unitPrice: toDbAmount(part.unitPrice, currency, { integerDigits: 11 }),
            discount: toDbAmount('0', currency, { integerDigits: 11 }),
            tax: toDbAmount('0', currency, { integerDigits: 11 }),
            total: toDbAmount(part.total, currency, { integerDigits: 11 }),
            lineCogs: lineCogs === null ? null : toDbAmount(lineCogs, currency, { integerDigits: 13 }),
            serialNumberIds: pickedSerialIds,
          })

          // Update warehouse stock (safe now because row is locked)
          if (item.trackStock && workOrder.warehouseId) {
            const requiredQty = parseFloat(physicalQuantity)

            // Lock and verify stock inside transaction to prevent race conditions
            const [lockedStock] = await tx
              .select()
              .from(warehouseStock)
              .where(and(
                eq(warehouseStock.itemId, part.itemId),
                eq(warehouseStock.warehouseId, workOrder.warehouseId),
                eq(warehouseStock.tenantId, session.user.tenantId),
              ))
              .for('update')

            const currentStock = lockedStock ? parseFloat(lockedStock.currentStock) : 0

            // Issue 4: Prevent negative stock - final check with row lock
            if (currentStock < requiredQty) {
              throw new Error(`INSUFFICIENT_STOCK:${item.name} (need: ${requiredQty}, have: ${currentStock})`)
            }

            if (lockedStock) {
              await tx.update(warehouseStock)
                .set({
                  currentStock: sql`${warehouseStock.currentStock} - ${physicalQuantity}`,
                  updatedAt: new Date(),
                })
                .where(and(
                eq(warehouseStock.id, lockedStock.id),
                eq(warehouseStock.tenantId, session.user.tenantId),
              ))
            }

            // Create stock movement
            // Station 1.9, K6: the movement lands in the branch of its own
            // stock location, so that branch has to be inside the scope of the
            // person.
            requireBranchAccess(scopeOf(session), movementBranchId)

            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId: workOrder.warehouseId,
              // Station 1.8: the movement carries the branch of its own
              // stock location.
              branchId: movementBranchId,
              itemId: part.itemId,
              type: 'out',
              quantity: physicalQuantity,
              referenceType: 'work_order',
              referenceId: workOrderId,
              notes: `Work Order ${workOrder.orderNo}`,
              createdBy: userId,
            }))
          }
        }

        // Record payment if amount > 0
        if (Number(cashCardAmount) > 0) {
          await tx.insert(payments).values(paymentInsert({
            tenantId: session.user.tenantId,
            saleId: newSale.id,
            // Station 1.8: the payment copies the branch of the sale it pays.
            branchId: newSale.branchId,
            amount: toDbAmount(cashCardAmount, currency, { integerDigits: 11 }),
            method: (paymentMethod || 'cash') as typeof payments.$inferInsert['method'],
            reference: reference || null,
            receivedBy: userId,
            // Fix round 2, P1-2: a cash row carries the shift whose drawer
            // holds the money; a card row belongs to no drawer.
            posOpeningEntryId: invoiceShiftId,
          }))
        }

        // Handle customer credit payment
        if (usesCredit && customerId) {
          creditBalance = subMoney(creditBalance, creditUsed, currency)
          await tx.update(customers)
            .set({ balance: toDbAmount(creditBalance, currency, { integerDigits: 11 }), updatedAt: new Date() })
            .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))

          await tx.insert(customerCreditTransactions).values({
            tenantId: session.user.tenantId,
            customerId,
            amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
            balanceAfter: toDbAmount(creditBalance, currency, { integerDigits: 11 }),
            type: 'use',
            notes: `Payment for invoice ${invoiceNo}`,
            referenceType: 'sale',
            referenceId: newSale.id,
            createdBy: userId,
          })

          await tx.insert(payments).values(paymentInsert({
            tenantId: session.user.tenantId,
            saleId: newSale.id,
            // Station 1.8: the payment copies the branch of the sale it pays.
            branchId: newSale.branchId,
            amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
            method: 'credit',
            reference: `Credit payment`,
            receivedBy: userId,
          }))
        }

        // Handle overpayment to credit
        let overpaymentCredited = 0
        if (keepOverpayment && customerId && lockedCustomer) {
          overpaymentCredited = moneyNumber(overpayment, currency)
          const newBalance = addMoney(creditBalance, overpayment, currency)
          await tx.update(customers)
            .set({ balance: toDbAmount(newBalance, currency, { integerDigits: 11 }), updatedAt: new Date() })
            .where(and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)))

          await tx.insert(customerCreditTransactions).values({
            tenantId: session.user.tenantId,
            customerId,
            amount: toDbAmount(overpayment, currency, { integerDigits: 11 }),
            balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
            type: 'overpayment',
            notes: `Overpayment from invoice ${invoiceNo}`,
            referenceType: 'sale',
            referenceId: newSale.id,
            createdBy: userId,
          })
        }

        // Update work order status and link to sale
        await tx.update(workOrders)
          .set({
            status: 'invoiced',
            saleId: newSale.id,
            creditHeld: '0',
            creditCurrency: null,
            updatedAt: new Date(),
          })
          .where(and(
            eq(workOrders.id, workOrderId),
            eq(workOrders.tenantId, session.user.tenantId),
          ))

        // Mark linked appointment as completed (if any)
        // Station 1.9, K6: the linked appointment carries the branch of the
        // work order it was converted from (the two stamps have to agree), so
        // it is inside the scope of the person as well.
        await tx.update(appointments)
          .set({
            status: 'completed',
            updatedAt: new Date(),
          })
          .where(and(
            eq(appointments.workOrderId, workOrderId),
            eq(appointments.tenantId, session.user.tenantId),
          ))

        // Post sale to GL — INSIDE the transaction so GL and sale are atomic.
        // If GL fails, the entire transaction (sale, stock, payments) rolls back.
        {
          // Calculate COGS from parts with cost prices
          // The cost of goods sold is money: the quantity times the unit cost of every
          // part, summed exactly at the currency's decimals.
          const cogsLines: string[] = []
          for (const part of workOrder.parts) {
            const evidence = partEvidenceById.get(part.id)
            if (evidence) {
              // Structured tracked lines post the frozen historical issue cost.
              cogsLines.push(evidence.lineCogs)
              continue
            }
            // Non-stock parts keep their existing treatment.
            const item = part.itemId ? lockedItemRows.get(part.itemId) : undefined
            if (item?.costPrice) {
              cogsLines.push(mulMoney(part.quantity, moneyText(item.costPrice, currency), currency))
            }
          }
          const totalCOGS = sumMoney(cogsLines, currency)

          await postSaleToGL(tx, session.user.tenantId, {
            saleId: newSale.id,
            invoiceNumber: newSale.invoiceNo,
            saleDate: new Date().toISOString().split('T')[0],
            subtotal: moneyNumber(workOrder.subtotal || '0', currency),
            tax: moneyNumber(workOrder.taxAmount || '0', currency),
            discount: 0,
            total: moneyNumber(totalAmount, currency),
            amountPaid: moneyNumber(cashCardAmount, currency),
            overpaymentCredit: overpaymentCredited,
            creditAmount: moneyNumber(creditUsed, currency),
            costOfGoodsSold: moneyNumber(totalCOGS, currency),
            paymentMethod: paymentMethod || 'cash',
            customerId,
            costCenterId: workOrder.costCenterId || null,
            taxBreakdown: (workOrder.taxBreakdown as TaxBreakdownItem[]) || undefined,
          })

          // Transfer WIP to COGS (if WIP tracking was used)
          await postWorkOrderInvoiceWipToGL(tx, session.user.tenantId, {
            workOrderId,
            workOrderNo: workOrder.orderNo,
            totalPartsCost: moneyNumber(totalCOGS, currency),
            totalLaborCost: 0, // Labor doesn't have WIP tracking currently
            costCenterId: workOrder.costCenterId || null,
          })
        }

        return newSale
      })

      return result
    })
    if (outcome instanceof NextResponse) return outcome
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { branchIds: [outcome.branchId] })
    logAndBroadcast(session.user.tenantId, 'sale', 'created', outcome.id, { branchIds: [outcome.branchId] })
    logAndBroadcast(session.user.tenantId, 'appointment', 'updated', 'bulk', { branchIds: [outcome.branchId] })
    auditWorkOrderInvoiceIntegrity(workOrderId, session.user.tenantId)
    return NextResponse.json(outcome, { headers:{ 'Cache-Control':'private, no-store' } })
  } catch (error) {
    // Spec 007: an unavailable consumed reference is the generic 400 of the
    // reference contract, mapped before every other handler.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    const customerError = customerRefusal(request, error)
    if (customerError) return customerError

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500. The mapping is the first statement of the catch.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // Station R36 (fix round 4, P4): a refusal of the ledger is a state of
    // the books, not a fault of the server. The typed refusals (the accounts
    // of the company are missing, the account of the voucher is invalid)
    // answer with a 400 and the code of the refusal.
    //
    // The answer is built OUTSIDE the transaction of the invoice: the
    // transaction has rolled back by now, and nothing of the invoice (the
    // sale, its lines, its payment and its voucher) was kept.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/work-orders/[id]/invoice', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, {
        status: glRefusalAnswer.status,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 6.1 (T071): a unit, snapshot or whole-quantity refusal of the
    // shared resolver is the stable 400 of the UOM contract, not a 500.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    logError('api/work-orders/[id]/invoice', error)

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    // Handle insufficient stock error from inside transaction
    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({
        error: `Insufficient stock: ${message.replace('INSUFFICIENT_STOCK:', '')}`,
      }, { status: 400 })
    }

    // Fix round 2, P1-2 (owner decision A): the cash of an invoice needs the
    // open shift of the cashier.
    if (message === 'OPEN_SHIFT_REQUIRED') {
      return NextResponse.json({
        error: 'A cash sale needs an open shift: open a shift before you sell',
        code: 'OPEN_SHIFT_REQUIRED',
      }, { status: 400 })
    }

    if (message === 'ALREADY_INVOICED') {
      return NextResponse.json({ error: 'Work order already invoiced' }, { status: 400 })
    }

    if (message === 'INSUFFICIENT_CREDIT') {
      return NextResponse.json({ error: 'Insufficient customer credit balance' }, { status: 400 })
    }

    if (message === 'CUSTOMER_NOT_FOUND') {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    if (message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Work order cannot be invoiced in its current status' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to create invoice' }, { status: 500 })
  }
}
