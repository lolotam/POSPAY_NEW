import type { PGlite } from '@electric-sql/pglite'
import { fromMinor, toMinor } from '@/lib/money'

export interface RemovedBillLedgerAccounts {
  income: string
  cash: string
  receivable: string
  cogs: string
  stock: string
}

export interface RemovedBillFinancialsContext {
  pg: PGlite
  tenantId: string
  warehouseId: string
  posOpeningEntryId: string
  accounts: RemovedBillLedgerAccounts
  currency?: string
  pay: (body: object) => Promise<Response>
}

export interface RemovedBillFinancialsExpected {
  orderId: string
  subtotal: string
  removedAmount: string
  removalId: string
  lineCount: number
}

interface GlRow {
  account_id: string
  debit: string
  credit: string
  line_kind: string | null
}

function sumMinor(values: string[], currency: string): bigint {
  return values.reduce((total, value) => total + toMinor(value, currency), BigInt(0))
}

function compareDesc(a: string, b: string, currency: string): number {
  const left = toMinor(a, currency)
  const right = toMinor(b, currency)
  if (left === right) return 0
  return left < right ? 1 : -1
}

function assertVoucherBalanced(rows: GlRow[], expectedDebitMinor: bigint, currency: string): void {
  const totalDebit = sumMinor(rows.map((row) => row.debit), currency)
  const totalCredit = sumMinor(rows.map((row) => row.credit), currency)
  expect(totalDebit).toBe(totalCredit)
  expect(totalDebit).toBe(expectedDebitMinor)
}

/**
 * Verifies any optional COGS/stock pair without prescribing whether
 * track_stock=false must emit or skip cost legs.
 */
function assertBalancedCostPair(
  rows: GlRow[],
  direction: 'sale' | 'refund',
  accounts: Pick<RemovedBillLedgerAccounts, 'cogs' | 'stock'>,
  currency: string,
): bigint {
  const zero = fromMinor(BigInt(0), currency)
  const cogsRows = rows.filter((row) => row.account_id === accounts.cogs)
  const stockRows = rows.filter((row) => row.account_id === accounts.stock)
  const otherRows = rows.filter(
    (row) => row.account_id !== accounts.cogs && row.account_id !== accounts.stock,
  )
  expect(otherRows).toEqual([])
  expect(cogsRows.length).toBe(stockRows.length)
  expect(cogsRows.length).toBeLessThanOrEqual(1)
  if (cogsRows.length === 0) return BigInt(0)

  const [cogsRow] = cogsRows
  const [stockRow] = stockRows
  expect(cogsRow.line_kind).toBeNull()
  expect(stockRow.line_kind).toBeNull()
  if (direction === 'sale') {
    expect(cogsRow.credit).toBe(zero)
    expect(stockRow.debit).toBe(zero)
    const cogsMinor = toMinor(cogsRow.debit, currency)
    const stockMinor = toMinor(stockRow.credit, currency)
    expect(cogsMinor).toBeGreaterThan(BigInt(0))
    expect(cogsMinor).toBe(stockMinor)
    return cogsMinor
  }

  expect(stockRow.credit).toBe(zero)
  expect(cogsRow.debit).toBe(zero)
  const stockMinor = toMinor(stockRow.debit, currency)
  const cogsMinor = toMinor(cogsRow.credit, currency)
  expect(stockMinor).toBeGreaterThan(BigInt(0))
  expect(stockMinor).toBe(cogsMinor)
  return stockMinor
}

/**
 * Settles and fully returns a bill whose service charge was removed, checking
 * commercial amounts, payments, refunds, sale lines, balanced GL legs, and
 * audit events to the currency minor unit.
 *
 * Callers must establish the authorized owner session before invoking.
 */
