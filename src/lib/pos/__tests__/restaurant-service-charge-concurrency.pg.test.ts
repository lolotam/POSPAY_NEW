/** @jest-environment node */

// T070: real race tests for the shared locked service-charge transition.
//
// The offline replay dispatches `service.remove` through the same
// `removeServiceCharge` transition as the online route
// (`src/lib/pos/restaurant-service-removal.ts`), so racing the online route
// reproduces the replay's critical section: one lock order, one accepted
// transition, one successful activity. The transport-level offline conflict
// matrix (command identity, predecessor chains, dependent payments) is covered
// by the offline PGlite suites (T080–T082) and is not duplicated here.
//
// These tests need a local throwaway PostgreSQL (TEST_PG_URL) because PGlite
// cannot establish or observe the lock races. They are skipped without it.

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '@/app/api/restaurant-orders/route'
import { PUT as updateOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as allocate } from '@/app/api/restaurant-orders/[id]/split/route'
import { POST as removeServiceChargeRoute } from '@/app/api/restaurant-orders/[id]/service-charge/remove/route'
import { POST as protectAttemptRoute } from '@/app/api/pos/payment-attempts/route'
import { POST as createSale } from '@/app/api/sales/route'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'
import { localhostUrl } from '@/lib/db/test-support/offline-bootstrap'

let fixture: Awaited<ReturnType<typeof seedRestaurantFixture>>

let mockPool: Pool

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          return values === undefined ? client.query(query) : client.query(query, values)
        },
      }
    },
  }),
}))

jest.mock('@/lib/auth', () => {
  // Loading resolve-user eagerly re-enters this factory through db/with-auth-tenant.
  // Let Jest register the shared authWithCompany mock before loading the resolvers.
  const loadResolvers = () =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    get resolveUserId() { return loadResolvers().resolveUserId },
    get resolveUserIdRequired() { return loadResolvers().resolveUserIdRequired },
  }
})
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

const SUITE_PATH = 'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const testPgUrl = supervisedMode ? undefined : process.env.TEST_PG_URL
const describeIf = supervisedMode || testPgUrl ? describe : describe.skip

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  // Apply the journaled SQL as written. Breakpoints allow enum changes to
  // commit before later statements use the new values.
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query(statement)
      } catch (error) {
        throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
          cause: error,
        })
      }
    }
  }
}

interface BillJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  total: string
  serviceBase: string
  serviceAmount: string
  serviceRateBps: number
  servicePolicyRevision: number
  items: { id: string; itemId: string; itemName: string; quantity: number; unitPrice: string }[]
}

