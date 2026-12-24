/** @jest-environment node */

// SC-003 + SC-004 combined matrix (T071): table-driven PGlite integration
// coverage of real restaurant order, split, removal, settlement, return, void
// and GL posting routes across two isolated KWD restaurant tenants.
//
// Coverage counts (excluding replays, refusals and voids from return counts):
// - 28 distinct accepted positive-service KWD returns (R01-R28)
// - 2 distinct accepted zero-service KWD returns (Z01-Z02)
//   = 30 distinct accepted KWD returns total (SC-003 >= 20)
// - 48 distinct balanced GL vouchers across sales (20) and refunds (28),
//   including 26 positive-service refund vouchers (SC-004 >= 20), plus 1
//   balanced REV- void reversal check and 5 disabled-posting zero-GL checks.
//
// Every expected KWD amount is an independent literal minor-unit oracle; this
// file never reimplements production pricing to compute expectations.

import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import { authWithCompany } from '@/lib/auth'
import { fromMinor, toMinor } from '@/lib/money'
import {
  ensureCardMode,
  exceptionActivities,
  serviceLines,
  setAutoPost,
  splitRequest,
  type ConfirmedSplit,
  type Scenario,
  type SplitPart,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { POST as createOrderRoute } from '../restaurant-orders/route'
import { PUT as updateOrderRoute } from '../restaurant-orders/[id]/route'
import { POST as splitPost } from '../restaurant-orders/[id]/split/route'
import { POST as removeServiceRoute } from '../restaurant-orders/[id]/service-charge/remove/route'
import { PUT as voidSaleRoute } from '../sales/[id]/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

const CURRENCY = 'KWD'
const ZERO = BigInt(0)

interface CreatedOrderItem {
  id: string
  itemId: string
  itemName: string
  quantity: number
  unitPrice: string
}

interface CreatedOrder {
  id: string
  orderNo: string
  orderType: 'dine_in'
  status: string
  subtotal: string
  discountType: string | null
  discountAmount: string
  taxAmount: string
  tipAmount: string
  total: string
  updatedAt: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
  serviceRemovalId: string | null
  items: CreatedOrderItem[]
}

interface SaleLineRow {
  id: string
  item_id: string | null
  item_name: string
  quantity: string
  unit_price: string
  total: string
  line_kind: string | null
  original_sale_item_id: string | null
  service_eligible_base: string | null
}

interface GlEntryRow {
  account_id: string
  debit: string
  credit: string
  cost_center_id: string | null
  line_kind: string | null
  remarks: string | null
  voucher_type: string
  voucher_number: string | null
}

interface TenantBLedger {
  fiscalYearId: string
  income: string
  cash: string
  bank: string
  receivable: string
  payable: string
  advance: string
  giftCard: string
  cogs: string
  stock: string
  cashOverShort: string
  tax: string
}

interface TenantContext {
  tenantId: string
  branchId: string
  warehouseId: string
  openingId: string
  incomeAccountId: string
  cashAccountId: string
  bankAccountId: string
  receivableAccountId: string
  taxAccountId: string | null
}

interface ReturnExpectation {
  code: string
  total: string
  serviceAmount: string
  serviceBase: string
  goodsDebit: string
  serviceRateBps: number | null
  servicePolicyRevision: number | null
  postingBasis: 'original_posting' | 'current_income_mapping' | 'posting_disabled' | null
  exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING' | null
  evidenceStatus: 'missing' | 'unusable' | null
  taxDebit?: string
  creditAccountId?: string
  creditAccountAmount?: string
  creditTenders?: Array<{ accountId: string; amount: string }>
  serviceAccountId?: string
  goodsAccountId?: string
  costCenterId?: string | null
}

interface PartialSequenceStep {
  code: string
  itemIndex: number
  quantity: number
  returnSubtotal: string
  returnTotal: string
  serviceAmount: string
  serviceBase: string
  remainingServiceAfter: string
  goodsDebit: string
  taxDebit?: string
  overRefundAttempt?: string
  replayAfterCommit?: boolean
}

interface PartialSequenceCase {
  name: string
  rateBps: number
  revision: number
  postReturnRateBps?: number
  postReturnRevision?: number
  discountType?: 'fixed' | 'percentage'
  discountValue?: string
  taxKind?: 'none' | 'exclusive' | 'inclusive'
  items: Array<{ name: string; unitPrice: string; quantity: number; lineTaxAmount?: string }>
  expectedOrderSubtotal: string
  expectedOrderDiscount: string
  expectedOrderTax: string
  expectedOrderServiceBase: string
  expectedOrderService: string
  expectedOrderTotal: string
  expectedSaleGoodsCredit: string
  expectedSaleTaxCredit?: string
  steps: PartialSequenceStep[]
}

let baseIncomeA = ''
let tenantABankId = ''
let tenantATaxId = ''
let tenantACostCenterId = ''
let exclusiveTaxTemplateId = ''
let inclusiveTaxTemplateId = ''
let tenantBLedger!: TenantBLedger

const recordedPositiveReturnIds = new Set<string>()
const recordedZeroReturnIds = new Set<string>()
const recordedBalancedVouchers = new Set<string>()
const recordedRefundVouchers = new Set<string>()
const recordedDisabledPostingChecks = new Set<string>()

function routeRequest(path: string, method: string, body?: object, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: {
      ...errorContractHeaders(),
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

function asTenantA(s: Scenario) {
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

function asTenantB(s: Scenario) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: s.f.foreign,
      tenantId: s.f.b.tenantId,
      tenantSlug: 'kitchen-b',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
}

function ctxA(s: Scenario): TenantContext {
  return {
    tenantId: s.f.a.tenantId,
    branchId: s.f.a1.branchId,
    warehouseId: s.f.a1.warehouseId,
    openingId: s.f.openings[0].id,
    incomeAccountId: baseIncomeA,
    cashAccountId: s.f.accounts.accounts.cash,
    bankAccountId: tenantABankId,
    receivableAccountId: s.f.accounts.accounts.receivable,
    taxAccountId: tenantATaxId,
  }
}

function ctxB(s: Scenario): TenantContext {
  return {
    tenantId: s.f.b.tenantId,
    branchId: s.f.b1.branchId,
    warehouseId: s.f.b1.warehouseId,
    openingId: s.f.openings[3].id,
    incomeAccountId: tenantBLedger.income,
    cashAccountId: tenantBLedger.cash,
    bankAccountId: tenantBLedger.bank,
    receivableAccountId: tenantBLedger.receivable,
    taxAccountId: tenantBLedger.tax,
  }
}

async function setPolicy(
  s: Scenario,
  tenantId: string,
  enabled: boolean,
  rateBps: number | null,
  revision: number,
) {
  await s.rows(
    `update tenants
       set service_charge_enabled=$1,
           service_charge_rate_bps=$2,
           service_charge_revision=$3,
           service_charge_updated_at=now()
     where id=$4`,
    [enabled, rateBps, revision, tenantId],
  )
}

async function setAutoPostForTenant(s: Scenario, tenantId: string, enabled: boolean) {
  await s.rows(
    'update accounting_settings set auto_post_sales=$1 where tenant_id=$2',
    [enabled, tenantId],
  )
}

async function setDefaultIncome(s: Scenario, tenantId: string, accountId: string) {
  await s.rows(
    'update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
    [accountId, tenantId],
  )
}

async function createAccount(
  s: Scenario,
  tenantId: string,
  input: {
    name: string
    number: string
    rootType: 'asset' | 'liability' | 'income' | 'expense'
    accountType: string
  },
) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, is_group, is_active, currency)
     values ($1,$2,$3,$4,$5,$6,false,true,'KWD')`,
    [id, tenantId, input.name, input.number, input.rootType, input.accountType],
  )
  return id
}

async function createTaxTemplate(
  s: Scenario,
  tenantId: string,
  name: string,
  rate: string,
  accountId: string,
  includedInPrice: boolean,
) {
  const templateId = crypto.randomUUID()
  await s.rows(
    `insert into tax_templates (id, tenant_id, name, is_active)
     values ($1,$2,$3,true)`,
    [templateId, tenantId, name],
  )
  await s.rows(
    `insert into tax_template_items
       (tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
     values ($1,$2,$3,$4,$5,$6)`,
    [tenantId, templateId, name, rate, accountId, includedInPrice],
  )
  return templateId
}

async function createDish(
  s: Scenario,
  tenantId: string,
  name: string,
  unitPrice: string,
  taxTemplateId: string | null = null,
) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock, tax_template_id)
     values ($1,$2,$3,$4,$5,'0.000',false,$6)`,
    [id, tenantId, name, 'MTX-' + id.slice(0, 12), unitPrice, taxTemplateId],
  )
  return { itemId: id, itemName: name, unitPrice }
}

async function createTable(s: Scenario, tenantId: string, label: string) {
  const id = crypto.randomUUID()
  await s.rows(
    'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
    [id, tenantId, label + '-' + id.slice(0, 8)],
  )
  return id
}

async function createOrderViaRoute(
  s: Scenario,
  ctx: TenantContext,
  input: {
    items: Array<{ itemId: string; itemName: string; unitPrice: string; quantity: number }>
    discountType?: 'fixed' | 'percentage'
    discountValue?: string
    customerId?: string
    tipAmount?: string
  },
): Promise<CreatedOrder> {
  const tableId = await createTable(s, ctx.tenantId, 'MTX')
  const response = await createOrderRoute(routeRequest('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: ctx.openingId,
    ...(input.customerId ? { customerId: input.customerId } : {}),
    ...(input.discountType && input.discountValue !== undefined
      ? { discountType: input.discountType, discountValue: input.discountValue }
      : {}),
    ...(input.tipAmount ? { tipAmount: input.tipAmount } : {}),
    items: input.items.map((item) => ({
      itemId: item.itemId,
      itemName: item.itemName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      notes: null,
      modifiers: [],
    })),
  }))
  expect(response.status).toBe(200)
  return await response.json() as CreatedOrder
}

