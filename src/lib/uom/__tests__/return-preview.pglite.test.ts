/** @jest-environment node */
/**
 * T103 backend preview test suite scope note:
 * Verifies preview invariants, allocator parity, read-only snapshot integrity,
 * cross-branch cap visibility, and competing-return invalidation against the
 * read-only preview routes. End-to-end posting parity against T105/T109 runs
 * once T105-T110 integrate src/lib/uom/returns.ts.
 */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createUomTenant,
  seedReferenceFixture,
  setStock,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { allocate, basis } from '@/lib/uom/cost'
import { allocateLineReturnComponents, type ReturnComponentAmounts } from '@/lib/uom/returns'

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
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as postSaleReturnPreview } from '@/app/api/sales/[id]/return-preview/route'
import { POST as postPurchaseReturnPreview } from '@/app/api/purchases/[id]/return-preview/route'

jest.setTimeout(300000)

interface TenantSnapshot {
  sales: Record<string, unknown>[]
  saleItems: Record<string, unknown>[]
  purchases: Record<string, unknown>[]
  purchaseItems: Record<string, unknown>[]
  stockMovements: Record<string, unknown>[]
  paymentLedger: Record<string, unknown>[]
  documentCounters: Record<string, unknown>[]
  payments: Record<string, unknown>[]
  refunds: Record<string, unknown>[]
  warehouseStock: Record<string, unknown>[]
  paymentAllocations: Record<string, unknown>[]
  purchaseReceiptItems: Record<string, unknown>[]
}

interface SaleSeedOptions {
  branchId: string
  warehouseId: string
  invoiceNo: string
  item: ReferenceFixture
  unitId: string | null
  unitCode: string | null
  baseUnitCode?: string | null
  conversionFactor: string | null
  quantityIncrement?: string | null
  quantity: string
  baseQuantity: string | null
  unitPrice: string
  total: string
  subtotal?: string
  discountAmount?: string
  taxAmount?: string
  paidAmount?: string
  paymentMethod?: 'cash' | 'card' | 'bank_transfer' | 'credit' | 'gift_card' | 'online' | 'knet' | null
  lineTotal?: string
  lineDiscount?: string
  lineTaxAmount?: string
  lineTaxRate?: string
  lineTaxBreakdown?: unknown[] | null
  lineCogs: string | null
  tenders?: Array<{ method: 'cash' | 'card' | 'knet' | 'credit'; amount: string; sortOrder: number }>
  unitVersion?: number | null
}

interface PurchaseSeedOptions {
  branchId: string
  warehouseId: string | null
  purchaseNo: string
  item: ReferenceFixture
  unitId: string
  unitCode: string
  conversionFactor: string
  quantity: string
  baseQuantity: string
  unitPrice: string
  total: string
  subtotal?: string
  taxAmount?: string
  lineTotal?: string
  lineTaxAmount?: string
  lineTaxRate?: string
  lineTaxBreakdown?: unknown[] | null
  allocatedComponents?: ReturnType<typeof basis> | null
  purchaseOrderItemId?: string | null
  receiptItemId?: string | null
  stockPosted?: boolean | null
  unitVersion?: number
}

const SALE_ITEMS_COGS_CHECK_DDL =
  `ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_cogs" CHECK ((line_cogs IS NULL OR (line_cogs >= 0 AND line_cogs < 'Infinity'::numeric)) AND (returned_cogs IS NULL OR (returned_cogs >= 0 AND returned_cogs < 'Infinity'::numeric)) AND NOT (line_cogs IS NOT NULL AND returned_cogs IS NOT NULL) AND (item_unit_id IS NULL OR (CASE WHEN original_sale_item_id IS NULL THEN line_cogs IS NOT NULL AND returned_cogs IS NULL ELSE line_cogs IS NULL AND returned_cogs IS NOT NULL END)))`

function zeroComponents(overrides: Partial<ReturnComponentAmounts> = {}): ReturnComponentAmounts {
  return {
    gross: BigInt(0),
    discount: BigInt(0),
    tax: BigInt(0),
    exclusiveTax: BigInt(0),
    invoiceDiscount: BigInt(0),
    cost: BigInt(0),
    loyalty: BigInt(0),
    ...overrides,
  }
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>
}

