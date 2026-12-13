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
 * - the order is not settled while it is neither completed nor cancelled AND
 *   no invoice of the order is fully paid. An order that moved to 'closed'
 *   (the screen sends it to payment and offers the settle dialog in that
 *   state) still owes its money, and an order the POS already invoiced and
 *   paid is settled even while the order itself still says 'open'.
 *
 * The set of the open bills of a branch is read by the close of a shift and
 * changed by the writers that create, settle, cancel or delete an order, so
 * both sides take the same branch lock (see lockBranchTableBills).
 */

import { and, asc, eq, ne, sql } from 'drizzle-orm'
import { restaurantOrders, restaurantTables } from '@/lib/db/schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BillsDb = any

/** One bill of a table that is still open. */
export interface OpenTableBill {
  id: string
  orderNo: string
  status: string
  /** The total of the bill, as the database stores it. */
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
 * The open bills of the tenant on one branch, oldest first.
 *
 * The tenant is always part of the predicate (WSR-012): a row of another
 * company is a missing row.
 *
 * Callers that decide on this list take lockBranchTableBills first, so no
 * writer of the set can slip in between the read and the decision.
 */
export async function loadOpenTableBills(
  db: BillsDb,
  tenantId: string,
  branchId: string,
): Promise<OpenTableBill[]> {
  const rows = await db
    .select({
      id: restaurantOrders.id,
      orderNo: restaurantOrders.orderNo,
      status: restaurantOrders.status,
      total: restaurantOrders.total,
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
      // Only a cancelled table owes nothing. A 'completed' ORDER is not a
      // settled bill on its own: the POS completes the order of a table it
      // invoiced, and the invoice of that table may still be 'partial' or
      // 'pending' (a table paid on the account of a customer). The money a
      // guest still owes is the money of the INVOICE, so the invoice decides
      // whether the bill is settled, not the status of the order.
      ne(restaurantOrders.status, 'cancelled'),
      // An order an invoice already settled is not open any more, whatever
      // the status of the order says: the POS pays the invoice and completes
      // the order afterwards. Only an invoice that is fully paid settles the
      // bill; a pending or a partial invoice still owes money, and so does a
      // completed order whose invoice is one of them.
      sql`NOT EXISTS (
        SELECT 1 FROM sales AS settled_sale
        WHERE settled_sale.tenant_id = ${restaurantOrders.tenantId}
          AND settled_sale.status = 'completed'
          AND (
            settled_sale.restaurant_order_id = ${restaurantOrders.id}
            OR settled_sale.id = ${restaurantOrders.saleId}
          )
      )`,
    ))
    .orderBy(asc(restaurantOrders.createdAt))

  return rows as OpenTableBill[]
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
