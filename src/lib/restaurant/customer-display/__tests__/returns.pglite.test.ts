/** @jest-environment node */
/**
 * Station 021 (US5, T067, AC-048..AC-050, AC-098, AC-103, T072, T075) — return
 * evidence, cumulative returns, ambiguity, cross-branch returns and lineKind
 * (PGlite).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { cover, seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { authWithCompany } from '@/lib/auth'
import { restaurantOrders } from '@/lib/db/schema'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import {
  loadCustomerDisplayEvidence,
  loadSingleOrderEvidence,
} from '@/lib/restaurant/customer-display/evidence'
import { evaluateOrderReadiness, type Portion } from '@/lib/restaurant/customer-display/projection'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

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
type OrderType = 'takeaway' | 'dine_in' | 'delivery' | 'drive_through'
type SeedBatch = {
  batchNo: number
  status?: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled'
  createdAt?: string
  items: ReadonlyArray<{ lineIndex: number; submittedQuantity: number; status: Portion['status'] }>
}

let fixture: Fixture
let owner: string
let displayCredential: string
let branchSequence = 0
let orderSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0009' + String(orderSequence).padStart(2, '0')
}

function formatMills(mills: number): string {
  return Math.floor(mills / 1000) + '.' + String(mills % 1000).padStart(3, '0')
}

async function tenantMenuItem(tenantId: string): Promise<{ id: string; name: string }> {
  const result = await pg.query<{ id: string; name: string }>(
    `select id::text as id, name from items where tenant_id = $1 order by id limit 1`,
    [tenantId],
  )
  const item = result.rows[0]
  if (!item) throw new Error('Missing menu item')
  return item
}

async function createRestaurantBranch(tenantId: string): Promise<string> {
  const code = 'CDR' + String(++branchSequence).padStart(4, '0')
  const activity = await pg.query<{ id: string }>(
    `select id::text as id from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true limit 1`,
    [tenantId],
  )
  const activityId = activity.rows[0]?.id
  if (!activityId) throw new Error('Missing restaurant activity')
  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1,$2,$3,$4,$5,false,true,'kds')`,
    [branchId, tenantId, activityId, code, code],
  )
  return branchId
}

async function seedOrder(options: {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: OrderType
  status?: string
  lines: ReadonlyArray<{ quantity: number; unitPrice: string }>
  batches?: readonly SeedBatch[]
}) {
  const {
    tenantId, branchId, orderNo, orderType = 'takeaway', status = 'closed',
    lines, batches = [],
  } = options
  const item = await tenantMenuItem(tenantId)
  const orderId = randomUUID()
  const subtotalMills = lines.reduce(
    (sum, line) => sum + Math.round(Number(line.unitPrice) * 1000) * line.quantity,
    0,
  )
  const subtotal = formatMills(subtotalMills)
  await pg.query(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, order_no, order_type, status, subtotal, total, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [orderId, tenantId, branchId, orderNo, orderType, status, subtotal, subtotal, owner],
  )
  const lineIds: string[] = []
  const lineRows: Array<{
    id: string; itemId: string; itemName: string; quantity: number; unitPrice: string; lineTotal: string
  }> = []
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
    const lineTotal = formatMills(Math.round(Number(line.unitPrice) * 1000) * line.quantity)
    lineRows.push({
      id: lineId, itemId: item.id, itemName: item.name,
      quantity: line.quantity, unitPrice: line.unitPrice, lineTotal,
    })
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [lineId, tenantId, orderId, item.id, item.name, line.quantity, line.unitPrice],
    )
  }
  const batchIds: string[] = []
  const allocationIds: string[] = []
  for (const batch of batches) {
    const batchId = randomUUID()
    const createdAt = batch.createdAt ?? new Date(Date.now() - (10 - batch.batchNo) * 60_000).toISOString()
    batchIds.push(batchId)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz)`,
      [batchId, tenantId, orderId, batch.batchNo, batch.status ?? 'preparing', createdAt],
    )
    for (const allocation of batch.items) {
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          allocationId, tenantId, batchId, lineIds[allocation.lineIndex],
          allocation.submittedQuantity, allocation.status,
        ],
      )
    }
  }
  return { orderId, lineIds, lineRows, batchIds, allocationIds, subtotal, total: subtotal, orderType }
}

async function insertSaleRow(input: {
  tenantId: string
  branchId: string
  invoiceNo: string
  subtotal: string
  total: string
  restaurantOrderId?: string | null
  isReturn?: boolean
  returnAgainst?: string | null
  originalBranchId?: string | null
  serviceAmount?: string | null
  status?: string
}): Promise<string> {
  const id = randomUUID()
  const isReturn = input.isReturn ?? false
  await pg.query(
    `insert into sales
       (id, tenant_id, branch_id, invoice_no, subtotal, total, status, is_return,
        return_against, original_branch_id, restaurant_order_id, paid_amount, payment_method, service_amount)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'cash',$13)`,
    [
      id, input.tenantId, input.branchId, input.invoiceNo, input.subtotal, input.total,
      input.status ?? 'completed', isReturn, input.returnAgainst ?? null,
      input.originalBranchId ?? null, input.restaurantOrderId ?? null,
      isReturn ? '0.000' : input.total, input.serviceAmount ?? null,
    ],
  )
  if (input.restaurantOrderId && !isReturn) {
    await pg.query(
      `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
      [id, input.tenantId, input.restaurantOrderId],
    )
  }
  return id
}

async function insertSaleItem(input: {
  tenantId: string
  saleId: string
  itemId?: string | null
  itemName: string
  quantity: string
  unitPrice: string
  total: string
  originalSaleItemId?: string | null
  restaurantOrderItemId?: string | null
  lineKind?: 'goods' | 'service_charge' | null
}): Promise<string> {
  const id = randomUUID()
  await pg.query(
    `insert into sale_items
       (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
        discount, tax, tax_amount, tax_rate, original_sale_item_id, line_kind, restaurant_order_item_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,0,0,0,0,$9,$10,$11)`,
    [
      id, input.tenantId, input.saleId, input.itemId ?? null, input.itemName,
      input.quantity, input.unitPrice, input.total,
      input.originalSaleItemId ?? null, input.lineKind ?? null,
      input.restaurantOrderItemId ?? null,
    ],
  )
  return id
}

async function issueDisplay(tenantId: string, userId: string, branchId: string): Promise<string> {
  await withTenant(asUser(tenantId, userId), db =>
    saveDisplayPolicy(db, tenantId, userId, updateDisplayPolicy.parse({
      branchId,
      enabled: true,
      orderTypes: ['takeaway', 'dine_in', 'delivery'],
      expectedRevision: 0,
    })),
  )
  const issued = await withTenant(asUser(tenantId, userId), db =>
    registerCustomerDisplay(db, tenantId, userId, {
      branchId,
      label: 'Returns Board',
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Display activation failed')
  return activated.credential
}

async function readBoard(credential: string) {
  const board = await withCustomerDisplay(credential, async (db, scope) =>
    buildGuestBoardSnapshot(scope, await loadCustomerDisplayEvidence(
      db, scope.tenantId, scope.branchId, scope.orderTypes,
    )),
  )
  if (!board) throw new Error('Display unauthorized')
  return assertGuestBoard(board)
}

async function evidenceState(tenantId: string, branchId: string, orderId: string) {
  return withTenant(asUser(tenantId, owner), async db => {
    const orders = await loadCustomerDisplayEvidence(db, tenantId, branchId, ['takeaway', 'dine_in', 'delivery'])
    const order = orders.find(entry => entry.id === orderId)
    if (!order) return null
    return {
      order,
      evaluation: evaluateOrderReadiness(order),
    }
  })
}

async function expectReturnNotAmbiguous(tenantId: string, branchId: string, orderId: string) {
  const loaded = await withTenant(asUser(tenantId, owner), db =>
    loadSingleOrderEvidence(db, tenantId, branchId, orderId),
  )
  if (!loaded) throw new Error('Missing order evidence')
  expect(loaded.order.returnAmbiguous).not.toBe(true)
  expect(loaded.order.items.length).toBeGreaterThan(0)
  for (const line of loaded.order.items) {
    expect(line.returnAmbiguous).not.toBe(true)
  }
}

async function seedInvoiceForOrder(input: {
  tenantId: string
  branchId: string
  order: Awaited<ReturnType<typeof seedOrder>>
  invoiceNo: string
}): Promise<{
  saleId: string
  itemIds: string[]
}> {
  const { tenantId, branchId, order, invoiceNo } = input
  const saleId = await insertSaleRow({
    tenantId, branchId, invoiceNo,
    subtotal: order.subtotal, total: order.total,
    restaurantOrderId: order.orderId,
  })
  const itemIds: string[] = []
  for (const line of order.lineRows) {
    itemIds.push(await insertSaleItem({
      tenantId, saleId, itemId: line.itemId, itemName: line.itemName,
      quantity: line.quantity.toFixed(3), unitPrice: line.unitPrice, total: line.lineTotal,
      restaurantOrderItemId: line.id,
      lineKind: 'goods',
    }))
  }
  return { saleId, itemIds }
}

async function recordReturn(input: {
  tenantId: string
  branchId: string
  originalBranchId?: string
  orderId: string
  originalSaleId: string
  originalItemId: string
  restaurantOrderItemId: string
  itemId: string
  itemName: string
  quantity: string
  unitPrice: string
  total: string
  invoiceNo: string
}): Promise<string> {
  const saleId = await insertSaleRow({
    tenantId: input.tenantId,
    branchId: input.branchId,
    invoiceNo: input.invoiceNo,
    subtotal: input.total,
    total: input.total,
    restaurantOrderId: input.orderId,
    isReturn: true,
    returnAgainst: input.originalSaleId,
    originalBranchId: input.originalBranchId ?? input.branchId,
  })
  await insertSaleItem({
    tenantId: input.tenantId,
    saleId,
    itemId: input.itemId,
    itemName: input.itemName,
    quantity: input.quantity,
    unitPrice: input.unitPrice,
    total: input.total,
    originalSaleItemId: input.originalItemId,
    restaurantOrderItemId: input.restaurantOrderItemId,
    lineKind: 'goods',
  })
  return saleId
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
  displayCredential = await issueDisplay(fixture.a.tenantId, owner, fixture.a1.branchId)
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

describe('restaurant customer display return evidence (T067)', () => {
  it('AC-048: full return of the preparing KWD 2.500 line leaves only the ready KWD 5.000 line and never exposes a return invoice number', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [
        { quantity: 1, unitPrice: '5.000' },
        { quantity: 1, unitPrice: '2.500' },
      ],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'preparing', items: [{ lineIndex: 1, submittedQuantity: 1, status: 'preparing' }] },
      ],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId, order, invoiceNo: 'INV-CD-RET-' + orderNo,
    })
    const returnInvoiceNo = 'RTN-CD-B-' + orderNo
    const returnSaleId = await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[1]!,
      restaurantOrderItemId: order.lineRows[1]!.id,
      itemId: order.lineRows[1]!.itemId, itemName: order.lineRows[1]!.itemName,
      quantity: '-1.000', unitPrice: '2.500', total: '-2.500',
      invoiceNo: returnInvoiceNo,
    })

    const state = await evidenceState(tenantId, branchId, order.orderId)
    expect(state?.order.commercial).toBe('live')
    expect(state?.evaluation.state).toBe('ready')
    expect(state?.evaluation.coverage.length).toBe(1)
    expect(state?.evaluation.coverage[0]?.restaurantOrderItemId).toBe(order.lineIds[0])
    expect(state?.order.items.find(line => line.id === order.lineIds[1])?.returnedQuantity).toBe(1)

    const board = await readBoard(displayCredential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)
    const raw = JSON.stringify(board)
    expect(raw.includes(returnInvoiceNo)).toBe(false)
    expect(raw.includes(returnSaleId)).toBe(false)
  })

  it('AC-048 sibling: full return of the ready line leaves the preparing line and keeps the order Preparing', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [
        { quantity: 1, unitPrice: '5.000' },
        { quantity: 1, unitPrice: '2.500' },
      ],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'preparing', items: [{ lineIndex: 1, submittedQuantity: 1, status: 'preparing' }] },
      ],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId, order, invoiceNo: 'INV-CD-RETA-' + orderNo,
    })
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[0]!,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '5.000', total: '-5.000',
      invoiceNo: 'RTN-CD-A-' + orderNo,
    })

    const state = await evidenceState(tenantId, branchId, order.orderId)
    expect(state?.evaluation.state).toBe('preparing')
    expect(state?.evaluation.coverage.length).toBe(1)
    expect(state?.evaluation.coverage[0]?.restaurantOrderItemId).toBe(order.lineIds[1])
    const board = await readBoard(displayCredential)
    expect(board.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(board.ready.includes(orderNo)).toBe(false)
  })

  it('plan §10.4: returning one equivalent unit of a 3-unit Ready line leaves two equivalent Ready units', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [{ quantity: 3, unitPrice: '1.000' }],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 3, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
      ],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId, order, invoiceNo: 'INV-CD-PART3-' + orderNo,
    })
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[0]!,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '1.000', total: '-1.000',
      invoiceNo: 'RTN-CD-PART3-' + orderNo,
    })

    const state = await evidenceState(tenantId, branchId, order.orderId)
    expect(state?.evaluation.state).toBe('ready')
    expect(state?.evaluation.coverage.length).toBe(2)
    expect(state?.evaluation.coverage.reduce((sum, entry) => sum + entry.coveredQuantity, 0)).toBe(2)
    const board = await readBoard(displayCredential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
  })

  it('AC-098: a partial return across indistinguishable Ready and Preparing portions withholds the whole order', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [{ quantity: 2, unitPrice: '3.000' }],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'preparing', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }] },
      ],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId, order, invoiceNo: 'INV-CD-AMB-' + orderNo,
    })
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[0]!,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '3.000', total: '-3.000',
      invoiceNo: 'RTN-CD-AMB-' + orderNo,
    })

    const state = await evidenceState(tenantId, branchId, order.orderId)
    expect(state?.evaluation.state).toBe('inactive')
    expect(state?.evaluation.coverage.length).toBe(0)
    await expectReturnNotAmbiguous(tenantId, branchId, order.orderId)
    const board = await readBoard(displayCredential)
    expect(board.preparing.includes(orderNo)).toBe(false)
    expect(board.ready.includes(orderNo)).toBe(false)
  })

  it('AC-098 mixed: partial returns over Ready+unsent and Ready+collected portions are both withheld', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    // Ready + unsent portion.
    const unsentNo = nextOrderNo()
    const unsentOrder = await seedOrder({
      tenantId, branchId, orderNo: unsentNo, status: 'closed',
      lines: [{ quantity: 2, unitPrice: '2.000' }],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
      ],
    })
    const unsentInvoice = await seedInvoiceForOrder({
      tenantId, branchId, order: unsentOrder, invoiceNo: 'INV-CD-UNSENT-' + unsentNo,
    })
    await recordReturn({
      tenantId, branchId, orderId: unsentOrder.orderId,
      originalSaleId: unsentInvoice.saleId, originalItemId: unsentInvoice.itemIds[0]!,
      restaurantOrderItemId: unsentOrder.lineRows[0]!.id,
      itemId: unsentOrder.lineRows[0]!.itemId, itemName: unsentOrder.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '2.000', total: '-2.000',
      invoiceNo: 'RTN-CD-UNSENT-' + unsentNo,
    })
    const unsentState = await evidenceState(tenantId, branchId, unsentOrder.orderId)
    expect(unsentState?.evaluation.state).toBe('inactive')
    expect(unsentState?.evaluation.coverage.length).toBe(0)
    await expectReturnNotAmbiguous(tenantId, branchId, unsentOrder.orderId)

    // Ready + collected portion.
    const collectedNo = nextOrderNo()
    const collectedOrder = await seedOrder({
      tenantId, branchId, orderNo: collectedNo, status: 'closed',
      lines: [{ quantity: 2, unitPrice: '2.000' }],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
      ],
    })
    await cover(pg, {
      tenantId, branchId, orderId: collectedOrder.orderId, userId: owner,
      batchId: collectedOrder.batchIds[1]!, lineId: collectedOrder.lineIds[0]!,
      allocationId: collectedOrder.allocationIds[1]!,
    }, true, 1, 'b')
    const collectedInvoice = await seedInvoiceForOrder({
      tenantId, branchId, order: collectedOrder, invoiceNo: 'INV-CD-COLL-READY-' + collectedNo,
    })
    await recordReturn({
      tenantId, branchId, orderId: collectedOrder.orderId,
      originalSaleId: collectedInvoice.saleId, originalItemId: collectedInvoice.itemIds[0]!,
      restaurantOrderItemId: collectedOrder.lineRows[0]!.id,
      itemId: collectedOrder.lineRows[0]!.itemId, itemName: collectedOrder.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '2.000', total: '-2.000',
      invoiceNo: 'RTN-CD-COLL-READY-' + collectedNo,
    })
    const collectedState = await evidenceState(tenantId, branchId, collectedOrder.orderId)
    expect(collectedState?.evaluation.state).toBe('inactive')
    expect(collectedState?.evaluation.coverage.length).toBe(0)
    await expectReturnNotAmbiguous(tenantId, branchId, collectedOrder.orderId)

    const board = await readBoard(displayCredential)
    for (const number of [unsentNo, collectedNo]) {
      expect(board.preparing.includes(number)).toBe(false)
      expect(board.ready.includes(number)).toBe(false)
    }
  })

  it('AC-049: cumulative returns covering all merchandise hide the number even while kitchen ticket rows remain', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [
        { quantity: 1, unitPrice: '5.000' },
        { quantity: 1, unitPrice: '2.500' },
      ],
      batches: [
        { batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] },
        { batchNo: 2, status: 'ready', items: [{ lineIndex: 1, submittedQuantity: 1, status: 'ready' }] },
      ],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId, order, invoiceNo: 'INV-CD-FULL-' + orderNo,
    })
    const returnNoA = 'RTN-CD-FULL-A-' + orderNo
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[0]!,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '5.000', total: '-5.000', invoiceNo: returnNoA,
    })
    const afterFirst = await evidenceState(tenantId, branchId, order.orderId)
    expect(afterFirst?.evaluation.state).toBe('ready')

    const returnNoB = 'RTN-CD-FULL-B-' + orderNo
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[1]!,
      restaurantOrderItemId: order.lineRows[1]!.id,
      itemId: order.lineRows[1]!.itemId, itemName: order.lineRows[1]!.itemName,
      quantity: '-1.000', unitPrice: '2.500', total: '-2.500', invoiceNo: returnNoB,
    })
    const afterAll = await evidenceState(tenantId, branchId, order.orderId)
    expect(afterAll?.evaluation.state).toBe('inactive')
    expect(afterAll?.evaluation.coverage.length).toBe(0)
    const kitchen = await pg.query<{ count: number }>(
      `select count(*)::int as count from kitchen_order_items koi
         join kitchen_orders ko on ko.tenant_id = koi.tenant_id and ko.id = koi.kitchen_order_id
        where koi.tenant_id = $1 and ko.restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(kitchen.rows[0]?.count)).toBe(2)
    const board = await readBoard(displayCredential)
    expect(board.preparing.includes(orderNo)).toBe(false)
    expect(board.ready.includes(orderNo)).toBe(false)
    const raw = JSON.stringify(board)
    expect(raw.includes(returnNoA)).toBe(false)
    expect(raw.includes(returnNoB)).toBe(false)
  })

  it('AC-103: voiding a return recalculates eligibility while collected or served work is never resurrected', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    // Active ready work returns when its only return is voided.
    const activeNo = nextOrderNo()
    const activeOrder = await seedOrder({
      tenantId, branchId, orderNo: activeNo, status: 'closed',
      lines: [{ quantity: 1, unitPrice: '3.000' }],
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    const activeInvoice = await seedInvoiceForOrder({
      tenantId, branchId, order: activeOrder, invoiceNo: 'INV-CD-VOIDRET-' + activeNo,
    })
    const activeReturn = await recordReturn({
      tenantId, branchId, orderId: activeOrder.orderId,
      originalSaleId: activeInvoice.saleId, originalItemId: activeInvoice.itemIds[0]!,
      restaurantOrderItemId: activeOrder.lineRows[0]!.id,
      itemId: activeOrder.lineRows[0]!.itemId, itemName: activeOrder.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '3.000', total: '-3.000',
      invoiceNo: 'RTN-CD-VOIDRET-' + activeNo,
    })
    expect((await evidenceState(tenantId, branchId, activeOrder.orderId))?.evaluation.state).toBe('inactive')
    expect((await readBoard(displayCredential)).ready.includes(activeNo)).toBe(false)

    await pg.query(
      `update sales set status = 'void', voided_at = now(), void_reason = 'Return cancelled'
        where tenant_id = $1 and id = $2`,
      [tenantId, activeReturn],
    )
    await withTenant(asUser(tenantId, owner), db =>
      syncOrderReadiness(db, tenantId, branchId, activeOrder.orderId),
    )
    const restored = await evidenceState(tenantId, branchId, activeOrder.orderId)
    expect(restored?.evaluation.state).toBe('ready')
    expect(restored?.evaluation.coverage.length).toBe(1)
    expect((await readBoard(displayCredential)).ready.includes(activeNo)).toBe(true)

    // Served work stays hidden even after its return is voided.
    const servedNo = nextOrderNo()
    const servedOrder = await seedOrder({
      tenantId, branchId, orderNo: servedNo, status: 'closed',
      lines: [{ quantity: 1, unitPrice: '2.000' }],
      batches: [{ batchNo: 1, status: 'served', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'served' }] }],
    })
    const servedInvoice = await seedInvoiceForOrder({
      tenantId, branchId, order: servedOrder, invoiceNo: 'INV-CD-SERVED-' + servedNo,
    })
    const servedReturn = await recordReturn({
      tenantId, branchId, orderId: servedOrder.orderId,
      originalSaleId: servedInvoice.saleId, originalItemId: servedInvoice.itemIds[0]!,
      restaurantOrderItemId: servedOrder.lineRows[0]!.id,
      itemId: servedOrder.lineRows[0]!.itemId, itemName: servedOrder.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '2.000', total: '-2.000',
      invoiceNo: 'RTN-CD-SERVED-' + servedNo,
    })
    await pg.query(
      `update sales set status = 'void', voided_at = now(), void_reason = 'Return cancelled'
        where tenant_id = $1 and id = $2`,
      [tenantId, servedReturn],
    )
    const servedState = await evidenceState(tenantId, branchId, servedOrder.orderId)
    expect(servedState?.evaluation.state).toBe('inactive')
    expect(servedState?.evaluation.coverage.length).toBe(0)

    // Collected work stays hidden even after its return is voided.
    const collectedNo = nextOrderNo()
    const collectedOrder = await seedOrder({
      tenantId, branchId, orderNo: collectedNo, status: 'closed',
      lines: [{ quantity: 1, unitPrice: '2.000' }],
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    await cover(pg, {
      tenantId, branchId, orderId: collectedOrder.orderId, userId: owner,
      batchId: collectedOrder.batchIds[0]!, lineId: collectedOrder.lineIds[0]!,
      allocationId: collectedOrder.allocationIds[0]!,
    }, true, 1, 'c')
    const collectedInvoice = await seedInvoiceForOrder({
      tenantId, branchId, order: collectedOrder, invoiceNo: 'INV-CD-COLLECTED-' + collectedNo,
    })
    const collectedReturn = await recordReturn({
      tenantId, branchId, orderId: collectedOrder.orderId,
      originalSaleId: collectedInvoice.saleId, originalItemId: collectedInvoice.itemIds[0]!,
      restaurantOrderItemId: collectedOrder.lineRows[0]!.id,
      itemId: collectedOrder.lineRows[0]!.itemId, itemName: collectedOrder.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '2.000', total: '-2.000',
      invoiceNo: 'RTN-CD-COLLECTED-' + collectedNo,
    })
    await pg.query(
      `update sales set status = 'void', voided_at = now(), void_reason = 'Return cancelled'
        where tenant_id = $1 and id = $2`,
      [tenantId, collectedReturn],
    )
    const collectedState = await evidenceState(tenantId, branchId, collectedOrder.orderId)
    expect(collectedState?.evaluation.state).toBe('inactive')
    expect(collectedState?.evaluation.coverage.length).toBe(0)

    const board = await readBoard(displayCredential)
    expect(board.ready.includes(servedNo)).toBe(false)
    expect(board.preparing.includes(servedNo)).toBe(false)
    expect(board.ready.includes(collectedNo)).toBe(false)
    expect(board.preparing.includes(collectedNo)).toBe(false)
  })

  it('T072 / plan §10.5: a return recorded in Branch B hides the Branch A order, keeps select-only access, restores app.branch_ids and leaks no Branch B facts', async () => {
    const tenantId = fixture.a.tenantId
    const branchA = await createRestaurantBranch(tenantId)
    const branchB = await createRestaurantBranch(tenantId)
    const credential = await issueDisplay(tenantId, owner, branchA)
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId: branchA, orderNo, status: 'closed',
      lines: [{ quantity: 1, unitPrice: '4.000' }],
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    const invoice = await seedInvoiceForOrder({
      tenantId, branchId: branchA, order, invoiceNo: 'INV-CD-CROSS-' + orderNo,
    })
    const returnInvoiceNo = 'RTN-CD-CROSS-' + orderNo
    const returnSaleId = await recordReturn({
      tenantId, branchId: branchB, originalBranchId: branchA,
      orderId: order.orderId,
      originalSaleId: invoice.saleId, originalItemId: invoice.itemIds[0]!,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '4.000', total: '-4.000',
      invoiceNo: returnInvoiceNo,
    })

    const result = await withCustomerDisplay(credential, async (db, scope) => {
      const keys = Object.keys(db)
      const orders = await loadCustomerDisplayEvidence(db, scope.tenantId, scope.branchId, scope.orderTypes)
      const board = buildGuestBoardSnapshot(scope, orders)
      const settingRows = await db.select({
        value: sql<string>`current_setting('app.branch_ids', true)`,
      }).from(restaurantOrders).limit(1)
      return { keys, orders, board, setting: settingRows[0]?.value ?? null, scopeBranch: scope.branchId }
    })
    expect(result).not.toBeNull()
    if (!result) throw new Error('Display unauthorized')
    expect(result.keys).toEqual(['select'])
    expect(result.scopeBranch).toBe(branchA)
    expect(result.setting).toBe(branchA)

    const board = assertGuestBoard(result.board)
    expect(board.preparing.includes(orderNo)).toBe(false)
    expect(board.ready.includes(orderNo)).toBe(false)
    const orderEvidence = result.orders.find(entry => entry.id === order.orderId)
    expect(orderEvidence?.commercial).toBe('live')
    expect(orderEvidence ? evaluateOrderReadiness(orderEvidence).state : 'missing').toBe('inactive')

    const raw = JSON.stringify(board)
    const decodedCursor = Buffer.from(board.cursor, 'base64url').toString('utf8')
    for (const forbidden of [
      branchA, branchB, branchB.slice(0, 8), returnInvoiceNo, returnSaleId,
      invoice.saleId, order.orderId,
    ]) {
      expect(raw.includes(forbidden)).toBe(false)
      expect(decodedCursor.includes(forbidden)).toBe(false)
    }

    // Fail closed when the select-only handle has no branch-elevation capability.
    const selectOnly = await withTenant(asUser(tenantId, owner), async db => {
      const handle = { select: db.select.bind(db) }
      const orders = await loadCustomerDisplayEvidence(
        handle as unknown as Parameters<typeof loadCustomerDisplayEvidence>[0],
        tenantId, branchA, ['takeaway', 'dine_in', 'delivery'],
      )
      const orderEvidence = orders.find(entry => entry.id === order.orderId)
      const failClosedBoard = buildGuestBoardSnapshot({
        tenantId, branchId: branchA, displayId: randomUUID(),
        orderTypes: ['takeaway', 'dine_in', 'delivery'], revision: 1,
      }, orders)
      return { orderEvidence, failClosedBoard }
    })
    expect(selectOnly.orderEvidence?.commercial).toBe('blocked')
    expect(selectOnly.orderEvidence ? evaluateOrderReadiness(selectOnly.orderEvidence).state : 'missing')
      .toBe('inactive')
    const failClosed = assertGuestBoard(selectOnly.failClosedBoard)
    expect(failClosed.preparing).toEqual([])
    expect(failClosed.ready).toEqual([])
  })

  it('T075 / AC-102: lineKind service_charge never becomes kitchen preparation or reduces merchandise readiness', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, status: 'closed',
      lines: [{ quantity: 1, unitPrice: '4.000' }],
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    const saleId = await insertSaleRow({
      tenantId, branchId, invoiceNo: 'INV-CD-SERVICE-' + orderNo,
      subtotal: '4.000', total: '4.150', restaurantOrderId: order.orderId,
      serviceAmount: '0.150',
    })
    const goodsItemId = await insertSaleItem({
      tenantId, saleId,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '1.000', unitPrice: '4.000', total: '4.000',
      restaurantOrderItemId: order.lineRows[0]!.id,
      lineKind: 'goods',
    })
    // The service line is not linked to any restaurant order line.
    await insertSaleItem({
      tenantId, saleId, itemId: null, itemName: 'Service charge',
      quantity: '1.000', unitPrice: '0.150', total: '0.150',
      lineKind: 'service_charge',
    })
    const serviceItem = await pg.query<{ id: string }>(
      `select id::text as id from sale_items where tenant_id = $1 and sale_id = $2 and line_kind = 'service_charge'`,
      [tenantId, saleId],
    )
    const serviceItemId = serviceItem.rows[0]?.id
    if (!serviceItemId) throw new Error('Missing service charge line')

    const serviceReturnSale = await insertSaleRow({
      tenantId, branchId, invoiceNo: 'RTN-CD-SERVICE-' + orderNo,
      subtotal: '-0.150', total: '-0.150', restaurantOrderId: order.orderId,
      isReturn: true, returnAgainst: saleId, originalBranchId: branchId,
      serviceAmount: '0.150',
    })
    await insertSaleItem({
      tenantId, saleId: serviceReturnSale, itemId: null, itemName: 'Service charge',
      quantity: '-1.000', unitPrice: '0.150', total: '-0.150',
      originalSaleItemId: serviceItemId, lineKind: 'service_charge',
    })

    const afterServiceReturn = await evidenceState(tenantId, branchId, order.orderId)
    expect(afterServiceReturn?.evaluation.state).toBe('ready')
    expect(afterServiceReturn?.evaluation.coverage.length).toBe(1)
    expect(afterServiceReturn?.evaluation.coverage[0]?.restaurantOrderItemId).toBe(order.lineIds[0])
    expect(afterServiceReturn?.evaluation.coverage[0]?.coveredQuantity).toBe(1)
    expect((await readBoard(displayCredential)).ready.includes(orderNo)).toBe(true)

    // Returning the goods in full hides the order even while the service charge is untouched.
    await recordReturn({
      tenantId, branchId, orderId: order.orderId,
      originalSaleId: saleId, originalItemId: goodsItemId,
      restaurantOrderItemId: order.lineRows[0]!.id,
      itemId: order.lineRows[0]!.itemId, itemName: order.lineRows[0]!.itemName,
      quantity: '-1.000', unitPrice: '4.000', total: '-4.000',
      invoiceNo: 'RTN-CD-GOODS-' + orderNo,
    })
    const afterGoodsReturn = await evidenceState(tenantId, branchId, order.orderId)
    expect(afterGoodsReturn?.evaluation.state).toBe('inactive')
    expect(afterGoodsReturn?.evaluation.coverage.length).toBe(0)
    const board = await readBoard(displayCredential)
    expect(board.ready.includes(orderNo)).toBe(false)
    expect(board.preparing.includes(orderNo)).toBe(false)
  })
})
