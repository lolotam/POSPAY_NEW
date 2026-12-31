/** @jest-environment node */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient, type QueryConfig } from 'pg'
import type { CompanySession } from '@/lib/auth'
import { db } from '@/lib/db'
import * as s from '@/lib/db/schema'
import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { PUT as complete } from '@/app/api/restaurant-orders/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

type Identity = { pid: number; xid: string; role: string }
type Source = { tenantId: string; ingredient: string; w1: string; stockId: string }
type Probe = Source & {
  before?: Identity
  after?: Identity
  statement?: string
  row?: unknown[]
  onHeld?: () => Promise<void>
  rollback?: boolean
  pending?: { sale_id: string; amount: string; current_stock: string; movement: string }[]
  states: string[]
}
const mockProbe = new AsyncLocalStorage<Probe>()
let mockSession: CompanySession | null = null
let mockPool: Pool
let observer: Pool

async function identity(client: PoolClient): Promise<Identity> {
  return (await client.query<Identity>(`SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS xid,
    current_user AS role`)).rows[0]
}

function mockInstrument(client: PoolClient) {
  return {
    release: (error?: boolean | Error) => client.release(error),
    async query(query: string | QueryConfig, values?: unknown[]) {
      const p = mockProbe.getStore()
      const text = typeof query === 'string' ? query : query.text
      const params = values ?? (typeof query === 'string' ? [] : query.values ?? [])
      const sourceLock = p && !p.before && [p.tenantId, p.ingredient, p.w1].every(id => params.includes(id))
        && /^\s*select\b[\s\S]*?\bfrom\s+"?warehouse_stock"?\s+where\b[\s\S]*?\bfor\s+update\b/i.test(text)
      if (p && sourceLock) {
        p.statement = text
        p.before = await identity(client)
      }
      const result = await client.query(query, values).catch((error: { code?: string }) => {
        if (error.code) p?.states.push(error.code)
        throw error
      })
      if (p && sourceLock) {
        const row = result.rows[0]
        if (result.rowCount !== 1) throw new Error('BLOCKED: expected exactly one locked ingredient row')
        p.row = Array.isArray(row) ? row : [row.id, row.item_id, row.warehouse_id, row.current_stock, row.reserved_stock]
        if (p.row[0] !== p.stockId || p.row[1] !== p.ingredient || p.row[2] !== p.w1) {
          throw new Error('BLOCKED: locked row was not the original W1 ingredient')
        }
        p.after = await identity(client)
        await p.onHeld?.()
      }
      if (p?.rollback && p.after && /^\s*insert\s+into\s+"?refunds\b/i.test(text)) {
        p.pending = (await client.query(`SELECT r.sale_id, r.amount, w.current_stock, m.id AS movement
          FROM refunds r JOIN stock_movements m ON m.tenant_id=r.tenant_id AND m.reference_id=r.sale_id
          JOIN warehouse_stock w ON w.tenant_id=m.tenant_id AND w.item_id=m.item_id AND w.warehouse_id=m.warehouse_id
          WHERE r.tenant_id=$1 AND w.id=$2 AND m.type='in' AND m.quantity=0.005`, [p.tenantId, p.stockId])).rows
        throw new Error('EX2-RECIPE forced rollback after physical refund and W1 restoration')
      }
      return result
    },
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    connect: async () => mockInstrument(await mockPool.connect()),
    query: (query: string | QueryConfig, values?: unknown[]) => mockPool.query(query, values),
  }),
  closeSharedPool: async () => {},
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserIdRequired: jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired,
  resolveUserId: jest.requireActual('@/lib/auth/resolve-user').resolveUserId,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), broadcastAccountChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

