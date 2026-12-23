/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import {
  createDish, createOrder, settle, goodsLine, returnOf, returnRow, glRows, exceptionActivities,
  setAutoPost, confirmSplit, sellPart, serviceLines, ensureCardMode,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'
import { POST as removePost } from '../restaurant-orders/[id]/service-charge/remove/route'
import { GET as exceptionsRoute } from '../accounting/service-charge-exceptions/route'
import { GET as openingEntryRoute } from '../pos-opening-entries/[id]/route'
import { authWithCompany } from '@/lib/auth'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>

async function removalRequest(orderId: string, body: object) {
  const request = new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    },
  )
  return removePost(request, { params: Promise.resolve({ id: orderId }) })
}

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

async function createCostCenter(s: Scenario, name: string) {
  const id = crypto.randomUUID()
  await s.rows('insert into cost_centers (id, tenant_id, name) values ($1,$2,$3)', [
    id, s.f.a.tenantId, name,
  ])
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
    `select coalesce(sum(debit),0)=coalesce(sum(credit),0) as balanced
     from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3`,
    [s.f.a.tenantId, voucherType, voucherId],
  )
  expect(row).toMatchObject({ balanced: true })
}

interface ExceptionReportRow {
  originalSaleId: string | null
  originalInvoiceNumber: string | null
  returnId: string
  returnInvoiceNumber: string
  branchId: string
  currency: string
  originalServiceAmount: string
  refundedServiceAmount: string
  evidenceStatus: string | null
  postingBasis: string | null
  exceptionMarker: string
  returnVoucherNumber: string | null
  status: string
}

interface ExceptionReportPayload {
  data: ExceptionReportRow[]
  voided: ExceptionReportRow[]
}

async function readExceptionsReport(s: Scenario): Promise<ExceptionReportPayload> {
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce({
    user: {
      id: s.f.cashier,
      tenantId: s.f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'accounts_manager',
      mode: 'company',
      isOwner: false,
      businessType: 'restaurant',
    },
  })
  const response = await exceptionsRoute(
    new NextRequest(
      'http://localhost/api/accounting/service-charge-exceptions?branchId=' + s.f.a1.branchId,
      { headers: { ...errorContractHeaders() } },
    ),
  )
  expect(response.status).toBe(200)
  return await response.json() as ExceptionReportPayload
}

async function expectAffectedReturn(
  s: Scenario,
  input: {
    originalSaleId: string
    returnId: string
    expectedTotal: string
    expectedServiceBase: string
    expectedOriginalService: string
    expectedRefundedService: string
    evidenceStatus: 'missing' | 'unusable'
    postingBasis: 'current_income_mapping' | 'posting_disabled'
    autoPostSales: boolean
    hasReturnVoucher: boolean
  },
) {
  const [originalSale] = await s.rows(
    'select invoice_no, service_amount from sales where tenant_id=$1 and id=$2',
    [s.f.a.tenantId, input.originalSaleId],
  )
  const [returnSale] = await s.rows(
    `select invoice_no, total, service_amount, service_base, return_against,
       service_posting_exception, service_posting_evidence_status, service_return_posting_basis
     from sales where tenant_id=$1 and id=$2`,
    [s.f.a.tenantId, input.returnId],
  )
  expect(originalSale.service_amount).toBe(input.expectedOriginalService)
  expect(returnSale).toMatchObject({
    total: input.expectedTotal,
    service_amount: input.expectedRefundedService,
    service_base: input.expectedServiceBase,
    return_against: input.originalSaleId,
    service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    service_posting_evidence_status: input.evidenceStatus,
    service_return_posting_basis: input.postingBasis,
  })

  const [originalServiceLine] = await serviceLines(s, input.originalSaleId)
  expect(originalServiceLine).toBeTruthy()
  const returnServiceRows = await serviceLines(s, input.returnId)
  if (input.expectedRefundedService === '0.000') {
    expect(returnServiceRows).toEqual([])
  } else {
    expect(returnServiceRows).toHaveLength(1)
    expect(returnServiceRows[0]).toMatchObject({
      line_kind: 'service_charge',
      item_id: null,
      item_name: 'Service charge',
      quantity: '-1.000',
      unit_price: input.expectedRefundedService,
      total: '-' + input.expectedRefundedService,
      original_sale_item_id: originalServiceLine.id,
    })
  }

  const activities = await exceptionActivities(s, input.returnId)
  expect(activities).toHaveLength(1)
  expect(activities[0].metadata).toMatchObject({
    event: 'service_charge_original_posting_missing',
    marker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    originalSaleId: input.originalSaleId,
    originalInvoiceNumber: String(originalSale.invoice_no),
    originalServiceLineId: String(originalServiceLine.id),
    returnId: input.returnId,
    branchId: s.f.a1.branchId,
    currency: 'KWD',
    originalServiceAmount: input.expectedOriginalService,
    refundedServiceAmount: input.expectedRefundedService,
    evidenceStatus: input.evidenceStatus,
    postingBasis: input.postingBasis,
    autoPostSales: input.autoPostSales,
  })

  const report = await readExceptionsReport(s)
  const matches = report.data.filter((row) => row.returnId === input.returnId)
  expect(matches).toHaveLength(1)
  expect(report.voided.filter((row) => row.returnId === input.returnId)).toEqual([])
  expect(matches[0]).toMatchObject({
    originalSaleId: input.originalSaleId,
    originalInvoiceNumber: String(originalSale.invoice_no),
    returnId: input.returnId,
    returnInvoiceNumber: String(returnSale.invoice_no),
    branchId: s.f.a1.branchId,
    currency: 'KWD',
    originalServiceAmount: input.expectedOriginalService,
    refundedServiceAmount: input.expectedRefundedService,
    evidenceStatus: input.evidenceStatus,
    postingBasis: input.postingBasis,
    exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    returnVoucherNumber: input.hasReturnVoucher ? String(returnSale.invoice_no) : null,
    status: 'completed',
  })
}

