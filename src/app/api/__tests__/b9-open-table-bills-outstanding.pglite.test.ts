/** @jest-environment node */

/**
 * B9 (fix round 4, MEDIUM-2): a table bill is open by the money it still
 * owes, not by the status of the order or of its invoice.
 *
 * A bill that was issued on the account of a customer and that was returned
 * in full owes nothing: the return took the receivable down. A bill that was
 * paid in part still owes the rest of its money, so it is open.
 *
 * The money of a bill is the money of its invoice, and it is read with the
 * ONE definition the product uses (readSalePaymentAllocations and
 * saleOutstanding), so the returns that already took the receivable down and
 * the payments that were taken for it are counted the way every other screen
 * counts them.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
      connect: async () => {
        const client = await pool.connect()
        return {
          query: async (
            q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            v?: unknown[],
          ) => client.query(q, v),
          release: () => {},
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => '22222222-2222-4222-8222-222222222222'),
}))

import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { loadOpenTableBills } from '@/lib/pos/open-table-bills'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TABLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'

/** A table bill that was invoiced on the account of a customer and returned in full. */
const ORDER_RETURNED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
const INVOICE_RETURNED = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const RETURN_ROW = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'

/** A table bill that was invoiced on the account of a customer and paid in part. */
const ORDER_PARTIAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02'
const INVOICE_PARTIAL = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3'
const PAYMENT_ROW = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'

/** A table bill nobody invoiced yet. */
const ORDER_NO_INVOICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03'

const TOTAL = '4.750'

async function seed() {
  await db.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Bills Store',
    slug: 'bills-store',
    email: 'bills@example.com',
    currency: 'KWD',
  })
  await db.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'restaurant',
    businessType: 'restaurant',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    activityId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.users).values({
    id: USER_ID,
    tenantId: TENANT_ID,
    email: 'cashier@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Cashier',
    role: 'cashier',
  })
  const tableIds = [TABLE_ID, crypto.randomUUID(), crypto.randomUUID()]
  await db.insert(schema.restaurantTables).values(tableIds.map((id, index) => ({
    id,
    tenantId: TENANT_ID,
    name: 'T' + (7 + index),
    capacity: 4,
    status: 'occupied' as const,
  })))

  // Three tables of the branch, every one of them a bill of 4.750.
  await db.insert(schema.restaurantOrders).values([
    {
      id: ORDER_RETURNED,
      tenantId: TENANT_ID,
      orderNo: 'RO-000001',
      branchId: BRANCH_ID,
      tableId: tableIds[0],
      orderType: 'dine_in',
      status: 'open',
      subtotal: TOTAL,
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: TOTAL,
      createdBy: USER_ID,
    },
    {
      id: ORDER_PARTIAL,
      tenantId: TENANT_ID,
      orderNo: 'RO-000002',
      branchId: BRANCH_ID,
      tableId: tableIds[1],
      orderType: 'dine_in',
      status: 'open',
      subtotal: TOTAL,
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: TOTAL,
      createdBy: USER_ID,
    },
    {
      id: ORDER_NO_INVOICE,
      tenantId: TENANT_ID,
      orderNo: 'RO-000003',
      branchId: BRANCH_ID,
      tableId: tableIds[2],
      orderType: 'dine_in',
      status: 'open',
      subtotal: TOTAL,
      taxAmount: '0.000',
      tipAmount: '0.000',
      total: TOTAL,
      createdBy: USER_ID,
    },
  ])

  // The invoice of the first table is on the account of the customer: nobody
  // paid it.
  await db.insert(schema.sales).values({
    id: INVOICE_RETURNED,
    tenantId: TENANT_ID,
    invoiceNo: 'INV-000001',
    branchId: BRANCH_ID,
    status: 'pending',
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    paidAmount: '0.000',
    restaurantOrderId: ORDER_RETURNED,
    createdBy: USER_ID,
  })

  // The table was returned in full: the return took the receivable down and
  // no money was paid back (nobody had paid).
  await db.insert(schema.sales).values({
    id: RETURN_ROW,
    tenantId: TENANT_ID,
    invoiceNo: 'INV-000002',
    branchId: BRANCH_ID,
    originalBranchId: BRANCH_ID,
    status: 'completed',
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    paidAmount: '0.000',
    isReturn: true,
    returnAgainst: INVOICE_RETURNED,
    createdBy: USER_ID,
  })

  // The invoice of the second table is on the account of the customer too,
  // and 2.000 of it were paid.
  await db.insert(schema.sales).values({
    id: INVOICE_PARTIAL,
    tenantId: TENANT_ID,
    invoiceNo: 'INV-000003',
    branchId: BRANCH_ID,
    status: 'partial',
    subtotal: TOTAL,
    taxAmount: '0.000',
    total: TOTAL,
    paidAmount: '2.000',
    restaurantOrderId: ORDER_PARTIAL,
    createdBy: USER_ID,
  })
  await db.insert(schema.payments).values({
    id: PAYMENT_ROW,
    tenantId: TENANT_ID,
    saleId: INVOICE_PARTIAL,
    branchId: BRANCH_ID,
    amount: '2.000',
    method: 'cash',
    receivedBy: USER_ID,
  })
}

describe('the open table bills of a branch (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await seed()
  })

  it('does not count a table bill that was issued on account and returned in full', async () => {
    const bills = await loadOpenTableBills(db, TENANT_ID, BRANCH_ID, 'KWD')
    const ids = bills.map((bill) => bill.id)

    // The bill of the returned table owes nothing: the return took the
    // receivable down.
    expect(ids).not.toContain(ORDER_RETURNED)
    // The bill that was paid in part still owes 2.750.
    expect(ids).toContain(ORDER_PARTIAL)
    // A table nobody invoiced yet owes its whole amount.
    expect(ids).toContain(ORDER_NO_INVOICE)
  })

  it('counts a bill that was paid in part with the money it still owes', async () => {
    const bills = await loadOpenTableBills(db, TENANT_ID, BRANCH_ID, 'KWD')
    const partial = bills.find((bill) => bill.id === ORDER_PARTIAL)

    expect(partial).toBeDefined()
    // The list carries the amount of the bill, the way the screen shows it.
    expect(partial?.total).toBe(TOTAL)
  })

  it('counts a bill whose invoice was settled in full as no bill at all', async () => {
    // The invoice of the second table is paid in full now.
    await db
      .update(schema.payments)
      .set({ amount: TOTAL })
      .where(eq(schema.payments.id, PAYMENT_ROW))
    await db
      .update(schema.sales)
      .set({ status: 'completed', paidAmount: TOTAL })
      .where(eq(schema.sales.id, INVOICE_PARTIAL))

    const bills = await loadOpenTableBills(db, TENANT_ID, BRANCH_ID, 'KWD')
    const ids = bills.map((bill) => bill.id)

    expect(ids).not.toContain(ORDER_PARTIAL)
    expect(ids).toContain(ORDER_NO_INVOICE)

    // The table is paid: the state of the test is restored for the next run.
    await db
      .update(schema.payments)
      .set({ amount: '2.000' })
      .where(eq(schema.payments.id, PAYMENT_ROW))
    await db
      .update(schema.sales)
      .set({ status: 'partial', paidAmount: '2.000' })
      .where(eq(schema.sales.id, INVOICE_PARTIAL))
  })
})