function posSaleBody(
  ctx: TenantContext,
  order: CreatedOrder,
  options: {
    lineTaxAmounts?: string[]
    payments?: Array<{ method: string; amount: string }>
    paymentMethod?: string
    amountPaid?: string
    customerId?: string
    loyaltyPointsRedeemed?: number
    totalOverride?: string
    omitServiceFields?: boolean
  } = {},
) {
  const total = options.totalOverride ?? order.total
  const cartItems = order.items.map((item, index) => ({
    restaurantOrderItemId: item.id,
    itemId: item.itemId,
    name: item.itemName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    total: fromMinor(toMinor(item.unitPrice, CURRENCY) * BigInt(item.quantity), CURRENCY),
    modifiers: [],
    discount: '0.000',
    ...(options.lineTaxAmounts?.[index] !== undefined
      ? { taxAmount: options.lineTaxAmounts[index] }
      : {}),
  }))
  const body: Record<string, unknown> = {
    restaurantOrderId: order.id,
    orderType: order.orderType,
    expectedUpdatedAt: order.updatedAt,
    warehouseId: ctx.warehouseId,
    posOpeningEntryId: ctx.openingId,
    cartItems,
    subtotal: order.subtotal,
    discount: order.discountAmount,
    ...(order.discountType ? { discountType: order.discountType } : {}),
    tax: order.taxAmount,
    tipAmount: order.tipAmount,
    total,
    ...(options.customerId ? { customerId: options.customerId } : {}),
    ...(options.loyaltyPointsRedeemed !== undefined
      ? { loyaltyPointsRedeemed: options.loyaltyPointsRedeemed }
      : {}),
  }
  if (options.paymentMethod) {
    body.paymentMethod = options.paymentMethod
    body.amountPaid = options.amountPaid ?? '0.000'
  } else {
    body.payments = options.payments ?? [{ method: 'cash', amount: total }]
  }
  if (!options.omitServiceFields && order.servicePolicyRevision !== null) {
    body.serviceAmount = order.serviceAmount
    body.serviceBase = order.serviceBase
    body.serviceRateBps = order.serviceRateBps
    body.servicePolicyRevision = String(order.servicePolicyRevision)
    if (order.serviceRemovalId) body.serviceRemovalId = order.serviceRemovalId
  }
  return body
}

async function settleViaPos(
  s: Scenario,
  ctx: TenantContext,
  order: CreatedOrder,
  options: Parameters<typeof posSaleBody>[2] = {},
) {
  const response = await s.sale(posSaleBody(ctx, order, options))
  expect(response.status).toBe(200)
  return await response.json() as { id: string; invoiceNo: string; updatedAt?: string }
}

async function saleRow(s: Scenario, tenantId: string, id: string) {
  const [row] = await s.rows(
    `select id, tenant_id, branch_id, invoice_no, status, is_return, return_against,
       restaurant_order_id, restaurant_bill_part_id, subtotal, discount_amount, tax_amount,
       total, service_policy_revision, service_rate_bps, service_base, service_amount,
       service_removal_id, service_posting_exception, service_posting_evidence_status,
       service_return_posting_basis
     from sales where tenant_id=$1 and id=$2`,
    [tenantId, id],
  )
  return row
}

async function saleLines(s: Scenario, tenantId: string, saleId: string): Promise<SaleLineRow[]> {
  return await s.rows(
    `select id, item_id, item_name, quantity, unit_price, total, line_kind,
       original_sale_item_id, service_eligible_base
     from sale_items
     where tenant_id=$1 and sale_id=$2
     order by line_kind nulls last, item_name`,
    [tenantId, saleId],
  ) as unknown as SaleLineRow[]
}

async function glEntriesForVoucher(
  s: Scenario,
  tenantId: string,
  voucherId: string,
  voucherType: 'sale' | 'refund',
): Promise<GlEntryRow[]> {
  return await s.rows(
    `select account_id, debit, credit, cost_center_id, line_kind, remarks,
       voucher_type, voucher_number
     from gl_entries
     where tenant_id=$1 and voucher_type=$2 and voucher_id=$3
     order by line_kind nulls last, debit desc, credit desc`,
    [tenantId, voucherType, voucherId],
  ) as unknown as GlEntryRow[]
}

async function exceptionActivitiesForTenant(s: Scenario, tenantId: string, returnId: string) {
  return await s.rows(
    `select id, action, entity_type, entity_id, metadata
     from activity_logs
     where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_original_posting_missing'`,
    [tenantId, returnId],
  )
}

async function assertBalancedVoucher(
  s: Scenario,
  tenantId: string,
  voucherId: string,
  voucherType: 'sale' | 'refund',
) {
  const [balance] = await s.rows(
    `select coalesce(sum(debit), 0::numeric) = coalesce(sum(credit), 0::numeric) as balanced,
       coalesce(sum(debit), 0::numeric)::numeric(18,3)::text as debit,
       coalesce(sum(credit), 0::numeric)::numeric(18,3)::text as credit,
       count(*)::int as line_count
     from gl_entries
     where tenant_id=$1 and voucher_type=$2 and voucher_id=$3`,
    [tenantId, voucherType, voucherId],
  )
  expect(balance.balanced).toBe(true)
  expect(balance.debit).toBe(balance.credit)
  expect(Number(balance.line_count)).toBeGreaterThan(0)
  expect(toMinor(String(balance.debit), CURRENCY) > ZERO).toBe(true)
  recordedBalancedVouchers.add(`${tenantId}:${voucherType}:${voucherId}`)
  if (voucherType === 'refund') {
    recordedRefundVouchers.add(`${tenantId}:${voucherId}`)
  }
}

async function assertSalePosting(
  s: Scenario,
  ctx: TenantContext,
  saleId: string,
  expected: {
    goodsCredit: string
    serviceCredit: string
    debitAccountId: string
    debitAmount: string
    taxCredit?: string
    costCenterId?: string | null
    tenders?: Array<{ accountId: string; amount: string }>
  },
) {
  await assertBalancedVoucher(s, ctx.tenantId, saleId, 'sale')
  const entries = await glEntriesForVoucher(s, ctx.tenantId, saleId, 'sale')
  const serviceRows = entries.filter((row) => row.line_kind === 'service_charge')
  const goodsRows = entries.filter((row) => row.line_kind === 'goods')
  expect(goodsRows).toHaveLength(1)
  expect(goodsRows[0]).toMatchObject({
    account_id: ctx.incomeAccountId,
    debit: '0.000',
    credit: expected.goodsCredit,
    ...(expected.costCenterId !== undefined ? { cost_center_id: expected.costCenterId } : {}),
  })
  if (toMinor(expected.serviceCredit, CURRENCY) > ZERO) {
    expect(serviceRows).toHaveLength(1)
    expect(serviceRows[0]).toMatchObject({
      account_id: ctx.incomeAccountId,
      debit: '0.000',
      credit: expected.serviceCredit,
      ...(expected.costCenterId !== undefined ? { cost_center_id: expected.costCenterId } : {}),
    })
  } else {
    expect(serviceRows).toEqual([])
  }
  if (expected.taxCredit && ctx.taxAccountId) {
    expect(entries.filter((row) => row.account_id === ctx.taxAccountId && row.credit === expected.taxCredit))
      .toHaveLength(1)
  }
  if (expected.tenders) {
    for (const tender of expected.tenders) {
      expect(entries.some((row) => row.account_id === tender.accountId && row.debit === tender.amount)).toBe(true)
    }
  } else {
    expect(entries.some((row) => row.account_id === expected.debitAccountId && row.debit === expected.debitAmount))
      .toBe(true)
  }
}

async function assertReturnAndPosting(
  s: Scenario,
  ctx: TenantContext,
  originalSaleId: string,
  originalGoodsLineId: string,
  originalServiceLineId: string | null,
  returnId: string,
  expected: ReturnExpectation,
) {
  const row = await saleRow(s, ctx.tenantId, returnId)
  expect(row).toMatchObject({
    tenant_id: ctx.tenantId,
    branch_id: ctx.branchId,
    is_return: true,
    return_against: originalSaleId,
    status: 'completed',
    total: expected.total,
    service_return_posting_basis: expected.postingBasis,
    service_posting_exception: expected.exceptionMarker,
    service_posting_evidence_status: expected.evidenceStatus,
  })
  if (toMinor(expected.serviceAmount, CURRENCY) > ZERO) {
    expect(row).toMatchObject({
      service_amount: expected.serviceAmount,
      service_base: expected.serviceBase,
      service_rate_bps: expected.serviceRateBps,
      service_policy_revision: expected.servicePolicyRevision,
    })
    recordedPositiveReturnIds.add(`${expected.code}:${returnId}`)
  } else {
    expect(Number(row.service_amount ?? 0)).toBe(0)
    recordedZeroReturnIds.add(`${expected.code}:${returnId}`)
  }

  const lines = await saleLines(s, ctx.tenantId, returnId)
  const goodsLines = lines.filter((line) => line.line_kind === 'goods' || line.line_kind === null)
  expect(goodsLines).toHaveLength(1)
  expect(goodsLines[0].original_sale_item_id).toBe(originalGoodsLineId)
  const returnServiceLines = lines.filter((line) => line.line_kind === 'service_charge')
  if (toMinor(expected.serviceAmount, CURRENCY) > ZERO) {
    expect(returnServiceLines).toHaveLength(1)
    expect(returnServiceLines[0]).toMatchObject({
      line_kind: 'service_charge',
      item_id: null,
      item_name: 'Service charge',
      quantity: '-1.000',
      unit_price: expected.serviceAmount,
      total: '-' + expected.serviceAmount,
      original_sale_item_id: originalServiceLineId,
    })
  } else {
    expect(returnServiceLines).toEqual([])
  }

  if (expected.exceptionMarker) {
    const activities = await exceptionActivitiesForTenant(s, ctx.tenantId, returnId)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_original_posting_missing',
      marker: expected.exceptionMarker,
      evidenceStatus: expected.evidenceStatus,
      postingBasis: expected.postingBasis,
      refundedServiceAmount: expected.serviceAmount,
    })
  } else {
    expect(await exceptionActivitiesForTenant(s, ctx.tenantId, returnId)).toEqual([])
  }

  if (expected.postingBasis === 'posting_disabled') {
    expect(await glEntriesForVoucher(s, ctx.tenantId, returnId, 'refund')).toEqual([])
    recordedDisabledPostingChecks.add(`refund:${expected.code}:${returnId}`)
    return
  }

  await assertBalancedVoucher(s, ctx.tenantId, returnId, 'refund')
  const entries = await glEntriesForVoucher(s, ctx.tenantId, returnId, 'refund')
  const goodsRows = entries.filter((entry) => entry.line_kind === 'goods')
  expect(goodsRows).toHaveLength(1)
  expect(goodsRows[0]).toMatchObject({
    account_id: expected.goodsAccountId ?? ctx.incomeAccountId,
    debit: expected.goodsDebit,
    credit: '0.000',
    ...(expected.costCenterId !== undefined ? { cost_center_id: expected.costCenterId } : {}),
  })
  const serviceRows = entries.filter((entry) => entry.line_kind === 'service_charge')
  if (toMinor(expected.serviceAmount, CURRENCY) > ZERO) {
    expect(serviceRows).toHaveLength(1)
    expect(serviceRows[0]).toMatchObject({
      account_id: expected.serviceAccountId ?? ctx.incomeAccountId,
      debit: expected.serviceAmount,
      credit: '0.000',
      ...(expected.costCenterId !== undefined ? { cost_center_id: expected.costCenterId } : {}),
    })
  } else {
    expect(serviceRows).toEqual([])
  }
  if (expected.taxDebit && ctx.taxAccountId) {
    expect(entries.filter((entry) => entry.account_id === ctx.taxAccountId && entry.debit === expected.taxDebit))
      .toHaveLength(1)
  }
  if (expected.creditTenders) {
    for (const tender of expected.creditTenders) {
      expect(entries.some((entry) => entry.account_id === tender.accountId && entry.credit === tender.amount))
        .toBe(true)
    }
  } else {
    expect(entries.some((entry) =>
      entry.account_id === (expected.creditAccountId ?? ctx.cashAccountId) &&
      entry.credit === (expected.creditAccountAmount ?? expected.total),
    )).toBe(true)
  }
}