async function expectAbsentFromExceptionReport(
  s: Scenario,
  match: { returnId?: string; originalSaleId?: string },
) {
  const report = await readExceptionsReport(s)
  const predicate = (row: ExceptionReportRow) =>
    (match.returnId !== undefined && row.returnId === match.returnId) ||
    (match.originalSaleId !== undefined && row.originalSaleId === match.originalSaleId)
  expect(report.data.filter(predicate)).toEqual([])
  expect(report.voided.filter(predicate)).toEqual([])
}

async function readDrawerSnapshot(s: Scenario) {
  const response = await openingEntryRoute(
    new NextRequest('http://localhost/api/pos-opening-entries/' + s.f.openings[0].id),
    { params: Promise.resolve({ id: s.f.openings[0].id }) },
  )
  expect(response.status).toBe(200)
  const payload = await response.json() as {
    calculatedTotals: {
      totalSales: number
      totalReturns: number
      netSales: number
      totalTransactions: number
    }
    paymentMethodBreakdown: {
      openingBalances: Record<string, number>
      salesByMethod: Record<string, {
        sales: number; returns: number; netSales: number; transactionCount: number
      }>
      expectedAmounts: Record<string, number>
      varianceByMethod: Record<string, number>
      totalVariance: number
    }
  }
  return {
    calculatedTotals: payload.calculatedTotals,
    paymentMethodBreakdown: payload.paymentMethodBreakdown,
  }
}

