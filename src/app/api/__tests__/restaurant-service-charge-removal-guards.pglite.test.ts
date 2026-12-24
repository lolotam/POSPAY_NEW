/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, pay, request } from '@/lib/db/test-support/kitchen-settlement'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { insertPendingServicePart } from '@/lib/db/test-support/service-charge-fixture'
import {
  assertRemovedBillFinancials,
  type RemovedBillLedgerAccounts,
} from '@/lib/db/test-support/service-charge-removed-financials'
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

async function insertPendingOfflinePayment(bill: BillJson) {
  const { rows: [branch] } = await pg.query<{ activity_id: string }>(
    'select activity_id from branches where tenant_id=$1 and id=$2',
    [f.a.tenantId, f.a1.branchId],
  )
  const { rows: [opening] } = await pg.query<{ pos_profile_id: string }>(
    'select pos_profile_id from pos_opening_entries where tenant_id=$1 and id=$2',
    [f.a.tenantId, f.openings[0].id],
  )
  const deviceId = crypto.randomUUID()
  const credentialId = crypto.randomUUID()
  const grantId = crypto.randomUUID()
  const actionId = crypto.randomUUID()
  const snapshotId = crypto.randomUUID()
  const receiptPrefix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()
  const keyThumbprint = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
  const digest = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
  const offlineReceiptNo = 'OFF-' + receiptPrefix + '-00000001'

  await pg.query(
    `insert into pos_offline_devices
       (id, tenant_id, branch_id, activity_id, pos_profile_id, label, receipt_prefix,
        public_key, key_thumbprint, enrolled_by)
     values ($1,$2,$3,$4,$5,'Guard Register',$6,'{}'::jsonb,$7,$8)`,
    [deviceId, f.a.tenantId, f.a1.branchId, branch.activity_id, opening.pos_profile_id,
      receiptPrefix, keyThumbprint, f.cashier],
  )
  await pg.query(
    `insert into pos_offline_credentials
       (id, tenant_id, branch_id, device_id, user_id, credential_id, public_key,
        algorithm, user_handle, rp_id, origin)
     values ($1,$2,$3,$4,$5,$6,decode('01','hex'),-7,'h','kitchen-a.test','https://kitchen-a.test')`,
    [credentialId, f.a.tenantId, f.a1.branchId, deviceId, f.cashier, credentialId],
  )
  await pg.query(
    `insert into pos_offline_grants
       (id, tenant_id, branch_id, device_id, user_id, credential_id, credential_version,
        grant_version, signing_key_id, grant_digest, permissions, idle_minutes, expires_at)
     values ($1,$2,$3,$4,$5,$6,1,1,'current',$7,'["sale.create","order.complete"]'::jsonb,5,now()+interval '24 hours')`,
    [grantId, f.a.tenantId, f.a1.branchId, deviceId, f.cashier, credentialId, digest],
  )
  await pg.query(
    `insert into pos_offline_actions
       (id, tenant_id, branch_id, device_id, grant_id, user_id, pos_profile_id, pos_opening_entry_id,
        warehouse_id, client_order_id, restaurant_order_id, device_sequence, idempotency_key,
        operation, origin, command_digest, request_body, depends_on, snapshot_id, captured_at,
        state, currency, amount, cash_retained, offline_receipt_no)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,1,$11,'sale.create','offline',$12,
             '{}'::jsonb,'[]'::jsonb,$13,now(),'prepared_uncertain','KWD',$14,$14,$15)`,
    [actionId, f.a.tenantId, f.a1.branchId, deviceId, grantId, f.cashier, opening.pos_profile_id,
      f.openings[0].id, f.a1.warehouseId, bill.id, crypto.randomUUID(), digest, snapshotId,
      bill.total, offlineReceiptNo],
  )
  await pg.query(
    `update restaurant_orders set pending_offline_action_id=$1
      where tenant_id=$2 and branch_id=$3 and id=$4`,
    [actionId, f.a.tenantId, f.a1.branchId, bill.id],
  )
  return { actionId, offlineReceiptNo }
}

async function serviceState(orderId: string) {
  const { rows } = await pg.query<{
    service_amount: string | null
    service_removed_amount: string | null
    service_removal_id: string | null
    total: string
  }>(
    `select service_amount, service_removed_amount, service_removal_id, total
       from restaurant_orders where tenant_id=$1 and id=$2`,
    [f.a.tenantId, orderId],
  )
  return rows[0]
}

