/**
 * The table bills that are still open on a branch (B8).
 *
 * A restaurant order of a table that nobody has paid yet is money a seated
 * guest owes. A shift that closes while such bills are open drops that money
 * out of the day, so the close of a shift lists them and refuses unless a
 * manager or an owner who is not the cashier of the shift confirms it.
 *
 * A bill is open by its PAYMENT STATE and by its ORDER TYPE, not by the
 * status of the order alone:
 *
 * - the order type has to be a table: a takeaway or a delivery order is not a
 *   table bill;
 * - the money of the bill is what the guest still OWES. The money of a table
 *   is the money of its invoice: the payments that were taken for it, the
 *   payment entries that were allocated to it, the journal entries that were
 *   reconciled with it and the returns that already took the receivable down
 *   are all money of the bill (fix round 4, MEDIUM-2). A bill whose balance
 *   is zero is not open, whatever the status of the order or of its invoice
 *   says: an invoice on the account of a customer that was returned in full
 *   owes nothing, and a bill that was paid in full owes nothing.
 *
 * The set of the open bills of a branch is read by the close of a shift and
 * changed by the writers that create, settle, cancel or delete an order, so
 * both sides take the same branch lock (see lockBranchTableBills).
 */

import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { posOpeningEntries, restaurantOrders, restaurantTables, sales } from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  readSalePaymentAllocationsBatch,
  saleOutstanding,
  type SalePaymentAllocations,
} from '@/lib/sales/outstanding'
import { COMPANY_SCOPE, withScopeElevated } from '@/lib/branches/scope'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BillsDb = any

/**
 * A bill of a table, as the read of the branch sees it.
 */
interface TableOrderRow {
  splitMode?:string|null
  updatedAt: Date
  id: string
  orderNo: string
  status: string
  total: string
  saleId: string | null
  tableId: string | null
  tableName: string | null
  createdAt: Date | string
}

/**
 * An invoice of a table, as the read of the branch sees it.
 */
interface TableInvoiceRow {
  allocated?:string|null
  id: string
  restaurantOrderId: string | null
  total: string
  paidAmount: string | null
  status: string | null
  voidedAt: Date | string | null
  createdAt: Date | string | null
}

/** One bill of a table that is still open. */
export interface OpenTableBill {
  id: string
  orderNo: string
  status: string
  splitMode?: string | null
  splitVersion?: string
  /** For split orders, the unissued allocation remaining on the table. */
  total: string
  tableId: string | null
  tableName: string | null
  createdAt: Date | string
}

/**
 * The lock every writer of the set of the open table bills of a branch takes
 * before it changes that set, and the close of a shift takes before it reads
 * the set and decides.
 *
 * It is a transaction-scoped advisory lock keyed by the company and the
 * branch, so:
 * - the close of a shift and a concurrent creation, settle, cancellation or
 *   deletion of an order cannot both commit around the same read: the second
 *   one waits for the first;
 * - two writers of DIFFERENT branches never wait for each other.
 *
 * The lock order of every transaction that takes it is the same, so no two
 * of them can deadlock:
 *
 *   1. the row of the shift (when the transaction has one),
 *   2. this branch lock,
 *   3. the row of the order.
 *
 * A transaction therefore takes this lock AFTER the lock of its shift and
 * BEFORE the lock of any order. hashtext maps the pair to a 32-bit key: two
 * branches that collide only wait for each other once in a while, which costs
 * time and never correctness.
 */