async function assertRemainingService(
  s: Scenario,
  tenantId: string,
  originalSaleId: string,
  originalService: string,
  expectedRemaining: string,
) {
  const [sumRow] = await s.rows(
    `select coalesce(sum(service_amount), 0::numeric)::numeric(18,3)::text as reversed
     from sales
     where tenant_id=$1 and is_return and return_against=$2 and status<>'void'`,
    [tenantId, originalSaleId],
  )
  const remainingMinor = toMinor(originalService, CURRENCY) - toMinor(String(sumRow.reversed), CURRENCY)
  expect(remainingMinor >= ZERO).toBe(true)
  expect(fromMinor(remainingMinor, CURRENCY)).toBe(expectedRemaining)
}

async function confirmRealSplit(order: CreatedOrder, body: object): Promise<ConfirmedSplit> {
  const preview = await splitPost(
    splitRequest(order.id, { ...body, action: 'preview', expectedUpdatedAt: order.updatedAt }),
    { params: Promise.resolve({ id: order.id }) },
  )
  if (preview.status !== 200) {
    const detail = await preview.clone().json().catch(() => null) as { code?: unknown; error?: unknown } | null
    const rawCode = typeof detail?.code === 'string'
      ? detail.code
      : typeof detail?.error === 'string'
        ? detail.error
        : ''
    const sanitizedCode = /^[A-Z0-9_:-]{1,64}$/.test(rawCode) ? rawCode : 'UNCLASSIFIED'
    throw new Error(`Split preview rejected: HTTP ${preview.status} (${sanitizedCode})`)
  }
  expect(preview.status).toBe(200)
  const plan = await preview.json() as { previewDigest: string }
  const confirm = await splitPost(
    splitRequest(order.id, {
      ...body,
      action: 'confirm',
      expectedUpdatedAt: order.updatedAt,
      previewDigest: plan.previewDigest,
    }),
    { params: Promise.resolve({ id: order.id }) },
  )
  expect(confirm.status).toBe(200)
  return await confirm.json() as ConfirmedSplit
}

async function sellSplitPart(
  s: Scenario,
  ctx: TenantContext,
  order: CreatedOrder,
  part: SplitPart,
  expectedUpdatedAt: string,
  allocationDigest: string,
  overrides: Record<string, unknown> = {},
) {
  const cartItems = part.lines.map((line) => {
    const source = order.items.find((item) => item.id === line.restaurantOrderItemId)
    if (!source) throw new Error('Missing split source line')
    return {
      restaurantOrderItemId: source.id,
      itemId: source.itemId,
      name: source.itemName,
      unitPrice: source.unitPrice,
      restaurantBillPartLineId: line.id ?? '',
      total: line.grossAmount,
      quantityShare: {
        numerator: line.quantityNumerator,
        denominator: line.quantityDenominator,
      },
    }
  })
  const response = await s.sale({
    cartItems,
    restaurantOrderId: order.id,
    restaurantBillPartId: part.id,
    expectedUpdatedAt,
    allocationDigest,
    orderType: order.orderType,
    warehouseId: ctx.warehouseId,
    posOpeningEntryId: ctx.openingId,
    paymentMethod: 'cash',
    subtotal: part.subtotal,
    discount: part.discountAmount,
    tax: part.taxAmount,
    tipAmount: part.tipAmount,
    total: part.total,
    amountPaid: part.total,
    ...overrides,
  })
  expect(response.status).toBe(200)
  return await response.json() as { id: string; updatedAt: string }
}

async function postReturn(
  s: Scenario,
  ctx: TenantContext,
  saleId: string,
  goodsLine: SaleLineRow,
  quantity: number,
  options: {
    key?: string
    refundMethod?: 'cash' | 'card' | 'knet' | 'credit'
    refundAmount?: string
    subtotal?: string
    total?: string
    refundTenders?: Array<{ method: string; amount: string }>
    serviceAmount?: string
    customerId?: string
    quantityShare?: { numerator: string; denominator: string }
  } = {},
) {
  const lineAmount = fromMinor(toMinor(goodsLine.unit_price, CURRENCY) * BigInt(quantity), CURRENCY)
  const item: Record<string, unknown> = {
    itemId: goodsLine.item_id,
    name: goodsLine.item_name,
    originalSaleItemId: goodsLine.id,
    unitPrice: goodsLine.unit_price,
  }
  if (options.quantityShare) {
    item.quantityShare = options.quantityShare
  } else {
    item.quantity = -quantity
  }
  return await s.sale(
    {
      warehouseId: ctx.warehouseId,
      posOpeningEntryId: ctx.openingId,
      isReturn: true,
      returnAgainst: saleId,
      refundMethod: options.refundMethod ?? 'cash',
      refundAmount: options.refundAmount ?? lineAmount,
      subtotal: options.subtotal ?? ('-' + lineAmount),
      total: options.total ?? ('-' + lineAmount),
      ...(options.refundTenders ? { refundTenders: options.refundTenders } : {}),
      ...(options.serviceAmount !== undefined ? { serviceAmount: options.serviceAmount } : {}),
      ...(options.customerId ? { customerId: options.customerId } : {}),
      cartItems: [item],
    },
    options.key ?? crypto.randomUUID(),
  )
}

