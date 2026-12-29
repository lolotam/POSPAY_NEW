/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { MOBILE_HOST, PASSWORD } from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

// T037 (037-F US5, FR-018) — independent acceptance tests of the daily
// management bridge POST /api/mobile/management { action, input } over the
// real mobile session, tenant RLS, branch scope and fresh permission code.
// The contract is the PosPayManagement v1 bridge the T036 fixture defines
// (e2e/tests/mobile/management-fixture.ts): one POST of { action, input }
// like /api/mobile/services, 200 mobileJson for a result and the mobileRefusal
// codes of the fixture. Every action writes the shared web records of the
// isolated demo database (warehouse_stock, stock_movements, stock_takes,
// stock_take_items, stock_transfers, stock_transfer_items, items, customers,
// sales, payments, customer_credit_transactions, users, user_scopes,
// account_tenants) — no shadow ledger and no new table. All data is synthetic.
//
// Actions (input keys are strict; an unknown key is 400 INVALID_REQUEST):
//
//   state({}) -> { permissions: { manageUsers, viewReports, managePOS,
//     manageItems, manageInventory, manageCustomers, createSales },
//     branches: [{ id, name }], assignableRoles: string[],
//     roles?: [{ role, permissions: string[] }]        // manageUsers only
//     staff?: [{ userId, name, role, branchIds, version, editable }] // manageUsers only
//     items?: [{ itemId, name, sku, sellingPrice, updatedAt }]       // manageItems only
//     warehouses?: [{ warehouseId, name, branchId, branchName }],    // manageInventory only
//     balances?: [{ warehouseId, itemId, quantity }],                // manageInventory only
//     customers?: [{ customerId, name, phone, balance, advances, updatedAt }] // manageCustomers only
//   }  balance is the in-scope outstanding receivable; advances is the
//      customer's recorded advance (store-credit) balance.
//   teamUpdate({ staffUserId, expectedVersion, role, branchIds }) -> staff
//     manageUsers; target current role and new role in assignableRoles;
//     every branch in the caller's scope; STAFF_CHANGED (409) on stale version.
//   report({ kind: 'sales' | 'shifts', date, branchId }) -> report
//     sales needs viewReports, shifts needs managePOS; branch in scope else FORBIDDEN.
//   invoice({ saleId }) -> { saleId, invoiceNo, date, branchId, branchName,
//     customerId, customerName, lines: [{ itemId, name, quantity, price, subtotal }],
//     total, payments: [{ method, amount }] }  viewReports; payments merged per method.
//   itemCreate({ name, sellingPrice, sku? }) -> item; itemUpdate({ itemId,
//     expectedUpdatedAt, name?, sellingPrice? }) -> item (ITEM_CHANGED 409).
//   stockCount / stockAdjust / stockTransfer / collect are review/confirm
//     operations: a call without reviewedRevision reserves and answers
//     { operationId, state: 'reserved', revision, terms }; the call with the
//     same input plus reviewedRevision: <revision> commits once and answers
//     { operationId, state: 'committed', revision, result }; any repeat of the
//     committed confirmation answers the same result without a second effect;
//     a wrong or missing reservation answers REVIEW_STALE (409).
//   stockCount({ operationId, warehouseId, itemId, countedQuantity, reviewedRevision? })
//     terms { warehouseId, warehouseName, itemId, itemName, countedQuantity, currentQuantity }
//     result { countId, countNo, warehouseId, warehouseName, itemId, itemName, currentQuantity, countedQuantity }
//     records the count, moves no balance.
//   stockAdjust({ operationId, warehouseId, itemId, newQuantity, reason?, reviewedRevision? })
//     terms { warehouseId, warehouseName, itemId, itemName, currentQuantity, newQuantity, reason? }
//     result { adjustmentId, adjustmentNo, warehouseId, warehouseName, itemId, itemName, previousQuantity, newQuantity }
//     STOCK_CHANGED (409) when the balance moved since the reservation.
//   stockTransfer({ operationId, fromWarehouseId, toWarehouseId, itemId, quantity, reviewedRevision? })
//     terms { fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName, itemId, itemName, quantity, availableQuantity }
//     result { transferId, transferNo, fromWarehouseId, fromWarehouseName, toWarehouseId, toWarehouseName, itemId, itemName, quantity }
//     both warehouses in scope else FORBIDDEN; INSUFFICIENT_STOCK (409).
//   customerCreate({ name, phone? }) -> customer; customerUpdate({ customerId,
//     expectedUpdatedAt, name?, phone? }) -> customer (CUSTOMER_CHANGED 409);
//     creditLimit / blocked and every other key are INVALID_REQUEST.
//   statement({ customerId }) -> { customerId, customerName, phone, balance,
//     advances, rows: [{ invoiceId, invoiceNo, date, branchId, branchName, total, paid, due }] }
//     rows and balance cover the caller's branch scope only.
//   collect({ operationId, customerId, invoiceId, amount, method: 'cash'|'knet'|'card', reviewedRevision? })
//     manageCustomers + createSales; invoice belongs to the customer and is in
//     scope, due > 0 else NOT_FOUND / COLLECTION_CHANGED; the excess over the
//     due goes to Customer Advances (customers.balance + an 'overpayment'
//     customer_credit_transactions row); COLLECTION_CHANGED (409) when the due
//     moved since the reservation.
//     terms { customerId, customerName, invoiceId, invoiceNo, remaining, amount, method, toAdvances }
//     result (the single receipt) { receiptId, receiptNo, customerId, customerName, invoiceId,
//     invoiceNo, branchId, amount, appliedAmount, advancesAmount, method, collectedAt }
//   outcome({ operationId }) -> { operationId, kind, state, revision, terms?, result?, resultRef? }
//     read-only authoritative status; unknown ids are NOT_FOUND.
//
// Refusals: FORBIDDEN (403), INVALID_REQUEST (400), NOT_FOUND (404),
// STAFF_CHANGED / ITEM_CHANGED / CUSTOMER_CHANGED / STOCK_CHANGED /
// INSUFFICIENT_STOCK / REVIEW_STALE / COLLECTION_CHANGED (409),
// MOBILE_VERSION_UNSUPPORTED (400), UNAUTHENTICATED (401). Every answer is
// private, no-store, with no Set-Cookie.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const MANAGEMENT = '/api/mobile/management'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const MAIN_DAY = '2026-12-30'
const PRIOR_DAY = '2026-12-29'

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}
let passwordHash: string

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

type Handler = (request: NextRequest) => Promise<Response>
type IdHandler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
let sessionPost: Handler
let contextGet: Handler
let contextPost: Handler
let managementPost: Handler
let statementGet: IdHandler

function request(
  url: string,
  options: { method?: string; host?: string; token?: string; body?: unknown; version?: string } = {},
): NextRequest {
  const headers = new Headers()
  headers.set('Host', options.host ?? MOBILE_HOST)
  if (options.version !== undefined) headers.set(VERSION, options.version)
  else if (options.method === 'POST' || options.token) headers.set(VERSION, '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function expectPrivate(response: Response) {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.get('Set-Cookie')).toBeNull()
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expectPrivate(response)
  expect(await response.json()).toEqual({ error: code })
}

async function login(email: string): Promise<string> {
  const response = await sessionPost(request(SESSION, { method: 'POST', body: { email, password: PASSWORD } }))
  expect(response.status).toBe(200)
  return (await response.json()).token
}

async function bind(token: string, selection?: { tenantId: string; branchId?: string }) {
  const response = selection
    ? await contextPost(request(CONTEXT, { method: 'POST', token, body: selection }))
    : await contextGet(request(CONTEXT, { token }))
  expect(response.status).toBe(200)
  return response.json()
}

function action(token: string, name: string, input: unknown = {}) {
  return managementPost(request(MANAGEMENT, { method: 'POST', token, body: { action: name, input } }))
}

function getStatement(token: string, customerId: string) {
  return statementGet(request(`/api/mobile/customers/${customerId}/statement`, { token }), {
    params: Promise.resolve({ id: customerId }),
  })
}

async function ok<T = Record<string, unknown>>(response: Response): Promise<T> {
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json() as Promise<T>
}

// ---------------------------------------------------------------------------
// The two-branch management fixture over the shared web tables
// ---------------------------------------------------------------------------

interface Member {
  accountId: string
  userId: string
  email: string
  fullName: string
}

interface TenantFixture {
  tenantId: string
  activityId: string
  mainBranchId: string
  marinaBranchId: string
  mainStoreId: string
  backroomId: string
  marinaStoreId: string
  owner: Member
  manager: Member
  cashier: Member
  waiter: Member
  stockManager: Member
  marinaCashier: Member
  nouraId: string
  hamadId: string
  teaId: string
  coffeeId: string
  teapotId: string
  mainNouraSaleId: string
  marinaNouraSaleId: string
  mainHamadSaleId: string
  mainShiftId: string
  marinaShiftId: string
  priorShiftId: string
}

async function seedMember(
  tenantId: string,
  options: {
    role: string; fullName: string; accessMode: 'company' | 'scoped'; branchIds?: string[]; isOwner?: boolean
  },
): Promise<Member> {
  const accountId = randomUUID()
  const userId = randomUUID()
  const email = `${options.role}.${randomUUID().slice(0, 8)}@management-fixture.test`
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, $4, 'en')`,
    [accountId, email, passwordHash, options.fullName])
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, $4, now())`,
    [accountId, tenantId, options.role, options.isOwner === true])
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', $5, $6, $7)`,
    [userId, accountId, tenantId, email, options.fullName, options.role, options.accessMode])
  for (const branchId of options.branchIds ?? []) {
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [tenantId, userId, branchId])
  }
  return { accountId, userId, email, fullName: options.fullName }
}

