/** @jest-environment node */
// Note: AC-03d, AC-07c, AC-09c, and policy-mutation handler races (cut/confirm/reverse)
// are deferred to 031 T011-T020 (keeping 031 T008 open). This suite requires an isolated
// disposable PostgreSQL instance (DATABASE_URL_TEST) and has not yet been executed.
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { describeIf, fixture, isolatedPostgresRaces, mockPool } from '@/lib/db/test-support/offline-postgres'
import { login, origin } from '@/lib/db/test-support/offline-fixture'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as createVehicleSale } from '@/app/api/vehicle-sales/route'
import { POST as createWorkOrderInvoice } from '@/app/api/work-orders/[id]/invoice/route'
import { PUT as assignOfflineCredit } from '@/app/api/pos/offline/devices/[deviceId]/credit/route'
import { creditCapacity, lockInvoiceExposure } from '../credit-limit'

const CUSTOMER_LOCK = /from "?customers"?[\s\S]*for (no key )?update/i
const CUSTOMER_FOR_UPDATE = /from "?customers"?[\s\S]*for update\b/i

async function seedLedger(tenantId: string, autoPostSales = false, withWip = false) {
  const fyId = crypto.randomUUID()
  const accounts = {
    stock: crypto.randomUUID(),
    cogs: crypto.randomUUID(),
    receivable: crypto.randomUUID(),
    payable: crypto.randomUUID(),
    advance: crypto.randomUUID(),
    giftCard: crypto.randomUUID(),
    income: crypto.randomUUID(),
    cash: crypto.randomUUID(),
    cashOverShort: crypto.randomUUID(),
    wip: crypto.randomUUID(),
  }
  await mockPool.query(
    `insert into fiscal_years(id, tenant_id, name, start_date, end_date, is_closed)
     values($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fyId, tenantId],
  )
  const rows: Array<[string, string, string, string, string]> = [
    [accounts.stock, 'Inventory', '1400', 'asset', 'stock'],
    [accounts.cogs, 'COGS', '5100', 'expense', 'cost_of_goods_sold'],
    [accounts.receivable, 'Accounts Receivable', '1100', 'asset', 'receivable'],
    [accounts.income, 'Sales Revenue', '4100', 'income', 'income_account'],
    [accounts.cash, 'Cash', '1200', 'asset', 'cash'],
    [accounts.payable, 'Accounts Payable', '2100', 'liability', 'payable'],
    [accounts.advance, 'Customer Advances', '2300', 'liability', 'current_liability'],
    [accounts.giftCard, 'Gift Card Liability', '2400', 'liability', 'current_liability'],
    [accounts.cashOverShort, 'Cash Over/Short', '5200', 'expense', 'expense_account'],
  ]
  if (withWip) {
    rows.push([accounts.wip, 'Work In Progress', '1170', 'asset', 'current_asset'])
  }
  for (const [id, name, accountNumber, rootType, accountType] of rows) {
    await mockPool.query(
      `insert into chart_of_accounts(id, tenant_id, name, account_number, root_type, account_type, currency)
       values($1, $2, $3, $4, $5, $6, 'KWD')`,
      [id, tenantId, name, accountNumber, rootType, accountType],
    )
  }
  await mockPool.query(
    `insert into accounting_settings(
       tenant_id, default_receivable_account_id, default_stock_account_id, default_cogs_account_id,
       default_income_account_id, default_cash_account_id, default_payable_account_id,
       default_advance_received_account_id, default_gift_card_liability_account_id,
       default_cash_over_short_account_id, default_wip_account_id, current_fiscal_year_id, auto_post_sales
     ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      tenantId, accounts.receivable, accounts.stock, accounts.cogs,
      accounts.income, accounts.cash, accounts.payable,
      accounts.advance, accounts.giftCard, accounts.cashOverShort,
      withWip ? accounts.wip : null, fyId, autoPostSales,
    ],
  )
}

async function seedSharedExposure(tenantId: string, branchId: string, customerId: string) {
  const invoice = crypto.randomUUID()
  await mockPool.query(
    `insert into customers(tenant_id, id, name, credit_limit) values($1, $2, 'Race', 10)`,
    [tenantId, customerId],
  )
  await mockPool.query(
    `insert into sales(tenant_id, id, branch_id, invoice_no, customer_id, subtotal, total, paid_amount, status)
     values($1, $2, $3, 'initial', $4, 6, 6, 2, 'partial')`,
    [tenantId, invoice, branchId, customerId],
  )
  await mockPool.query(
    `insert into payments(tenant_id, branch_id, sale_id, amount, method)
     values($1, $2, $3, 2, 'card')`,
    [tenantId, branchId, invoice],
  )
  return invoice
}

