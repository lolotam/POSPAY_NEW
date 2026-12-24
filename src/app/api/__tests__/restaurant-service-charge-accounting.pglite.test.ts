/** @jest-environment node */
import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { errorContractHeaders } from '@/lib/errors/contract'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { toMinor } from '@/lib/money'
import { getSalesSummary } from '@/lib/reports/sales'
import {
  createDish, createOrder, orderVersion, saleBody, settle, goodsLine, returnOf, returnRow, glRows, exceptionActivities,
  setAutoPost, ensureCardMode, ensureLoyaltyTier, confirmSplit, sellPart,
  type Scenario, type TestOrder,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as createOrderRoute } from '../restaurant-orders/route'
import { PUT as updateOrder } from '../restaurant-orders/[id]/route'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'

type PostingData = Parameters<typeof postSaleToGL>[2]

let baseIncomeId = ''

beforeAll(async () => {
  const s = splitScenario()
  const [row] = await s.rows(
    'select default_income_account_id from accounting_settings where tenant_id=$1',
    [s.f.a.tenantId],
  )
  baseIncomeId = String(row.default_income_account_id)
})

afterEach(async () => {
  const s = splitScenario()
  await s.rows(
    `update accounting_settings
     set default_income_account_id=$1, default_tax_account_id=null,
         default_cost_center_id=null, auto_post_sales=true
     where tenant_id=$2`,
    [baseIncomeId, s.f.a.tenantId],
  )
})

function request(path: string, method: string, body?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function createIncomeAccount(s: Scenario, options: {
  name?: string
  isGroup?: boolean
  isActive?: boolean
  rootType?: 'income' | 'expense'
  accountType?: 'income_account' | 'expense_account'
  tenantId?: string
} = {}) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into chart_of_accounts
      (id, tenant_id, name, account_number, root_type, account_type, is_group, is_active, currency)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'KWD')`,
    [
      id, options.tenantId ?? s.f.a.tenantId, options.name ?? 'Income ' + id.slice(0, 4),
      'ACC-' + id.slice(0, 8), options.rootType ?? 'income', options.accountType ?? 'income_account',
      options.isGroup ?? false, options.isActive ?? true,
    ],
  )
  return id
}

async function setDefaultIncome(s: Scenario, accountId: string | null) {
  await s.rows(
    'update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
    [accountId, s.f.a.tenantId],
  )
}

async function createCostCenter(s: Scenario, name: string) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into cost_centers (id, tenant_id, name, is_group, is_active)
     values ($1,$2,$3,false,true)`,
    [id, s.f.a.tenantId, name],
  )
  return id
}

async function createTrackedDish(s: Scenario, name: string, unitPrice: string, stock = '10.000') {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
     values ($1,$2,$3,$4,$5,'0.250',true)`,
    [id, s.f.a.tenantId, name, 'RET-' + id, unitPrice],
  )
  await s.rows(
    `insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock, min_stock)
     values ($1,$2,$3,$4,'0.000','0.000')`,
    [s.f.a.tenantId, s.f.a1.warehouseId, id, stock],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function snapshotSettlementState(s: Scenario, orderId: string, itemId: string) {
  const tenantId = s.f.a.tenantId
  const openingId = s.f.openings[0].id
  const [counts] = await s.rows(
    `select (select count(*) from sales where tenant_id=$1)::int as sales,
            (select count(*) from sale_items where tenant_id=$1)::int as sale_items,
            (select count(*) from gl_entries where tenant_id=$1)::int as gl,
            (select count(*) from payments where tenant_id=$1)::int as payments,
            (select count(*) from refunds where tenant_id=$1)::int as refunds,
            (select count(*) from stock_movements where tenant_id=$1)::int as movements,
            (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
    [tenantId],
  )
  const order = await s.rows(
    `select status, sale_id, total, service_amount,
            to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as updated_at
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [tenantId, orderId],
  )
  const stock = await s.rows(
    `select current_stock::text as current_stock, reserved_stock::text as reserved_stock
     from warehouse_stock where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
    [tenantId, s.f.a1.warehouseId, itemId],
  )
  const shiftSales = await s.rows(
    `select id, total, paid_amount, payment_method, status
     from sales where tenant_id=$1 and pos_opening_entry_id=$2 order by id`,
    [tenantId, openingId],
  )
  const shiftPayments = await s.rows(
    `select id, method, amount, applied_amount, voided_at
     from payments where tenant_id=$1 and pos_opening_entry_id=$2 order by id`,
    [tenantId, openingId],
  )
  const openingBalances = await s.rows(
    `select payment_method, opening_amount
     from pos_opening_balances where tenant_id=$1 and opening_entry_id=$2 order by payment_method`,
    [tenantId, openingId],
  )
  const shift = await s.rows(
    `select status from pos_opening_entries where tenant_id=$1 and id=$2`,
    [tenantId, openingId],
  )
  return { counts, order, stock, shiftSales, shiftPayments, openingBalances, shift }
}

