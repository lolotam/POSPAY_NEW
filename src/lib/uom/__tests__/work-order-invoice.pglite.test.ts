/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  createUomTenant,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { accountingSettings, chartOfAccounts, fiscalYears } from '@/lib/db/schema'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => mockPool,
  getSharedPool: () => mockPool,
  closeSharedPool: async () => {},
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))
jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

import { POST as createWorkOrderRoute } from '@/app/api/work-orders/route'
import { POST as invoiceWorkOrderRoute } from '@/app/api/work-orders/[id]/invoice/route'

function requireResponse<T extends { status: number; json(): Promise<unknown> }>(
  response: T | undefined,
  label: string,
): T {
  if (response === undefined) {
    throw new Error(`${label} returned undefined response`)
  }
  return response
}

async function createWorkOrder(...args: Parameters<typeof createWorkOrderRoute>) {
  return requireResponse(await createWorkOrderRoute(...args), 'createWorkOrder')
}

async function invoiceWorkOrder(...args: Parameters<typeof invoiceWorkOrderRoute>) {
  return requireResponse(await invoiceWorkOrderRoute(...args), 'invoiceWorkOrder')
}

jest.setTimeout(300000)

interface LedgerAccounts {
  cogs: string
  stock: string
  wip: string
}

interface SaleItemRow {
  id: string
  item_id: string | null
  item_name: string
  quantity: string
  item_unit_id: string | null
  unit_code: string | null
  base_unit_code: string | null
  conversion_factor: string | null
  quantity_increment: string | null
  unit_version: number | null
  base_quantity: string | null
  unit_price: string
  total: string
  line_cogs: string | null
  returned_cogs: string | null
  serial_number_ids: string[] | null
}

interface BaseMappingRow {
  id: string
  unit_code: string
  conversion_factor: string
  quantity_increment: string
  version: number
}