async function totalExposure(tenantId: string, customerId: string): Promise<string> {
  const { rows } = await mockPool.query<{ exposure: string }>(
    `select sum(n)::numeric(14,3) exposure from (
       select total - paid_amount n from sales where tenant_id = $1 and customer_id = $2
       union all select credit_held from sales_orders where tenant_id = $1 and customer_id = $2
       union all select assigned_amount from pos_offline_credit_allocations where tenant_id = $1 and customer_id = $2
     ) x`,
    [tenantId, customerId],
  )
  return rows[0].exposure
}

describeIf('serialized company capacity', () => {
  const { race } = isolatedPostgresRaces()

  for (const change of ['confirm', 'cut', 'reverse']) {
    it.each([true, false])('races ' + change + ' with sale first = %s', async saleFirst => {
      const { a, a1, a2, cashier } = fixture
      const t = a.tenantId, c = crypto.randomUUID()
      const invoice = await seedSharedExposure(t, a1.branchId, c)
      const write = (kind: string) => async () => {
        const res = await withAuthTenantTransaction(async (_, db) => {
          if (kind === 'reverse') await lockInvoiceExposure(db, t, [invoice])
          const [buyer] = (await db.execute(sql`select credit_limit from customers where tenant_id=${t} and id=${c} for update`)).rows
          if (kind === 'cut') {
            await db.execute(sql`update customers set credit_limit=5 where tenant_id=${t} and id=${c}`)
          } else if (kind === 'reverse') {
            await db.execute(sql`update payments set voided_at=now(),voided_by=${cashier},void_reason='test' where tenant_id=${t} and sale_id=${invoice}`)
            await db.execute(sql`update sales set paid_amount=0,status='pending' where tenant_id=${t} and id=${invoice}`)
          } else {
            if (!await creditCapacity(db, {
              tenantId: t, customerId: c, currency: 'KWD', limit: String(buyer.credit_limit),
              increase: '6', mode: 'sale',
            })) {
              return new Response('CREDIT_LIMIT_EXCEEDED', { status: 409 })
            }
            if (kind === 'sale') await db.execute(sql`insert into sales(tenant_id,branch_id,invoice_no,customer_id,subtotal,total,status)
              values(${t},${a1.branchId},'winner',${c},6,6,'pending')`)
            if (kind === 'confirm') await db.execute(sql`insert into sales_orders(tenant_id,warehouse_id,order_no,customer_id,status,credit_held,credit_currency)
              values(${t},${a2.warehouseId},'winner',${c},'confirmed',6,'KWD')`)
          }
          return new Response()
        })
        if (!res) throw Error('missing actor')
        return res
      }
      const [first, second] = await race(CUSTOMER_LOCK, write(saleFirst ? 'sale' : change), write(saleFirst ? change : 'sale'), {
        waiting: CUSTOMER_LOCK,
        verify: async () => {
          await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait', [t, c]))
            .rejects.toMatchObject({ code: '55P03' })
        },
      })
      expect(first.status).toBe(200)
      const correction = change === 'cut' || change === 'reverse'
      expect(second.status).toBe(saleFirst && correction ? 200 : 409)
      if (!second.ok) expect(await second.text()).toBe('CREDIT_LIMIT_EXCEEDED')
      expect(await totalExposure(t, c)).toBe(change === 'reverse' ? (saleFirst ? '12.000' : '6.000')
        : change === 'cut' && !saleFirst ? '4.000' : '10.000')
    }, 60000)
  }

  it('AC-03c: serializes two concurrent fully-paid POST /api/work-orders/[id]/invoice calls on customers FOR UPDATE without 40P01 deadlock', async () => {
    const { a, a1, a2, cashier } = fixture
    const t = a.tenantId, c = crypto.randomUUID()
    const wo1 = crypto.randomUUID()
    const wo2 = crypto.randomUUID()
    await seedLedger(t, true, true)
    await mockPool.query(`insert into customers(tenant_id, id, name, balance, credit_limit) values($1, $2, 'WO Race', 0, 100)`, [t, c])
    // Place wo1 in a1 (openings[0]) and wo2 in a2 (openings[2]); cashier holds open shifts in both branches
    // so the two calls do not serialize on lockBranchTableBills and instead contend on customers FOR UPDATE.
    // Note: createWorkOrderInvoiceSchema does not accept posOpeningEntryId; findOpenShiftOfCashier resolves by workOrder.branchId.
    for (const [woId, orderNo, branch] of [[wo1, 'WO-R1', a1], [wo2, 'WO-R2', a2]] as const) {
      await mockPool.query(
        `insert into work_orders(tenant_id, id, order_no, branch_id, warehouse_id, customer_id, status, subtotal, total, credit_held, credit_currency)
         values($1, $2, $3, $4, $5, $6, 'confirmed', 10, 10, 10, 'KWD')`,
        [t, woId, orderNo, branch.branchId, branch.warehouseId, c],
      )
      await mockPool.query(
        `insert into work_order_services(tenant_id, work_order_id, description, hours, rate, amount)
         values($1, $2, 'Labor', 1, 10, 10)`,
        [t, woId],
      )
    }
    const host = new URL(origin).host
    const invoke = (woId: string) => () => createWorkOrderInvoice(
      new NextRequest(`${origin}/api/work-orders/${woId}/invoice`, {
        method: 'POST',
        headers: { host, origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ paidAmount: 12, paymentMethod: 'cash', addOverpaymentToCredit: true }),
      }),
      { params: Promise.resolve({ id: woId }) },
    )

    login(cashier, t)
    const [first, second] = await race(CUSTOMER_FOR_UPDATE, invoke(wo1), invoke(wo2), {
      waiting: CUSTOMER_FOR_UPDATE,
      verify: async () => {
        await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait', [t, c]))
          .rejects.toMatchObject({ code: '55P03' })
      },
    })
    expect([first.status, second.status]).toEqual([200, 200])
    expect((await mockPool.query<{ balance: string }>(
      `select balance from customers where tenant_id = $1 and id = $2`,
      [t, c],
    )).rows).toEqual([{ balance: '4.000' }])
    expect((await mockPool.query<{ count: number }>(
      `select count(*)::int as count from work_orders where tenant_id = $1 and id in ($2, $3) and sale_id is not null`,
      [t, wo1, wo2],
    )).rows).toEqual([{ count: 2 }])
    expect((await mockPool.query<{ credit_held: string; credit_currency: string | null }>(
      `select credit_held, credit_currency from work_orders where tenant_id = $1 and id in ($2, $3) order by order_no`,
      [t, wo1, wo2],
    )).rows).toEqual([
      { credit_held: '0.000', credit_currency: null },
      { credit_held: '0.000', credit_currency: null },
    ])
    expect((await mockPool.query<{ unpaid: string }>(
      `select greatest(total - paid_amount, 0)::numeric(14,3) as unpaid from sales where tenant_id = $1 and customer_id = $2`,
      [t, c],
    )).rows).toEqual([{ unpaid: '0.000' }, { unpaid: '0.000' }])
    expect((await mockPool.query<{ count: number }>(
      `select count(*)::int as count from payments
       where tenant_id = $1 and sale_id in (select sale_id from work_orders where tenant_id = $1 and id in ($2, $3))`,
      [t, wo1, wo2],
    )).rows).toEqual([{ count: 2 }])
    expect((await mockPool.query<{ type: string; amount: string; balance_after: string }>(
      `select type, amount, balance_after from customer_credit_transactions
       where tenant_id = $1 and customer_id = $2 order by balance_after asc`,
      [t, c],
    )).rows).toEqual([
      { type: 'overpayment', amount: '2.000', balance_after: '2.000' },
      { type: 'overpayment', amount: '2.000', balance_after: '4.000' },
    ])
  }, 60000)

  it.each([true, false])('races POST /api/sales with POST /api/vehicle-sales (saleFirst = %s)', async saleFirst => {
    const { a, a1, openings } = fixture
    const t = a.tenantId, c = crypto.randomUUID(), vehicleId = crypto.randomUUID()
    const host = new URL(origin).host
    await seedLedger(t, false)
    await seedSharedExposure(t, a1.branchId, c)
    await mockPool.query(`update items set selling_price = 6 where tenant_id = $1 and id = $2`, [t, a1.line.itemId])
    await mockPool.query(
      `insert into warehouse_stock(tenant_id, warehouse_id, item_id, current_stock)
       values($1, $2, $3, 6)
       on conflict(warehouse_id, item_id, tenant_id) do update set current_stock = 6`,
      [t, a1.warehouseId, a1.line.itemId],
    )
    await mockPool.query(
      `insert into vehicle_inventory(tenant_id, id, warehouse_id, asking_price, status)
       values($1, $2, $3, 6, 'available')`,
      [t, vehicleId, a1.warehouseId],
    )

    const saleReq = () => createSale(new NextRequest(`${origin}/api/sales`, {
      method: 'POST',
      headers: { host, origin, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        customerId: c,
        cartItems: [{ itemId: a1.line.itemId, name: a1.line.itemName, quantity: 1, unitPrice: 6 }],
        paymentMethod: 'credit',
        subtotal: 6,
        discount: 0,
        tax: 0,
        total: 6,
        amountPaid: 0,
        creditAmount: 0,
        warehouseId: a1.warehouseId,
        posOpeningEntryId: openings[0].id,
      }),
    }))
    const vehicleReq = () => createVehicleSale(new NextRequest(`${origin}/api/vehicle-sales`, {
      method: 'POST',
      headers: { host, origin, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        vehicleInventoryId: vehicleId,
        customerId: c,
        askingPrice: '6',
        downPayment: '0',
      }),
    }))

    const [first, second] = await race(
      CUSTOMER_LOCK,
      saleFirst ? saleReq : vehicleReq,
      saleFirst ? vehicleReq : saleReq,
      {
        waiting: CUSTOMER_LOCK,
        verify: async () => {
          await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait', [t, c]))
            .rejects.toMatchObject({ code: '55P03' })
        },
      },
    )
    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' })
    expect(await totalExposure(t, c)).toBe('10.000')
    expect((await mockPool.query<{ current_stock: string }>(
      `select current_stock from warehouse_stock where tenant_id = $1 and warehouse_id = $2 and item_id = $3`,
      [t, a1.warehouseId, a1.line.itemId],
    )).rows).toEqual([{ current_stock: saleFirst ? '5.000' : '6.000' }])
  }, 60000)

  it.each([true, false])('races POST /api/sales with PUT /api/pos/offline/devices/[deviceId]/credit (saleFirst = %s)', async saleFirst => {
    const { a, a1, openings, deviceId, grantId } = fixture
    const t = a.tenantId, c = crypto.randomUUID()
    const host = new URL(origin).host
    await seedLedger(t, false)
    await seedSharedExposure(t, a1.branchId, c)
    await mockPool.query(`update items set selling_price = 6 where tenant_id = $1 and id = $2`, [t, a1.line.itemId])
    await mockPool.query(
      `insert into warehouse_stock(tenant_id, warehouse_id, item_id, current_stock)
       values($1, $2, $3, 6)
       on conflict(warehouse_id, item_id, tenant_id) do update set current_stock = 6`,
      [t, a1.warehouseId, a1.line.itemId],
    )

    const saleReq = () => createSale(new NextRequest(`${origin}/api/sales`, {
      method: 'POST',
      headers: { host, origin, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        customerId: c,
        cartItems: [{ itemId: a1.line.itemId, name: a1.line.itemName, quantity: 1, unitPrice: 6 }],
        paymentMethod: 'credit',
        subtotal: 6,
        discount: 0,
        tax: 0,
        total: 6,
        amountPaid: 0,
        creditAmount: 0,
        warehouseId: a1.warehouseId,
        posOpeningEntryId: openings[0].id,
      }),
    }))
    const assignReq = () => assignOfflineCredit(
      new NextRequest(`${origin}/api/pos/offline/devices/${deviceId}/credit`, {
        method: 'PUT',
        headers: { host, origin, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          currency: 'KWD',
          settingsRevision: '0',
          reason: 'Shared cap race',
          grantId,
          allocations: [{ customerId: c, amount: '6.000' }],
        }),
      }),
      { params: Promise.resolve({ deviceId }) },
    )

    const [first, second] = await race(
      CUSTOMER_LOCK,
      saleFirst ? saleReq : assignReq,
      saleFirst ? assignReq : saleReq,
      {
        waiting: CUSTOMER_LOCK,
        verify: async () => {
          await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait', [t, c]))
            .rejects.toMatchObject({ code: '55P03' })
        },
      },
    )
    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    const loser = await second.json()
    expect(loser.code ?? loser.error).toBe('CREDIT_LIMIT_EXCEEDED')
    expect(await totalExposure(t, c)).toBe('10.000')
    expect((await mockPool.query<{ current_stock: string }>(
      `select current_stock from warehouse_stock where tenant_id = $1 and warehouse_id = $2 and item_id = $3`,
      [t, a1.warehouseId, a1.line.itemId],
    )).rows).toEqual([{ current_stock: saleFirst ? '5.000' : '6.000' }])
  }, 60000)
})