async function seedItem(tenantId: string, name: string, sku: string, sellingPrice: string): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO items (id, tenant_id, name, sku, kind, track_stock, selling_price)
     VALUES ($1, $2, $3, $4, 'product', true, $5)`,
    [id, tenantId, name, sku, sellingPrice])
  return id
}

async function seedBalance(tenantId: string, warehouseId: string, itemId: string, quantity: string) {
  await database.query(
    `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock)
     VALUES ($1, $2, $3, $4, 0)`,
    [tenantId, warehouseId, itemId, quantity])
}

async function seedInvoice(options: {
  tenantId: string
  branchId: string
  invoiceNo: string
  customerId: string
  customerName: string
  createdAt: string
  lines: Array<{ itemId: string; name: string; quantity: number; price: string; total: string }>
  total: string
  paid: string
  status: 'partial' | 'completed'
  payments: Array<{ method: 'cash' | 'knet'; amount: string }>
  createdBy: string
}): Promise<string> {
  const saleId = randomUUID()
  await database.query(
    `INSERT INTO sales (id, tenant_id, branch_id, invoice_no, customer_id, customer_name, subtotal, total,
       paid_amount, status, payment_method, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, $12)`,
    [saleId, options.tenantId, options.branchId, options.invoiceNo, options.customerId, options.customerName,
      options.total, options.paid, options.status, options.payments[0]?.method ?? 'cash', options.createdBy, options.createdAt])
  for (const line of options.lines) {
    await database.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [options.tenantId, saleId, line.itemId, line.name, String(line.quantity), line.price, line.total])
  }
  for (const payment of options.payments) {
    await database.query(
      `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, received_by, created_at)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7)`,
      [options.tenantId, saleId, options.branchId, payment.amount, payment.method, options.createdBy, options.createdAt])
  }
  return saleId
}

/**
 * A closed shift on the demo POS ledger (mobile_demo.demo_shifts): the ledger
 * the shift report reads, opened at 08:00 UTC of the given day.
 */
async function seedClosedShift(options: {
  tenantId: string
  branchId: string
  userId: string
  day: string
  openingCash: string
  expectedCash: string
  countedCash: string
  variance: string
}): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO mobile_demo.demo_shifts
       (id, tenant_id, branch_id, user_id, opening_cash, expected_cash, status, counted_cash, variance, opened_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'closed', $7, $8, $9::timestamptz, ($9::timestamptz + interval '10 hours'))`,
    [id, options.tenantId, options.branchId, options.userId, options.openingCash, options.expectedCash,
      options.countedCash, options.variance, `${options.day}T08:00:00Z`])
  return id
}

async function seedOpenShift(options: {
  tenantId: string; branchId: string; warehouseId: string; userId: string; name: string
}): Promise<string> {
  const profileId = randomUUID()
  const openingEntryId = randomUUID()
  await database.query(
    `INSERT INTO pos_profiles (id, tenant_id, name, branch_id, warehouse_id) VALUES ($1, $2, $3, $4, $5)`,
    [profileId, options.tenantId, options.name, options.branchId, options.warehouseId])
  await database.query(
    `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, opening_time, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '2027-01-01T08:00:00Z'::timestamp, 'open')`,
    [openingEntryId, options.tenantId, `POS-OPEN-${openingEntryId.slice(0, 8)}`, profileId, options.userId,
      options.warehouseId, options.branchId])
  return openingEntryId
}

/** An open demo POS drawer (mobile_demo.demo_shifts) of the collector at the branch. */
async function seedDemoOpenShift(options: {
  tenantId: string; branchId: string; userId: string; openingCash: string; expectedCash: string
}): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'open')`,
    [id, options.tenantId, options.branchId, options.userId, options.openingCash, options.expectedCash])
  return id
}

async function demoExpectedCash(tenantId: string, shiftId: string): Promise<string> {
  const result = await database.query<{ expected_cash: string }>(
    'SELECT expected_cash::text AS expected_cash FROM mobile_demo.demo_shifts WHERE tenant_id = $1 AND id = $2',
    [tenantId, shiftId])
  return result.rows[0].expected_cash
}

async function seedManagementTenant(): Promise<TenantFixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const mainBranchId = randomUUID()
  const marinaBranchId = randomUUID()
  const mainStoreId = randomUUID()
  const backroomId = randomUUID()
  const marinaStoreId = randomUUID()
  const label = tenantId.slice(0, 8)

  await database.query(
    `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, timezone, plan_expires_at)
     VALUES ($1, 'Management Fixture', $2, $3, 'KW', 'KWD', 'retail', 'UTC', now() + interval '30 days')`,
    [tenantId, `management-${label}`, `management.${label}@mobile-fixture.test`])
  await database.query(
    `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default)
     VALUES ($1, $2, 'Retail', 'تجزئة', 'retail', true)`,
    [activityId, tenantId])
  await database.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
     VALUES ($1, $2, $3, 'Main Branch', 'الفرع الرئيسي', 'MAIN', 'UTC', true, true)`,
    [mainBranchId, tenantId, activityId])
  await database.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
     VALUES ($1, $2, $3, 'Marina Branch', 'فرع المارينا', 'MARINA', 'UTC', false, true)`,
    [marinaBranchId, tenantId, activityId])
  await database.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
     VALUES ($1, $2, 'Main Store', 'MAIN', true, true, $3)`,
    [mainStoreId, tenantId, mainBranchId])
  await database.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
     VALUES ($1, $2, 'Main Backroom', 'BACK', false, true, $3)`,
    [backroomId, tenantId, mainBranchId])
  await database.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
     VALUES ($1, $2, 'Marina Store', 'MARINA', false, true, $3)`,
    [marinaStoreId, tenantId, marinaBranchId])

  const owner = await seedMember(tenantId, { role: 'owner', fullName: 'Omar Saleh', accessMode: 'company', isOwner: true })
  const manager = await seedMember(tenantId, { role: 'manager', fullName: 'Dana Khalid', accessMode: 'scoped', branchIds: [mainBranchId] })
  const cashier = await seedMember(tenantId, { role: 'cashier', fullName: 'Salem Yousef', accessMode: 'scoped', branchIds: [mainBranchId] })
  const waiter = await seedMember(tenantId, { role: 'waiter', fullName: 'Rami Waiter', accessMode: 'scoped', branchIds: [mainBranchId] })
  const stockManager = await seedMember(tenantId, { role: 'stock_manager', fullName: 'Maha Noor', accessMode: 'scoped', branchIds: [mainBranchId] })
  const marinaCashier = await seedMember(tenantId, { role: 'cashier', fullName: 'Nadia Marina', accessMode: 'scoped', branchIds: [marinaBranchId] })

  const teaId = await seedItem(tenantId, 'Green Tea', 'TEA-01', '1.250')
  const coffeeId = await seedItem(tenantId, 'Arabic Coffee', 'COF-01', '2.500')
  const teapotId = await seedItem(tenantId, 'Teapot', 'POT-01', '7.500')

  await seedBalance(tenantId, mainStoreId, teaId, '12.000')
  await seedBalance(tenantId, mainStoreId, coffeeId, '5.000')
  await seedBalance(tenantId, mainStoreId, teapotId, '3.000')
  await seedBalance(tenantId, backroomId, teaId, '2.000')
  await seedBalance(tenantId, marinaStoreId, teaId, '4.000')
  await seedBalance(tenantId, marinaStoreId, teapotId, '2.000')

  const nouraId = randomUUID()
  const hamadId = randomUUID()
  await database.query(
    `INSERT INTO customers (id, tenant_id, name, phone) VALUES ($1, $2, 'Noura Al-Sabah', '55500011'), ($3, $2, 'Hamad Fadel', '55500022')`,
    [nouraId, tenantId, hamadId])

  // INV-0001: main branch, Noura, 5.000 total, 2.000 paid in two cash rows.
  const mainNouraSaleId = await seedInvoice({
    tenantId, branchId: mainBranchId, invoiceNo: 'INV-0001', customerId: nouraId, customerName: 'Noura Al-Sabah',
    createdAt: `${MAIN_DAY}T10:00:00Z`, total: '5.000', paid: '2.000', status: 'partial', createdBy: owner.userId,
    lines: [
      { itemId: teaId, name: 'Green Tea', quantity: 2, price: '1.250', total: '2.500' },
      { itemId: coffeeId, name: 'Arabic Coffee', quantity: 1, price: '2.500', total: '2.500' },
    ],
    payments: [{ method: 'cash', amount: '1.000' }, { method: 'cash', amount: '1.000' }],
  })
  // INV-0002: marina branch, Noura, 7.500 total, 2.500 knet paid.
  const marinaNouraSaleId = await seedInvoice({
    tenantId, branchId: marinaBranchId, invoiceNo: 'INV-0002', customerId: nouraId, customerName: 'Noura Al-Sabah',
    createdAt: `${MAIN_DAY}T11:00:00Z`, total: '7.500', paid: '2.500', status: 'partial', createdBy: owner.userId,
    lines: [{ itemId: teapotId, name: 'Teapot', quantity: 1, price: '7.500', total: '7.500' }],
    payments: [{ method: 'knet', amount: '2.500' }],
  })
  // INV-0003: main branch, Hamad, prior day, fully paid.
  const mainHamadSaleId = await seedInvoice({
    tenantId, branchId: mainBranchId, invoiceNo: 'INV-0003', customerId: hamadId, customerName: 'Hamad Fadel',
    createdAt: `${PRIOR_DAY}T09:00:00Z`, total: '5.000', paid: '5.000', status: 'completed', createdBy: owner.userId,
    lines: [{ itemId: coffeeId, name: 'Arabic Coffee', quantity: 2, price: '2.500', total: '5.000' }],
    payments: [{ method: 'cash', amount: '5.000' }],
  })

  const mainShiftId = await seedClosedShift({
    tenantId, branchId: mainBranchId, userId: cashier.userId, day: MAIN_DAY,
    openingCash: '20.000', expectedCash: '35.000', countedCash: '34.500', variance: '-0.500',
  })
  const marinaShiftId = await seedClosedShift({
    tenantId, branchId: marinaBranchId, userId: owner.userId, day: MAIN_DAY,
    openingCash: '10.000', expectedCash: '22.000', countedCash: '22.000', variance: '0.000',
  })
  const priorShiftId = await seedClosedShift({
    tenantId, branchId: mainBranchId, userId: cashier.userId, day: PRIOR_DAY,
    openingCash: '15.000', expectedCash: '15.000', countedCash: '15.000', variance: '0.000',
  })

  return {
    tenantId, activityId, mainBranchId, marinaBranchId, mainStoreId, backroomId, marinaStoreId,
    owner, manager, cashier, waiter, stockManager, marinaCashier,
    nouraId, hamadId, teaId, coffeeId, teapotId,
    mainNouraSaleId, marinaNouraSaleId, mainHamadSaleId,
    mainShiftId, marinaShiftId, priorShiftId,
  }
}