describe('US4 FR-050/FR-051/FR-052 return-preview routes (T103 backend)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let branchB2Id: string
  let warehouseB2Id: string
  let wdA: ReferenceFixture
  let wdB: ReferenceFixture
  let legacyItemA: ReferenceFixture
  let otherItemA: ReferenceFixture
  let purchaseOnlyUnitId: string
  let inactiveAltUnitId: string
  let restrictedSalesUserId: string
  let restrictedBuyerUserId: string
  let noPermCashierId: string
  let docSeq = 0

  function nextNo(prefix: string): string {
    docSeq += 1
    return `${prefix}-${String(docSeq).padStart(4, '0')}`
  }

  // DB-backed scoped users must NOT receive a pre-set request scope so
  // withTenantTransaction loads user_scopes directly from PGlite.
  function loginAs(options: {
    tenant: UomTenantFixture
    userId?: string
    role?: CompanySession['user']['role']
    isOwner?: boolean
  } | null) {
    if (!options) {
      mockSession = null
      return
    }
    const role = options.role ?? 'owner'
    mockSession = {
      user: {
        id: options.userId ?? options.tenant.userId,
        accountId: null,
        email: `${options.tenant.slug}-${role}@example.test`,
        name: role,
        role,
        tenantId: options.tenant.tenantId,
        tenantSlug: options.tenant.slug,
        tenantName: options.tenant.slug,
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: options.isOwner ?? role === 'owner',
        mode: 'company',
      },
    }
  }

  async function withRlsScope<T>(
    tenantId: string,
    branchIds: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const state = await pg.query<{ current_user: string; tenant_id: string; branch_ids: string }>(
      "SELECT current_user, COALESCE(current_setting('app.tenant_id', true), '') AS tenant_id, COALESCE(current_setting('app.branch_ids', true), '') AS branch_ids",
    )
    const previous = state.rows[0]
    const alreadyAppUser = previous?.current_user === 'app_user'
    if (!alreadyAppUser) await pg.exec('SET ROLE app_user')
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])
    await pg.query("SELECT set_config('app.branch_ids', $1, false)", [branchIds])
    try {
      return await fn()
    } finally {
      await pg.query("SELECT set_config('app.tenant_id', $1, false)", [previous?.tenant_id ?? ''])
      await pg.query("SELECT set_config('app.branch_ids', $1, false)", [previous?.branch_ids ?? ''])
      if (!alreadyAppUser) await pg.exec('RESET ROLE')
    }
  }

  async function captureSnapshot(tenantId: string): Promise<TenantSnapshot> {
    return withRlsScope(tenantId, '*', async () => {
      const [
        sales,
        saleItems,
        purchases,
        purchaseItems,
        stockMovements,
        paymentLedger,
        documentCounters,
        payments,
        refunds,
        warehouseStock,
        paymentAllocations,
        purchaseReceiptItems,
      ] = await Promise.all([
        pg.query<Record<string, unknown>>(
          'SELECT * FROM sales WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM sale_items WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM purchases WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM purchase_items WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM stock_movements WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM payment_ledger WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT tenant_id, series, last_value::text AS last_value FROM document_counters WHERE tenant_id = $1 ORDER BY series',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM payments WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM refunds WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM warehouse_stock WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM payment_allocations WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
        pg.query<Record<string, unknown>>(
          'SELECT * FROM purchase_receipt_items WHERE tenant_id = $1 ORDER BY id',
          [tenantId],
        ),
      ])
      return {
        sales: sales.rows,
        saleItems: saleItems.rows,
        purchases: purchases.rows,
        purchaseItems: purchaseItems.rows,
        stockMovements: stockMovements.rows,
        paymentLedger: paymentLedger.rows,
        documentCounters: documentCounters.rows,
        payments: payments.rows,
        refunds: refunds.rows,
        warehouseStock: warehouseStock.rows,
        paymentAllocations: paymentAllocations.rows,
        purchaseReceiptItems: purchaseReceiptItems.rows,
      }
    })
  }

  async function seedCustomItem(
    tenant: UomTenantFixture,
    opts: {
      name: string
      sku: string
      costPrice: string
      sellingPrice: string
      requiresWholeQuantity: boolean
      baseCode: string
      baseIncrement: string
      cartonFactor?: string
    },
  ): Promise<ReferenceFixture> {
    const baseUnitId = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, $2, $2, $2)
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [tenant.tenantId, opts.baseCode],
    )).rows[0].id

    const { itemId, baseMappingId } = await pg.transaction(async (tx) => {
      const id = (await tx.query<{ id: string }>(
        `INSERT INTO items (
           tenant_id, name, sku, unit, selling_price, cost_price,
           track_stock, requires_whole_quantity, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, true, $7, true) RETURNING id`,
        [
          tenant.tenantId,
          opts.name,
          opts.sku,
          opts.baseCode,
          opts.sellingPrice,
          opts.costPrice,
          opts.requiresWholeQuantity,
        ],
      )).rows[0].id
      await tx.query(
        'DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
        [tenant.tenantId, id],
      )
      const mappingId = (await tx.query<{ id: string }>(
        `INSERT INTO item_units (
           tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
           is_base, allow_purchase, allow_sale, allow_consumption,
           is_default_purchase, is_default_sale, is_active, version
         ) VALUES ($1, $2, $3, '1', $4, true, true, true, true, false, true, true, 1)
         RETURNING id`,
        [tenant.tenantId, id, baseUnitId, opts.baseIncrement],
      )).rows[0].id
      return { itemId: id, baseMappingId: mappingId }
    })

    let cartonUnitId: string | null = null
    let cartonMappingId: string | null = null
    if (opts.cartonFactor) {
      cartonUnitId = (await pg.query<{ id: string }>(
        `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
         VALUES ($1, 'carton', 'Carton', 'كرتون')
         ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
         RETURNING id`,
        [tenant.tenantId],
      )).rows[0].id
      cartonMappingId = (await pg.query<{ id: string }>(
        `INSERT INTO item_units (
           tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
           is_base, allow_purchase, allow_sale, allow_consumption,
           is_default_purchase, is_default_sale, is_active, version
         ) VALUES ($1, $2, $3, $4, '1.0000', false, true, true, false, true, false, true, 1)
         RETURNING id`,
        [tenant.tenantId, itemId, cartonUnitId, opts.cartonFactor],
      )).rows[0].id
    }

    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemId, '48.000')
    return {
      itemId,
      baseUnitId,
      cartonUnitId,
      gramUnitId: null,
      baseMappingId,
      cartonMappingId,
      gramMappingId: null,
      serialIds: [],
    }
  }

  async function seedSale(tenant: UomTenantFixture, opts: SaleSeedOptions) {
    const subtotal = opts.subtotal ?? opts.total
    const discountAmount = opts.discountAmount ?? '0.000'
    const taxAmount = opts.taxAmount ?? '0.000'
    const paidAmount = opts.paidAmount ?? opts.total
    const isLegacy = opts.unitId === null

    const saleRes = await pg.query<{ id: string }>(
      `INSERT INTO sales (
         tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
         subtotal, discount_amount, tax_amount, total, paid_amount, payment_method, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'completed', false)
       RETURNING id`,
      [
        tenant.tenantId,
        opts.invoiceNo,
        tenant.customerId,
        opts.warehouseId,
        opts.branchId,
        subtotal,
        discountAmount,
        taxAmount,
        opts.total,
        paidAmount,
        opts.paymentMethod ?? null,
      ],
    )
    const saleId = saleRes.rows[0].id

    const lineRes = await pg.query<{ id: string }>(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         discount, tax_amount, tax_rate, tax_breakdown, line_cogs, returned_cogs,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', $4, $5, $6,
         $7, $8, $9, $10::jsonb, $11, NULL,
         $12, $13, $14, $15, $16, $17, $18
       ) RETURNING id`,
      [
        tenant.tenantId,
        saleId,
        opts.item.itemId,
        opts.quantity,
        opts.unitPrice,
        opts.lineTotal ?? opts.total,
        opts.lineDiscount ?? '0.000',
        opts.lineTaxAmount ?? '0.000',
        opts.lineTaxRate ?? '0.00',
        opts.lineTaxBreakdown ? JSON.stringify(opts.lineTaxBreakdown) : null,
        opts.lineCogs,
        isLegacy ? null : opts.unitId,
        isLegacy ? null : opts.unitCode,
        isLegacy ? null : (opts.baseUnitCode ?? 'pcs'),
        isLegacy ? null : opts.conversionFactor,
        isLegacy ? null : (opts.quantityIncrement ?? '1.0000'),
        isLegacy ? null : (opts.unitVersion ?? 1),
        isLegacy ? null : opts.baseQuantity,
      ],
    )
    const saleItemId = lineRes.rows[0].id

    const tenders = opts.tenders ?? [{ method: 'cash' as const, amount: paidAmount, sortOrder: 0 }]
    for (const tender of tenders) {
      await pg.query(
        `INSERT INTO payments (
           tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order
         ) VALUES ($1, $2, $3, $4, $4, $5, $6)`,
        [tenant.tenantId, saleId, opts.branchId, tender.amount, tender.method, tender.sortOrder],
      )
    }

    return { saleId, saleItemId }
  }

  async function seedSaleReturn(
    tenant: UomTenantFixture,
    originalSaleId: string,
    originalSaleItemId: string | null,
    opts: {
      branchId: string
      originalBranchId?: string
      warehouseId: string
      itemId: string
      unitId: string | null
      unitCode: string | null
      conversionFactor: string | null
      quantity: string
      baseQuantity: string | null
      unitPrice: string
      total: string
      returnedCogs: string | null
      refunds?: Array<{ method: string; amount: string }>
    },
  ) {
    const isLegacy = opts.unitId === null
    const retRes = await pg.query<{ id: string }>(
      `INSERT INTO sales (
         tenant_id, invoice_no, customer_id, warehouse_id, branch_id, original_branch_id,
         subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, return_against
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $7, $7, 'completed', true, $8)
       RETURNING id`,
      [
        tenant.tenantId,
        nextNo('RET-S'),
        tenant.customerId,
        opts.warehouseId,
        opts.branchId,
        opts.originalBranchId ?? opts.branchId,
        `-${opts.total}`,
        originalSaleId,
      ],
    )
    const returnSaleId = retRes.rows[0].id

    await pg.query(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', $4, $5, $6,
         '0.000', '0.000', '0.00', $7, NULL, $8,
         $9, $10, $11, $12, $13, $14, $15
       )`,
      [
        tenant.tenantId,
        returnSaleId,
        opts.itemId,
        `-${opts.quantity}`,
        opts.unitPrice,
        `-${opts.total}`,
        originalSaleItemId,
        opts.returnedCogs,
        isLegacy ? null : opts.unitId,
        isLegacy ? null : opts.unitCode,
        isLegacy ? null : 'pcs',
        isLegacy ? null : opts.conversionFactor,
        isLegacy ? null : '1.0000',
        isLegacy ? null : 1,
        isLegacy ? null : `-${opts.baseQuantity}`,
      ],
    )

    for (const refund of opts.refunds ?? []) {
      await pg.query(
        `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, branch_id, amount, method)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tenant.tenantId, returnSaleId, originalSaleId, opts.branchId, refund.amount, refund.method],
      )
    }

    return returnSaleId
  }

  async function seedPurchase(tenant: UomTenantFixture, opts: PurchaseSeedOptions) {
    const subtotal = opts.subtotal ?? opts.total
    const taxAmount = opts.taxAmount ?? '0.000'
    const purRes = await pg.query<{ id: string }>(
      `INSERT INTO purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '0.000', 'pending', false)
       RETURNING id`,
      [tenant.tenantId, opts.purchaseNo, tenant.supplierId, opts.warehouseId, opts.branchId, subtotal, taxAmount, opts.total],
    )
    const purchaseId = purRes.rows[0].id
    const allocatedComponents = opts.allocatedComponents === undefined
      ? basis(opts.total, 'KWD', '0.000', null)
      : opts.allocatedComponents

    const lineRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, tax_breakdown, purchase_order_item_id, purchase_receipt_item_id, stock_posted, allocated_components,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', $4, $5, $6,
         '0.000', $7, $8, $9::jsonb, $10, $11, $12, $13::jsonb,
         $14, $15, 'pcs', $16, '1.0000', $17, $18
       ) RETURNING id`,
      [
        tenant.tenantId,
        purchaseId,
        opts.item.itemId,
        opts.quantity,
        opts.unitPrice,
        opts.lineTotal ?? opts.total,
        opts.lineTaxRate ?? '0.00',
        opts.lineTaxAmount ?? '0.000',
        opts.lineTaxBreakdown ? JSON.stringify(opts.lineTaxBreakdown) : null,
        opts.purchaseOrderItemId ?? null,
        opts.receiptItemId ?? null,
        opts.stockPosted ?? true,
        allocatedComponents ? JSON.stringify(allocatedComponents) : null,
        opts.unitId,
        opts.unitCode,
        opts.conversionFactor,
        opts.unitVersion ?? 1,
        opts.baseQuantity,
      ],
    )
    return { purchaseId, purchaseItemId: lineRes.rows[0].id }
  }

  async function seedPurchaseReturn(
    tenant: UomTenantFixture,
    originalPurchaseId: string,
    originalPurchaseItemId: string,
    opts: {
      branchId: string
      warehouseId: string
      itemId: string
      unitId: string
      unitCode: string
      conversionFactor: string
      quantity: string
      baseQuantity: string
      unitPrice: string
      total: string
      receiptItemId?: string | null
    },
  ) {
    const retRes = await pg.query<{ id: string }>(
      `INSERT INTO purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return, return_against
       ) VALUES ($1, $2, $3, $4, $5, $6, '0.000', $6, '0.000', 'pending', true, $7)
       RETURNING id`,
      [
        tenant.tenantId,
        nextNo('RET-P'),
        tenant.supplierId,
        opts.warehouseId,
        opts.branchId,
        `-${opts.total}`,
        originalPurchaseId,
      ],
    )
    const returnPurchaseId = retRes.rows[0].id
    await pg.query(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, original_purchase_item_id, purchase_receipt_item_id, stock_posted,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', $4, $5, $6,
         '0.000', '0.00', '0.000', $7, $8, true,
         $9, $10, 'pcs', $11, '1.0000', 1, $12
       )`,
      [
        tenant.tenantId,
        returnPurchaseId,
        opts.itemId,
        `-${opts.quantity}`,
        opts.unitPrice,
        `-${opts.total}`,
        originalPurchaseItemId,
        opts.receiptItemId ?? null,
        opts.unitId,
        opts.unitCode,
        opts.conversionFactor,
        `-${opts.baseQuantity}`,
      ],
    )
    return returnPurchaseId
  }

  async function seedPostedReceiptItem(opts: {
    branchId: string
    warehouseId: string
    item: ReferenceFixture
    acceptedQty: string
    stockPosted?: boolean
  }): Promise<{ receiptItemId: string; purchaseOrderItemId: string }> {
    const poRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, tax_amount, total, status)
       VALUES ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', 'confirmed') RETURNING id`,
      [tenantA.tenantId, nextNo('PO'), tenantA.supplierId, opts.warehouseId, opts.branchId],
    )
    const poItemRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (
         tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES ($1, $2, $3, 'Fixture Item', '1.000', '6.000', '6.000', $4, 'carton', 'pcs', '24.000000000', '1.0000', 1, '24.000')
       RETURNING id`,
      [tenantA.tenantId, poRes.rows[0].id, opts.item.itemId, opts.item.cartonMappingId],
    )
    const grnRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, warehouse_id, supplier_id, receipt_date, status)
       VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 'completed') RETURNING id`,
      [tenantA.tenantId, nextNo('GRN'), poRes.rows[0].id, opts.warehouseId, tenantA.supplierId],
    )
    const receiptItemRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipt_items (
         tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
         quantity_received, quantity_accepted, quantity_rejected,
         base_quantity_received, base_quantity_accepted, base_quantity_rejected,
         stock_posted, item_unit_id, unit_code, base_unit_code,
         conversion_factor, quantity_increment, unit_version
       ) VALUES (
         $1, $2, $3, $4, 'Fixture Item',
         $5, $5, '0.000',
         $5, $5, '0.000',
         $6, $7, 'pcs', 'pcs', '1.000000000', '1.0000', 1
       ) RETURNING id`,
      [
        tenantA.tenantId,
        grnRes.rows[0].id,
        poItemRes.rows[0].id,
        opts.item.itemId,
        opts.acceptedQty,
        opts.stockPosted ?? true,
        opts.item.baseMappingId,
      ],
    )
    return { receiptItemId: receiptItemRes.rows[0].id, purchaseOrderItemId: poItemRes.rows[0].id }
  }

  async function callSalePreview(saleId: string, body: unknown) {
    const res = await postSaleReturnPreview(
      jsonRequest(`http://localhost/api/sales/${saleId}/return-preview`, body),
      { params: Promise.resolve({ id: saleId }) },
    )
    return { status: res.status, body: await readJson(res) }
  }

  async function callPurchasePreview(purchaseId: string, body: unknown) {
    const res = await postPurchaseReturnPreview(
      jsonRequest(`http://localhost/api/purchases/${purchaseId}/return-preview`, body),
      { params: Promise.resolve({ id: purchaseId }) },
    )
    return { status: res.status, body: await readJson(res) }
  }

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)

    tenantA = await createUomTenant(pg, 'uom-retprev-a')
    tenantB = await createUomTenant(pg, 'uom-retprev-b')

    const b2Res = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
       VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenantA.tenantId, tenantA.activityId],
    )
    branchB2Id = b2Res.rows[0].id
    const w2Res = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenantA.tenantId, branchB2Id],
    )
    warehouseB2Id = w2Res.rows[0].id

    wdA = await seedReferenceFixture(pg, tenantA, 'WD')
    wdB = await seedReferenceFixture(pg, tenantB, 'WD')

    legacyItemA = await seedCustomItem(tenantA, {
      name: 'Legacy Fractional Item',
      sku: 'LEGACY-FRAC-1',
      costPrice: '1.000',
      sellingPrice: '1.000',
      requiresWholeQuantity: false,
      baseCode: 'pcs',
      baseIncrement: '0.0010',
      cartonFactor: '12',
    })

    otherItemA = await seedCustomItem(tenantA, {
      name: 'Receipt Mismatch Item',
      sku: 'RCPT-OTHER-1',
      costPrice: '0.250',
      sellingPrice: '0.350',
      requiresWholeQuantity: true,
      baseCode: 'pcs',
      baseIncrement: '1.0000',
      cartonFactor: '24',
    })

    // Purchase-only alternative mapping (allow_sale = false, allow_purchase = true).
    const poUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'casepo', 'Purchase Case', 'صندوق شراء') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    purchaseOnlyUnitId = (await pg.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, '6', '1.0000', false, true, false, false, false, false, true, 1)
       RETURNING id`,
      [tenantA.tenantId, wdA.itemId, poUnit],
    )).rows[0].id

    // Inactive alternative mapping.
    const inactUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'packoff', 'Inactive Pack', 'عبوة معطلة') RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    inactiveAltUnitId = (await pg.query<{ id: string }>(
      `INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) VALUES ($1, $2, $3, '4', '1.0000', false, true, true, false, false, false, false, 1)
       RETURNING id`,
      [tenantA.tenantId, wdA.itemId, inactUnit],
    )).rows[0].id

    // Restricted users scoped strictly to B1 via real user_scopes rows.
    restrictedSalesUserId = (await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
       VALUES ($1, 'Scoped Sales Manager', 'scoped-sales@example.test', 'fixture', 'sales_manager', 'scoped')
       RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    await pg.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)`,
      [tenantA.tenantId, restrictedSalesUserId, tenantA.branchId],
    )

    restrictedBuyerUserId = (await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
       VALUES ($1, 'Scoped Buyer', 'scoped-buyer@example.test', 'fixture', 'purchase_manager', 'scoped')
       RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id
    await pg.query(
      `INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)`,
      [tenantA.tenantId, restrictedBuyerUserId, tenantA.branchId],
    )

    noPermCashierId = (await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
       VALUES ($1, 'Cashier', 'noperm-cashier@example.test', 'fixture', 'cashier', 'company')
       RETURNING id`,
      [tenantA.tenantId],
    )).rows[0].id

    // Active loyalty program for loyalty redemption parity test.
    await pg.query(
      `INSERT INTO loyalty_programs (
         tenant_id, name, collection_factor, conversion_factor, min_redemption_points, status
       ) VALUES ($1, 'Main Loyalty', '1.0000', '0.0100', 100, 'active')`,
      [tenantA.tenantId],
    )

    // Seed a document_counters row to prove repeated previews never bump counters.
    await pg.query(
      `INSERT INTO document_counters (tenant_id, series, last_value)
       VALUES ($1, 'sale_return_preview_check', 7)`,
      [tenantA.tenantId],
    )
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('sales return preview is idempotent, read-only, matches allocateLineReturnComponents, and preserves historical COGS', async () => {
    const sale780 = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
      total: '7.800',
      lineCogs: '6.000',
    })

    // Raise catalogue cost price from 0.250 to 0.400; preview must still use persisted line_cogs = 6.000.
    await pg.query(
      `UPDATE items SET cost_price = '0.400' WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, wdA.itemId],
    )

    loginAs({ tenant: tenantA })
    const before = await captureSnapshot(tenantA.tenantId)
    const payload = {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale780.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
      ],
    }

    const expected = allocateLineReturnComponents({
      original: {
        baseMills: BigInt(24000),
        components: zeroComponents({ gross: BigInt(7800), cost: BigInt(6000) }),
      },
      prior: { returnedBaseMills: BigInt(0), allocated: zeroComponents() },
      requestedBaseMills: BigInt(3000),
    })
    expect(expected.allocated.gross).toBe(BigInt(975))
    expect(expected.allocated.cost).toBe(BigInt(750))

    const first = await callSalePreview(sale780.saleId, payload)
    const second = await callSalePreview(sale780.saleId, payload)
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(second.body).toEqual(first.body)

    const lines = first.body.lines as Array<Record<string, unknown>>
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      originalSaleItemId: sale780.saleItemId,
      itemId: wdA.itemId,
      itemUnitId: wdA.baseMappingId,
      unitCode: 'pcs',
      baseUnitCode: 'pcs',
      requestedBaseQuantity: '3.000',
      priorRemainingBaseQuantity: '24.000',
      remainingBaseQuantityAfter: '21.000',
      gross: '0.975',
      netRefund: '0.975',
      cost: '0.750',
    })
    expect(first.body.totals).toMatchObject({
      requestedBaseQuantity: '3.000',
      gross: '0.975',
      netRefund: '0.975',
      cost: '0.750',
    })

    const after = await captureSnapshot(tenantA.tenantId)
    expect(after).toEqual(before)

    // 10.000 * 1 / 24 = 0.417 KWD parity check.
    const sale10 = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      total: '10.000',
      lineCogs: '6.000',
    })
    const preview10 = await callSalePreview(sale10.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale10.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(preview10.status).toBe(200)
    expect((preview10.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      gross: '0.417',
      netRefund: '0.417',
      requestedBaseQuantity: '1.000',
      remainingBaseQuantityAfter: '23.000',
    })

    // Restore cost_price for isolation.
    await pg.query(
      `UPDATE items SET cost_price = '0.250' WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, wdA.itemId],
    )
  })

  it('purchase return preview is idempotent, read-only, and enforces receipt-backed physical caps', async () => {
    // Only 10 pieces physically accepted on the posted receipt, while invoice claims 24.
    const { receiptItemId, purchaseOrderItemId } = await seedPostedReceiptItem({
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      item: wdA,
      acceptedQty: '10.000',
      stockPosted: true,
    })

    const pur = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
      purchaseOrderItemId,
      receiptItemId,
      stockPosted: false,
    })

    loginAs({ tenant: tenantA })
    const before = await captureSnapshot(tenantA.tenantId)
    const okPayload = {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
      ],
    }

    const first = await callPurchasePreview(pur.purchaseId, okPayload)
    const second = await callPurchasePreview(pur.purchaseId, okPayload)
    expect(first.status).toBe(200)
    expect(second.body).toEqual(first.body)

    expect((first.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      originalPurchaseItemId: pur.purchaseItemId,
      purchaseReceiptItemId: receiptItemId,
      requestedBaseQuantity: '3.000',
      priorRemainingBaseQuantity: '10.000',
      remainingBaseQuantityAfter: '7.000',
      invoiceRemainingBaseQuantityAfter: '21.000',
      receiptRemainingBaseQuantityAfter: '7.000',
      gross: '0.750',
      supplierCredit: '0.750',
    })

    // Requesting 11 pieces fits invoice (24) but exceeds posted receipt physical cap (10).
    const overReceipt = await callPurchasePreview(pur.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '11',
        },
      ],
    })
    expect(overReceipt.status).toBe(400)
    expect(overReceipt.body.code).toBe('UOM_SUPPLIER_RETURN_OVER_QUANTITY')

    expect(await captureSnapshot(tenantA.tenantId)).toEqual(before)
  })

  it('enforces shared receipt cap across 2 purchase invoices and cumulative repeated same-line entries', async () => {
    const { receiptItemId: sharedReceiptItemId, purchaseOrderItemId: sharedPoItemId } = await seedPostedReceiptItem({
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      item: wdA,
      acceptedQty: '10.000',
      stockPosted: true,
    })

    const pur1 = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
      purchaseOrderItemId: sharedPoItemId,
      receiptItemId: sharedReceiptItemId,
      stockPosted: false,
    })
    const pur2 = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
      purchaseOrderItemId: sharedPoItemId,
      receiptItemId: sharedReceiptItemId,
      stockPosted: false,
    })

    // Prior return of 4 pcs on invoice #1 reduces shared receipt remaining from 10 to 6.
    await seedPurchaseReturn(tenantA, pur1.purchaseId, pur1.purchaseItemId, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '4.000',
      baseQuantity: '4.000',
      unitPrice: '0.250',
      total: '1.000',
      receiptItemId: sharedReceiptItemId,
    })

    loginAs({ tenant: tenantA })
    const exactRepeated = await callPurchasePreview(pur2.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur2.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
        {
          originalPurchaseItemId: pur2.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
      ],
    })
    expect(exactRepeated.status).toBe(200)
    const lines = exactRepeated.body.lines as Array<Record<string, unknown>>
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      priorRemainingBaseQuantity: '6.000',
      remainingBaseQuantityAfter: '3.000',
      receiptRemainingBaseQuantityAfter: '3.000',
      invoiceRemainingBaseQuantityAfter: '21.000',
    })
    expect(lines[1]).toMatchObject({
      priorRemainingBaseQuantity: '3.000',
      remainingBaseQuantityAfter: '0.000',
      receiptRemainingBaseQuantityAfter: '0.000',
      invoiceRemainingBaseQuantityAfter: '18.000',
    })
    expect(exactRepeated.body.totals).toMatchObject({
      requestedBaseQuantity: '6.000',
      supplierCredit: '1.500',
    })

    // Repeated lines totaling 7 pcs exceed remaining shared receipt cap of 6 pcs.
    const overSharedRepeated = await callPurchasePreview(pur2.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur2.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '4',
        },
        {
          originalPurchaseItemId: pur2.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
      ],
    })
    expect(overSharedRepeated.status).toBe(400)
    expect(overSharedRepeated.body.code).toBe('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
  })

  it('preserves historical mapping factor 24 after catalogue factor change to 20 and deactivation', async () => {
    const localItem = await seedReferenceFixture(pg, tenantA, 'W')
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: localItem,
      unitId: localItem.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
      total: '7.800',
      lineCogs: '6.000',
    })
    const pur = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: localItem,
      unitId: localItem.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
    })

    // Mutate catalogue carton mapping: factor 24 -> 20, version 1 -> 2, is_active -> false, clear defaults.
    await pg.query(
      `UPDATE item_units
          SET conversion_factor = '20', is_active = false, is_default_purchase = false, is_default_sale = false, version = 2
        WHERE tenant_id = $1 AND id = $2`,
      [tenantA.tenantId, localItem.cartonMappingId],
    )

    loginAs({ tenant: tenantA })
    const salePreview = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: localItem.itemId,
          itemUnitId: localItem.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(salePreview.status).toBe(200)
    expect((salePreview.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      conversionFactor: '24.000000000',
      requestedBaseQuantity: '24.000',
      gross: '7.800',
      netRefund: '7.800',
    })

    const purchasePreview = await callPurchasePreview(pur.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur.purchaseItemId,
          itemId: localItem.itemId,
          itemUnitId: localItem.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(purchasePreview.status).toBe(200)
    expect((purchasePreview.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      conversionFactor: '24.000000000',
      requestedBaseQuantity: '24.000',
      gross: '6.000',
      supplierCredit: '6.000',
    })
  })

  it('rejects inactive alternative units and disallowed contexts on return preview', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
      total: '7.800',
      lineCogs: '6.000',
    })
    const pur = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
    })

    loginAs({ tenant: tenantA })
    const inactiveSale = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: inactiveAltUnitId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(inactiveSale.status).toBe(400)
    expect(inactiveSale.body.code).toBe('UOM_UNIT_INACTIVE')

    const purchaseOnlyOnSale = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: purchaseOnlyUnitId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(purchaseOnlyOnSale.status).toBe(400)
    expect(purchaseOnlyOnSale.body.code).toBe('UOM_CONTEXT_NOT_ALLOWED')

    const inactivePurchase = await callPurchasePreview(pur.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: inactiveAltUnitId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(inactivePurchase.status).toBe(400)
    expect(inactivePurchase.body.code).toBe('UOM_UNIT_INACTIVE')
  })

  it('reflects competing returns between preview #1 and preview #2 and detects overrun and exhausted sales', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
      total: '7.800',
      lineCogs: '6.000',
    })
    const pur = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '6.000',
      total: '6.000',
    })

    loginAs({ tenant: tenantA })
    const sReq = {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '20',
        },
      ],
    }
    const pReq = {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: pur.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '20',
        },
      ],
    }

    expect((await callSalePreview(sale.saleId, sReq)).status).toBe(200)
    expect((await callPurchasePreview(pur.purchaseId, pReq)).status).toBe(200)

    // Competing returns remove 10 pieces each.
    await seedSaleReturn(tenantA, sale.saleId, sale.saleItemId, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '10.000',
      baseQuantity: '10.000',
      unitPrice: '0.325',
      total: '3.250',
      returnedCogs: '2.500',
    })
    await seedPurchaseReturn(tenantA, pur.purchaseId, pur.purchaseItemId, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '10.000',
      baseQuantity: '10.000',
      unitPrice: '0.250',
      total: '2.500',
    })

    // Preview #2 with stale 20-piece request is refused.
    const staleSale = await callSalePreview(sale.saleId, sReq)
    expect(staleSale.status).toBe(400)
    expect(staleSale.body.code).toBe('RETURN_ITEM_OVER_QUANTITY')

    const stalePurchase = await callPurchasePreview(pur.purchaseId, pReq)
    expect(stalePurchase.status).toBe(400)
    expect(stalePurchase.body.code).toBe('UOM_SUPPLIER_RETURN_OVER_QUANTITY')

    // Exhaust remaining 14 pieces on the sale; preview then returns 400 SALE_FULLY_RETURNED.
    await seedSaleReturn(tenantA, sale.saleId, sale.saleItemId, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '14.000',
      baseQuantity: '14.000',
      unitPrice: '0.325',
      total: '4.550',
      returnedCogs: '3.500',
    })

    const exhaustedSale = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(exhaustedSale.status).toBe(400)
    expect(exhaustedSale.body.code).toBe('SALE_FULLY_RETURNED')
  })

  it('computes exact tenderCaps minus prior refunds and enforces exact, under-allocated, and over-cap refundPayments', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      total: '10.000',
      lineCogs: '6.000',
      tenders: [
        { method: 'cash', amount: '6.000', sortOrder: 0 },
        { method: 'card', amount: '4.000', sortOrder: 1 },
      ],
    })

    // Prior return of 6 pcs (3.000 KWD) refunded 2.000 cash and 1.000 card.
    await seedSaleReturn(tenantA, sale.saleId, sale.saleItemId, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '6.000',
      baseQuantity: '6.000',
      unitPrice: '0.500',
      total: '3.000',
      returnedCogs: '1.500',
      refunds: [
        { method: 'cash', amount: '2.000' },
        { method: 'card', amount: '1.000' },
      ],
    })

    loginAs({ tenant: tenantA })
    // 10.000 * 12 / 24 - 3.000 = 2.000 KWD.
    const exactOk = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '6',
        },
      ],
      refundPayments: [{ method: 'cash', amount: '2.000' }],
    })
    expect(exactOk.status).toBe(200)
    expect(exactOk.body.totals).toMatchObject({ netRefund: '2.000' })
    expect(exactOk.body.tenderCaps).toMatchObject({
      refundableMoneyTotal: '7.000',
      moneyTotal: '2.000',
      nonMoneyTotal: '0.000',
      receivableTotal: '0.000',
      storeCreditTotal: '0.000',
    })
    expect(exactOk.body.proposedSplit).toEqual([{ method: 'cash', amount: '2.000' }])
    const tenders = (exactOk.body.tenderCaps as Record<string, unknown>).tenders as Array<Record<string, unknown>>
    expect(tenders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'cash', amount: '6.000', refunded: '2.000', refundable: '4.000' }),
        expect.objectContaining({ method: 'card', amount: '4.000', refunded: '1.000', refundable: '3.000' }),
      ]),
    )

    // Under-allocated refundPayments (1.500 when required refund is 2.000) -> 400 UOM_TOTAL_MISMATCH.
    const underAllocated = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '6',
        },
      ],
      refundPayments: [{ method: 'cash', amount: '1.500' }],
    })
    expect(underAllocated.status).toBe(400)
    expect(underAllocated.body.code).toBe('UOM_TOTAL_MISMATCH')

    // 10.000 * 18 / 24 - 3.000 = 4.500 KWD; cash remaining cap is 4.000 -> 400 REFUND_SPLIT_OVER_CAP.
    const overCap = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '12',
        },
      ],
      refundPayments: [{ method: 'cash', amount: '4.500' }],
    })
    expect(overCap.status).toBe(400)
    expect(overCap.body.code).toBe('REFUND_SPLIT_OVER_CAP')
  })

  it('allocates the unpaid portion of a partially paid credit sale to receivableTotal instead of storeCreditTotal', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      total: '10.000',
      paidAmount: '3.000',
      lineCogs: '6.000',
      tenders: [
        { method: 'cash', amount: '3.000', sortOrder: 0 },
      ],
    })

    loginAs({ tenant: tenantA })
    const fullReturn = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(fullReturn.status).toBe(200)
    expect(fullReturn.body.totals).toMatchObject({ netRefund: '10.000' })
    expect(fullReturn.body.tenderCaps).toMatchObject({
      refundableMoneyTotal: '3.000',
      moneyTotal: '3.000',
      nonMoneyTotal: '7.000',
      receivableTotal: '7.000',
      storeCreditTotal: '0.000',
    })
  })

  it('allocates a paid credit tender to storeCreditTotal instead of receivableTotal', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      total: '10.000',
      paidAmount: '10.000',
      lineCogs: '6.000',
      tenders: [
        { method: 'cash', amount: '3.000', sortOrder: 0 },
        { method: 'credit', amount: '7.000', sortOrder: 1 },
      ],
    })

    loginAs({ tenant: tenantA })
    const fullReturn = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(fullReturn.status).toBe(200)
    expect(fullReturn.body.totals).toMatchObject({ netRefund: '10.000' })
    expect(fullReturn.body.tenderCaps).toMatchObject({
      refundableMoneyTotal: '3.000',
      moneyTotal: '3.000',
      nonMoneyTotal: '7.000',
      receivableTotal: '0.000',
      storeCreditTotal: '7.000',
    })
  })

  it('includes Branch B2 prior return and refund in B1 scoped sales_manager caps without leaking B2 rows', async () => {
    const saleB1 = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      total: '10.000',
      lineCogs: '6.000',
      tenders: [{ method: 'cash', amount: '10.000', sortOrder: 0 }],
    })

    // Return posted in Branch B2 against the Branch B1 sale.
    const returnSaleB2Id = await seedSaleReturn(tenantA, saleB1.saleId, saleB1.saleItemId, {
      branchId: branchB2Id,
      originalBranchId: tenantA.branchId,
      warehouseId: warehouseB2Id,
      itemId: wdA.itemId,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '6.000',
      baseQuantity: '6.000',
      unitPrice: '0.417',
      total: '2.500',
      returnedCogs: '1.500',
      refunds: [{ method: 'cash', amount: '2.500' }],
    })

    // Real DB user_scopes loads strictly B1 (no pre-set request scope).
    loginAs({ tenant: tenantA, userId: restrictedSalesUserId, role: 'sales_manager', isOwner: false })
    const res = await callSalePreview(saleB1.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: saleB1.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '6',
        },
      ],
    })
    expect(res.status).toBe(200)
    expect((res.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      priorReturnedBaseQuantity: '6.000',
      priorRemainingBaseQuantity: '18.000',
      remainingBaseQuantityAfter: '12.000',
      netRefund: '2.500',
    })
    expect(res.body.tenderCaps).toMatchObject({
      refundableMoneyTotal: '7.500',
      moneyTotal: '2.500',
    })
    const tenders = (res.body.tenderCaps as Record<string, unknown>).tenders as Array<Record<string, unknown>>
    expect(tenders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'cash', amount: '10.000', refunded: '2.500', refundable: '7.500' }),
      ]),
    )

    const serialized = JSON.stringify(res.body)
    expect(serialized).not.toContain(branchB2Id)
    expect(serialized).not.toContain(warehouseB2Id)
    expect(serialized).not.toContain(returnSaleB2Id)
  })

  it('reconciles inclusive tax, two-component 5+5 fils tax parity, invoice discount 3 pcs / 2 fils / 1 fil, and purchase inclusive allocatedComponents', async () => {
    loginAs({ tenant: tenantA })

    // 1. Sale inclusive tax.
    const incSale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.500',
      subtotal: '10.500',
      taxAmount: '0.500',
      total: '10.500',
      lineTotal: '10.500',
      lineTaxAmount: '0.500',
      lineTaxRate: '5.00',
      lineTaxBreakdown: [{ taxName: 'Inc VAT', rate: 5, amount: 0.5, accountId: null, includedInPrice: true }],
      lineCogs: '6.000',
    })
    const incRes = await callSalePreview(incSale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: incSale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '3',
        },
      ],
    })
    expect(incRes.status).toBe(200)
    const incLine = (incRes.body.lines as Array<Record<string, unknown>>)[0]
    expect(incLine).toMatchObject({
      gross: '1.313',
      tax: '0.063',
      exclusiveTax: '0.000',
      netRefund: '1.313',
    })
    expect((incLine.taxBreakdown as Array<Record<string, unknown>>)[0]).toMatchObject({
      taxName: 'Inc VAT',
      includedInPrice: true,
      amount: '0.063',
    })

    // 2. Two-component 5 + 5 fils exclusive tax breakdown parity (1 pc of 3 => 2 + 2 = 4 fils).
    const twoTaxSale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '3.000',
      baseQuantity: '3.000',
      unitPrice: '0.333',
      subtotal: '1.000',
      taxAmount: '0.010',
      total: '1.010',
      lineTotal: '1.000',
      lineTaxAmount: '0.010',
      lineTaxRate: '1.00',
      lineTaxBreakdown: [
        { taxName: 'Tax A', rate: 0.5, amount: 0.005, accountId: 'acc-a', includedInPrice: false },
        { taxName: 'Tax B', rate: 0.5, amount: 0.005, accountId: 'acc-b', includedInPrice: false },
      ],
      lineCogs: '0.750',
    })
    const twoTaxRes = await callSalePreview(twoTaxSale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: twoTaxSale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(twoTaxRes.status).toBe(200)
    const twoTaxLine = (twoTaxRes.body.lines as Array<Record<string, unknown>>)[0]
    const twoTaxBreakdown = twoTaxLine.taxBreakdown as Array<Record<string, unknown>>
    expect(twoTaxBreakdown).toHaveLength(2)
    expect(twoTaxBreakdown.map((b) => b.amount)).toEqual(['0.002', '0.002'])
    expect(twoTaxLine.tax).toBe('0.004')
    expect(twoTaxLine.exclusiveTax).toBe('0.004')
    expect((twoTaxRes.body.totals as Record<string, unknown>).tax).toBe('0.004')

    // 3. Invoice discount: 3 pcs / 2 fils gross / 1 fil discount with 3x1 repeated lines -> netRefund = 0.001 (never 0.002).
    const discSale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.baseMappingId,
      unitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantity: '3.000',
      baseQuantity: '3.000',
      unitPrice: '0.001',
      subtotal: '0.002',
      discountAmount: '0.001',
      taxAmount: '0.000',
      total: '0.001',
      paidAmount: '0.001',
      lineTotal: '0.002',
      lineDiscount: '0.000',
      lineCogs: '0.000',
    })
    const discRes = await callSalePreview(discSale.saleId, {
      uomContractVersion: 1,
      items: [
        { originalSaleItemId: discSale.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
        { originalSaleItemId: discSale.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
        { originalSaleItemId: discSale.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
      ],
    })
    expect(discRes.status).toBe(200)
    expect(discRes.body.totals).toMatchObject({
      gross: '0.002',
      invoiceDiscount: '0.001',
      netRefund: '0.001',
    })
    for (const line of discRes.body.lines as Array<Record<string, unknown>>) {
      expect(Number(line.netRefund)).toBeGreaterThanOrEqual(0)
    }

    // 4. Purchase allocatedComponents inclusive tax must NOT be classified as exclusiveTax.
    const incComponents = basis('10.500', 'KWD', '0.500', [
      {
        taxName: 'Purchase Inc Tax',
        taxComponentId: null,
        rate: 5,
        includedInPrice: true,
        accountId: null,
        amount: '0.500',
      },
    ])
    const incPur = await seedPurchase(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      purchaseNo: nextNo('PUR'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.500',
      subtotal: '10.500',
      taxAmount: '0.500',
      total: '10.500',
      lineTotal: '10.500',
      lineTaxAmount: '0.500',
      lineTaxRate: '5.00',
      lineTaxBreakdown: [
        { taxName: 'Purchase Inc Tax', rate: 5, amount: '0.500', accountId: null, includedInPrice: true },
      ],
      allocatedComponents: incComponents,
    })
    const incPurRes = await callPurchasePreview(incPur.purchaseId, {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: incPur.purchaseItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '12',
        },
      ],
    })
    expect(incPurRes.status).toBe(200)
    const incPurLine = (incPurRes.body.lines as Array<Record<string, unknown>>)[0]
    expect(incPurLine).toMatchObject({
      exclusiveTax: '0.000',
      tax: '0.250',
      supplierCredit: '5.250',
    })
    expect((incPurLine.taxBreakdown as Array<Record<string, unknown>>)[0]).toMatchObject({
      taxName: 'Purchase Inc Tax',
      includedInPrice: true,
      amount: '0.250',
    })
  })

  it('deducts loyalty redemption proportionally without converting redeemed points into storeCreditTotal', async () => {
    const sale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: wdA,
      unitId: wdA.cartonMappingId!,
      unitCode: 'carton',
      conversionFactor: '24.000000000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      subtotal: '10.000',
      total: '8.000',
      paidAmount: '8.000',
      lineTotal: '10.000',
      lineCogs: '6.000',
      tenders: [{ method: 'cash', amount: '8.000', sortOrder: 0 }],
    })
    // 200 redeemed points * 0.0100 KWD/pt = 2.000 KWD (negative points per schema convention).
    await pg.query(
      `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
       VALUES ($1, $2, 'redeem', -200, 300, $3, 'Fixture loyalty redemption')`,
      [tenantA.tenantId, tenantA.customerId, sale.saleId],
    )

    loginAs({ tenant: tenantA })
    const half = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '12',
        },
      ],
    })
    expect(half.status).toBe(200)
    const halfTotals = half.body.totals as Record<string, unknown>
    expect(Number(halfTotals.loyalty)).toBeGreaterThan(0)
    expect(halfTotals.loyalty).toBe('1.000')
    expect(halfTotals.netRefund).toBe('4.000')
    expect(half.body.tenderCaps).toMatchObject({
      moneyTotal: '4.000',
      nonMoneyTotal: '0.000',
      storeCreditTotal: '0.000',
    })

    const full = await callSalePreview(sale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: sale.saleItemId,
          itemId: wdA.itemId,
          itemUnitId: wdA.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(full.status).toBe(200)
    expect(full.body.totals).toMatchObject({
      loyalty: '2.000',
      netRefund: '8.000',
    })
    expect(full.body.tenderCaps).toMatchObject({
      moneyTotal: '8.000',
      nonMoneyTotal: '0.000',
      storeCreditTotal: '0.000',
    })
  })

  it('supports legacy itemUnitId=null line with fractional increment, active alt carton unit, and line_cogs=null fallback', async () => {
    const legacySale = await seedSale(tenantA, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      invoiceNo: nextNo('INV'),
      item: legacyItemA,
      unitId: null,
      unitCode: null,
      conversionFactor: null,
      quantity: '12.000',
      baseQuantity: null,
      unitPrice: '1.000',
      total: '12.000',
      lineCogs: null,
    })

    loginAs({ tenant: tenantA })
    const fractional = await callSalePreview(legacySale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: legacySale.saleItemId,
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.baseMappingId,
          unitVersion: 1,
          quantity: '0.500',
        },
      ],
    })
    expect(fractional.status).toBe(200)
    expect((fractional.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      requestedBaseQuantity: '0.500',
      gross: '0.500',
      cost: '0.500',
    })

    const altCarton = await callSalePreview(legacySale.saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: legacySale.saleItemId,
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.cartonMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(altCarton.status).toBe(200)
    expect((altCarton.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      requestedBaseQuantity: '12.000',
      gross: '12.000',
    })
  })

  it('refuses structured line_cogs=null on a tracked sale line with 400 UOM_SNAPSHOT_INVALID', async () => {
    let createdSaleId: string | null = null
    let createdSaleItemId: string | null = null

    await pg.exec('ALTER TABLE sale_items DROP CONSTRAINT sale_items_cogs')
    try {
      const seeded = await seedSale(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        invoiceNo: nextNo('INV'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
        lineCogs: null,
      })
      createdSaleId = seeded.saleId
      createdSaleItemId = seeded.saleItemId

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(createdSaleId, {
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: createdSaleItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          },
        ],
      })
      expect(res.status).toBe(400)
      expect(res.body.code).toBe('UOM_SNAPSHOT_INVALID')
    } finally {
      if (createdSaleId) {
        await pg.query('DELETE FROM payments WHERE sale_id = $1', [createdSaleId])
        await pg.query('DELETE FROM sale_items WHERE sale_id = $1', [createdSaleId])
        await pg.query('DELETE FROM sales WHERE id = $1', [createdSaleId])
      }
      await pg.exec(SALE_ITEMS_COGS_CHECK_DDL)
    }
  })

  it('rejects ambiguous legacy prior return with original_sale_item_id=null when two original lines match the same item', async () => {
    const saleRes = await pg.query<{ id: string }>(
      `INSERT INTO sales (
         tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
         subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, '2.000', '0.000', '0.000', '2.000', '2.000', 'completed', false)
       RETURNING id`,
      [tenantA.tenantId, nextNo('INV'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
    )
    const saleId = saleRes.rows[0].id

    const firstLineId = (await pg.query<{ id: string }>(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         discount, tax_amount, tax_rate, line_cogs, returned_cogs,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', '2.000', '0.500', '1.000',
         '0.000', '0.000', '0.00', '0.500', NULL,
         $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
       ) RETURNING id`,
      [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
    )).rows[0].id

    await pg.query(
      `INSERT INTO sale_items (
         tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
         discount, tax_amount, tax_rate, line_cogs, returned_cogs,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', '2.000', '0.500', '1.000',
         '0.000', '0.000', '0.00', '0.500', NULL,
         $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
       )`,
      [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
    )

    await pg.query(
      `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
       VALUES ($1, $2, $3, '2.000', '2.000', 'cash', 0)`,
      [tenantA.tenantId, saleId, tenantA.branchId],
    )

    // Ambiguous legacy prior return with original_sale_item_id = NULL.
    await seedSaleReturn(tenantA, saleId, null, {
      branchId: tenantA.branchId,
      warehouseId: tenantA.warehouseId,
      itemId: wdA.itemId,
      unitId: null,
      unitCode: null,
      conversionFactor: null,
      quantity: '1.000',
      baseQuantity: null,
      unitPrice: '0.500',
      total: '0.500',
      returnedCogs: null,
    })

    loginAs({ tenant: tenantA })
    const res = await callSalePreview(saleId, {
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: firstLineId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        },
      ],
    })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('UOM_SNAPSHOT_INVALID')
  })

  describe('auth, permissions, tenant isolation, branch scope, and contract refusals', () => {
    let saleB1: { saleId: string; saleItemId: string }
    let saleB2: { saleId: string; saleItemId: string }
    let foreignSale: { saleId: string; saleItemId: string }
    let purB1: { purchaseId: string; purchaseItemId: string }
    let purB2: { purchaseId: string; purchaseItemId: string }
    let foreignPur: { purchaseId: string; purchaseItemId: string }

    beforeAll(async () => {
      saleB1 = await seedSale(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        invoiceNo: nextNo('INV'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
        lineCogs: '6.000',
      })
      saleB2 = await seedSale(tenantA, {
        branchId: branchB2Id,
        warehouseId: warehouseB2Id,
        invoiceNo: nextNo('INV'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
        lineCogs: '6.000',
      })
      foreignSale = await seedSale(tenantB, {
        branchId: tenantB.branchId,
        warehouseId: tenantB.warehouseId,
        invoiceNo: nextNo('INV-B'),
        item: wdB,
        unitId: wdB.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
        lineCogs: '6.000',
      })
      purB1 = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
      })
      purB2 = await seedPurchase(tenantA, {
        branchId: branchB2Id,
        warehouseId: warehouseB2Id,
        purchaseNo: nextNo('PUR'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
      })
      foreignPur = await seedPurchase(tenantB, {
        branchId: tenantB.branchId,
        warehouseId: tenantB.warehouseId,
        purchaseNo: nextNo('PUR-B'),
        item: wdB,
        unitId: wdB.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
      })
    })

    it.each(['sale', 'purchase'] as const)(
      'rejects unauthenticated %s return preview with 401 UOM_AUTH_REQUIRED',
      async (route) => {
        loginAs(null)
        const res = route === 'sale'
          ? await callSalePreview(saleB1.saleId, {
              uomContractVersion: 1,
              items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
            })
          : await callPurchasePreview(purB1.purchaseId, {
              uomContractVersion: 1,
              items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
            })
        expect(res.status).toBe(401)
        expect(res.body.code).toBe('UOM_AUTH_REQUIRED')
      },
    )

    it.each(['sale', 'purchase'] as const)(
      'rejects cashier lacking permission on %s return preview with 403 UOM_PERMISSION_DENIED',
      async (route) => {
        loginAs({ tenant: tenantA, userId: noPermCashierId, role: 'cashier', isOwner: false })
        const res = route === 'sale'
          ? await callSalePreview(saleB1.saleId, {
              uomContractVersion: 1,
              items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
            })
          : await callPurchasePreview(purB1.purchaseId, {
              uomContractVersion: 1,
              items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
            })
        expect(res.status).toBe(403)
        expect(res.body.code).toBe('UOM_PERMISSION_DENIED')
      },
    )

    it.each(['sale', 'purchase'] as const)(
      'rejects Branch B1-scoped user requesting Branch B2 %s doc via real DB user_scopes with 400 UOM_REFERENCE_INVALID',
      async (route) => {
        if (route === 'sale') {
          loginAs({ tenant: tenantA, userId: restrictedSalesUserId, role: 'sales_manager', isOwner: false })
          const res = await callSalePreview(saleB2.saleId, {
            uomContractVersion: 1,
            items: [{ originalSaleItemId: saleB2.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
          })
          expect(res.status).toBe(400)
          expect(res.body.code).toBe('UOM_REFERENCE_INVALID')
        } else {
          loginAs({ tenant: tenantA, userId: restrictedBuyerUserId, role: 'purchase_manager', isOwner: false })
          const res = await callPurchasePreview(purB2.purchaseId, {
            uomContractVersion: 1,
            items: [{ originalPurchaseItemId: purB2.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
          })
          expect(res.status).toBe(400)
          expect(res.body.code).toBe('UOM_REFERENCE_INVALID')
        }
      },
    )

    it.each([
      {
        label: 'foreign tenant sale doc',
        route: 'sale' as const,
        call: () => callSalePreview(foreignSale.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: foreignSale.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'foreign tenant itemUnitId on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdB.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'foreign tenant originalSaleItemId on tenant A sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: foreignSale.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'foreign tenant purchase doc',
        route: 'purchase' as const,
        call: () => callPurchasePreview(foreignPur.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: foreignPur.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'foreign tenant itemUnitId on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdB.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'foreign tenant originalPurchaseItemId on tenant A purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: foreignPur.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'wrong-parent sale line',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB2.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'RETURN_LINE_NOT_IN_SALE',
      },
      {
        label: 'wrong-parent purchase line',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB2.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_RETURN_LINE_MISMATCH',
      },
      {
        label: 'missing uomContractVersion on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
      {
        label: 'missing uomContractVersion on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
      {
        label: 'missing itemUnitId on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_UNIT_REQUIRED',
      },
      {
        label: 'missing itemUnitId on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_UNIT_REQUIRED',
      },
      {
        label: 'stale unitVersion on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 99, quantity: '1' }],
        }),
        expectedStatus: 409,
        expectedCode: 'UOM_CONFIG_STALE',
      },
      {
        label: 'stale unitVersion on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 99, quantity: '1' }],
        }),
        expectedStatus: 409,
        expectedCode: 'UOM_CONFIG_STALE',
      },
      {
        label: 'conversionFactor mismatch on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 1, quantity: '1', conversionFactor: '12' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_FACTOR_MISMATCH',
      },
      {
        label: 'conversionFactor mismatch on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 1, quantity: '1', conversionFactor: '12' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_FACTOR_MISMATCH',
      },
      {
        label: 'baseQuantity mismatch on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 1, quantity: '1', baseQuantity: '5' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_BASE_QTY_MISMATCH',
      },
      {
        label: 'baseQuantity mismatch on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemUnitId: wdA.cartonMappingId, unitVersion: 1, quantity: '1', baseQuantity: '5' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_BASE_QTY_MISMATCH',
      },
      {
        label: 'item mismatch on sale',
        route: 'sale' as const,
        call: () => callSalePreview(saleB1.saleId, {
          uomContractVersion: 1,
          items: [{ originalSaleItemId: saleB1.saleItemId, itemId: wdA.itemId, itemUnitId: otherItemA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_ITEM_MISMATCH',
      },
      {
        label: 'item mismatch on purchase',
        route: 'purchase' as const,
        call: () => callPurchasePreview(purB1.purchaseId, {
          uomContractVersion: 1,
          items: [{ originalPurchaseItemId: purB1.purchaseItemId, itemId: wdA.itemId, itemUnitId: otherItemA.baseMappingId, unitVersion: 1, quantity: '1' }],
        }),
        expectedStatus: 400,
        expectedCode: 'UOM_ITEM_MISMATCH',
      },
    ])('rejects $label with $expectedStatus $expectedCode', async ({ call, expectedStatus, expectedCode }) => {
      loginAs({ tenant: tenantA })
      const res = await call()
      expect(res.status).toBe(expectedStatus)
      expect(res.body.code).toBe(expectedCode)
    })

    it('blocks cross-item receipt linkage at SQL trigger level with UOM_SOURCE_LINEAGE_MISMATCH', async () => {
      const otherItemReceipt = await seedPostedReceiptItem({
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        item: otherItemA,
        acceptedQty: '10.000',
      })
      await expect(
        seedPurchase(tenantA, {
          branchId: tenantA.branchId,
          warehouseId: tenantA.warehouseId,
          purchaseNo: nextNo('PUR'),
          item: wdA,
          unitId: wdA.cartonMappingId!,
          unitCode: 'carton',
          conversionFactor: '24.000000000',
          quantity: '1.000',
          baseQuantity: '24.000',
          unitPrice: '6.000',
          total: '6.000',
          purchaseOrderItemId: null,
          receiptItemId: otherItemReceipt.receiptItemId,
          stockPosted: false,
        }),
      ).rejects.toThrow(/UOM_SOURCE_LINEAGE_MISMATCH/)
    })

    it('rejects purchase lines with mismatched receipt warehouse, null vs non-null purchaseOrderItemId, or null vs non-null warehouseId with 400 UOM_RECEIPT_MISMATCH', async () => {
      // (a) Different warehouse
      const otherWarehouseReceipt = await seedPostedReceiptItem({
        branchId: branchB2Id,
        warehouseId: warehouseB2Id,
        item: wdA,
        acceptedQty: '10.000',
      })
      const purWrongWhReceipt = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
        purchaseOrderItemId: otherWarehouseReceipt.purchaseOrderItemId,
        receiptItemId: otherWarehouseReceipt.receiptItemId,
        stockPosted: false,
      })

      // (b) Null vs non-null purchaseOrderItemId
      const validReceipt = await seedPostedReceiptItem({
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        item: wdA,
        acceptedQty: '10.000',
      })
      const purNullPoItem = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
        purchaseOrderItemId: null,
        receiptItemId: validReceipt.receiptItemId,
        stockPosted: false,
      })

      // (c) Null vs non-null warehouseId
      const purNullWh = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: null,
        purchaseNo: nextNo('PUR'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
        purchaseOrderItemId: validReceipt.purchaseOrderItemId,
        receiptItemId: validReceipt.receiptItemId,
        stockPosted: false,
      })

      loginAs({ tenant: tenantA })
      const wrongWhRes = await callPurchasePreview(purWrongWhReceipt.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: purWrongWhReceipt.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(wrongWhRes.status).toBe(400)
      expect(wrongWhRes.body.code).toBe('UOM_RECEIPT_MISMATCH')

      const nullPoItemRes = await callPurchasePreview(purNullPoItem.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: purNullPoItem.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(nullPoItemRes.status).toBe(400)
      expect(nullPoItemRes.body.code).toBe('UOM_RECEIPT_MISMATCH')

      const nullWhRes = await callPurchasePreview(purNullWh.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: purNullWh.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(nullWhRes.status).toBe(400)
      expect(nullWhRes.body.code).toBe('UOM_RECEIPT_MISMATCH')
    })

    it('rejects cross-branch wrong-parent line IDs for B1-scoped users with 400 UOM_REFERENCE_INVALID', async () => {
      loginAs({ tenant: tenantA, userId: restrictedSalesUserId, role: 'sales_manager', isOwner: false })
      const wrongSaleLineRes = await callSalePreview(saleB1.saleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: saleB2.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(wrongSaleLineRes.status).toBe(400)
      expect(wrongSaleLineRes.body.code).toBe('UOM_REFERENCE_INVALID')

      loginAs({ tenant: tenantA, userId: restrictedBuyerUserId, role: 'purchase_manager', isOwner: false })
      const wrongPurLineRes = await callPurchasePreview(purB1.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: purB2.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(wrongPurLineRes.status).toBe(400)
      expect(wrongPurLineRes.body.code).toBe('UOM_REFERENCE_INVALID')
    })
  })

  describe('Round 3 regressions: loyalty charges, legacy spillover, SAR 2dp, tax name, and gift cards', () => {
    it('excludes service_charge line from loyalty return basis and handles negative delivery_fee_charged', async () => {
      // Service charge + loyalty sale: subtotal 10.000, service_amount 1.000, redeemed 2.000, total 9.000.
      const svcSaleRes = await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount,
           service_amount, service_base, service_rate_bps, service_policy_revision,
           total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           '10.000', '0.000', '0.000',
           '1.000', '10.000', 1000, 1,
           '9.000', '9.000', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-SVC'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )
      const svcSaleId = svcSaleRes.rows[0].id
      const svcGoodsLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '2.000', '5.000', '10.000',
           '0.000', '0.000', '0.00', '4.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
         ) RETURNING id`,
        [tenantA.tenantId, svcSaleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, line_kind, item_id, item_name, quantity, unit_price, total,
           discount, tax, tax_amount, tax_rate, tax_template_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, 'service_charge', NULL, 'Service Charge', '1.000', '1.000', '1.000',
           '0.000', '0.000', '0.000', '0.00', NULL, NULL, NULL,
           NULL, NULL, NULL, NULL,
           NULL, NULL, NULL
         )`,
        [tenantA.tenantId, svcSaleId],
      )
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '9.000', '9.000', 'cash', 0)`,
        [tenantA.tenantId, svcSaleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -200, 300, $3, 'Fixture service loyalty redemption')`,
        [tenantA.tenantId, tenantA.customerId, svcSaleId],
      )

      // Negative delivery_fee_charged + loyalty sale: subtotal 10.000, delivery_fee_charged -2.000, total 8.000.
      const negFeeSaleRes = await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           restaurant_bill_part_id, delivery_fee_charged,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           NULL, '-2.000',
           '10.000', '0.000', '0.000', '8.000', '8.000', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-FEE'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )
      const negFeeSaleId = negFeeSaleRes.rows[0].id
      const negFeeLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '2.000', '5.000', '10.000',
           '0.000', '0.000', '0.00', '4.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
         ) RETURNING id`,
        [tenantA.tenantId, negFeeSaleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '8.000', '8.000', 'cash', 0)`,
        [tenantA.tenantId, negFeeSaleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -200, 300, $3, 'Fixture negative delivery fee loyalty redemption')`,
        [tenantA.tenantId, tenantA.customerId, negFeeSaleId],
      )

      loginAs({ tenant: tenantA })
      const svcRes = await callSalePreview(svcSaleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: svcGoodsLineId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(svcRes.status).toBe(200)
      expect(svcRes.body.totals).toMatchObject({ netRefund: '4.500' })
      expect(svcRes.body.tenderCaps).toMatchObject({ moneyTotal: '4.500' })

      const negFeeRes = await callSalePreview(negFeeSaleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: negFeeLineId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(negFeeRes.status).toBe(200)
      expect(negFeeRes.body.totals).toMatchObject({ netRefund: '4.000' })
    })

    it('rejects legacy exhausted-line spillover on sales and purchases with 400 UOM_SNAPSHOT_INVALID', async () => {
      // Legacy sale with 2 lines of the same item at different prices (10.000 and 20.000).
      const saleRes = await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES ($1, $2, $3, $4, $5, '30.000', '0.000', '0.000', '30.000', '30.000', 'completed', false)
         RETURNING id`,
        [tenantA.tenantId, nextNo('INV-LEG-SP'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )
      const saleId = saleRes.rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '10.000', '10.000',
           '0.000', '0.000', '0.00', NULL, NULL,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
         )`,
        [tenantA.tenantId, saleId, wdA.itemId],
      )
      const saleLine2Id = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '20.000', '20.000',
           '0.000', '0.000', '0.00', NULL, NULL,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
         ) RETURNING id`,
        [tenantA.tenantId, saleId, wdA.itemId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '30.000', '30.000', 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId],
      )
      for (let i = 0; i < 2; i += 1) {
        await seedSaleReturn(tenantA, saleId, null, {
          branchId: tenantA.branchId,
          warehouseId: tenantA.warehouseId,
          itemId: wdA.itemId,
          unitId: null,
          unitCode: null,
          conversionFactor: null,
          quantity: '1.000',
          baseQuantity: null,
          unitPrice: '10.000',
          total: '10.000',
          returnedCogs: null,
        })
      }

      // Legacy purchase with 2 lines of the same item at different prices (6.000 and 12.000).
      const purRes = await pg.query<{ id: string }>(
        `INSERT INTO purchases (
           tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
           subtotal, tax_amount, total, paid_amount, status, is_return
         ) VALUES ($1, $2, $3, $4, $5, '18.000', '0.000', '18.000', '0.000', 'pending', false)
         RETURNING id`,
        [tenantA.tenantId, nextNo('PUR-LEG-SP'), tenantA.supplierId, tenantA.warehouseId, tenantA.branchId],
      )
      const purId = purRes.rows[0].id
      await pg.query(
        `INSERT INTO purchase_items (
           tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
           tax, tax_rate, tax_amount, stock_posted, allocated_components,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '6.000', '6.000',
           '0.000', '0.00', '0.000', true, NULL,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
         )`,
        [tenantA.tenantId, purId, wdA.itemId],
      )
      const purLine2Id = (await pg.query<{ id: string }>(
        `INSERT INTO purchase_items (
           tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
           tax, tax_rate, tax_amount, stock_posted, allocated_components,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '12.000', '12.000',
           '0.000', '0.00', '0.000', true, NULL,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
         ) RETURNING id`,
        [tenantA.tenantId, purId, wdA.itemId],
      )).rows[0].id
      for (let i = 0; i < 2; i += 1) {
        const retPurRes = await pg.query<{ id: string }>(
          `INSERT INTO purchases (
             tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
             subtotal, tax_amount, total, paid_amount, status, is_return, return_against
           ) VALUES ($1, $2, $3, $4, $5, '-6.000', '0.000', '-6.000', '0.000', 'pending', true, $6)
           RETURNING id`,
          [tenantA.tenantId, nextNo('RET-P-LEG'), tenantA.supplierId, tenantA.warehouseId, tenantA.branchId, purId],
        )
        await pg.query(
          `INSERT INTO purchase_items (
             tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
             tax, tax_rate, tax_amount, original_purchase_item_id, stock_posted, allocated_components,
             item_unit_id, unit_code, base_unit_code, conversion_factor,
             quantity_increment, unit_version, base_quantity
           ) VALUES (
             $1, $2, $3, 'Fixture WD', '-1.000', '6.000', '-6.000',
             '0.000', '0.00', '0.000', NULL, true, NULL,
             NULL, NULL, NULL, NULL, NULL, NULL, NULL
           )`,
          [tenantA.tenantId, retPurRes.rows[0].id, wdA.itemId],
        )
      }

      loginAs({ tenant: tenantA })
      const saleSpill = await callSalePreview(saleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: saleLine2Id, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(saleSpill.status).toBe(400)
      expect(saleSpill.body.code).toBe('UOM_SNAPSHOT_INVALID')

      const purSpill = await callPurchasePreview(purId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: purLine2Id, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(purSpill.status).toBe(400)
      expect(purSpill.body.code).toBe('UOM_SNAPSHOT_INVALID')
    })

    it('handles 2dp SAR allocatedComponents and preserves legacy taxBreakdown name alongside taxName', async () => {
      const sarTenant = await createUomTenant(pg, 'uom-ret-sar')
      await pg.query('UPDATE tenants SET currency = $1 WHERE id = $2', ['SAR', sarTenant.tenantId])
      const sarWd = await seedReferenceFixture(pg, sarTenant, 'WD')

      const sarComponents = basis('6.00', 'SAR', '0.90', [
        {
          taxName: 'VAT',
          taxComponentId: null,
          rate: 15,
          includedInPrice: false,
          accountId: null,
          amount: '0.90',
        },
      ])
      const sarPur = await seedPurchase(sarTenant, {
        branchId: sarTenant.branchId,
        warehouseId: sarTenant.warehouseId,
        purchaseNo: nextNo('PUR-SAR'),
        item: sarWd,
        unitId: sarWd.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.900',
        subtotal: '6.000',
        taxAmount: '0.900',
        total: '6.900',
        lineTotal: '6.900',
        lineTaxAmount: '0.900',
        lineTaxRate: '15.00',
        allocatedComponents: sarComponents,
      })

      loginAs({ tenant: sarTenant })
      const sarRes = await callPurchasePreview(sarPur.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: sarPur.purchaseItemId, itemId: sarWd.itemId, itemUnitId: sarWd.baseMappingId, unitVersion: 1, quantity: '12' }],
      })
      expect(sarRes.status).toBe(200)
      expect(sarRes.body.totals).toMatchObject({ supplierCredit: '3.45' })
      expect((sarRes.body.lines as Array<Record<string, unknown>>)[0]).toMatchObject({ tax: '0.45' })

      // Legacy taxBreakdown entry with `name` (and allocated_components = NULL).
      const legacyTaxPur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-TAX-NAME'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '10.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        lineTotal: '10.500',
        lineTaxAmount: '0.500',
        lineTaxRate: '5.00',
        lineTaxBreakdown: [{ name: 'VAT', rate: 5, amount: '0.500', accountId: null, includedInPrice: false }],
        allocatedComponents: null,
      })

      loginAs({ tenant: tenantA })
      const legacyTaxRes = await callPurchasePreview(legacyTaxPur.purchaseId, {
        uomContractVersion: 1,
        items: [{ originalPurchaseItemId: legacyTaxPur.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '12' }],
      })
      expect(legacyTaxRes.status).toBe(200)
      const legacyTaxLine = (legacyTaxRes.body.lines as Array<Record<string, unknown>>)[0]
      expect((legacyTaxLine.taxBreakdown as Array<Record<string, unknown>>)[0]).toMatchObject({
        taxName: 'VAT',
        name: 'VAT',
      })
    })

    it('rejects gift card sale line returns with 400 GIFT_CARD_NOT_RETURNABLE even when itemId mismatches', async () => {
      const pcsUnitId = (await pg.query<{ id: string }>(
        `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
         VALUES ($1, 'pcs', 'pcs', 'pcs')
         ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
         RETURNING id`,
        [tenantA.tenantId],
      )).rows[0].id
      const { giftCardItemId, giftCardBaseMappingId } = await pg.transaction(async (tx) => {
        const id = (await tx.query<{ id: string }>(
          `INSERT INTO items (
             tenant_id, name, sku, unit, selling_price, cost_price,
             track_stock, requires_whole_quantity, is_gift_card, is_active
           ) VALUES ($1, 'Fixture Gift Card', 'GC-FIX-1', 'pcs', '10.000', '0.000', true, true, true, true)
           RETURNING id`,
          [tenantA.tenantId],
        )).rows[0].id
        await tx.query(
          'DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
          [tenantA.tenantId, id],
        )
        const mappingId = (await tx.query<{ id: string }>(
          `INSERT INTO item_units (
             tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
             is_base, allow_purchase, allow_sale, allow_consumption,
             is_default_purchase, is_default_sale, is_active, version
           ) VALUES ($1, $2, $3, '1', '1.0000', true, true, true, false, false, true, true, 1)
           RETURNING id`,
          [tenantA.tenantId, id, pcsUnitId],
        )).rows[0].id
        return { giftCardItemId: id, giftCardBaseMappingId: mappingId }
      })

      const giftCardFixture: ReferenceFixture = {
        itemId: giftCardItemId,
        baseUnitId: pcsUnitId,
        cartonUnitId: null,
        gramUnitId: null,
        baseMappingId: giftCardBaseMappingId,
        cartonMappingId: null,
        gramMappingId: null,
        serialIds: [],
      }

      const gcSale = await seedSale(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        invoiceNo: nextNo('INV-GC'),
        item: giftCardFixture,
        unitId: giftCardBaseMappingId,
        unitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantity: '1.000',
        baseQuantity: '1.000',
        unitPrice: '10.000',
        total: '10.000',
        lineCogs: '0.000',
      })

      loginAs({ tenant: tenantA })
      const matchingItemRes = await callSalePreview(gcSale.saleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: gcSale.saleItemId, itemId: giftCardItemId, itemUnitId: giftCardBaseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(matchingItemRes.status).toBe(400)
      expect(matchingItemRes.body.code).toBe('GIFT_CARD_NOT_RETURNABLE')

      const mismatchItemRes = await callSalePreview(gcSale.saleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: gcSale.saleItemId, itemId: wdA.itemId, itemUnitId: giftCardBaseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(mismatchItemRes.status).toBe(400)
      expect(mismatchItemRes.body.code).toBe('GIFT_CARD_NOT_RETURNABLE')
    })
  })

  describe('Round 4 regressions: final non-loyalty settlement, tip exclusion, and SC5 content-type', () => {
    it('settles final non-loyalty return remainder (7.501) and excludes tip on full return (13.000)', async () => {
      // Sub-case 1: non-loyalty sale with service_charge (1.000) + delivery_fee_charged (2.000) = 13.000,
      // prior return refunded 5.499 (0.500 service reversal) -> final 1 unit must settle 7.501.
      const settleSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           restaurant_bill_part_id,
           subtotal, discount_amount, tax_amount,
           service_amount, service_base, service_rate_bps, service_policy_revision,
           delivery_fee_charged, tip_amount,
           total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           NULL,
           '10.000', '0.000', '0.000',
           '1.000', '10.000', 1000, 1,
           '2.000', '0.000',
           '13.000', '13.000', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-R4-SET'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id
      const settleGoodsLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '2.000', '5.000', '10.000',
           '0.000', '0.000', '0.00', '4.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
         ) RETURNING id`,
        [tenantA.tenantId, settleSaleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, line_kind, item_id, item_name, quantity, unit_price, total,
           discount, tax, tax_amount, tax_rate, tax_template_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, 'service_charge', NULL, 'Service Charge', '1.000', '1.000', '1.000',
           '0.000', '0.000', '0.000', '0.00', NULL, NULL, NULL,
           NULL, NULL, NULL, NULL,
           NULL, NULL, NULL
         )`,
        [tenantA.tenantId, settleSaleId],
      )
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '13.000', '13.000', 'cash', 0)`,
        [tenantA.tenantId, settleSaleId, tenantA.branchId],
      )

      const priorReturnSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id, original_branch_id,
           restaurant_bill_part_id,
           subtotal, discount_amount, tax_amount,
           service_amount,
           total, paid_amount, status, is_return, return_against
         ) VALUES (
           $1, $2, $3, $4, $5, $5,
           NULL,
           '-5.000', '0.000', '0.000',
           '0.500',
           '-5.499', '-5.499', 'completed', true, $6
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('RET-R4-SET'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId, settleSaleId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '-1.000', '5.000', '-5.000',
           '0.000', '0.000', '0.00', $4, NULL, '2.000',
           $5, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '-1.000'
         )`,
        [tenantA.tenantId, priorReturnSaleId, wdA.itemId, settleGoodsLineId, wdA.baseMappingId],
      )
      await pg.query(
        `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, branch_id, amount, method)
         VALUES ($1, $2, $3, $4, '5.499', 'cash')`,
        [tenantA.tenantId, priorReturnSaleId, settleSaleId, tenantA.branchId],
      )

      // Sub-case 2: same sale with tip_amount = 1.000 (total 14.000), no prior returns -> full return excludes tip (13.000).
      const tipSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           restaurant_bill_part_id,
           subtotal, discount_amount, tax_amount,
           service_amount, service_base, service_rate_bps, service_policy_revision,
           delivery_fee_charged, tip_amount,
           total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           NULL,
           '10.000', '0.000', '0.000',
           '1.000', '10.000', 1000, 1,
           '2.000', '1.000',
           '14.000', '14.000', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-R4-TIP'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id
      const tipGoodsLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '2.000', '5.000', '10.000',
           '0.000', '0.000', '0.00', '4.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
         ) RETURNING id`,
        [tenantA.tenantId, tipSaleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, line_kind, item_id, item_name, quantity, unit_price, total,
           discount, tax, tax_amount, tax_rate, tax_template_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, 'service_charge', NULL, 'Service Charge', '1.000', '1.000', '1.000',
           '0.000', '0.000', '0.000', '0.00', NULL, NULL, NULL,
           NULL, NULL, NULL, NULL,
           NULL, NULL, NULL
         )`,
        [tenantA.tenantId, tipSaleId],
      )
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '14.000', '14.000', 'cash', 0)`,
        [tenantA.tenantId, tipSaleId, tenantA.branchId],
      )

      loginAs({ tenant: tenantA })
      const settleRes = await callSalePreview(settleSaleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: settleGoodsLineId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' }],
      })
      expect(settleRes.status).toBe(200)
      expect(settleRes.body.totals).toMatchObject({ netRefund: '7.501' })
      expect(settleRes.body.tenderCaps).toMatchObject({ moneyTotal: '7.501' })

      const tipRes = await callSalePreview(tipSaleId, {
        uomContractVersion: 1,
        items: [{ originalSaleItemId: tipGoodsLineId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '2' }],
      })
      expect(tipRes.status).toBe(200)
      expect(tipRes.body.totals).toMatchObject({ netRefund: '13.000' })
      expect(tipRes.body.tenderCaps).toMatchObject({ moneyTotal: '13.000' })
    })

    it('enforces validateBody SC5 Content-Type check with 415 on both return-preview routes', async () => {
      const sale = await seedSale(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        invoiceNo: nextNo('INV-R4-CT'),
        item: wdA,
        unitId: wdA.baseMappingId,
        unitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantity: '1.000',
        baseQuantity: '1.000',
        unitPrice: '5.000',
        total: '5.000',
        lineCogs: '2.000',
      })
      const pur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-R4-CT'),
        item: wdA,
        unitId: wdA.baseMappingId,
        unitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantity: '1.000',
        baseQuantity: '1.000',
        unitPrice: '2.000',
        total: '2.000',
      })

      loginAs({ tenant: tenantA })
      const saleRes = await postSaleReturnPreview(
        new NextRequest(`http://localhost/api/sales/${sale.saleId}/return-preview`, {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{}',
        }),
        { params: Promise.resolve({ id: sale.saleId }) },
      )
      expect(saleRes.status).toBe(415)

      const purRes = await postPurchaseReturnPreview(
        new NextRequest(`http://localhost/api/purchases/${pur.purchaseId}/return-preview`, {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{}',
        }),
        { params: Promise.resolve({ id: pur.purchaseId }) },
      )
      expect(purRes.status).toBe(415)
    })
  })

  describe('Codex P2 regressions: purchase allocatedComponents discounts & loyalty component consistency', () => {
    it('allocates purchase allocatedComponents line discounts without losing them (PRRT_kwDOWEI51s7IcEfk case 1)', async () => {
      const pur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-P2-C1'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '8.400',
        subtotal: '8.000',
        taxAmount: '0.400',
        total: '8.400',
        lineTotal: '8.400',
        lineTaxAmount: '0.400',
        lineTaxRate: '5.00',
        lineTaxBreakdown: [
          { taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: 0.4 },
        ],
        allocatedComponents: basis(
          '8.400',
          'KWD',
          '0.400',
          [{ taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: '0.400' }],
          { line: '0.400', document: '0.000' },
        ),
      })

      loginAs({ tenant: tenantA })
      const res = await callPurchasePreview(pur.purchaseId, {
        uomContractVersion: 1,
        items: [
          {
            originalPurchaseItemId: pur.purchaseItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '6',
          },
        ],
      })
      expect(res.status).toBe(200)
      const line = (res.body.lines as Array<Record<string, unknown>>)[0]
      expect(line).toMatchObject({
        gross: '2.100',
        discount: '0.100',
        invoiceDiscount: '0.000',
        tax: '0.100',
        exclusiveTax: '0.100',
        supplierCredit: '2.100',
      })
      expect(line.components).toMatchObject({
        gross: '2.100',
        discount: '0.100',
        invoiceDiscount: '0.000',
        tax: '0.100',
        exclusiveTax: '0.100',
      })
      expect(line.remainingComponentsAfter).toMatchObject({
        gross: '6.300',
        discount: '0.300',
        invoiceDiscount: '0.000',
        tax: '0.300',
        exclusiveTax: '0.300',
      })
      expect(res.body.totals).toMatchObject({
        supplierCredit: '2.100',
        gross: '2.100',
        discount: '0.100',
        invoiceDiscount: '0.000',
        tax: '0.100',
        exclusiveTax: '0.100',
      })
      expect((res.body.totals as Record<string, unknown>).components).toMatchObject({
        gross: '2.100',
        discount: '0.100',
        invoiceDiscount: '0.000',
        tax: '0.100',
        exclusiveTax: '0.100',
      })
    })

    it('reconciles line + document discounts with a prior return lacking allocated_components (PRRT_kwDOWEI51s7IcEfk case 2)', async () => {
      const pur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-P2-C2'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '8.400',
        subtotal: '8.000',
        taxAmount: '0.400',
        total: '8.400',
        lineTotal: '8.400',
        lineTaxAmount: '0.400',
        lineTaxRate: '5.00',
        lineTaxBreakdown: [
          { taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: 0.4 },
        ],
        allocatedComponents: basis(
          '8.400',
          'KWD',
          '0.400',
          [{ taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: '0.400' }],
          { line: '0.200', document: '0.200' },
        ),
      })

      const priorReturnPurchaseId = (await pg.query<{ id: string }>(
        `INSERT INTO purchases (
           tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
           subtotal, tax_amount, total, paid_amount, status, is_return, return_against
         ) VALUES ($1, $2, $3, $4, $5, '-2.000', '-0.100', '-2.100', '0.000', 'pending', true, $6)
         RETURNING id`,
        [tenantA.tenantId, nextNo('RET-P2-C2'), tenantA.supplierId, tenantA.warehouseId, tenantA.branchId, pur.purchaseId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO purchase_items (
           tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
           tax, tax_rate, tax_amount, original_purchase_item_id, stock_posted, allocated_components,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '-6.000', '0.350', '-2.100',
           '0.000', '5.00', '-0.100', $4, true, NULL,
           $5, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '-6.000'
         )`,
        [tenantA.tenantId, priorReturnPurchaseId, wdA.itemId, pur.purchaseItemId, wdA.baseMappingId],
      )

      loginAs({ tenant: tenantA })
      const res = await callPurchasePreview(pur.purchaseId, {
        uomContractVersion: 1,
        items: [
          {
            originalPurchaseItemId: pur.purchaseItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '18',
          },
        ],
      })
      expect(res.status).toBe(200)
      const line = (res.body.lines as Array<Record<string, unknown>>)[0]
      expect(line).toMatchObject({
        gross: '6.300',
        discount: '0.150',
        invoiceDiscount: '0.150',
        tax: '0.300',
        supplierCredit: '6.300',
      })
      expect(line.remainingComponentsAfter).toMatchObject({
        gross: '0.000',
        discount: '0.000',
        invoiceDiscount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
      })
    })

    it('preserves exact totals for 3 pcs / 2 fils subtotal / 1 fil line discount with repeated 1-pc entries (PRRT_kwDOWEI51s7IcEfk case 3)', async () => {
      const pur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-P2-C3'),
        item: wdA,
        unitId: wdA.baseMappingId,
        unitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantity: '3.000',
        baseQuantity: '3.000',
        unitPrice: '0.001',
        total: '0.001',
        allocatedComponents: basis('0.002', 'KWD', '0.000', null, { line: '0.001', document: '0.000' }),
      })

      loginAs({ tenant: tenantA })
      const res = await callPurchasePreview(pur.purchaseId, {
        uomContractVersion: 1,
        items: [
          { originalPurchaseItemId: pur.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
          { originalPurchaseItemId: pur.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
          { originalPurchaseItemId: pur.purchaseItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '1' },
        ],
      })
      expect(res.status).toBe(200)
      const totals = res.body.totals as Record<string, unknown>
      expect(totals.supplierCredit).toBe('0.001')
      expect(totals.gross).toBe('0.002')
      expect(totals.discount).toBe('0.001')
      expect(totals.invoiceDiscount).toBe('0.000')
    })

    it('keeps loyalty consistent across line, components, remainingComponentsAfter, repeated entries, and prior returns (PRRT_kwDOWEI51s7IcEfo)', async () => {
      const sale = await seedSale(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        invoiceNo: nextNo('INV-P2-LOY'),
        item: wdA,
        unitId: wdA.cartonMappingId!,
        unitCode: 'carton',
        conversionFactor: '24.000000000',
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '10.000',
        subtotal: '10.000',
        total: '8.000',
        paidAmount: '8.000',
        lineTotal: '10.000',
        lineCogs: '6.000',
        tenders: [{ method: 'cash', amount: '8.000', sortOrder: 0 }],
      })
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -200, 300, $3, 'Fixture loyalty component consistency')`,
        [tenantA.tenantId, tenantA.customerId, sale.saleId],
      )

      loginAs({ tenant: tenantA })

      // Half return (12 pcs).
      const half = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: sale.saleItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '12',
          },
        ],
      })
      expect(half.status).toBe(200)
      const halfLine = (half.body.lines as Array<Record<string, unknown>>)[0]
      const halfTotals = half.body.totals as Record<string, unknown>
      expect(halfLine.loyalty).toBe('1.000')
      expect((halfLine.components as Record<string, unknown>).loyalty).toBe('1.000')
      expect((halfLine.remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('1.000')
      expect(halfLine.netRefund).toBe('4.000')
      expect(halfTotals.loyalty).toBe('1.000')
      expect((halfTotals.components as Record<string, unknown>).loyalty).toBe('1.000')
      expect(halfTotals.netRefund).toBe('4.000')

      // Repeated same-line entries (6 + 6 pcs in one request).
      const repeated = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [
          { originalSaleItemId: sale.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '6' },
          { originalSaleItemId: sale.saleItemId, itemId: wdA.itemId, itemUnitId: wdA.baseMappingId, unitVersion: 1, quantity: '6' },
        ],
      })
      expect(repeated.status).toBe(200)
      const repLines = repeated.body.lines as Array<Record<string, unknown>>
      const repTotals = repeated.body.totals as Record<string, unknown>
      expect(repLines[0].loyalty).toBe('0.500')
      expect((repLines[0].components as Record<string, unknown>).loyalty).toBe('0.500')
      expect((repLines[0].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('1.500')
      expect(repLines[1].loyalty).toBe('0.500')
      expect((repLines[1].components as Record<string, unknown>).loyalty).toBe('0.500')
      expect((repLines[1].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('1.000')
      expect(repTotals.loyalty).toBe('1.000')
      expect((repTotals.components as Record<string, unknown>).loyalty).toBe('1.000')

      // Seed prior return of 12 pcs (subtotal = -5.000, total = -4.000, returned_cogs = 3.000, cash refund = 4.000).
      const priorReturnSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id, original_branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, return_against
         ) VALUES ($1, $2, $3, $4, $5, $5, '-5.000', '0.000', '0.000', '-4.000', '-4.000', 'completed', true, $6)
         RETURNING id`,
        [tenantA.tenantId, nextNo('RET-P2-LOY'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId, sale.saleId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '-12.000', '0.417', '-5.000',
           '0.000', '0.000', '0.00', $4, NULL, '3.000',
           $5, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '-12.000'
         )`,
        [tenantA.tenantId, priorReturnSaleId, wdA.itemId, sale.saleItemId, wdA.baseMappingId],
      )
      await pg.query(
        `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, branch_id, amount, method)
         VALUES ($1, $2, $3, $4, '4.000', 'cash')`,
        [tenantA.tenantId, priorReturnSaleId, sale.saleId, tenantA.branchId],
      )

      // Preview remaining 12 pcs.
      const remaining = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: sale.saleItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '12',
          },
        ],
      })
      expect(remaining.status).toBe(200)
      const remLine = (remaining.body.lines as Array<Record<string, unknown>>)[0]
      const remTotals = remaining.body.totals as Record<string, unknown>
      expect(remLine.loyalty).toBe('1.000')
      expect((remLine.components as Record<string, unknown>).loyalty).toBe('1.000')
      expect((remLine.remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('0.000')
      expect(remTotals.loyalty).toBe('1.000')
      expect((remTotals.components as Record<string, unknown>).loyalty).toBe('1.000')
    })

    it('accepts a partial-bill rounded allocatedComponents snapshot from cost.ts:allocate (PR #442 Codex P2 R2)', async () => {
      const roundedAllocated = allocate(
        basis(
          '1.000',
          'KWD',
          '0.050',
          [{ taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: '0.050' }],
          { line: '0.050', document: '0.000' },
        ),
        '3.000',
        [],
        '1.000',
      )
      expect(roundedAllocated).toMatchObject({
        subtotal: '0.333',
        discounts: { line: '0.017', document: '0.000' },
        netSubtotal: '0.317',
        total: '0.334',
        eligibleCost: '0.317',
      })
      expect(roundedAllocated.taxComponents[0]?.amount).toBe('0.017')

      const pur = await seedPurchase(tenantA, {
        branchId: tenantA.branchId,
        warehouseId: tenantA.warehouseId,
        purchaseNo: nextNo('PUR-P2-R2-RND'),
        item: wdA,
        unitId: wdA.baseMappingId,
        unitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantity: '1.000',
        baseQuantity: '1.000',
        unitPrice: '0.334',
        subtotal: '0.317',
        taxAmount: '0.017',
        total: '0.334',
        lineTotal: '0.334',
        lineTaxAmount: '0.017',
        lineTaxRate: '5.00',
        lineTaxBreakdown: [
          { taxName: 'VAT', taxComponentId: null, rate: 5, includedInPrice: false, accountId: null, amount: 0.017 },
        ],
        allocatedComponents: roundedAllocated,
      })

      loginAs({ tenant: tenantA })
      const res = await callPurchasePreview(pur.purchaseId, {
        uomContractVersion: 1,
        items: [
          {
            originalPurchaseItemId: pur.purchaseItemId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          },
        ],
      })
      expect(res.status).toBe(200)
      const line = (res.body.lines as Array<Record<string, unknown>>)[0]
      expect(line.supplierCredit).toBe('0.334')
      expect(line.gross).toBe('0.333')
      expect(line.discount).toBe('0.017')
      expect(line.invoiceDiscount).toBe('0.000')
      expect(line.tax).toBe('0.017')
      expect(line.remainingComponentsAfter).toEqual({
        gross: '0.000',
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.000',
        loyalty: '0.000',
      })
    })

    it('zeros remaining loyalty on both lines when returning a two-line loyalty sale in reverse order (PR #442 Codex P2 R2)', async () => {
      const saleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES ($1, $2, $3, $4, $5, '0.002', '0.000', '0.000', '0.001', '0.001', 'completed', false)
         RETURNING id`,
        [tenantA.tenantId, nextNo('INV-P2-R2-LOY'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id

      const lineAId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '0.001', '0.001',
           '0.000', '0.000', '0.00', '0.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
         ) RETURNING id`,
        [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id

      const lineBId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture Other', '1.000', '0.001', '0.001',
           '0.000', '0.000', '0.00', '0.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
         ) RETURNING id`,
        [tenantA.tenantId, saleId, otherItemA.itemId, otherItemA.baseMappingId],
      )).rows[0].id

      await pg.query(
        `INSERT INTO payments (
           tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order
         ) VALUES ($1, $2, $3, '0.001', '0.001', 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -1, 99, $3, 'Fixture two-line reverse-order loyalty')`,
        [tenantA.tenantId, tenantA.customerId, saleId],
      )

      // Order deterministically against previewSaleReturn's ORDER BY sale_items.id ASC
      // so the request always submits [secondById, firstById] (reverse DB order).
      const ordered = [
        { originalSaleItemId: lineAId, item: wdA },
        { originalSaleItemId: lineBId, item: otherItemA },
      ].sort((x, y) => (x.originalSaleItemId < y.originalSaleItemId ? -1 : x.originalSaleItemId > y.originalSaleItemId ? 1 : 0))

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(saleId, {
        uomContractVersion: 1,
        items: [ordered[1], ordered[0]].map((entry) => ({
          originalSaleItemId: entry.originalSaleItemId,
          itemId: entry.item.itemId,
          itemUnitId: entry.item.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        })),
      })
      expect(res.status).toBe(200)
      const totals = res.body.totals as Record<string, unknown>
      const lines = res.body.lines as Array<Record<string, unknown>>
      expect(totals.loyalty).toBe('0.001')
      expect((totals.components as Record<string, unknown>).loyalty).toBe('0.001')
      expect((lines[0].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('0.000')
      expect((lines[1].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('0.000')
    })

    it('attributes delivery-fee-absorbed loyalty to totals without deducting it from the cash-paid goods line (PR #442 Codex P2 R3)', async () => {
      const saleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           restaurant_bill_part_id, delivery_fee_charged,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           NULL, '2.000',
           '1.000', '0.000', '0.000', '1.000', '1.000', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-P2-R3-FEE'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id

      const lineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD', '1.000', '1.000', '1.000',
           '0.000', '0.000', '0.00', '0.500', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
         ) RETURNING id`,
        [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id

      await pg.query(
        `INSERT INTO payments (
           tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order
         ) VALUES ($1, $2, $3, '1.000', '1.000', 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -200, 100, $3, 'Fixture delivery-fee loyalty regression')`,
        [tenantA.tenantId, tenantA.customerId, saleId],
      )

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(saleId, {
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: lineId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          },
        ],
      })
      expect(res.status).toBe(200)
      const lines = res.body.lines as Array<Record<string, unknown>>
      const totals = res.body.totals as Record<string, unknown>
      const tenderCaps = res.body.tenderCaps as Record<string, unknown>
      expect(lines[0].loyalty).toBe('0.000')
      expect((lines[0].components as Record<string, unknown>).loyalty).toBe('0.000')
      expect(lines[0].netRefund).toBe('1.000')
      expect(lines[0].refund).toBe('1.000')
      expect((lines[0].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('0.000')
      expect(totals.loyalty).toBe('2.000')
      expect((totals.components as Record<string, unknown>).loyalty).toBe('2.000')
      expect(totals.netRefund).toBe('1.000')
      expect(tenderCaps.moneyTotal).toBe('1.000')
    })

    it('keeps loyalty and refund at zero when returning a free line on a loyalty-redeemed sale (PR #442 Codex P2 R4)', async () => {
      const saleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES (
           $1, $2, $3, $4, $5,
           '10.000', '0.000', '0.000', '4.999', '4.999', 'completed', false
         ) RETURNING id`,
        [tenantA.tenantId, nextNo('INV-P2-R4-FREE'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id

      const freeLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture WD Free', '2.000', '0.000', '0.000',
           '0.000', '0.000', '0.00', '0.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '2.000'
         ) RETURNING id`,
        [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
      )).rows[0].id

      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES (
           $1, $2, $3, 'Fixture Other Paid', '1.000', '10.000', '10.000',
           '0.000', '0.000', '0.00', '5.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
         )`,
        [tenantA.tenantId, saleId, otherItemA.itemId, otherItemA.baseMappingId],
      )

      await pg.query(
        `INSERT INTO payments (
           tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order
         ) VALUES ($1, $2, $3, '4.999', '4.999', 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO loyalty_transactions (tenant_id, customer_id, type, points, balance_after, sale_id, notes)
         VALUES ($1, $2, 'redeem', -500, 100, $3, 'Fixture free-line loyalty regression')`,
        [tenantA.tenantId, tenantA.customerId, saleId],
      )

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(saleId, {
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: freeLineId,
            itemId: wdA.itemId,
            itemUnitId: wdA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          },
        ],
      })
      expect(res.status).toBe(200)
      const lines = res.body.lines as Array<Record<string, unknown>>
      const totals = res.body.totals as Record<string, unknown>
      expect(lines[0].loyalty).toBe('0.000')
      expect((lines[0].components as Record<string, unknown>).loyalty).toBe('0.000')
      expect((lines[0].remainingComponentsAfter as Record<string, unknown>).loyalty).toBe('0.000')
      expect(lines[0].netRefund).toBe('0.000')
      expect(totals.loyalty).toBe('0.000')
      expect((totals.components as Record<string, unknown>).loyalty).toBe('0.000')
      expect(totals.netRefund).toBe('0.000')
    })
  })

  describe('SAL-P06-GIFT R5: the return preview of a discounted mixed invoice', () => {
    /** The gift-card item of this suite's company: the face sells at 10.999. */
    async function seedGiftItem(sku: string): Promise<string> {
      return (await pg.query<{ id: string }>(
        `INSERT INTO items (
           tenant_id, name, sku, unit, selling_price, cost_price,
           track_stock, requires_whole_quantity, is_gift_card, is_active
         ) VALUES ($1, 'Fixture Gift Card', $2, 'pcs', '10.999', '0.000', false, true, true, true)
         RETURNING id`,
        [tenantA.tenantId, sku],
      )).rows[0].id
    }

    /**
     * Seeds the two-line invoice of the owner decision: the face 10.999
     * beside the ordinary fractional 2.000, with the 0.200 invoice discount
     * on the ordinary line alone. The lines are stored structured — the way
     * the sale route stores them, with a unit snapshot and a line cost — and
     * the issued card is planted like issueGiftCardsForSale plants it.
     */
    async function seedMixedDiscountedSale(sku: string) {
      const giftItemId = await seedGiftItem(sku)
      const saleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES ($1, $2, $3, $4, $5, '12.999', '0.200', '0.000', '12.799', '12.799', 'completed', false)
         RETURNING id`,
        [tenantA.tenantId, nextNo('INV-MIX'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
      )).rows[0].id
      const giftLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs
         ) VALUES ($1, $2, $3, 'Fixture Gift Card', '1.000', '10.999', '10.999',
           '0.000', '0.000', '0.00', '0.000', NULL) RETURNING id`,
        [tenantA.tenantId, saleId, giftItemId],
      )).rows[0].id
      const ordinaryLineId = (await pg.query<{ id: string }>(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES ($1, $2, $3, 'Fixture Fractional', '1.000', '2.000', '2.000',
           '0.000', '0.000', '0.00', '0.000', NULL,
           $4, 'pcs', 'pcs', '1.000000000', '0.0010', 1, '1.000') RETURNING id`,
        [tenantA.tenantId, saleId, legacyItemA.itemId, legacyItemA.baseMappingId],
      )).rows[0].id
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, '12.799', '12.799', 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId],
      )
      await pg.query(
        `INSERT INTO gift_cards (tenant_id, card_number, initial_balance, current_balance, status, purchase_sale_id)
         VALUES ($1, $2, '10.999', '10.999', 'active', $3)`,
        [tenantA.tenantId, `GC-R5-${sku}`, saleId],
      )
      return { saleId, giftLineId, ordinaryLineId, giftItemId }
    }

    /**
     * Seeds an executed return exactly the way POST /api/sales persists it:
     * the header carries the negative subtotal and total with the invoice
     * discount the return settles, and the structured return line points at
     * its original line with the returned quantity, the negative line total
     * and the returned cost.
     */
    async function seedExecutedReturn(input: {
      originalSaleId: string
      originalSaleItemId: string
      itemId: string
      itemUnitId: string
      unitPrice: string
      quantity: string
      lineTotal: string
      subtotal: string
      discount: string
      total: string
    }): Promise<string> {
      const returnSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id, original_branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, return_against
         ) VALUES ($1, $2, $3, $4, $5, $5, $6, $7, '0.000', $8, '0.000', 'completed', true, $9)
         RETURNING id`,
        [
          tenantA.tenantId, nextNo('RET-MIX'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId,
          input.subtotal, input.discount, input.total, input.originalSaleId,
        ],
      )).rows[0].id
      await pg.query(
        `INSERT INTO sale_items (
           tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
           discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
           item_unit_id, unit_code, base_unit_code, conversion_factor,
           quantity_increment, unit_version, base_quantity
         ) VALUES ($1, $2, $3, 'Fixture Fractional', $4, $5, $6,
           '0.000', '0.000', '0.00', $7, NULL, '0.000',
           $8, 'pcs', 'pcs', '1.000000000', '0.0010', 1, $9)`,
        [
          tenantA.tenantId, returnSaleId, input.itemId, `-${input.quantity}`,
          input.unitPrice, `-${input.lineTotal}`, input.originalSaleItemId,
          input.itemUnitId, `-${input.quantity}`,
        ],
      )
      await pg.query(
        `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, branch_id, amount, method)
         VALUES ($1, $2, $3, $4, $5, 'cash')`,
        [tenantA.tenantId, returnSaleId, input.originalSaleId, tenantA.branchId, input.total.replace('-', '')],
      )
      return returnSaleId
    }

    function previewLineOf(res: { body: Record<string, unknown> }): Record<string, unknown> {
      return ((res.body.lines as Array<Record<string, unknown>>)[0])
    }

    it('previews the full return of the ordinary line at its discounted 1.800', async () => {
      const sale = await seedMixedDiscountedSale(`R5A-${nextNo('S').slice(-6)}`)
      loginAs({ tenant: tenantA })
      const res = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: sale.ordinaryLineId,
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      expect(res.status).toBe(200)
      const lines = res.body.lines as Array<Record<string, unknown>>
      expect(lines).toHaveLength(1)
      // The ordinary line refunds exactly the 2.000 it grossed minus the
      // 0.200 of the invoice discount it earned: 1.800. The old
      // whole-subtotal proration sent 1.969 back and trapped 0.031 of the
      // discount inside the face forever; neither may appear.
      expect(previewLineOf(res)).toMatchObject({ gross: '2.000', netRefund: '1.800' })
      expect(res.body.totals).toMatchObject({ netRefund: '1.800' })
      expect(lines[0].netRefund).not.toBe('1.969')
      expect(lines[0].netRefund).not.toBe('0.031')
    })

    it('previews the remaining 0.500 after an executed partial return of 0.500 with no snapshot refusal', async () => {
      const sale = await seedMixedDiscountedSale(`R5B-${nextNo('S').slice(-6)}`)
      // The executed first return of 0.500 of the ordinary line: 1.000 of the
      // line with the 0.100 share of the invoice discount it earned, 0.900
      // refunded — the shape POST /api/sales persists for this return.
      await seedExecutedReturn({
        originalSaleId: sale.saleId,
        originalSaleItemId: sale.ordinaryLineId,
        itemId: legacyItemA.itemId,
        itemUnitId: legacyItemA.baseMappingId,
        unitPrice: '2.000',
        quantity: '0.500',
        lineTotal: '1.000',
        subtotal: '-1.000',
        discount: '0.100',
        total: '-0.900',
      })

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: sale.ordinaryLineId,
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.baseMappingId,
          unitVersion: 1,
          quantity: '0.5',
        }],
      })
      // The second partial preview must succeed: a snapshot refusal
      // (UOM_SNAPSHOT_INVALID) after a valid executed partial return is the
      // regression this pins.
      expect(res.status).toBe(200)
      expect(res.body.code).toBeUndefined()
      const lines = res.body.lines as Array<Record<string, unknown>>
      expect(lines).toHaveLength(1)
      // The remaining 0.500 carries the remaining 0.100 of the discount: the
      // refund is the discounted 0.900, exactly like the first leg.
      expect(previewLineOf(res)).toMatchObject({ gross: '1.000', netRefund: '0.900' })
      expect(res.body.totals).toMatchObject({ netRefund: '0.900' })
    })

    it('keeps the per-line refunds of a two-line sequential return identical in both orders', async () => {
      // Two ordinary lines of 1.000 and 3.000 under a 0.001 invoice discount:
      // by the largest-remainder rule the mill sits on line B alone. Whatever
      // line returns first, every line must refund the same amount — no fil
      // of discount may transfer from one line to the other across the return
      // order, and the whole discount must come back exactly once.
      const buildTwoLineSale = async () => {
        const saleId = (await pg.query<{ id: string }>(
          `INSERT INTO sales (
             tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
             subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
           ) VALUES ($1, $2, $3, $4, $5, '4.000', '0.001', '0.000', '3.999', '3.999', 'completed', false)
           RETURNING id`,
          [tenantA.tenantId, nextNo('INV-MILL'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId],
        )).rows[0].id
        const lineAId = (await pg.query<{ id: string }>(
          `INSERT INTO sale_items (
             tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
             discount, tax_amount, tax_rate, line_cogs, returned_cogs,
             item_unit_id, unit_code, base_unit_code, conversion_factor,
             quantity_increment, unit_version, base_quantity
           ) VALUES ($1, $2, $3, 'Fixture WD', '1.000', '1.000', '1.000',
             '0.000', '0.000', '0.00', '0.000', NULL,
             $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000') RETURNING id`,
          [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
        )).rows[0].id
        const lineBId = (await pg.query<{ id: string }>(
          `INSERT INTO sale_items (
             tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
             discount, tax_amount, tax_rate, line_cogs, returned_cogs,
             item_unit_id, unit_code, base_unit_code, conversion_factor,
             quantity_increment, unit_version, base_quantity
           ) VALUES ($1, $2, $3, 'Fixture WD', '1.000', '3.000', '3.000',
             '0.000', '0.000', '0.00', '0.000', NULL,
             $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000') RETURNING id`,
          [tenantA.tenantId, saleId, wdA.itemId, wdA.baseMappingId],
        )).rows[0].id
        await pg.query(
          `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
           VALUES ($1, $2, $3, '3.999', '3.999', 'cash', 0)`,
          [tenantA.tenantId, saleId, tenantA.branchId],
        )
        return { saleId, lineAId, lineBId }
      }

      loginAs({ tenant: tenantA })

      // The clean invoice: line A refunds 1.000 and line B refunds 2.999 —
      // the mill of the discount sits on line B alone.
      const clean = await buildTwoLineSale()
      const cleanA = await callSalePreview(clean.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: clean.lineAId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      const cleanB = await callSalePreview(clean.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: clean.lineBId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      expect(cleanA.status).toBe(200)
      expect(cleanB.status).toBe(200)
      const aRefund = previewLineOf(cleanA).netRefund as string
      const bRefund = previewLineOf(cleanB).netRefund as string
      expect(aRefund).toBe('1.000')
      expect(bRefund).toBe('2.999')

      // Order one: A returns first (it carries no share of the mill), then B
      // is previewed.
      const firstA = await buildTwoLineSale()
      await seedExecutedReturn({
        originalSaleId: firstA.saleId,
        originalSaleItemId: firstA.lineAId,
        itemId: wdA.itemId,
        itemUnitId: wdA.baseMappingId,
        unitPrice: '1.000',
        quantity: '1.000',
        lineTotal: '1.000',
        subtotal: '-1.000',
        discount: '0.000',
        total: '-1.000',
      })
      const bAfterA = await callSalePreview(firstA.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: firstA.lineBId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      expect(bAfterA.status).toBe(200)
      expect(previewLineOf(bAfterA).netRefund).toBe('2.999')

      // Order two: B returns first (it takes the mill with it), then A is
      // previewed.
      const firstB = await buildTwoLineSale()
      await seedExecutedReturn({
        originalSaleId: firstB.saleId,
        originalSaleItemId: firstB.lineBId,
        itemId: wdA.itemId,
        itemUnitId: wdA.baseMappingId,
        unitPrice: '3.000',
        quantity: '1.000',
        lineTotal: '3.000',
        subtotal: '-3.000',
        discount: '0.001',
        total: '-2.999',
      })
      const aAfterB = await callSalePreview(firstB.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: firstB.lineAId,
          itemId: wdA.itemId,
          itemUnitId: wdA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      expect(aAfterB.status).toBe(200)
      expect(previewLineOf(aAfterB).netRefund).toBe('1.000')

      // No fils transferred across the return orders: every line refunds the
      // same amount in both orders and in the clean preview.
      expect(previewLineOf(bAfterA).netRefund).toBe(bRefund)
      expect(previewLineOf(aAfterB).netRefund).toBe(aRefund)
    })
  })

  describe('SAL-P06-GIFT R6: the stored discount, the mixed quantities and the fail-closed evidence', () => {
    /** The gift-card item of this suite's company: the face sells at 10.999. */
    async function seedGiftItem(sku: string): Promise<string> {
      return (await pg.query<{ id: string }>(
        `INSERT INTO items (
           tenant_id, name, sku, unit, selling_price, cost_price,
           track_stock, requires_whole_quantity, is_gift_card, is_active
         ) VALUES ($1, 'Fixture Gift Card', $2, 'pcs', '10.999', '0.000', false, true, true, true)
         RETURNING id`,
        [tenantA.tenantId, sku],
      )).rows[0].id
    }

    /**
     * Seeds a sale of the finding with structured lines and, for every line
     * flagged `gift`, the issued gift_cards row the sale leaves behind.
     */
    async function seedR6Sale(sku: string, opts: {
      subtotal: string
      discount: string
      total: string
      lines: Array<{
        itemId: string
        name: string
        unitPrice: string
        quantity: string
        total: string
        lineCogs: string
        gift?: boolean
      }>
    }) {
      const saleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, '0.000', $8, $8, 'completed', false)
         RETURNING id`,
        [tenantA.tenantId, nextNo('INV-R6'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId,
          opts.subtotal, opts.discount, opts.total],
      )).rows[0].id
      const lineIds: string[] = []
      for (const line of opts.lines) {
        const inserted = line.gift === true
          ? (await pg.query<{ id: string }>(
              `INSERT INTO sale_items (
                 tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
                 discount, tax_amount, tax_rate, line_cogs, returned_cogs
               ) VALUES ($1, $2, $3, $4, $5, $6, $7,
                 '0.000', '0.000', '0.00', $8, NULL) RETURNING id`,
              [tenantA.tenantId, saleId, line.itemId, line.name, line.quantity, line.unitPrice, line.total, line.lineCogs],
            )).rows[0].id
          : (await pg.query<{ id: string }>(
              `INSERT INTO sale_items (
                 tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
                 discount, tax_amount, tax_rate, line_cogs, returned_cogs,
                 item_unit_id, unit_code, base_unit_code, conversion_factor,
                 quantity_increment, unit_version, base_quantity
               ) VALUES ($1, $2, $3, $4, $5, $6, $7,
                 '0.000', '0.000', '0.00', $8, NULL,
                 $9, 'pcs', 'pcs', '1.000000000', '0.0010', 1, $5) RETURNING id`,
              [tenantA.tenantId, saleId, line.itemId, line.name, line.quantity, line.unitPrice, line.total,
                line.lineCogs, legacyItemA.baseMappingId],
            )).rows[0].id
        lineIds.push(inserted)
      }
      await pg.query(
        `INSERT INTO payments (tenant_id, sale_id, branch_id, amount, applied_amount, method, sort_order)
         VALUES ($1, $2, $3, $4, $4, 'cash', 0)`,
        [tenantA.tenantId, saleId, tenantA.branchId, opts.total],
      )
      const giftLineIndex = opts.lines.findIndex((line) => line.gift === true)
      if (giftLineIndex >= 0) {
        await pg.query(
          `INSERT INTO gift_cards (tenant_id, card_number, initial_balance, current_balance, status, purchase_sale_id)
           VALUES ($1, $2, $3, $3, 'active', $4)`,
          [tenantA.tenantId, `GC-R6-${sku}`, opts.lines[giftLineIndex].unitPrice, saleId],
        )
      }
      return { saleId, lineIds }
    }

    /** Seeds an executed return the way POST /api/sales persists it. */
    async function seedR6PriorReturn(input: {
      originalSaleId: string
      lines: Array<{ originalSaleItemId: string; itemId: string; quantity: string; unitPrice: string; lineTotal: string }>
      subtotal: string
      discount: string
      total: string
    }): Promise<void> {
      const returnSaleId = (await pg.query<{ id: string }>(
        `INSERT INTO sales (
           tenant_id, invoice_no, customer_id, warehouse_id, branch_id, original_branch_id,
           subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return, return_against
         ) VALUES ($1, $2, $3, $4, $5, $5, $6, $7, '0.000', $8, '0.000', 'completed', true, $9)
         RETURNING id`,
        [tenantA.tenantId, nextNo('RET-R6'), tenantA.customerId, tenantA.warehouseId, tenantA.branchId,
          input.subtotal, input.discount, input.total, input.originalSaleId],
      )).rows[0].id
      for (const line of input.lines) {
        await pg.query(
          `INSERT INTO sale_items (
             tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
             discount, tax_amount, tax_rate, original_sale_item_id, line_cogs, returned_cogs,
             item_unit_id, unit_code, base_unit_code, conversion_factor,
             quantity_increment, unit_version, base_quantity
           ) VALUES ($1, $2, $3, 'Fixture Fractional', $4, $5, $6,
             '0.000', '0.000', '0.00', $7, NULL, '0.000',
             $8, 'pcs', 'pcs', '1.000000000', '0.0010', 1, $4)`,
          [tenantA.tenantId, returnSaleId, line.itemId, `-${line.quantity}`, line.unitPrice,
            `-${line.lineTotal}`, line.originalSaleItemId, legacyItemA.baseMappingId],
        )
      }
      await pg.query(
        `INSERT INTO refunds (tenant_id, sale_id, original_sale_id, branch_id, amount, method)
         VALUES ($1, $2, $3, $4, $5, 'cash')`,
        [tenantA.tenantId, returnSaleId, input.originalSaleId, tenantA.branchId, input.total.replace('-', '')],
      )
    }

    function previewLineOf(res: { body: Record<string, unknown> }): Record<string, unknown> {
      return ((res.body.lines as Array<Record<string, unknown>>)[0])
    }

    it('previews the ordinary line of an over-discounted legacy invoice at its clamped 1.000', async () => {
      // A historical invoice written before gift cards were excluded from
      // discounts: the stored 3.000 discount exceeds the 2.000 the ordinary
      // line may carry. Reading it must never fail: the shares are clamped
      // and spread as the historical fallback, so the return of the ordinary
      // line previews exactly its discounted 1.000.
      const giftItemId = await seedGiftItem(`R6A-${nextNo('S').slice(-6)}`)
      const sale = await seedR6Sale(`R6A-${nextNo('S').slice(-6)}`, {
        subtotal: '12.000',
        discount: '3.000',
        total: '9.000',
        lines: [
          { itemId: giftItemId, name: 'Fixture Gift Card', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000', gift: true },
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '2.000', quantity: '1.000', total: '2.000', lineCogs: '0.000' },
        ],
      })

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: sale.lineIds[1],
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.baseMappingId,
          unitVersion: 1,
          quantity: '1',
        }],
      })
      expect(res.status).toBe(200)
      // The preview settles the stored over-discount exactly like
      // computeReturnAmount does for the same invoice (pinned in
      // return-amount-quantity.test.ts): 0.500 of the stored discount on the
      // ordinary line and a net refund of 1.500 — the two engines agree and
      // neither fails.
      expect(previewLineOf(res)).toMatchObject({
        gross: '2.000',
        invoiceDiscount: '0.500',
        netRefund: '1.500',
      })
      expect(res.body.totals).toMatchObject({ netRefund: '1.500' })
    })

    it('refuses the reclassified discounted line with GIFT_CARD_NOT_RETURNABLE and not a 500', async () => {
      // The ordinary line carried the whole 1.000 of the invoice discount
      // while it was ordinary. The catalogue reclassifies the item into a
      // gift card: the preview must refuse the line as a gift card — never a
      // 500 from the shares of a discount that exceeds the subtotal left
      // after the exclusion.
      const sale = await seedR6Sale(`R6B-${nextNo('S').slice(-6)}`, {
        subtotal: '10.000',
        discount: '1.000',
        total: '9.000',
        lines: [
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000' },
        ],
      })
      await pg.query('UPDATE items SET is_gift_card = true WHERE tenant_id = $1 AND id = $2',
        [tenantA.tenantId, legacyItemA.itemId])

      try {
        loginAs({ tenant: tenantA })
        const res = await callSalePreview(sale.saleId, {
          uomContractVersion: 1,
          items: [{
            originalSaleItemId: sale.lineIds[0],
            itemId: legacyItemA.itemId,
            itemUnitId: legacyItemA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        })
        expect(res.status).toBe(400)
        expect(res.body.code).toBe('GIFT_CARD_NOT_RETURNABLE')
      } finally {
        await pg.query('UPDATE items SET is_gift_card = false WHERE tenant_id = $1 AND id = $2',
          [tenantA.tenantId, legacyItemA.itemId])
      }
    })

    it('attributes the prior discount of a mixed-quantity return by the returned fraction', async () => {
      // The face 10.000 beside line A (1 of 10.000) and line B (1 of 10 at
      // 1.000 each), with the accepted shares 1.000 on each ordinary line.
      // The executed return took 1 of A (its whole share) and 1 of B (a
      // tenth of its share): the prior discount of the attribution is
      // 1.000 + 0.100, so the remaining 9 of B preview at exactly 9.000 less
      // the remaining 0.100 of the share — 8.100, the same number
      // computeReturnAmount settles, never the 8.550 of an equal split.
      const giftItemId = await seedGiftItem(`R6C-${nextNo('S').slice(-6)}`)
      const sale = await seedR6Sale(`R6C-${nextNo('S').slice(-6)}`, {
        subtotal: '30.000',
        discount: '2.000',
        total: '28.000',
        lines: [
          { itemId: giftItemId, name: 'Fixture Gift Card', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000', gift: true },
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000' },
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '1.000', quantity: '10.000', total: '10.000', lineCogs: '0.000' },
        ],
      })
      await seedR6PriorReturn({
        originalSaleId: sale.saleId,
        lines: [
          { originalSaleItemId: sale.lineIds[1], itemId: legacyItemA.itemId, quantity: '1.000', unitPrice: '10.000', lineTotal: '10.000' },
          { originalSaleItemId: sale.lineIds[2], itemId: legacyItemA.itemId, quantity: '1.000', unitPrice: '1.000', lineTotal: '1.000' },
        ],
        subtotal: '-11.000',
        discount: '1.100',
        total: '-9.900',
      })

      loginAs({ tenant: tenantA })
      const res = await callSalePreview(sale.saleId, {
        uomContractVersion: 1,
        items: [{
          originalSaleItemId: sale.lineIds[2],
          itemId: legacyItemA.itemId,
          itemUnitId: legacyItemA.baseMappingId,
          unitVersion: 1,
          quantity: '9',
        }],
      })
      expect(res.status).toBe(200)
      expect(res.body.code).toBeUndefined()
      expect(previewLineOf(res)).toMatchObject({ gross: '9.000', netRefund: '8.100' })
      expect(res.body.totals).toMatchObject({ netRefund: '8.100' })
    })

    it('keeps the state valid when a whole mixed-quantity pair is already returned', async () => {
      // The face 10.000 beside line A (1 of 10.000, share 1.000) and line B
      // (10 of 0.100, share 0.100): the executed return took both lines
      // whole. Both lines are exhausted, so a preview of either refuses the
      // request — but never with UOM_SNAPSHOT_INVALID: the prior attribution
      // of the mixed quantities stays inside every original line.
      const giftItemId = await seedGiftItem(`R6D-${nextNo('S').slice(-6)}`)
      const sale = await seedR6Sale(`R6D-${nextNo('S').slice(-6)}`, {
        subtotal: '11.000',
        discount: '1.100',
        total: '9.900',
        lines: [
          { itemId: giftItemId, name: 'Fixture Gift Card', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000', gift: true },
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000' },
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '0.100', quantity: '10.000', total: '1.000', lineCogs: '0.000' },
        ],
      })
      await seedR6PriorReturn({
        originalSaleId: sale.saleId,
        lines: [
          { originalSaleItemId: sale.lineIds[1], itemId: legacyItemA.itemId, quantity: '1.000', unitPrice: '10.000', lineTotal: '10.000' },
          { originalSaleItemId: sale.lineIds[2], itemId: legacyItemA.itemId, quantity: '10.000', unitPrice: '0.100', lineTotal: '1.000' },
        ],
        subtotal: '-11.000',
        discount: '1.100',
        total: '-9.900',
      })

      loginAs({ tenant: tenantA })
      for (const [index, quantity] of [[1, '1'], [2, '1']] as const) {
        const res = await callSalePreview(sale.saleId, {
          uomContractVersion: 1,
          items: [{
            originalSaleItemId: sale.lineIds[index],
            itemId: legacyItemA.itemId,
            itemUnitId: legacyItemA.baseMappingId,
            unitVersion: 1,
            quantity,
          }],
        })
        expect(res.status).toBe(400)
        expect(res.body.code).not.toBe('UOM_SNAPSHOT_INVALID')
      }
    })

    /**
     * Sol R7 P1 — RED baseline (preview side). The issued gift card and a
     * same-face ordinary line: moving the catalogue flag from the gift item
     * to the ordinary item lets the ordinary line absorb the issuance
     * evidence before the issued gift line is examined, so the preview
     * offers a 10.000 refund of the issued card. Desired: the preview of the
     * issued gift line refuses with GIFT_CARD_NOT_RETURNABLE.
     */
    it('red: previews a 10.000 refund of the issued gift card when the flag moves to the ordinary line', async () => {
      const sku = `R7-${nextNo('S').slice(-6)}`
      const giftItemId = await seedGiftItem(`R7-${nextNo('S').slice(-6)}`)
      // The item's insert trigger (uom_ensure_item_base) already created the
      // single allowed active base mapping; the UOM_BASE_INTEGRITY guard
      // forbids deleting it or adding a second one, so reuse it as-is.
      const [baseUnit] = (await pg.query<{ id: string; code: string }>(
        `SELECT m.id, u.code
           FROM item_units m
           JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
          WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base AND m.is_active
          LIMIT 1`,
        [tenantA.tenantId, giftItemId],
      )).rows
      const giftUnitId = baseUnit.id
      const unitCode = baseUnit.code
      const sale = await seedR6Sale(sku, {
        subtotal: '20.000',
        discount: '0.000',
        total: '20.000',
        lines: [
          { itemId: legacyItemA.itemId, name: 'Fixture Fractional', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000' },
          { itemId: giftItemId, name: 'Fixture Gift Card', unitPrice: '10.000', quantity: '1.000', total: '10.000', lineCogs: '0.000', gift: true },
        ],
      })
      await pg.query(
        `UPDATE sale_items SET item_unit_id = $3, unit_code = $4, base_unit_code = $4,
           conversion_factor = '1.000000000', quantity_increment = '1.0000', unit_version = 1, base_quantity = '1.000'
         WHERE tenant_id = $1 AND id = $2`,
        [tenantA.tenantId, sale.lineIds[1], giftUnitId, unitCode],
      )

      await pg.query('UPDATE items SET is_gift_card = false WHERE tenant_id = $1 AND id = $2',
        [tenantA.tenantId, giftItemId])
      await pg.query('UPDATE items SET is_gift_card = true WHERE tenant_id = $1 AND id = $2',
        [tenantA.tenantId, legacyItemA.itemId])

      try {
        loginAs({ tenant: tenantA })
        const res = await callSalePreview(sale.saleId, {
          uomContractVersion: 1,
          items: [{
            originalSaleItemId: sale.lineIds[1],
            itemId: giftItemId,
            itemUnitId: giftUnitId,
            unitVersion: 1,
            quantity: '1',
          }],
        })
        // Desired (post-fix) behavior: the issued gift line refuses.
        expect(res.status).toBe(400)
        expect(res.body.code).toBe('GIFT_CARD_NOT_RETURNABLE')
      } finally {
        await pg.query('UPDATE items SET is_gift_card = false WHERE tenant_id = $1 AND id = $2',
          [tenantA.tenantId, legacyItemA.itemId])
        await pg.query('UPDATE items SET is_gift_card = true WHERE tenant_id = $1 AND id = $2',
          [tenantA.tenantId, giftItemId])
      }
    })
  })
})