async function seedTenantBLedger(s: Scenario): Promise<TenantBLedger> {
  const tenantId = s.f.b.tenantId
  const fiscalYearId = crypto.randomUUID()
  await s.rows(
    `insert into fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     values ($1,$2,'B-2020-2035','2020-01-01','2035-12-31',false)`,
    [fiscalYearId, tenantId],
  )
  const stock = await createAccount(s, tenantId, { name: 'B Inventory', number: '1400', rootType: 'asset', accountType: 'stock' })
  const cogs = await createAccount(s, tenantId, { name: 'B COGS', number: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' })
  const receivable = await createAccount(s, tenantId, { name: 'B Receivable', number: '1100', rootType: 'asset', accountType: 'receivable' })
  const income = await createAccount(s, tenantId, { name: 'B Sales Revenue', number: '4100', rootType: 'income', accountType: 'income_account' })
  const cash = await createAccount(s, tenantId, { name: 'B Cash', number: '1200', rootType: 'asset', accountType: 'cash' })
  const bank = await createAccount(s, tenantId, { name: 'B Bank', number: '1220', rootType: 'asset', accountType: 'bank' })
  const payable = await createAccount(s, tenantId, { name: 'B Payable', number: '2100', rootType: 'liability', accountType: 'payable' })
  const advance = await createAccount(s, tenantId, { name: 'B Advance', number: '2300', rootType: 'liability', accountType: 'current_liability' })
  const giftCard = await createAccount(s, tenantId, { name: 'B Gift Card', number: '2400', rootType: 'liability', accountType: 'current_liability' })
  const cashOverShort = await createAccount(s, tenantId, { name: 'B Cash Over/Short', number: '5200', rootType: 'expense', accountType: 'expense_account' })
  const tax = await createAccount(s, tenantId, { name: 'B VAT', number: '2200', rootType: 'liability', accountType: 'tax' })
  await s.rows(
    `insert into accounting_settings
       (tenant_id, default_receivable_account_id, default_stock_account_id, default_cogs_account_id,
        default_income_account_id, default_cash_account_id, default_bank_account_id,
        default_tax_account_id, default_payable_account_id, default_advance_received_account_id,
        default_gift_card_liability_account_id, default_cash_over_short_account_id,
        current_fiscal_year_id, auto_post_sales)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true)`,
    [tenantId, receivable, stock, cogs, income, cash, bank, tax, payable, advance, giftCard, cashOverShort, fiscalYearId],
  )
  return { fiscalYearId, income, cash, bank, receivable, payable, advance, giftCard, cogs, stock, cashOverShort, tax }
}

const PARTIAL_SEQUENCE_CASES: readonly PartialSequenceCase[] = [
  {
    name: 'J01 odd-fils 11.11% three-step cumulative return with replay and over-refund guard (AC-031)',
    rateBps: 1111,
    revision: 1,
    items: [{ name: 'J01 Dish 3.000', unitPrice: '3.000', quantity: 3 }],
    expectedOrderSubtotal: '9.000',
    expectedOrderDiscount: '0.000',
    expectedOrderTax: '0.000',
    expectedOrderServiceBase: '9.000',
    expectedOrderService: '1.000',
    expectedOrderTotal: '10.000',
    expectedSaleGoodsCredit: '9.000',
    steps: [
      {
        code: 'R01',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-3.000',
        returnTotal: '3.333',
        serviceAmount: '0.333',
        serviceBase: '3.000',
        remainingServiceAfter: '0.667',
        goodsDebit: '3.000',
        overRefundAttempt: '0.334',
        replayAfterCommit: true,
      },
      {
        code: 'R02',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-3.000',
        returnTotal: '3.334',
        serviceAmount: '0.334',
        serviceBase: '6.000',
        remainingServiceAfter: '0.333',
        goodsDebit: '3.000',
        overRefundAttempt: '0.335',
      },
      {
        code: 'R03',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-3.000',
        returnTotal: '3.333',
        serviceAmount: '0.333',
        serviceBase: '9.000',
        remainingServiceAfter: '0.000',
        goodsDebit: '3.000',
      },
    ],
  },
  {
    name: 'J02 12.50% half-up 1.005 x 3 surviving a later policy change to 15.00%',
    rateBps: 1250,
    revision: 1,
    postReturnRateBps: 1500,
    postReturnRevision: 2,
    items: [{ name: 'J02 Dish 1.005', unitPrice: '1.005', quantity: 3 }],
    expectedOrderSubtotal: '3.015',
    expectedOrderDiscount: '0.000',
    expectedOrderTax: '0.000',
    expectedOrderServiceBase: '3.015',
    expectedOrderService: '0.377',
    expectedOrderTotal: '3.392',
    expectedSaleGoodsCredit: '3.015',
    steps: [
      {
        code: 'R04',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-1.005',
        returnTotal: '1.131',
        serviceAmount: '0.126',
        serviceBase: '1.005',
        remainingServiceAfter: '0.251',
        goodsDebit: '1.005',
      },
      {
        code: 'R05',
        itemIndex: 0,
        quantity: 2,
        returnSubtotal: '-2.010',
        returnTotal: '2.261',
        serviceAmount: '0.251',
        serviceBase: '3.015',
        remainingServiceAfter: '0.000',
        goodsDebit: '2.010',
      },
    ],
  },
  {
    name: 'J03 7.50% two-line order with fixed 2.000 header discount returned line by line',
    rateBps: 750,
    revision: 1,
    discountType: 'fixed',
    discountValue: '2.000',
    items: [
      { name: 'J03 Main 6.000', unitPrice: '6.000', quantity: 1 },
      { name: 'J03 Side 4.000', unitPrice: '4.000', quantity: 1 },
    ],
    expectedOrderSubtotal: '10.000',
    expectedOrderDiscount: '2.000',
    expectedOrderTax: '0.000',
    expectedOrderServiceBase: '8.000',
    expectedOrderService: '0.600',
    expectedOrderTotal: '8.600',
    expectedSaleGoodsCredit: '8.000',
    steps: [
      {
        code: 'R06',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-6.000',
        returnTotal: '5.160',
        serviceAmount: '0.360',
        serviceBase: '4.800',
        remainingServiceAfter: '0.240',
        goodsDebit: '4.800',
      },
      {
        code: 'R07',
        itemIndex: 1,
        quantity: 1,
        returnSubtotal: '-4.000',
        returnTotal: '3.440',
        serviceAmount: '0.240',
        serviceBase: '8.000',
        remainingServiceAfter: '0.000',
        goodsDebit: '3.200',
      },
    ],
  },
  {
    name: 'J04 10.00% food-only exclusive 5% tax with fixed 2.000 discount (Q2+Q3)',
    rateBps: 1000,
    revision: 1,
    discountType: 'fixed',
    discountValue: '2.000',
    taxKind: 'exclusive',
    items: [{ name: 'J04 Excl Tax 5.000', unitPrice: '5.000', quantity: 2, lineTaxAmount: '0.400' }],
    expectedOrderSubtotal: '10.000',
    expectedOrderDiscount: '2.000',
    expectedOrderTax: '0.400',
    expectedOrderServiceBase: '8.000',
    expectedOrderService: '0.800',
    expectedOrderTotal: '9.200',
    expectedSaleGoodsCredit: '8.000',
    expectedSaleTaxCredit: '0.400',
    steps: [
      {
        code: 'R08',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-5.000',
        returnTotal: '4.600',
        serviceAmount: '0.400',
        serviceBase: '4.000',
        remainingServiceAfter: '0.400',
        goodsDebit: '4.000',
        taxDebit: '0.200',
      },
      {
        code: 'R09',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-5.000',
        returnTotal: '4.600',
        serviceAmount: '0.400',
        serviceBase: '8.000',
        remainingServiceAfter: '0.000',
        goodsDebit: '4.000',
        taxDebit: '0.200',
      },
    ],
  },
  {
    name: 'J05 10.00% food-only inclusive 5% tax excluded from service base (Q3)',
    rateBps: 1000,
    revision: 1,
    taxKind: 'inclusive',
    items: [{ name: 'J05 Incl Tax 5.250', unitPrice: '5.250', quantity: 2, lineTaxAmount: '0.500' }],
    expectedOrderSubtotal: '10.500',
    expectedOrderDiscount: '0.000',
    expectedOrderTax: '0.500',
    expectedOrderServiceBase: '10.000',
    expectedOrderService: '1.000',
    expectedOrderTotal: '11.500',
    expectedSaleGoodsCredit: '10.000',
    expectedSaleTaxCredit: '0.500',
    steps: [
      {
        code: 'R10',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-5.250',
        returnTotal: '5.750',
        serviceAmount: '0.500',
        serviceBase: '5.000',
        remainingServiceAfter: '0.500',
        goodsDebit: '5.000',
        taxDebit: '0.250',
      },
      {
        code: 'R11',
        itemIndex: 0,
        quantity: 1,
        returnSubtotal: '-5.250',
        returnTotal: '5.750',
        serviceAmount: '0.500',
        serviceBase: '10.000',
        remainingServiceAfter: '0.000',
        goodsDebit: '5.000',
        taxDebit: '0.250',
      },
    ],
  },
]

beforeAll(async () => {
  const s = splitScenario()
  const [settingsRow] = await s.rows(
    'select default_income_account_id from accounting_settings where tenant_id=$1',
    [s.f.a.tenantId],
  )
  baseIncomeA = String(settingsRow.default_income_account_id)
  const [bankRow] = await s.rows(
    `select id from chart_of_accounts
     where tenant_id=$1 and account_type='bank' and is_active=true limit 1`,
    [s.f.a.tenantId],
  )
  tenantABankId = String(bankRow.id)
  await ensureCardMode(s)
  tenantATaxId = await createAccount(s, s.f.a.tenantId, {
    name: 'Matrix VAT A',
    number: '2200',
    rootType: 'liability',
    accountType: 'tax',
  })
  exclusiveTaxTemplateId = await createTaxTemplate(
    s,
    s.f.a.tenantId,
    'VAT 5% Exclusive',
    '5.00',
    tenantATaxId,
    false,
  )
  inclusiveTaxTemplateId = await createTaxTemplate(
    s,
    s.f.a.tenantId,
    'VAT 5% Inclusive',
    '5.00',
    tenantATaxId,
    true,
  )
  const costCenterId = crypto.randomUUID()
  await s.rows(
    'insert into cost_centers (id, tenant_id, name) values ($1,$2,$3)',
    [costCenterId, s.f.a.tenantId, 'Matrix Cost Center A'],
  )
  tenantACostCenterId = costCenterId
  tenantBLedger = await seedTenantBLedger(s)
})

afterEach(async () => {
  const s = splitScenario()
  asTenantA(s)
  await s.rows(
    `update accounting_settings
       set default_income_account_id=$1,
           default_tax_account_id=null,
           default_cost_center_id=null,
           auto_post_sales=true
     where tenant_id=$2`,
    [baseIncomeA, s.f.a.tenantId],
  )
  await setAutoPostForTenant(s, s.f.b.tenantId, true)
  await setPolicy(s, s.f.a.tenantId, false, null, 0)
  await setPolicy(s, s.f.b.tenantId, false, null, 0)
})

describe('restaurant service charge returns and posting matrix (SC-003, SC-004)', () => {
  it.each(PARTIAL_SEQUENCE_CASES)('$name', async (testCase) => {
    const s = splitScenario()
    const ctx = ctxA(s)
    asTenantA(s)
    await setPolicy(s, ctx.tenantId, true, testCase.rateBps, testCase.revision)
    const taxTemplateId = testCase.taxKind === 'exclusive'
      ? exclusiveTaxTemplateId
      : testCase.taxKind === 'inclusive'
        ? inclusiveTaxTemplateId
        : null
    const items = []
    for (const spec of testCase.items) {
      const dish = await createDish(s, ctx.tenantId, spec.name, spec.unitPrice, taxTemplateId)
      items.push({ ...dish, quantity: spec.quantity })
    }
    const order = await createOrderViaRoute(s, ctx, {
      items,
      discountType: testCase.discountType,
      discountValue: testCase.discountValue,
    })
    expect(order).toMatchObject({
      subtotal: testCase.expectedOrderSubtotal,
      discountAmount: testCase.expectedOrderDiscount,
      taxAmount: testCase.expectedOrderTax,
      serviceBase: testCase.expectedOrderServiceBase,
      serviceAmount: testCase.expectedOrderService,
      servicePolicyRevision: testCase.revision,
      serviceRateBps: testCase.rateBps,
      total: testCase.expectedOrderTotal,
    })
    const lineTaxAmounts = testCase.items.map((item) => item.lineTaxAmount ?? '0.000')
    const sale = await settleViaPos(s, ctx, order, { lineTaxAmounts })
    await assertSalePosting(s, ctx, sale.id, {
      goodsCredit: testCase.expectedSaleGoodsCredit,
      serviceCredit: testCase.expectedOrderService,
      debitAccountId: ctx.cashAccountId,
      debitAmount: testCase.expectedOrderTotal,
      taxCredit: testCase.expectedSaleTaxCredit,
    })
    const originalLines = await saleLines(s, ctx.tenantId, sale.id)
    const originalServiceLine = originalLines.find((line) => line.line_kind === 'service_charge') ?? null
    expect(originalServiceLine).toMatchObject({
      line_kind: 'service_charge',
      item_id: null,
      total: testCase.expectedOrderService,
    })

    if (testCase.postReturnRateBps !== undefined && testCase.postReturnRevision !== undefined) {
      await setPolicy(s, ctx.tenantId, true, testCase.postReturnRateBps, testCase.postReturnRevision)
    }

    for (const step of testCase.steps) {
      const targetItem = testCase.items[step.itemIndex]
      const goodsLine = originalLines.find(
        (line) => (line.line_kind === 'goods' || line.line_kind === null) && line.item_name === targetItem.name,
      )
      expect(goodsLine).toBeTruthy()
      if (step.overRefundAttempt) {
        const refused = await postReturn(s, ctx, sale.id, goodsLine!, step.quantity, {
          serviceAmount: step.overRefundAttempt,
        })
        expect(refused.status).toBe(409)
        expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })
      }
      const key = crypto.randomUUID()
      const response = await postReturn(s, ctx, sale.id, goodsLine!, step.quantity, {
        key,
        subtotal: step.returnSubtotal,
        total: '-' + step.returnTotal,
        refundAmount: step.returnTotal,
      })
      expect(response.status).toBe(200)
      const returned = await response.json() as { id: string }
      await assertReturnAndPosting(s, ctx, sale.id, goodsLine!.id, originalServiceLine!.id, returned.id, {
        code: step.code,
        total: step.returnTotal,
        serviceAmount: step.serviceAmount,
        serviceBase: step.serviceBase,
        goodsDebit: step.goodsDebit,
        taxDebit: step.taxDebit,
        serviceRateBps: testCase.rateBps,
        servicePolicyRevision: testCase.revision,
        postingBasis: 'original_posting',
        exceptionMarker: null,
        evidenceStatus: null,
      })
      await assertRemainingService(
        s,
        ctx.tenantId,
        sale.id,
        testCase.expectedOrderService,
        step.remainingServiceAfter,
      )
      if (step.replayAfterCommit) {
        const beforeReplayGl = await glEntriesForVoucher(s, ctx.tenantId, returned.id, 'refund')
        const replay = await postReturn(s, ctx, sale.id, goodsLine!, step.quantity, {
          key,
          subtotal: step.returnSubtotal,
          total: '-' + step.returnTotal,
          refundAmount: step.returnTotal,
        })
        expect(replay.status).toBe(200)
        expect((await replay.json() as { id: string }).id).toBe(returned.id)
        expect(await glEntriesForVoucher(s, ctx.tenantId, returned.id, 'refund'))
          .toEqual(beforeReplayGl)
        expect(await s.rows(
          'select id from sales where tenant_id=$1 and return_against=$2',
          [ctx.tenantId, sale.id],
        )).toHaveLength(1)
        expect(await s.rows(
          'select id from refunds where tenant_id=$1 and original_sale_id=$2',
          [ctx.tenantId, sale.id],
        )).toHaveLength(1)
      }
    }

    const lastItem = testCase.items[testCase.steps[testCase.steps.length - 1].itemIndex]
    const lastGoodsLine = originalLines.find(
      (line) => (line.line_kind === 'goods' || line.line_kind === null) && line.item_name === lastItem.name,
    )!
    const exhausted = await postReturn(s, ctx, sale.id, lastGoodsLine, 1, { serviceAmount: '0.001' })
    expect(exhausted.status).toBe(409)
    expect(await exhausted.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })
  })

  it('J06 equal three-way split returns all three parts with balanced vouchers and tip excluded (R12-R14)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)
    const dish = await createDish(s, ctx.tenantId, 'J06 Equal 10', '10.000')
    const order = await createOrderViaRoute(s, ctx, { items: [{ ...dish, quantity: 1 }] })
    expect(order).toMatchObject({ subtotal: '10.000', serviceAmount: '1.000', total: '11.000' })
    const saved = await confirmRealSplit(order, { mode: 'equal', partCount: 3 })
    const expectedParts = [
      { code: 'R12', subtotal: '3.334', service: '0.333', saleTotal: '3.667', saleGoods: '3.334', returnTotal: '3.667', addedTip: undefined },
      { code: 'R13', subtotal: '3.333', service: '0.334', saleTotal: '3.917', saleGoods: '3.583', returnTotal: '3.667', addedTip: '0.250' },
      { code: 'R14', subtotal: '3.333', service: '0.333', saleTotal: '3.666', saleGoods: '3.333', returnTotal: '3.666', addedTip: undefined },
    ]
    let updatedAt = saved.updatedAt
    for (let index = 0; index < expectedParts.length; index += 1) {
      const part = saved.split.parts[index]
      const expected = expectedParts[index]
      expect(part).toMatchObject({ subtotal: expected.subtotal, serviceAmount: expected.service })
      const sold = await sellSplitPart(
        s,
        ctx,
        order,
        part,
        updatedAt,
        saved.split.allocationDigest,
        expected.addedTip
          ? { total: expected.saleTotal, amountPaid: expected.saleTotal, additionalTipAmount: expected.addedTip }
          : {},
      )
      updatedAt = sold.updatedAt
      await assertSalePosting(s, ctx, sold.id, {
        goodsCredit: expected.saleGoods,
        serviceCredit: expected.service,
        debitAccountId: ctx.cashAccountId,
        debitAmount: expected.saleTotal,
      })
      const lines = await saleLines(s, ctx.tenantId, sold.id)
      const goodsLine = lines.find((line) => line.line_kind === 'goods')!
      const serviceLine = lines.find((line) => line.line_kind === 'service_charge')!
      const returnedRes = await postReturn(s, ctx, sold.id, goodsLine, 1, {
        quantityShare: { numerator: '1', denominator: '3' },
        refundAmount: expected.returnTotal,
        subtotal: '-' + expected.returnTotal,
        total: '-' + expected.returnTotal,
      })
      expect(returnedRes.status).toBe(200)
      const returned = await returnedRes.json() as { id: string }
      await assertReturnAndPosting(s, ctx, sold.id, goodsLine.id, serviceLine.id, returned.id, {
        code: expected.code,
        total: expected.returnTotal,
        serviceAmount: expected.service,
        serviceBase: expected.subtotal,
        goodsDebit: expected.subtotal,
        serviceRateBps: 1000,
        servicePolicyRevision: 1,
        postingBasis: 'original_posting',
        exceptionMarker: null,
        evidenceStatus: null,
      })
      await assertRemainingService(s, ctx.tenantId, sold.id, expected.service, '0.000')
    }
  })

  it('J07 discounted item split supports sequential partial quantityShare returns on part 1 (R15-R16)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)
    const itemA = await createDish(s, ctx.tenantId, 'J07 Part1 3.000', '3.000')
    const itemB = await createDish(s, ctx.tenantId, 'J07 Part2 4.000', '4.000')
    const order = await createOrderViaRoute(s, ctx, {
      discountType: 'fixed',
      discountValue: '1.000',
      items: [
        { ...itemA, quantity: 2 },
        { ...itemB, quantity: 1 },
      ],
    })
    expect(order).toMatchObject({
      subtotal: '10.000',
      discountAmount: '1.000',
      serviceBase: '9.000',
      serviceAmount: '0.900',
      total: '9.900',
    })
    const itemALine = order.items.find((item) => item.itemId === itemA.itemId)
    const itemBLine = order.items.find((item) => item.itemId === itemB.itemId)
    if (!itemALine || !itemBLine) {
      throw new Error('Missing J07 order items by itemId')
    }
    const saved = await confirmRealSplit(order, {
      mode: 'item',
      parts: [
        { partNo: 1, lines: [{ restaurantOrderItemId: itemALine.id, quantity: '2' }] },
        { partNo: 2, lines: [{ restaurantOrderItemId: itemBLine.id, quantity: '1' }] },
      ],
    })
    const part1 = saved.split.parts[0]
    const part2 = saved.split.parts[1]
    expect(part1).toMatchObject({ subtotal: '6.000', discountAmount: '0.600', serviceAmount: '0.540', total: '5.940' })
    expect(part2).toMatchObject({ subtotal: '4.000', discountAmount: '0.400', serviceAmount: '0.360', total: '3.960' })
    const sold1 = await sellSplitPart(s, ctx, order, part1, saved.updatedAt, saved.split.allocationDigest)
    const sold2 = await sellSplitPart(s, ctx, order, part2, sold1.updatedAt, saved.split.allocationDigest)
    await assertSalePosting(s, ctx, sold1.id, {
      goodsCredit: '5.400',
      serviceCredit: '0.540',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '5.940',
    })
    await assertSalePosting(s, ctx, sold2.id, {
      goodsCredit: '3.600',
      serviceCredit: '0.360',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '3.960',
    })
    const part1Lines = await saleLines(s, ctx.tenantId, sold1.id)
    const part1Goods = part1Lines.find((line) => line.line_kind === 'goods')!
    const part1Service = part1Lines.find((line) => line.line_kind === 'service_charge')!

    const firstRes = await postReturn(s, ctx, sold1.id, part1Goods, 1, {
      quantityShare: { numerator: '1', denominator: '1' },
      refundAmount: '2.970',
      subtotal: '-3.000',
      total: '-2.970',
    })
    expect(firstRes.status).toBe(200)
    const first = await firstRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, sold1.id, part1Goods.id, part1Service.id, first.id, {
      code: 'R15',
      total: '2.970',
      serviceAmount: '0.270',
      serviceBase: '2.700',
      goodsDebit: '2.700',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
    })
    await assertRemainingService(s, ctx.tenantId, sold1.id, '0.540', '0.270')

    const excess = await postReturn(s, ctx, sold1.id, part1Goods, 1, {
      quantityShare: { numerator: '1', denominator: '1' },
      refundAmount: '2.970',
      subtotal: '-3.000',
      total: '-2.970',
      serviceAmount: '0.271',
    })
    expect(excess.status).toBe(409)
    expect(await excess.json()).toMatchObject({ code: 'SERVICE_CHARGE_REFUND_EXCEEDED' })

    const secondRes = await postReturn(s, ctx, sold1.id, part1Goods, 1, {
      quantityShare: { numerator: '1', denominator: '1' },
      refundAmount: '2.970',
      subtotal: '-3.000',
      total: '-2.970',
    })
    expect(secondRes.status).toBe(200)
    const second = await secondRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, sold1.id, part1Goods.id, part1Service.id, second.id, {
      code: 'R16',
      total: '2.970',
      serviceAmount: '0.270',
      serviceBase: '5.400',
      goodsDebit: '2.700',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
    })
    await assertRemainingService(s, ctx.tenantId, sold1.id, '0.540', '0.000')
    await assertRemainingService(s, ctx.tenantId, sold2.id, '0.360', '0.360')
  })

  it('J08 mixed cash and card sale supports two-step explicit tender-capped returns (R17-R18)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)
    const dish = await createDish(s, ctx.tenantId, 'J08 Mixed 1.000', '1.000')
    const order = await createOrderViaRoute(s, ctx, { items: [{ ...dish, quantity: 10 }] })
    const sale = await settleViaPos(s, ctx, order, {
      payments: [
        { method: 'cash', amount: '3.000' },
        { method: 'card', amount: '8.000' },
      ],
    })
    await assertSalePosting(s, ctx, sale.id, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '3.000',
      tenders: [
        { accountId: ctx.cashAccountId, amount: '3.000' },
        { accountId: ctx.bankAccountId, amount: '8.000' },
      ],
    })
    const lines = await saleLines(s, ctx.tenantId, sale.id)
    const goodsLine = lines.find((line) => line.line_kind === 'goods')!
    const serviceLine = lines.find((line) => line.line_kind === 'service_charge')!

    const overCap = await postReturn(s, ctx, sale.id, goodsLine, 4, {
      refundTenders: [{ method: 'cash', amount: '4.400' }],
    })
    expect(overCap.status).toBe(400)
    expect(await overCap.json()).toMatchObject({ code: 'REFUND_SPLIT_OVER_CAP' })

    const firstRes = await postReturn(s, ctx, sale.id, goodsLine, 4, {
      refundAmount: '4.400',
      subtotal: '-4.000',
      total: '-4.400',
      refundTenders: [
        { method: 'cash', amount: '2.000' },
        { method: 'card', amount: '2.400' },
      ],
    })
    expect(firstRes.status).toBe(200)
    const first = await firstRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, sale.id, goodsLine.id, serviceLine.id, first.id, {
      code: 'R17',
      total: '4.400',
      serviceAmount: '0.400',
      serviceBase: '4.000',
      goodsDebit: '4.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
      creditTenders: [
        { accountId: ctx.cashAccountId, amount: '2.000' },
        { accountId: ctx.bankAccountId, amount: '2.400' },
      ],
    })
    await assertRemainingService(s, ctx.tenantId, sale.id, '1.000', '0.600')

    const secondRes = await postReturn(s, ctx, sale.id, goodsLine, 6, {
      refundAmount: '6.600',
      subtotal: '-6.000',
      total: '-6.600',
      refundTenders: [
        { method: 'cash', amount: '1.000' },
        { method: 'card', amount: '5.600' },
      ],
    })
    expect(secondRes.status).toBe(200)
    const second = await secondRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, sale.id, goodsLine.id, serviceLine.id, second.id, {
      code: 'R18',
      total: '6.600',
      serviceAmount: '0.600',
      serviceBase: '10.000',
      goodsDebit: '6.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
      creditTenders: [
        { accountId: ctx.cashAccountId, amount: '1.000' },
        { accountId: ctx.bankAccountId, amount: '5.600' },
      ],
    })
    await assertRemainingService(s, ctx.tenantId, sale.id, '1.000', '0.000')
  })

  it('J09-J11 cover KNET bank refund, on-account receivable return and partial loyalty return (R19-R21)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)

    // J09: KNET sale and KNET full refund (bank account, zero cash drawer).
    const knetDish = await createDish(s, ctx.tenantId, 'J09 KNET 10.000', '10.000')
    const knetOrder = await createOrderViaRoute(s, ctx, { items: [{ ...knetDish, quantity: 1 }] })
    const knetSale = await settleViaPos(s, ctx, knetOrder, {
      payments: [{ method: 'knet', amount: '11.000' }],
    })
    await assertSalePosting(s, ctx, knetSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.bankAccountId,
      debitAmount: '11.000',
    })
    const knetEntries = await glEntriesForVoucher(s, ctx.tenantId, knetSale.id, 'sale')
    expect(knetEntries.filter((row) => row.account_id === ctx.cashAccountId)).toEqual([])
    const knetLines = await saleLines(s, ctx.tenantId, knetSale.id)
    const knetGoods = knetLines.find((line) => line.line_kind === 'goods')!
    const knetService = knetLines.find((line) => line.line_kind === 'service_charge')!
    const wrongChannel = await postReturn(s, ctx, knetSale.id, knetGoods, 1, {
      refundTenders: [{ method: 'cash', amount: '11.000' }],
    })
    expect(wrongChannel.status).toBe(400)
    expect(await wrongChannel.json()).toMatchObject({ code: 'REFUND_SPLIT_UNKNOWN_METHOD' })
    const knetReturnRes = await postReturn(s, ctx, knetSale.id, knetGoods, 1, {
      refundMethod: 'knet',
      refundAmount: '11.000',
      subtotal: '-10.000',
      total: '-11.000',
    })
    expect(knetReturnRes.status).toBe(200)
    const knetReturn = await knetReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, knetSale.id, knetGoods.id, knetService.id, knetReturn.id, {
      code: 'R19',
      total: '11.000',
      serviceAmount: '1.000',
      serviceBase: '10.000',
      goodsDebit: '10.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
      creditAccountId: ctx.bankAccountId,
      creditAccountAmount: '11.000',
    })
    expect((await glEntriesForVoucher(s, ctx.tenantId, knetReturn.id, 'refund'))
      .filter((row) => row.account_id === ctx.cashAccountId)).toEqual([])

    // J10: On-account credit sale and partial receivable return (zero cash).
    const creditDish = await createDish(s, ctx.tenantId, 'J10 Credit 1.000', '1.000')
    const creditOrder = await createOrderViaRoute(s, ctx, {
      customerId: s.f.unlimited.id,
      items: [{ ...creditDish, quantity: 10 }],
    })
    const creditSale = await settleViaPos(s, ctx, creditOrder, {
      customerId: s.f.unlimited.id,
      paymentMethod: 'credit',
      amountPaid: '0.000',
    })
    await assertSalePosting(s, ctx, creditSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.receivableAccountId,
      debitAmount: '11.000',
    })
    expect((await glEntriesForVoucher(s, ctx.tenantId, creditSale.id, 'sale'))
      .filter((row) => row.account_id === ctx.cashAccountId)).toEqual([])
    const creditLines = await saleLines(s, ctx.tenantId, creditSale.id)
    const creditGoods = creditLines.find((line) => line.line_kind === 'goods')!
    const creditService = creditLines.find((line) => line.line_kind === 'service_charge')!
    const creditReturnRes = await postReturn(s, ctx, creditSale.id, creditGoods, 4, {
      customerId: s.f.unlimited.id,
      refundMethod: 'credit',
      refundAmount: '4.400',
      subtotal: '-4.000',
      total: '-4.400',
    })
    expect(creditReturnRes.status).toBe(200)
    const creditReturn = await creditReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, creditSale.id, creditGoods.id, creditService.id, creditReturn.id, {
      code: 'R20',
      total: '4.400',
      serviceAmount: '0.400',
      serviceBase: '4.000',
      goodsDebit: '4.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
      creditAccountId: ctx.receivableAccountId,
      creditAccountAmount: '4.400',
    })
    expect((await glEntriesForVoucher(s, ctx.tenantId, creditReturn.id, 'refund'))
      .filter((row) => row.account_id === ctx.cashAccountId)).toEqual([])
    await assertRemainingService(s, ctx.tenantId, creditSale.id, '1.000', '0.600')

    // J11: Loyalty-redeemed sale (200 pts = 2.000) and partial return restoring 80 pts.
    const loyaltyCustomerId = crypto.randomUUID()
    await s.rows(
      `insert into customers (id, tenant_id, name, loyalty_points, loyalty_tier)
       values ($1,$2,'Matrix Loyal',1000,'bronze')`,
      [loyaltyCustomerId, ctx.tenantId],
    )
    const existingTier = await s.rows(
      `select id from loyalty_tiers where tenant_id=$1 and tier='bronze' limit 1`,
      [ctx.tenantId],
    )
    if (existingTier.length === 0) {
      await s.rows(
        `insert into loyalty_tiers (tenant_id, tier, name, min_points, earn_rate, redeem_rate, is_active)
         values ($1,'bronze','Bronze',0,'1','1.00',true)`,
        [ctx.tenantId],
      )
    }
    const loyalDish = await createDish(s, ctx.tenantId, 'J11 Loyal 1.000', '1.000')
    const loyalOrder = await createOrderViaRoute(s, ctx, {
      customerId: loyaltyCustomerId,
      items: [{ ...loyalDish, quantity: 10 }],
    })
    const loyalSale = await settleViaPos(s, ctx, loyalOrder, {
      customerId: loyaltyCustomerId,
      loyaltyPointsRedeemed: 200,
      totalOverride: '9.000',
      payments: [{ method: 'cash', amount: '9.000' }],
    })
    await assertSalePosting(s, ctx, loyalSale.id, {
      goodsCredit: '8.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '9.000',
    })
    const loyalLines = await saleLines(s, ctx.tenantId, loyalSale.id)
    const loyalGoods = loyalLines.find((line) => line.line_kind === 'goods')!
    const loyalService = loyalLines.find((line) => line.line_kind === 'service_charge')!
    const loyalReturnRes = await postReturn(s, ctx, loyalSale.id, loyalGoods, 4, {
      customerId: loyaltyCustomerId,
      refundAmount: '3.600',
      subtotal: '-4.000',
      total: '-3.600',
    })
    expect(loyalReturnRes.status).toBe(200)
    const loyalReturn = await loyalReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, loyalSale.id, loyalGoods.id, loyalService.id, loyalReturn.id, {
      code: 'R21',
      total: '3.600',
      serviceAmount: '0.400',
      serviceBase: '4.000',
      goodsDebit: '3.200',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
    })
    expect(await s.rows(
      `select points from loyalty_transactions where tenant_id=$1 and sale_id=$2 and type='restore'`,
      [ctx.tenantId, loyalReturn.id],
    )).toEqual([{ points: 80 }])
    await assertRemainingService(s, ctx.tenantId, loyalSale.id, '1.000', '0.600')
  })

  it('J12-J15 cover Orders writer with cost center and mapping switch, missing GL, unusable GL and disabled posting (R22-R25)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)

    // J12: Orders completion writer + cost center + income mapping changed before partial return.
    await s.rows(
      'update accounting_settings set default_cost_center_id=$1 where tenant_id=$2',
      [tenantACostCenterId, ctx.tenantId],
    )
    const writerDish = await createDish(s, ctx.tenantId, 'J12 Writer 1.000', '1.000')
    const writerOrder = await createOrderViaRoute(s, ctx, { items: [{ ...writerDish, quantity: 10 }] })
    const closedRes = await updateOrderRoute(
      routeRequest('restaurant-orders/' + writerOrder.id, 'PUT', {
        status: 'closed',
        expectedUpdatedAt: writerOrder.updatedAt,
      }),
      { params: Promise.resolve({ id: writerOrder.id }) },
    )
    expect(closedRes.status).toBe(200)
    const closed = await closedRes.json() as { updatedAt: string }
    const completedRes = await updateOrderRoute(
      routeRequest('restaurant-orders/' + writerOrder.id, 'PUT', {
        status: 'completed',
        expectedUpdatedAt: closed.updatedAt,
        payments: [{ method: 'cash', amount: '11.000' }],
      }),
      { params: Promise.resolve({ id: writerOrder.id }) },
    )
    expect(completedRes.status).toBe(200)
    const [writerSale] = await s.rows(
      'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [ctx.tenantId, writerOrder.id],
    )
    const writerSaleId = String(writerSale.id)
    await assertSalePosting(s, ctx, writerSaleId, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '11.000',
      costCenterId: tenantACostCenterId,
    })
    const altIncomeId = await createAccount(s, ctx.tenantId, {
      name: 'Alt Sales Income A',
      number: '4105',
      rootType: 'income',
      accountType: 'income_account',
    })
    await setDefaultIncome(s, ctx.tenantId, altIncomeId)
    const writerLines = await saleLines(s, ctx.tenantId, writerSaleId)
    const writerGoods = writerLines.find((line) => line.line_kind === 'goods')!
    const writerService = writerLines.find((line) => line.line_kind === 'service_charge')!
    const writerReturnRes = await postReturn(s, ctx, writerSaleId, writerGoods, 4, {
      refundAmount: '4.400',
      subtotal: '-4.000',
      total: '-4.400',
    })
    expect(writerReturnRes.status).toBe(200)
    const writerReturn = await writerReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, writerSaleId, writerGoods.id, writerService.id, writerReturn.id, {
      code: 'R22',
      total: '4.400',
      serviceAmount: '0.400',
      serviceBase: '4.000',
      goodsDebit: '4.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'original_posting',
      exceptionMarker: null,
      evidenceStatus: null,
      serviceAccountId: ctx.incomeAccountId,
      goodsAccountId: altIncomeId,
      costCenterId: tenantACostCenterId,
    })
    await setDefaultIncome(s, ctx.tenantId, ctx.incomeAccountId)
    await s.rows(
      'update accounting_settings set default_cost_center_id=null where tenant_id=$1',
      [ctx.tenantId],
    )

    // J13: Missing historical GL (sold with auto-post off, returned with auto-post on).
    await setAutoPost(s, false)
    const missingDish = await createDish(s, ctx.tenantId, 'J13 Missing 1.000', '1.000')
    const missingOrder = await createOrderViaRoute(s, ctx, { items: [{ ...missingDish, quantity: 10 }] })
    const missingSale = await settleViaPos(s, ctx, missingOrder)
    expect(await glEntriesForVoucher(s, ctx.tenantId, missingSale.id, 'sale')).toEqual([])
    recordedDisabledPostingChecks.add(`sale:J13:${missingSale.id}`)
    await setAutoPost(s, true)
    const missingLines = await saleLines(s, ctx.tenantId, missingSale.id)
    const missingGoods = missingLines.find((line) => line.line_kind === 'goods')!
    const missingService = missingLines.find((line) => line.line_kind === 'service_charge')!
    const missingReturnRes = await postReturn(s, ctx, missingSale.id, missingGoods, 3, {
      refundAmount: '3.300',
      subtotal: '-3.000',
      total: '-3.300',
    })
    expect(missingReturnRes.status).toBe(200)
    const missingReturn = await missingReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, missingSale.id, missingGoods.id, missingService.id, missingReturn.id, {
      code: 'R23',
      total: '3.300',
      serviceAmount: '0.300',
      serviceBase: '3.000',
      goodsDebit: '3.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'current_income_mapping',
      exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      evidenceStatus: 'missing',
    })
    expect(await glEntriesForVoucher(s, ctx.tenantId, missingSale.id, 'sale')).toEqual([])

    // J14: Unusable duplicate service GL credit on sale -> flagged fallback return posting.
    const dupDish = await createDish(s, ctx.tenantId, 'J14 Unusable 1.000', '1.000')
    const dupOrder = await createOrderViaRoute(s, ctx, { items: [{ ...dupDish, quantity: 10 }] })
    const dupSale = await settleViaPos(s, ctx, dupOrder)
    await assertSalePosting(s, ctx, dupSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '11.000',
    })
    await s.rows(
      `insert into gl_entries
         (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
          voucher_number, line_kind, remarks)
       values ($1,'2026-12-20',$2,'0.000','1.000','sale',$3,'DUP-MTX','service_charge','Duplicate credit')`,
      [ctx.tenantId, ctx.incomeAccountId, dupSale.id],
    )
    const dupLines = await saleLines(s, ctx.tenantId, dupSale.id)
    const dupGoods = dupLines.find((line) => line.line_kind === 'goods')!
    const dupService = dupLines.find((line) => line.line_kind === 'service_charge')!
    const dupReturnRes = await postReturn(s, ctx, dupSale.id, dupGoods, 2, {
      refundAmount: '2.200',
      subtotal: '-2.000',
      total: '-2.200',
    })
    expect(dupReturnRes.status).toBe(200)
    const dupReturn = await dupReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, dupSale.id, dupGoods.id, dupService.id, dupReturn.id, {
      code: 'R24',
      total: '2.200',
      serviceAmount: '0.200',
      serviceBase: '2.000',
      goodsDebit: '2.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'current_income_mapping',
      exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      evidenceStatus: 'unusable',
    })

    // J15: Auto-post disabled for both sale and partial return + idempotent replay.
    await setAutoPost(s, false)
    const offDish = await createDish(s, ctx.tenantId, 'J15 Disabled 1.000', '1.000')
    const offOrder = await createOrderViaRoute(s, ctx, { items: [{ ...offDish, quantity: 10 }] })
    const offSale = await settleViaPos(s, ctx, offOrder)
    expect(await glEntriesForVoucher(s, ctx.tenantId, offSale.id, 'sale')).toEqual([])
    recordedDisabledPostingChecks.add(`sale:J15:${offSale.id}`)
    const offLines = await saleLines(s, ctx.tenantId, offSale.id)
    const offGoods = offLines.find((line) => line.line_kind === 'goods')!
    const offService = offLines.find((line) => line.line_kind === 'service_charge')!
    const offKey = crypto.randomUUID()
    const offReturnRes = await postReturn(s, ctx, offSale.id, offGoods, 5, {
      key: offKey,
      refundAmount: '5.500',
      subtotal: '-5.000',
      total: '-5.500',
    })
    expect(offReturnRes.status).toBe(200)
    const offReturn = await offReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, offSale.id, offGoods.id, offService.id, offReturn.id, {
      code: 'R25',
      total: '5.500',
      serviceAmount: '0.500',
      serviceBase: '5.000',
      goodsDebit: '5.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: 'posting_disabled',
      exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      evidenceStatus: 'missing',
    })
    const offReplay = await postReturn(s, ctx, offSale.id, offGoods, 5, {
      key: offKey,
      refundAmount: '5.500',
      subtotal: '-5.000',
      total: '-5.500',
    })
    expect(offReplay.status).toBe(200)
    expect((await offReplay.json() as { id: string }).id).toBe(offReturn.id)
    expect(await glEntriesForVoucher(s, ctx.tenantId, offReturn.id, 'refund')).toEqual([])
    expect(await exceptionActivitiesForTenant(s, ctx.tenantId, offReturn.id)).toHaveLength(1)
  })

  it('J16 covers removed service return, zero-rate return and balanced paid-sale void reversal (Z01-Z02)', async () => {
    const s = splitScenario()
    const ctx = ctxA(s)
    await setPolicy(s, ctx.tenantId, true, 1000, 1)

    // J16a / Z01: Removed service stays zero through settlement, return and GL.
    const removedDish = await createDish(s, ctx.tenantId, 'J16a Removed 10.000', '10.000')
    const removedOrder = await createOrderViaRoute(s, ctx, { items: [{ ...removedDish, quantity: 1 }] })
    const removeRes = await removeServiceRoute(
      routeRequest('restaurant-orders/' + removedOrder.id + '/service-charge/remove', 'POST', {
        expectedUpdatedAt: removedOrder.updatedAt,
        reason: 'Guest complaint',
      }),
      { params: Promise.resolve({ id: removedOrder.id }) },
    )
    expect(removeRes.status).toBe(200)
    const removed = await removeRes.json() as {
      updatedAt: string
      total: string
      serviceCharge: { amount: string; base: string; removalId: string }
    }
    const removedSale = await settleViaPos(s, ctx, {
      ...removedOrder,
      updatedAt: removed.updatedAt,
      total: removed.total,
      serviceAmount: '0.000',
      serviceBase: removed.serviceCharge.base,
      serviceRemovalId: removed.serviceCharge.removalId,
    })
    expect(await serviceLines(s, removedSale.id)).toEqual([])
    await assertSalePosting(s, ctx, removedSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '0.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '10.000',
    })
    const removedLines = await saleLines(s, ctx.tenantId, removedSale.id)
    const removedGoods = removedLines.find((line) => line.line_kind === 'goods')!
    const removedReturnRes = await postReturn(s, ctx, removedSale.id, removedGoods, 1, {
      refundAmount: '10.000',
      subtotal: '-10.000',
      total: '-10.000',
    })
    expect(removedReturnRes.status).toBe(200)
    const removedReturn = await removedReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, removedSale.id, removedGoods.id, null, removedReturn.id, {
      code: 'Z01',
      total: '10.000',
      serviceAmount: '0.000',
      serviceBase: '0.000',
      goodsDebit: '10.000',
      serviceRateBps: 1000,
      servicePolicyRevision: 1,
      postingBasis: null,
      exceptionMarker: null,
      evidenceStatus: null,
    })

    // J16b / Z02: Disabled restaurant policy produces zero service and no marker.
    await setPolicy(s, ctx.tenantId, false, null, 2)
    const zeroDish = await createDish(s, ctx.tenantId, 'J16b Zero 10.000', '10.000')
    const zeroOrder = await createOrderViaRoute(s, ctx, { items: [{ ...zeroDish, quantity: 1 }] })
    const zeroSale = await settleViaPos(s, ctx, zeroOrder)
    await assertSalePosting(s, ctx, zeroSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '0.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '10.000',
    })
    const zeroLines = await saleLines(s, ctx.tenantId, zeroSale.id)
    const zeroGoods = zeroLines.find((line) => line.line_kind === 'goods')!
    const zeroReturnRes = await postReturn(s, ctx, zeroSale.id, zeroGoods, 1, {
      refundAmount: '10.000',
      subtotal: '-10.000',
      total: '-10.000',
    })
    expect(zeroReturnRes.status).toBe(200)
    const zeroReturn = await zeroReturnRes.json() as { id: string }
    await assertReturnAndPosting(s, ctx, zeroSale.id, zeroGoods.id, null, zeroReturn.id, {
      code: 'Z02',
      total: '10.000',
      serviceAmount: '0.000',
      serviceBase: '0.000',
      goodsDebit: '10.000',
      serviceRateBps: 0,
      servicePolicyRevision: 2,
      postingBasis: null,
      exceptionMarker: null,
      evidenceStatus: null,
    })

    // J16c: Voided paid unsplit sale reverses typed service once (not counted as return).
    await setPolicy(s, ctx.tenantId, true, 1000, 3)
    const voidDish = await createDish(s, ctx.tenantId, 'J16c Void 10.000', '10.000')
    const voidOrder = await createOrderViaRoute(s, ctx, { items: [{ ...voidDish, quantity: 1 }] })
    const voidSale = await settleViaPos(s, ctx, voidOrder)
    await assertSalePosting(s, ctx, voidSale.id, {
      goodsCredit: '10.000',
      serviceCredit: '1.000',
      debitAccountId: ctx.cashAccountId,
      debitAmount: '11.000',
    })
    const voidRes = await voidSaleRoute(
      routeRequest('sales/' + voidSale.id, 'PUT', { voidReason: 'Guest cancelled' }),
      { params: Promise.resolve({ id: voidSale.id }) },
    )
    expect(voidRes.status).toBe(200)
    const allVoidGl = await glEntriesForVoucher(s, ctx.tenantId, voidSale.id, 'sale')
    const reversals = allVoidGl.filter((row) => String(row.voucher_number ?? '').startsWith('REV-'))
    const revService = reversals.filter((row) => row.line_kind === 'service_charge')
    expect(revService).toHaveLength(1)
    expect(revService[0]).toMatchObject({ account_id: ctx.incomeAccountId, debit: '1.000', credit: '0.000' })
    expect(reversals.filter((row) => row.line_kind === 'goods')).toHaveLength(1)
    const revDebitMinor = reversals.reduce((sum, row) => sum + toMinor(row.debit, CURRENCY), ZERO)
    const revCreditMinor = reversals.reduce((sum, row) => sum + toMinor(row.credit, CURRENCY), ZERO)
    expect(revDebitMinor > ZERO).toBe(true)
    expect(revDebitMinor).toBe(revCreditMinor)
    await assertBalancedVoucher(s, ctx.tenantId, voidSale.id, 'sale')
  })

  it('J17 isolates Tenant B (15% policy, enabled and disabled posting, cross-tenant refusals) (R26-R28)', async () => {
    const s = splitScenario()
    const aCtx = ctxA(s)
    const bCtx = ctxB(s)
    await setPolicy(s, aCtx.tenantId, true, 1000, 1)
    await setPolicy(s, bCtx.tenantId, true, 1500, 1)

    const aDish = await createDish(s, aCtx.tenantId, 'J17 TenantA 10.000', '10.000')
    const aOrder = await createOrderViaRoute(s, aCtx, { items: [{ ...aDish, quantity: 1 }] })
    const aSale = await settleViaPos(s, aCtx, aOrder)
    const aGoods = (await saleLines(s, aCtx.tenantId, aSale.id)).find((line) => line.line_kind === 'goods')!

    let bSaleId = ''
    let bGoods: SaleLineRow | null = null
    let bOffSaleId = ''
    let bOffReturnId = ''
    try {
      asTenantB(s)
      const bDish = await createDish(s, bCtx.tenantId, 'J17a TenantB 4.000', '4.000')
      const bOrder = await createOrderViaRoute(s, bCtx, { items: [{ ...bDish, quantity: 2 }] })
      expect(bOrder).toMatchObject({
        subtotal: '8.000',
        serviceBase: '8.000',
        serviceAmount: '1.200',
        serviceRateBps: 1500,
        total: '9.200',
      })
      const bSale = await settleViaPos(s, bCtx, bOrder)
      bSaleId = bSale.id
      await assertSalePosting(s, bCtx, bSale.id, {
        goodsCredit: '8.000',
        serviceCredit: '1.200',
        debitAccountId: bCtx.cashAccountId,
        debitAmount: '9.200',
      })
      const bLines = await saleLines(s, bCtx.tenantId, bSale.id)
      const bGoodsLine = bLines.find((line) => line.line_kind === 'goods')!
      bGoods = bGoodsLine
      const bService = bLines.find((line) => line.line_kind === 'service_charge')!

      const bFirstRes = await postReturn(s, bCtx, bSale.id, bGoodsLine, 1, {
        refundAmount: '4.600',
        subtotal: '-4.000',
        total: '-4.600',
      })
      expect(bFirstRes.status).toBe(200)
      const bFirst = await bFirstRes.json() as { id: string }
      await assertReturnAndPosting(s, bCtx, bSale.id, bGoodsLine.id, bService.id, bFirst.id, {
        code: 'R26',
        total: '4.600',
        serviceAmount: '0.600',
        serviceBase: '4.000',
        goodsDebit: '4.000',
        serviceRateBps: 1500,
        servicePolicyRevision: 1,
        postingBasis: 'original_posting',
        exceptionMarker: null,
        evidenceStatus: null,
      })
      await assertRemainingService(s, bCtx.tenantId, bSale.id, '1.200', '0.600')

      const bSecondRes = await postReturn(s, bCtx, bSale.id, bGoodsLine, 1, {
        refundAmount: '4.600',
        subtotal: '-4.000',
        total: '-4.600',
      })
      expect(bSecondRes.status).toBe(200)
      const bSecond = await bSecondRes.json() as { id: string }
      await assertReturnAndPosting(s, bCtx, bSale.id, bGoodsLine.id, bService.id, bSecond.id, {
        code: 'R27',
        total: '4.600',
        serviceAmount: '0.600',
        serviceBase: '8.000',
        goodsDebit: '4.000',
        serviceRateBps: 1500,
        servicePolicyRevision: 1,
        postingBasis: 'original_posting',
        exceptionMarker: null,
        evidenceStatus: null,
      })
      await assertRemainingService(s, bCtx.tenantId, bSale.id, '1.200', '0.000')

      // J17b: Tenant B auto-post disabled end-to-end.
      await setAutoPostForTenant(s, bCtx.tenantId, false)
      const bOffDish = await createDish(s, bCtx.tenantId, 'J17b TenantB Off 10.000', '10.000')
      const bOffOrder = await createOrderViaRoute(s, bCtx, { items: [{ ...bOffDish, quantity: 1 }] })
      const bOffSale = await settleViaPos(s, bCtx, bOffOrder)
      bOffSaleId = bOffSale.id
      expect(await glEntriesForVoucher(s, bCtx.tenantId, bOffSale.id, 'sale')).toEqual([])
      recordedDisabledPostingChecks.add(`sale:J17b:${bOffSale.id}`)
      const bOffLines = await saleLines(s, bCtx.tenantId, bOffSale.id)
      const bOffGoods = bOffLines.find((line) => line.line_kind === 'goods')!
      const bOffService = bOffLines.find((line) => line.line_kind === 'service_charge')!
      const bOffReturnRes = await postReturn(s, bCtx, bOffSale.id, bOffGoods, 1, {
        refundAmount: '11.500',
        subtotal: '-10.000',
        total: '-11.500',
      })
      expect(bOffReturnRes.status).toBe(200)
      const bOffReturn = await bOffReturnRes.json() as { id: string }
      bOffReturnId = bOffReturn.id
      await assertReturnAndPosting(s, bCtx, bOffSale.id, bOffGoods.id, bOffService.id, bOffReturn.id, {
        code: 'R28',
        total: '11.500',
        serviceAmount: '1.500',
        serviceBase: '10.000',
        goodsDebit: '10.000',
        serviceRateBps: 1500,
        servicePolicyRevision: 1,
        postingBasis: 'posting_disabled',
        exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        evidenceStatus: 'missing',
      })
      expect(await exceptionActivities(s, bOffReturn.id)).toEqual([])

      // Tenant B cannot return Tenant A's invoice.
      const bAgainstA = await postReturn(s, bCtx, aSale.id, aGoods, 1, {
        refundAmount: '11.000',
        subtotal: '-10.000',
        total: '-11.000',
      })
      expect(bAgainstA.status).toBeGreaterThanOrEqual(400)
      expect(await s.rows(
        'select id from sales where tenant_id=$1 and return_against=$2',
        [aCtx.tenantId, aSale.id],
      )).toEqual([])
    } finally {
      asTenantA(s)
    }

    // Tenant A cannot return Tenant B's invoice or use Tenant B's shift/warehouse.
    expect(bGoods).toBeTruthy()
    const aAgainstB = await postReturn(s, aCtx, bSaleId, bGoods!, 1, {
      refundAmount: '4.600',
      subtotal: '-4.000',
      total: '-4.600',
    })
    expect(aAgainstB.status).toBeGreaterThanOrEqual(400)
    const aForeignShift = await postReturn(s, bCtx, aSale.id, aGoods, 1, {
      refundAmount: '11.000',
      subtotal: '-10.000',
      total: '-11.000',
    })
    expect(aForeignShift.status).toBeGreaterThanOrEqual(400)
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [aCtx.tenantId, aSale.id],
    )).toEqual([])
    expect(await s.rows(
      'select id from sales where tenant_id=$1 and return_against=$2',
      [bCtx.tenantId, bSaleId],
    )).toHaveLength(2)

    // Tenant B's ledger contains strictly Tenant B accounts; Tenant A's strictly Tenant A accounts.
    expect(await s.rows(
      `select g.id from gl_entries g
       join chart_of_accounts c on c.id=g.account_id
       where g.tenant_id=$1 and c.tenant_id<>$1`,
      [aCtx.tenantId],
    )).toEqual([])
    expect(await s.rows(
      `select g.id from gl_entries g
       join chart_of_accounts c on c.id=g.account_id
       where g.tenant_id=$1 and c.tenant_id<>$1`,
      [bCtx.tenantId],
    )).toEqual([])
    expect(await glEntriesForVoucher(s, bCtx.tenantId, bOffSaleId, 'sale')).toEqual([])
    expect(await glEntriesForVoucher(s, bCtx.tenantId, bOffReturnId, 'refund')).toEqual([])
  })

  it('proves matrix totals meet SC-003 and SC-004 distinct coverage thresholds', () => {
    expect(recordedPositiveReturnIds.size).toBeGreaterThanOrEqual(20)
    expect(recordedPositiveReturnIds.size).toBe(28)
    expect(recordedZeroReturnIds.size).toBe(2)
    expect(recordedRefundVouchers.size).toBeGreaterThanOrEqual(20)
    expect(recordedBalancedVouchers.size).toBeGreaterThanOrEqual(20)
    expect(recordedDisabledPostingChecks.size).toBe(5)
  })
})