describeIf('Service charge removal races (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let databaseName: string | undefined

  beforeAll(async () => {
    if (supervisedMode) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 6,
        statementTimeoutMs: 20_000,
      })
      databaseName = supervisedPoolHandle.databaseName
      mockPool = supervisedPoolHandle.pool as unknown as Pool
    } else {
      const url = localhostUrl(testPgUrl!)
      adminPool = new Pool({ connectionString: url.toString() })
      const name = 'qa_service_charge_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name

      url.pathname = '/' + name
      mockPool = new Pool({ connectionString: url.toString(), max: 6, statement_timeout: 20_000 })
    }
    await applyMigrations(mockPool)
    fixture = await seedRestaurantFixture(mockPool)
    const { a, a1 } = fixture
    ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { id: fixture.cashier, tenantId: a.tenantId,
      tenantSlug: 'kitchen-a', role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' } })
    await mockPool.query(
      `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
        service_charge_revision=1, service_charge_updated_at=now() where id=$1`,
      [a.tenantId],
    )
    await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2',
      [a.tenantId, a1.line.itemId])
    await mockPool.query(
      'insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values ($1,$2,$3,50)',
      [a.tenantId, a1.warehouseId, a1.line.itemId],
    )
  }, 120_000)

  afterAll(async () => {
    try {
      if (supervisedPoolHandle) {
        await supervisedPoolHandle.end()
      } else {
        await mockPool?.end()
      }
      await runSuiteLocalAdminHook(process.env, 'drop_database', async () => {
        if (databaseName && adminPool) await adminPool.query('DROP DATABASE "' + databaseName + '"')
      })
    } finally {
      await adminPool?.end()
    }
  })

  function api(path: string, method: string, body: object, key = randomUUID()) {
    return new NextRequest('http://localhost/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    })
  }

  async function chargedBill(quantity = 8): Promise<BillJson> {
    const { a, a1, openings } = fixture
    const tableId = randomUUID()
    await mockPool.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
      [tableId, a.tenantId, tableId])
    const response = await createOrder(api('restaurant-orders', 'POST', {
      tableId,
      orderType: 'dine_in',
      posOpeningEntryId: openings[0].id,
      items: [{
        itemId: a1.line.itemId, itemName: 'Hummus', quantity, unitPrice: '1.250',
        notes: null, modifiers: [],
      }],
    }))
    expect(response.status).toBe(200)
    return await response.json() as BillJson
  }

  function remove(orderId: string, expectedUpdatedAt: string, reason = 'Guest complaint', key = randomUUID()) {
    return removeServiceChargeRoute(
      api('restaurant-orders/' + orderId + '/service-charge/remove', 'POST',
        { expectedUpdatedAt, reason }, key),
      { params: Promise.resolve({ id: orderId }) },
    )
  }

  // POS can issue the open bill in one transaction while removal is still eligible.
  function settleAtPos(bill: BillJson) {
    const [line] = bill.items
    return createSale(api('sales', 'POST', {
      restaurantOrderId: bill.id, orderType: 'dine_in', expectedUpdatedAt: bill.updatedAt,
      posOpeningEntryId: fixture.openings[0].id, warehouseId: fixture.a1.warehouseId,
      cartItems: [{
        restaurantOrderItemId: line.id, itemId: line.itemId, name: line.itemName,
        quantity: line.quantity, unitPrice: line.unitPrice, total: bill.subtotal, modifiers: [],
      }],
      subtotal: bill.subtotal, total: bill.total,
      serviceAmount: bill.serviceAmount, serviceBase: bill.serviceBase,
      serviceRateBps: bill.serviceRateBps, servicePolicyRevision: String(bill.servicePolicyRevision),
      payments: [{ method: 'cash', amount: bill.total }],
    }))
  }

  async function settleThroughOrders(bill: BillJson) {
    const url = 'restaurant-orders/' + bill.id
    const params = Promise.resolve({ id: bill.id })
    const close = await updateOrder(api(url, 'PUT', {
      status: 'closed', expectedUpdatedAt: bill.updatedAt,
    }), { params })
    expect(close.status).toBe(200)
    const { updatedAt } = await close.json()
    return updateOrder(api(url, 'PUT', {
      status: 'completed', expectedUpdatedAt: updatedAt, payments: [{ method: 'cash', amount: bill.total }],
    }), { params })
  }

  function editTip(orderId: string, expectedUpdatedAt: string) {
    return updateOrder(api('restaurant-orders/' + orderId, 'PUT', {
      tipAmount: '1.000', expectedUpdatedAt,
    }), { params: Promise.resolve({ id: orderId }) })
  }

  async function prepareSplit(bill: BillJson, partCount = 2) {
    const draft = { mode: 'equal', partCount }
    const preview = await allocate(api('restaurant-orders/' + bill.id + '/split', 'POST',
      { ...draft, action: 'preview', expectedUpdatedAt: bill.updatedAt }),
      { params: Promise.resolve({ id: bill.id }) })
    expect(preview.status).toBe(200)
    const { previewDigest } = await preview.json()
    return () => allocate(api('restaurant-orders/' + bill.id + '/split', 'POST',
      { ...draft, action: 'confirm', expectedUpdatedAt: bill.updatedAt, previewDigest }),
      { params: Promise.resolve({ id: bill.id }) })
  }

  function protectAttempt(bill: BillJson) {
    return protectAttemptRoute(api('pos/payment-attempts', 'POST', {
      action: 'protect_payment', operation: 'pos_sale', attemptKey: randomUUID(),
      posOpeningEntryId: fixture.openings[0].id, currency: 'KWD', total: bill.total,
      payments: [{ method: 'card', amount: bill.total, terminalId: 'PG-RACE', businessDate: '2026-12-19' }],
      restaurantOrderId: bill.id, restaurantOrderVersion: bill.updatedAt,
      serviceAmount: bill.serviceAmount, serviceBase: bill.serviceBase,
      serviceRateBps: bill.serviceRateBps, servicePolicyRevision: String(bill.servicePolicyRevision),
    }))
  }

  /**
   * Holds the cash identity plus the optional bill and invoice rows, releases
   * both contenders behind them and waits until both are provably in flight.
   * The lock order matches the application's (opening, bill, invoice), so the
   * gate cannot deadlock the contenders it releases.
   */
  async function simultaneous(
    start: () => Promise<Response>,
    compete: () => Promise<Response>,
    locks: { orderId?: string; saleId?: string } = {},
  ) {
    const gate = await mockPool.connect()
    try {
      await gate.query('begin')
      await gate.query('select id from pos_opening_entries where id=$1 for update', [fixture.openings[0].id])
      if (locks.orderId) {
        await gate.query('select id from restaurant_orders where id=$1 for update', [locks.orderId])
      }
      if (locks.saleId) {
        await gate.query('select id from sales where id=$1 for update', [locks.saleId])
      }
      const both = Promise.all([start(), compete()])
      const deadline = Date.now() + 10_000
      let waiting = 0
      while (waiting < 2 && Date.now() < deadline) {
        // The gate's pg_stat_activity snapshot can miss newly connected contenders.
        // Follow live waits, including a second backend queued behind the first.
        const { rows } = await gate.query<{ n: number }>(`
          with recursive waits as (
            select pid, pg_blocking_pids(pid) as blockers from pg_locks where not granted
          ), blocked(pid) as (
            select pg_backend_pid()
            union
            select w.pid from waits w join blocked b on b.pid = any(w.blockers)
          )
          select count(*)::int as n from blocked where pid <> pg_backend_pid()
        `)
        waiting = rows[0].n
      }
      await gate.query('commit')
      const responses = await both
      expect(waiting).toBeGreaterThanOrEqual(2)
      return responses
    } finally {
      await gate.query('rollback')
      gate.release()
    }
  }

  async function serviceRow(orderId: string) {
    const { rows } = await mockPool.query<{
      service_amount: string | null
      service_removed_amount: string | null
      service_removal_id: string | null
      total: string
    }>('select service_amount, service_removed_amount, service_removal_id, total from restaurant_orders where id=$1',
      [orderId])
    return rows[0]
  }

  async function removalActivities(orderId: string) {
    const { rows } = await mockPool.query(
      `select id from activity_logs where tenant_id=$1 and entity_id=$2
        and metadata->>'event'='service_charge_removed'`,
      [fixture.a.tenantId, orderId],
    )
    return rows
  }

  it('a removal versus removal race commits one transition and one successful activity', async () => {
    const bill = await chargedBill()
    const [first, second] = await simultaneous(
      () => remove(bill.id, bill.updatedAt),
      () => remove(bill.id, bill.updatedAt),
      { orderId: bill.id },
    )
    const outcomes = [first, second]
    expect(outcomes.map((response) => response.status).sort()).toEqual([200, 409])
    const loser = outcomes.find((response) => response.status !== 200)!
    expect(await loser.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expect(await removalActivities(bill.id)).toHaveLength(1)
    expect(await serviceRow(bill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000', total: '10.000',
    })
  }, 60_000)

  it('removal and settlement are exclusive on the locked bill', async () => {
    const bill = await chargedBill()
    const [removal, settlement] = await simultaneous(
      () => remove(bill.id, bill.updatedAt),
      () => settleAtPos(bill),
      { orderId: bill.id },
    )
    expect([removal.status, settlement.status].sort()).toEqual([200, 409])
    const sales = await mockPool.query(
      'select id from sales where tenant_id=$1 and restaurant_order_id=$2', [fixture.a.tenantId, bill.id],
    )
    const state = await serviceRow(bill.id)
    if (settlement.status === 200) {
      // The invoice won: the removal arrives after collection started.
      expect(await removal.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
      expect(sales.rowCount).toBe(1)
      expect(state.service_removal_id).toBeNull()
      expect(state.service_amount).toBe('1.000')
      expect(await removalActivities(bill.id)).toHaveLength(0)
    } else {
      // The removal won: settlement arrives with a stale version.
      expect(await settlement.json()).toMatchObject({ code: 'CONFLICT' })
      expect(sales.rowCount).toBe(0)
      expect(state).toMatchObject({ service_amount: '0.000', service_removed_amount: '1.000' })
      expect(await removalActivities(bill.id)).toHaveLength(1)
    }
  }, 60_000)

  it('removal and split confirmation are exclusive on the locked bill', async () => {
    const bill = await chargedBill()
    const confirmSplit = await prepareSplit(bill)
    const [removal, confirmation] = await simultaneous(
      () => remove(bill.id, bill.updatedAt),
      confirmSplit,
      { orderId: bill.id },
    )
    expect([removal.status, confirmation.status].sort()).toEqual([200, 409])
    const parts = await mockPool.query(
      'select id from restaurant_bill_parts where tenant_id=$1 and order_id=$2',
      [fixture.a.tenantId, bill.id],
    )
    const state = await serviceRow(bill.id)
    if (confirmation.status === 200) {
      expect(parts.rowCount).toBe(2)
      expect(removal.status).toBe(409)
      expect(await removal.json()).toMatchObject({ code: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
      expect(state.service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toHaveLength(0)
    } else {
      expect(parts.rowCount).toBe(0)
      expect(state).toMatchObject({ service_amount: '0.000', service_removed_amount: '1.000' })
      expect(await removalActivities(bill.id)).toHaveLength(1)
    }
  }, 60_000)

  it('payment protection and removal cannot both win on the same bill', async () => {
    const bill = await chargedBill()
    const [removal, protection] = await simultaneous(
      () => remove(bill.id, bill.updatedAt),
      () => protectAttempt(bill),
      { orderId: bill.id },
    )
    expect([removal.status, protection.status].sort()).toEqual([200, 409])
    const attempts = await mockPool.query(
      'select state from pos_payment_attempts where tenant_id=$1 and restaurant_order_id=$2',
      [fixture.a.tenantId, bill.id],
    )
    const state = await serviceRow(bill.id)
    if (protection.status === 200) {
      // A protected payment blocks the removal before any mutation.
      expect(attempts.rowCount).toBe(1)
      expect(removal.status).toBe(409)
      expect(await removal.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })
      expect(state.service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toHaveLength(0)
    } else {
      // The removal committed: the later protection sees a changed version.
      expect(await protection.json()).toMatchObject({ code: 'POS_ATTEMPT_TERMS' })
      expect(attempts.rowCount).toBe(0)
      expect(state).toMatchObject({ service_amount: '0.000', service_removed_amount: '1.000' })
      expect(await removalActivities(bill.id)).toHaveLength(1)
    }
  }, 60_000)

  it('an independent bill edit defeats the removal replay that still expects the old version', async () => {
    // The offline replay dispatches the same locked transition as this route;
    // an intervening authoritative edit therefore rejects a stale replay with
    // CONFLICT instead of rebasing it onto the newer bill.
    const bill = await chargedBill()
    const [removal, tip] = await simultaneous(
      () => remove(bill.id, bill.updatedAt),
      () => editTip(bill.id, bill.updatedAt),
      { orderId: bill.id },
    )
    if (removal.status === 200) {
      // The replay won: the still-stale edit is refused, and a fresh edit on
      // the new version keeps the accepted zero service (D3).
      expect(tip.status).toBe(409)
      expect(await tip.json()).toMatchObject({ code: 'CONFLICT' })
      const { updatedAt } = await removal.json()
      const followUp = await editTip(bill.id, updatedAt)
      expect(followUp.status).toBe(200)
      expect(await serviceRow(bill.id)).toMatchObject({
        service_amount: '0.000', service_removed_amount: '1.000', total: '11.000',
      })
      expect(await removalActivities(bill.id)).toHaveLength(1)
    } else {
      // The independent edit won: the replay arrives stale and is refused.
      expect(tip.status).toBe(200)
      expect(removal.status).toBe(409)
      expect(await removal.json()).toMatchObject({ code: 'CONFLICT' })
      expect((await serviceRow(bill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toHaveLength(0)
    }
  }, 60_000)

  it.each([
    { sold: 8, service: '1.000', refusal: 'SALE_FULLY_RETURNED' },
    { sold: 12, service: '1.500', refusal: 'RETURN_ITEM_OVER_QUANTITY' },
  ])('concurrent returns cannot exceed the merchandise or the service entitlement (8 of $sold)', async ({ sold, service, refusal }) => {
    const { a, a1 } = fixture
    const bill = await chargedBill(sold)
    const settlement = await settleThroughOrders(bill)
    expect(settlement.status).toBe(200)
    const invoiceRow = (await mockPool.query<{ id: string }>(
      'select id from sales where tenant_id=$1 and restaurant_order_id=$2 and not is_return',
      [a.tenantId, bill.id],
    )).rows[0]
    expect(invoiceRow).toBeTruthy()
    const lines = (await mockPool.query<{ id: string; line_kind: string | null; total: string }>(
      'select id, line_kind, total from sale_items where tenant_id=$1 and sale_id=$2 order by line_kind nulls last',
      [a.tenantId, invoiceRow.id],
    )).rows
    // The settled invoice carries exactly one merchandise line and its service line.
    expect(lines.map((line) => line.line_kind).sort()).toEqual(['goods', 'service_charge'])
    const goodsLine = lines.find((line) => line.line_kind === 'goods')!
    const serviceLine = lines.find((line) => line.line_kind === 'service_charge')!
    expect(serviceLine.total).toBe(service)

    const refund = () => createSale(api('sales', 'POST', {
      isReturn: true, returnAgainst: invoiceRow.id,
      warehouseId: a1.warehouseId, posOpeningEntryId: fixture.openings[0].id,
      refundMethod: 'cash', refundAmount: '11.000', subtotal: '-11.000', total: '-11.000',
      cartItems: [{
        itemId: a1.line.itemId, name: 'Hummus', unitPrice: '1.250',
        originalSaleItemId: goodsLine.id, quantity: -8,
      }],
    }))
    const [firstReturn, secondReturn] = await simultaneous(refund, refund, { saleId: invoiceRow.id })
    expect([firstReturn.status, secondReturn.status].sort()).toEqual([200, 400])
    const loser = [firstReturn, secondReturn].find((response) => response.status !== 200)!
    expect(await loser.json()).toMatchObject({ code: refusal })

    const returns = (await mockPool.query<{ id: string; total: string; service_amount: string | null }>(
      'select id, total, service_amount from sales where tenant_id=$1 and return_against=$2',
      [a.tenantId, invoiceRow.id],
    )).rows
    expect(returns).toHaveLength(1)
    expect(returns[0]).toMatchObject({ total: '11.000', service_amount: '1.000' })
    const reversals = (await mockPool.query<{ total: string; original_sale_item_id: string | null }>(
      `select total, original_sale_item_id from sale_items
        where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
      [a.tenantId, returns[0].id],
    )).rows
    // The reversal is linked to the original invoice's stored service line exactly once.
    expect(reversals).toEqual([{ total: '-1.000', original_sale_item_id: serviceLine.id }])
    const refunds = await mockPool.query(
      'select amount, method from refunds where tenant_id=$1 and original_sale_id=$2',
      [a.tenantId, invoiceRow.id],
    )
    expect(refunds.rows).toEqual([{ amount: '11.000', method: 'cash' }])
  }, 60_000)
})