async function billParts(orderId: string) {
  const { rows } = await pg.query<{
    part_no: number; subtotal: string; service_amount: string | null; total: string
  }>(
    `select part_no, subtotal, service_amount, total
       from restaurant_bill_parts
      where tenant_id=$1 and order_id=$2
      order by part_no`,
    [f.a.tenantId, orderId],
  )
  return rows
}

async function wholeSaleEvidence(orderId: string, saleId: string) {
  const [order, sale, payments, returns, refunds] = await Promise.all([
    serviceState(orderId),
    pg.query<{
      id: string
      total: string
      paid_amount: string
      receivable: string
      status: string
      payment_method: string | null
      service_base: string | null
      service_amount: string | null
      service_removal_id: string | null
    }>(
      `select id, total, paid_amount, (total - paid_amount)::numeric(14,3) as receivable,
              status, payment_method, service_base, service_amount, service_removal_id
         from sales
        where tenant_id=$1 and branch_id=$2 and id=$3`,
      [f.a.tenantId, f.a1.branchId, saleId],
    ),
    pg.query<{
      id: string
      sale_id: string
      amount: string
      method: string
      pos_opening_entry_id: string | null
      voided_at: Date | null
    }>(
      `select id, sale_id, amount, method, pos_opening_entry_id, voided_at
         from payments
        where tenant_id=$1 and branch_id=$2 and sale_id=$3
        order by sort_order, created_at, id`,
      [f.a.tenantId, f.a1.branchId, saleId],
    ),
    pg.query<{
      id: string
      total: string
      paid_amount: string
      status: string
      is_return: boolean
      return_against: string | null
    }>(
      `select id, total, paid_amount, status, is_return, return_against
         from sales
        where tenant_id=$1 and branch_id=$2 and is_return=true and return_against=$3
        order by created_at, id`,
      [f.a.tenantId, f.a1.branchId, saleId],
    ),
    pg.query<{
      id: string
      sale_id: string
      original_sale_id: string | null
      amount: string
      method: string
    }>(
      `select id, sale_id, original_sale_id, amount, method
         from refunds
        where tenant_id=$1 and branch_id=$2 and (sale_id=$3 or original_sale_id=$3)
        order by created_at, id`,
      [f.a.tenantId, f.a1.branchId, saleId],
    ),
  ])
  return {
    order,
    sale: sale.rows[0],
    payments: payments.rows,
    returns: returns.rows,
    refunds: refunds.rows,
  }
}

async function removalActivities(orderId: string) {
  const { rows } = await pg.query(
    `select id from activity_logs where tenant_id=$1 and entity_id=$2
      and metadata->>'event'='service_charge_removed'`,
    [f.a.tenantId, orderId],
  )
  return rows
}

let ledgerAccounts!: RemovedBillLedgerAccounts

async function expectRemovedBillFinancials(
  orderId: string,
  expected: { subtotal: string; removedAmount: string; removalId: string; lineCount: number },
) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
    },
  })
  await assertRemovedBillFinancials(
    {
      pg,
      tenantId: f.a.tenantId,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      accounts: ledgerAccounts,
      pay,
    },
    { orderId, ...expected },
  )
}

beforeAll(async () => {
  const created = await ledger({ pg, a: f.a }, true, 'KWD')
  ledgerAccounts = {
    income: created.accounts.income,
    cash: created.accounts.cash,
    receivable: created.accounts.receivable,
    cogs: created.accounts.cogs,
    stock: created.accounts.stock,
  }
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2', [
    f.a.tenantId, f.a1.line.itemId,
  ])
})

beforeEach(async () => {
  jest.clearAllMocks()
  await resetPolicy()
})