function makeSession(tenant: UomTenantFixture): CompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.slug + '-owner@example.test',
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function seedLedger(tenant: UomTenantFixture): Promise<LedgerAccounts> {
  const accounts = {
    cash: randomUUID(),
    bank: randomUUID(),
    receivable: randomUUID(),
    income: randomUUID(),
    advanceReceived: randomUUID(),
    wip: randomUUID(),
    cogs: randomUUID(),
    stock: randomUUID(),
    tax: randomUUID(),
  }
  await withTenant(makeSession(tenant), async (tx) => {
    const fiscalYearId = randomUUID()
    await tx.insert(fiscalYears).values({
      id: fiscalYearId,
      tenantId: tenant.tenantId,
      name: 'FY 2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await tx.insert(chartOfAccounts).values([
      { id: accounts.cash, tenantId: tenant.tenantId, currency: 'KWD', name: 'Cash', accountNumber: '1010', rootType: 'asset', accountType: 'cash' },
      { id: accounts.bank, tenantId: tenant.tenantId, currency: 'KWD', name: 'Bank', accountNumber: '1020', rootType: 'asset', accountType: 'bank' },
      { id: accounts.receivable, tenantId: tenant.tenantId, currency: 'KWD', name: 'Receivable', accountNumber: '1200', rootType: 'asset', accountType: 'receivable' },
      { id: accounts.income, tenantId: tenant.tenantId, currency: 'KWD', name: 'Income', accountNumber: '4010', rootType: 'income', accountType: 'income_account' },
      { id: accounts.advanceReceived, tenantId: tenant.tenantId, currency: 'KWD', name: 'AdvanceReceived', accountNumber: '2100', rootType: 'liability', accountType: 'current_liability' },
      { id: accounts.wip, tenantId: tenant.tenantId, currency: 'KWD', name: 'Work In Progress', accountNumber: '1310', rootType: 'asset', accountType: 'current_asset' },
      { id: accounts.cogs, tenantId: tenant.tenantId, currency: 'KWD', name: 'COGS', accountNumber: '5010', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      { id: accounts.stock, tenantId: tenant.tenantId, currency: 'KWD', name: 'Stock', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
      { id: accounts.tax, tenantId: tenant.tenantId, currency: 'KWD', name: 'Tax', accountNumber: '2200', rootType: 'liability', accountType: 'tax' },
    ])
    await tx.insert(accountingSettings).values({
      tenantId: tenant.tenantId,
      defaultCashAccountId: accounts.cash,
      defaultBankAccountId: accounts.bank,
      defaultReceivableAccountId: accounts.receivable,
      defaultIncomeAccountId: accounts.income,
      defaultAdvanceReceivedAccountId: accounts.advanceReceived,
      defaultTaxAccountId: accounts.tax,
      defaultWipAccountId: accounts.wip,
      defaultCOGSAccountId: accounts.cogs,
      defaultStockAccountId: accounts.stock,
      currentFiscalYearId: fiscalYearId,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  })
  return { cogs: accounts.cogs, stock: accounts.stock, wip: accounts.wip }
}

async function seedWorkshopPrerequisites(
  pg: PGlite,
  tenant: UomTenantFixture,
  seq: number,
): Promise<{ vehicleId: string; serviceTypeId: string }> {
  const vehicle = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, `WO-${seq}`],
  )
  const serviceType = await pg.query<{ id: string }>(
    `INSERT INTO service_types (tenant_id, name, default_hours, default_rate)
     VALUES ($1, 'Diagnostics', '1.00', '4.500') RETURNING id`,
    [tenant.tenantId],
  )
  const posProfile = await pg.query<{ id: string }>(
    `INSERT INTO pos_profiles (tenant_id, branch_id, name, code, warehouse_id)
     VALUES ($1, $2, 'Main POS', $3, $4) RETURNING id`,
    [tenant.tenantId, tenant.branchId, `POS-${seq}`, tenant.warehouseId],
  )
  await pg.query(
    `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default)
     VALUES ($1, $2, $3, true)`,
    [tenant.tenantId, posProfile.rows[0].id, tenant.userId],
  )
  await pg.query(
    `INSERT INTO pos_opening_entries (tenant_id, branch_id, entry_number, pos_profile_id, user_id, warehouse_id, status, opening_time)
     VALUES ($1, $2, $3, $4, $5, $6, 'open', '2026-12-01T08:00:00Z')`,
    [tenant.tenantId, tenant.branchId, `OPEN-${seq}`, posProfile.rows[0].id, tenant.userId, tenant.warehouseId],
  )
  return {
    vehicleId: vehicle.rows[0].id,
    serviceTypeId: serviceType.rows[0].id,
  }
}

async function seedDirectItemWithBase(
  pg: PGlite,
  tenantId: string,
  input: {
    name: string
    sku: string
    sellingPrice: string
    costPrice: string
    trackStock: boolean
    requiresWholeQuantity: boolean
  },
): Promise<{ itemId: string; base: BaseMappingRow }> {
  const inserted = await pg.query<{ id: string }>(
    `INSERT INTO items (
       tenant_id, name, sku, unit, selling_price, cost_price,
       track_stock, requires_whole_quantity, track_serial_numbers, is_weighable, is_active
     ) VALUES ($1, $2, $3, 'pcs', $4, $5, $6, $7, false, false, true)
     RETURNING id`,
    [
      tenantId,
      input.name,
      input.sku,
      input.sellingPrice,
      input.costPrice,
      input.trackStock,
      input.requiresWholeQuantity,
    ],
  )
  const itemId = inserted.rows[0].id
  const mapping = await pg.query<BaseMappingRow>(
    `SELECT m.id, u.code AS unit_code,
            m.conversion_factor::text AS conversion_factor,
            m.quantity_increment::text AS quantity_increment,
            m.version
     FROM item_units m
     JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
     WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base AND m.is_active`,
    [tenantId, itemId],
  )
  if (mapping.rows.length !== 1) {
    throw new Error(`Expected exactly one active base mapping for item ${itemId}, found ${mapping.rows.length}`)
  }
  return { itemId, base: mapping.rows[0] }
}

describe('work-order invoice factor-one snapshot and historical COGS (T071)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let ledgerA: LedgerAccounts
  let vehicleIdA: string
  let serviceTypeIdA: string
  let caseSeq = 0

  async function stockOf(tenantId: string, warehouseId: string, itemId: string) {
    const res = await pg.query<{ current: string; reserved: string }>(
      `SELECT current_stock::text AS current, reserved_stock::text AS reserved
       FROM warehouse_stock
       WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [tenantId, warehouseId, itemId],
    )
    return res.rows[0] ?? null
  }

  async function saleItemsOf(saleId: string): Promise<SaleItemRow[]> {
    const res = await pg.query<SaleItemRow>(
      `SELECT id, item_id, item_name, quantity::text AS quantity,
              item_unit_id, unit_code, base_unit_code,
              conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment,
              unit_version,
              base_quantity::text AS base_quantity,
              unit_price::text AS unit_price,
              total::text AS total,
              line_cogs::text AS line_cogs,
              returned_cogs::text AS returned_cogs,
              serial_number_ids
       FROM sale_items
       WHERE tenant_id = $1 AND sale_id = $2
       ORDER BY item_name`,
      [a.tenantId, saleId],
    )
    return res.rows
  }

  async function movementsOf(tenantId: string) {
    const res = await pg.query<{
      item_id: string
      warehouse_id: string
      branch_id: string
      type: string
      quantity: string
      reference_type: string | null
      reference_id: string | null
    }>(
      `SELECT item_id, warehouse_id, branch_id, type, quantity::text AS quantity,
              reference_type, reference_id
       FROM stock_movements
       WHERE tenant_id = $1
       ORDER BY id`,
      [tenantId],
    )
    return res.rows
  }

  async function voucherTotals(voucherType: string, voucherId: string, accountId: string) {
    const res = await pg.query<{ debit: string; credit: string }>(
      `SELECT COALESCE(SUM(debit), 0)::numeric(14,3)::text AS debit,
              COALESCE(SUM(credit), 0)::numeric(14,3)::text AS credit
       FROM gl_entries
       WHERE tenant_id = $1 AND voucher_type = $2 AND voucher_id = $3 AND account_id = $4`,
      [a.tenantId, voucherType, voucherId, accountId],
    )
    return res.rows[0]
  }

  async function expectNoHeldSales() {
    expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(0)
    expect(await tableCount(pg, 'held_sales', b.tenantId)).toBe(0)
  }

  async function createOrderForA(body: {
    services?: Array<{ serviceTypeId?: string; description?: string; hours: number; rate: number }>
    parts: Array<{ itemId: string; quantity: number; unitPrice: string; discount?: string }>
  }): Promise<string> {
    mockSession = makeSession(a)
    const res = await createWorkOrder(
      jsonRequest('http://localhost/api/work-orders', {
        customerId: a.customerId,
        vehicleId: vehicleIdA,
        warehouseId: a.warehouseId,
        odometerIn: 15000,
        services: body.services ?? [],
        parts: body.parts.map((part) => ({ ...part, discount: part.discount ?? '0' })),
      }),
    )
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id?: unknown }
    expect(typeof created.id).toBe('string')
    return created.id as string
  }

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    a = await createUomTenant(pg, 'uom-wo-inv-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-wo-inv-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '10.000', '0.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '10.000', '0.000')
    ledgerA = await seedLedger(a)
    await seedLedger(b)
    const prereqA = await seedWorkshopPrerequisites(pg, a, caseSeq * 2 - 1)
    await seedWorkshopPrerequisites(pg, b, caseSeq * 2)
    vehicleIdA = prereqA.vehicleId
    serviceTypeIdA = prereqA.serviceTypeId
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 T071 invoices a tracked factor-one stock part with base identity, snapshot, historical line_cogs, unit stock movement, GL and tenant isolation', async () => {
    expect(wA.baseMappingId).toBeTruthy()
    expect(wA.cartonMappingId).toBeTruthy()
    expect(wA.baseMappingId).not.toBe(wA.cartonMappingId)
    await expectNoHeldSales()

    const workOrderId = await createOrderForA({
      parts: [{ itemId: wA.itemId, quantity: 3, unitPrice: '0.350' }],
    })

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1.05,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    const invoiceBody = (await invoiceRes.json()) as { id?: unknown }
    const saleId = typeof invoiceBody.id === 'string' ? invoiceBody.id : null

    const woRow = (
      await pg.query<{ status: string; sale_id: string | null }>(
        'SELECT status, sale_id FROM work_orders WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, workOrderId],
      )
    ).rows[0]
    const saleRow = saleId
      ? (
          await pg.query<{
            work_order_id: string | null
            branch_id: string
            warehouse_id: string | null
            subtotal: string
            tax_amount: string
            total: string
            paid_amount: string
            status: string
          }>(
            `SELECT work_order_id, branch_id, warehouse_id,
                    subtotal::text AS subtotal, tax_amount::text AS tax_amount,
                    total::text AS total, paid_amount::text AS paid_amount, status
             FROM sales WHERE tenant_id = $1 AND id = $2`,
            [a.tenantId, saleId],
          )
        ).rows[0]
      : null
    const lines = saleId ? await saleItemsOf(saleId) : []
    const visibleToB = await asAppUser(pg, b.tenantId, async () => ({
      workOrders: (await pg.query('SELECT id FROM work_orders WHERE id = $1', [workOrderId])).rows,
      sales: saleId ? (await pg.query('SELECT id FROM sales WHERE id = $1', [saleId])).rows : [],
      saleItems: saleId ? (await pg.query('SELECT id FROM sale_items WHERE sale_id = $1', [saleId])).rows : [],
      movements: (await pg.query('SELECT id FROM stock_movements WHERE reference_id = $1', [workOrderId])).rows,
    }))

    expect({
      status: invoiceRes.status,
      hasSaleId: saleId !== null,
      workOrder: woRow,
      sale: saleRow,
      lineCount: lines.length,
      partLine: lines[0]
        ? {
            item_id: lines[0].item_id,
            item_name: lines[0].item_name,
            quantity: lines[0].quantity,
            item_unit_id: lines[0].item_unit_id,
            unit_code: lines[0].unit_code,
            base_unit_code: lines[0].base_unit_code,
            conversion_factor: lines[0].conversion_factor,
            quantity_increment: lines[0].quantity_increment,
            unit_version: lines[0].unit_version,
            base_quantity: lines[0].base_quantity,
            unit_price: lines[0].unit_price,
            total: lines[0].total,
            line_cogs: lines[0].line_cogs,
            returned_cogs: lines[0].returned_cogs,
          }
        : null,
      stockA: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
      movementsA: await movementsOf(a.tenantId),
      saleCogsGl: saleId ? await voucherTotals('sale', saleId, ledgerA.cogs) : null,
      saleStockGl: saleId ? await voucherTotals('sale', saleId, ledgerA.stock) : null,
      woCogsGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.cogs),
      woWipGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.wip),
      stockB: await stockOf(b.tenantId, b.warehouseId, wB.itemId),
      visibleToB,
    }).toEqual({
      status: 200,
      hasSaleId: true,
      workOrder: { status: 'invoiced', sale_id: saleId },
      sale: {
        work_order_id: workOrderId,
        branch_id: a.branchId,
        warehouse_id: a.warehouseId,
        subtotal: '1.050',
        tax_amount: '0.000',
        total: '1.050',
        paid_amount: '1.050',
        status: 'completed',
      },
      lineCount: 1,
      partLine: {
        item_id: wA.itemId,
        item_name: 'Fixture W',
        quantity: '3.000',
        item_unit_id: wA.baseMappingId,
        unit_code: 'pcs',
        base_unit_code: 'pcs',
        conversion_factor: '1.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        base_quantity: '3.000',
        unit_price: '0.350',
        total: '1.050',
        line_cogs: '0.750',
        returned_cogs: null,
      },
      stockA: { current: '7.000', reserved: '0.000' },
      movementsA: [
        {
          item_id: wA.itemId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
          type: 'out',
          quantity: '3.000',
          reference_type: 'work_order',
          reference_id: workOrderId,
        },
      ],
      saleCogsGl: { debit: '0.750', credit: '0.000' },
      saleStockGl: { debit: '0.000', credit: '0.750' },
      woCogsGl: { debit: '0.750', credit: '0.000' },
      woWipGl: { debit: '0.000', credit: '0.750' },
      stockB: { current: '10.000', reserved: '0.000' },
      visibleToB: { workOrders: [], sales: [], saleItems: [], movements: [] },
    })

    await expectNoHeldSales()
  })

  it('T071 plan 1.6 freezes historical cost at issuance and keeps snapshot, line_cogs and GL immutable after price and mapping changes', async () => {
    const workOrderId = await createOrderForA({
      parts: [{ itemId: wA.itemId, quantity: 3, unitPrice: '0.350' }],
    })

    // Revalue the item before issuance: the invoice must freeze the cost active at issue.
    await pg.query(
      `UPDATE items SET cost_price = '0.400' WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, wA.itemId],
    )

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1.05,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    expect(invoiceRes.status).toBe(200)
    const { id: saleId } = (await invoiceRes.json()) as { id: string }

    const [issuedLine] = await saleItemsOf(saleId)
    expect(issuedLine?.line_cogs).toBe('1.200')
    expect(issuedLine?.unit_price).toBe('0.350')

    // Mutate item prices and unit mappings after issuance.
    await pg.query(
      `UPDATE items SET cost_price = '1.900', selling_price = '4.200' WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, wA.itemId],
    )
    await pg.query(
      `UPDATE item_units SET version = 2 WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, wA.baseMappingId],
    )
    await pg.query(
      `UPDATE item_units SET conversion_factor = 20, version = 2 WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, wA.cartonMappingId],
    )

    // Database immutability guard must refuse rewriting accepted cost or commercial price.
    await expect(
      asAppUser(pg, a.tenantId, () =>
        pg.query(
          'UPDATE sale_items SET line_cogs = $1 WHERE tenant_id = $2 AND id = $3',
          ['5.700', a.tenantId, issuedLine.id],
        ),
      ),
    ).rejects.toThrow()
    await expect(
      asAppUser(pg, a.tenantId, () =>
        pg.query(
          'UPDATE sale_items SET unit_price = $1 WHERE tenant_id = $2 AND id = $3',
          ['4.200', a.tenantId, issuedLine.id],
        ),
      ),
    ).rejects.toThrow()

    const [reloadedLine] = await saleItemsOf(saleId)
    expect({
      line: {
        item_unit_id: reloadedLine.item_unit_id,
        unit_code: reloadedLine.unit_code,
        base_unit_code: reloadedLine.base_unit_code,
        conversion_factor: reloadedLine.conversion_factor,
        quantity_increment: reloadedLine.quantity_increment,
        unit_version: reloadedLine.unit_version,
        quantity: reloadedLine.quantity,
        base_quantity: reloadedLine.base_quantity,
        unit_price: reloadedLine.unit_price,
        total: reloadedLine.total,
        line_cogs: reloadedLine.line_cogs,
        returned_cogs: reloadedLine.returned_cogs,
      },
      movementsA: await movementsOf(a.tenantId),
      saleCogsGl: await voucherTotals('sale', saleId, ledgerA.cogs),
      saleStockGl: await voucherTotals('sale', saleId, ledgerA.stock),
      woCogsGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.cogs),
      woWipGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.wip),
    }).toEqual({
      line: {
        item_unit_id: wA.baseMappingId,
        unit_code: 'pcs',
        base_unit_code: 'pcs',
        conversion_factor: '1.000000000',
        quantity_increment: '1.0000',
        unit_version: 1,
        quantity: '3.000',
        base_quantity: '3.000',
        unit_price: '0.350',
        total: '1.050',
        line_cogs: '1.200',
        returned_cogs: null,
      },
      movementsA: [
        {
          item_id: wA.itemId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
          type: 'out',
          quantity: '3.000',
          reference_type: 'work_order',
          reference_id: workOrderId,
        },
      ],
      saleCogsGl: { debit: '1.200', credit: '0.000' },
      saleStockGl: { debit: '0.000', credit: '1.200' },
      woCogsGl: { debit: '1.200', credit: '0.000' },
      woWipGl: { debit: '0.000', credit: '1.200' },
    })

    await expectNoHeldSales()
  })

  it('T071 plan 1.6 freezes explicit zero line_cogs (not null) for a zero-cost tracked factor-one part', async () => {
    const zeroItem = await seedDirectItemWithBase(pg, a.tenantId, {
      name: 'Zero Cost Washer',
      sku: 'WASH-ZERO',
      sellingPrice: '0.500',
      costPrice: '0.000',
      trackStock: true,
      requiresWholeQuantity: true,
    })
    await setStock(pg, a.tenantId, a.warehouseId, zeroItem.itemId, '5.000', '0.000')

    const workOrderId = await createOrderForA({
      parts: [{ itemId: zeroItem.itemId, quantity: 2, unitPrice: '0.500' }],
    })

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    expect(invoiceRes.status).toBe(200)
    const { id: saleId } = (await invoiceRes.json()) as { id: string }

    // Raise item cost after issuance to verify frozen zero never turns into a later cost.
    await pg.query(
      `UPDATE items SET cost_price = '3.000' WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, zeroItem.itemId],
    )

    const [line] = await saleItemsOf(saleId)
    expect({
      line: {
        item_id: line.item_id,
        item_unit_id: line.item_unit_id,
        unit_code: line.unit_code,
        base_unit_code: line.base_unit_code,
        conversion_factor: line.conversion_factor,
        quantity_increment: line.quantity_increment,
        unit_version: line.unit_version,
        quantity: line.quantity,
        base_quantity: line.base_quantity,
        unit_price: line.unit_price,
        total: line.total,
        line_cogs: line.line_cogs,
        returned_cogs: line.returned_cogs,
      },
      stock: await stockOf(a.tenantId, a.warehouseId, zeroItem.itemId),
      movements: await movementsOf(a.tenantId),
      saleCogsGl: await voucherTotals('sale', saleId, ledgerA.cogs),
      saleStockGl: await voucherTotals('sale', saleId, ledgerA.stock),
      woCogsGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.cogs),
      woWipGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.wip),
    }).toEqual({
      line: {
        item_id: zeroItem.itemId,
        item_unit_id: zeroItem.base.id,
        unit_code: zeroItem.base.unit_code,
        base_unit_code: zeroItem.base.unit_code,
        conversion_factor: '1.000000000',
        quantity_increment: zeroItem.base.quantity_increment,
        unit_version: zeroItem.base.version,
        quantity: '2.000',
        base_quantity: '2.000',
        unit_price: '0.500',
        total: '1.000',
        line_cogs: '0.000',
        returned_cogs: null,
      },
      stock: { current: '3.000', reserved: '0.000' },
      movements: [
        {
          item_id: zeroItem.itemId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
          type: 'out',
          quantity: '2.000',
          reference_type: 'work_order',
          reference_id: workOrderId,
        },
      ],
      saleCogsGl: { debit: '0.000', credit: '0.000' },
      saleStockGl: { debit: '0.000', credit: '0.000' },
      woCogsGl: { debit: '0.000', credit: '0.000' },
      woWipGl: { debit: '0.000', credit: '0.000' },
    })

    await expectNoHeldSales()
  })

  it('T071 preserves ordinary labor and non-inventory part handling alongside a tracked factor-one stock part', async () => {
    const nonInv = await seedDirectItemWithBase(pg, a.tenantId, {
      name: 'Workshop Fee',
      sku: 'FEE-NONINV',
      sellingPrice: '5.000',
      costPrice: '0.000',
      trackStock: false,
      requiresWholeQuantity: false,
    })

    const workOrderId = await createOrderForA({
      services: [{ serviceTypeId: serviceTypeIdA, hours: 2, rate: 4.5 }],
      parts: [
        { itemId: wA.itemId, quantity: 3, unitPrice: '0.350' },
        { itemId: nonInv.itemId, quantity: 2, unitPrice: '5.000' },
      ],
    })

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 20.05,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    expect(invoiceRes.status).toBe(200)
    const { id: saleId } = (await invoiceRes.json()) as { id: string }

    const saleRow = (
      await pg.query<{ total: string; paid_amount: string; status: string }>(
        'SELECT total::text AS total, paid_amount::text AS paid_amount, status FROM sales WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, saleId],
      )
    ).rows[0]
    expect(saleRow).toEqual({ total: '20.050', paid_amount: '20.050', status: 'completed' })

    const lines = await saleItemsOf(saleId)
    expect(lines).toHaveLength(3)
    const [trackedLine, laborLine, nonInvLine] = lines

    // Tracked stock part carries full factor-one base snapshot and frozen cost.
    expect({
      item_id: trackedLine.item_id,
      item_name: trackedLine.item_name,
      quantity: trackedLine.quantity,
      item_unit_id: trackedLine.item_unit_id,
      unit_code: trackedLine.unit_code,
      base_unit_code: trackedLine.base_unit_code,
      conversion_factor: trackedLine.conversion_factor,
      quantity_increment: trackedLine.quantity_increment,
      unit_version: trackedLine.unit_version,
      base_quantity: trackedLine.base_quantity,
      unit_price: trackedLine.unit_price,
      total: trackedLine.total,
      line_cogs: trackedLine.line_cogs,
      returned_cogs: trackedLine.returned_cogs,
    }).toEqual({
      item_id: wA.itemId,
      item_name: 'Fixture W',
      quantity: '3.000',
      item_unit_id: wA.baseMappingId,
      unit_code: 'pcs',
      base_unit_code: 'pcs',
      conversion_factor: '1.000000000',
      quantity_increment: '1.0000',
      unit_version: 1,
      base_quantity: '3.000',
      unit_price: '0.350',
      total: '1.050',
      line_cogs: '0.750',
      returned_cogs: null,
    })

    // Ordinary labor line carries no item, no UOM snapshot and no COGS.
    expect({
      item_id: laborLine.item_id,
      item_name: laborLine.item_name,
      quantity: laborLine.quantity,
      item_unit_id: laborLine.item_unit_id,
      unit_code: laborLine.unit_code,
      base_unit_code: laborLine.base_unit_code,
      conversion_factor: laborLine.conversion_factor,
      quantity_increment: laborLine.quantity_increment,
      unit_version: laborLine.unit_version,
      base_quantity: laborLine.base_quantity,
      unit_price: laborLine.unit_price,
      total: laborLine.total,
      line_cogs: laborLine.line_cogs,
      returned_cogs: laborLine.returned_cogs,
      serial_number_ids: laborLine.serial_number_ids,
    }).toEqual({
      item_id: null,
      item_name: 'Labor: Diagnostics',
      quantity: '2.000',
      item_unit_id: null,
      unit_code: null,
      base_unit_code: null,
      conversion_factor: null,
      quantity_increment: null,
      unit_version: null,
      base_quantity: null,
      unit_price: '4.500',
      total: '9.000',
      line_cogs: null,
      returned_cogs: null,
      serial_number_ids: null,
    })

    // Non-inventory part keeps its line amounts with zero stock effect; plan §1.5/§1.6 leaves
    // either unsnapshotted (all null) or complete factor-one snapshot with explicit 0.000 cost.
    expect({
      item_id: nonInvLine.item_id,
      item_name: nonInvLine.item_name,
      quantity: nonInvLine.quantity,
      unit_price: nonInvLine.unit_price,
      total: nonInvLine.total,
      returned_cogs: nonInvLine.returned_cogs,
      serial_number_ids: nonInvLine.serial_number_ids,
    }).toEqual({
      item_id: nonInv.itemId,
      item_name: 'Workshop Fee',
      quantity: '2.000',
      unit_price: '5.000',
      total: '10.000',
      returned_cogs: null,
      serial_number_ids: null,
    })
    if (nonInvLine.item_unit_id === null) {
      expect({
        unit_code: nonInvLine.unit_code,
        base_unit_code: nonInvLine.base_unit_code,
        conversion_factor: nonInvLine.conversion_factor,
        quantity_increment: nonInvLine.quantity_increment,
        unit_version: nonInvLine.unit_version,
        base_quantity: nonInvLine.base_quantity,
        line_cogs: nonInvLine.line_cogs,
      }).toEqual({
        unit_code: null,
        base_unit_code: null,
        conversion_factor: null,
        quantity_increment: null,
        unit_version: null,
        base_quantity: null,
        line_cogs: null,
      })
    } else {
      expect({
        item_unit_id: nonInvLine.item_unit_id,
        unit_code: nonInvLine.unit_code,
        base_unit_code: nonInvLine.base_unit_code,
        conversion_factor: nonInvLine.conversion_factor,
        quantity_increment: nonInvLine.quantity_increment,
        unit_version: nonInvLine.unit_version,
        base_quantity: nonInvLine.base_quantity,
        line_cogs: nonInvLine.line_cogs,
      }).toEqual({
        item_unit_id: nonInv.base.id,
        unit_code: nonInv.base.unit_code,
        base_unit_code: nonInv.base.unit_code,
        conversion_factor: '1.000000000',
        quantity_increment: nonInv.base.quantity_increment,
        unit_version: nonInv.base.version,
        base_quantity: '2.000',
        line_cogs: '0.000',
      })
    }

    expect({
      trackedStock: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
      nonInvStock: await stockOf(a.tenantId, a.warehouseId, nonInv.itemId),
      movements: await movementsOf(a.tenantId),
      saleCogsGl: await voucherTotals('sale', saleId, ledgerA.cogs),
      saleStockGl: await voucherTotals('sale', saleId, ledgerA.stock),
      woCogsGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.cogs),
      woWipGl: await voucherTotals('work_order_invoice', workOrderId, ledgerA.wip),
    }).toEqual({
      trackedStock: { current: '7.000', reserved: '0.000' },
      nonInvStock: null,
      movements: [
        {
          item_id: wA.itemId,
          warehouse_id: a.warehouseId,
          branch_id: a.branchId,
          type: 'out',
          quantity: '3.000',
          reference_type: 'work_order',
          reference_id: workOrderId,
        },
      ],
      saleCogsGl: { debit: '0.750', credit: '0.000' },
      saleStockGl: { debit: '0.000', credit: '0.750' },
      woCogsGl: { debit: '0.750', credit: '0.000' },
      woWipGl: { debit: '0.000', credit: '0.750' },
    })

    await expectNoHeldSales()
  })

  it('T071 refuses invoicing when tracked factor-one part stock is short without held sales or partial writes', async () => {
    const workOrderId = await createOrderForA({
      parts: [{ itemId: wA.itemId, quantity: 3, unitPrice: '0.350' }],
    })
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '2.000', '0.000')

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1.05,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    const body = (await invoiceRes.json()) as { error?: unknown }
    const woRow = (
      await pg.query<{ status: string; sale_id: string | null }>(
        'SELECT status, sale_id FROM work_orders WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, workOrderId],
      )
    ).rows[0]
    const invCounter = (
      await pg.query<{ last_value: string }>(
        "SELECT last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 AND series = 'INV'",
        [a.tenantId],
      )
    ).rows[0]

    expect({
      status: invoiceRes.status,
      hasInsufficientError: typeof body.error === 'string' && /insufficient stock/i.test(body.error),
      workOrder: woRow,
      invCounter: invCounter?.last_value ?? null,
      sales: await tableCount(pg, 'sales', a.tenantId),
      saleItems: await tableCount(pg, 'sale_items', a.tenantId),
      payments: await tableCount(pg, 'payments', a.tenantId),
      movements: await tableCount(pg, 'stock_movements', a.tenantId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
      stock: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
    }).toEqual({
      status: 400,
      hasInsufficientError: true,
      workOrder: { status: 'draft', sale_id: null },
      invCounter: null,
      sales: 0,
      saleItems: 0,
      payments: 0,
      movements: 0,
      glEntries: 0,
      stock: { current: '2.000', reserved: '0.000' },
    })

    await expectNoHeldSales()
  })

  it('US5 Constitution I refuses tenant B from invoicing tenant A work order without cross-tenant effects', async () => {
    const workOrderId = await createOrderForA({
      parts: [{ itemId: wA.itemId, quantity: 3, unitPrice: '0.350' }],
    })

    mockSession = makeSession(b)
    const refused = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1.05,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    const body = (await refused.json()) as { reason?: unknown }
    const woRow = (
      await pg.query<{ status: string; sale_id: string | null }>(
        'SELECT status, sale_id FROM work_orders WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, workOrderId],
      )
    ).rows[0]

    expect({
      status: refused.status,
      reason: body.reason,
      workOrderA: woRow,
      salesA: await tableCount(pg, 'sales', a.tenantId),
      salesB: await tableCount(pg, 'sales', b.tenantId),
      movementsA: await tableCount(pg, 'stock_movements', a.tenantId),
      movementsB: await tableCount(pg, 'stock_movements', b.tenantId),
      glA: await tableCount(pg, 'gl_entries', a.tenantId),
      glB: await tableCount(pg, 'gl_entries', b.tenantId),
      stockA: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
      stockB: await stockOf(b.tenantId, b.warehouseId, wB.itemId),
    }).toEqual({
      status: 404,
      reason: 'ROW_NOT_FOUND',
      workOrderA: { status: 'draft', sale_id: null },
      salesA: 0,
      salesB: 0,
      movementsA: 0,
      movementsB: 0,
      glA: 0,
      glB: 0,
      stockA: { current: '10.000', reserved: '0.000' },
      stockB: { current: '10.000', reserved: '0.000' },
    })

    await expectNoHeldSales()
  })

  it('audit HIGH #5 refuses invoicing when reserved_stock and duplicate part lines for the same tracked item exceed available stock', async () => {
    const workOrderId = await createOrderForA({
      parts: [
        { itemId: wA.itemId, quantity: 3, unitPrice: '0.350' },
        { itemId: wA.itemId, quantity: 2, unitPrice: '0.350' },
      ],
    })
    const partRows = (
      await pg.query<{ quantity: string }>(
        'SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2 ORDER BY quantity DESC',
        [a.tenantId, workOrderId],
      )
    ).rows
    expect(partRows).toEqual([{ quantity: '3.000' }, { quantity: '2.000' }])

    // 10 physical - 6 reserved = 4 available: each line fits alone (3 <= 4, 2 <= 4)
    // while their combined demand (5) exceeds available.
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '10.000', '6.000')

    mockSession = makeSession(a)
    const invoiceRes = await invoiceWorkOrder(
      jsonRequest(`http://localhost/api/work-orders/${workOrderId}/invoice`, {
        paymentMethod: 'cash',
        paidAmount: 1.75,
      }),
      { params: Promise.resolve({ id: workOrderId }) },
    )
    const body = (await invoiceRes.json()) as { error?: unknown; insufficientStockParts?: unknown }
    const woRow = (
      await pg.query<{ status: string; sale_id: string | null }>(
        'SELECT status, sale_id FROM work_orders WHERE tenant_id = $1 AND id = $2',
        [a.tenantId, workOrderId],
      )
    ).rows[0]
    const invCounter = (
      await pg.query<{ last_value: string }>(
        "SELECT last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 AND series = 'INV'",
        [a.tenantId],
      )
    ).rows[0]

    expect({
      status: invoiceRes.status,
      hasInsufficientError: typeof body.error === 'string' && /insufficient stock/i.test(body.error),
      reportsAggregatedDemand: typeof body.error === 'string' && /need:\s*5,\s*available:\s*4\.00/.test(body.error),
      hasInsufficientParts: Array.isArray(body.insufficientStockParts) && body.insufficientStockParts.length > 0,
      workOrder: woRow,
      invCounter: invCounter?.last_value ?? null,
      sales: await tableCount(pg, 'sales', a.tenantId),
      saleItems: await tableCount(pg, 'sale_items', a.tenantId),
      payments: await tableCount(pg, 'payments', a.tenantId),
      movements: await tableCount(pg, 'stock_movements', a.tenantId),
      glEntries: await tableCount(pg, 'gl_entries', a.tenantId),
      stock: await stockOf(a.tenantId, a.warehouseId, wA.itemId),
    }).toEqual({
      status: 400,
      hasInsufficientError: true,
      reportsAggregatedDemand: true,
      hasInsufficientParts: true,
      workOrder: { status: 'draft', sale_id: null },
      invCounter: null,
      sales: 0,
      saleItems: 0,
      payments: 0,
      movements: 0,
      glEntries: 0,
      stock: { current: '10.000', reserved: '6.000' },
    })

    await expectNoHeldSales()
  })
})
