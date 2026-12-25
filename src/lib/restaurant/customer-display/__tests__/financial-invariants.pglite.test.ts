/** @jest-environment node */
/**
 * Station 021 (US5, T069, AC-041, AC-051, AC-052, AC-102, plan §10.8) —
 * financial invariants across repeated display, pairing, snapshot, cashier
 * collection, KDS service and revocation operations (PGlite).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { authWithCompany } from '@/lib/auth'
import { restaurantOrders } from '@/lib/db/schema'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
  revokeCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import { loadCustomerDisplayEvidence, loadSingleOrderEvidence } from '@/lib/restaurant/customer-display/evidence'
import { evaluateOrderReadiness } from '@/lib/restaurant/customer-display/projection'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { recordCashierCollection } from '@/lib/restaurant/customer-display/collection'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'
import { kitchenProjection, prepareTicket } from '@/lib/pos/restaurant-kitchen'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const base = pgliteAsPool(pg)
    return {
      connect: async () => {
        const client = await base.connect()
        return {
          ...client,
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => client.query(queryOrText, values),
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await base.connect()).query(queryOrText, values),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
  resolveUserId: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>

type FinancialSnapshot = {
  order_subtotal: string
  order_total: string
  order_discount: string
  order_tax: string
  order_tip: string
  order_delivery_fee: string
  order_service_amount: string
  sale_service_amount: string
  service_charge_lines: string
  payments_total: string
  payments_count: number
  refunds_total: string
  refunds_count: number
  drawer_expected: string
  receivable: string
  customer_credit: string
  stock_quantity: string
  stock_valuation: string
  stock_movements: number
  gl_debit: string
  gl_credit: string
  gl_entries: number
  sales_documents: number
  return_documents: number
  void_documents: number
  payment_documents: number
  refund_documents: number
  sale_item_documents: number
  order_documents: number
  order_item_documents: number
}

let fixture: Fixture
let owner: string
let orderSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0011' + String(orderSequence).padStart(2, '0')
}

function moneyMills(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(value.trim())
  if (!match) throw new Error('Invalid money value')
  const fraction = (match[3] ?? '').padEnd(3, '0')
  const amount = BigInt((match[2] ?? '0') + fraction)
  return match[1] === '-' ? -amount : amount
}

function formatMills(value: bigint): string {
  const sign = value < BigInt(0) ? '-' : ''
  const absolute = value < BigInt(0) ? -value : value
  return sign + (absolute / BigInt(1000)).toString() + '.' + (absolute % BigInt(1000)).toString().padStart(3, '0')
}

function deltaText(before: string, after: string): string {
  return formatMills(moneyMills(after) - moneyMills(before))
}

async function tenantItem(tenantId: string): Promise<{ id: string; name: string }> {
  const result = await pg.query<{ id: string; name: string }>(
    `select id::text as id, name from items where tenant_id = $1 order by id limit 1`,
    [tenantId],
  )
  const item = result.rows[0]
  if (!item) throw new Error('Missing menu item')
  return item
}

async function financialSnapshot(tenantId: string): Promise<FinancialSnapshot> {
  const result = await pg.query<FinancialSnapshot>(
    `select
       coalesce((select sum(subtotal) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_subtotal,
       coalesce((select sum(total) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_total,
       coalesce((select sum(discount_amount) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_discount,
       coalesce((select sum(tax_amount) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_tax,
       coalesce((select sum(tip_amount) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_tip,
       coalesce((select sum(delivery_fee) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_delivery_fee,
       coalesce((select sum(service_amount) from restaurant_orders where tenant_id=$1),0)::numeric(14,3)::text as order_service_amount,
       coalesce((select sum(service_amount) from sales where tenant_id=$1),0)::numeric(14,3)::text as sale_service_amount,
       coalesce((select sum(total) from sale_items where tenant_id=$1 and line_kind='service_charge'),0)::numeric(14,3)::text as service_charge_lines,
       coalesce((select sum(amount) from payments where tenant_id=$1 and voided_at is null),0)::numeric(14,3)::text as payments_total,
       (select count(*)::int from payments where tenant_id=$1) as payments_count,
       coalesce((select sum(amount) from refunds where tenant_id=$1),0)::numeric(14,3)::text as refunds_total,
       (select count(*)::int from refunds where tenant_id=$1) as refunds_count,
       (coalesce((select sum(opening_amount) from pos_opening_balances where tenant_id=$1),0)
         + coalesce((select sum(amount) from payments where tenant_id=$1 and method='cash' and voided_at is null),0)
         - coalesce((select sum(amount) from refunds where tenant_id=$1 and method='cash'),0))::numeric(14,3)::text as drawer_expected,
       coalesce((select sum(greatest(total - paid_amount, 0)) from sales where tenant_id=$1 and status <> 'void' and is_return = false),0)::numeric(14,3)::text as receivable,
       coalesce((select sum(balance) from customers where tenant_id=$1),0)::numeric(14,3)::text as customer_credit,
       coalesce((select sum(current_stock) from warehouse_stock where tenant_id=$1),0)::numeric(14,3)::text as stock_quantity,
       coalesce((select sum(ws.current_stock * i.cost_price)
                   from warehouse_stock ws
                   join items i on i.tenant_id = ws.tenant_id and i.id = ws.item_id
                  where ws.tenant_id=$1),0)::numeric(14,3)::text as stock_valuation,
       (select count(*)::int from stock_movements where tenant_id=$1) as stock_movements,
       coalesce((select sum(debit) from gl_entries where tenant_id=$1),0)::numeric(14,3)::text as gl_debit,
       coalesce((select sum(credit) from gl_entries where tenant_id=$1),0)::numeric(14,3)::text as gl_credit,
       (select count(*)::int from gl_entries where tenant_id=$1) as gl_entries,
       (select count(*)::int from sales where tenant_id=$1) as sales_documents,
       (select count(*)::int from sales where tenant_id=$1 and is_return = true) as return_documents,
       (select count(*)::int from sales where tenant_id=$1 and status = 'void') as void_documents,
       (select count(*)::int from payments where tenant_id=$1) as payment_documents,
       (select count(*)::int from refunds where tenant_id=$1) as refund_documents,
       (select count(*)::int from sale_items where tenant_id=$1) as sale_item_documents,
       (select count(*)::int from restaurant_orders where tenant_id=$1) as order_documents,
       (select count(*)::int from restaurant_order_items where tenant_id=$1) as order_item_documents`,
    [tenantId],
  )
  const row = result.rows[0]
  if (!row) throw new Error('Missing financial snapshot')
  return row
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  owner = fixture.roles[0].owner
  await pg.query(
    `update restaurant_orders o
        set status = 'cancelled'
      where o.tenant_id = $1 and o.branch_id = $2
        and o.order_no = 'RO-000001'
        and not exists (select 1 from sales s where s.tenant_id = o.tenant_id and s.restaurant_order_id = o.id)`,
    [fixture.a.tenantId, fixture.a1.branchId],
  )
})

beforeEach(() => {
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: owner,
      tenantId: fixture.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
})

afterAll(async () => {
  if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
  if (previousEnv.CUSTOMER_DISPLAY_KEY === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousEnv.CUSTOMER_DISPLAY_KEY
  await pg?.close()
})

describe('restaurant customer display financial invariants (T069)', () => {
  it('AC-041, AC-051, AC-052, AC-102 and plan §10.8: repeated display operations produce KWD 0.000 delta across every financial area', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const item = await tenantItem(tenantId)
    const baseline = await financialSnapshot(tenantId)

    // Order 1: food 10.000, discount 1.000, tax 0.450 (net 9.450), tip 0.500,
    // delivery fee 0.500 and service charge 0.150 -> total 10.600, with KWD 9.000
    // collected (KWD 1.600 receivable), one cash payment and one partial refund.
    const order1No = nextOrderNo()
    const order1Id = randomUUID()
    const line1Id = randomUUID()
    await pg.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, order_no, order_type, status,
          subtotal, discount_amount, discount_type, discount_value, discount_reason,
          tax_amount, tip_amount, delivery_fee, total,
          service_policy_revision, service_rate_bps, service_base, service_amount, service_currency,
          delivery_policy_state, delivery_decision_revision, delivery_accepted_at,
          created_by)
       values ($1,$2,$3,$4,'delivery','closed',
               10.000,1.000,'fixed',1.000,'Loyalty discount',
               0.450,0.500,0.500,10.600,
               1,500,9.450,0.150,'KWD',
               'manual',1,now(),
               $5)`,
      [order1Id, tenantId, branchId, order1No, owner],
    )
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,1,10.000)`,
      [line1Id, tenantId, order1Id, item.id, item.name],
    )
    const batch1Id = randomUUID()
    const allocation1Id = randomUUID()
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1,$2,$3,1,'ready',now() - interval '2 minutes',now() - interval '2 minutes')`,
      [batch1Id, tenantId, order1Id],
    )
    await pg.query(
      `insert into kitchen_order_items
         (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
       values ($1,$2,$3,$4,1,'ready')`,
      [allocation1Id, tenantId, batch1Id, line1Id],
    )
    const sale1Id = randomUUID()
    await pg.query(
      `insert into sales
         (id, tenant_id, branch_id, invoice_no, subtotal, discount_amount, tax_amount, tip_amount,
          total, paid_amount, payment_method, status, is_return, restaurant_order_id,
          service_policy_revision, service_rate_bps, service_base, service_amount)
       values ($1,$2,$3,$4,10.000,1.000,0.450,0.500,
               10.600,9.000,'cash','partial',false,$5,
               1,500,9.450,0.150)`,
      [sale1Id, tenantId, branchId, 'INV-CD-FIN-' + order1No, order1Id],
    )
    await pg.query(
      `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
      [sale1Id, tenantId, order1Id],
    )
    await pg.query(
      `insert into sale_items
         (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          discount, tax, tax_amount, tax_rate, line_kind, restaurant_order_item_id, service_eligible_base)
       values ($1,$2,$3,$4,$5,1,10.000,9.450,1.000,0,0.450,0,'goods',$6,9.450)`,
      [randomUUID(), tenantId, sale1Id, item.id, item.name, line1Id],
    )
    await pg.query(
      `insert into sale_items
         (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          discount, tax, tax_amount, tax_rate, line_kind)
       values ($1,$2,$3,null,'Service charge',1,0.150,0.150,0,0,0,0,'service_charge')`,
      [randomUUID(), tenantId, sale1Id],
    )
    await pg.query(
      `insert into payments
         (id, tenant_id, branch_id, sale_id, pos_opening_entry_id, amount, applied_amount, method, received_by)
       values ($1,$2,$3,$4,$5,9.000,9.000,'cash',$6)`,
      [randomUUID(), tenantId, branchId, sale1Id, fixture.openings[0].id, owner],
    )
    await pg.query(
      `insert into refunds
         (id, tenant_id, branch_id, sale_id, original_sale_id, amount, method, processed_by, reason)
       values ($1,$2,$3,$4,$4,0.500,'cash',$5,'Partial goodwill refund')`,
      [randomUUID(), tenantId, branchId, sale1Id, owner],
    )
    await pg.query(
      `insert into stock_movements
         (id, tenant_id, warehouse_id, branch_id, item_id, type, quantity, reference_type, reference_id, created_by)
       values ($1,$2,$3,$4,$5,'out',1.000,'sale',$6,$7)`,
      [randomUUID(), tenantId, fixture.a1.warehouseId, branchId, item.id, sale1Id, owner],
    )
    const cashAccount = fixture.accounts.accounts.cash
    const incomeAccount = fixture.accounts.accounts.income
    for (const entry of [
      { account: cashAccount, debit: '10.600', credit: '0.000', lineKind: null },
      { account: incomeAccount, debit: '0.000', credit: '9.450', lineKind: 'goods' },
      { account: incomeAccount, debit: '0.000', credit: '0.150', lineKind: 'service_charge' },
      { account: incomeAccount, debit: '0.000', credit: '1.000', lineKind: null },
    ]) {
      await pg.query(
        `insert into gl_entries
           (id, tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
         values ($1,$2,current_date,$3,$4,$5,'sale',$6,$7)`,
        [randomUUID(), tenantId, entry.account, entry.debit, entry.credit, sale1Id, entry.lineKind],
      )
    }

    // Order 2: ready takeaway for KDS final-service departure.
    const order2No = nextOrderNo()
    const order2Id = randomUUID()
    const line2Id = randomUUID()
    await pg.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, order_no, order_type, status, subtotal, total, created_by)
       values ($1,$2,$3,$4,'takeaway','open',2.000,2.000,$5)`,
      [order2Id, tenantId, branchId, order2No, owner],
    )
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,1,2.000)`,
      [line2Id, tenantId, order2Id, item.id, item.name],
    )
    const batch2Id = randomUUID()
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1,$2,$3,1,'ready',now() - interval '1 minute',now() - interval '1 minute')`,
      [batch2Id, tenantId, order2Id],
    )
    await pg.query(
      `insert into kitchen_order_items
         (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
       values ($1,$2,$3,$4,1,'ready')`,
      [randomUUID(), tenantId, batch2Id, line2Id],
    )
    await withTenant(asUser(tenantId, owner), async db => {
      await syncOrderReadiness(db, tenantId, branchId, order1Id)
    })
    const readiness = await pg.query<{ preparation_revision: string }>(
      `select preparation_revision::text as preparation_revision
         from restaurant_customer_display_readiness where tenant_id=$1 and branch_id=$2 and order_id=$3`,
      [tenantId, branchId, order1Id],
    )
    const preparationRevision = readiness.rows[0]?.preparation_revision
    if (!preparationRevision) throw new Error('Missing readiness')

    const before = await financialSnapshot(tenantId)
    // Assert the two test orders on top of the pre-seeded company-wide fixture totals.
    expect(deltaText(baseline.order_subtotal, before.order_subtotal)).toBe('12.000')
    expect(deltaText(baseline.order_discount, before.order_discount)).toBe('1.000')
    expect(deltaText(baseline.order_tax, before.order_tax)).toBe('0.450')
    expect(deltaText(baseline.sale_service_amount, before.sale_service_amount)).toBe('0.150')
    expect(before.payments_count - baseline.payments_count).toBeGreaterThanOrEqual(1)
    expect(before.refunds_count - baseline.refunds_count).toBeGreaterThanOrEqual(1)
    expect(before.customer_credit !== '0.000').toBe(true)
    expect(before.gl_entries - baseline.gl_entries).toBeGreaterThanOrEqual(4)

    // AC-102: the service-charge lineKind stays outside kitchen preparation.
    const initialEvidence = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order1Id)
      if (!loaded) throw new Error('Missing order evidence')
      return { coverage: evaluateOrderReadiness(loaded.order).coverage, order: loaded.order }
    })
    expect(initialEvidence.coverage.length).toBe(1)
    expect(initialEvidence.coverage[0]?.restaurantOrderItemId).toBe(line1Id)
    expect(initialEvidence.order.items.some(line => line.id === line1Id)).toBe(true)

    // Repeated display administration: policy save and update, pairing issue and activation.
    await withTenant(asUser(tenantId, owner), db =>
      saveDisplayPolicy(db, tenantId, owner, updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: ['takeaway', 'dine_in', 'delivery'],
        expectedRevision: 0,
      })),
    )
    await withTenant(asUser(tenantId, owner), db =>
      saveDisplayPolicy(db, tenantId, owner, updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: ['takeaway', 'dine_in', 'delivery'],
        expectedRevision: 1,
      })),
    )
    const issued = await withTenant(asUser(tenantId, owner), db =>
      registerCustomerDisplay(db, tenantId, owner, {
        branchId,
        label: 'Finance Invariant Board',
        expectedPolicyRevision: 2,
      }),
    )
    const activated = await activateDisplayPairing(issued.pairing)
    if (!activated) throw new Error('Display activation failed')
    const displayId = issued.display.id
    const credential = activated.credential

    // Repeated read-only guest snapshots.
    let lastCursor: string | undefined
    for (let poll = 0; poll < 3; poll += 1) {
      const board = await withCustomerDisplay(credential, async (db, scope) =>
        buildGuestBoardSnapshot(scope, await loadCustomerDisplayEvidence(
          db, scope.tenantId, scope.branchId, scope.orderTypes,
        ), lastCursor ?? null),
      )
      if (!board) throw new Error('Display unauthorized')
      const parsed = assertGuestBoard(board)
      expect(parsed.ready.includes(order1No)).toBe(true)
      lastCursor = parsed.cursor
    }

    // Cashier collection of the ready order 1.
    const collected = await withTenant(asUser(tenantId, owner), db =>
      recordCashierCollection(db, {
        tenantId,
        branchId,
        orderId: order1Id,
        actorUserId: owner,
        expectedPreparationRevision: preparationRevision,
        paymentChecked: true,
      }),
    )
    expect(collected.result.pickedUp).toBe(true)

    // KDS final service of order 2.
    const served = await withTenant(asUser(tenantId, owner), async db => {
      const [bill] = await db.select().from(restaurantOrders).where(and(
        eq(restaurantOrders.tenantId, tenantId),
        eq(restaurantOrders.id, order2Id),
      )).limit(1)
      if (!bill) throw new Error('Missing order 2')
      const projection = await kitchenProjection(db, bill)
      const batch = projection.kitchenOrders[0]
      if (!batch) throw new Error('Missing kitchen batch')
      return prepareTicket(db, projection, batch, 'mark_served', owner)
    })
    expect(served.outcome).toBe('complete')

    // Revoke the display and disable publication.
    await withTenant(asUser(tenantId, owner), db =>
      revokeCustomerDisplay(db, tenantId, owner, displayId, {
        branchId,
        expectedDeviceRevision: 2,
      }),
    )
    const refused = await withCustomerDisplay(credential, async () => true)
    expect(refused).toBeNull()
    await withTenant(asUser(tenantId, owner), db =>
      saveDisplayPolicy(db, tenantId, owner, updateDisplayPolicy.parse({
        branchId,
        enabled: false,
        orderTypes: ['takeaway', 'dine_in', 'delivery'],
        expectedRevision: 2,
      })),
    )

    const after = await financialSnapshot(tenantId)
    expect(after).toEqual(before)

    // Plan §10.8 — every area must be exactly KWD 0.000 / zero delta.
    expect(deltaText(before.order_subtotal, after.order_subtotal)).toBe('0.000')
    expect(deltaText(before.order_total, after.order_total)).toBe('0.000')
    expect(deltaText(before.order_discount, after.order_discount)).toBe('0.000')
    expect(deltaText(before.order_tax, after.order_tax)).toBe('0.000')
    expect(deltaText(before.order_tip, after.order_tip)).toBe('0.000')
    expect(deltaText(before.order_delivery_fee, after.order_delivery_fee)).toBe('0.000')
    expect(deltaText(before.order_service_amount, after.order_service_amount)).toBe('0.000')
    expect(deltaText(before.sale_service_amount, after.sale_service_amount)).toBe('0.000')
    expect(deltaText(before.service_charge_lines, after.service_charge_lines)).toBe('0.000')
    expect(deltaText(before.payments_total, after.payments_total)).toBe('0.000')
    expect(deltaText(before.refunds_total, after.refunds_total)).toBe('0.000')
    expect(after.payments_count - before.payments_count).toBe(0)
    expect(after.refunds_count - before.refunds_count).toBe(0)
    expect(deltaText(before.drawer_expected, after.drawer_expected)).toBe('0.000')
    expect(deltaText(before.receivable, after.receivable)).toBe('0.000')
    expect(deltaText(before.customer_credit, after.customer_credit)).toBe('0.000')
    expect(deltaText(before.stock_quantity, after.stock_quantity)).toBe('0.000')
    expect(deltaText(before.stock_valuation, after.stock_valuation)).toBe('0.000')
    expect(after.stock_movements - before.stock_movements).toBe(0)
    expect(deltaText(before.gl_debit, after.gl_debit)).toBe('0.000')
    expect(deltaText(before.gl_credit, after.gl_credit)).toBe('0.000')
    expect(after.gl_entries - before.gl_entries).toBe(0)
    expect(after.sales_documents - before.sales_documents).toBe(0)
    expect(after.return_documents - before.return_documents).toBe(0)
    expect(after.void_documents - before.void_documents).toBe(0)
    expect(after.payment_documents - before.payment_documents).toBe(0)
    expect(after.refund_documents - before.refund_documents).toBe(0)
    expect(after.sale_item_documents - before.sale_item_documents).toBe(0)
    expect(after.order_documents - before.order_documents).toBe(0)
    expect(after.order_item_documents - before.order_item_documents).toBe(0)

    // After collection the covered allocation no longer contributes preparation.
    const collectedEvidence = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order1Id)
      if (!loaded) throw new Error('Missing order evidence')
      return evaluateOrderReadiness(loaded.order).coverage.length
    })
    expect(collectedEvidence).toBe(0)
  })
})
