/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as splitRoute } from '../restaurant-orders/[id]/split/route'
import { POST as removeServiceChargeRoute } from '../restaurant-orders/[id]/service-charge/remove/route'

interface BillJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  total: string
  serviceAmount: string | null
  serviceBase: string | null
  serviceRateBps: number | null
  servicePolicyRevision: number | null
}

interface PartRow {
  id: string
  part_no: number
  mode: string
  total: string
  tip_amount: string
}

async function resetPolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=true, service_charge_rate_bps=1000,
      service_charge_revision=1, service_charge_updated_at=now() where id=$1`,
    [f.a.tenantId],
  )
}

async function createBill(quantity = 8): Promise<BillJson> {
  const tableId = crypto.randomUUID()
  await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: f.openings[0].id,
    items: [{
      itemId: f.a1.line.itemId, itemName: 'Hummus', quantity, unitPrice: '1.250',
      notes: null, modifiers: [],
    }],
  }))
  if (response.status !== 200) throw new Error('Could not create the bill: ' + response.status)
  return await response.json() as BillJson
}

function remove(orderId: string, body: unknown, key?: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key ?? crypto.randomUUID()
  return removeServiceChargeRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
      method: 'POST', headers, body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

function split(orderId: string, body: object) {
  return splitRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function confirmSplit(bill: BillJson, partCount = 2) {
  const draft = { mode: 'equal', partCount }
  const preview = await split(bill.id, { ...draft, action: 'preview', expectedUpdatedAt: bill.updatedAt })
  expect(preview.status).toBe(200)
  const { previewDigest } = await preview.json()
  const confirmed = await split(bill.id, {
    ...draft, action: 'confirm', expectedUpdatedAt: bill.updatedAt, previewDigest,
  })
  expect(confirmed.status).toBe(200)
  return await confirmed.json() as { updatedAt: string }
}

async function firstPart(orderId: string): Promise<PartRow> {
  const { rows } = await pg.query<PartRow>(
    `select id, part_no, mode, total, tip_amount from restaurant_bill_parts
     where tenant_id=$1 and order_id=$2 order by part_no asc limit 1`,
    [f.a.tenantId, orderId],
  )
  return rows[0]
}

async function insertPartSale(bill: BillJson, part: PartRow) {
  const saleId = crypto.randomUUID()
  await pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
       restaurant_order_type, restaurant_bill_part_id, restaurant_part_no, restaurant_part_count,
       restaurant_part_mode, restaurant_allocated_total, restaurant_allocated_tip, restaurant_added_tip,
       restaurant_loyalty_reduction, restaurant_receipt_evidence, status, is_return, total, paid_amount,
       payment_method, created_by)
     values ($1,$2,$3,$4,$5,$6,'dine_in',$7,$8,2,$9,$10,$11,0,0,'{}'::jsonb,'pending',false,$10,'0.000','credit',$12)`,
    [
      saleId, f.a.tenantId, 'INV-' + saleId, f.a1.branchId, bill.id, bill.orderNo,
      part.id, part.part_no, part.mode, part.total, part.tip_amount, f.cashier,
    ],
  )
  return saleId
}