/** Logs a member in and binds the context: a company-scoped member selects the main branch, a scoped one auto-binds. */
async function signIn(fixture: TenantFixture, member: Member, selectBranch: boolean): Promise<string> {
  const token = await login(member.email)
  const context = selectBranch
    ? await bind(token, { tenantId: fixture.tenantId, branchId: fixture.mainBranchId })
    : await bind(token)
  expect(context).toMatchObject({ tenantId: fixture.tenantId })
  return token
}

interface StaffView {
  userId: string
  name: string
  role: string
  branchIds: string[]
  version: number
  editable: boolean
}

interface StateView {
  permissions: Record<string, boolean>
  branches: Array<{ id: string; name: string }>
  assignableRoles: string[]
  roles?: Array<{ role: string; permissions: string[] }>
  staff?: StaffView[]
  items?: Array<{ itemId: string; name: string; sku: string; sellingPrice: string; updatedAt: string }>
  warehouses?: Array<{ warehouseId: string; name: string; branchId: string; branchName: string }>
  balances?: Array<{ warehouseId: string; itemId: string; quantity: number }>
  customers?: Array<{ customerId: string; name: string; phone: string; balance: string; advances: string; updatedAt: string }>
}

interface OperationEnvelope {
  operationId: string
  state: string
  revision: number
  terms?: Record<string, unknown>
  result?: Record<string, unknown>
}

interface ReceiptView {
  receiptId: string
  receiptNo: string
  customerId: string
  customerName: string
  invoiceId: string
  invoiceNo: string
  branchId: string
  amount: string
  appliedAmount: string
  advancesAmount: string
  method: string
  collectedAt: string
}