async function observe(holder: Probe, waiter: Probe) {
  const h = holder.after
  if (!h) throw new Error('BLOCKED: no W1 lock barrier')
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const w = waiter.before
    if (w && waiter.statement) {
      // A savepoint can own the tuple under a sub-XID. Match the granted lock, not just backend_xid.
      const { rows } = await observer.query(`SELECT pg_backend_pid() AS observer, h.pid AS holder,
          h.backend_xid::text AS holder_top, a.pid AS waiter, a.backend_xid::text AS waiter_top,
          a.wait_event, pg_blocking_pids(a.pid) AS blockers, a.query AS waiting_statement,
          l.transactionid::text AS waiting_on, g.transactionid::text AS granted_to_holder,
          g.transactionid <> h.backend_xid AS subxid, l.mode AS requested, g.mode AS held,
          stock.id, stock.xmax::text AS tuple_xmax, stock.current_stock
        FROM pg_stat_activity h JOIN pg_stat_activity a ON a.datid=h.datid AND a.pid<>h.pid
        JOIN pg_locks l ON l.pid=a.pid AND l.locktype='transactionid' AND NOT l.granted
        JOIN pg_locks g ON g.pid=h.pid AND g.locktype=l.locktype AND g.granted AND g.transactionid=l.transactionid
        JOIN warehouse_stock stock ON stock.tenant_id=$6 AND stock.id=$7 AND stock.item_id=$8 AND stock.warehouse_id=$9
        WHERE h.datname=current_database() AND h.pid=$1 AND h.backend_xid::text=$2
          AND a.pid=$3 AND a.backend_xid::text=$4 AND a.query=$5
          AND a.wait_event_type='Lock' AND a.wait_event='transactionid' AND h.pid=ANY(pg_blocking_pids(a.pid))
          AND l.mode='ShareLock' AND g.mode='ExclusiveLock'`,
      [h.pid, h.xid, w.pid, w.xid, waiter.statement, holder.tenantId, holder.stockId, holder.ingredient, holder.w1])
      if (rows.length === 1) return rows[0]
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('BLOCKED: missing matching W1 transactionid wait and granted lock')
}

function gate() {
  let open!: () => void
  const ready = new Promise<void>(resolve => { open = resolve })
  return { ready, open }
}

async function race(source: Source, actor: CompanySession, send: () => Promise<Response>, rivalFirst: boolean, rollback: boolean) {
  const states: string[] = []
  const refund: Probe = { ...source, rollback, states }
  const rival: Probe = { ...source, states }
  const [first, second] = rivalFirst ? [rival, refund] : [refund, rival]
  const held = gate()
  const release = gate()
  first.onHeld = () => { held.open(); return release.ready }
  // The competing transaction takes only W1, not a public writer's earlier item or counter locks.
  const lockOnly = () => mockProbe.run(rival, () => withTenant(actor, async tx => {
    await tx.execute(sql`select id, item_id, warehouse_id, current_stock, reserved_stock from warehouse_stock
      where tenant_id=${source.tenantId} and item_id=${source.ingredient} and warehouse_id=${source.w1}
        and id=${source.stockId} for update`)
  }))
  const post = () => mockProbe.run(refund, send)
  let request: Promise<Response> | undefined
  let competitor: Promise<void> | undefined
  const start = (p: Probe) => {
    const work = p === rival ? (competitor = lockOnly()) : (request = post())
    work.catch(() => undefined)
    return work
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('BLOCKED: W1 race deadline exceeded')), 60_000)
  })
  try {
    const leader = start(first)
    await Promise.race([held.ready, timeout, leader.then(() => { throw new Error('BLOCKED: W1 leader ended before lock') })])
    start(second)
    const wait = await Promise.race([observe(first, second), timeout])
    release.open()
    const [response] = await Promise.race([Promise.all([request!, competitor!]), timeout])
    const { rows: [closed] } = await observer.query(`SELECT pg_xact_status($1::xid8) AS leader,
      pg_xact_status($2::xid8) AS follower, (SELECT count(*)::int FROM pg_stat_activity
        WHERE datname=current_database() AND pid IN ($3,$4) AND xact_start IS NOT NULL) AS open`,
    [first.before!.xid, second.before!.xid, first.before!.pid, second.before!.pid])
    console.info('EX2-RECIPE barrier', JSON.stringify({ rivalFirst, rollback, refund, rival, wait, closed, status: response.status }))
    expect(first.after).toEqual(first.before)
    expect(second.after).toEqual(second.before)
    expect([first.after?.role, second.after?.role]).toEqual(['app_user', 'app_user'])
    expect(new Set([first.after?.pid, second.after?.pid, wait.observer]).size).toBe(3)
    expect(first.after?.xid).not.toBe(second.after?.xid)
    expect(wait.waiting_on).toBe(wait.granted_to_holder)
    expect(wait.tuple_xmax).toBe(wait.granted_to_holder)
    expect(wait.current_stock).toBe('99.995')
    expect(wait.subxid).toBe(!rivalFirst)
    expect(states).toEqual([])
    expect(closed).toEqual({ leader: rollback ? 'aborted' : 'committed', follower: 'committed', open: 0 })
    expect(refund.row?.[3]).toBe('99.995')
    expect(rival.row?.[3]).toBe(rivalFirst || rollback ? '99.995' : '100.000')
    return { response, pending: refund.pending }
  } catch (error) {
    for (const p of [first, second]) {
      if (p.before) await observer.query(`SELECT pg_cancel_backend(pid) FROM pg_stat_activity
        WHERE datname=current_database() AND pid=$1 AND backend_xid::text=$2 AND state='active'`, [p.before.pid, p.before.xid])
    }
    throw error
  } finally {
    clearTimeout(timer)
    release.open()
    await Promise.allSettled([request, competitor])
  }
}