async function insertWholeSale(bill: BillJson, input: {
  paidAmount: string
  status: 'pending' | 'partial' | 'completed'
  paymentMethod: 'cash' | 'credit'
}) {
  const saleId = crypto.randomUUID()
  await pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
       restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
     values ($1,$2,$3,$4,$5,$6,'dine_in',$7,$8,$9,$10,false,$11,$12)`,
    [
      saleId, f.a.tenantId, 'INV-' + saleId, f.a1.branchId, bill.id, bill.orderNo,
      bill.subtotal, bill.total, input.paidAmount, input.status, input.paymentMethod, f.cashier,
    ],
  )
  return saleId
}

async function insertAttempt(bill: BillJson, state: string) {
  const attemptId = crypto.randomUUID()
  await pg.query(
    `insert into pos_payment_attempts
       (id, tenant_id, branch_id, restaurant_order_id, attempt_key, actor, terms, amount, currency, state)
     values ($1,$2,$3,$4,$5,$6,'{}'::jsonb,$7,'KWD',$8)`,
    [attemptId, f.a.tenantId, f.a1.branchId, bill.id, crypto.randomUUID(), f.cashier, bill.total, state],
  )
  return attemptId
}

async function serviceState(orderId: string) {
  const { rows } = await pg.query<{
    service_amount: string | null; service_removal_id: string | null; total: string
  }>(`select service_amount, service_removal_id, total from restaurant_orders where id=$1`, [orderId])
  return rows[0]
}

async function removalActivities(orderId: string) {
  const { rows } = await pg.query(
    `select id from activity_logs where tenant_id=$1 and entity_id=$2
      and metadata->>'event'='service_charge_removed'`,
    [f.a.tenantId, orderId],
  )
  return rows
}

beforeEach(async () => {
  jest.clearAllMocks()
  await resetPolicy()
})

describe('service charge removal lifecycle guards', () => {
  it('refuses an active unpaid split and permits a fresh removal after its complete undo', async () => {
    const bill = await createBill()
    const confirmed = await confirmSplit(bill)
    const blocked = await remove(bill.id, {
      expectedUpdatedAt: confirmed.updatedAt, reason: 'Guest complaint',
    })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ code: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '1.000', service_removal_id: null,
    })

    const undone = await split(bill.id, {
      action: 'undo', expectedUpdatedAt: confirmed.updatedAt,
    })
    expect(undone.status).toBe(200)
    const afterUndo = await undone.json()
    expect(afterUndo.split).toBeNull()

    const accepted = await remove(bill.id, {
      expectedUpdatedAt: afterUndo.updatedAt, reason: 'Guest complaint',
    })
    expect(accepted.status).toBe(200)
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '0.000', service_removal_id: expect.any(String),
    })
    expect(await removalActivities(bill.id)).toHaveLength(1)
  })

  it('refuses an issued split with the payment refusal before the unpaid-split refusal', async () => {
    const bill = await createBill()
    const confirmed = await confirmSplit(bill)
    const part = await firstPart(bill.id)
    await insertPartSale(bill, part)

    const refused = await remove(bill.id, {
      expectedUpdatedAt: confirmed.updatedAt, reason: 'Guest complaint',
    })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '1.000', service_removal_id: null,
    })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses invoice on account, partial collection and completed payment', async () => {
    const scenarios: Array<{ paidAmount: string; status: 'pending' | 'partial' | 'completed'; paymentMethod: 'cash' | 'credit' }> = [
      { paidAmount: '0.000', status: 'pending', paymentMethod: 'credit' },
      { paidAmount: '2.000', status: 'partial', paymentMethod: 'cash' },
      { paidAmount: '11.000', status: 'completed', paymentMethod: 'cash' },
    ]
    for (const scenario of scenarios) {
      const bill = await createBill()
      const saleId = await insertWholeSale(bill, scenario)
      if (scenario.status === 'completed') {
        await pg.query("update restaurant_orders set status='completed', sale_id=$1 where id=$2",
          [saleId, bill.id])
      }
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
      expect((await serviceState(bill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toEqual([])
    }
  })

  it('refuses closed and cancelled bills', async () => {
    for (const status of ['closed', 'cancelled'] as const) {
      const bill = await createBill()
      await pg.query('update restaurant_orders set status=$1 where id=$2', [status, bill.id])
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_BILL_CLOSED' })
      expect((await serviceState(bill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toEqual([])
    }
  })

  it('refuses removal when the branch shift is closed', async () => {
    const bill = await createBill()
    const { rows: shifts } = await pg.query<{ id: string }>(
      `select id from pos_opening_entries where tenant_id=$1 and branch_id=$2 and status='open'`,
      [f.a.tenantId, f.a1.branchId],
    )
    expect(shifts.length).toBeGreaterThan(0)
    for (const shift of shifts) {
      await pg.query("update pos_opening_entries set status='closed' where id=$1", [shift.id])
    }
    try {
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SHIFT_NOT_OPEN' })
      expect((await serviceState(bill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toEqual([])
    } finally {
      for (const shift of shifts) {
        await pg.query("update pos_opening_entries set status='open' where id=$1", [shift.id])
      }
    }
  })

  it.each(['pending', 'review', 'approved'])(
    'refuses removal while a payment attempt is protected in the %s state',
    async (state) => {
      const bill = await createBill()
      await insertAttempt(bill, state)
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })
      expect((await serviceState(bill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(bill.id)).toEqual([])
    },
  )

  it('allows removal when the only attempt is declined', async () => {
    const bill = await createBill()
    await insertAttempt(bill, 'declined')
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(response.status).toBe(200)
    expect(await removalActivities(bill.id)).toHaveLength(1)
  })

  it('hides an order of a branch outside the actor scope', async () => {
    const bill = await createBill()
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.otherBranch, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'manager', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(response.status).toBe(404)
    expect((await serviceState(bill.id)).service_removal_id).toBeNull()
    expect(await removalActivities(bill.id)).toEqual([])
  })
})
