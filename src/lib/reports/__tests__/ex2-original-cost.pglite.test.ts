/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { CompanySession } from '@/lib/auth'
import { authWithCompany } from '@/lib/auth'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { withoutTenant, type TenantDb } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { sumMoney } from '@/lib/money'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createLegacyItem, createUomTenant, seedReferenceFixture, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'
import { GET as itemProfitability } from '@/app/api/reports/item-profitability/route'
import { GET as marginAnalysis } from '@/app/api/reports/margin-analysis/route'

jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => testPool,
  getTenantPool: () => testPool,
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(300_000)

const reports = ['item-profitability', 'margin-by-item', 'margin-by-category'] as const
type Report = typeof reports[number]
type Row = { name: string; quantity: number; revenue: number; cogs: number; profit: number }
type MarginBody = {
  data: { name: string; unitsSold: number; totalRevenue: number; totalCost: number; grossProfit: number }[]
  summary: { totalRevenue: number; totalCost: number; totalProfit: number; itemCount: number }
}
type ItemBody = { itemName: string; qtySold: number; totalRevenue: number; totalCost: number; totalProfit: number }[]
const days = { sale: '2026-12-10', refund: '2026-12-11', uom: '2026-12-12', legacy: '2026-12-13', zero: '2026-12-14' } as const
const accountIds = {
  receivable: 'e2200000-0000-4000-8000-000000000001',
  revenue: 'e2200000-0000-4000-8000-000000000002',
  cash: 'e2200000-0000-4000-8000-000000000003',
  inventory: 'e2200000-0000-4000-8000-000000000004',
  cogs: 'e2200000-0000-4000-8000-000000000005',
}
const companyCategory = 'Ordinary goods'
const mainItemName = 'Ordinary item'
let pg: PGlite
let testPool: ReturnType<typeof pgliteAsPool>
let company: UomTenantFixture
let foreign: UomTenantFixture
let readerId: string
let emptyReaderId: string
let branchB: string
let saleId: string
let refundId: string
let lineId: string
let originalItemId: string
let cartonItemId: string
let legacyItemId: string
let zeroItemId: string
const beforeReprice = new Map<Report, Awaited<ReturnType<typeof readReport>>>()
const oldAppRole = process.env.DATABASE_APP_ROLE

function asReader(tenant: UomTenantFixture, reader = tenant.userId): CompanySession {
  const owner = reader === tenant.userId
  return {
    user: {
      id: reader, accountId: null, email: `${reader}@example.test`, name: 'Report reader',
      role: owner ? 'owner' : 'manager', tenantId: tenant.tenantId, tenantSlug: tenant.slug,
      tenantName: tenant.slug, businessType: 'retail', aiEnabled: false, isSuperAdmin: false,
      isOwner: owner, mode: 'company',
    },
  }
}

async function readReport(report: Report, fromDate: string, toDate = fromDate, session = asReader(company)) {
  jest.mocked(authWithCompany).mockResolvedValue(session)
  const path = report === 'item-profitability' ? 'item-profitability' : 'margin-analysis'
  const groupBy = report === 'margin-by-category' ? 'category' : 'item'
  const query = new URLSearchParams({ fromDate, toDate, groupBy })
  const request = new NextRequest(`http://localhost/api/reports/${path}?${query}`)
  const result = await (report === 'item-profitability' ? itemProfitability : marginAnalysis)(request)
  expect(result.status).toBe(200)
  if (report === 'item-profitability') {
    const body: ItemBody = await result.json()
    return { rows: body.map(({ itemName, qtySold, totalRevenue, totalCost, totalProfit }) => ({
      name: itemName, quantity: qtySold, revenue: totalRevenue, cogs: totalCost, profit: totalProfit,
    })) }
  }
  const body: MarginBody = await result.json()
  return {
    rows: body.data.map(({ name, unitsSold, totalRevenue, totalCost, grossProfit }) => ({
      name, quantity: unitsSold, revenue: totalRevenue, cogs: totalCost, profit: grossProfit,
    })),
    summary: body.summary,
  }
}

function oneRow(report: Report, row: Omit<Row, 'name'> & { item: string; category?: string }) {
  const { item, category = companyCategory, ...totals } = row
  return {
    rows: [{ name: report === 'margin-by-category' ? category : item, ...totals }],
    ...(report === 'item-profitability' ? {} : { summary: expect.objectContaining({
      totalRevenue: totals.revenue, totalCost: totals.cogs, totalProfit: totals.profit, itemCount: 1,
    }) }),
  }
}

