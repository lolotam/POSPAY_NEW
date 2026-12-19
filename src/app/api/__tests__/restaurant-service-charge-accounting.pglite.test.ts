/** @jest-environment node */
import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import {
  createDish, createOrder, saleBody, settle, goodsLine, returnOf, returnRow, glRows, exceptionActivities,
  setAutoPost, ensureCardMode, ensureLoyaltyTier, confirmSplit, sellPart,
  type Scenario,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { PUT as voidSale } from '../sales/[id]/route'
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

async function setDefaultIncome(s: Scenario, accountId: string) {
  await s.rows(
    'update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
    [accountId, s.f.a.tenantId],
  )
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

  it('refuses an inactive income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Inactive Income', isActive: false })
    await setDefaultIncome(s, account)
    const dish = await createDish(s, 'Inactive 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const before = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from stock_movements where tenant_id=$1)::int as movements,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    const after = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from stock_movements where tenant_id=$1)::int as movements,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    expect(after).toEqual(before)
    expect(await s.rows('select status, sale_id from restaurant_orders where id=$1', [order.orderId]))
      .toEqual([{ status: 'open', sale_id: null }])
  })

  it('refuses a foreign income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Foreign Income', tenantId: s.f.b.tenantId })
    await setDefaultIncome(s, account)
    const dish = await createDish(s, 'Foreign 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
    expect(await s.rows('select id from gl_entries where tenant_id=$1 and voucher_id=$2', [s.f.a.tenantId, order.orderId]))
      .toEqual([])
  })

  it('refuses a group income account and rolls back the whole sale (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, { name: 'Group Income', isGroup: true })
    await setDefaultIncome(s, account)
    const dish = await createDish(s, 'Group 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
  })

  it('refuses an income setting that points at an expense account (AC-042)', async () => {
    const s = splitScenario()
    const account = await createIncomeAccount(s, {
      name: 'Expense Account', rootType: 'expense', accountType: 'expense_account',
    })
    await setDefaultIncome(s, account)
    const dish = await createDish(s, 'Expense 10', '10.000')
    const order = await createOrder(s, { items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }] })
    const response = await s.sale(saleBody(order))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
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
    } finally {
      await setAutoPost(s, true)
    }
  })

  it('posts the return against the original service account after the mapping changes (AC-040)', async () => {
    const s = splitScenario()
    const incomeA = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Change 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const incomeB = await createIncomeAccount(s, { name: 'Changed Sales Income' })
    await setDefaultIncome(s, incomeB)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    const service = lines.filter((line) => line.line_kind === 'service_charge')
    expect(service).toHaveLength(1)
    expect(service[0]).toMatchObject({ account_id: incomeA, debit: '0.400', credit: '0.000' })
    const goods = lines.filter((line) => line.line_kind === 'goods')
    expect(goods).toHaveLength(1)
    expect(goods[0]).toMatchObject({ account_id: incomeB, debit: '4.000', credit: '0.000' })
    expect(lines.find((line) => line.account_id === s.f.accounts.accounts.cash && line.credit === '4.400')).toBeTruthy()
    await expectBalanced(s, returned.id, 'refund')
    expect((await returnRow(s, returned.id)).service_posting_exception).toBeNull()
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

  it('rolls back the order completion writer when the income mapping is invalid', async () => {
    const s = splitScenario()
    const invalid = await createIncomeAccount(s, { name: 'Inactive Writer Income', isActive: false })
    await setDefaultIncome(s, invalid)
    const dish = await createDish(s, 'Writer Invalid 10', '10.000')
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
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await s.rows('select id from sales where restaurant_order_id=$1', [order.orderId])).toEqual([])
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
})