async function stockOf(tenantId: string, warehouseId: string, itemId: string): Promise<string> {
  const result = await database.query<{ current_stock: string }>(
    `SELECT current_stock::text AS current_stock FROM warehouse_stock
      WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
    [tenantId, warehouseId, itemId])
  return result.rows[0].current_stock
}

async function movementCount(tenantId: string): Promise<number> {
  const result = await database.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM stock_movements WHERE tenant_id = $1', [tenantId])
  return result.rows[0].count
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-management-secret-037f'
  process.env.POSPAY_MOBILE_DEMO = '1'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  mockPool = {
    ...pgliteAsPool(database),
    async query(query, values) {
      const text = typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
      if (text.replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
        return { rows: [{ name: DEMO_DATABASE }], rowCount: 1, fields: [], command: 'SELECT' }
      }
      const client = await mockPool.connect()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    },
  }
  passwordHash = await bcrypt.hash(PASSWORD, 4)
  // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
  // the idempotent mobile_demo DDL and app_user grants of pos.sql. The shift
  // report reads the demo POS ledger (mobile_demo.demo_shifts).
  const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
  await database.exec(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
  await database.exec(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

  sessionPost = (await import('@/app/api/mobile/session/route')).POST
  contextGet = (await import('@/app/api/mobile/context/route')).GET
  contextPost = (await import('@/app/api/mobile/context/route')).POST
  managementPost = (await import('@/app/api/mobile/management/route')).POST
  statementGet = (await import('@/app/api/mobile/customers/[id]/statement/route')).GET
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
})

afterAll(async () => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
  if (originalDemo === undefined) delete process.env.POSPAY_MOBILE_DEMO
  else process.env.POSPAY_MOBILE_DEMO = originalDemo
  __resetAppRoleCheckForTests()
  if (database) await database.close()
})

describe('037-F T037 management bridge: session, state and permission projection', () => {
  it('refuses a wrong host, a missing version header and an unauthenticated call, and rejects an unknown action', async () => {
    const fixture = await seedManagementTenant()
    const token = await signIn(fixture, fixture.owner, true)

    await expectError(
      await managementPost(request(MANAGEMENT, { method: 'POST', host: 'alpha.pospay.test', token, body: { action: 'state', input: {} } })),
      404, 'NOT_FOUND')
    await expectError(
      await managementPost(request(MANAGEMENT, { method: 'POST', version: '2', token, body: { action: 'state', input: {} } })),
      400, 'MOBILE_VERSION_UNSUPPORTED')
    await expectError(
      await managementPost(request(MANAGEMENT, { method: 'POST', body: { action: 'state', input: {} } })),
      401, 'UNAUTHENTICATED')
    await expectError(await action(token, 'purchases'), 400, 'INVALID_REQUEST')
    await expectError(await action(token, 'state', { extra: true }), 400, 'INVALID_REQUEST')
  })

  it('projects only the live permission categories and the records of the caller scope', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const managerToken = await signIn(fixture, fixture.manager, false)
    const cashierToken = await signIn(fixture, fixture.cashier, false)
    const stockToken = await signIn(fixture, fixture.stockManager, false)
    const waiterToken = await signIn(fixture, fixture.waiter, false)

    const owner = await ok<StateView>(await action(ownerToken, 'state'))
    expect(owner.permissions).toEqual({
      manageUsers: true, viewReports: true, managePOS: true, manageItems: true,
      manageInventory: true, manageCustomers: true, createSales: true,
    })
    expect(owner.branches).toHaveLength(2)
    expect(owner.branches).toEqual(expect.arrayContaining([
      { id: fixture.mainBranchId, name: 'Main Branch' },
      { id: fixture.marinaBranchId, name: 'Marina Branch' },
    ]))
    expect(owner.assignableRoles).not.toContain('owner')
    expect(owner.assignableRoles).toEqual(expect.arrayContaining(['manager', 'cashier']))

    // Role preview: the real permission sets of the roles the owner may assign.
    expect(owner.roles).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'manager', permissions: expect.arrayContaining(['viewReports', 'manageUsers']) }),
      expect.objectContaining({ role: 'cashier', permissions: expect.arrayContaining(['createSales']) }),
    ]))
    const cashierRole = owner.roles!.find((entry) => entry.role === 'cashier')!
    expect(cashierRole.permissions).not.toContain('manageUsers')
    expect(cashierRole.permissions).not.toContain('viewReports')

    // Staff of the whole company; the owner row is never editable.
    expect(owner.staff).toHaveLength(6)
    const ownerRow = owner.staff!.find((entry) => entry.userId === fixture.owner.userId)!
    expect(ownerRow).toMatchObject({ name: 'Omar Saleh', role: 'owner', editable: false })
    expect([...ownerRow.branchIds].sort()).toEqual([fixture.mainBranchId, fixture.marinaBranchId].sort())
    expect(typeof ownerRow.version).toBe('number')
    expect(owner.staff!.find((entry) => entry.userId === fixture.cashier.userId)).toMatchObject({
      name: 'Salem Yousef', role: 'cashier', branchIds: [fixture.mainBranchId], editable: true,
    })

    // Catalog, warehouses with balances and customers with the receivable.
    expect(owner.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemId: fixture.teaId, name: 'Green Tea', sku: 'TEA-01', sellingPrice: '1.250' }),
      expect.objectContaining({ itemId: fixture.coffeeId, name: 'Arabic Coffee', sku: 'COF-01', sellingPrice: '2.500' }),
      expect.objectContaining({ itemId: fixture.teapotId, name: 'Teapot', sku: 'POT-01', sellingPrice: '7.500' }),
    ]))
    expect(owner.warehouses).toHaveLength(3)
    expect(owner.warehouses).toEqual(expect.arrayContaining([
      { warehouseId: fixture.mainStoreId, name: 'Main Store', branchId: fixture.mainBranchId, branchName: 'Main Branch' },
      { warehouseId: fixture.backroomId, name: 'Main Backroom', branchId: fixture.mainBranchId, branchName: 'Main Branch' },
      { warehouseId: fixture.marinaStoreId, name: 'Marina Store', branchId: fixture.marinaBranchId, branchName: 'Marina Branch' },
    ]))
    expect(owner.balances).toHaveLength(6)
    expect(owner.balances).toEqual(expect.arrayContaining([
      { warehouseId: fixture.mainStoreId, itemId: fixture.teaId, quantity: 12 },
      { warehouseId: fixture.mainStoreId, itemId: fixture.coffeeId, quantity: 5 },
      { warehouseId: fixture.backroomId, itemId: fixture.teaId, quantity: 2 },
      { warehouseId: fixture.marinaStoreId, itemId: fixture.teaId, quantity: 4 },
    ]))
    expect(owner.customers).toEqual(expect.arrayContaining([
      expect.objectContaining({ customerId: fixture.nouraId, name: 'Noura Al-Sabah', phone: '55500011', balance: '8.000', advances: '0.000' }),
      expect.objectContaining({ customerId: fixture.hamadId, name: 'Hamad Fadel', phone: '55500022', balance: '0.000', advances: '0.000' }),
    ]))

    // A branch-limited manager sees one branch, its warehouses and balances,
    // staff branch ids clipped to the scope, and the in-scope receivable only.
    const manager = await ok<StateView>(await action(managerToken, 'state'))
    expect(manager.permissions).toEqual(owner.permissions)
    expect(manager.branches).toEqual([{ id: fixture.mainBranchId, name: 'Main Branch' }])
    expect(manager.assignableRoles).not.toContain('manager')
    expect(manager.assignableRoles).not.toContain('owner')
    expect(manager.assignableRoles).toEqual(expect.arrayContaining(['cashier', 'waiter']))
    expect(manager.warehouses!.map((entry) => entry.warehouseId).sort()).toEqual([fixture.mainStoreId, fixture.backroomId].sort())
    expect(manager.balances).toHaveLength(4)
    expect(manager.balances!.every((entry) => entry.warehouseId !== fixture.marinaStoreId)).toBe(true)
    expect(manager.staff!.map((entry) => entry.userId)).not.toContain(fixture.marinaCashier.userId)
    const managerViewOfOwner = manager.staff!.find((entry) => entry.userId === fixture.owner.userId)!
    expect(managerViewOfOwner.branchIds).toEqual([fixture.mainBranchId])
    expect(manager.staff!.find((entry) => entry.userId === fixture.manager.userId)!.editable).toBe(false)
    expect(manager.customers!.find((entry) => entry.customerId === fixture.nouraId)).toMatchObject({ balance: '3.000' })

    // Cashier: POS, customers and sales only; no team, reports, catalog or stock.
    const cashier = await ok<StateView>(await action(cashierToken, 'state'))
    expect(cashier.permissions).toEqual({
      manageUsers: false, viewReports: false, managePOS: true, manageItems: false,
      manageInventory: false, manageCustomers: true, createSales: true,
    })
    expect(cashier.branches).toEqual([{ id: fixture.mainBranchId, name: 'Main Branch' }])
    expect(cashier.assignableRoles).toEqual([])
    expect(cashier).not.toHaveProperty('roles')
    expect(cashier).not.toHaveProperty('staff')
    expect(cashier).not.toHaveProperty('items')
    expect(cashier).not.toHaveProperty('warehouses')
    expect(cashier).not.toHaveProperty('balances')
    expect(cashier.customers!.find((entry) => entry.customerId === fixture.nouraId)).toMatchObject({ balance: '3.000' })

    // Stock manager: catalog, inventory and reports only.
    const stock = await ok<StateView>(await action(stockToken, 'state'))
    expect(stock.permissions).toEqual({
      manageUsers: false, viewReports: true, managePOS: false, manageItems: true,
      manageInventory: true, manageCustomers: false, createSales: false,
    })
    expect(stock.items).toHaveLength(3)
    expect(stock.warehouses!.map((entry) => entry.warehouseId).sort()).toEqual([fixture.mainStoreId, fixture.backroomId].sort())
    expect(stock.balances).toHaveLength(4)
    expect(stock).not.toHaveProperty('roles')
    expect(stock).not.toHaveProperty('staff')
    expect(stock).not.toHaveProperty('customers')

    // Waiter: customers and sales only.
    const waiter = await ok<StateView>(await action(waiterToken, 'state'))
    expect(waiter.permissions).toEqual({
      manageUsers: false, viewReports: false, managePOS: false, manageItems: false,
      manageInventory: false, manageCustomers: true, createSales: true,
    })
    expect(waiter.customers).toHaveLength(2)
    expect(waiter).not.toHaveProperty('roles')
    expect(waiter).not.toHaveProperty('staff')
    expect(waiter).not.toHaveProperty('items')
    expect(waiter).not.toHaveProperty('warehouses')
    expect(waiter).not.toHaveProperty('balances')
  })
})

describe('037-F T037 team reassignment', () => {
  it('lets the owner reassign a member role and branches in the shared records and refuses a stale version', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const before = await ok<StateView>(await action(ownerToken, 'state'))
    const salem = before.staff!.find((entry) => entry.userId === fixture.cashier.userId)!

    const updated = await ok<StaffView>(await action(ownerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: salem.version, role: 'waiter',
      branchIds: [fixture.mainBranchId, fixture.marinaBranchId],
    }))
    expect(updated).toMatchObject({ userId: fixture.cashier.userId, name: 'Salem Yousef', role: 'waiter', editable: true })
    expect([...updated.branchIds].sort()).toEqual([fixture.mainBranchId, fixture.marinaBranchId].sort())
    expect(typeof updated.version).toBe('number')
    expect(updated.version).not.toBe(salem.version)

    const userRow = await database.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id = $1', [fixture.cashier.userId])
    expect(userRow.rows[0].role).toBe('waiter')
    const scopes = await database.query<{ branch_id: string }>(
      'SELECT branch_id FROM user_scopes WHERE tenant_id = $1 AND user_id = $2 ORDER BY branch_id',
      [fixture.tenantId, fixture.cashier.userId])
    expect(scopes.rows.map((row) => row.branch_id).sort()).toEqual([fixture.mainBranchId, fixture.marinaBranchId].sort())
    const membership = await database.query<{ role: string }>(
      'SELECT role::text AS role FROM account_tenants WHERE tenant_id = $1 AND account_id = $2',
      [fixture.tenantId, fixture.cashier.accountId])
    expect(membership.rows[0].role).toBe('waiter')

    // The stale expected version is STAFF_CHANGED and changes nothing.
    await expectError(await action(ownerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: salem.version, role: 'cashier',
      branchIds: [fixture.mainBranchId],
    }), 409, 'STAFF_CHANGED')
    expect((await database.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id = $1', [fixture.cashier.userId])).rows[0].role).toBe('waiter')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM user_scopes WHERE tenant_id = $1 AND user_id = $2',
      [fixture.tenantId, fixture.cashier.userId])).rows[0].count).toBe(2)
  })

  it('clears a superseded same-base custom role on reassignment and leaves a plain built-in reassignment without a session bump', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)

    // A scoped cashier carrying an active custom role based on cashier: the
    // effective role equals the requested built-in role, so only the custom
    // grant is superseded by the reassignment.
    const customRoleId = randomUUID()
    await database.query(
      `INSERT INTO custom_roles (id, tenant_id, name, slug, base_role, is_active)
       VALUES ($1, $2, 'Cashier Plus', $3, 'cashier', true)`,
      [customRoleId, fixture.tenantId, `cashier-plus-${customRoleId.slice(0, 8)}`])
    const member = await seedMember(fixture.tenantId, {
      role: 'cashier', fullName: 'Lina Custom', accessMode: 'scoped', branchIds: [fixture.mainBranchId],
    })
    await database.query('UPDATE users SET custom_role_id = $1 WHERE id = $2', [customRoleId, member.userId])
    const versionOf = async () => {
      const row = await database.query<{ session_version: number; custom_role_id: string | null; role: string }>(
        'SELECT session_version, custom_role_id, role::text AS role FROM users WHERE id = $1', [member.userId])
      return row.rows[0]
    }
    const before = await versionOf()
    expect(before).toEqual({ session_version: 0, custom_role_id: customRoleId, role: 'cashier' })

    const state = await ok<StateView>(await action(ownerToken, 'state'))
    const row = state.staff!.find((entry) => entry.userId === member.userId)!
    expect(row).toMatchObject({ name: 'Lina Custom', role: 'cashier', branchIds: [fixture.mainBranchId], editable: true })

    // Owner reassigns the same built-in cashier role: the custom grant is
    // cleared and the session version is raised once.
    const cleared = await ok<StaffView>(await action(ownerToken, 'teamUpdate', {
      staffUserId: member.userId, expectedVersion: row.version, role: 'cashier', branchIds: [fixture.mainBranchId],
    }))
    expect(cleared).toMatchObject({ userId: member.userId, role: 'cashier', branchIds: [fixture.mainBranchId] })
    const afterClear = await versionOf()
    expect(afterClear).toEqual({ session_version: before.session_version + 1, custom_role_id: null, role: 'cashier' })

    // Repeating the unchanged plain cashier assignment with the fresh version
    // changes nothing and raises no session version again.
    const stable = await ok<StaffView>(await action(ownerToken, 'teamUpdate', {
      staffUserId: member.userId, expectedVersion: cleared.version, role: 'cashier', branchIds: [fixture.mainBranchId],
    }))
    expect(stable).toMatchObject({ userId: member.userId, role: 'cashier', branchIds: [fixture.mainBranchId] })
    expect(await versionOf()).toEqual({
      session_version: before.session_version + 1, custom_role_id: null, role: 'cashier',
    })
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM user_scopes WHERE tenant_id = $1 AND user_id = $2',
      [fixture.tenantId, member.userId])).rows[0].count).toBe(1)
  })

  it('lets a branch-limited manager assign only subordinate roles in scope and refuses higher roles, foreign branches and other categories', async () => {
    const fixture = await seedManagementTenant()
    const managerToken = await signIn(fixture, fixture.manager, false)
    const before = await ok<StateView>(await action(managerToken, 'state'))
    const salem = before.staff!.find((entry) => entry.userId === fixture.cashier.userId)!

    // A manager may move a cashier to waiter inside their own branch.
    const updated = await ok<StaffView>(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: salem.version, role: 'waiter', branchIds: [fixture.mainBranchId],
    }))
    expect(updated).toMatchObject({ userId: fixture.cashier.userId, role: 'waiter', branchIds: [fixture.mainBranchId] })

    // A role at the manager level or above is never assignable by a manager.
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: updated.version, role: 'manager', branchIds: [fixture.mainBranchId],
    }), 403, 'FORBIDDEN')
    // A branch outside the caller's scope is refused at issue.
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: updated.version, role: 'waiter',
      branchIds: [fixture.mainBranchId, fixture.marinaBranchId],
    }), 403, 'FORBIDDEN')
    // A manager cannot modify another manager or the owner.
    const managerRow = before.staff!.find((entry) => entry.userId === fixture.manager.userId)!
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.manager.userId, expectedVersion: managerRow.version, role: 'cashier', branchIds: [fixture.mainBranchId],
    }), 403, 'FORBIDDEN')
    const ownerRow = before.staff!.find((entry) => entry.userId === fixture.owner.userId)!
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.owner.userId, expectedVersion: ownerRow.version, role: 'manager', branchIds: [fixture.mainBranchId],
    }), 403, 'FORBIDDEN')
    // A cashier has no team authority at all. The accepted reassignment
    // above changed the cashier's role and raised the session version, so
    // the old token is revoked: the cashier signs in again.
    const cashierToken = await signIn(fixture, fixture.cashier, false)
    await expectError(await action(cashierToken, 'teamUpdate', {
      staffUserId: fixture.manager.userId, expectedVersion: managerRow.version, role: 'cashier', branchIds: [fixture.mainBranchId],
    }), 403, 'FORBIDDEN')
    // Malformed inputs and unknown targets.
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: randomUUID(), expectedVersion: 1, role: 'cashier', branchIds: [fixture.mainBranchId],
    }), 404, 'NOT_FOUND')
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: updated.version, role: 'waiter', branchIds: [],
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(managerToken, 'teamUpdate', {
      staffUserId: fixture.cashier.userId, expectedVersion: updated.version, role: 'waiter', branchIds: [fixture.mainBranchId],
      email: 'moved@example.test',
    }), 400, 'INVALID_REQUEST')

    // Every refusal left the member as the accepted update set it.
    expect((await database.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id = $1', [fixture.cashier.userId])).rows[0].role).toBe('waiter')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM user_scopes WHERE tenant_id = $1 AND user_id = $2',
      [fixture.tenantId, fixture.cashier.userId])).rows[0].count).toBe(1)
  })
})

describe('037-F T037 branch/day reports and invoice detail', () => {
  it('reports the sales of one branch and day, aggregates invoice payments per method and refuses foreign scope', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const managerToken = await signIn(fixture, fixture.manager, false)
    const cashierToken = await signIn(fixture, fixture.cashier, false)

    const report = await ok<{
      kind: string; date: string; branchId: string; branchName: string; count: number; total: string
      invoices: Array<Record<string, unknown>>
    }>(await action(ownerToken, 'report', { kind: 'sales', date: MAIN_DAY, branchId: fixture.mainBranchId }))
    expect(report).toEqual({
      kind: 'sales', date: MAIN_DAY, branchId: fixture.mainBranchId, branchName: 'Main Branch',
      invoices: [{
        saleId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001', date: MAIN_DAY,
        branchId: fixture.mainBranchId, branchName: 'Main Branch',
        customerId: fixture.nouraId, customerName: 'Noura Al-Sabah',
        total: '5.000', paid: '2.000', due: '3.000',
      }],
      count: 1, total: '5.000',
    })

    const marina = await ok<{ invoices: Array<{ invoiceNo: string }>; count: number; total: string }>(
      await action(ownerToken, 'report', { kind: 'sales', date: MAIN_DAY, branchId: fixture.marinaBranchId }))
    expect(marina.invoices.map((entry) => entry.invoiceNo)).toEqual(['INV-0002'])
    expect(marina).toMatchObject({ count: 1, total: '7.500' })

    await expectError(await action(managerToken, 'report', { kind: 'sales', date: MAIN_DAY, branchId: fixture.marinaBranchId }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'report', { kind: 'sales', date: MAIN_DAY, branchId: fixture.mainBranchId }), 403, 'FORBIDDEN')
    await expectError(await action(ownerToken, 'report', { kind: 'sales', date: MAIN_DAY, branchId: randomUUID() }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'report', { kind: 'sales', date: '30/12/2026', branchId: fixture.mainBranchId }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'report', { kind: 'purchases', date: MAIN_DAY, branchId: fixture.mainBranchId }), 400, 'INVALID_REQUEST')

    const invoice = await ok<{
      saleId: string; invoiceNo: string; date: string; branchId: string; branchName: string
      customerId: string; customerName: string; total: string
      lines: Array<Record<string, unknown>>; payments: Array<{ method: string; amount: string }>
    }>(await action(ownerToken, 'invoice', { saleId: fixture.mainNouraSaleId }))
    expect(invoice).toMatchObject({
      saleId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001', date: MAIN_DAY,
      branchId: fixture.mainBranchId, branchName: 'Main Branch',
      customerId: fixture.nouraId, customerName: 'Noura Al-Sabah', total: '5.000',
    })
    expect(invoice.lines).toHaveLength(2)
    expect(invoice.lines).toEqual(expect.arrayContaining([
      { itemId: fixture.teaId, name: 'Green Tea', quantity: 2, price: '1.250', subtotal: '2.500' },
      { itemId: fixture.coffeeId, name: 'Arabic Coffee', quantity: 1, price: '2.500', subtotal: '2.500' },
    ]))
    // Two cash receipts of 1.000 each merge into one method row.
    expect(invoice.payments).toEqual([{ method: 'cash', amount: '2.000' }])

    await expectError(await action(managerToken, 'invoice', { saleId: fixture.marinaNouraSaleId }), 404, 'NOT_FOUND')
    await expectError(await action(cashierToken, 'invoice', { saleId: fixture.mainNouraSaleId }), 403, 'FORBIDDEN')
    await expectError(await action(ownerToken, 'invoice', { saleId: randomUUID() }), 404, 'NOT_FOUND')
  })

  it('reports the closed shifts of one branch and day with opening, expected, counted and variance', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const managerToken = await signIn(fixture, fixture.manager, false)
    const stockToken = await signIn(fixture, fixture.stockManager, false)

    const report = await ok<{
      kind: string; date: string; branchId: string; branchName: string
      shifts: Array<Record<string, unknown>>; totalExpected: string; totalCounted: string
    }>(await action(ownerToken, 'report', { kind: 'shifts', date: MAIN_DAY, branchId: fixture.mainBranchId }))
    expect(report).toEqual({
      kind: 'shifts', date: MAIN_DAY, branchId: fixture.mainBranchId, branchName: 'Main Branch',
      shifts: [{
        shiftId: fixture.mainShiftId, branchId: fixture.mainBranchId, branchName: 'Main Branch',
        cashierName: 'Salem Yousef', openingCash: '20.000', expectedCash: '35.000',
        countedCash: '34.500', variance: '-0.500', status: 'closed',
      }],
      totalExpected: '35.000', totalCounted: '34.500',
    })

    const marina = await ok<{ shifts: Array<{ cashierName: string; expectedCash: string; countedCash: string }>; totalExpected: string; totalCounted: string }>(
      await action(ownerToken, 'report', { kind: 'shifts', date: MAIN_DAY, branchId: fixture.marinaBranchId }))
    expect(marina.shifts).toEqual([
      expect.objectContaining({ shiftId: fixture.marinaShiftId, cashierName: 'Omar Saleh', expectedCash: '22.000', countedCash: '22.000' }),
    ])
    expect(marina).toMatchObject({ totalExpected: '22.000', totalCounted: '22.000' })

    const prior = await ok<{ shifts: Array<{ shiftId: string; openingCash: string; variance: string }> }>(
      await action(ownerToken, 'report', { kind: 'shifts', date: PRIOR_DAY, branchId: fixture.mainBranchId }))
    expect(prior.shifts).toEqual([
      expect.objectContaining({ shiftId: fixture.priorShiftId, openingCash: '15.000', variance: '0.000' }),
    ])

    await expectError(await action(managerToken, 'report', { kind: 'shifts', date: MAIN_DAY, branchId: fixture.marinaBranchId }), 403, 'FORBIDDEN')
    await expectError(await action(stockToken, 'report', { kind: 'shifts', date: MAIN_DAY, branchId: fixture.mainBranchId }), 403, 'FORBIDDEN')
  })
})

describe('037-F T037 catalog maintenance', () => {
  it('creates and edits an item with the expected timestamp and refuses stale, malformed or forbidden writes', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const cashierToken = await signIn(fixture, fixture.cashier, false)

    const created = await ok<{ itemId: string; name: string; sku: string; sellingPrice: string; updatedAt: string }>(
      await action(ownerToken, 'itemCreate', { name: 'Mint Tea', sellingPrice: '1.750', sku: 'TEA-02' }))
    expect(created).toMatchObject({ name: 'Mint Tea', sku: 'TEA-02', sellingPrice: '1.750' })
    expect(typeof created.updatedAt).toBe('string')
    const stored = await database.query<{ name: string; sku: string; selling_price: string; tenant_id: string }>(
      'SELECT name, sku, selling_price::text AS selling_price, tenant_id FROM items WHERE id = $1', [created.itemId])
    expect(stored.rows[0]).toEqual({ name: 'Mint Tea', sku: 'TEA-02', selling_price: '1.750', tenant_id: fixture.tenantId })

    const edited = await ok<{ itemId: string; name: string; sellingPrice: string; updatedAt: string }>(
      await action(ownerToken, 'itemUpdate', { itemId: created.itemId, expectedUpdatedAt: created.updatedAt, sellingPrice: '2.000' }))
    expect(edited).toMatchObject({ itemId: created.itemId, name: 'Mint Tea', sellingPrice: '2.000' })
    expect(edited.updatedAt).not.toBe(created.updatedAt)
    expect((await database.query<{ selling_price: string }>(
      'SELECT selling_price::text AS selling_price FROM items WHERE id = $1', [created.itemId])).rows[0].selling_price).toBe('2.000')

    await expectError(await action(ownerToken, 'itemUpdate', {
      itemId: created.itemId, expectedUpdatedAt: created.updatedAt, sellingPrice: '3.000',
    }), 409, 'ITEM_CHANGED')
    await expectError(await action(ownerToken, 'itemUpdate', {
      itemId: created.itemId, expectedUpdatedAt: edited.updatedAt,
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'itemCreate', { name: 'Widget', sellingPrice: '1.000', manufactured: true }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'itemUpdate', {
      itemId: randomUUID(), expectedUpdatedAt: edited.updatedAt, name: 'Ghost',
    }), 404, 'NOT_FOUND')
    await expectError(await action(cashierToken, 'itemCreate', { name: 'Mint Tea', sellingPrice: '1.750' }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'itemUpdate', {
      itemId: created.itemId, expectedUpdatedAt: edited.updatedAt, sellingPrice: '9.000',
    }), 403, 'FORBIDDEN')

    expect((await database.query<{ selling_price: string }>(
      'SELECT selling_price::text AS selling_price FROM items WHERE id = $1', [created.itemId])).rows[0].selling_price).toBe('2.000')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM items WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(4)
  })
})

describe('037-F T037 stock: two-sided warehouse scope, count, adjustment and transfer', () => {
  it('limits a branch-scoped manager to the warehouses of the branch at both ends of every stock action', async () => {
    const fixture = await seedManagementTenant()
    const managerToken = await signIn(fixture, fixture.manager, false)

    const state = await ok<StateView>(await action(managerToken, 'state'))
    expect(state.warehouses!.map((entry) => entry.warehouseId).sort()).toEqual([fixture.mainStoreId, fixture.backroomId].sort())
    expect(state.balances!.map((entry) => entry.warehouseId).sort()).toEqual(
      [fixture.mainStoreId, fixture.mainStoreId, fixture.mainStoreId, fixture.backroomId].sort())

    await expectError(await action(managerToken, 'stockCount', {
      operationId: randomUUID(), warehouseId: fixture.marinaStoreId, itemId: fixture.teaId, countedQuantity: 4,
    }), 403, 'FORBIDDEN')
    await expectError(await action(managerToken, 'stockAdjust', {
      operationId: randomUUID(), warehouseId: fixture.marinaStoreId, itemId: fixture.teaId, newQuantity: 1,
    }), 403, 'FORBIDDEN')
    // Both ends of a transfer must be in scope: neither direction may leave or enter Marina.
    await expectError(await action(managerToken, 'stockTransfer', {
      operationId: randomUUID(), fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.marinaStoreId,
      itemId: fixture.teaId, quantity: 5,
    }), 403, 'FORBIDDEN')
    await expectError(await action(managerToken, 'stockTransfer', {
      operationId: randomUUID(), fromWarehouseId: fixture.marinaStoreId, toWarehouseId: fixture.mainStoreId,
      itemId: fixture.teaId, quantity: 1,
    }), 403, 'FORBIDDEN')
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.teaId)).toBe('12.000')
    expect(await stockOf(fixture.tenantId, fixture.marinaStoreId, fixture.teaId)).toBe('4.000')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_transfers WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(0)
    expect(await movementCount(fixture.tenantId)).toBe(0)

    await expectError(await action(managerToken, 'stockAdjust', {
      operationId: randomUUID(), warehouseId: randomUUID(), itemId: fixture.teaId, newQuantity: 1,
    }), 404, 'NOT_FOUND')
    await expectError(await action(managerToken, 'stockCount', {
      operationId: randomUUID(), warehouseId: fixture.backroomId, itemId: fixture.teapotId, countedQuantity: 1,
    }), 404, 'NOT_FOUND')
  })

  it('records a stock count after review and confirmation without moving any balance', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)

    const operationId = randomUUID()
    const input = { operationId, warehouseId: fixture.mainStoreId, itemId: fixture.teaId, countedQuantity: 12 }
    const reserved = await ok<OperationEnvelope>(await action(ownerToken, 'stockCount', input))
    expect(reserved).toEqual({
      operationId, state: 'reserved', revision: 1,
      terms: {
        warehouseId: fixture.mainStoreId, warehouseName: 'Main Store',
        itemId: fixture.teaId, itemName: 'Green Tea', countedQuantity: 12, currentQuantity: 12,
      },
    })
    // A repeat of the matching reservation answers the same frozen terms and
    // writes no second operation or evidence row.
    const reservedAgain = await ok<OperationEnvelope>(await action(ownerToken, 'stockCount', input))
    expect(reservedAgain).toEqual(reserved)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM mobile_operations WHERE tenant_id = $1 AND id = $2',
      [fixture.tenantId, operationId])).rows[0].count).toBe(1)

    // A confirmation of a different revision or of an unreserved operation is stale.
    await expectError(await action(ownerToken, 'stockCount', { ...input, reviewedRevision: 2 }), 409, 'REVIEW_STALE')
    await expectError(await action(ownerToken, 'stockCount', {
      operationId: randomUUID(), warehouseId: fixture.mainStoreId, itemId: fixture.teaId, countedQuantity: 12, reviewedRevision: 1,
    }), 409, 'REVIEW_STALE')

    const committed = await ok<OperationEnvelope>(await action(ownerToken, 'stockCount', { ...input, reviewedRevision: 1 }))
    expect(committed).toMatchObject({
      operationId, state: 'committed', revision: 1,
      result: {
        warehouseId: fixture.mainStoreId, warehouseName: 'Main Store',
        itemId: fixture.teaId, itemName: 'Green Tea', currentQuantity: 12, countedQuantity: 12,
        countId: expect.any(String), countNo: expect.any(String),
      },
    })
    const result = committed.result as { countId: string; countNo: string }
    expect(result.countNo.length).toBeGreaterThan(0)

    // The shared count record: one stock take with one counted line; no balance movement.
    const take = await database.query<{ count_no: string; warehouse_id: string; tenant_id: string }>(
      'SELECT count_no, warehouse_id, tenant_id FROM stock_takes WHERE id = $1', [result.countId])
    expect(take.rows[0]).toEqual({ count_no: result.countNo, warehouse_id: fixture.mainStoreId, tenant_id: fixture.tenantId })
    const lines = await database.query<{ item_id: string; expected_quantity: string; counted_quantity: string }>(
      `SELECT item_id, expected_quantity::text AS expected_quantity, counted_quantity::text AS counted_quantity
         FROM stock_take_items WHERE tenant_id = $1 AND stock_take_id = $2`,
      [fixture.tenantId, result.countId])
    expect(lines.rows).toHaveLength(1)
    expect(lines.rows[0]).toMatchObject({ item_id: fixture.teaId })
    expect(Number(lines.rows[0].expected_quantity)).toBe(12)
    expect(Number(lines.rows[0].counted_quantity)).toBe(12)
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.teaId)).toBe('12.000')
    expect(await movementCount(fixture.tenantId)).toBe(0)

    // Repeating the committed confirmation replays the same result with no second record.
    const replay = await ok<OperationEnvelope>(await action(ownerToken, 'stockCount', { ...input, reviewedRevision: 1 }))
    expect(replay).toEqual(committed)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_takes WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(1)

    // The authoritative outcome carries the committed result and never writes.
    const outcome = await ok<Record<string, unknown>>(await action(ownerToken, 'outcome', { operationId }))
    expect(outcome).toMatchObject({
      operationId, kind: 'stockCount', state: 'committed', revision: 1,
      result: committed.result, resultRef: expect.any(String),
    })
    await expectError(await action(ownerToken, 'outcome', { operationId: randomUUID() }), 404, 'NOT_FOUND')
  })

  it('adjusts a warehouse balance after review and refuses a balance that moved since the reservation', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)

    const operationId = randomUUID()
    const input = {
      operationId, warehouseId: fixture.mainStoreId, itemId: fixture.coffeeId, newQuantity: 8, reason: 'Damaged stock',
    }
    const reserved = await ok<OperationEnvelope>(await action(ownerToken, 'stockAdjust', input))
    expect(reserved).toEqual({
      operationId, state: 'reserved', revision: 1,
      terms: {
        warehouseId: fixture.mainStoreId, warehouseName: 'Main Store',
        itemId: fixture.coffeeId, itemName: 'Arabic Coffee',
        currentQuantity: 5, newQuantity: 8, reason: 'Damaged stock',
      },
    })

    const committed = await ok<OperationEnvelope>(await action(ownerToken, 'stockAdjust', { ...input, reviewedRevision: 1 }))
    expect(committed).toMatchObject({
      operationId, state: 'committed', revision: 1,
      result: {
        warehouseId: fixture.mainStoreId, warehouseName: 'Main Store',
        itemId: fixture.coffeeId, itemName: 'Arabic Coffee',
        previousQuantity: 5, newQuantity: 8,
        adjustmentId: expect.any(String), adjustmentNo: expect.any(String),
      },
    })

    // The shared records: the balance moved and one adjustment movement explains it.
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.coffeeId)).toBe('8.000')
    const movements = await database.query<{ warehouse_id: string; branch_id: string; item_id: string; type: string; quantity: string }>(
      `SELECT warehouse_id, branch_id, item_id, type::text AS type, quantity::text AS quantity
         FROM stock_movements WHERE tenant_id = $1 ORDER BY created_at, id`, [fixture.tenantId])
    expect(movements.rows).toEqual([{
      warehouse_id: fixture.mainStoreId, branch_id: fixture.mainBranchId, item_id: fixture.coffeeId,
      type: 'adjustment', quantity: '3.000',
    }])

    const replay = await ok<OperationEnvelope>(await action(ownerToken, 'stockAdjust', { ...input, reviewedRevision: 1 }))
    expect(replay).toEqual(committed)
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.coffeeId)).toBe('8.000')
    expect(await movementCount(fixture.tenantId)).toBe(1)

    // A reservation whose balance moved before the confirmation is STOCK_CHANGED.
    const staleId = randomUUID()
    const staleInput = {
      operationId: staleId, warehouseId: fixture.mainStoreId, itemId: fixture.coffeeId, newQuantity: 6,
    }
    const second = await ok<OperationEnvelope>(await action(ownerToken, 'stockAdjust', staleInput))
    expect(second.terms).toMatchObject({ currentQuantity: 8, newQuantity: 6 })
    expect(second.terms).not.toHaveProperty('reason')
    await database.query(
      `UPDATE warehouse_stock SET current_stock = '7.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [fixture.tenantId, fixture.mainStoreId, fixture.coffeeId])
    await expectError(await action(ownerToken, 'stockAdjust', { ...staleInput, reviewedRevision: 1 }), 409, 'STOCK_CHANGED')
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.coffeeId)).toBe('7.000')
    expect(await movementCount(fixture.tenantId)).toBe(1)
  })

  it('transfers stock between two in-scope warehouses once and refuses insufficient stock at review and at confirmation', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const waiterToken = await signIn(fixture, fixture.waiter, false)
    const cashierToken = await signIn(fixture, fixture.cashier, false)

    const operationId = randomUUID()
    const input = {
      operationId, fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.backroomId, itemId: fixture.teaId, quantity: 5,
    }
    const reserved = await ok<OperationEnvelope>(await action(ownerToken, 'stockTransfer', input))
    expect(reserved).toEqual({
      operationId, state: 'reserved', revision: 1,
      terms: {
        fromWarehouseId: fixture.mainStoreId, fromWarehouseName: 'Main Store',
        toWarehouseId: fixture.backroomId, toWarehouseName: 'Main Backroom',
        itemId: fixture.teaId, itemName: 'Green Tea', quantity: 5, availableQuantity: 12,
      },
    })

    const committed = await ok<OperationEnvelope>(await action(ownerToken, 'stockTransfer', { ...input, reviewedRevision: 1 }))
    expect(committed).toMatchObject({
      operationId, state: 'committed', revision: 1,
      result: {
        fromWarehouseId: fixture.mainStoreId, fromWarehouseName: 'Main Store',
        toWarehouseId: fixture.backroomId, toWarehouseName: 'Main Backroom',
        itemId: fixture.teaId, itemName: 'Green Tea', quantity: 5,
        transferId: expect.any(String), transferNo: expect.any(String),
      },
    })
    const result = committed.result as { transferId: string; transferNo: string }

    // The shared records: the transfer with its line, both balances and the two movements.
    const transfer = await database.query<{
      transfer_no: string; from_warehouse_id: string; to_warehouse_id: string; from_branch_id: string; to_branch_id: string
    }>(`SELECT transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id
          FROM stock_transfers WHERE tenant_id = $1 AND id = $2`, [fixture.tenantId, result.transferId])
    expect(transfer.rows[0]).toEqual({
      transfer_no: result.transferNo, from_warehouse_id: fixture.mainStoreId, to_warehouse_id: fixture.backroomId,
      from_branch_id: fixture.mainBranchId, to_branch_id: fixture.mainBranchId,
    })
    const lines = await database.query<{ item_id: string; quantity: string }>(
      'SELECT item_id, quantity::text AS quantity FROM stock_transfer_items WHERE tenant_id = $1 AND transfer_id = $2',
      [fixture.tenantId, result.transferId])
    expect(lines.rows).toEqual([{ item_id: fixture.teaId, quantity: '5.000' }])
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.teaId)).toBe('7.000')
    expect(await stockOf(fixture.tenantId, fixture.backroomId, fixture.teaId)).toBe('7.000')
    const movements = await database.query<{ warehouse_id: string; type: string; quantity: string; branch_id: string }>(
      `SELECT warehouse_id, type::text AS type, quantity::text AS quantity, branch_id
         FROM stock_movements WHERE tenant_id = $1 ORDER BY type::text, warehouse_id`,
      [fixture.tenantId])
    expect(movements.rows).toEqual([
      { warehouse_id: fixture.backroomId, type: 'in', quantity: '5.000', branch_id: fixture.mainBranchId },
      { warehouse_id: fixture.mainStoreId, type: 'out', quantity: '5.000', branch_id: fixture.mainBranchId },
    ])

    // Replaying the confirmation moves nothing again.
    const replay = await ok<OperationEnvelope>(await action(ownerToken, 'stockTransfer', { ...input, reviewedRevision: 1 }))
    expect(replay).toEqual(committed)
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.teaId)).toBe('7.000')
    expect(await stockOf(fixture.tenantId, fixture.backroomId, fixture.teaId)).toBe('7.000')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_transfers WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(1)
    expect(await movementCount(fixture.tenantId)).toBe(2)

    // More than the available stock is refused at the reservation.
    await expectError(await action(ownerToken, 'stockTransfer', {
      operationId: randomUUID(), fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.backroomId,
      itemId: fixture.teaId, quantity: 8,
    }), 409, 'INSUFFICIENT_STOCK')

    // The source shrinks between reservation and confirmation: INSUFFICIENT_STOCK and no transfer.
    const shrinkingId = randomUUID()
    const shrinking = { operationId: shrinkingId, fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.backroomId, itemId: fixture.teaId, quantity: 6 }
    expect((await ok<OperationEnvelope>(await action(ownerToken, 'stockTransfer', shrinking))).terms)
      .toMatchObject({ availableQuantity: 7 })
    await database.query(
      `UPDATE warehouse_stock SET current_stock = '3.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [fixture.tenantId, fixture.mainStoreId, fixture.teaId])
    await expectError(await action(ownerToken, 'stockTransfer', { ...shrinking, reviewedRevision: 1 }), 409, 'INSUFFICIENT_STOCK')
    expect(await stockOf(fixture.tenantId, fixture.mainStoreId, fixture.teaId)).toBe('3.000')
    expect(await stockOf(fixture.tenantId, fixture.backroomId, fixture.teaId)).toBe('7.000')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_transfers WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(1)
    expect(await movementCount(fixture.tenantId)).toBe(2)

    // Malformed transfers and roles without manageInventory.
    await expectError(await action(ownerToken, 'stockTransfer', {
      operationId: randomUUID(), fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.mainStoreId,
      itemId: fixture.teaId, quantity: 1,
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'stockTransfer', {
      operationId: randomUUID(), fromWarehouseId: fixture.mainStoreId, toWarehouseId: fixture.backroomId,
      itemId: fixture.teaId, quantity: 0,
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(waiterToken, 'stockAdjust', {
      operationId: randomUUID(), warehouseId: fixture.mainStoreId, itemId: fixture.teaId, newQuantity: 1,
    }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'stockCount', {
      operationId: randomUUID(), warehouseId: fixture.mainStoreId, itemId: fixture.teaId, countedQuantity: 1,
    }), 403, 'FORBIDDEN')
  })
})

describe('037-F T037 customers, statements and collection', () => {
  it('creates and edits customers with the expected timestamp and refuses credit-limit or blocking fields', async () => {
    const fixture = await seedManagementTenant()
    const cashierToken = await signIn(fixture, fixture.cashier, false)
    const stockToken = await signIn(fixture, fixture.stockManager, false)
    const ownerToken = await signIn(fixture, fixture.owner, true)

    const created = await ok<{ customerId: string; name: string; phone: string; balance: string; advances: string; updatedAt: string }>(
      await action(cashierToken, 'customerCreate', { name: 'Adel Karim', phone: '55500033' }))
    expect(created).toMatchObject({ name: 'Adel Karim', phone: '55500033', balance: '0.000', advances: '0.000' })
    expect((await database.query<{ name: string; phone: string }>(
      'SELECT name, phone FROM customers WHERE id = $1', [created.customerId])).rows[0])
      .toEqual({ name: 'Adel Karim', phone: '55500033' })

    const state = await ok<StateView>(await action(ownerToken, 'state'))
    const noura = state.customers!.find((entry) => entry.customerId === fixture.nouraId)!
    const edited = await ok<{ customerId: string; name: string; phone: string; updatedAt: string }>(
      await action(cashierToken, 'customerUpdate', { customerId: fixture.nouraId, expectedUpdatedAt: noura.updatedAt, phone: '55500099' }))
    expect(edited).toMatchObject({ customerId: fixture.nouraId, name: 'Noura Al-Sabah', phone: '55500099' })
    expect(edited.updatedAt).not.toBe(noura.updatedAt)
    expect((await database.query<{ phone: string }>(
      'SELECT phone FROM customers WHERE id = $1', [fixture.nouraId])).rows[0].phone).toBe('55500099')

    // A stale timestamp, an empty edit and the excluded credit/blocking fields are refused.
    await expectError(await action(cashierToken, 'customerUpdate', {
      customerId: fixture.nouraId, expectedUpdatedAt: noura.updatedAt, name: 'Stale Name',
    }), 409, 'CUSTOMER_CHANGED')
    await expectError(await action(cashierToken, 'customerUpdate', {
      customerId: fixture.nouraId, expectedUpdatedAt: edited.updatedAt,
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(cashierToken, 'customerUpdate', {
      customerId: fixture.nouraId, expectedUpdatedAt: edited.updatedAt, creditLimit: '100.000',
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(cashierToken, 'customerUpdate', {
      customerId: fixture.nouraId, expectedUpdatedAt: edited.updatedAt, blocked: true,
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(cashierToken, 'customerUpdate', {
      customerId: randomUUID(), expectedUpdatedAt: edited.updatedAt, name: 'Ghost',
    }), 404, 'NOT_FOUND')
    await expectError(await action(stockToken, 'customerCreate', { name: 'Adel Karim' }), 403, 'FORBIDDEN')

    const row = await database.query<{ name: string; phone: string; credit_limit: string | null; block_status: string }>(
      'SELECT name, phone, credit_limit::text AS credit_limit, block_status FROM customers WHERE id = $1', [fixture.nouraId])
    expect(row.rows[0]).toEqual({ name: 'Noura Al-Sabah', phone: '55500099', credit_limit: null, block_status: 'active' })
  })

  it('projects a branch-filtered statement: rows, balance and advances cover the caller scope only', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const managerToken = await signIn(fixture, fixture.manager, false)
    const stockToken = await signIn(fixture, fixture.stockManager, false)

    const ownerView = await ok<{
      customerId: string; customerName: string; phone: string; balance: string; advances: string
      rows: Array<Record<string, unknown>>
    }>(await action(ownerToken, 'statement', { customerId: fixture.nouraId }))
    expect(ownerView).toEqual({
      customerId: fixture.nouraId, customerName: 'Noura Al-Sabah', phone: '55500011',
      balance: '8.000', advances: '0.000',
      rows: [
        {
          invoiceId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001', date: MAIN_DAY,
          branchId: fixture.mainBranchId, branchName: 'Main Branch',
          total: '5.000', paid: '2.000', due: '3.000',
        },
        {
          invoiceId: fixture.marinaNouraSaleId, invoiceNo: 'INV-0002', date: MAIN_DAY,
          branchId: fixture.marinaBranchId, branchName: 'Marina Branch',
          total: '7.500', paid: '2.500', due: '5.000',
        },
      ],
    })

    // The branch-limited manager sees one branch's rows and sums only.
    const managerView = await ok<{
      balance: string; advances: string; rows: Array<Record<string, unknown>>
    }>(await action(managerToken, 'statement', { customerId: fixture.nouraId }))
    expect(managerView).toEqual({
      customerId: fixture.nouraId, customerName: 'Noura Al-Sabah', phone: '55500011',
      balance: '3.000', advances: '0.000',
      rows: [{
        invoiceId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001', date: MAIN_DAY,
        branchId: fixture.mainBranchId, branchName: 'Main Branch',
        total: '5.000', paid: '2.000', due: '3.000',
      }],
    })

    // The direct GET /api/mobile/customers/[id]/statement endpoint answers the
    // same scoped projection for the branch-limited member and the owner, and
    // the same refusals for a missing permission and an unknown customer.
    expect(await ok(await getStatement(managerToken, fixture.nouraId))).toEqual(managerView)
    expect(await ok(await getStatement(ownerToken, fixture.nouraId))).toEqual(ownerView)
    await expectError(await getStatement(stockToken, fixture.nouraId), 403, 'FORBIDDEN')
    await expectError(await getStatement(ownerToken, randomUUID()), 404, 'NOT_FOUND')

    await expectError(await action(ownerToken, 'statement', { customerId: randomUUID() }), 404, 'NOT_FOUND')
    await expectError(await action(stockToken, 'statement', { customerId: fixture.nouraId }), 403, 'FORBIDDEN')
  })

  it('collects a debt once: applies the due, sends the excess to Customer Advances and replays the one receipt', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const canonicalShiftId = await seedOpenShift({
      tenantId: fixture.tenantId, branchId: fixture.mainBranchId, warehouseId: fixture.mainStoreId,
      userId: fixture.owner.userId, name: 'Owner Register',
    })

    const operationId = randomUUID()
    const input = {
      operationId, customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '5.000', method: 'cash',
    }
    const reserved = await ok<OperationEnvelope>(await action(ownerToken, 'collect', input))
    expect(reserved).toEqual({
      operationId, state: 'reserved', revision: 1,
      terms: {
        customerId: fixture.nouraId, customerName: 'Noura Al-Sabah',
        invoiceId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001',
        remaining: '3.000', amount: '5.000', method: 'cash', toAdvances: '2.000',
      },
    })

    const committed = await ok<OperationEnvelope>(await action(ownerToken, 'collect', { ...input, reviewedRevision: 1 }))
    expect(committed).toMatchObject({
      operationId, state: 'committed', revision: 1,
      result: {
        customerId: fixture.nouraId, customerName: 'Noura Al-Sabah',
        invoiceId: fixture.mainNouraSaleId, invoiceNo: 'INV-0001', branchId: fixture.mainBranchId,
        amount: '5.000', appliedAmount: '3.000', advancesAmount: '2.000', method: 'cash',
        receiptId: expect.any(String), receiptNo: expect.any(String), collectedAt: expect.any(String),
      },
    })
    const receipt = committed.result as unknown as ReceiptView
    expect(receipt.receiptNo.length).toBeGreaterThan(0)

    // The shared records: one new payment row with the applied part, the
    // invoice settled, the excess as the customer's advance (store credit).
    // Ordered by amount so the seeded rows and the collection row sort
    // deterministically whatever their statement timestamps.
    const payments = await database.query<{ amount: string; applied_amount: string; method: string; branch_id: string; pos_opening_entry_id: string | null }>(
      `SELECT amount::text AS amount, applied_amount::text AS applied_amount, method::text AS method, branch_id,
              pos_opening_entry_id
         FROM payments WHERE tenant_id = $1 AND sale_id = $2 ORDER BY amount, id`,
      [fixture.tenantId, fixture.mainNouraSaleId])
    expect(payments.rows).toEqual([
      { amount: '1.000', applied_amount: '1.000', method: 'cash', branch_id: fixture.mainBranchId, pos_opening_entry_id: null },
      { amount: '1.000', applied_amount: '1.000', method: 'cash', branch_id: fixture.mainBranchId, pos_opening_entry_id: null },
      { amount: '5.000', applied_amount: '3.000', method: 'cash', branch_id: fixture.mainBranchId, pos_opening_entry_id: canonicalShiftId },
    ])
    const sale = await database.query<{ paid_amount: string; status: string; total: string }>(
      'SELECT paid_amount::text AS paid_amount, status::text AS status, total::text AS total FROM sales WHERE id = $1',
      [fixture.mainNouraSaleId])
    expect(sale.rows[0]).toEqual({ paid_amount: '5.000', status: 'completed', total: '5.000' })
    const customer = await database.query<{ balance: string }>(
      'SELECT balance::text AS balance FROM customers WHERE id = $1', [fixture.nouraId])
    expect(customer.rows[0].balance).toBe('2.000')
    const advances = await database.query<{ type: string; amount: string; balance_after: string; reference_type: string; reference_id: string }>(
      `SELECT type, amount::text AS amount, balance_after::text AS balance_after, reference_type, reference_id
         FROM customer_credit_transactions WHERE tenant_id = $1 AND customer_id = $2`,
      [fixture.tenantId, fixture.nouraId])
    expect(advances.rows).toEqual([{
      type: 'overpayment', amount: '2.000', balance_after: '2.000', reference_type: 'sale', reference_id: fixture.mainNouraSaleId,
    }])

    // The receivable was reduced only by the due: the excess never over-reduces it.
    const statement = await ok<{ balance: string; advances: string; rows: Array<{ invoiceNo: string; due: string }> }>(
      await action(ownerToken, 'statement', { customerId: fixture.nouraId }))
    expect(statement).toMatchObject({ balance: '5.000', advances: '2.000' })
    expect(statement.rows.find((row) => row.invoiceNo === 'INV-0001')).toMatchObject({ due: '0.000' })
    expect(statement.rows.find((row) => row.invoiceNo === 'INV-0002')).toMatchObject({ due: '5.000' })

    // The repeat of the committed confirmation answers the same single receipt.
    const replay = await ok<OperationEnvelope>(await action(ownerToken, 'collect', { ...input, reviewedRevision: 1 }))
    expect(replay).toEqual(committed)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.mainNouraSaleId])).rows[0].count).toBe(3)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM customer_credit_transactions WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(1)

    // The authoritative outcome is read-only and answers the same receipt.
    const outcome = await ok<Record<string, unknown>>(await action(ownerToken, 'outcome', { operationId }))
    expect(outcome).toMatchObject({ operationId, kind: 'collect', state: 'committed', revision: 1, result: committed.result })
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.mainNouraSaleId])).rows[0].count).toBe(3)
  })

  it('refuses a collection whose due moved since the reservation and every out-of-scope or malformed collection', async () => {
    const fixture = await seedManagementTenant()
    const managerToken = await signIn(fixture, fixture.manager, false)
    const ownerToken = await signIn(fixture, fixture.owner, true)
    const stockToken = await signIn(fixture, fixture.stockManager, false)

    // The manager reserved 3.000 on INV-0001; another receipt of 1.000 lands first.
    const operationId = randomUUID()
    const input = {
      operationId, customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '3.000', method: 'knet',
    }
    const reserved = await ok<OperationEnvelope>(await action(managerToken, 'collect', input))
    expect(reserved.terms).toMatchObject({ remaining: '3.000', amount: '3.000', toAdvances: '0.000', method: 'knet' })
    await database.query(
      `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, received_by, created_at)
       VALUES ($1, $2, $3, '1.000', '1.000', 'cash', $4, now())`,
      [fixture.tenantId, fixture.mainNouraSaleId, fixture.mainBranchId, fixture.owner.userId])
    await database.query(
      `UPDATE sales SET paid_amount = '3.000' WHERE id = $1`, [fixture.mainNouraSaleId])

    await expectError(await action(managerToken, 'collect', { ...input, reviewedRevision: 1 }), 409, 'COLLECTION_CHANGED')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.mainNouraSaleId])).rows[0].count).toBe(3)
    expect((await database.query<{ balance: string }>(
      'SELECT balance::text AS balance FROM customers WHERE id = $1', [fixture.nouraId])).rows[0].balance).toBe('0.000')

    // An invoice of another branch, of another customer, fully paid, and a
    // malformed method or amount are refused before any write.
    await expectError(await action(managerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.marinaNouraSaleId, amount: '1.000', method: 'knet',
    }), 404, 'NOT_FOUND')
    await expectError(await action(ownerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.hamadId, invoiceId: fixture.mainNouraSaleId, amount: '1.000', method: 'knet',
    }), 404, 'NOT_FOUND')
    await expectError(await action(ownerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.hamadId, invoiceId: fixture.mainHamadSaleId, amount: '1.000', method: 'knet',
    }), 409, 'COLLECTION_CHANGED')
    await expectError(await action(ownerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '1.000', method: 'credit',
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(ownerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '0.000', method: 'knet',
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(stockToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '1.000', method: 'knet',
    }), 403, 'FORBIDDEN')

    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.mainNouraSaleId])).rows[0].count).toBe(3)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM customer_credit_transactions WHERE tenant_id = $1', [fixture.tenantId])).rows[0].count).toBe(0)
  })

  it('refuses a cash collection without an open drawer and attributes the open demo drawer once on replay', async () => {
    const fixture = await seedManagementTenant()
    const ownerToken = await signIn(fixture, fixture.owner, true)

    // FR-011: no open shift anywhere — a cash collection is refused before any
    // write, while a non-cash receipt touches no drawer and succeeds.
    const cashInput = {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '1.000', method: 'cash',
    }
    await expectError(await action(ownerToken, 'collect', cashInput), 409, 'SHIFT_NOT_OPEN')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payments WHERE tenant_id = $1 AND sale_id = $2',
      [fixture.tenantId, fixture.mainNouraSaleId])).rows[0].count).toBe(2)

    const knet = await ok<OperationEnvelope>(await action(ownerToken, 'collect', {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '1.000', method: 'knet',
    }))
    expect(knet).toMatchObject({ state: 'reserved', terms: { method: 'knet', remaining: '3.000' } })
    const knetCommitted = await ok<OperationEnvelope>(await action(ownerToken, 'collect', {
      operationId: knet.operationId, customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId,
      amount: '1.000', method: 'knet', reviewedRevision: 1,
    }))
    expect(knetCommitted).toMatchObject({ state: 'committed', result: { amount: '1.000', appliedAmount: '1.000' } })

    // An open demo drawer and an open canonical shift both exist: the demo
    // drawer is preferred and only its expected cash is raised, by the full
    // amount, once — the canonical shift is not linked to the payment row.
    const demoShiftId = await seedDemoOpenShift({
      tenantId: fixture.tenantId, branchId: fixture.mainBranchId, userId: fixture.owner.userId,
      openingCash: '10.000', expectedCash: '20.000',
    })
    const canonicalShiftId = await seedOpenShift({
      tenantId: fixture.tenantId, branchId: fixture.mainBranchId, warehouseId: fixture.mainStoreId,
      userId: fixture.owner.userId, name: 'Owner Register',
    })
    const demoInput = {
      operationId: randomUUID(), customerId: fixture.nouraId, invoiceId: fixture.mainNouraSaleId, amount: '2.000', method: 'cash',
    }
    const reserved = await ok<OperationEnvelope>(await action(ownerToken, 'collect', demoInput))
    expect(reserved).toMatchObject({ state: 'reserved', terms: { remaining: '2.000', amount: '2.000', method: 'cash' } })
    const committed = await ok<OperationEnvelope>(await action(ownerToken, 'collect', { ...demoInput, reviewedRevision: 1 }))
    expect(committed).toMatchObject({
      operationId: demoInput.operationId, state: 'committed',
      result: { amount: '2.000', appliedAmount: '2.000', advancesAmount: '0.000', method: 'cash' },
    })
    expect(await demoExpectedCash(fixture.tenantId, demoShiftId)).toBe('22.000')

    // Replaying the committed confirmation raises nothing again.
    const replay = await ok<OperationEnvelope>(await action(ownerToken, 'collect', { ...demoInput, reviewedRevision: 1 }))
    expect(replay).toEqual(committed)
    expect(await demoExpectedCash(fixture.tenantId, demoShiftId)).toBe('22.000')

    const payment = await database.query<{ pos_opening_entry_id: string | null; amount: string }>(
      `SELECT pos_opening_entry_id, amount::text AS amount FROM payments
        WHERE tenant_id = $1 AND sale_id = $2 AND method = 'cash' ORDER BY sort_order DESC, id LIMIT 1`,
      [fixture.tenantId, fixture.mainNouraSaleId])
    expect(payment.rows[0]).toEqual({ pos_opening_entry_id: null, amount: '2.000' })
    expect(canonicalShiftId).not.toBe(demoShiftId)
  })
})