async function seed(tenantId: string, slug: string) {
  const branchId = randomUUID(), userId = randomUUID(), customerId = randomUUID(), orderId = randomUUID()
  const w1 = randomUUID(), w2 = randomUUID(), stockId = randomUUID(), ingredient = randomUUID(), plate = randomUUID()
  const profile = randomUUID(), shift1 = randomUUID(), shift2 = randomUUID(), recipeId = randomUUID()
  const fiscal = randomUUID(), center = randomUUID(), email = `${slug}@example.test`
  const actor: CompanySession = { user: { id: userId, accountId: null, role: 'owner', isOwner: true, isSuperAdmin: false,
    email, name: 'Owner', tenantId, tenantSlug: slug, tenantName: slug, businessType: 'restaurant', aiEnabled: false, mode: 'company' } }
  const accounts = { ar: randomUUID(), income: randomUUID(), cash: randomUUID(), bank: randomUUID(), stock: randomUUID(),
    cogs: randomUUID(), tax: randomUUID(), ap: randomUUID(), advance: randomUUID() }
  const open = async (id: string, warehouseId: string, entryNumber: string) => {
    await db.insert(s.posOpeningEntries).values({ tenantId, id, branchId, userId, warehouseId, entryNumber,
      posProfileId: profile, status: 'open', openingTime: new Date() })
    await db.insert(s.posOpeningBalances).values({ tenantId, openingEntryId: id, paymentMethod: 'cash', openingAmount: '10.000' })
  }
  await db.insert(s.activities).values({ tenantId, id: branchId, name: 'Restaurant', businessType: 'restaurant', isDefault: true })
  await db.insert(s.branches).values({ tenantId, id: branchId, activityId: branchId, name: 'Main', code: 'MAIN', isDefault: true })
  await db.insert(s.users).values({ tenantId, id: userId, email, passwordHash: 'fixture', fullName: 'Owner', role: 'owner', accessMode: 'company' })
  await db.insert(s.customers).values({ tenantId, id: customerId, name: 'Guest', balance: '0.000' })
  await db.insert(s.warehouses).values({ tenantId, id: w1, branchId, name: 'Original', code: 'W1', isDefault: true })
  await db.insert(s.costCenters).values({ tenantId, id: center, name: 'Register', isGroup: false, isActive: true })
  await db.insert(s.posProfiles).values({ tenantId, id: profile, branchId, name: 'POS', warehouseId: w1, costCenterId: center,
    allowRateChange: true, allowDiscountChange: true, maxDiscountPercent: '100' })
  await db.insert(s.posProfileUsers).values({ tenantId, posProfileId: profile, userId })
  await open(shift1, w1, 'OPEN-000001')
  await db.insert(s.fiscalYears).values({ tenantId, id: fiscal, name: 'Open', startDate: '2020-01-01', endDate: '2035-12-31', isClosed: false })
  const ledger = { tenantId, currency: 'KWD' }
  await db.insert(s.chartOfAccounts).values([
    { ...ledger, id: accounts.ar, name: 'Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { ...ledger, id: accounts.cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { ...ledger, id: accounts.bank, name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { ...ledger, id: accounts.stock, name: 'Stock', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { ...ledger, id: accounts.ap, name: 'Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { ...ledger, id: accounts.tax, name: 'Tax', accountNumber: '2110', rootType: 'liability', accountType: 'tax' },
    { ...ledger, id: accounts.advance, name: 'Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { ...ledger, id: accounts.income, name: 'Sales', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { ...ledger, id: accounts.cogs, name: 'COGS', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
  ])
  await db.insert(s.accountingSettings).values({ tenantId, currentFiscalYearId: fiscal, autoPostSales: true,
    defaultReceivableAccountId: accounts.ar, defaultIncomeAccountId: accounts.income, defaultCashAccountId: accounts.cash,
    defaultBankAccountId: accounts.bank, defaultStockAccountId: accounts.stock, defaultCOGSAccountId: accounts.cogs,
    defaultTaxAccountId: accounts.tax, defaultPayableAccountId: accounts.ap, defaultAdvanceReceivedAccountId: accounts.advance })
  await db.insert(s.modesOfPayment).values({ tenantId, name: 'Cash', type: 'cash', methodKey: 'cash', defaultAccountId: accounts.cash, isEnabled: true })
  await db.insert(s.items).values([
    { tenantId, id: plate, name: 'Recipe Plate', sku: 'RCP-1', sellingPrice: '5.000', costPrice: '2.000', trackStock: false },
    { tenantId, id: ingredient, name: 'Ingredient', sku: 'RCI-1', unit: 'kg', sellingPrice: '1.000', costPrice: '0.500', trackStock: true },
  ])
  await db.insert(s.warehouseStock).values({ tenantId, id: stockId, warehouseId: w1, itemId: ingredient, currentStock: '100.000' })
  const [gram] = await db.insert(s.unitsOfMeasure).values({ tenantId, code: 'g', nameEn: 'Gram', nameAr: 'غرام' }).returning()
  const conversion = { conversionFactor: '0.001', quantityIncrement: '0.0001' }
  const [mapping] = await db.insert(s.itemUnits).values({ tenantId, itemId: ingredient, unitId: gram.id, ...conversion,
    allowSale: false, allowPurchase: true, allowConsumption: true }).returning()
  await db.insert(s.recipes).values({ tenantId, id: recipeId, itemId: plate, name: 'Portion', isActive: true })
  await db.insert(s.recipeIngredients).values({ tenantId, recipeId, ingredientItemId: ingredient, unit: 'g', quantity: '2.5000',
    ...conversion, itemUnitId: mapping.id, baseUnitCode: 'kg', baseQuantity: '0.0025', unitVersion: mapping.version })
  const [order] = await db.insert(s.restaurantOrders).values({ tenantId, id: orderId, branchId, customerId, orderNo: 'RO-EX2',
    status: 'closed', orderType: 'takeaway', subtotal: '10.000', total: '10.000', createdBy: userId, updatedAt: new Date() }).returning()
  const line = { tenantId, orderId, itemId: plate, itemName: 'Recipe Plate', quantity: 1, unitPrice: '5.000', status: 'served' }
  const lines = await db.insert(s.restaurantOrderItems).values([line, line]).returning({ id: s.restaurantOrderItems.id })
  const switchWarehouse = async () => {
    await db.update(s.warehouses).set({ isDefault: false }).where(eq(s.warehouses.id, w1))
    await db.insert(s.warehouses).values({ tenantId, branchId, id: w2, name: 'Current', code: 'W2', isDefault: true })
    await db.insert(s.warehouseStock).values({ tenantId, warehouseId: w2, itemId: ingredient, currentStock: '7.000' })
    await db.update(s.posProfiles).set({ warehouseId: w2 }).where(eq(s.posProfiles.id, profile))
    await db.update(s.posOpeningEntries).set({ status: 'closed' }).where(eq(s.posOpeningEntries.id, shift1))
    await open(shift2, w2, 'OPEN-000002')
    await db.update(s.recipeIngredients).set({ quantity: '9.0000', baseQuantity: '0.009' }).where(eq(s.recipeIngredients.recipeId, recipeId))
    await db.update(s.items).set({ costPrice: '3.000' }).where(eq(s.items.id, plate))
  }
  return { tenantId, actor, branchId, customerId, orderId, w1, w2, shift1, shift2, stockId, ingredient, plate, accounts,
    lines, version: order.updatedAt.toISOString(), switchWarehouse }
}

async function snapshot(tenantId: string) {
  const rows = async (text: string) => (await observer.query(text, [tenantId])).rows
  return {
    stock: await rows('SELECT *, xmin::text AS revision FROM warehouse_stock WHERE tenant_id=$1 ORDER BY id'),
    moves: await rows('SELECT * FROM stock_movements WHERE tenant_id=$1 ORDER BY id'),
    docs: await rows('SELECT * FROM sales WHERE tenant_id=$1 ORDER BY is_return,id'),
    lines: await rows('SELECT * FROM sale_items WHERE tenant_id=$1 ORDER BY id'),
    payments: await rows('SELECT * FROM payments WHERE tenant_id=$1 ORDER BY amount DESC,id'),
    refunds: await rows('SELECT * FROM refunds WHERE tenant_id=$1 ORDER BY id'),
    gl: await rows('SELECT * FROM gl_entries WHERE tenant_id=$1 ORDER BY id'),
    accounts: await rows('SELECT id,account_number,currency,balance FROM chart_of_accounts WHERE tenant_id=$1 ORDER BY id'),
    party: await rows('SELECT id,balance FROM customers WHERE tenant_id=$1 ORDER BY id'),
    keys: await rows('SELECT key,status,resource_id FROM idempotency_keys WHERE tenant_id=$1 ORDER BY key'),
    counters: await rows('SELECT series,last_value::text FROM document_counters WHERE tenant_id=$1 ORDER BY series'),
    audit: await rows('SELECT id,entity_id,action FROM activity_logs WHERE tenant_id=$1 ORDER BY id'),
    events: [...jest.mocked(broadcastChange).mock.calls, ...jest.mocked(logAndBroadcast).mock.calls]
      .filter(args => args[0] === tenantId).map(args => args.slice(1, 4).join(':')).sort(),
  }
}

async function cleanup(tenantId: string, slug: string) {
  await db.transaction(async tx => {
    const own = await tx.execute(sql`select id from tenants where id=${tenantId} and slug=${slug} for update`)
    if (own.rowCount !== 1) throw new Error('Missing disposable recipe tenant')
    await tx.update(s.restaurantOrders).set({ saleId: null }).where(eq(s.restaurantOrders.tenantId, tenantId))
    await tx.update(s.sales).set({ restaurantOrderId: null }).where(eq(s.sales.tenantId, tenantId))
    for (const table of ['restaurant_customer_collection_items', 'restaurant_customer_collections', 'restaurant_customer_display_readiness',
      'activity_logs', 'idempotency_keys', 'document_counters', 'gl_entries', 'stock_movements', 'refunds', 'payments', 'sale_items',
      'sales', 'restaurant_order_items', 'restaurant_orders', 'recipe_ingredients', 'recipes', 'warehouse_stock', 'items',
      'units_of_measure', 'pos_opening_balances', 'pos_opening_entries', 'pos_profile_users', 'pos_profiles', 'modes_of_payment',
      'accounting_settings', 'chart_of_accounts', 'cost_centers', 'fiscal_years', 'customers', 'warehouses', 'users', 'branches', 'activities']) {
      await tx.execute(sql`delete from ${sql.identifier(table)} where tenant_id=${tenantId}`)
    }
    await tx.delete(s.tenants).where(eq(s.tenants.id, tenantId))
  })
}

const url = process.env.TEST_PG_URL ?? process.env.DATABASE_URL_TEST
const describePg = url ? describe : describe.skip

describePg('EX2-RECIPE A-P05.5 N0 original warehouse', () => {
  const previous = process.env.DATABASE_APP_ROLE
  beforeAll(async () => {
    if (!url) throw new Error('Missing TEST_PG_URL or DATABASE_URL_TEST')
    const target = new URL(url)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) throw new Error(`Refusing non-local PostgreSQL host: ${target.hostname}`)
    if (!/test|disposable/i.test(target.pathname)) throw new Error(`Refusing PostgreSQL database not matching /test|disposable/i: ${target.pathname}`)
    observer = new Pool({ connectionString: url, max: 1, statement_timeout: 15_000 })
    const { rows: [server] } = await observer.query(`SELECT current_database() AS name, current_setting('server_version_num') AS version`)
    expect(server).toEqual({ name: decodeURIComponent(target.pathname.slice(1)), version: '180007' })
    mockPool = new Pool({ connectionString: url, max: 10, statement_timeout: 30_000 })
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  })
  afterAll(async () => {
    if (previous === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previous
    __resetAppRoleCheckForTests()
    await Promise.all([mockPool?.end(), observer?.end()])
  })
  const deadlocks = async () => (await observer.query('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()')).rows[0].deadlocks
  test.each([
    { label: 'return first', rivalFirst: false, rollback: false },
    { label: 'W1 lock-only rival first', rivalFirst: true, rollback: false },
    { label: 'return rolls back first then retries', rivalFirst: false, rollback: true },
  ])('$label', async ({ label, rivalFirst, rollback }) => {
    const tenantId = randomUUID(), slug = `recipe-${tenantId}`
    const initialDeadlocks = await deadlocks()
    await db.insert(s.tenants).values({ id: tenantId, slug, name: slug, email: `${slug}@example.test`, currency: 'KWD', businessType: 'restaurant' })
    try {
      const f = await seed(tenantId, slug)
      const { branchId, customerId, orderId, w1, w2, ingredient, plate, accounts, shift1, shift2 } = f
      mockSession = f.actor
      const opening = await snapshot(tenantId)
      const stock = { id: f.stockId, warehouse_id: w1, item_id: ingredient, reserved_stock: '0.000' }
      expect(opening).toMatchObject({ stock: [{ ...stock, current_stock: '100.000' }], docs: [], lines: [], payments: [],
        moves: [], refunds: [], gl: [], keys: [], events: [] })
      const headers = (key: string) => ({ 'content-type': 'application/json', 'Idempotency-Key': key })
      const settled = await complete(new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`, {
        method: 'PUT', headers: headers(randomUUID()), body: JSON.stringify({ status: 'completed', expectedUpdatedAt: f.version,
          payments: [{ method: 'cash', amount: '10.000' }] }),
      }), { params: Promise.resolve({ id: orderId }) })
      expect({ status: settled.status, body: await settled.json() }).toMatchObject({ status: 200 })
      const sold = await snapshot(tenantId)
      const location = { tenant_id: tenantId, branch_id: branchId, item_id: ingredient, warehouse_id: w1, quantity: '0.005', sale_item_id: null }
      expect(sold).toMatchObject({ stock: [{ ...stock, current_stock: '99.995' }], refunds: [],
        docs: [{ restaurant_order_id: orderId, branch_id: branchId, warehouse_id: w1, total: '10.000', is_return: false }],
        moves: [{ ...location, type: 'out', reference_type: 'restaurant_order', reference_id: orderId }] })
      const saleId: string = sold.docs[0].id
      expect(sold.lines).toMatchObject(f.lines.map(() => ({ sale_id: saleId, item_id: plate, line_cogs: '2.000', quantity: '1.000' })))
      expect(sold.lines.map(row => row.restaurant_order_item_id).sort()).toEqual(f.lines.map(row => row.id).sort())
      expect(sold.payments).toMatchObject([{ sale_id: saleId, pos_opening_entry_id: shift1, amount: '10.000', method: 'cash' }])
      const [out] = sold.moves
      const encoded = out.notes?.match(/\[recipeStockEvidence:v1:([\w-]+)\]/)?.[1]
      expect(encoded).toBeDefined()
      const evidence = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
      expect(evidence).toMatchObject({ itemId: ingredient, warehouseId: w1, shares: f.lines.map(row => [row.id, '1', '400']).sort() })
      const legs = (id: string, type: string, entries: string[][]) => entries.map(([account_id, debit, credit]) =>
        expect.objectContaining({ voucher_id: id, voucher_type: type, account_id, debit, credit }))
      const saleGL = legs(saleId, 'sale', [[accounts.ar, '10.000', '0.000'], [accounts.ar, '0.000', '10.000'],
        [accounts.cash, '10.000', '0.000'], [accounts.income, '0.000', '10.000'], [accounts.cogs, '4.000', '0.000'], [accounts.stock, '0.000', '4.000']])
      expect(sold.gl).toHaveLength(saleGL.length)
      expect(sold.gl).toEqual(expect.arrayContaining(saleGL))
      await f.switchWarehouse()
      const before = await snapshot(tenantId)
      const second = before.stock.find(row => row.warehouse_id === w2)
      expect(second).toMatchObject({ item_id: ingredient, current_stock: '7.000', reserved_stock: '0.000' })
      expect({ ...before, stock: before.stock.filter(row => row.warehouse_id !== w2) }).toEqual(sold)
      const key = randomUUID()
      const send = () => createSale(new NextRequest('http://localhost/api/sales', {
        method: 'POST', headers: headers(key), body: JSON.stringify({ customerId, warehouseId: w2, isReturn: true,
          returnAgainst: saleId, refundMethod: 'cash', refundAmount: 10, subtotal: -10, discount: 0, tax: 0, total: -10,
          cartItems: sold.lines.map(row => ({ itemId: plate, name: 'Recipe Plate', quantity: -1, unitPrice: 5, discount: 0, originalSaleItemId: row.id })),
        }),
      }))
      const { response, pending } = await race({ tenantId, ingredient, w1, stockId: f.stockId }, f.actor, send, rivalFirst, rollback)
      if (rollback) {
        expect(pending).toMatchObject([{ sale_id: expect.any(String), movement: expect.any(String), current_stock: '100.000', amount: '10.000' }])
        expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 500, body: { error: 'Failed to create sale' } })
        expect(await snapshot(tenantId)).toEqual(before)
      }
      const success = rollback ? await send() : response
      const body = await success.json()
      expect({ status: success.status, replay: success.headers.get('Idempotent-Replay'), body }).toMatchObject({ status: 200, replay: null, body: { id: expect.any(String) } })
      const returnId: string = body.id
      expect(returnId).not.toBe(pending?.[0].sale_id)
      const after = await snapshot(tenantId)
      expect(after.stock.filter(row => row.warehouse_id === w2)).toEqual([second])
      expect(after.stock.filter(row => row.warehouse_id !== w2)).toMatchObject([{ ...stock, current_stock: '100.000' }])
      expect(after.moves.filter(row => row.type !== 'in')).toEqual([out])
      expect(after.moves.filter(row => row.type === 'in')).toMatchObject([{ ...location, type: 'in', reference_type: 'return',
        reference_id: returnId, notes: expect.stringContaining(`[recipeSourceMovement:${out.id}]`) }])
      expect(after.docs).toMatchObject([{ id: saleId }, { id: returnId, return_against: saleId, is_return: true,
        pos_opening_entry_id: shift2, branch_id: branchId, warehouse_id: w2, total: '10.000' }])
      expect(after.lines).toHaveLength(4)
      expect(after.lines.filter(row => row.sale_id === returnId).map(row => [row.original_sale_item_id, row.returned_cogs]).sort())
        .toEqual(sold.lines.map(row => [row.id, '2.000']).sort())
      expect(after.refunds).toMatchObject([{ original_sale_id: saleId, sale_id: returnId, amount: '10.000', method: 'cash' }])
      expect(after.payments).toMatchObject([sold.payments[0], { sale_id: returnId, amount: '-10.000', method: 'cash', pos_opening_entry_id: shift2 }])
      const refundGL = legs(returnId, 'refund', [[accounts.cash, '0.000', '10.000'], [accounts.income, '10.000', '0.000'],
        [accounts.cogs, '0.000', '4.000'], [accounts.stock, '4.000', '0.000']])
      expect(after.gl).toHaveLength(sold.gl.length + refundGL.length)
      expect(after.gl).toEqual(expect.arrayContaining([...sold.gl, ...refundGL]))
      expect(after.accounts).toEqual(opening.accounts)
      expect(after.party).toEqual(opening.party)
      expect(after.events).toEqual([...before.events, `sale:created:${returnId}`, `item:updated:${plate}`, `warehouse-stock:updated:${w2}`,
        `gl-entry:created:${returnId}`, ...[accounts.cash, accounts.income, accounts.cogs, accounts.stock].map(id => `account:updated:${id}`)].sort())
      const replay = await send()
      expect({ status: replay.status, replay: replay.headers.get('Idempotent-Replay'), body: await replay.json() })
        .toMatchObject({ status: 200, replay: 'true', body: { id: returnId } })
      expect(await snapshot(tenantId)).toEqual(after)
      expect(await deadlocks()).toBe(initialDeadlocks)
      console.info('EX2-RECIPE settlement', JSON.stringify({ label, tenantId, branchId, orderId, saleId, returnId, evidence,
        opening: opening.stock, before: before.stock, after: after.stock, moves: after.moves, gl: after.gl, events: after.events,
        replay: replay.headers.get('Idempotent-Replay'), deadlocksDelta: 0 }))
    } finally {
      mockSession = null
      await cleanup(tenantId, slug)
    }
  }, 150_000)
})