async function splitInvoiceSnapshot(s: Scenario, orderId: string, saleId: string) {
  const [sale, items, payments, refunds, returns, gl, parts] = await Promise.all([
    s.rows(
      `select id, invoice_no, status, subtotal, total, paid_amount, tip_amount,
         restaurant_added_tip, restaurant_allocated_tip, service_base, service_amount,
         service_rate_bps, service_policy_revision, service_posting_exception,
         service_posting_evidence_status, service_return_posting_basis
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, saleId],
    ),
    s.rows(
      `select id, line_kind, item_id, item_name, quantity, unit_price, total
       from sale_items where tenant_id=$1 and sale_id=$2
       order by line_kind nulls last, item_name, id`,
      [s.f.a.tenantId, saleId],
    ),
    s.rows(
      `select id, method, amount, voided_at
       from payments where tenant_id=$1 and sale_id=$2
       order by sort_order, created_at, id`,
      [s.f.a.tenantId, saleId],
    ),
    s.rows(
      'select id, sale_id, original_sale_id, amount, method from refunds where tenant_id=$1 and original_sale_id=$2',
      [s.f.a.tenantId, saleId],
    ),
    s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [s.f.a.tenantId, saleId],
    ),
    glRows(s, saleId),
    s.rows(
      `select part_no, mode, subtotal, tip_amount, service_amount, total
       from restaurant_bill_parts
       where tenant_id=$1 and order_id=$2
       order by part_no`,
      [s.f.a.tenantId, orderId],
    ),
  ])
  return { sale: sale[0], items, payments, refunds, returns, gl, parts }
}

/** A ten-dish invoice that carries 1.000 of stored service and no GL posting. */
async function missingPostingInvoice(s: Scenario, name: string) {
  await setAutoPost(s, false)
  const dish = await createDish(s, name, '1.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
  })
  const invoice = await settle(s, order)
  return { invoice, line: await goodsLine(s, invoice.id) }
}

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
     set default_income_account_id=$1, default_cost_center_id=null, auto_post_sales=true
     where tenant_id=$2`,
    [baseIncomeId, s.f.a.tenantId],
  )
})

describe('service charge posting exceptions (US4/US5, D4)', () => {
  it('AC-082 refunds the commercial service with both postings disabled and flags the return once', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const { invoice, line } = await missingPostingInvoice(s, 'Except 10')
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('4.400')
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await glRows(s, returned.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '0.400',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'missing',
      service_return_posting_basis: 'posting_disabled',
    })
    const activities = await exceptionActivities(s, returned.id)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_original_posting_missing',
      marker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      originalServiceAmount: '1.000',
      refundedServiceAmount: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
    })
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('AC-083 posts a balanced refund on the current mapping and never repairs the historical sale voucher', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const { invoice, line } = await missingPostingInvoice(s, 'Fallback 10')
    await setAutoPost(s, true)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.find((row) => row.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '4.000', credit: '0.000',
    })
    expect(lines.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '0.400', credit: '0.000',
    })
    expect(lines.find((row) => row.account_id === s.f.accounts.accounts.cash && row.credit === '4.400'))
      .toBeTruthy()
    await expectBalanced(s, returned.id, 'refund')
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_return_posting_basis: 'current_income_mapping',
      service_posting_evidence_status: 'missing',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    })
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'current_income_mapping',
      autoPostSales: true,
      hasReturnVoucher: true,
    })
  })

  it('AC-084 flags a missing typed credit despite posting having been enabled and returns in full', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Deleted Credit 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    expect(await glRows(s, invoice.id, 'sale')).not.toEqual([])
    await s.rows(
      `delete from gl_entries where tenant_id=$1 and voucher_type='sale' and voucher_id=$2
         and line_kind='service_charge'`,
      [s.f.a.tenantId, invoice.id],
    )
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 10)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('11.000')
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '1.000',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'missing',
      service_return_posting_basis: 'current_income_mapping',
    })
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '1.000',
    })
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    await expectBalanced(s, returned.id, 'refund')
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '11.000' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '11.000',
      expectedServiceBase: '10.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '1.000',
      evidenceStatus: 'missing',
      postingBasis: 'current_income_mapping',
      autoPostSales: true,
      hasReturnVoucher: true,
    })
  })

  it('AC-085 returns 0.400 then 0.500 at a current rate of 15% and refuses the excess 0.200', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Fifteen 10')
    await s.rows(
      `update tenants set service_charge_enabled=true, service_charge_rate_bps=1500, service_charge_revision=2 where id=$1`,
      [s.f.a.tenantId],
    )
    try {
      const first = await returnOf(s, invoice.id, line, 4)
      expect(first.status).toBe(200)
      const firstSale = await first.json() as { id: string }
      const second = await returnOf(s, invoice.id, line, 5)
      expect(second.status).toBe(200)
      const secondSale = await second.json() as { id: string }
      expect(await returnRow(s, firstSale.id)).toMatchObject({ service_amount: '0.400' })
      expect(await returnRow(s, secondSale.id)).toMatchObject({ service_amount: '0.500' })
      // Only 0.100 of the stored service remains: a request for 0.200 exceeds it.
      const excess = await returnOf(s, invoice.id, line, 1, { serviceAmount: '0.200' })
      expect(excess.status).toBe(409)
      expect(await excess.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })
      expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toHaveLength(2)
      // The legitimate last release completes the entitlement.
      const third = await returnOf(s, invoice.id, line, 1)
      expect(third.status).toBe(200)
      const thirdSale = await third.json() as { id: string }
      expect(await returnRow(s, thirdSale.id)).toMatchObject({ service_amount: '0.100' })
      const refunded = await s.rows(
        `select (sum(service_amount))::text as service from sales
         where return_against=$1 and status<>'void'`, [invoice.id],
      )
      expect(refunded).toEqual([{ service: '1.000' }])
      expect(await s.rows(
        'select sum(amount)::text as amount from refunds where tenant_id=$1 and original_sale_id=$2',
        [s.f.a.tenantId, invoice.id],
      )).toEqual([{ amount: '11.000' }])
      for (const expected of [
        { returnId: firstSale.id, total: '4.400', base: '4.000', service: '0.400' },
        { returnId: secondSale.id, total: '5.500', base: '9.000', service: '0.500' },
        { returnId: thirdSale.id, total: '1.100', base: '10.000', service: '0.100' },
      ]) {
        await expectAffectedReturn(s, {
          originalSaleId: invoice.id,
          returnId: expected.returnId,
          expectedTotal: expected.total,
          expectedServiceBase: expected.base,
          expectedOriginalService: '1.000',
          expectedRefundedService: expected.service,
          evidenceStatus: 'missing',
          postingBasis: 'posting_disabled',
          autoPostSales: false,
          hasReturnVoucher: false,
        })
      }
      expect(await s.rows(
        'select id from sales where tenant_id=$1 and return_against=$2',
        [s.f.a.tenantId, invoice.id],
      )).toHaveLength(3)
    } finally {
      await s.rows(
        `update tenants set service_charge_enabled=false, service_charge_rate_bps=null, service_charge_revision=0 where id=$1`,
        [s.f.a.tenantId],
      )
    }
  })

  it('AC-086 refunds a split rounding share of 3.667 with 0.334 service and excludes the tip', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Round 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const saved = await confirmSplit(s, order, { mode: 'equal', partCount: 3 }, splitPost)
    // Settle a sibling split invoice (part 1) before returning part 2 so the
    // test verifies an issued sibling invoice and all split shares stay intact.
    const siblingPart = saved.split.parts[0]
    expect(siblingPart).toMatchObject({ subtotal: '3.334', serviceAmount: '0.333', tipAmount: '0.000', total: '3.667' })
    const siblingSold = await sellPart(s, order, siblingPart, saved)
    expect(siblingSold.status).toBe(200)
    const siblingInvoice = await siblingSold.json() as { id: string; updatedAt: string }
    // AC-024/FR-018: the equal-division cursor leaves the rounding unit of the
    // service on the second share (3.333 merchandise + 0.334 service).
    const part = saved.split.parts[1]
    expect(part).toMatchObject({ subtotal: '3.333', serviceAmount: '0.334', tipAmount: '0.000', total: '3.667' })
    // AC-086: the 0.250 tip is added when the part is settled.
    const sold = await sellPart(s, order, part, { updatedAt: siblingInvoice.updatedAt, split: saved.split }, {
      total: '3.917', amountPaid: '3.917', additionalTipAmount: '0.250',
    })
    expect(sold.status).toBe(200)
    const invoice = await sold.json() as { id: string }
    const line = await goodsLine(s, invoice.id)
    const siblingBefore = await splitInvoiceSnapshot(s, order.orderId, siblingInvoice.id)
    expect(siblingBefore.sale).toMatchObject({
      id: siblingInvoice.id,
      status: 'completed',
      subtotal: '3.334',
      total: '3.667',
      paid_amount: '3.667',
      tip_amount: '0.000',
      restaurant_added_tip: '0.000',
      service_base: '3.334',
      service_amount: '0.333',
      service_posting_exception: null,
    })
    expect(siblingBefore.parts).toEqual([
      { part_no: 1, mode: 'equal', subtotal: '3.334', tip_amount: '0.000', service_amount: '0.333', total: '3.667' },
      { part_no: 2, mode: 'equal', subtotal: '3.333', tip_amount: '0.000', service_amount: '0.334', total: '3.667' },
      { part_no: 3, mode: 'equal', subtotal: '3.333', tip_amount: '0.000', service_amount: '0.333', total: '3.666' },
    ])
    expect(siblingBefore.refunds).toEqual([])
    expect(siblingBefore.returns).toEqual([])
    expect(siblingBefore.gl).toEqual([])
    const [targetSaleBefore] = await s.rows(
      `select total, paid_amount, tip_amount, restaurant_added_tip, service_base, service_amount
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )
    expect(targetSaleBefore).toMatchObject({
      total: '3.917', paid_amount: '3.917', tip_amount: '0.250',
      restaurant_added_tip: '0.250', service_base: '3.333', service_amount: '0.334',
    })
    // An equal-share part returns through its quantity share, and the requested
    // cash refund must equal the computed money part of the split return
    // (merchandise plus stored service; the tip is excluded).
    const response = await s.sale({
      warehouseId: s.f.a1.warehouseId,
      posOpeningEntryId: s.f.openings[0].id,
      isReturn: true,
      returnAgainst: invoice.id,
      refundMethod: 'cash',
      refundAmount: '3.667',
      subtotal: '-3.667',
      total: '-3.667',
      cartItems: [{
        itemId: line.item_id,
        name: line.item_name,
        originalSaleItemId: line.id,
        unitPrice: String(line.unit_price),
        quantityShare: { numerator: '1', denominator: '3' },
      }],
    })
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string; refundAmount: number }
    expect(returned).toMatchObject({ total: '3.667', refundAmount: 3.667 })
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '0.334',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    })
    // The other invoices keep their service and the voluntary tip stays.
    expect(await splitInvoiceSnapshot(s, order.orderId, siblingInvoice.id)).toEqual(siblingBefore)
    expect(await s.rows(
      `select total, paid_amount, tip_amount, restaurant_added_tip, service_base, service_amount
       from sales where tenant_id=$1 and id=$2`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([targetSaleBefore])
    await expectAbsentFromExceptionReport(s, { originalSaleId: siblingInvoice.id })
    expect(await s.rows('select id from refunds where original_sale_id=$1', [invoice.id])).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '3.667' }])
    expect(await glRows(s, returned.id)).toEqual([])
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '3.667',
      expectedServiceBase: '3.333',
      expectedOriginalService: '0.334',
      expectedRefundedService: '0.334',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('keeps the original account and cost center when the historical posting is valid and usable', async () => {
    const s = splitScenario()
    const incomeA = s.f.accounts.accounts.income
    const center = await createCostCenter(s, 'Original Center')
    await s.rows(
      'update accounting_settings set default_cost_center_id=$1 where tenant_id=$2',
      [center, s.f.a.tenantId],
    )
    const dish = await createDish(s, 'Valid 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const incomeB = await createIncomeAccount(s, { name: 'Changed Income' })
    await setDefaultIncome(s, incomeB)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    const lines = await voucherLines(s, returned.id, 'refund')
    expect(lines.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      account_id: incomeA, debit: '0.400', cost_center_id: center,
    })
    expect(lines.find((row) => row.line_kind === 'goods')).toMatchObject({
      account_id: incomeB, debit: '4.000', cost_center_id: center,
    })
    await expectBalanced(s, returned.id, 'refund')
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: null,
      service_posting_evidence_status: null,
      service_return_posting_basis: 'original_posting',
    })
    expect(await exceptionActivities(s, returned.id)).toEqual([])
    await expectAbsentFromExceptionReport(s, { returnId: returned.id })
  })

  it('marks duplicated typed credits as unusable evidence and still refunds the commercial service', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Duplicated 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    await s.rows(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
         voucher_number, line_kind, remarks)
       values ($1,'2026-12-18',$2,'0.000','2.000','sale',$3,'DUP-SERVICE-2','service_charge','Second typed credit')`,
      [s.f.a.tenantId, income, invoice.id],
    )
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '0.400',
      service_posting_evidence_status: 'unusable',
      service_return_posting_basis: 'current_income_mapping',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    })
    const activities = await exceptionActivities(s, returned.id)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({ evidenceStatus: 'unusable' })
    await expectBalanced(s, returned.id, 'refund')
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'unusable',
      postingBasis: 'current_income_mapping',
      autoPostSales: true,
      hasReturnVoucher: true,
    })
  })

  it('reverses nothing and flags nothing when the stored service is zero', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Zero 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }], rateBps: 0,
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    expect(await serviceLines(s, returned.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_posting_exception: null,
      service_return_posting_basis: null,
    })
    expect(await exceptionActivities(s, returned.id)).toEqual([])
    await expectAbsentFromExceptionReport(s, { returnId: returned.id })
  })

  it('keeps a removed charge at zero through a return without a marker', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Removed Except 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
    })
    const removal = await removalRequest(order.orderId, {
      expectedUpdatedAt: order.updatedAt, reason: 'Guest complaint',
    })
    expect(removal.status).toBe(200)
    const removed = await removal.json() as {
      updatedAt: string; total: string
      serviceCharge: { amount: string; base: string; removalId: string; removed: boolean }
    }
    expect(removed).toMatchObject({
      total: '10.000', serviceCharge: { amount: '0.000', removed: true },
    })
    const soldOrder = {
      ...order, updatedAt: removed.updatedAt, total: removed.total,
      serviceAmount: '0.000', serviceBase: removed.serviceCharge.base,
      serviceRemovalId: removed.serviceCharge.removalId,
    }
    const invoice = await settle(s, soldOrder)
    expect(await serviceLines(s, invoice.id)).toEqual([])
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('10.000')
    expect(await serviceLines(s, returned.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({ service_posting_exception: null })
    expect(await exceptionActivities(s, returned.id)).toEqual([])
    await expectAbsentFromExceptionReport(s, { returnId: returned.id })
  })

  it('treats a genuinely legacy invoice without service evidence as zero service (AC-069)', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Legacy 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000' }],
      snapshot: false,
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    expect(await serviceLines(s, returned.id)).toEqual([])
    expect(await returnRow(s, returned.id)).toMatchObject({ service_posting_exception: null })
    expect(await exceptionActivities(s, returned.id)).toEqual([])
    await expectAbsentFromExceptionReport(s, { returnId: returned.id })
  })

  it('AC-088 recovers the recorded return on an identical retry with one exception and at most one voucher', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Retry 10')
    const key = crypto.randomUUID()
    const first = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(first.status).toBe(200)
    const firstSale = await first.json() as { id: string; total?: string; refundAmount?: number }
    const readRetryEvidence = async () => {
      const [[counts], salesRows] = await Promise.all([
        s.rows(
          `select (select count(*) from refunds where tenant_id=$1 and original_sale_id=$2)::int as refund_rows,
                  (select count(*) from payments where tenant_id=$1 and sale_id in ($2,$3))::int as payment_rows,
                  (select count(*) from gl_entries where tenant_id=$1)::int as gl_all,
                  (select count(*) from gl_entries where tenant_id=$1 and voucher_id in ($2,$3))::int as order_gl,
                  (select count(*) from journal_entries where tenant_id=$1)::int as journal_all,
                  (select count(*) from activity_logs where tenant_id=$1 and entity_id=$3)::int as return_activities`,
          [s.f.a.tenantId, invoice.id, firstSale.id],
        ),
        s.rows(
          `select id, subtotal, total, paid_amount, service_base, service_amount, status
           from sales where tenant_id=$1 and id in ($2,$3) order by id`,
          [s.f.a.tenantId, invoice.id, firstSale.id],
        ),
      ])
      return { counts, salesRows }
    }
    const drawerAfterFirst = await readDrawerSnapshot(s)
    const stateAfterFirst = await readRetryEvidence()
    expect(stateAfterFirst.counts).toMatchObject({ refund_rows: 1, order_gl: 0 })

    const retry = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(retry.status).toBe(200)
    const retrySale = await retry.json() as { id: string; total?: string; refundAmount?: number }
    expect(retrySale.id).toBe(firstSale.id)
    expect(retrySale.total).toBe(firstSale.total)
    expect(retrySale.refundAmount).toBe(firstSale.refundAmount)
    expect(await readDrawerSnapshot(s)).toEqual(drawerAfterFirst)
    expect(await readRetryEvidence()).toEqual(stateAfterFirst)
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toHaveLength(1)
    expect(await exceptionActivities(s, firstSale.id)).toHaveLength(1)
    expect(await glRows(s, firstSale.id)).toEqual([])
    const refunded = await s.rows(
      'select sum(amount)::text as amount from refunds where original_sale_id=$1', [invoice.id],
    )
    expect(refunded).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: firstSale.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('AC-090 refuses an excessive reversal even when the historical posting is missing', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Excess Except 10')
    const response = await returnOf(s, invoice.id, line, 4, { serviceAmount: '0.700' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })
    expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
    await expectAbsentFromExceptionReport(s, { originalSaleId: invoice.id })
  })

  it('AC-090 rolls the return back when the current mandatory posting fails independently', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Invalid 10')
    await setAutoPost(s, true)
    const invalid = await createIncomeAccount(s, { name: 'Inactive Return Income', isActive: false })
    await setDefaultIncome(s, invalid)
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
    await expectAbsentFromExceptionReport(s, { originalSaleId: invoice.id })
  })

  it('AC-090 rolls the return back when the accounting exception activity cannot be written', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Audit 10')
    await s.rows(`
      create or replace function fail_service_charge_posting_activity() returns trigger language plpgsql as $$
      begin
        if NEW.metadata->>'event' = 'service_charge_original_posting_missing' then
          raise exception 'audit unavailable';
        end if;
        return NEW;
      end $$;
    `)
    await s.rows(`
      create trigger fail_service_charge_posting_activity before insert on activity_logs
        for each row execute function fail_service_charge_posting_activity();
    `)
    const key = crypto.randomUUID()
    try {
      const failed = await returnOf(s, invoice.id, line, 4, {}, key)
      expect(failed.status).toBe(500)
      expect(await s.rows('select id from sales where return_against=$1', [invoice.id])).toEqual([])
      expect(await s.rows('select id from refunds where original_sale_id=$1', [invoice.id])).toEqual([])
      expect(await glRows(s, invoice.id)).toEqual([])
      const keys = await s.rows(
        'select key from idempotency_keys where tenant_id=$1 and key=$2', [s.f.a.tenantId, key],
      )
      expect(keys).toEqual([])
      await expectAbsentFromExceptionReport(s, { originalSaleId: invoice.id })
    } finally {
      await s.rows('drop trigger if exists fail_service_charge_posting_activity on activity_logs')
      await s.rows('drop function if exists fail_service_charge_posting_activity()')
    }
    const retried = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(retried.status).toBe(200)
    const returned = await retried.json() as { id: string }
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('keeps the flagged return intact when a repeated void is refused', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Void Guard 10')
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string }
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    const voidResponse = await voidSale(
      request('sales/' + returned.id, 'PUT', { voidReason: 'Duplicate refund' }),
      { params: Promise.resolve({ id: returned.id }) },
    )
    expect(voidResponse.status).toBe(400)
    expect(await voidResponse.json()).toMatchObject({ issue: { code: 'RETURN_CANNOT_BE_VOIDED' } })
    expect(await returnRow(s, returned.id)).toMatchObject({ status: 'completed' })
    expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, returned.id],
    )).toEqual([{ amount: '4.400' }])
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('flags a missing original posting marker with zero reversal when a tiny line rounds the refund service to 0.000', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const mainDish = await createDish(s, 'Rounding Main 10', '10.000')
    const smallDish = await createDish(s, 'Rounding Small 0.004', '0.004')
    const order = await createOrder(s, {
      items: [
        { itemId: mainDish.itemId, itemName: mainDish.itemName, unitPrice: '10.000', quantity: 1 },
        { itemId: smallDish.itemId, itemName: smallDish.itemName, unitPrice: '0.004', quantity: 1 },
      ],
    })
    expect(order).toMatchObject({
      subtotal: '10.004',
      serviceAmount: '1.000',
      serviceBase: '10.004',
      serviceRateBps: 1000,
      total: '11.004',
    })
    const invoice = await settle(s, order)
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, invoice.id)).toMatchObject({
      service_amount: '1.000',
      service_base: '10.004',
      service_rate_bps: 1000,
      total: '11.004',
    })
    const smallLine = await goodsLine(s, invoice.id, smallDish.itemName)
    expect(String(smallLine.unit_price)).toBe('0.004')
    const response = await returnOf(s, invoice.id, smallLine, 1)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('0.004')
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await glRows(s, returned.id)).toEqual([])
    expect(await serviceLines(s, returned.id)).toEqual([])
    const refunded = await s.rows(
      'select sum(amount)::text as amount from refunds where original_sale_id=$1',
      [invoice.id],
    )
    expect(refunded).toEqual([{ amount: '0.004' }])
    expect(await returnRow(s, returned.id)).toMatchObject({
      service_amount: '0.000',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'missing',
      service_return_posting_basis: 'posting_disabled',
    })
    const activities = await exceptionActivities(s, returned.id)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_original_posting_missing',
      marker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      originalServiceAmount: '1.000',
      refundedServiceAmount: '0.000',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
    })
    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '0.004',
      expectedServiceBase: '0.004',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.000',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })

  it('AC-090 refuses an invalid refund tender within cap when the historical posting is missing', async () => {
    const s = splitScenario()
    await ensureCardMode(s)
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Invalid Tender Except 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order, {
      payments: [{ method: 'card', amount: '11.000' }],
    })
    const line = await goodsLine(s, invoice.id)
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, invoice.id)).toMatchObject({
      subtotal: '10.000',
      total: '11.000',
      service_amount: '1.000',
    })
    expect(await serviceLines(s, invoice.id)).toHaveLength(1)
    expect(await s.rows(
      'select method, amount::text as amount from payments where tenant_id=$1 and sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ method: 'card', amount: '11.000' }])

    // Re-enable posting for the return so any bypass would write a GL voucher.
    await setAutoPost(s, true)
    const before = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    const response = await returnOf(s, invoice.id, line, 4, {
      refundTenders: [{ method: 'cash', amount: '4.400' }],
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'REFUND_SPLIT_UNKNOWN_METHOD' })
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    expect(await s.rows(
      'select id from refunds where tenant_id=$1 and original_sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    expect(await s.rows(
      `select id from activity_logs where tenant_id=$1
         and metadata->>'event'='service_charge_original_posting_missing'
         and metadata->>'originalSaleId'=$2`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    const after = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    expect(after).toEqual(before)
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, invoice.id)).toMatchObject({
      service_amount: '1.000',
      total: '11.000',
    })
    await expectAbsentFromExceptionReport(s, { originalSaleId: invoice.id })
  })

  it('AC-090 refuses a valid return without processReturns when the historical posting is missing', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'Perm Except 10')
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, invoice.id)).toMatchObject({
      subtotal: '10.000',
      total: '11.000',
      service_amount: '1.000',
    })
    expect(await serviceLines(s, invoice.id)).toHaveLength(1)

    // Re-enable posting for the return so any bypass would write a GL voucher.
    await setAutoPost(s, true)
    const before = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: s.f.cashier,
        tenantId: s.f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role: 'cashier',
        mode: 'company',
        isOwner: false,
        businessType: 'restaurant',
      },
    })
    try {
      const response = await returnOf(s, invoice.id, line, 4)
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'Insufficient permissions' })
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
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    expect(await s.rows(
      'select id from refunds where tenant_id=$1 and original_sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    expect(await s.rows(
      `select id from activity_logs where tenant_id=$1
         and metadata->>'event'='service_charge_original_posting_missing'
         and metadata->>'originalSaleId'=$2`,
      [s.f.a.tenantId, invoice.id],
    )).toEqual([])
    const after = await s.rows(
      `select (select count(*) from gl_entries where tenant_id=$1)::int as gl,
              (select count(*) from refunds where tenant_id=$1)::int as refunds,
              (select count(*) from payments where tenant_id=$1)::int as payments,
              (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
      [s.f.a.tenantId],
    )
    expect(after).toEqual(before)
    expect(await glRows(s, invoice.id)).toEqual([])
    expect(await returnRow(s, invoice.id)).toMatchObject({
      service_amount: '1.000',
      total: '11.000',
    })
    await expectAbsentFromExceptionReport(s, { originalSaleId: invoice.id })
  })

  it('AC-085 returns 0.400 then 0.600 at a current rate of 15%, flags only the two returns, and refuses further service refund with 409', async () => {
    const s = splitScenario()
    const { invoice, line } = await missingPostingInvoice(s, 'AC085 Pair 10')
    await s.rows(
      `update tenants set service_charge_enabled=true, service_charge_rate_bps=1500, service_charge_revision=2 where id=$1`,
      [s.f.a.tenantId],
    )
    try {
      const first = await returnOf(s, invoice.id, line, 4)
      expect(first.status).toBe(200)
      const firstSale = await first.json() as { id: string; total: string }
      expect(firstSale.total).toBe('4.400')
      const second = await returnOf(s, invoice.id, line, 6)
      expect(second.status).toBe(200)
      const secondSale = await second.json() as { id: string; total: string }
      expect(secondSale.total).toBe('6.600')
      expect(await glRows(s, invoice.id)).toEqual([])
      expect(await glRows(s, firstSale.id)).toEqual([])
      expect(await glRows(s, secondSale.id)).toEqual([])
      expect(await returnRow(s, firstSale.id)).toMatchObject({
        service_amount: '0.400', service_rate_bps: 1000, service_policy_revision: 1,
      })
      expect(await returnRow(s, secondSale.id)).toMatchObject({
        service_amount: '0.600', service_rate_bps: 1000, service_policy_revision: 1,
      })
      for (const expected of [
        { returnId: firstSale.id, total: '4.400', base: '4.000', service: '0.400' },
        { returnId: secondSale.id, total: '6.600', base: '10.000', service: '0.600' },
      ]) {
        await expectAffectedReturn(s, {
          originalSaleId: invoice.id,
          returnId: expected.returnId,
          expectedTotal: expected.total,
          expectedServiceBase: expected.base,
          expectedOriginalService: '1.000',
          expectedRefundedService: expected.service,
          evidenceStatus: 'missing',
          postingBasis: 'posting_disabled',
          autoPostSales: false,
          hasReturnVoucher: false,
        })
      }
      const invoiceActivities = await s.rows(
        `select id, entity_id from activity_logs
         where tenant_id=$1 and metadata->>'event'='service_charge_original_posting_missing'
           and metadata->>'originalSaleId'=$2`,
        [s.f.a.tenantId, invoice.id],
      )
      expect(invoiceActivities).toHaveLength(2)
      expect(new Set(invoiceActivities.map((row) => String(row.id))).size).toBe(2)
      expect(new Set(invoiceActivities.map((row) => String(row.entity_id))))
        .toEqual(new Set([firstSale.id, secondSale.id]))
      const report = await readExceptionsReport(s)
      const reportRows = report.data.filter((row) => row.originalSaleId === invoice.id)
      expect(reportRows).toHaveLength(2)
      expect(new Set(reportRows.map((row) => row.returnId)))
        .toEqual(new Set([firstSale.id, secondSale.id]))
      expect(report.voided.filter((row) => row.originalSaleId === invoice.id)).toEqual([])
      expect(await s.rows(
        `select (sum(service_amount))::text as service from sales
         where tenant_id=$1 and return_against=$2 and status<>'void'`,
        [s.f.a.tenantId, invoice.id],
      )).toEqual([{ service: '1.000' }])
      expect(await s.rows(
        'select sum(amount)::text as amount from refunds where tenant_id=$1 and original_sale_id=$2',
        [s.f.a.tenantId, invoice.id],
      )).toEqual([{ amount: '11.000' }])
      const beforeExcess = await s.rows(
        `select (select count(*) from sales where tenant_id=$1 and return_against=$2)::int as returns,
                (select count(*) from refunds where tenant_id=$1 and original_sale_id=$2)::int as refunds,
                (select count(*) from payments where tenant_id=$1 and sale_id in (select id from sales where tenant_id=$1 and return_against=$2))::int as payments,
                (select count(*) from gl_entries where tenant_id=$1)::int as gl,
                (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
        [s.f.a.tenantId, invoice.id],
      )
      const excess = await returnOf(s, invoice.id, line, 1, { serviceAmount: '0.001' })
      expect(excess.status).toBe(409)
      expect(await excess.json()).toEqual({
        error: 'Requested service reversal exceeds remaining entitlement',
        code: 'SERVICE_CHARGE_REFUND_EXCEEDED',
      })
      const afterExcess = await s.rows(
        `select (select count(*) from sales where tenant_id=$1 and return_against=$2)::int as returns,
                (select count(*) from refunds where tenant_id=$1 and original_sale_id=$2)::int as refunds,
                (select count(*) from payments where tenant_id=$1 and sale_id in (select id from sales where tenant_id=$1 and return_against=$2))::int as payments,
                (select count(*) from gl_entries where tenant_id=$1)::int as gl,
                (select count(*) from activity_logs where tenant_id=$1)::int as activities`,
        [s.f.a.tenantId, invoice.id],
      )
      expect(afterExcess).toEqual(beforeExcess)
    } finally {
      await s.rows(
        `update tenants set service_charge_enabled=false, service_charge_rate_bps=null, service_charge_revision=0 where id=$1`,
        [s.f.a.tenantId],
      )
    }
  })

  async function exactGlSnapshot(s: Scenario, voucherId: string) {
    return s.rows(
      `select id, posting_date::text as posting_date, account_id, debit::text as debit, credit::text as credit,
         cost_center_id, voucher_type, voucher_id, voucher_number, line_kind, against_voucher_type,
         against_voucher_id, remarks, is_opening, fiscal_year_id, created_at::text as created_at
       from gl_entries where tenant_id=$1 and voucher_id=$2
       order by id`,
      [s.f.a.tenantId, voucherId],
    )
  }

  it('refunds commercial service without a return voucher or exception marker when a valid original posting meets disabled current posting', async () => {
    const s = splitScenario()
    const dish = await createDish(s, 'Valid Disabled 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const glBefore = await exactGlSnapshot(s, invoice.id)
    expect(glBefore.filter((row) => row.line_kind === 'service_charge')).toHaveLength(1)
    const [glCountBefore] = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )

    await setAutoPost(s, false)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('4.400')
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [s.f.a.tenantId, invoice.id],
    )).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and original_sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ amount: '4.400' }])

    const [originalServiceLine] = await serviceLines(s, invoice.id)
    expect(originalServiceLine).toBeTruthy()
    const returnServiceRows = await serviceLines(s, returned.id)
    expect(returnServiceRows).toHaveLength(1)
    expect(returnServiceRows[0]).toMatchObject({
      line_kind: 'service_charge',
      item_id: null,
      item_name: 'Service charge',
      quantity: '-1.000',
      unit_price: '0.400',
      total: '-0.400',
      original_sale_item_id: originalServiceLine.id,
    })

    expect(await returnRow(s, returned.id)).toMatchObject({
      total: '4.400',
      service_base: '4.000',
      service_amount: '0.400',
      return_against: invoice.id,
      service_posting_exception: null,
      service_posting_evidence_status: null,
      service_return_posting_basis: 'posting_disabled',
    })
    expect(await exceptionActivities(s, returned.id)).toEqual([])
    await expectAbsentFromExceptionReport(s, { returnId: returned.id })
    expect(await glRows(s, returned.id)).toEqual([])
    expect(await exactGlSnapshot(s, invoice.id)).toEqual(glBefore)
    const [glCountAfter] = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )
    expect(glCountAfter).toEqual(glCountBefore)
  })

  it('flags duplicated typed credits as unusable without a return voucher when current posting is disabled', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const dish = await createDish(s, 'Duplicated Disabled 10', '1.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '1.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    await s.rows(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
         voucher_number, line_kind, remarks)
       values ($1,'2026-12-18',$2,'0.000','2.000','sale',$3,'DUP-SERVICE-2','service_charge','Second typed credit')`,
      [s.f.a.tenantId, income, invoice.id],
    )
    const glBefore = await exactGlSnapshot(s, invoice.id)
    expect(glBefore.filter((row) => row.line_kind === 'service_charge')).toHaveLength(2)
    const [glCountBefore] = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )

    await setAutoPost(s, false)
    const line = await goodsLine(s, invoice.id)
    const response = await returnOf(s, invoice.id, line, 4)
    expect(response.status).toBe(200)
    const returned = await response.json() as { id: string; total: string }
    expect(returned.total).toBe('4.400')
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [s.f.a.tenantId, invoice.id],
    )).toHaveLength(1)
    expect(await s.rows(
      'select amount::text as amount from refunds where tenant_id=$1 and original_sale_id=$2',
      [s.f.a.tenantId, invoice.id],
    )).toEqual([{ amount: '4.400' }])

    expect(await glRows(s, returned.id)).toEqual([])
    expect(await exactGlSnapshot(s, invoice.id)).toEqual(glBefore)
    const [glCountAfter] = await s.rows(
      'select count(*)::int as count from gl_entries where tenant_id=$1',
      [s.f.a.tenantId],
    )
    expect(glCountAfter).toEqual(glCountBefore)

    await expectAffectedReturn(s, {
      originalSaleId: invoice.id,
      returnId: returned.id,
      expectedTotal: '4.400',
      expectedServiceBase: '4.000',
      expectedOriginalService: '1.000',
      expectedRefundedService: '0.400',
      evidenceStatus: 'unusable',
      postingBasis: 'posting_disabled',
      autoPostSales: false,
      hasReturnVoucher: false,
    })
  })
})
