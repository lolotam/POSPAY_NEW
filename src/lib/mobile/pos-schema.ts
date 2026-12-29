import { sql } from 'drizzle-orm'
import {
  boolean, index, integer, numeric, pgSchema, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core'

// The Android demo POS tables of 037 T4. The deployed source of truth is
// deploy/mobile-demo/pos.sql (mobile_demo schema on pospay_android_demo);
// these definitions exist for typed queries in the demo sale writer only.
// No drizzle migration owns them and no production database carries them:
// the routes that use them return 404 outside POSPAY_MOBILE_DEMO=1.
const mobileDemo = pgSchema('mobile_demo')

export const demoShifts = mobileDemo.table('demo_shifts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  openingCash: numeric('opening_cash', { precision: 14, scale: 3 }).notNull(),
  expectedCash: numeric('expected_cash', { precision: 14, scale: 3 }).notNull().default('0'),
  status: varchar('status', { length: 10 }).notNull().default('open'),
  countedCash: numeric('counted_cash', { precision: 14, scale: 3 }),
  variance: numeric('variance', { precision: 14, scale: 3 }),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('demo_shifts_one_open').on(table.tenantId, table.branchId, table.userId)
    .where(sql`status = 'open'`),
  index('demo_shifts_tenant_branch_opened').on(table.tenantId, table.branchId, table.openedAt),
])

export const demoItems = mobileDemo.table('demo_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  price: numeric('price', { precision: 14, scale: 3 }).notNull(),
  stock: integer('stock').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('demo_items_branch_name').on(table.tenantId, table.branchId, table.name),
  index('demo_items_tenant_branch_active').on(table.tenantId, table.branchId, table.isActive),
])

export const demoCustomers = mobileDemo.table('demo_customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  // 037-D T025: the durable on-account receivable of the customer (credit tenders).
  receivable: numeric('receivable', { precision: 14, scale: 3 }).notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('demo_customers_branch_name').on(table.tenantId, table.branchId, table.name),
  index('demo_customers_tenant_branch_active').on(table.tenantId, table.branchId, table.isActive),
])

export const demoSales = mobileDemo.table('demo_sales', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  shiftId: uuid('shift_id').notNull(),
  customerId: uuid('customer_id'),
  receiptNo: varchar('receipt_no', { length: 24 }).notNull(),
  idempotencyKey: uuid('idempotency_key').notNull(),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  total: numeric('total', { precision: 14, scale: 3 }).notNull(),
  payment: varchar('payment', { length: 12 }).notNull().default('simulated'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('demo_sales_tenant_idempotency').on(table.tenantId, table.idempotencyKey),
  index('demo_sales_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  index('demo_sales_shift').on(table.shiftId),
])

export const demoSaleLines = mobileDemo.table('demo_sale_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  saleId: uuid('sale_id').notNull(),
  itemId: uuid('item_id').notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: numeric('unit_price', { precision: 14, scale: 3 }).notNull(),
  subtotal: numeric('subtotal', { precision: 14, scale: 3 }).notNull(),
}, (table) => [
  index('demo_sale_lines_sale').on(table.tenantId, table.saleId),
])

// 037-D T025: the simulated tenders of one confirmed sale and the
// deduplicated receipt output intent committed beside it. The deployed source
// of truth is deploy/mobile-demo/pos.sql (append section of 037-D T025); no
// drizzle migration owns them and the routes that write them answer 404
// outside POSPAY_MOBILE_DEMO=1.
export const demoSaleTenders = mobileDemo.table('demo_sale_tenders', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  saleId: uuid('sale_id').notNull(),
  method: varchar('method', { length: 12 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 3 }).notNull(),
  change: numeric('change', { precision: 14, scale: 3 }).notNull().default('0'),
  // The order the tenders were collected in, the order replays and receipts read them in.
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('demo_sale_tenders_sale').on(table.tenantId, table.saleId),
])

// 037-D T029: the linked returns of one demo sale and their detail rows. The
// deployed source of truth is deploy/mobile-demo/pos.sql (append section of
// 037-D T029); no drizzle migration owns them. The remaining quantities and
// the remaining refundable balances of a return read the original sale minus
// these rows.
export const demoReturns = mobileDemo.table('demo_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  shiftId: uuid('shift_id').notNull(),
  saleId: uuid('sale_id').notNull(),
  invoiceNo: varchar('invoice_no', { length: 24 }).notNull(),
  // The idempotency key IS the mobile operation id: one operation commits one
  // return, a replayed confirmation reads its stored row, and a second
  // partial return runs under a fresh operation id.
  idempotencyKey: uuid('idempotency_key').notNull(),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  total: numeric('total', { precision: 14, scale: 3 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('demo_returns_tenant_idempotency').on(table.tenantId, table.idempotencyKey),
  index('demo_returns_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  index('demo_returns_sale').on(table.tenantId, table.saleId),
])

export const demoReturnLines = mobileDemo.table('demo_return_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  returnId: uuid('return_id').notNull(),
  lineId: uuid('line_id').notNull(),
  itemId: uuid('item_id').notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: numeric('unit_price', { precision: 14, scale: 3 }).notNull(),
  subtotal: numeric('subtotal', { precision: 14, scale: 3 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('demo_return_lines_return').on(table.tenantId, table.returnId),
  index('demo_return_lines_line').on(table.tenantId, table.lineId),
])

export const demoReturnRefunds = mobileDemo.table('demo_return_refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  returnId: uuid('return_id').notNull(),
  tenderId: uuid('tender_id').notNull(),
  method: varchar('method', { length: 12 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 3 }).notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('demo_return_refunds_return').on(table.tenantId, table.returnId),
  index('demo_return_refunds_tender').on(table.tenantId, table.tenderId),
])

export const demoOutputIntents = mobileDemo.table('demo_output_intents', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  documentKind: varchar('document_kind', { length: 20 }).notNull(),
  documentId: uuid('document_id').notNull(),
  revision: integer('revision').notNull().default(1),
  state: varchar('state', { length: 12 }).notNull().default('unclaimed'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('demo_output_intents_one_original').on(
    table.tenantId, table.branchId, table.documentKind, table.documentId, table.revision,
  ),
  index('demo_output_intents_document').on(
    table.tenantId, table.branchId, table.documentKind, table.documentId,
  ),
])