export async function lockBranchTableBills(
  db: BillsDb,
  tenantId: string,
  branchId: string,
): Promise<void> {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('pos_open_table_bills'), hashtext(${tenantId + ':' + branchId}))`,
  )
}

/**
 * The locks a writer of the AMOUNT of a table bill takes before it writes.
 *
 * A writer of an amount is a writer of the set of the open table bills: the
 * amount of a bill is one of the three things the version of the list is made
 * of (see openBillsVersion), so a write that changes it changes the list the
 * close of a shift confirmed.
 *
 * The writer takes the locks in the order every writer of these rows uses:
 *
 *   1. the row of the OPEN shift of the branch, locked FOR SHARE,
 *   2. the branch lock of the open table bills (the same key the close takes),
 *   3. the row of the order.
 *
 * The row of the shift is locked FOR SHARE, and the close of a shift locks
 * its row FOR UPDATE: a writer of an amount and the close of the shift are
 * therefore serialized on that row. The writer waits for the close that is
 * running, and the close that is running never decides on a list that a
 * writer changes behind its back.
 *
 * The answer carries the state of the shift, because the money of a table
 * belongs to the drawer of the shift that is open: the amount of a bill that
 * is still open may only change while a shift of the branch is open. A branch
 * that never opened a shift has no closed day to protect, so the amount of
 * its bills may change (the branch of a company that does not use the drawer
 * of the POS).
 */
export interface TableBillWriteLock {
  /** The open shift of the branch, when there is one. */
  openShiftId: string | null
  /** Whether the branch ever opened a shift. */
  hasShiftHistory: boolean
}

/**
 * Takes the locks of a writer of the amount of a table bill.
 *
 * The shift is read FIRST and locked FOR SHARE, the branch lock second: the
 * order is the one every writer of these rows uses, so no two of them can
 * deadlock.
 */
export async function lockTableBillWrites(
  db: BillsDb,
  tenantId: string,
  branchId: string,
): Promise<TableBillWriteLock> {
  // 1. the row of the open shift of the branch. The lock is taken on this
  // first read of the row, never as a late upgrade: the close of a shift
  // locks its row FOR UPDATE, so a writer that reads the row FOR SHARE before
  // it decides serializes with the close instead of racing it.
  const openShifts = await db
    .select({ id: posOpeningEntries.id })
    .from(posOpeningEntries)
    .where(and(
      eq(posOpeningEntries.tenantId, tenantId),
      eq(posOpeningEntries.branchId, branchId),
      eq(posOpeningEntries.status, 'open'),
    ))
    .orderBy(asc(posOpeningEntries.id))
    .for('share')

  // 2. the branch lock of the open table bills: the same key the close of a
  // shift takes, so the two are never in the set at the same time.
  await lockBranchTableBills(db, tenantId, branchId)

  // Whether the branch ever opened a shift: a branch that never opened one
  // has no closed day, so the amount of its bills may change.
  let hasShiftHistory = openShifts.length > 0
  if (!hasShiftHistory) {
    const [anyShift] = await db
      .select({ id: posOpeningEntries.id })
      .from(posOpeningEntries)
      .where(and(
        eq(posOpeningEntries.tenantId, tenantId),
        eq(posOpeningEntries.branchId, branchId),
      ))
      .limit(1)
    hasShiftHistory = !!anyShift
  }

  return { openShiftId: openShifts[0]?.id ?? null, hasShiftHistory }
}

/**
 * Whether the amount of a bill that is still open may change.
 *
 * The money of a table belongs to the drawer of the shift that is open: once
 * the shift of the branch is closed, its money is counted and reconciled, and
 * the amount of a bill may not change any more. A branch that never opened a
 * shift has no drawer and no closed day, so its bills may always change.
 */
export function canChangeTableBillAmount(lock: TableBillWriteLock): boolean {
  if (!lock.hasShiftHistory) return true
  return lock.openShiftId !== null
}

/**
 * The open bills of the tenant on one branch, oldest first.
 *
 * The tenant is always part of the predicate (WSR-012): a row of another
 * company is a missing row.
 *
 * Callers that decide on this list take lockBranchTableBills first, so no
 * writer of the set can slip in between the read and the decision.
 *
 * A bill is open when the money it still owes is above zero. The money of a
 * bill is the money of its invoice: the outstanding of the invoice is read
 * with the ONE definition the product uses (readSalePaymentAllocations and
 * saleOutstanding), so the returns that already took the receivable down and
 * the payments that were taken for it are counted the way every other screen
 * counts them.
 */
export async function loadOpenTableBills(
  db: BillsDb,
  tenantId: string,
  branchId: string,
  currency?: string,
): Promise<OpenTableBill[]> {
  const money = currency ?? (await getTenantCurrency(db, tenantId))

  // The bills of the branch: a table bill only, and never a cancelled one
  // (a cancelled table owes nothing).
  const orders = await db
    .select({
      id: restaurantOrders.id,
      splitMode: restaurantOrders.splitMode,
      updatedAt: restaurantOrders.updatedAt,
      orderNo: restaurantOrders.orderNo,
      status: restaurantOrders.status,
      total: restaurantOrders.total,
      saleId: restaurantOrders.saleId,
      tableId: restaurantOrders.tableId,
      tableName: restaurantTables.name,
      createdAt: restaurantOrders.createdAt,
    })
    .from(restaurantOrders)
    .leftJoin(restaurantTables, eq(restaurantTables.id, restaurantOrders.tableId))
    .where(and(
      eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.branchId, branchId),
      // A table bill only: a takeaway or a delivery order is not one.
      eq(restaurantOrders.orderType, 'dine_in'),
      // A cancelled table owes nothing.
      ne(restaurantOrders.status, 'cancelled'),
    ))
    .orderBy(asc(restaurantOrders.createdAt)) as TableOrderRow[]

  if (orders.length === 0) return []

  // The invoices of the bills. The money of a table is the money of its
  // invoice: the table may be invoiced by a sale the POS wrote (the sale
  // carries the id of the order) or by a sale the order points at (the sale
  // the POS paid before it completed the order). A void invoice is no money:
  // the void reopens the order it belonged to.
  const orderIds = orders.map((order) => order.id)
  const saleIds = orders
    .map((order) => order.saleId)
    .filter((saleId): saleId is string => !!saleId)
  const invoiceRows = await db
    .select({
      id: sales.id,
      restaurantOrderId: sales.restaurantOrderId,
      allocated: sales.restaurantAllocatedTotal,
      total: sales.total,
      paidAmount: sales.paidAmount,
      status: sales.status,
      voidedAt: sales.voidedAt,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      ne(sales.status, 'void'),eq(sales.isReturn,false),
      or(
        inArray(sales.restaurantOrderId, orderIds),
        ...(saleIds.length > 0 ? [inArray(sales.id, saleIds)] : []),
      ),
    )) as TableInvoiceRow[]

  // The invoice of every bill.
  const orderOfSaleId = new Map<string, string>()
  for (const order of orders) {
    if (order.saleId) orderOfSaleId.set(order.saleId, order.id)
  }
  const invoicesByOrder = new Map<string, typeof invoiceRows>()
  for (const invoice of invoiceRows) {
    const orderId = invoice.restaurantOrderId && orderIds.includes(invoice.restaurantOrderId)
      ? invoice.restaurantOrderId
      : orderOfSaleId.get(invoice.id)
    if (!orderId) continue
    const invoices = invoicesByOrder.get(orderId) ?? []
    invoices.push(invoice)
    invoicesByOrder.set(orderId, invoices)
  }

  // The money of the invoices. The read lifts the scope of the transaction
  // for the time of the read: a payment of a table, and a return that was
  // posted against its invoice, may live in another branch than the table,
  // and the balance of the bill is the balance of the invoice.
  const allocations: Map<string, SalePaymentAllocations> = invoiceRows.length > 0
    ? await withScopeElevated(db, () => readSalePaymentAllocationsBatch(
        COMPANY_SCOPE,
        db,
        tenantId,
        invoiceRows.map((invoice) => ({
          id: invoice.id,
          paidAmount: invoice.paidAmount,
          status: invoice.status,
          voidedAt: invoice.voidedAt,
          createdAt: invoice.createdAt,
        })),
        money,
      ))
    : new Map<string, SalePaymentAllocations>()

  const open: OpenTableBill[] = []
  for (const order of orders) {
    const invoices = invoicesByOrder.get(order.id) ?? []
    let outstanding: string
    if(order.splitMode){
      // An issued receivable belongs to its invoice. Only unissued allocations keep the table open.
      outstanding=invoices.reduce((remaining,i)=>subMoney(remaining,i.allocated??'0',money),moneyText(order.total,money))
    } else if (invoices.length === 0) {
      // A table nobody invoiced yet: the whole bill is owed.
      outstanding = moneyText(order.total, money)
    } else {
      outstanding = '0'
      for (const invoice of invoices) {
        const allocationsOfInvoice = allocations.get(invoice.id)
        if (!allocationsOfInvoice) continue
        const { outstanding: due } = saleOutstanding(
          moneyText(invoice.total, money),
          allocationsOfInvoice,
          money,
        )
        outstanding = addMoney(outstanding, due, money)
      }
    }

    // The bill is open when the money it still owes is above zero.
    if (order.splitMode ? order.status !== 'completed' : compareMoney(outstanding, roundMoney('0', money), money) > 0) {
      open.push({
        id: order.id,
        orderNo: order.orderNo,
        status: order.status,
        ...(order.splitMode ? { splitMode: order.splitMode, splitVersion: order.updatedAt.toISOString() } : {}),
        total: order.splitMode ? outstanding : String(order.total),
        tableId: order.tableId,
        tableName: order.tableName,
        createdAt: order.createdAt,
      })
    }
  }

  return open
}

/** Whether the person who closes a shift may confirm the open bills of that shift. */
export function canConfirmOpenBills(input: {
  role: string
  /** The user the shift belongs to. */
  shiftUserId: string
  /** The user who closes the shift. */
  actorUserId: string
}): boolean {
  if (!['owner', 'manager'].includes(input.role)) return false
  // The cashier of the shift never confirms their own close.
  return input.shiftUserId !== input.actorUserId
}