async function createTaxAccount(s: Scenario) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into chart_of_accounts
      (id, tenant_id, name, account_number, root_type, account_type, is_active, currency)
     values ($1,$2,'VAT',$3,'liability','tax',true,'KWD')`,
    [id, s.f.a.tenantId, 'TAX-' + id.slice(0, 8)],
  )
  await s.rows(
    'update accounting_settings set default_tax_account_id=$1 where tenant_id=$2',
    [id, s.f.a.tenantId],
  )
  return id
}

async function voucherLines(s: Scenario, voucherId: string, voucherType: string) {
  return s.rows(
    `select account_id, debit, credit, line_kind, remarks, voucher_type, voucher_number, cost_center_id
     from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3
     order by line_kind nulls last, debit desc, credit desc`,
    [s.f.a.tenantId, voucherType, voucherId],
  )
}

async function expectBalanced(s: Scenario, voucherId: string, voucherType: string) {
  const [row] = await s.rows(
    `select coalesce(sum(debit),0)=coalesce(sum(credit),0) as balanced,
       coalesce(sum(debit),0)::text as debit, coalesce(sum(credit),0)::text as credit
     from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3`,
    [s.f.a.tenantId, voucherType, voucherId],
  )
  expect(row).toMatchObject({ balanced: true })
}

async function postDirect(s: Scenario, data: PostingData) {
  return s.db.transaction((tx) => postSaleToGL(tx, s.f.a.tenantId, data))
}

function directSale(id: string, overrides: Partial<PostingData> = {}): PostingData {
  return {
    saleId: id,
    invoiceNumber: 'INV-' + id.slice(0, 6),
    saleDate: '2026-12-15',
    subtotal: '10.000',
    tax: '0.000',
    discount: '0.000',
    total: '11.000',
    amountPaid: '11.000',
    creditAmount: '0.000',
    costOfGoodsSold: '0.000',
    paymentMethod: 'cash',
    ...overrides,
  }
}

describe('service charge accounting (US5)', () => {
  it('posts goods and service credits on the same income account with typed lineKind (AC-039)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const dish = await createDish(s, 'Post 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const lines = await voucherLines(s, invoice.id, 'sale')
    const typed = lines.filter((line) => line.line_kind !== null)
    expect(typed).toHaveLength(2)
    expect(typed.every((line) => line.account_id === income)).toBe(true)
    expect(typed.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '0.000', credit: '10.000',
    })
    expect(typed.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '0.000', credit: '1.000',
    })
    expect(lines.find((line) => line.account_id === cash && line.debit === '11.000')).toBeTruthy()
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('keeps the service classification with exclusive tax (AC-039)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const tax = await createTaxAccount(s)
    const saleId = crypto.randomUUID()
    await postDirect(s, directSale(saleId, {
      subtotal: '10.000', tax: '0.500', total: '11.500', amountPaid: '11.500',
      serviceAmount: '1.000',
    }))
    const lines = await voucherLines(s, saleId, 'sale')
    expect(lines.find((line) => line.line_kind === 'goods' && line.account_id === income)).toMatchObject({
      credit: '10.000',
    })
    expect(lines.find((line) => line.line_kind === 'service_charge' && line.account_id === income)).toMatchObject({
      credit: '1.000',
    })
    expect(lines.find((line) => line.account_id === tax && line.credit === '0.500')).toBeTruthy()
    expect(lines.find((line) => line.account_id === cash && line.debit === '11.500')).toBeTruthy()
    await expectBalanced(s, saleId, 'sale')
  })

  it('posts mixed cash and card tenders without duplicating the service credit', async () => {
    const s = splitScenario()
    await ensureCardMode(s)
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Mixed 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order, {
      payments: [{ method: 'cash', amount: '3.000' }, { method: 'card', amount: '8.000' }],
    })
    const lines = await voucherLines(s, invoice.id, 'sale')
    const service = lines.filter((line) => line.line_kind === 'service_charge')
    expect(service).toHaveLength(1)
    expect(service[0]).toMatchObject({ account_id: income, credit: '1.000' })
    expect(lines.filter((line) => line.line_kind === 'goods')).toHaveLength(1)
    expect(lines.filter((line) => line.remarks === 'Payment received (cash)')).toHaveLength(1)
    expect(lines.filter((line) => line.remarks === 'Payment received (card)')).toHaveLength(1)
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('uses the current income mapping for a new sale', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'New Sales Income' })
    await setDefaultIncome(s, account)
    const dish = await createDish(s, 'Mapped 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const typed = (await voucherLines(s, invoice.id, 'sale')).filter((line) => line.line_kind !== null)
    expect(typed).toHaveLength(2)
    expect(typed.every((line) => line.account_id === account)).toBe(true)
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('refuses a missing income mapping without falling back to an unassigned income account (AC-042)', async () => {
    const s = splitScenario()
    const availableIncome = await s.rows(
      `select id, is_active, is_group, root_type
       from chart_of_accounts where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, baseIncomeId],
    )
    expect(availableIncome).toEqual([
      { id: baseIncomeId, is_active: true, is_group: false, root_type: 'income' },
    ])
    await setDefaultIncome(s, null)
    const dish = await createTrackedDish(s, 'Missing Income 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNTS_MISSING' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
    expect(await s.rows('select status, sale_id from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'open', sale_id: null }])
  })

  it('refuses an inactive income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Inactive Income', isActive: false })
    await setDefaultIncome(s, account)
    const dish = await createTrackedDish(s, 'Inactive 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
    expect(await s.rows('select status, sale_id from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'open', sale_id: null }])
  })

  it('refuses a foreign income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Foreign Income', tenantId: s.f.b.tenantId })
    await setDefaultIncome(s, account)
    const dish = await createTrackedDish(s, 'Foreign 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await s.rows('select id from gl_entries where tenant_id=$1 and voucher_id=$2', [s.f.a.tenantId, order.orderId]))
      .toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
  })

  it('refuses a group income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Group Income', isGroup: true })
    await setDefaultIncome(s, account)
    const dish = await createTrackedDish(s, 'Group 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
  })

  it('refuses an income setting that points at an expense account (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, {
      name: 'Expense Account', rootType: 'expense', accountType: 'expense_account',
    })
    await setDefaultIncome(s, account)
    const dish = await createTrackedDish(s, 'Expense 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
  })

  it('disables automatic posting without losing the stored service line (AC-041)', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    try {
      const dish = await createDish(s, 'Disabled 10', '10.000')
      const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
      const invoice = await settle(s, order)
      expect(await glRows(s, invoice.id)).toEqual([])
      const [sale] = await s.rows(
        'select service_amount, total from sales where id=$1', [invoice.id],
      )
      expect(sale).toMatchObject({ service_amount: '1.000', total: '11.000' })
      expect((await s.rows(
        `select line_kind from sale_items where sale_id=$1 and line_kind='service_charge'`, [invoice.id],
      ))).toHaveLength(1)
      await s.rows(`update sales set created_at='2026-08-11 09:00+00' where id=$1`, [invoice.id])
      const report = await getSalesSummary(
        s.db, s.f.a.tenantId, { fromDate: '2026-08-11', toDate: '2026-08-11', timeZone: 'UTC' },
        'KWD', COMPANY_SCOPE,
      )
      expect(report.summary).toMatchObject({
        serviceGross: 1, serviceReversed: 0, serviceNet: 1, totalSales: 11, orderCount: 1,
      })
    } finally {
      await setAutoPost(s, true)
    }
  })

  it('posts the return against the original service account after the mapping changes (AC-040)', async () => {
    const s = splitScenario()
    const incomeA = s.f.accounts.accounts.income
    const cashAccount = s.f.accounts.accounts.cash
    const centerA = await createCostCenter(s, 'Original Service Center')
    await s.rows(
      'update accounting_settings set default_cost_center_id=$1 where tenant_id=$2',
      [centerA, s.f.a.tenantId],
    )
    const dish = await createDish(s, 'Change 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const originalLines = await voucherLines(s, invoice.id, 'sale')
    expect(originalLines.filter((row) => row.line_kind === 'service_charge')).toEqual([
      expect.objectContaining({
        account_id: incomeA, debit: '0.000', credit: '1.000', cost_center_id: centerA,
      }),
    ])
    const incomeB = await createIncomeAccount(s, { name: 'Changed Sales Income' })
    const centerB = await createCostCenter(s, 'Changed Service Center')
    await s.rows(
      'update accounting_settings set default_income_account_id=$1, default_cost_center_id=$2 where tenant_id=$3',
      [incomeB, centerB, s.f.a.tenantId],
    )
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    const service = lines.filter((row) => row.line_kind === 'service_charge')
    expect(service).toHaveLength(1)
    expect(service[0]).toMatchObject({
      account_id: incomeA, debit: '0.400', credit: '0.000', cost_center_id: centerA,
    })
    const goods = lines.filter((row) => row.line_kind === 'goods')
    expect(goods).toHaveLength(1)
    expect(goods[0]).toMatchObject({
      account_id: incomeB, debit: '4.000', credit: '0.000', cost_center_id: centerB,
    })
    expect(lines.find((row) => row.account_id === cashAccount && row.credit === '4.400')).toBeTruthy()
    await expectBalanced(s, returned.id, 'refund')
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: null,
      service_posting_evidence_status: null,
      service_return_posting_basis: 'original_posting',
    })
    expect(await exceptionActivities(s, returned.id)).toEqual([])

    await s.rows(`update sales set created_at='2026-08-10 09:00+00' where id=$1`, [invoice.id])
    await s.rows(`update sales set created_at='2026-08-10 12:00+00' where id=$1`, [returned.id])
    const summary = await getSalesSummary(
      s.db, s.f.a.tenantId, { fromDate: '2026-08-10', toDate: '2026-08-10', timeZone: 'UTC' },
      'KWD', COMPANY_SCOPE,
    )
    expect(summary.summary).toMatchObject({ serviceGross: 1, serviceReversed: 0.4, serviceNet: 0.6 })

    const cashPayments = await s.rows(
      `select sale_id, method, amount::text as amount
       from payments
       where tenant_id=$1 and sale_id in ($2, $3) and voided_at is null and method='cash'`,
      [s.f.a.tenantId, invoice.id, returned.id],
    )
    expect(cashPayments).toHaveLength(2)
    expect(cashPayments).toEqual(expect.arrayContaining([
      { sale_id: invoice.id, method: 'cash', amount: '11.000' },
      { sale_id: returned.id, method: 'cash', amount: '-4.400' },
    ]))
    const retainedPaymentMinor = cashPayments.reduce(
      (total, row) => total + toMinor(String(row.amount), 'KWD'),
      BigInt(0),
    )
    expect(retainedPaymentMinor).toBe(BigInt(6600))

    const cashGlRows = await s.rows(
      `select debit::text as debit, credit::text as credit
       from gl_entries
       where tenant_id=$1 and account_id=$2
         and ((voucher_type='sale' and voucher_id=$3) or (voucher_type='refund' and voucher_id=$4))`,
      [s.f.a.tenantId, cashAccount, invoice.id, returned.id],
    )
    const retainedCashGlMinor = cashGlRows.reduce(
      (total, row) => total + toMinor(String(row.debit), 'KWD') - toMinor(String(row.credit), 'KWD'),
      BigInt(0),
    )
    expect(retainedCashGlMinor).toBe(BigInt(6600))
  })

  it('posts a full return with typed goods and service debits', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Full Post 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string; invoiceNo: string }
    expect(returned.total).toBe('11.000')
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '1.000', credit: '0.000',
    })
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '10.000', credit: '0.000',
    })
    expect(lines.find((line) => line.account_id === s.f.accounts.accounts.cash && line.credit === '11.000'))
      .toBeTruthy()
    expect(lines.find((line) => line.voucher_number === returned.invoiceNo)).toBeTruthy()
    await expectBalanced(s, returned.id, 'refund')
  })

  it('posts a refund voucher on the current mapping when the original posting is missing (AC-083)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Missing Post 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    await setAutoPost(s, true)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '4.000',
    })
    expect(lines.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '0.400',
    })
    expect(lines.find((line) => line.account_id === s.f.accounts.accounts.cash && line.credit === '4.400'))
      .toBeTruthy()
    await expectBalanced(s, returned.id, 'refund')
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'missing',
      service_return_posting_basis: 'current_income_mapping',
    })
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
  })

  it('posts no return voucher when automatic posting stays disabled and flags the exception (AC-082)', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Disabled Return 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('4.400')
    expect(await glRows(s, returned.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'missing',
      service_return_posting_basis: 'posting_disabled',
    })
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
  })

  it('reverses the typed service lines once when a paid invoice is voided (AC-035)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Void Post 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const invoice = await settle(s, order)
    const response = await voidSale(
      request('sales/' + invoice.id, 'PUT', { voidReason: 'Customer cancelled' }),
      { params: Promise.resolve({ id: invoice.id }) },
    )
    expect(response.status).toBe(200)
    const lines = await voucherLines(s, invoice.id, 'sale')
    const reversals = lines.filter((line) => String(line.remarks ?? '').startsWith('Reversal:'))
    expect(reversals.filter((line) => line.line_kind === 'service_charge')).toHaveLength(1)
    expect(reversals.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '1.000', credit: '0.000',
    })
    expect(reversals.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '10.000', credit: '0.000',
    })
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('posts both split invoices with typed service lines that add up to the order service (AC-044)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Split Post 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const saved = await confirmSplit(s, order, { mode: 'equal', partCount: 2 }, splitPost)
    expect(saved.split.parts).toHaveLength(2)
    // Every part sale advances the order version: the next sellPart must quote it.
    let current = saved
    let totalServiceCredit = 0
    for (const part of saved.split.parts) {
      const response = await sellPart(s, order, part, current)
      expect(response.status).toBe(200)
      const invoice = await response.json() as { id: string; updatedAt: string }
      current = { ...saved, updatedAt: invoice.updatedAt }
      const typed = (await voucherLines(s, invoice.id, 'sale')).filter((line) => line.line_kind !== null)
      expect(typed).toHaveLength(2)
      expect(typed.every((line) => line.account_id === income)).toBe(true)
      const service = typed.find((line) => line.line_kind === 'service_charge')
      expect(service).toMatchObject({ account_id: income, credit: '0.500' })
      totalServiceCredit += Number(service?.credit ?? 0)
      await expectBalanced(s, invoice.id, 'sale')
    }
    expect(totalServiceCredit).toBeCloseTo(1, 3)
  })

  it('posts a loyalty-redeemed sale with the full service classification (AC-034)', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Loyal Post 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    // The checkout refuses a sale whose customer differs from the customer of the order.
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [s.f.member.id, order.orderId])
    const invoice = await settle(s, order, {
      customerId: s.f.member.id,
      loyaltyPointsRedeemed: 200,
      total: '9.000',
      payments: [{ method: 'cash', amount: '9.000' }],
    })
    const lines = await voucherLines(s, invoice.id, 'sale')
    expect(lines.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, credit: '1.000',
    })
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, credit: '8.000',
    })
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('keeps the typed service classification when no cash is collected', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const saleId = crypto.randomUUID()
    await postDirect(s, directSale(saleId, {
      amountPaid: '0.000', creditAmount: '11.000', paymentMethod: 'credit', serviceAmount: '1.000',
    }))
    const lines = await voucherLines(s, saleId, 'sale')
    expect(lines.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, credit: '1.000',
    })
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, credit: '10.000',
    })
    expect(lines.filter((line) => line.account_id === cash)).toEqual([])
    await expectBalanced(s, saleId, 'sale')
  })

  it('rolls back a return when the current income mapping is invalid and posting is enabled', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Invalid Return 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    await setAutoPost(s, true)
    const invalid = await createIncomeAccount(s, { name: 'Inactive Return Income', isActive: false })
    await setDefaultIncome(s, invalid)
    const line = await goodsLine(s, invoice.id)
    const before = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
    const after = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    expect(after).toEqual(before)
  })

  it('rolls back the order completion writer when the income mapping is missing (AC-042)', async () => {
    const s = splitScenario()
    const availableIncome = await s.rows(
      `select id, is_active, is_group, root_type
       from chart_of_accounts where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, baseIncomeId],
    )
    expect(availableIncome).toEqual([
      { id: baseIncomeId, is_active: true, is_group: false, root_type: 'income' },
    ])
    await setDefaultIncome(s, null)
    const dish = await createTrackedDish(s, 'Writer Missing Income 10', '10.000')
    const order = await createOrder(s, {
      status: 'closed',
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await updateOrder(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed', expectedUpdatedAt: order.updatedAt,
        payments: [{ method: 'cash', amount: '11.000' }],
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNTS_MISSING' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
    expect(await s.rows('select status, sale_id from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'closed', sale_id: null }])
  })

  it('rolls back the order completion writer when the income mapping is invalid', async () => {
    const s = splitScenario()
    const invalid = await createIncomeAccount(s, { name: 'Inactive Writer Income', isActive: false })
    await setDefaultIncome(s, invalid)
    const dish = await createTrackedDish(s, 'Writer Invalid 10', '10.000')
    const order = await createOrder(s, {
      status: 'closed',
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)
    const response = await updateOrder(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed', expectedUpdatedAt: order.updatedAt,
        payments: [{ method: 'cash', amount: '11.000' }],
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await snapshotSettlementState(s, order.orderId, dish.itemId)).toEqual(before)
    expect(await s.rows('select status, sale_id from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'closed', sale_id: null }])
  })

  it('posts the order completion writer with typed service lines', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Writer Post 10', '10.000')
    const order = await createOrder(s, {
      status: 'closed',
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const response = await updateOrder(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed', expectedUpdatedAt: order.updatedAt,
        payments: [{ method: 'cash', amount: '11.000' }],
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(200)
    const [sale] = await s.rows(
      'select id, service_amount, total from sales where restaurant_order_id=$1',
      [order.orderId],
    )
    expect(sale).toMatchObject({ service_amount: '1.000', total: '11.000' })
    const lines = await voucherLines(s, String(sale.id), 'sale')
    expect(lines.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, credit: '1.000',
    })
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, credit: '10.000',
    })
    await expectBalanced(s, String(sale.id), 'sale')
  })

  it('rejects a zero service reversal on a service-less return without typed lines', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'No service post', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }], rateBps: 0,
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.filter((line) => line.line_kind === 'service_charge')).toEqual([])
    expect(lines.find((line) => line.line_kind === 'goods')).toMatchObject({ debit: '10.000' })
    await expectBalanced(s, returned.id, 'refund')
  })

  it('keeps a zero-service order completion posting free of service lines', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Writer No service', '10.000')
    const order = await createOrder(s, {
      status: 'closed', rateBps: 0,
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const response = await updateOrder(
      request('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed', expectedUpdatedAt: order.updatedAt,
        payments: [{ method: 'cash', amount: '10.000' }],
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(200)
    const [sale] = await s.rows(
      'select id from sales where restaurant_order_id=$1', [order.orderId],
    )
    const lines = await voucherLines(s, String(sale.id), 'sale')
    expect(lines.filter((line) => line.line_kind === 'service_charge')).toEqual([])
    await expectBalanced(s, String(sale.id), 'sale')
  })

  async function createLoyaltyCustomer(s: Scenario, name: string, loyaltyPoints: number) {
    const id = crypto.randomUUID()
    await s.rows(
      `insert into customers (id, tenant_id, name, loyalty_points, loyalty_tier)
       values ($1,$2,$3,$4,'bronze')`,
      [id, s.f.a.tenantId, name, loyaltyPoints],
    )
    return id
  }

  it('posts a zero-cash full loyalty redemption with the service classification (AC-015/U02)', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const customerId = await createLoyaltyCustomer(s, 'Zero Cash Loyalty', 100)
    const dish = await createDish(s, 'Zero Cash 0.909', '0.909')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '0.909' }],
    })
    expect(order).toMatchObject({
      subtotal: '0.909',
      serviceAmount: '0.091',
      tipAmount: '0.000',
      total: '1.000',
    })
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [customerId, order.orderId])
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)

    const invoice = await settle(s, order, {
      customerId,
      loyaltyPointsRedeemed: 100,
      total: '0.000',
      amountPaid: '0.000',
      payments: undefined,
    })

    const [sale] = await s.rows(
      `select subtotal, service_amount, tip_amount, total, paid_amount, status
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(sale).toMatchObject({
      subtotal: '0.909',
      service_amount: '0.091',
      tip_amount: '0.000',
      total: '0.000',
      paid_amount: '0.000',
      status: 'completed',
    })
    expect(await s.rows(
      'select id from payments where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    const after = await snapshotSettlementState(s, order.orderId, dish.itemId)
    expect(after.counts.payments).toBe(before.counts.payments)
    expect(after.shiftPayments).toEqual(before.shiftPayments)
    expect(after.openingBalances).toEqual(before.openingBalances)

    expect(await s.rows(
      `select type, points, balance_after from loyalty_transactions
       where tenant_id=$1 and sale_id=$2 order by type`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ type: 'redeem', points: -100, balance_after: 0 }])
    const [customer] = await s.rows(
      'select loyalty_points from customers where tenant_id=$1 and id=$2',
      [s.f.a.tenantId, customerId],
    )
    expect(customer).toMatchObject({ loyalty_points: 0 })

    expect(await s.rows(
      `select line_kind, total from sale_items
       where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ line_kind: 'service_charge', total: '0.091' }])

    const lines = await voucherLines(s, invoice.id, 'sale')
    expect(lines).toHaveLength(2)
    expect(lines.filter((line) => line.line_kind === 'service_charge')).toEqual([
      expect.objectContaining({ account_id: income, debit: '0.000', credit: '0.091' }),
    ])
    expect(lines.filter((line) => line.line_kind === 'goods')).toEqual([
      expect.objectContaining({ account_id: income, debit: '0.091', credit: '0.000' }),
    ])
    expect(lines.filter((line) => line.account_id === cash)).toEqual([])
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('excludes tip from the pre-tip loyalty cap and rejects over-cap redemption (AC-015/U02)', async () => {
    const s = splitScenario()
    await ensureLoyaltyTier(s)
    const income = s.f.accounts.accounts.income
    const customerId = await createLoyaltyCustomer(s, 'Tip Cap Loyalty', 1500)
    const dish = await createDish(s, 'Tip Cap 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
      tipAmount: '0.500',
    })
    expect(order).toMatchObject({
      subtotal: '10.000',
      serviceAmount: '1.000',
      tipAmount: '0.500',
      total: '11.500',
    })
    await s.rows('update restaurant_orders set customer_id=$1 where id=$2', [customerId, order.orderId])
    const before = await snapshotSettlementState(s, order.orderId, dish.itemId)

    // Fixture rates are 1.00 * 0.0100 = 0.010 KWD/point (100 points = 1.000 KWD).
    // 1101 points (11.010 KWD) exceeds the 11.000 pre-tip cap while staying below
    // both the 11.500 tip-inclusive total and the customer's 1500-point balance.
    const rejected = await s.sale(saleBody(order, {
      customerId,
      loyaltyPointsRedeemed: 1101,
      total: '0.490',
      payments: [{ method: 'cash', amount: '0.490' }],
    }))
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ code: 'LOYALTY_OVER_PRE_TIP_CAP' })

    const afterReject = await snapshotSettlementState(s, order.orderId, dish.itemId)
    expect(afterReject.counts).toEqual(before.counts)
    expect(afterReject.shiftPayments).toEqual(before.shiftPayments)
    expect(await s.rows(
      'select id from loyalty_transactions where tenant_id=$1 and customer_id=$2',
      [s.f.a.tenantId, customerId],
    )).toEqual([])
    const [unchangedCustomer] = await s.rows(
      'select loyalty_points from customers where tenant_id=$1 and id=$2',
      [s.f.a.tenantId, customerId],
    )
    expect(unchangedCustomer).toMatchObject({ loyalty_points: 1500 })

    const invoice = await settle(s, order, {
      customerId,
      loyaltyPointsRedeemed: 200,
      total: '9.500',
      payments: [{ method: 'cash', amount: '9.500' }],
    })
    const [sale] = await s.rows(
      `select subtotal, service_amount, tip_amount, total, paid_amount, status
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(sale).toMatchObject({
      subtotal: '10.000',
      service_amount: '1.000',
      tip_amount: '0.500',
      total: '9.500',
      paid_amount: '9.500',
      status: 'completed',
    })
    expect(await s.rows(
      `select type, points from loyalty_transactions
       where tenant_id=$1 and sale_id=$2 and type='redeem'`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ type: 'redeem', points: -200 }])
    const lines = await voucherLines(s, invoice.id, 'sale')
    expect(lines.filter((line) => line.line_kind === 'service_charge')).toEqual([
      expect.objectContaining({ account_id: income, debit: '0.000', credit: '1.000' }),
    ])
    await expectBalanced(s, invoice.id, 'sale')
  })

  it('rejects a 1-fil over-cap loyalty redemption at 11.001 in an isolated tenant (AC-015)', async () => {
    const s = splitScenario()
    const tenantId = crypto.randomUUID()
    const slug = 'ac015-' + tenantId.slice(0, 8)
    const activityId = crypto.randomUUID()
    const actorId = crypto.randomUUID()
    const branchId = crypto.randomUUID()
    const warehouseId = crypto.randomUUID()
    const posProfileId = crypto.randomUUID()
    const openingId = crypto.randomUUID()
    const customerId = crypto.randomUUID()
    const itemId = crypto.randomUUID()
    const tableId = crypto.randomUUID()
    const orderId = crypto.randomUUID()
    const orderItemId = crypto.randomUUID()

    await s.rows(
      `insert into tenants
         (id, slug, name, email, currency, business_type, service_charge_enabled,
          service_charge_rate_bps, service_charge_revision, service_charge_updated_at)
       values ($1,$2,$2,$3,'KWD','restaurant',true,1000,1,now())`,
      [tenantId, slug, slug + '@example.test'],
    )
    await s.rows(
      `insert into activities (id, tenant_id, name, business_type, is_default)
       values ($1,$2,'Restaurant','restaurant',true)`,
      [activityId, tenantId],
    )
    await s.rows(
      `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode)
       values ($1,$2,'Cashier',$3,'fixture','owner','company')`,
      [actorId, tenantId, 'cashier@' + slug + '.test'],
    )
    await s.rows(
      `insert into branches (id, tenant_id, activity_id, code, name, is_default)
       values ($1,$2,$3,'ISO1','ISO1',true)`,
      [branchId, tenantId, activityId],
    )
    await s.rows(
      `insert into warehouses (id, tenant_id, branch_id, name, code, is_default)
       values ($1,$2,$3,'ISO1','ISO1',true)`,
      [warehouseId, tenantId, branchId],
    )
    await s.rows(
      `insert into pos_profiles (id, tenant_id, branch_id, warehouse_id, name, status)
       values ($1,$2,$3,$4,'ISO1-1','active')`,
      [posProfileId, tenantId, branchId, warehouseId],
    )
    await s.rows(
      `insert into pos_profile_users (tenant_id, pos_profile_id, user_id)
       values ($1,$2,$3)`,
      [tenantId, posProfileId, actorId],
    )
    await s.rows(
      `insert into pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method)
       values ($1,$2,'cash')`,
      [tenantId, posProfileId],
    )
    await s.rows(
      `insert into pos_opening_entries (id, tenant_id, branch_id, warehouse_id, user_id, pos_profile_id, entry_number)
       values ($1,$2,$3,$4,$5,$6,'ISO1-1')`,
      [openingId, tenantId, branchId, warehouseId, actorId, posProfileId],
    )
    await s.rows(
      `insert into pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
       values ($1,$2,'cash','20.000')`,
      [tenantId, openingId],
    )
    // Permitted 0.001 KWD/point rate (1.00 * 0.0010) isolated to this synthetic tenant.
    await s.rows(
      `insert into loyalty_programs (tenant_id, name, collection_factor, conversion_factor, min_redemption_points, status)
       values ($1,'Isolated Fil Rewards','0.0000','0.0010',100,'active')`,
      [tenantId],
    )
    await s.rows(
      `insert into loyalty_tiers (tenant_id, tier, name, min_points, earn_rate, redeem_rate, is_active)
       values ($1,'bronze','Bronze',0,'1.00','1.00',true)`,
      [tenantId],
    )
    await s.rows(
      `insert into customers (id, tenant_id, name, loyalty_points, loyalty_tier)
       values ($1,$2,'Fil Cap Customer',12000,'bronze')`,
      [customerId, tenantId],
    )
    await s.rows(
      `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
       values ($1,$2,'Fil Cap 10',$3,'10.000','0.000',false)`,
      [itemId, tenantId, 'FIL-' + itemId],
    )
    await s.rows(
      `insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)`,
      [tableId, tenantId, orderId],
    )
    await s.rows(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, table_id, order_no, status, order_type, subtotal,
          discount_type, discount_value, discount_amount, tip_amount, total, customer_id,
          service_policy_revision, service_rate_bps, service_base, service_amount, service_currency)
       values ($1,$2,$3,$4,$5,'open','dine_in','10.000',null,null,'0.000','0.500','11.500',$6,1,1000,'10.000','1.000','KWD')`,
      [orderId, tenantId, branchId, tableId, orderId, customerId],
    )
    await s.rows(
      `update restaurant_tables set status='occupied', current_order_id=$1 where tenant_id=$2 and id=$3`,
      [orderId, tenantId, tableId],
    )
    await s.rows(
      `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,'Fil Cap 10',1,'10.000')`,
      [orderItemId, tenantId, orderId, itemId],
    )
    const updatedAt = await orderVersion(s, orderId)
    const order: TestOrder = {
      orderId,
      tableId,
      orderType: 'dine_in',
      warehouseId,
      posOpeningEntryId: openingId,
      updatedAt,
      subtotal: '10.000',
      discountAmount: '0.000',
      tipAmount: '0.500',
      serviceBase: '10.000',
      serviceAmount: '1.000',
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceRemovalId: null,
      total: '11.500',
      items: [{ id: orderItemId, itemId, itemName: 'Fil Cap 10', unitPrice: '10.000', quantity: 1 }],
    }

    try {
      ;(authWithCompany as jest.Mock).mockResolvedValue({
        user: {
          id: actorId,
          tenantId,
          tenantSlug: slug,
          role: 'owner',
          mode: 'company',
          isOwner: true,
          businessType: 'restaurant',
        },
      })
      const rejected = await s.sale(saleBody(order, {
        customerId,
        loyaltyPointsRedeemed: 11001,
        total: '0.499',
        payments: [{ method: 'cash', amount: '0.499' }],
      }))
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({ code: 'LOYALTY_OVER_PRE_TIP_CAP' })
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue({
        user: {
          id: s.f.cashier,
          tenantId: s.f.a.tenantId,
          tenantSlug: 'kitchen-a',
          role: 'owner',
          mode: 'company',
          isOwner: true,
          businessType: 'restaurant',
        },
      })
    }

    const [counts] = await s.rows(
      `select (select count(*) from sales where tenant_id=$1)::int as sales,
              (select count(*) from sale_items where tenant_id=$1)::int as sale_items,
              (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from stock_movements where tenant_id=$1)::int as movements,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities,
              (select count(*) from loyalty_transactions where tenant_id=$1)::int as loyalty`,
      [tenantId],
    )
    expect(counts).toEqual({
      sales: 0,
      sale_items: 0,
      gl: 0,
      payments: 0,
      refunds: 0,
      movements: 0,
      activities: 0,
      loyalty: 0,
    })
    const [unchangedCustomer] = await s.rows(
      'select loyalty_points from customers where tenant_id=$1 and id=$2',
      [tenantId, customerId],
    )
    expect(unchangedCustomer).toMatchObject({ loyalty_points: 12000 })
    const [unchangedOrder] = await s.rows(
      'select status, sale_id, service_amount, tip_amount, total from restaurant_orders where tenant_id=$1 and id=$2',
      [tenantId, orderId],
    )
    expect(unchangedOrder).toMatchObject({
      status: 'open',
      sale_id: null,
      service_amount: '1.000',
      tip_amount: '0.500',
      total: '11.500',
    })
    const openingBalances = await s.rows(
      'select payment_method, opening_amount from pos_opening_balances where tenant_id=$1 and opening_entry_id=$2',
      [tenantId, openingId],
    )
    expect(openingBalances).toEqual([{ payment_method: 'cash', opening_amount: '20.000' }])
  })

  it('settles 10.000 with 1.000 service and 0.500 exclusive tax via POST /api/sales and auto-post (AC-039)', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const tax = await createTaxAccount(s)
    const taxTemplateId = crypto.randomUUID()
    await s.rows(
      'insert into tax_templates (id, tenant_id, name, is_active) values ($1,$2,$3,true)',
      [taxTemplateId, s.f.a.tenantId, 'AC-039 VAT 5% Exclusive'],
    )
    await s.rows(
      `insert into tax_template_items
         (tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
       values ($1,$2,'AC-039 VAT 5% Exclusive','5.00',$3,false)`,
      [s.f.a.tenantId, taxTemplateId, tax],
    )
    const itemId = crypto.randomUUID()
    await s.rows(
      `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock, tax_template_id)
       values ($1,$2,'AC-039 Excl Tax 10',$3,'10.000','0.000',false,$4)`,
      [itemId, s.f.a.tenantId, 'AC039-' + itemId, taxTemplateId],
    )
    const tableId = crypto.randomUUID()
    await s.rows(
      'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
      [tableId, s.f.a.tenantId, 'AC039-' + tableId.slice(0, 8)],
    )

    const [previousPolicy] = await s.rows(
      `select service_charge_enabled, service_charge_rate_bps,
         service_charge_revision, service_charge_updated_at
       from tenants where id=$1`,
      [s.f.a.tenantId],
    )
    await s.rows(
      `update tenants
         set service_charge_enabled=true, service_charge_rate_bps=1000,
             service_charge_revision=1, service_charge_updated_at=now()
       where id=$1`,
      [s.f.a.tenantId],
    )
    let orderRes: Awaited<ReturnType<typeof createOrderRoute>>
    try {
      orderRes = await createOrderRoute(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: s.f.openings[0].id,
        items: [{
          itemId,
          itemName: 'AC-039 Excl Tax 10',
          quantity: 1,
          unitPrice: '10.000',
          notes: null,
          modifiers: [],
        }],
      }))
    } finally {
      await s.rows(
        `update tenants
           set service_charge_enabled=$1, service_charge_rate_bps=$2,
               service_charge_revision=$3, service_charge_updated_at=$4
         where id=$5`,
        [
          previousPolicy.service_charge_enabled,
          previousPolicy.service_charge_rate_bps,
          previousPolicy.service_charge_revision,
          previousPolicy.service_charge_updated_at,
          s.f.a.tenantId,
        ],
      )
    }
    expect(orderRes.status).toBe(200)
    const order = await orderRes.json() as {
      id: string
      orderType: 'dine_in'
      updatedAt: string
      subtotal: string
      discountAmount: string
      taxAmount: string
      tipAmount: string
      serviceBase: string
      serviceAmount: string
      servicePolicyRevision: number
      serviceRateBps: number
      total: string
      items: Array<{ id: string; itemId: string; itemName: string; quantity: number; unitPrice: string }>
    }
    expect(order).toMatchObject({
      subtotal: '10.000',
      discountAmount: '0.000',
      taxAmount: '0.500',
      serviceBase: '10.000',
      serviceAmount: '1.000',
      total: '11.500',
    })

    const saleRes = await s.sale({
      restaurantOrderId: order.id,
      orderType: order.orderType,
      expectedUpdatedAt: order.updatedAt,
      warehouseId: s.f.a1.warehouseId,
      posOpeningEntryId: s.f.openings[0].id,
      cartItems: [{
        restaurantOrderItemId: order.items[0].id,
        itemId: order.items[0].itemId,
        name: order.items[0].itemName,
        quantity: order.items[0].quantity,
        unitPrice: order.items[0].unitPrice,
        total: '10.000',
        modifiers: [],
        discount: '0.000',
        taxAmount: '0.500',
      }],
      subtotal: order.subtotal,
      discount: order.discountAmount,
      tax: order.taxAmount,
      tipAmount: order.tipAmount,
      total: order.total,
      serviceAmount: order.serviceAmount,
      serviceBase: order.serviceBase,
      serviceRateBps: order.serviceRateBps,
      servicePolicyRevision: String(order.servicePolicyRevision),
      payments: [{ method: 'cash', amount: '11.500' }],
    })
    expect(saleRes.status).toBe(200)
    const sale = await saleRes.json() as { id: string }

    expect(await s.rows(
      'select subtotal, discount_amount, tax_amount, service_amount, total from sales where tenant_id=$1 and id=$2',
      [s.f.a.tenantId, sale.id],
    )).toEqual([{
      subtotal: '10.000',
      discount_amount: '0.000',
      tax_amount: '0.500',
      service_amount: '1.000',
      total: '11.500',
    }])
    expect(await s.rows(
      'select method, amount, applied_amount, voided_at from payments where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, sale.id],
    )).toEqual([{
      method: 'cash',
      amount: '11.500',
      applied_amount: '11.500',
      voided_at: null,
    }])

    const lines = await voucherLines(s, sale.id, 'sale')
    const typed = lines.filter((line) => line.line_kind !== null)
    expect(typed).toHaveLength(2)
    expect(typed.every((line) => line.account_id === income)).toBe(true)
    expect(typed.find((line) => line.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '0.000', credit: '10.000',
    })
    expect(typed.find((line) => line.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '0.000', credit: '1.000',
    })
    expect(lines.filter((line) => line.account_id === cash)).toEqual([
      expect.objectContaining({ account_id: cash, debit: '11.500', credit: '0.000' }),
    ])
    expect(lines.filter((line) => line.account_id === tax)).toEqual([
      expect.objectContaining({ account_id: tax, debit: '0.000', credit: '0.500' }),
    ])
    await expectBalanced(s, sale.id, 'sale')
  })

  it.each(['salon', 'retail'] as const)(
    'stores NULL service-charge evidence and zero service_charge rows for %s sales',
    async (businessType) => {
      const s = splitScenario()
      const tenantId = crypto.randomUUID()
      const slug = `non-resto-${businessType}-${tenantId.slice(0, 8)}`
      const activityId = crypto.randomUUID()
      const actorId = crypto.randomUUID()
      const branchId = crypto.randomUUID()
      const warehouseId = crypto.randomUUID()
      const posProfileId = crypto.randomUUID()
      const openingId = crypto.randomUUID()
      const itemId = crypto.randomUUID()
      const fiscalYearId = crypto.randomUUID()
      const incomeId = crypto.randomUUID()
      const cashId = crypto.randomUUID()
      const receivableId = crypto.randomUUID()
      const stockId = crypto.randomUUID()
      const cogsId = crypto.randomUUID()
      const payableId = crypto.randomUUID()
      const advanceId = crypto.randomUUID()
      const giftCardId = crypto.randomUUID()
      const cashOverShortId = crypto.randomUUID()

      await s.rows(
        `insert into tenants
           (id, slug, name, email, currency, business_type, service_charge_enabled, service_charge_rate_bps)
         values ($1,$2,$2,$3,'KWD',$4,false,null)`,
        [tenantId, slug, `${slug}@example.test`, businessType],
      )
      await s.rows(
        `insert into activities (id, tenant_id, name, business_type, is_default)
         values ($1,$2,$3,$4,true)`,
        [activityId, tenantId, businessType, businessType],
      )
      await s.rows(
        `insert into users (id, tenant_id, full_name, email, password_hash, role, access_mode)
         values ($1,$2,'Owner',$3,'fixture','owner','company')`,
        [actorId, tenantId, `owner@${slug}.test`],
      )
      await s.rows(
        `insert into branches (id, tenant_id, activity_id, code, name, is_default)
         values ($1,$2,$3,'MAIN','MAIN',true)`,
        [branchId, tenantId, activityId],
      )
      await s.rows(
        `insert into warehouses (id, tenant_id, branch_id, name, code, is_default)
         values ($1,$2,$3,'MAIN','MAIN',true)`,
        [warehouseId, tenantId, branchId],
      )
      await s.rows(
        `insert into pos_profiles (id, tenant_id, branch_id, warehouse_id, name, status)
         values ($1,$2,$3,$4,'POS-1','active')`,
        [posProfileId, tenantId, branchId, warehouseId],
      )
      await s.rows(
        `insert into pos_profile_users (tenant_id, pos_profile_id, user_id)
         values ($1,$2,$3)`,
        [tenantId, posProfileId, actorId],
      )
      await s.rows(
        `insert into pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method)
         values ($1,$2,'cash')`,
        [tenantId, posProfileId],
      )
      await s.rows(
        `insert into pos_opening_entries (id, tenant_id, branch_id, warehouse_id, user_id, pos_profile_id, entry_number)
         values ($1,$2,$3,$4,$5,$6,'OPN-1')`,
        [openingId, tenantId, branchId, warehouseId, actorId, posProfileId],
      )
      await s.rows(
        `insert into pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
         values ($1,$2,'cash','20.000')`,
        [tenantId, openingId],
      )
      await s.rows(
        `insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
         values ($1,$2,'2020-2035','2020-01-01'::date,'2035-12-31'::date,false)`,
        [fiscalYearId, tenantId],
      )
      await s.rows(
        `insert into chart_of_accounts
           (id, tenant_id, account_number, name, root_type, account_type, currency)
         values
           ($1,$10,'1400','Inventory','asset','stock','KWD'),
           ($2,$10,'5100','COGS','expense','cost_of_goods_sold','KWD'),
           ($3,$10,'1100','Accounts Receivable','asset','receivable','KWD'),
           ($4,$10,'4100','Sales Revenue','income','income_account','KWD'),
           ($5,$10,'1200','Cash','asset','cash','KWD'),
           ($6,$10,'2100','Accounts Payable','liability','payable','KWD'),
           ($7,$10,'2300','Customer Advances','liability','current_liability','KWD'),
           ($8,$10,'2400','Gift Card Liability','liability','current_liability','KWD'),
           ($9,$10,'5200','Cash Over/Short','expense','expense_account','KWD')`,
        [stockId, cogsId, receivableId, incomeId, cashId, payableId, advanceId, giftCardId, cashOverShortId, tenantId],
      )
      await s.rows(
        `insert into accounting_settings
           (tenant_id, default_stock_account_id, default_cogs_account_id, default_receivable_account_id,
            default_income_account_id, default_cash_account_id, default_payable_account_id,
            default_advance_received_account_id, default_gift_card_liability_account_id,
            default_cash_over_short_account_id, current_fiscal_year_id, auto_post_sales)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true)`,
        [
          tenantId, stockId, cogsId, receivableId, incomeId, cashId, payableId,
          advanceId, giftCardId, cashOverShortId, fiscalYearId,
        ],
      )
      await s.rows(
        `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock, kind, duration_minutes)
         values ($1,$2,$3,$4,'6.000','0.000',false,$5,$6)`,
        [
          itemId, tenantId, businessType === 'salon' ? 'Service' : 'Retail Item',
          `NR-${businessType}-${itemId.slice(0, 8)}`,
          businessType === 'salon' ? 'service' : 'product',
          businessType === 'salon' ? 30 : null,
        ],
      )
      if (businessType === 'salon') {
        await s.rows(
          `insert into salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone)
           values ($1,1,now(),'salon-4-5/1','UTC')`,
          [tenantId],
        )
        await s.rows(
          `insert into commission_service_overrides
             (id, tenant_id, user_id, service_id, rule_kind, effective_from, created_by)
           values ($1,$2,$3,$4,'ZERO','2026-01-01'::date,$3)`,
          [crypto.randomUUID(), tenantId, actorId, itemId],
        )
      }

      let saleId = ''
      try {
        ;(authWithCompany as jest.Mock).mockResolvedValue({
          user: {
            id: actorId,
            tenantId,
            tenantSlug: slug,
            role: 'owner',
            mode: 'company',
            isOwner: true,
            businessType,
          },
        })
        const response = await s.sale({
          warehouseId,
          posOpeningEntryId: openingId,
          cartItems: [{
            itemId,
            name: businessType === 'salon' ? 'Service' : 'Retail Item',
            quantity: 1,
            unitPrice: 6,
            ...(businessType === 'salon' ? { performers: [{ userId: actorId, shareBps: 10000 }] } : {}),
          }],
          subtotal: 6,
          discount: 0,
          tax: 0,
          total: 6,
          paymentMethod: 'cash',
          amountPaid: 6,
        })
        expect(response.status).toBe(200)
        const body = await response.json() as { id: string }
        saleId = body.id
      } finally {
        ;(authWithCompany as jest.Mock).mockResolvedValue({
          user: {
            id: s.f.cashier,
            tenantId: s.f.a.tenantId,
            tenantSlug: 'kitchen-a',
            role: 'owner',
            mode: 'company',
            isOwner: true,
            businessType: 'restaurant',
          },
        })
      }

      const [tenant] = await s.rows(
        'select business_type, service_charge_enabled, service_charge_rate_bps from tenants where id=$1',
        [tenantId],
      )
      expect(tenant).toEqual({
        business_type: businessType,
        service_charge_enabled: false,
        service_charge_rate_bps: null,
      })

      const [sale] = await s.rows(
        `select subtotal, total, service_policy_revision, service_rate_bps,
                service_base, service_amount, service_removal_id,
                service_posting_exception, service_posting_evidence_status,
                service_return_posting_basis
           from sales where tenant_id=$1 and id=$2`,
        [tenantId, saleId],
      )
      // Non-restaurant invoices store NULL service evidence, distinct from
      // policy-tracked zero ('0.000') restaurant invoices.
      expect(sale).toEqual({
        subtotal: '6.000',
        total: '6.000',
        service_policy_revision: null,
        service_rate_bps: null,
        service_base: null,
        service_amount: null,
        service_removal_id: null,
        service_posting_exception: null,
        service_posting_evidence_status: null,
        service_return_posting_basis: null,
      })
      expect(sale.service_amount).toBeNull()
      expect(sale.service_amount).not.toBe('0.000')

      expect(await s.rows(
        `select id, line_kind, total from sale_items
          where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
        [tenantId, saleId],
      )).toEqual([])
      expect(await s.rows(
        `select id, line_kind from gl_entries
          where tenant_id=$1 and voucher_type='sale' and voucher_id=$2 and line_kind='service_charge'`,
        [tenantId, saleId],
      )).toEqual([])
    },
  )

  it('keeps the legacy GL voucher shape when settling a legacy split part with NULL service_amount', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const cash = s.f.accounts.accounts.cash
    const dish = await createDish(s, 'Legacy Split 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
      snapshot: false,
    })
    const [orderRow] = await s.rows(
      `select service_policy_revision, service_rate_bps, service_base, service_amount, service_currency
         from restaurant_orders where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, order.orderId],
    )
    expect(orderRow).toEqual({
      service_policy_revision: null,
      service_rate_bps: null,
      service_base: null,
      service_amount: null,
      service_currency: null,
    })

    const saved = await confirmSplit(s, order, { mode: 'equal', partCount: 2 }, splitPost)
    expect(saved.split.parts).toHaveLength(2)
    const part = saved.split.parts[0]
    const [partRow] = await s.rows(
      `select service_amount from restaurant_bill_parts where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, part.id],
    )
    expect(partRow).toEqual({ service_amount: null })

    const response = await sellPart(s, order, part, saved)
    expect(response.status).toBe(200)
    const invoice = await response.json() as { id: string }

    const [saleRow] = await s.rows(
      `select service_amount from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(saleRow).toEqual({ service_amount: null })

    const lines = await voucherLines(s, invoice.id, 'sale')
    expect(lines.filter((line) => line.line_kind === 'service_charge')).toEqual([])
    expect(lines.filter((line) => line.line_kind === 'goods')).toEqual([])
    expect(lines.find((line) => line.account_id === income && line.credit === '5.000' && line.line_kind === null))
      .toBeTruthy()
    expect(lines.find((line) => line.account_id === cash && line.debit === '5.000')).toBeTruthy()
    await expectBalanced(s, invoice.id, 'sale')
  })
})