export async function assertRemovedBillFinancials(
  ctx: RemovedBillFinancialsContext,
  expected: RemovedBillFinancialsExpected,
): Promise<{ saleId: string; returnId: string }> {
  const { pg, tenantId, accounts } = ctx
  const currency = ctx.currency ?? 'KWD'
  const zero = fromMinor(BigInt(0), currency)
  const subtotalMinor = toMinor(expected.subtotal, currency)

  const { rows: [order] } = await pg.query<{
    order_type: string
    subtotal: string
    total: string
    service_policy_revision: number
    service_rate_bps: number
    service_base: string
    service_amount: string
    service_removed_amount: string
    service_removal_id: string
    updated_at: Date
  }>(
    `select order_type, subtotal, total, service_policy_revision, service_rate_bps,
       service_base, service_amount, service_removed_amount, service_removal_id,
       updated_at AT TIME ZONE 'UTC' as updated_at
     from restaurant_orders where tenant_id=$1 and id=$2`,
    [tenantId, expected.orderId],
  )
  expect(order).toMatchObject({
    subtotal: expected.subtotal,
    total: expected.subtotal,
    service_amount: zero,
    service_removed_amount: expected.removedAmount,
    service_removal_id: expected.removalId,
  })

  const { rows: orderItems } = await pg.query<{
    id: string; item_id: string; item_name: string; quantity: number; unit_price: string
  }>(
    `select id, item_id, item_name, quantity, unit_price
     from restaurant_order_items where tenant_id=$1 and order_id=$2 order by id`,
    [tenantId, expected.orderId],
  )
  expect(orderItems).toHaveLength(expected.lineCount)

  const saleRes = await ctx.pay({
    restaurantOrderId: expected.orderId,
    orderType: order.order_type,
    expectedUpdatedAt: order.updated_at.toISOString(),
    warehouseId: ctx.warehouseId,
    posOpeningEntryId: ctx.posOpeningEntryId,
    cartItems: orderItems.map((item) => ({
      restaurantOrderItemId: item.id,
      itemId: item.item_id,
      name: item.item_name,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      total: fromMinor(toMinor(item.unit_price, currency) * BigInt(item.quantity), currency),
      modifiers: [],
      discount: zero,
      taxAmount: zero,
    })),
    subtotal: order.subtotal,
    discount: zero,
    tax: zero,
    tipAmount: zero,
    total: expected.subtotal,
    serviceAmount: zero,
    serviceBase: order.service_base,
    serviceRateBps: order.service_rate_bps,
    servicePolicyRevision: String(order.service_policy_revision),
    serviceRemovalId: expected.removalId,
    payments: [{ method: 'cash', amount: expected.subtotal }],
  })
  expect(saleRes.status).toBe(200)
  const sale = await saleRes.json() as { id: string }

  const { rows: [saleRow] } = await pg.query<{
    subtotal: string; total: string; service_amount: string | null; service_removal_id: string | null
  }>(
    `select subtotal, total, service_amount, service_removal_id
     from sales where tenant_id=$1 and id=$2`,
    [tenantId, sale.id],
  )
  expect(saleRow).toMatchObject({
    subtotal: expected.subtotal,
    total: expected.subtotal,
    service_amount: zero,
    service_removal_id: expected.removalId,
  })
  expect((await pg.query(
    'select method, amount from payments where tenant_id=$1 and sale_id=$2',
    [tenantId, sale.id],
  )).rows).toEqual([{ method: 'cash', amount: expected.subtotal }])

  const { rows: saleLines } = await pg.query<{
    id: string; item_id: string; item_name: string; quantity: string; unit_price: string;
    total: string; line_kind: string | null
  }>(
    `select id, item_id, item_name, quantity, unit_price, total, line_kind
     from sale_items where tenant_id=$1 and sale_id=$2 order by id`,
    [tenantId, sale.id],
  )
  expect(saleLines.filter((line) => line.line_kind === 'service_charge')).toEqual([])
  expect(saleLines).toHaveLength(expected.lineCount)

  const { rows: saleGl } = await pg.query<GlRow>(
    `select account_id, debit, credit, line_kind
     from gl_entries where tenant_id=$1 and voucher_type='sale' and voucher_id=$2`,
    [tenantId, sale.id],
  )
  expect(saleGl.filter((row) => row.line_kind === 'service_charge')).toEqual([])
  expect(saleGl.filter((row) => row.account_id === accounts.income)).toEqual([{
    account_id: accounts.income, debit: zero, credit: expected.subtotal, line_kind: 'goods',
  }])
  expect(saleGl.filter((row) => row.account_id === accounts.cash)).toEqual([{
    account_id: accounts.cash, debit: expected.subtotal, credit: zero, line_kind: null,
  }])
  const saleReceivable = saleGl
    .filter((row) => row.account_id === accounts.receivable)
    .sort((a, b) => compareDesc(a.debit, b.debit, currency))
  expect(saleReceivable).toEqual([
    { account_id: accounts.receivable, debit: expected.subtotal, credit: zero, line_kind: null },
    { account_id: accounts.receivable, debit: zero, credit: expected.subtotal, line_kind: null },
  ])
  const saleCostRows = saleGl.filter(
    (row) => row.account_id !== accounts.income
      && row.account_id !== accounts.cash
      && row.account_id !== accounts.receivable,
  )
  const saleCostMinor = assertBalancedCostPair(saleCostRows, 'sale', accounts, currency)
  assertVoucherBalanced(saleGl, subtotalMinor * BigInt(2) + saleCostMinor, currency)

  const returnRes = await ctx.pay({
    warehouseId: ctx.warehouseId,
    posOpeningEntryId: ctx.posOpeningEntryId,
    isReturn: true,
    returnAgainst: sale.id,
    refundMethod: 'cash',
    refundAmount: expected.subtotal,
    subtotal: '-' + expected.subtotal,
    total: '-' + expected.subtotal,
    cartItems: saleLines.map((line) => ({
      itemId: line.item_id,
      name: line.item_name,
      originalSaleItemId: line.id,
      unitPrice: line.unit_price,
      quantity: -Number(line.quantity),
    })),
  })
  expect(returnRes.status).toBe(200)
  const returned = await returnRes.json() as { id: string }

  const { rows: [returnRow] } = await pg.query<{
    subtotal: string; total: string; service_amount: string | null;
    service_posting_exception: string | null; service_return_posting_basis: string | null
  }>(
    `select subtotal, total, service_amount, service_posting_exception, service_return_posting_basis
     from sales where tenant_id=$1 and id=$2`,
    [tenantId, returned.id],
  )
  expect(returnRow).toMatchObject({
    subtotal: expected.subtotal,
    total: expected.subtotal,
    service_posting_exception: null,
    service_return_posting_basis: null,
  })
  expect(returnRow.service_amount === null || returnRow.service_amount === zero).toBe(true)
  expect((await pg.query(
    'select method, amount from refunds where tenant_id=$1 and original_sale_id=$2',
    [tenantId, sale.id],
  )).rows).toEqual([{ method: 'cash', amount: expected.subtotal }])
  expect((await pg.query(
    'select method, amount from payments where tenant_id=$1 and sale_id=$2',
    [tenantId, returned.id],
  )).rows).toEqual([{ method: 'cash', amount: '-' + expected.subtotal }])

  const { rows: returnLines } = await pg.query<{ id: string; line_kind: string | null }>(
    `select id, line_kind from sale_items where tenant_id=$1 and sale_id=$2`,
    [tenantId, returned.id],
  )
  expect(returnLines.filter((line) => line.line_kind === 'service_charge')).toEqual([])
  expect(returnLines).toHaveLength(expected.lineCount)

  const { rows: refundGl } = await pg.query<GlRow>(
    `select account_id, debit, credit, line_kind
     from gl_entries where tenant_id=$1 and voucher_type='refund' and voucher_id=$2`,
    [tenantId, returned.id],
  )
  expect(refundGl.filter((row) => row.line_kind === 'service_charge')).toEqual([])
  expect(refundGl.filter((row) => row.account_id === accounts.income)).toEqual([{
    account_id: accounts.income, debit: expected.subtotal, credit: zero, line_kind: 'goods',
  }])
  expect(refundGl.filter((row) => row.account_id === accounts.cash)).toEqual([{
    account_id: accounts.cash, debit: zero, credit: expected.subtotal, line_kind: null,
  }])
  const refundCostRows = refundGl.filter(
    (row) => row.account_id !== accounts.income && row.account_id !== accounts.cash,
  )
  const refundCostMinor = assertBalancedCostPair(refundCostRows, 'refund', accounts, currency)
  expect(refundCostMinor).toBe(saleCostMinor)
  assertVoucherBalanced(refundGl, subtotalMinor + refundCostMinor, currency)

  expect((await pg.query(
    `select id from activity_logs where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_original_posting_missing'`,
    [tenantId, returned.id],
  )).rows).toEqual([])
  expect((await pg.query(
    `select id from activity_logs where tenant_id=$1 and entity_id=$2
       and metadata->>'event'='service_charge_removed'`,
    [tenantId, expected.orderId],
  )).rows).toHaveLength(1)

  return { saleId: sale.id, returnId: returned.id }
}