describe('service charge removal lifecycle guards', () => {
  it('refuses an active unpaid split and permits a fresh removal after its complete undo', async () => {
    const bill = await createBill()
    const confirmed = await confirmSplit(bill)
    const expectedParts = [
      { part_no: 1, subtotal: '5.000', service_amount: '0.500', total: '5.500' },
      { part_no: 2, subtotal: '5.000', service_amount: '0.500', total: '5.500' },
    ]
    expect(await billParts(bill.id)).toEqual(expectedParts)
    const blocked = await remove(bill.id, {
      expectedUpdatedAt: confirmed.updatedAt, reason: 'Guest complaint',
    })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ code: 'SERVICE_CHARGE_SPLIT_ACTIVE' })
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null, total: '11.000',
    })
    expect(await billParts(bill.id)).toEqual(expectedParts)
    expect(await removalActivities(bill.id)).toEqual([])

    const undone = await split(bill.id, {
      action: 'undo', expectedUpdatedAt: confirmed.updatedAt,
    })
    expect(undone.status).toBe(200)
    const afterUndo = await undone.json()
    expect(afterUndo.split).toBeNull()
    expect(await billParts(bill.id)).toEqual([])

    const accepted = await remove(bill.id, {
      expectedUpdatedAt: afterUndo.updatedAt, reason: 'Guest complaint',
    })
    expect(accepted.status).toBe(200)
    const acceptedBody = await accepted.json() as { serviceCharge: { removalId: string } }
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '0.000',
      service_removed_amount: '1.000',
      service_removal_id: acceptedBody.serviceCharge.removalId,
      total: '10.000',
    })
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: acceptedBody.serviceCharge.removalId,
      lineCount: 1,
    })
  })

  it('refuses an issued split with the payment refusal before the unpaid-split refusal', async () => {
    const bill = await createBill()
    const confirmed = await confirmSplit(bill)
    const saleId = await insertPendingServicePart(pg, f.a.tenantId, bill.id, f.cashier)
    const partsBefore = await billParts(bill.id)
    expect(partsBefore).toEqual([
      { part_no: 1, subtotal: '5.000', service_amount: '0.500', total: '5.500' },
      { part_no: 2, subtotal: '5.000', service_amount: '0.500', total: '5.500' },
    ])
    const evidenceBefore = await wholeSaleEvidence(bill.id, saleId)
    expect(evidenceBefore.sale).toMatchObject({
      id: saleId, total: '5.500', paid_amount: '0.000', receivable: '5.500',
      status: 'pending', payment_method: 'credit',
      service_base: '5.000', service_amount: '0.500', service_removal_id: null,
    })

    const refused = await remove(bill.id, {
      expectedUpdatedAt: confirmed.updatedAt, reason: 'Guest complaint',
    })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
    expect(await serviceState(bill.id)).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null, total: '11.000',
    })
    expect(await billParts(bill.id)).toEqual(partsBefore)
    expect(await wholeSaleEvidence(bill.id, saleId)).toEqual(evidenceBefore)
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses invoice on account, partial collection and completed payment', async () => {
    const scenarios: Array<{
      paidAmount: string
      expectedReceivable: string
      status: 'pending' | 'partial' | 'completed'
      paymentMethod: 'cash' | 'credit'
      withReturn?: boolean
    }> = [
      { paidAmount: '0.000', expectedReceivable: '11.000', status: 'pending', paymentMethod: 'credit' },
      { paidAmount: '2.000', expectedReceivable: '9.000', status: 'partial', paymentMethod: 'cash' },
      { paidAmount: '3.000', expectedReceivable: '8.000', status: 'partial', paymentMethod: 'cash' },
      {
        paidAmount: '11.000', expectedReceivable: '0.000',
        status: 'completed', paymentMethod: 'cash', withReturn: true,
      },
    ]
    for (const scenario of scenarios) {
      const bill = await createBill()
      const saleId = await insertWholeSale(bill, scenario)
      if (scenario.paidAmount !== '0.000') {
        await pg.query(
          `insert into payments
             (tenant_id, sale_id, branch_id, pos_opening_entry_id, amount, method, received_by)
           values ($1,$2,$3,$4,$5,$6,$7)`,
          [f.a.tenantId, saleId, f.a1.branchId, f.openings[0].id,
            scenario.paidAmount, scenario.paymentMethod, f.cashier],
        )
      }
      if (scenario.withReturn) {
        const returnSaleId = crypto.randomUUID()
        await pg.query(
          `insert into sales
             (id, tenant_id, branch_id, invoice_no, total, paid_amount,
              is_return, return_against, original_branch_id, status, created_by)
           values ($1,$2,$3,$4,-1.000,-1.000,true,$5,$3,'completed',$6)`,
          [returnSaleId, f.a.tenantId, f.a1.branchId, 'RET-' + returnSaleId, saleId, f.cashier],
        )
        await pg.query(
          `insert into refunds
             (tenant_id, branch_id, sale_id, original_sale_id, amount, method, processed_by)
           values ($1,$2,$3,$4,1.000,'cash',$5)`,
          [f.a.tenantId, f.a1.branchId, returnSaleId, saleId, f.cashier],
        )
      }
      if (scenario.status === 'completed') {
        await pg.query("update restaurant_orders set status='completed', sale_id=$1 where id=$2",
          [saleId, bill.id])
      }
      const before = await wholeSaleEvidence(bill.id, saleId)
      expect(before.order).toMatchObject({
        service_amount: '1.000', service_removed_amount: null, service_removal_id: null, total: '11.000',
      })
      expect(before.sale).toMatchObject({
        id: saleId,
        total: '11.000',
        paid_amount: scenario.paidAmount,
        receivable: scenario.expectedReceivable,
        status: scenario.status,
        payment_method: scenario.paymentMethod,
      })
      if (scenario.paidAmount === '0.000') {
        expect(before.payments).toEqual([])
      } else {
        expect(before.payments).toEqual([expect.objectContaining({
          sale_id: saleId,
          amount: scenario.paidAmount,
          method: scenario.paymentMethod,
          pos_opening_entry_id: f.openings[0].id,
          voided_at: null,
        })])
      }
      if (scenario.withReturn) {
        expect(before.returns).toEqual([expect.objectContaining({
          total: '-1.000', paid_amount: '-1.000', status: 'completed',
          is_return: true, return_against: saleId,
        })])
        expect(before.refunds).toEqual([expect.objectContaining({
          original_sale_id: saleId, amount: '1.000', method: 'cash',
        })])
      } else {
        expect(before.returns).toEqual([])
        expect(before.refunds).toEqual([])
      }
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_PAYMENT_STARTED' })
      expect(await wholeSaleEvidence(bill.id, saleId)).toEqual(before)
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

  it('refuses direct removal while an unresolved offline payment action protects the bill (AC-063)', async () => {
    const bill = await createBill()
    const { actionId, offlineReceiptNo } = await insertPendingOfflinePayment(bill)

    const readPendingEvidence = async () => {
      const [order, action, orderSales] = await Promise.all([
        pg.query<{
          status: string
          sale_id: string | null
          pending_offline_action_id: string | null
          service_amount: string | null
          service_removed_amount: string | null
          service_removal_id: string | null
          total: string
          updated_at: string
        }>(
          `select status, sale_id, pending_offline_action_id, service_amount,
                  service_removed_amount, service_removal_id, total,
                  to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as updated_at
             from restaurant_orders
            where tenant_id=$1 and branch_id=$2 and id=$3`,
          [f.a.tenantId, f.a1.branchId, bill.id],
        ),
        pg.query<{
          id: string
          operation: string
          state: string
          amount: string | null
          cash_retained: string | null
          currency: string | null
          offline_receipt_no: string | null
          restaurant_order_id: string | null
          sale_id: string | null
          reason_code: string | null
          request_body: Record<string, unknown>
          depends_on: unknown[]
          device_sequence: string
        }>(
          `select id, operation, state, amount, cash_retained, currency, offline_receipt_no,
                  restaurant_order_id, sale_id, reason_code, request_body, depends_on, device_sequence
             from pos_offline_actions
            where tenant_id=$1 and branch_id=$2 and id=$3`,
          [f.a.tenantId, f.a1.branchId, actionId],
        ),
        pg.query(
          'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
          [f.a.tenantId, bill.id],
        ),
      ])
      return { order: order.rows[0], action: action.rows[0], sales: orderSales.rows }
    }

    const before = await readPendingEvidence()
    expect(before.order).toMatchObject({
      status: 'open',
      sale_id: null,
      pending_offline_action_id: actionId,
      service_amount: '1.000',
      service_removed_amount: null,
      service_removal_id: null,
      total: '11.000',
    })
    expect(before.action).toMatchObject({
      id: actionId,
      operation: 'sale.create',
      state: 'prepared_uncertain',
      amount: '11.000',
      cash_retained: '11.000',
      currency: 'KWD',
      offline_receipt_no: offlineReceiptNo,
      restaurant_order_id: bill.id,
      sale_id: null,
      reason_code: null,
    })
    expect(before.sales).toEqual([])

    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await readPendingEvidence()).toEqual(before)
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('allows removal when the only attempt is declined', async () => {
    const bill = await createBill()
    await insertAttempt(bill, 'declined')
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(response.status).toBe(200)
    const accepted = await response.json() as { serviceCharge: { removalId: string } }
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: accepted.serviceCharge.removalId,
      lineCount: 1,
    })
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