async function configureLedger(tx: TenantDb) {
  const tenantId = company.tenantId
  await tx.insert(schema.chartOfAccounts).values([
    { tenantId, id: accountIds.receivable, name: 'Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { tenantId, id: accountIds.revenue, name: 'Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { tenantId, id: accountIds.cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { tenantId, id: accountIds.inventory, name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
    { tenantId, id: accountIds.cogs, name: 'COGS', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
  ])
  const [year] = await tx.insert(schema.fiscalYears).values({ tenantId, name: '2026', startDate: '2026-01-01', endDate: '2026-12-31' }).returning({ id: schema.fiscalYears.id })
  await tx.insert(schema.accountingSettings).values({
    tenantId, currentFiscalYearId: year.id, autoPostSales: true,
    defaultReceivableAccountId: accountIds.receivable, defaultIncomeAccountId: accountIds.revenue,
    defaultCashAccountId: accountIds.cash, defaultStockAccountId: accountIds.inventory, defaultCOGSAccountId: accountIds.cogs,
  })
}

type Line = Omit<typeof schema.saleItems.$inferInsert, 'tenantId' | 'saleId'>

function pieceSnapshot(itemUnitId: string, baseQuantity: string) {
  return { itemUnitId, unitCode: 'pcs', baseUnitCode: 'pcs', conversionFactor: '1.000000000', quantityIncrement: '1.0000', unitVersion: 1, baseQuantity }
}

async function persistDocument(tx: TenantDb, tenant: UomTenantFixture, input: {
  day: string; invoiceNo: string; magnitude: string; lines: Line[]; against?: string;
  postToLedger?: boolean; branchId?: string;
}) {
  const { tenantId } = tenant
  const { day, invoiceNo, magnitude, against, lines, postToLedger } = input
  const isReturn = against !== undefined
  const [document] = await tx.insert(schema.sales).values({
    tenantId, branchId: input.branchId ?? tenant.branchId,
    warehouseId: input.branchId ? null : tenant.warehouseId,
    invoiceNo, status: 'completed', paymentMethod: 'cash', isReturn, returnAgainst: against,
    originalBranchId: isReturn ? tenant.branchId : null,
    subtotal: magnitude, total: magnitude, paidAmount: isReturn ? '0.000' : magnitude,
    createdAt: new Date(`${day}T08:00:00Z`),
  }).returning({ id: schema.sales.id })
  const storedLines = await tx.insert(schema.saleItems).values(lines.map(line => ({
    ...line, tenantId, saleId: document.id,
  }))).returning({ id: schema.saleItems.id, lineCogs: schema.saleItems.lineCogs, returnedCogs: schema.saleItems.returnedCogs })

  if (postToLedger) {
    const costOfGoodsSold = sumMoney(storedLines.map(line => isReturn ? line.returnedCogs! : line.lineCogs!), 'KWD')
    await postSaleToGL(tx, tenantId, {
      saleId: document.id, invoiceNumber: invoiceNo, saleDate: day, subtotal: magnitude, total: magnitude,
      discount: '0.000', tax: '0.000', amountPaid: isReturn ? '0.000' : magnitude, creditAmount: '0.000',
      costOfGoodsSold,
      paymentMethod: 'cash', isReturn,
    })
  }
  return { id: document.id, lines: storedLines }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  testPool = pgliteAsPool(pg)
  company = await createUomTenant(pg, 'ex2-profit-kwd')
  foreign = await createUomTenant(pg, 'ex2-profit-sar')
  const ordinary = await seedReferenceFixture(pg, company, 'W')
  const carton = await seedReferenceFixture(pg, company, 'W12')
  const zero = await seedReferenceFixture(pg, company, 'WD')
  if (!carton.cartonMappingId) throw new Error('Missing carton mapping')
  const cartonMappingId = carton.cartonMappingId
  originalItemId = ordinary.itemId
  cartonItemId = carton.itemId
  zeroItemId = zero.itemId
  legacyItemId = await createLegacyItem(pg, company.tenantId, { name: 'Legacy item', costPrice: '1.234' })
  const foreignItemId = await createLegacyItem(pg, foreign.tenantId, { name: mainItemName, costPrice: '7.000', sku: 'FIX-W' })

  await withoutTenant(async tx => {
    await tx.update(schema.tenants).set({ currency: 'SAR' }).where(eq(schema.tenants.id, foreign.tenantId))
    const [ownCategory, otherCategory] = await tx.insert(schema.categories).values([
      { tenantId: company.tenantId, name: companyCategory }, { tenantId: foreign.tenantId, name: companyCategory },
    ]).returning({ id: schema.categories.id })
    await tx.update(schema.items).set({ name: mainItemName, costPrice: '1.250', sellingPrice: '2.000', categoryId: ownCategory.id }).where(eq(schema.items.id, originalItemId))
    await tx.update(schema.items).set({ categoryId: otherCategory.id }).where(eq(schema.items.id, foreignItemId))
    await tx.update(schema.items).set({ name: 'Carton item', categoryId: ownCategory.id }).where(eq(schema.items.id, cartonItemId))
    await tx.update(schema.items).set({ name: 'Zero-cost item', categoryId: ownCategory.id, costPrice: '0.000' }).where(eq(schema.items.id, zeroItemId))
    await tx.update(schema.items).set({ categoryId: ownCategory.id }).where(eq(schema.items.id, legacyItemId))
    const [otherBranch] = await tx.insert(schema.branches).values({ tenantId: company.tenantId, activityId: company.activityId, name: 'Other branch', code: 'B2' }).returning({ id: schema.branches.id })
    branchB = otherBranch.id
    const [allowed, unassigned] = await tx.insert(schema.users).values([
      { tenantId: company.tenantId, fullName: 'Scoped reader', email: 'scoped@example.test', passwordHash: 'fixture', role: 'manager', accessMode: 'scoped' },
      { tenantId: company.tenantId, fullName: 'Unassigned reader', email: 'unassigned@example.test', passwordHash: 'fixture', role: 'manager', accessMode: 'scoped' },
    ]).returning({ id: schema.users.id })
    readerId = allowed.id
    emptyReaderId = unassigned.id
    await tx.insert(schema.userScopes).values({ tenantId: company.tenantId, userId: readerId, branchId: company.branchId })
    await configureLedger(tx)
    const original = await persistDocument(tx, company, {
      day: days.sale, invoiceNo: 'EX2-SALE', magnitude: '8.000', postToLedger: true,
      lines: [{ itemId: originalItemId, itemName: mainItemName, quantity: '4.000', unitPrice: '2.000', total: '8.000', lineCogs: '5.000', ...pieceSnapshot(ordinary.baseMappingId, '4.000') }],
    })
    saleId = original.id
    lineId = original.lines[0].id
    await persistDocument(tx, company, {
      day: days.uom, invoiceNo: 'EX2-CARTON', magnitude: '4.900', postToLedger: true,
      lines: [
        { itemId: cartonItemId, itemName: 'Carton item', quantity: '1.000', unitPrice: '4.200', total: '4.200', lineCogs: '3.000', ...pieceSnapshot(cartonMappingId, '12.000'), unitCode: 'carton', conversionFactor: '12.000000000' },
        { itemId: cartonItemId, itemName: 'Carton item', quantity: '2.000', unitPrice: '0.350', total: '0.700', lineCogs: '0.500', ...pieceSnapshot(carton.baseMappingId, '2.000') },
      ],
    })
    await persistDocument(tx, company, {
      day: days.legacy, invoiceNo: 'EX2-LEGACY', magnitude: '4.000',
      lines: [{ itemId: legacyItemId, itemName: 'Legacy item', quantity: '2.000', unitPrice: '2.000', total: '4.000' }],
    })
    await persistDocument(tx, company, {
      day: days.zero, invoiceNo: 'EX2-ZERO', magnitude: '4.000', postToLedger: true,
      lines: [{ itemId: zeroItemId, itemName: 'Zero-cost item', quantity: '2.000', unitPrice: '2.000', total: '4.000', lineCogs: '0.000', ...pieceSnapshot(zero.baseMappingId, '2.000') }],
    })
    await persistDocument(tx, company, {
      day: days.sale, branchId: branchB, invoiceNo: 'EX2-B', magnitude: '11.000',
      lines: [{ itemId: originalItemId, itemName: mainItemName, quantity: '1.000', unitPrice: '11.000', total: '11.000', lineCogs: '1.250' }],
    })
    await persistDocument(tx, foreign, {
      day: days.sale, invoiceNo: 'EX2-SAR', magnitude: '50.000',
      lines: [{ itemId: foreignItemId, itemName: mainItemName, quantity: '2.000', unitPrice: '25.000', total: '50.000', lineCogs: '14.000' }],
    })
  })

  for (const report of reports) beforeReprice.set(report, await readReport(report, days.sale, days.sale, asReader(company, readerId)))

  await withoutTenant(async tx => {
    await tx.update(schema.items).set({ costPrice: '9.875' }).where(eq(schema.items.id, originalItemId))
    await tx.update(schema.items).set({ costPrice: '0.400' }).where(eq(schema.items.id, cartonItemId))
    await tx.update(schema.items).set({ costPrice: '4.125' }).where(eq(schema.items.id, zeroItemId))
    const refund = await persistDocument(tx, company, {
      day: days.refund, invoiceNo: 'EX2-RETURN', magnitude: '4.000', against: saleId, postToLedger: true,
      lines: [{ itemId: originalItemId, itemName: mainItemName, originalSaleItemId: lineId,
        quantity: '-2.000', unitPrice: '2.000', total: '-4.000', returnedCogs: '2.500' }],
    })
    refundId = refund.id
  })
})

afterAll(async () => {
  if (oldAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldAppRole
  await pg?.close()
})

it('EX2 oracle: persisted ordinary documents and real GL posting preserve exact original and reversal signs', async () => {
  const { rows: documents } = await pg.query(`
    SELECT s.id, s.tenant_id, s.branch_id, s.is_return, s.return_against, s.original_branch_id,
      s.total::text AS header_total, si.id AS line_id, si.original_sale_item_id, si.quantity::text,
      si.base_quantity::text, si.total::text AS line_total, si.line_cogs::text, si.returned_cogs::text
    FROM sales s JOIN sale_items si ON si.sale_id=s.id AND si.tenant_id=s.tenant_id
    WHERE s.tenant_id=$1 AND s.id IN ($2,$3) ORDER BY s.is_return`, [company.tenantId, saleId, refundId])
  const stamp = { tenant_id: company.tenantId, branch_id: company.branchId }
  expect(documents).toEqual([
    { ...stamp, id: saleId, is_return: false, return_against: null, original_branch_id: null,
      header_total: '8.000', line_id: lineId, original_sale_item_id: null, quantity: '4.000',
      base_quantity: '4.000', line_total: '8.000', line_cogs: '5.000', returned_cogs: null },
    { ...stamp, id: refundId, is_return: true, return_against: saleId, original_branch_id: company.branchId,
      header_total: '4.000', line_id: expect.any(String), original_sale_item_id: lineId, quantity: '-2.000',
      base_quantity: null, line_total: '-4.000', line_cogs: null, returned_cogs: '2.500' },
  ])
  const { rows: ledger } = await pg.query(`
    SELECT g.voucher_id,g.voucher_type,g.posting_date::text,g.account_id,a.currency,
      (SUM(g.debit)-SUM(g.credit))::numeric(16,3)::text AS signed
    FROM gl_entries g JOIN chart_of_accounts a ON a.id=g.account_id AND a.tenant_id=g.tenant_id
    WHERE g.tenant_id=$1 AND g.voucher_id IN ($2,$3)
    GROUP BY g.voucher_id,g.voucher_type,g.posting_date,g.account_id,a.currency
    ORDER BY g.posting_date,g.account_id`, [company.tenantId, saleId, refundId])
  const leg = (voucher: 'sale' | 'refund', account: keyof typeof accountIds, signed: string) => ({
    voucher_id: voucher === 'sale' ? saleId : refundId, voucher_type: voucher,
    posting_date: days[voucher], account_id: accountIds[account], currency: 'KWD', signed,
  })
  expect(ledger).toEqual([
    leg('sale', 'receivable', '0.000'), leg('sale', 'revenue', '-8.000'), leg('sale', 'cash', '8.000'),
    leg('sale', 'inventory', '-5.000'), leg('sale', 'cogs', '5.000'),
    leg('refund', 'revenue', '4.000'), leg('refund', 'cash', '-4.000'),
    leg('refund', 'inventory', '2.500'), leg('refund', 'cogs', '-2.500'),
  ])
  const { rows: unbalanced } = await pg.query(`
    SELECT voucher_id FROM gl_entries WHERE tenant_id=$1 AND voucher_id IN ($2,$3)
    GROUP BY voucher_id HAVING SUM(debit) <> SUM(credit)`, [company.tenantId, saleId, refundId])
  expect(unbalanced).toEqual([])
  console.info('EX2 persisted ordinary oracle', JSON.stringify({ documents, ledger }))
})

it.each(reports)('EX2 AC1 %s retains original COGS on the posted sale-only period after catalog repricing', async report => {
  const expected = oneRow(report, { item: mainItemName, quantity: 4, revenue: 8, cogs: 5, profit: 3 })
  expect(beforeReprice.get(report)).toEqual(expected)
  expect(await readReport(report, days.sale, days.sale, asReader(company, readerId))).toEqual(expected)
})

it.each(reports)('EX2 AC1 %s nets the in-period linked return using returned COGS', async report => {
  expect(await readReport(report, days.sale, days.refund, asReader(company, readerId))).toEqual(
    oneRow(report, { item: mainItemName, quantity: 2, revenue: 4, cogs: 2.5, profit: 1.5 }),
  )
})

it.each(reports)('EX2 AC2 %s combines mixed units on the persisted base and never reprices their COGS', async report => {
  const { rows } = await pg.query(`
    SELECT quantity::text,unit_code,base_unit_code,base_quantity::text,conversion_factor::text,line_cogs::text
    FROM sale_items WHERE tenant_id=$1 AND item_id=$2 ORDER BY unit_code`, [company.tenantId, cartonItemId])
  expect(rows).toEqual([
    { quantity: '1.000', unit_code: 'carton', base_unit_code: 'pcs', base_quantity: '12.000', conversion_factor: '12.000000000', line_cogs: '3.000' },
    { quantity: '2.000', unit_code: 'pcs', base_unit_code: 'pcs', base_quantity: '2.000', conversion_factor: '1.000000000', line_cogs: '0.500' },
  ])
  expect(await readReport(report, days.uom)).toEqual(
    oneRow(report, { item: 'Carton item', quantity: 14, revenue: 4.9, cogs: 3.5, profit: 1.4 }),
  )
})

it.each(reports)('EX2 AC2 %s characterizes the existing missing-cost legacy estimate, not historical evidence', async report => {
  const { rows } = await pg.query('SELECT line_cogs, returned_cogs, base_quantity FROM sale_items WHERE tenant_id=$1 AND item_id=$2', [company.tenantId, legacyItemId])
  expect(rows).toEqual([{ line_cogs: null, returned_cogs: null, base_quantity: null }])
  expect(await readReport(report, days.legacy)).toEqual(
    oneRow(report, { item: 'Legacy item', quantity: 2, revenue: 4, cogs: 2.468, profit: 1.532 }),
  )
})

it.each(reports)('EX2 AC2 %s preserves known zero COGS instead of treating it as missing', async report => {
  const { rows } = await pg.query('SELECT line_cogs::text FROM sale_items WHERE tenant_id=$1 AND item_id=$2', [company.tenantId, zeroItemId])
  expect(rows).toEqual([{ line_cogs: '0.000' }])
  expect(await readReport(report, days.zero)).toEqual(
    oneRow(report, { item: 'Zero-cost item', quantity: 2, revenue: 4, cogs: 0, profit: 4 }),
  )
})

it.each(reports)('EX2 AC2 %s filters branch grants and never pools the foreign SAR sale', async report => {
  const snapshot = async (session: CompanySession) => (await readReport(report, days.sale, days.sale, session)).rows
    .map(({ name, quantity, revenue }) => ({ name, quantity, revenue }))
  const name = report === 'margin-by-category' ? companyCategory : mainItemName
  expect(await snapshot(asReader(company, readerId))).toEqual([{ name, quantity: 4, revenue: 8 }])
  expect(await snapshot(asReader(company, emptyReaderId))).toEqual([])
  expect(await snapshot(asReader(company))).toEqual([{ name, quantity: 5, revenue: 19 }])
  expect(await snapshot(asReader(foreign))).toEqual([{ name, quantity: 2, revenue: 50 }])
})

const recognizedZero = { recognizedCost: 0, estimatedCost: 0, costAvailability: 'recognized' }
const legacyEstimate = { recognizedCost: 0, estimatedCost: 2.468, costAvailability: 'estimated' }
const recognizedNet = { recognizedCost: 2.5, estimatedCost: 0, costAvailability: 'recognized' }
const mixedAvailability = { recognizedCost: 0, estimatedCost: 2.468, costAvailability: 'mixed' }
const zeroLine = { item: 'Zero-cost item', quantity: 2, revenue: 4, cost: 0, profit: 4, availability: recognizedZero }
const legacyLine = { item: 'Legacy item', quantity: 2, revenue: 4, cost: 2.468, profit: 1.532, availability: legacyEstimate }
const netLine = { item: mainItemName, quantity: 2, revenue: 4, cost: 2.5, profit: 1.5, availability: recognizedNet }
const availabilityPeriods = [
  { label: 'classifies a measured zero as recognized', from: days.zero, to: days.zero, items: [zeroLine], total: zeroLine },
  { label: 'keeps the legacy fallback estimated', from: days.legacy, to: days.legacy, items: [legacyLine], total: legacyLine },
  { label: 'nets the signed return in recognized cost for the granted branch', from: days.sale, to: days.refund, items: [netLine], total: netLine },
  {
    label: 'classifies mixed rollups by line presence even when recognized cost sums to zero',
    from: days.legacy, to: days.zero, items: [legacyLine, zeroLine],
    total: { quantity: 4, revenue: 8, cost: 2.468, profit: 5.532, availability: mixedAvailability },
  },
]

describe('EX2-AVAIL', () => {
  beforeAll(async () => {
    const { rows } = await pg.query(`
      SELECT si.item_name, si.quantity::text, si.line_cogs::text, si.returned_cogs::text
      FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.tenant_id=si.tenant_id
      WHERE si.tenant_id=$1 AND s.branch_id=$2 AND si.item_id IN ($3,$4,$5)
      ORDER BY s.created_at`, [company.tenantId, company.branchId, originalItemId, legacyItemId, zeroItemId])
    expect(rows).toEqual([
      { item_name: mainItemName, quantity: '4.000', line_cogs: '5.000', returned_cogs: null },
      { item_name: mainItemName, quantity: '-2.000', line_cogs: null, returned_cogs: '2.500' },
      { item_name: 'Legacy item', quantity: '2.000', line_cogs: null, returned_cogs: null },
      { item_name: 'Zero-cost item', quantity: '2.000', line_cogs: '0.000', returned_cogs: null },
    ])
  })

  it.each(reports.flatMap(report => availabilityPeriods.map(period => ({ report, ...period }))))(
    '$report $label', async ({ report, from, to, items, total }) => {
      const isItemProfitability = report === 'item-profitability'
      const byCategory = report === 'margin-by-category'
      const path = isItemProfitability ? 'item-profitability' : 'margin-analysis'
      const query = new URLSearchParams({ fromDate: from, toDate: to, groupBy: byCategory ? 'category' : 'item' })
      jest.mocked(authWithCompany).mockResolvedValue(asReader(company, readerId))
      const request = new NextRequest(`http://localhost/api/reports/${path}?${query}`)
      const response = await (isItemProfitability ? itemProfitability : marginAnalysis)(request)
      const body: ItemBody | MarginBody = await response.json()
      console.info('EX2-AVAIL raw response', JSON.stringify({ report, from, to, status: response.status, body }))
      expect(response.status).toBe(200)

      const rows = Array.isArray(body) ? body : body.data
      const expectedRows = byCategory ? [{ ...total, item: companyCategory }] : items
      const nameKey = isItemProfitability ? 'itemName' : 'name'
      const quantityKey = isItemProfitability ? 'qtySold' : 'unitsSold'
      const profitKey = isItemProfitability ? 'totalProfit' : 'grossProfit'
      expect(Array.isArray(body)).toBe(isItemProfitability)
      expect(rows).toHaveLength(expectedRows.length)
      expect(rows).toEqual(expect.arrayContaining(expectedRows.map(row => expect.objectContaining({
        [nameKey]: row.item, [quantityKey]: row.quantity, totalRevenue: row.revenue,
        totalCost: row.cost, [profitKey]: row.profit,
      }))))
      if (!Array.isArray(body)) {
        expect(body.summary).toEqual(expect.objectContaining({
          totalRevenue: total.revenue, totalCost: total.cost, totalProfit: total.profit, itemCount: expectedRows.length,
        }))
      }

      expect({ rows, ...(!Array.isArray(body) && { summary: body.summary }) }).toEqual({
        rows: expect.arrayContaining(expectedRows.map(row => expect.objectContaining({
          [nameKey]: row.item, ...row.availability,
        }))),
        ...(!isItemProfitability && { summary: expect.objectContaining(total.availability) }),
      })
    },
  )
})
