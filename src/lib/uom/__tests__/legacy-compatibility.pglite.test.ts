/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, applyJournaledMigration, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { allocateFixture, issueFixture } from '@/lib/db/test-support/split-ancestry'
import {
  asAppUser,
  captureTenantSnapshot,
  createLegacyItem,
  createUomTenant,
  expectUnchanged,
  setStock,
  type LegacyItemInput,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import {
  parseCommercialUomRequest,
  parseCommercialUomRequestWithClient,
  resolveConsumptionRelationship,
  resolveItemUnits,
  type UomQueryable,
} from '@/lib/uom/resolve'
import {
  assertBaseQuantityAssertion,
  assertFactorAssertion,
  assertUnitVersionMatches,
  buildStructuredSnapshot,
  parseHeldSaleLine,
  parseStructuredLineSelection,
  readRootContractVersion,
  validateAcceptedSnapshot,
  validateLegacyRequestLines,
} from '@/lib/uom/snapshot'
import {
  parseConversionFactor,
  formatConversionFactor,
} from '@/lib/uom/decimal'
import {
  convertToBaseExact,
  formatBaseQuantity,
  parseBaseQuantityText,
  parseQuantity,
  requireInventoryQuantity,
} from '@/lib/uom/quantity'
import {
  allocateReturnEntitlement,
  amountFromMinor,
  lineTotalFromRate,
  minorFromAmount,
  resolveUnitPrice,
} from '@/lib/uom/money'
import { reconcileUnitsOfMeasure } from '@/lib/uom/reconciliation'
import { UOM_ERROR_STATUS, uomError, type UomErrorCode } from '@/lib/uom/errors'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { PUT as voidSaleRoute } from '@/app/api/sales/[id]/route'

jest.setTimeout(300000)

const MIGRATION = '0183_units_of_measure'

function one<T>(result: { rows: T[] }, label: string): T {
  const [row] = result.rows
  if (!row) throw new Error('Fixture returned no row: ' + label)
  return row
}

async function expectUomError(run: () => Promise<unknown>, code: UomErrorCode): Promise<void> {
  await expect(run()).rejects.toMatchObject({
    name: 'UomError',
    code,
    status: UOM_ERROR_STATUS[code],
  })
}

function expectUomCode(run: () => unknown, code: UomErrorCode): void {
  try {
    run()
    throw new Error('Expected refusal ' + code)
  } catch (error) {
    expect(error).toMatchObject({
      name: 'UomError',
      code,
      status: UOM_ERROR_STATUS[code],
    })
  }
}

const SNAPSHOT_COLUMNS = [
  'item_unit_id',
  'unit_code',
  'base_unit_code',
  'conversion_factor',
  'quantity_increment',
  'unit_version',
  'base_quantity',
] as const

function expectNoSnapshot(row: Record<string, unknown>): void {
  for (const column of SNAPSHOT_COLUMNS) expect(row[column]).toBeNull()
}

function amount(rateMinor: bigint, quantity: string): string {
  return lineTotalFromRate(
    { numerator: rateMinor, denominator: BigInt(1) },
    parseQuantity(quantity),
    'KWD',
  ).amount
}

function legacyBaseText(quantity: string): string {
  return formatBaseQuantity(parseBaseQuantityText(quantity).mills)
}

interface MappingRow {
  id: string
  unit_code: string
  conversion_factor: string
  quantity_increment: string
  version: number
  is_base: boolean
}

describe('legacy workflows and migration compatibility (T030, US8)', () => {
  let pg: PGlite
  let tenant: UomTenantFixture

  let itemW: string
  let itemH: string
  let itemO: string
  let itemL: string
  let itemM: string
  let itemSplit: string
  let itemF: string

  let baseW: MappingRow
  let baseH: MappingRow
  let baseF: MappingRow
  let cartonW: MappingRow
  let cartonH: MappingRow
  let cartonO: MappingRow
  let cartonL: MappingRow
  let cartonSplit: MappingRow

  let invoiceSaleId: string
  let invoiceLineId: string
  let invoiceMovementId: string
  let holdId: string
  let orderId: string
  let orderItemId: string
  let layawayId: string
  let layawayItemId: string
  let weighedSaleId: string
  let weighedLineId: string
  let splitOrderId: string
  let splitOrderItemId: string
  let splitSaleId: string
  let splitSaleLineId: string
  let splitPartLineId: string
  let recipeGramId: string
  let wasteLitreId: string
  let wasteGramId: string

  function client(): UomQueryable {
    return {
      async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
        const result = await pg.query<R>(text, params)
        return { rows: result.rows }
      },
    }
  }

  async function saleItemRow(id: string): Promise<Record<string, unknown>> {
    return one(await pg.query<Record<string, unknown>>(
      'SELECT * FROM sale_items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, id],
    ), 'sale item ' + id)
  }

  async function baseMapping(itemId: string): Promise<MappingRow> {
    return one(await pg.query<MappingRow>(
      `SELECT m.id, u.code AS unit_code, m.conversion_factor::text AS conversion_factor,
              m.quantity_increment::text AS quantity_increment, m.version, m.is_base
       FROM item_units m
       JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
       WHERE m.tenant_id = $1 AND m.item_id = $2 AND m.is_base`,
      [tenant.tenantId, itemId],
    ), 'base mapping ' + itemId)
  }

  async function addCarton(itemId: string, unitId: string): Promise<MappingRow> {
    const insertedId = one(await pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          is_active, version)
       VALUES ($1, $2, $3, 24, 1.0000, false, true, true, false, false, false, true, 1)
       RETURNING id`,
      [tenant.tenantId, itemId, unitId],
    ), 'carton mapping ' + itemId).id
    return one(await pg.query<MappingRow>(
      `SELECT m.id, u.code AS unit_code, m.conversion_factor::text AS conversion_factor,
              m.quantity_increment::text AS quantity_increment, m.version, m.is_base
       FROM item_units m
       JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
       WHERE m.tenant_id = $1 AND m.id = $2`,
      [tenant.tenantId, insertedId],
    ), 'carton mapping row ' + itemId)
  }

  beforeAll(async () => {
    pg = await createMigratedPglite({ until: '0182_service_deposits' })
    tenant = await createUomTenant(pg, 'uom-legacy-workflows')
    const item = (name: string, opts: Omit<LegacyItemInput, 'name'>) =>
      createLegacyItem(pg, tenant.tenantId, { name, ...opts })

    itemW = await item('Legacy W', { unit: 'pcs', sellingPrice: '0.350', costPrice: '0.250' })
    itemH = await item('Hold Item', { unit: 'pcs', sellingPrice: '3.000', costPrice: '1.000' })
    itemO = await item('Order Item', { unit: 'pcs', sellingPrice: '3.000', costPrice: '1.000' })
    itemL = await item('Layaway Item', { unit: 'pcs', sellingPrice: '3.000', costPrice: '1.000' })
    itemM = await item('Weighed Item', {
      unit: 'kg', sellingPrice: '2.400', costPrice: '1.200', isWeighable: true,
    })
    itemSplit = await item('Split Item', { unit: 'pcs', sellingPrice: '5.000', costPrice: '2.000' })
    itemF = await item('Flour', { unit: 'kg', sellingPrice: '1.200', costPrice: '1.200' })

    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemW, '48.000', '6.000')
    await pg.query(
      'UPDATE warehouse_stock SET min_stock = $1 WHERE tenant_id = $2 AND item_id = $3 AND warehouse_id = $4',
      ['12.000', tenant.tenantId, itemW, tenant.warehouseId],
    )
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemH, '10.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemO, '20.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemL, '20.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemM, '5.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemSplit, '20.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, itemF, '10.000')

    invoiceSaleId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, subtotal, total, paid_amount, status, created_by)
       VALUES ($1, 'INV-LEGACY-5', $2, 1.750, 1.750, 1.750, 'completed', $3) RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.userId],
    ), 'invoice sale').id
    invoiceLineId = one(await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy W', 5.000, 0.350, 1.750) RETURNING id`,
      [tenant.tenantId, invoiceSaleId, itemW],
    ), 'invoice line').id
    invoiceMovementId = one(await pg.query<{ id: string }>(
      `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity, reference_type, reference_id)
       VALUES ($1, $2, $3, $4, 'out', 5.000, 'sale', $5) RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId, itemW, invoiceSaleId],
    ), 'invoice movement').id

    holdId = one(await pg.query<{ id: string }>(
      `INSERT INTO held_sales (tenant_id, hold_number, branch_id, warehouse_id, cart_items, subtotal, held_by)
       VALUES ($1, 'HOLD-LEGACY-2', $2, $3, $4::jsonb, 6.000, $5) RETURNING id`,
      [
        tenant.tenantId, tenant.branchId, tenant.warehouseId,
        JSON.stringify([{ itemId: itemH, name: 'Hold Item', quantity: 2, unitPrice: '3.000', total: '6.000' }]),
        tenant.userId,
      ],
    ), 'hold').id

    orderId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total, status)
       VALUES ($1, 'SO-LEGACY-5', $2, $3, 15.000, 15.000, 'partially_fulfilled') RETURNING id`,
      [tenant.tenantId, tenant.warehouseId, tenant.customerId],
    ), 'sales order').id
    orderItemId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, fulfilled_quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Order Item', 5.000, 2.000, 3.000, 15.000) RETURNING id`,
      [tenant.tenantId, orderId, itemO],
    ), 'sales order item').id

    layawayId = one(await pg.query<{ id: string }>(
      `INSERT INTO layaways (tenant_id, layaway_no, customer_id, subtotal, total, deposit_amount, balance_due)
       VALUES ($1, 'LAY-LEGACY-4', $2, 12.000, 12.000, 0.000, 12.000) RETURNING id`,
      [tenant.tenantId, tenant.customerId],
    ), 'layaway').id
    layawayItemId = one(await pg.query<{ id: string }>(
      `INSERT INTO layaway_items (tenant_id, layaway_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Layaway Item', 4.000, 3.000, 12.000) RETURNING id`,
      [tenant.tenantId, layawayId, itemL],
    ), 'layaway item').id

    weighedSaleId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, subtotal, total, paid_amount, status, created_by)
       VALUES ($1, 'INV-WEIGH-1', $2, 0.840, 0.840, 0.840, 'completed', $3) RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.userId],
    ), 'weighed sale').id
    weighedLineId = one(await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Weighed Item', 0.350, 2.400, 0.840) RETURNING id`,
      [tenant.tenantId, weighedSaleId, itemM],
    ), 'weighed line').id

    splitOrderId = one(await pg.query<{ id: string }>(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id, order_type, subtotal, total)
       VALUES ($1, 'RO-SPLIT-LEGACY', $2, 'takeaway', 10.000, 10.000) RETURNING id`,
      [tenant.tenantId, tenant.branchId],
    ), 'split order').id
    splitOrderItemId = one(await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, 'Split Item', 2, 5.000) RETURNING id`,
      [tenant.tenantId, splitOrderId, itemSplit],
    ), 'split order item').id
    await pg.query(
      `WITH t AS (
         INSERT INTO restaurant_tables (tenant_id, name, status, current_order_id, occupied_at)
         VALUES ($1, 'T-LEGACY', 'occupied', $2, now()) RETURNING id
       )
       UPDATE restaurant_orders SET table_id = t.id, order_type = 'dine_in' FROM t
       WHERE restaurant_orders.tenant_id = $1 AND restaurant_orders.id = $2`,
      [tenant.tenantId, splitOrderId],
    )
    const splitPartId = await allocateFixture(pg, splitOrderId, tenant.userId)
    splitSaleId = one(await pg.query<{ id: string }>(issueFixture, [splitPartId, 'INV-SPLIT-LEGACY']), 'split sale').id
    const splitPartLine = one(await pg.query<{ id: string }>(
      `SELECT id FROM restaurant_bill_part_lines
       WHERE tenant_id = $1 AND part_id = $2 AND restaurant_order_item_id = $3`,
      [tenant.tenantId, splitPartId, splitOrderItemId],
    ), 'split part line')
    splitPartLineId = splitPartLine.id
    splitSaleLineId = one(await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          restaurant_bill_part_id, restaurant_branch_id, restaurant_order_id,
          restaurant_bill_part_line_id, restaurant_order_item_id)
       VALUES ($1, $2, $3, 'Split Item', 1.000, 5.000, 5.000, $4, $5, $6, $7, $8) RETURNING id`,
      [
        tenant.tenantId, splitSaleId, itemSplit, splitPartId, tenant.branchId,
        splitOrderId, splitPartLineId, splitOrderItemId,
      ],
    ), 'split sale line').id

    const recipeId = one(await pg.query<{ id: string }>(
      `INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Flour Recipe', $2) RETURNING id`,
      [tenant.tenantId, itemF],
    ), 'recipe').id
    recipeGramId = one(await pg.query<{ id: string }>(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
       VALUES ($1, $2, $3, 100.0000, 'g') RETURNING id`,
      [tenant.tenantId, recipeId, itemF],
    ), 'recipe ingredient').id
    wasteLitreId = one(await pg.query<{ id: string }>(
      `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason, cost_amount)
       VALUES ($1, $2, 0.5000, 'litre', 'spill', 0.120) RETURNING id`,
      [tenant.tenantId, itemF],
    ), 'waste litre').id
    wasteGramId = one(await pg.query<{ id: string }>(
      `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason, cost_amount)
       VALUES ($1, $2, 100.0000, 'g', 'overfill', 0.120) RETURNING id`,
      [tenant.tenantId, itemF],
    ), 'waste gram').id

    await pg.transaction(async (tx) => {
      await applyJournaledMigration(tx, MIGRATION)
    })

    baseW = await baseMapping(itemW)
    baseH = await baseMapping(itemH)
    baseF = await baseMapping(itemF)
    expect(baseW.is_base).toBe(true)
    expect(baseW.conversion_factor).toBe('1.000000000')
    expect(baseH.is_base).toBe(true)
    expect(baseF.unit_code).toBe('kg')

    const cartonUnitId = one(await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'carton', 'Carton', 'كرتون') RETURNING id`,
      [tenant.tenantId],
    ), 'carton unit').id
    cartonW = await addCarton(itemW, cartonUnitId)
    cartonH = await addCarton(itemH, cartonUnitId)
    cartonO = await addCarton(itemO, cartonUnitId)
    cartonL = await addCarton(itemL, cartonUnitId)
    cartonSplit = await addCarton(itemSplit, cartonUnitId)
  })

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('keeps a five-unit legacy invoice at five base units and 1.750 after a carton of 24 is configured', async () => asAppUser(pg, tenant.tenantId, async () => {
    const line = await saleItemRow(invoiceLineId)
    expect(line.quantity).toBe('5.000')
    expect(line.unit_price).toBe('0.350')
    expect(line.total).toBe('1.750')
    expectNoSnapshot(line)
    expect(legacyBaseText('5.000')).toBe('5.000')
    expect(amount(minorFromAmount('0.350', 'KWD'), '5')).toBe('1.750')

    const [carton] = await resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: cartonW.id, expectedVersion: 1, context: 'sale',
    }])
    expect(carton.conversionFactor).toBe('24.000000000')
    expect(carton.isBase).toBe(false)

    const unchangedLine = await saleItemRow(invoiceLineId)
    expectNoSnapshot(unchangedLine)
    expect(unchangedLine.total).toBe('1.750')
    const header = one(await pg.query<{ total: string }>(
      'SELECT total::text AS total FROM sales WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, invoiceSaleId],
    ), 'invoice header')
    expect(header.total).toBe('1.750')

    const refundMinor = allocateReturnEntitlement({
      originalMinor: minorFromAmount('1.750', 'KWD'),
      originalBaseMills: parseBaseQuantityText('5.000').mills,
      cumulativeReturnedBaseMills: parseBaseQuantityText('5.000').mills,
      previouslyAllocatedMinor: BigInt(0),
    })
    expect(amountFromMinor(refundMinor, 'KWD')).toBe('1.750')

    const movement = one(await pg.query<{ sale_item_id: string | null; quantity: string }>(
      'SELECT sale_item_id, quantity::text AS quantity FROM stock_movements WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, invoiceMovementId],
    ), 'invoice movement')
    expect(movement.sale_item_id).toBe(invoiceLineId)
    expect(movement.quantity).toBe('5.000')
  }))

  it('keeps a stored two-unit legacy hold at two base units and 6.000 despite a later carton', async () => asAppUser(pg, tenant.tenantId, async () => {
    const hold = one(await pg.query<{
      cart_items: Array<{ itemId: string; quantity: number | string; unitPrice: string; total: string }>
      subtotal: string
    }>(
      'SELECT cart_items, subtotal::text AS subtotal FROM held_sales WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, holdId],
    ), 'hold')
    expect(hold.subtotal).toBe('6.000')
    expect(hold.cart_items).toHaveLength(1)
    const line = hold.cart_items[0]
    expect(line.itemId).toBe(itemH)
    expect(parseHeldSaleLine(line)).toEqual({ mode: 'legacy' })

    const [resolved] = await resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemH, allowLegacyOmission: true, context: 'sale',
    }])
    expect(resolved.isBase).toBe(true)
    expect(resolved.conversionFactor).toBe('1.000000000')
    const base = requireInventoryQuantity(
      convertToBaseExact(parseQuantity(String(line.quantity)), parseConversionFactor(resolved.conversionFactor)),
      {},
    )
    expect(formatBaseQuantity(base.mills)).toBe('2.000')
    expect(amount(minorFromAmount(line.unitPrice, 'KWD'), String(line.quantity))).toBe('6.000')
    expect(cartonH.conversion_factor).toBe('24.000000000')
  }))

  it('keeps stored partially fulfilled order counters at three base units and 9.000 outstanding', async () => asAppUser(pg, tenant.tenantId, async () => {
    const orderItem = one(await pg.query<Record<string, unknown>>(
      'SELECT * FROM sales_order_items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, orderItemId],
    ), 'sales order item')
    expect(orderItem.quantity).toBe('5.000')
    expect(orderItem.fulfilled_quantity).toBe('2.000')
    expect(orderItem.fulfilled_base_quantity).toBe('2.000')
    expect(orderItem.unit_price).toBe('3.000')
    expect(orderItem.total).toBe('15.000')
    expectNoSnapshot(orderItem)
    for (const column of ['item_unit_id', 'unit_code', 'base_unit_code', 'conversion_factor',
      'quantity_increment', 'unit_version', 'base_quantity']) expect(orderItem[column]).toBeNull()

    const ordered = parseBaseQuantityText(orderItem.quantity as string).mills
    const fulfilled = parseBaseQuantityText(orderItem.fulfilled_base_quantity as string).mills
    expect(formatBaseQuantity(ordered - fulfilled)).toBe('3.000')
    expect(amount(minorFromAmount('3.000', 'KWD'), '3')).toBe('9.000')

    const header = one(await pg.query<{ status: string; total: string }>(
      'SELECT status, total::text AS total FROM sales_orders WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, orderId],
    ), 'sales order header')
    expect(header.status).toBe('partially_fulfilled')
    expect(header.total).toBe('15.000')
    expect(cartonO.conversion_factor).toBe('24.000000000')
  }))

  it('keeps a stored four-unit legacy layaway at four base units and 12.000', async () => asAppUser(pg, tenant.tenantId, async () => {
    const layawayItem = one(await pg.query<Record<string, unknown>>(
      'SELECT * FROM layaway_items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, layawayItemId],
    ), 'layaway item')
    expect(layawayItem.quantity).toBe('4.000')
    expect(layawayItem.unit_price).toBe('3.000')
    expect(layawayItem.total).toBe('12.000')
    expectNoSnapshot(layawayItem)
    expect(legacyBaseText(layawayItem.quantity as string)).toBe('4.000')
    expect(amount(minorFromAmount('3.000', 'KWD'), '4')).toBe('12.000')

    const header = one(await pg.query<{ total: string; balance_due: string }>(
      'SELECT total::text AS total, balance_due::text AS balance_due FROM layaways WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, layawayId],
    ), 'layaway header')
    expect(header.total).toBe('12.000')
    expect(header.balance_due).toBe('12.000')
    expect(cartonL.conversion_factor).toBe('24.000000000')
  }))

  it('keeps legacy weighed and split records at factor one after migration', async () => asAppUser(pg, tenant.tenantId, async () => {
    const weighed = await saleItemRow(weighedLineId)
    expect(weighed.quantity).toBe('0.350')
    expect(weighed.unit_price).toBe('2.400')
    expect(weighed.total).toBe('0.840')
    expect(weighed.measured_quantity).toBeNull()
    expect(weighed.measurement_unit_code).toBeNull()
    expectNoSnapshot(weighed)
    expect(legacyBaseText(weighed.quantity as string)).toBe('0.350')
    expect(amount(minorFromAmount('2.400', 'KWD'), '0.350')).toBe('0.840')
    const weighedItem = one(await pg.query<{ is_weighable: boolean }>(
      'SELECT is_weighable FROM items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, itemM],
    ), 'weighed item')
    expect(weighedItem.is_weighable).toBe(true)

    const splitLine = await saleItemRow(splitSaleLineId)
    expect(splitLine.quantity).toBe('1.000')
    expect(splitLine.unit_price).toBe('5.000')
    expect(splitLine.total).toBe('5.000')
    expectNoSnapshot(splitLine)
    expect(legacyBaseText(splitLine.quantity as string)).toBe('1.000')
    expect(amount(minorFromAmount('5.000', 'KWD'), '1')).toBe('5.000')
    expect(cartonSplit.conversion_factor).toBe('24.000000000')

    const partLine = one(await pg.query<{
      posting_quantity: string
      total: string
      allocated_base_quantity: string | null
    }>(
      `SELECT posting_quantity::text AS posting_quantity, total::text AS total,
              allocated_base_quantity::text AS allocated_base_quantity
       FROM restaurant_bill_part_lines WHERE tenant_id = $1 AND id = $2`,
      [tenant.tenantId, splitPartLineId],
    ), 'split part line')
    expect(partLine.posting_quantity).toBe('1.000')
    expect(partLine.total).toBe('5.000')
    expect(partLine.allocated_base_quantity).toBeNull()

    const splitOrderItem = one(await pg.query<{ quantity: string; unit_price: string; item_unit_id: string | null }>(
      `SELECT quantity::text AS quantity, unit_price::text AS unit_price, item_unit_id
       FROM restaurant_order_items WHERE tenant_id = $1 AND id = $2`,
      [tenant.tenantId, splitOrderItemId],
    ), 'split order item')
    expect(splitOrderItem.quantity).toBe('2')
    expect(splitOrderItem.unit_price).toBe('5.000')
    expect(splitOrderItem.item_unit_id).toBeNull()
    const splitHeader = one(await pg.query<{ total: string; restaurant_bill_part_id: string }>(
      'SELECT total::text AS total, restaurant_bill_part_id FROM sales WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, splitSaleId],
    ), 'split sale header')
    expect(splitHeader.total).toBe('5.000')
    expect(splitHeader.restaurant_bill_part_id).not.toBeNull()
    void splitOrderId
  }))

  it('treats an absent version with metadata-free lines as legacy omission of the base unit', async () => asAppUser(pg, tenant.tenantId, async () => {
    const parsed = parseCommercialUomRequest({
      items: [{ itemId: itemW, quantity: '2', unitPrice: '0.350' }],
    })
    expect(parsed.version).toBe('legacy')
    expect(parsed.lines).toHaveLength(1)
    expect(parsed.lines[0].legacy).toBe(true)
    expect(parsed.lines[0].itemUnitId).toBeNull()

    const [resolved] = await resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, allowLegacyOmission: true, context: 'sale',
    }], { allowedBranchIds: [tenant.branchId] })
    expect(resolved.itemUnitId).toBe(baseW.id)
    expect(resolved.isBase).toBe(true)
    expect(resolved.conversionFactor).toBe('1.000000000')
    expect(resolved.unitCode).toBe('pcs')
    expect(resolved.baseUnitCode).toBe('pcs')

    const base = requireInventoryQuantity(
      convertToBaseExact(parseQuantity('2'), parseConversionFactor(resolved.conversionFactor)),
      {},
    )
    expect(formatBaseQuantity(base.mills)).toBe('2.000')
    expect(amount(minorFromAmount('0.350', 'KWD'), '2')).toBe('0.700')
    expect(formatBaseQuantity(parseBaseQuantityText('48.000').mills - base.mills)).toBe('46.000')
  }))

  it('refuses unversioned structured and mixed lines and checks explicit mappings before the metadata refusal', async () => asAppUser(pg, tenant.tenantId, async () => {
    expect(validateLegacyRequestLines([{ itemId: itemW, quantity: '2' }])).toBe('legacy')

    await expectUomError(() => parseCommercialUomRequestWithClient(client(), tenant.tenantId, {
      items: [{ itemId: itemW, quantity: '2', itemUnitId: cartonW.id, unitVersion: 1 }],
    }), 'UOM_SNAPSHOT_INVALID')
    await expectUomError(() => parseCommercialUomRequestWithClient(client(), tenant.tenantId, {
      items: [
        { itemId: itemW, quantity: '2' },
        { itemId: itemW, quantity: '1', itemUnitId: cartonW.id, unitVersion: 1 },
      ],
    }), 'UOM_SNAPSHOT_INVALID')
    // A later nonexistent explicit reference wins over an earlier metadata line.
    await expectUomError(() => parseCommercialUomRequestWithClient(client(), tenant.tenantId, {
      items: [
        { itemId: itemW, quantity: '2', unitVersion: 1 },
        { itemId: itemW, quantity: '1', itemUnitId: crypto.randomUUID() },
      ],
    }), 'UOM_REFERENCE_INVALID')
    await expectUomError(() => parseCommercialUomRequestWithClient(client(), tenant.tenantId, {
      items: [{ itemId: itemW, quantity: '1', itemUnitId: crypto.randomUUID() }],
    }), 'UOM_REFERENCE_INVALID')
    expectUomCode(() => validateLegacyRequestLines([
      { itemId: itemW, quantity: '2', unitVersion: 1 },
    ]), 'UOM_SNAPSHOT_INVALID')

    const persistedMappings = await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 ORDER BY id',
      [tenant.tenantId, itemW],
    )
    const known = new Set(persistedMappings.rows.map((row) => row.id))
    expect(known.has(baseW.id)).toBe(true)
    expect(known.has(cartonW.id)).toBe(true)
    const explicitMappingCheck = (line: Record<string, unknown>) => {
      const id = typeof line.itemUnitId === 'string' ? line.itemUnitId.toLowerCase() : ''
      if (!known.has(id)) throw uomError('UOM_REFERENCE_INVALID')
    }
    expectUomCode(() => validateLegacyRequestLines([
      { itemId: itemW, quantity: '2', itemUnitId: crypto.randomUUID() },
    ], { explicitMappingCheck }), 'UOM_REFERENCE_INVALID')
    expectUomCode(() => validateLegacyRequestLines([
      { itemId: itemW, quantity: '2', itemUnitId: cartonW.id },
    ], { explicitMappingCheck }), 'UOM_SNAPSHOT_INVALID')
    expectUomCode(() => parseCommercialUomRequest({
      items: [{ itemId: itemW, quantity: '2', itemUnitId: crypto.randomUUID() }],
    }, { explicitMappingCheck }), 'UOM_REFERENCE_INVALID')
    expectUomCode(() => parseCommercialUomRequest({
      items: [{ itemId: itemW, quantity: '2', itemUnitId: cartonW.id }],
    }, { explicitMappingCheck }), 'UOM_SNAPSHOT_INVALID')
    expectUomCode(() => parseStructuredLineSelection({
      itemId: itemW, itemUnitId: cartonW.id, unitVersion: 1, uomContractVersion: 1,
    }), 'UOM_SNAPSHOT_INVALID')
  }))

  it('accepts v1 base and carton selections with exact base quantities and totals', async () => asAppUser(pg, tenant.tenantId, async () => {
    const raw = {
      uomContractVersion: 1,
      items: [
        { itemId: itemW, itemUnitId: baseW.id, unitVersion: 1, quantity: '2' },
        { itemId: itemW, itemUnitId: cartonW.id, unitVersion: 1, quantity: '2' },
      ],
    }
    expect(readRootContractVersion(raw)).toBe('v1')
    const parsed = parseCommercialUomRequest(raw)
    expect(parsed.version).toBe('v1')
    expect(parsed.lines.map((line) => line.legacy)).toEqual([false, false])

    const resolved = await resolveItemUnits(client(), parsed.lines.map((line) => ({
      tenantId: tenant.tenantId,
      ...(line.itemId ? { itemId: line.itemId } : {}),
      itemUnitId: line.itemUnitId,
      expectedVersion: line.unitVersion,
      context: 'sale' as const,
    })))
    expect(resolved[0].isBase).toBe(true)
    expect(resolved[0].unitCode).toBe('pcs')
    expect(resolved[0].conversionFactor).toBe('1.000000000')
    expect(resolved[1].isBase).toBe(false)
    expect(resolved[1].unitCode).toBe('carton')
    expect(resolved[1].baseUnitCode).toBe('pcs')
    expect(resolved[1].conversionFactor).toBe('24.000000000')
    expect(resolved[1].quantityIncrement).toBe('1.0000')

    const baseSelection = parseStructuredLineSelection(raw.items[0])
    expect(baseSelection.unitVersion).toBe(1)
    const cartonSelection = parseStructuredLineSelection(raw.items[1])
    expect(cartonSelection.itemUnitId).toBe(cartonW.id)

    const baseSnapshot = buildStructuredSnapshot({
      itemId: itemW,
      itemUnitId: resolved[0].itemUnitId,
      unitCode: resolved[0].unitCode,
      baseUnitCode: resolved[0].baseUnitCode,
      conversionFactor: resolved[0].conversionFactor,
      quantityIncrement: resolved[0].quantityIncrement,
      unitVersion: resolved[0].unitVersion,
      quantity: '2',
    })
    expect(baseSnapshot.baseQuantity).toBe('2.000')
    expect(validateAcceptedSnapshot(baseSnapshot, { quantity: '2' }).baseMills).toBe(BigInt(2000))

    const cartonSnapshot = buildStructuredSnapshot({
      itemId: itemW,
      itemUnitId: resolved[1].itemUnitId,
      unitCode: resolved[1].unitCode,
      baseUnitCode: resolved[1].baseUnitCode,
      conversionFactor: resolved[1].conversionFactor,
      quantityIncrement: resolved[1].quantityIncrement,
      unitVersion: resolved[1].unitVersion,
      quantity: '2',
    })
    expect(cartonSnapshot.conversionFactor).toBe('24.000000000')
    expect(cartonSnapshot.quantityIncrement).toBe('1.0000')
    expect(cartonSnapshot.baseQuantity).toBe('48.000')
    expect(validateAcceptedSnapshot(cartonSnapshot, { quantity: '2' }).baseMills).toBe(BigInt(48000))
    expectUomCode(() => validateAcceptedSnapshot(cartonSnapshot, { quantity: '3' }), 'UOM_SNAPSHOT_INVALID')

    const cartonFactor = parseConversionFactor(resolved[1].conversionFactor)
    const derived = resolveUnitPrice({ baseUnitPrice: '0.350', currency: 'KWD', factor: cartonFactor })
    expect(derived.source).toBe('proportional')
    expect(derived.unitPrice).toBe('8.400')
    expect(lineTotalFromRate(derived.rate, parseQuantity('2'), 'KWD').amount).toBe('16.800')
    expect(amount(minorFromAmount('0.350', 'KWD'), '2')).toBe('0.700')

    expect(assertFactorAssertion(parseConversionFactor('24'), cartonFactor)).toBeDefined()
    expectUomCode(() => assertFactorAssertion(parseConversionFactor('12'), cartonFactor), 'UOM_FACTOR_MISMATCH')
    expect(assertUnitVersionMatches(1, resolved[1].unitVersion)).toBeUndefined()
    expectUomCode(() => assertUnitVersionMatches(2, resolved[1].unitVersion), 'UOM_CONFIG_STALE')
    expect(assertBaseQuantityAssertion(parseQuantity('48'), BigInt(48000))).toBeDefined()
    expectUomCode(() => assertBaseQuantityAssertion(parseQuantity('47'), BigInt(48000)), 'UOM_BASE_QTY_MISMATCH')

    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: cartonW.id, expectedVersion: 2, context: 'sale',
    }]), 'UOM_CONFIG_STALE')
    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: cartonW.id,
      assertedFactor: '12', context: 'sale',
    }]), 'UOM_FACTOR_MISMATCH')
    expect(formatConversionFactor(cartonFactor)).toBe('24.000000000')
  }))

  it('distinguishes omitted identifiers from null, blank and malformed values and refuses invalid versions', async () => asAppUser(pg, tenant.tenantId, async () => {
    const legacyOmitted = parseCommercialUomRequest({
      items: [{ itemId: itemW, quantity: '2' }],
    })
    expect(legacyOmitted.lines[0].legacy).toBe(true)
    for (const bad of [null, '', '   ', 'not-a-uuid', 42]) {
      expectUomCode(() => parseCommercialUomRequest({
        items: [{ itemId: itemW, itemUnitId: bad, quantity: '2' }],
      }), 'UOM_REFERENCE_INVALID')
    }

    expectUomCode(() => parseCommercialUomRequest({
      uomContractVersion: 1,
      items: [{ itemId: itemW, unitVersion: 1, quantity: '2' }],
    }), 'UOM_UNIT_REQUIRED')
    expectUomCode(() => parseCommercialUomRequest({
      uomContractVersion: 1,
      items: [
        { itemId: itemW, itemUnitId: cartonW.id, unitVersion: 1, quantity: '2' },
        { itemId: itemW, unitVersion: 1, quantity: '1' },
      ],
    }), 'UOM_UNIT_REQUIRED')
    for (const bad of [null, '', '   ', 'not-a-uuid', 42]) {
      expectUomCode(() => parseCommercialUomRequest({
        uomContractVersion: 1,
        items: [{ itemId: itemW, itemUnitId: bad, unitVersion: 1, quantity: '2' }],
      }), 'UOM_REFERENCE_INVALID')
    }

    for (const bad of [null, 0, 2, '1', 1.5, true]) {
      expectUomCode(() => readRootContractVersion({ uomContractVersion: bad }), 'UOM_SNAPSHOT_INVALID')
    }
    expectUomCode(() => parseStructuredLineSelection({
      itemId: itemW, itemUnitId: baseW.id,
    }), 'UOM_SNAPSHOT_INVALID')
    for (const bad of [null, undefined, 0, -1, 1.5, '1']) {
      expectUomCode(() => parseCommercialUomRequest({
        uomContractVersion: 1,
        items: [{ itemId: itemW, itemUnitId: baseW.id, unitVersion: bad, quantity: '2' }],
      }), 'UOM_SNAPSHOT_INVALID')
    }
    expectUomCode(() => parseCommercialUomRequest({
      uomContractVersion: 1,
      items: [{ itemId: itemW, itemUnitId: baseW.id, unitVersion: 1, conversionFactor: null }],
    }), 'UOM_SNAPSHOT_INVALID')
    expectUomCode(() => parseCommercialUomRequest({
      uomContractVersion: 1,
      items: [{ itemId: itemW, itemUnitId: baseW.id, unitVersion: 1, baseQuantity: '' }],
    }), 'UOM_SNAPSHOT_INVALID')

    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: crypto.randomUUID(), context: 'sale',
    }]), 'UOM_REFERENCE_INVALID')
  }))

  it('refuses an explicit nonexistent mapping and wrong item without changing tenant state', async () => asAppUser(pg, tenant.tenantId, async () => {
    const tables = [
      'items', 'units_of_measure', 'item_units', 'warehouse_stock', 'stock_movements',
      'sales', 'sale_items', 'held_sales', 'sales_orders', 'sales_order_items',
      'layaways', 'layaway_items', 'recipe_ingredients', 'waste_log',
      'restaurant_order_items', 'restaurant_bill_parts', 'restaurant_bill_part_lines',
    ]
    const before = await captureTenantSnapshot(pg, tenant.tenantId, tables)
    const missing = crypto.randomUUID()

    const raw = {
      uomContractVersion: 1,
      items: [{
        itemId: itemW, itemUnitId: missing, unitVersion: 1, quantity: '2', unitPrice: '0.350',
      }],
    }
    const parsed = parseCommercialUomRequest(raw)
    expect(parsed.lines[0].itemUnitId).toBe(missing)
    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW,
      itemUnitId: parsed.lines[0].itemUnitId, expectedVersion: 1, context: 'sale',
    }]), 'UOM_REFERENCE_INVALID')
    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: missing, context: 'sale',
    }]), 'UOM_REFERENCE_INVALID')
    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: baseH.id, context: 'sale',
    }]), 'UOM_ITEM_MISMATCH')

    await expectUnchanged(pg, tenant.tenantId, before)
    const stock = one(await pg.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemW],
    ), 'stock W')
    expect(stock.current_stock).toBe('48.000')
  }))

  it('round-trips a structured hold persisted as JSON and refuses a forged stored snapshot', async () => asAppUser(pg, tenant.tenantId, async () => {
    const snapshot = buildStructuredSnapshot({
      itemId: itemW,
      itemUnitId: cartonW.id,
      unitCode: cartonW.unit_code,
      baseUnitCode: 'pcs',
      conversionFactor: cartonW.conversion_factor,
      quantityIncrement: cartonW.quantity_increment,
      unitVersion: cartonW.version,
      quantity: '1',
      whole: true,
    })
    expect(snapshot.baseQuantity).toBe('24.000')
    const line = {
      itemId: itemW,
      name: 'Legacy W',
      quantity: '1',
      unitPrice: '8.400',
      total: '8.400',
      itemUnitId: snapshot.itemUnitId,
      unitCode: snapshot.unitCode,
      baseUnitCode: snapshot.baseUnitCode,
      unitVersion: snapshot.unitVersion,
      conversionFactor: snapshot.conversionFactor,
      quantityIncrement: snapshot.quantityIncrement,
      baseQuantity: snapshot.baseQuantity,
    }
    const structuredHoldId = one(await pg.query<{ id: string }>(
      `INSERT INTO held_sales (tenant_id, hold_number, branch_id, warehouse_id, cart_items, subtotal, held_by)
       VALUES ($1, 'HOLD-STRUCT-1', $2, $3, $4::jsonb, 8.400, $5) RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId, JSON.stringify([line]), tenant.userId],
    ), 'structured hold').id
    const stored = one(await pg.query<{ cart_items: Array<Record<string, unknown>> }>(
      'SELECT cart_items FROM held_sales WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, structuredHoldId],
    ), 'stored structured hold')
    expect(stored.cart_items).toHaveLength(1)
    const parsed = parseHeldSaleLine(stored.cart_items[0])
    expect(parsed.mode).toBe('structured')
    if (parsed.mode === 'structured') {
      expect(parsed.snapshot).toMatchObject({
        itemId: itemW,
        itemUnitId: cartonW.id,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: cartonW.version,
        baseQuantity: '24.000',
      })
      expect(parsed.baseMills).toBe(BigInt(24000))
    }
    expectUomCode(() => parseHeldSaleLine({ ...stored.cart_items[0], quantity: '2' }), 'UOM_SNAPSHOT_INVALID')
  }))

  it('persists and revalidates a signed structured return snapshot', async () => asAppUser(pg, tenant.tenantId, async () => {
    const negativeSnapshot = buildStructuredSnapshot({
      itemId: itemW,
      itemUnitId: baseW.id,
      unitCode: baseW.unit_code,
      baseUnitCode: baseW.unit_code,
      conversionFactor: baseW.conversion_factor,
      quantityIncrement: baseW.quantity_increment,
      unitVersion: baseW.version,
      quantity: '-2',
      whole: true,
      allowNegative: true,
    })
    expect(negativeSnapshot.baseQuantity).toBe('-2.000')
    const returnSaleId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, original_branch_id, customer_id,
          subtotal, total, is_return, return_against, created_by)
       VALUES ($1, 'INV-RETURN-STRUCT', $2, $2, $3, -0.700, -0.700, true, $4, $5) RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.customerId, invoiceSaleId, tenant.userId],
    ), 'structured return sale').id
    const returnLineId = one(await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          original_sale_item_id, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version, base_quantity, returned_cogs)
       VALUES ($1, $2, $3, 'Legacy W', -2.000, 0.350, -0.700, $4, $5, $6, $7, $8, $9, $10, $11, 0.700)
       RETURNING id`,
      [
        tenant.tenantId, returnSaleId, itemW, invoiceLineId, baseW.id, baseW.unit_code,
        baseW.unit_code, baseW.conversion_factor, baseW.quantity_increment, baseW.version,
        negativeSnapshot.baseQuantity,
      ],
    ), 'structured return line').id
    const row = await saleItemRow(returnLineId)
    expect(row.quantity).toBe('-2.000')
    expect(row.base_quantity).toBe('-2.000')
    const persistedSnapshot = {
      itemId: row.item_id as string,
      itemUnitId: row.item_unit_id as string,
      unitCode: row.unit_code as string,
      baseUnitCode: row.base_unit_code as string,
      conversionFactor: row.conversion_factor as string,
      quantityIncrement: row.quantity_increment as string,
      unitVersion: Number(row.unit_version),
      baseQuantity: row.base_quantity as string,
    }
    const validated = validateAcceptedSnapshot(persistedSnapshot, { quantity: row.quantity as string })
    expect(validated.baseMills).toBe(BigInt(-2000))
    expectUomCode(
      () => validateAcceptedSnapshot(persistedSnapshot, { quantity: '2.000' }),
      'UOM_SNAPSHOT_INVALID',
    )
  }))

  it('reports unresolved legacy recipe and waste relationships and refuses new consumption', async () => {
    const report = await reconcileUnitsOfMeasure(client(), tenant.tenantId)
    const recipe = report.unresolvedConsumption.find(
      (record) => record.table === 'recipe_ingredients' && record.id === recipeGramId,
    )
    const wasteLitre = report.unresolvedConsumption.find(
      (record) => record.table === 'waste_log' && record.id === wasteLitreId,
    )
    const wasteGram = report.unresolvedConsumption.find(
      (record) => record.table === 'waste_log' && record.id === wasteGramId,
    )
    expect(recipe).toEqual({
      table: 'recipe_ingredients', id: recipeGramId, tenantId: tenant.tenantId, itemId: itemF, unit: 'g',
    })
    expect(wasteLitre).toEqual({
      table: 'waste_log', id: wasteLitreId, tenantId: tenant.tenantId, itemId: itemF, unit: 'litre',
    })
    expect(wasteGram).toEqual({
      table: 'waste_log', id: wasteGramId, tenantId: tenant.tenantId, itemId: itemF, unit: 'g',
    })

    await asAppUser(pg, tenant.tenantId, async () => {
    const ingredient = one(await pg.query<{ unit: string; item_unit_id: string | null }>(
      'SELECT unit, item_unit_id FROM recipe_ingredients WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, recipeGramId],
    ), 'recipe ingredient')
    expect(ingredient.unit).toBe('g')
    expect(ingredient.item_unit_id).toBeNull()
    const waste = one(await pg.query<{
      unit: string; item_unit_id: string | null; cost_amount: string; quantity: string
    }>(
      `SELECT unit, item_unit_id, cost_amount::text AS cost_amount, quantity::text AS quantity
       FROM waste_log WHERE tenant_id = $1 AND id = $2`,
      [tenant.tenantId, wasteLitreId],
    ), 'waste litre')
    expect(waste.unit).toBe('litre')
    expect(waste.item_unit_id).toBeNull()
    expect(waste.cost_amount).toBe('0.120')
    expect(waste.quantity).toBe('0.5000')

    const stock = one(await pg.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemF],
    ), 'stock F')
    expect(stock.current_stock).toBe('10.000')
    expect(amount(minorFromAmount('1.200', 'KWD'), '10')).toBe('12.000')

    await expectUomError(() => resolveConsumptionRelationship(client(), {
      tenantId: tenant.tenantId, itemId: itemF, unitLabel: 'g',
    }), 'UOM_INCOMPATIBLE_UNIT')
    await expectUomError(() => resolveConsumptionRelationship(client(), {
      tenantId: tenant.tenantId, itemId: itemF, unitLabel: 'litre',
    }), 'UOM_INCOMPATIBLE_UNIT')
    const stockAfter = one(await pg.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemF],
    ), 'stock F after')
    expect(stockAfter.current_stock).toBe('10.000')
    })
  })

  it('uses a structured gram mapping for a new 100 g waste entry and refuses wrong-item or free-text labels', async () => asAppUser(pg, tenant.tenantId, async () => {
    const gramUnitId = one(await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'g', 'Gram', 'غرام') RETURNING id`,
      [tenant.tenantId],
    ), 'gram unit').id
    const gramMappingId = one(await pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          is_active, version)
       VALUES ($1, $2, $3, 0.001, 0.0010, false, false, false, true, false, false, true, 1)
       RETURNING id`,
      [tenant.tenantId, itemF, gramUnitId],
    ), 'gram mapping').id

    const resolved = await resolveConsumptionRelationship(client(), {
      tenantId: tenant.tenantId, itemId: itemF, itemUnitId: gramMappingId,
    })
    expect(resolved.unitCode).toBe('g')
    expect(resolved.baseUnitCode).toBe('kg')
    expect(resolved.conversionFactor).toBe('0.001000000')
    expect(resolved.quantityIncrement).toBe('0.0010')
    expect(resolved.unitVersion).toBe(1)
    expect(resolved.baseQuantity).toBeNull()

    const snapshot = buildStructuredSnapshot({
      itemId: itemF,
      itemUnitId: gramMappingId,
      unitCode: resolved.unitCode,
      baseUnitCode: resolved.baseUnitCode,
      conversionFactor: resolved.conversionFactor,
      quantityIncrement: resolved.quantityIncrement,
      unitVersion: resolved.unitVersion,
      quantity: '100',
    })
    expect(snapshot.baseQuantity).toBe('0.100')
    expect(amount(minorFromAmount('1.200', 'KWD'), snapshot.baseQuantity)).toBe('0.120')

    await expectUomError(() => resolveItemUnits(client(), [{
      tenantId: tenant.tenantId, itemId: itemW, itemUnitId: gramMappingId, context: 'consumption',
    }]), 'UOM_ITEM_MISMATCH')
    await expectUomError(() => resolveConsumptionRelationship(client(), {
      tenantId: tenant.tenantId, itemId: itemF, unitLabel: 'g',
    }), 'UOM_INCOMPATIBLE_UNIT')
    await expectUomError(() => resolveConsumptionRelationship(client(), {
      tenantId: tenant.tenantId, itemId: itemF, unitLabel: 'cup',
    }), 'UOM_INCOMPATIBLE_UNIT')

    const stock = one(await pg.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [tenant.tenantId, tenant.warehouseId, itemF],
    ), 'stock F gram')
    expect(stock.current_stock).toBe('10.000')
    const legacy = one(await pg.query<{ unit: string }>(
      'SELECT unit FROM waste_log WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, wasteLitreId],
    ), 'legacy waste')
    expect(legacy.unit).toBe('litre')
  }))

  it('voids a legacy sales-order invoice without unit snapshots via PUT /api/sales/[id] once and rejects repeated void', async () => {
    const voidSnapshotTables = [
      'sales_orders',
      'sales_order_items',
      'sales',
      'sale_items',
      'payments',
      'warehouse_stock',
      'stock_movements',
      'gl_entries',
    ] as const

    const legacyVoidItem = await createLegacyItem(pg, tenant.tenantId, {
      name: 'Legacy SO Void Item',
      unit: 'pcs',
      sellingPrice: '3.000',
      costPrice: '1.000',
    })
    await setStock(pg, tenant.tenantId, tenant.warehouseId, legacyVoidItem, '18.000', '3.000')

    const legacyOrderId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total, status)
       VALUES ($1, 'SO-LEGACY-VOID-5', $2, $3, 15.000, 15.000, 'partially_fulfilled') RETURNING id`,
      [tenant.tenantId, tenant.warehouseId, tenant.customerId],
    ), 'legacy void sales order').id
    const legacyOrderItemId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, fulfilled_quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy SO Void Item', 5.000, 2.000, 3.000, 15.000) RETURNING id`,
      [tenant.tenantId, legacyOrderId, legacyVoidItem],
    ), 'legacy void sales order item').id
    const legacySaleId = one(await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, warehouse_id, sales_order_id, customer_id,
          subtotal, discount_amount, tax_amount, total, paid_amount, status, created_by)
       VALUES ($1, 'INV-LEGACY-SO-VOID', $2, $3, $4, $5, 6.000, 0.000, 0.000, 6.000, 0.000, 'pending', $6)
       RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId, legacyOrderId, tenant.customerId, tenant.userId],
    ), 'legacy void sale').id
    const legacySaleLineId = one(await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, sales_order_item_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, $4, 'Legacy SO Void Item', 2.000, 3.000, 6.000) RETURNING id`,
      [tenant.tenantId, legacySaleId, legacyOrderItemId, legacyVoidItem],
    ), 'legacy void sale line').id
    await pg.query(
      `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity,
          reference_type, reference_id, sale_item_id)
       VALUES ($1, $2, $3, $4, 'out', 2.000, 'sale', $5, $6)`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId, legacyVoidItem, legacySaleId, legacySaleLineId],
    )

    const orderItemBefore = one(await pg.query<Record<string, unknown>>(
      'SELECT * FROM sales_order_items WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, legacyOrderItemId],
    ), 'legacy void order item before')
    const saleLineBefore = await saleItemRow(legacySaleLineId)
    expect(orderItemBefore.quantity).toBe('5.000')
    expect(orderItemBefore.fulfilled_quantity).toBe('2.000')
    expect(orderItemBefore.fulfilled_base_quantity).toBe('2.000')
    expectNoSnapshot(orderItemBefore)
    expectNoSnapshot(saleLineBefore)

    const sendVoid = async () => {
      const res = await voidSaleRoute(
        new NextRequest(`http://localhost/api/sales/${legacySaleId}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ voidReason: 'Void legacy sales order invoice' }),
        }),
        { params: Promise.resolve({ id: legacySaleId }) },
      )
      if (!res) throw new Error('PUT /api/sales/[id] returned undefined response')
      return res
    }

    const prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockPool = pgliteAsPool(pg)
    mockSession = {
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
    try {
      const firstVoidRes = await sendVoid()
      expect(firstVoidRes.status).toBe(200)

      const saleAfterVoid = one(await pg.query<{ status: string }>(
        'SELECT status FROM sales WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, legacySaleId],
      ), 'legacy void sale after')
      const orderAfterVoid = one(await pg.query<{ status: string }>(
        'SELECT status FROM sales_orders WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, legacyOrderId],
      ), 'legacy void order after')
      const orderItemAfterVoid = one(await pg.query<Record<string, unknown>>(
        'SELECT * FROM sales_order_items WHERE tenant_id = $1 AND id = $2',
        [tenant.tenantId, legacyOrderItemId],
      ), 'legacy void order item after')
      const saleLineAfterVoid = await saleItemRow(legacySaleLineId)
      const stockAfterVoid = one(await pg.query<{ current: string; reserved: string }>(
        `SELECT current_stock::text AS current, reserved_stock::text AS reserved
         FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
        [tenant.tenantId, tenant.warehouseId, legacyVoidItem],
      ), 'legacy void stock after')
      const movementsAfterVoid = (await pg.query<{
        item_id: string
        type: string
        quantity: string
        reference_type: string | null
        reference_id: string | null
        warehouse_id: string | null
        branch_id: string
      }>(
        `SELECT item_id, type, quantity::text AS quantity, reference_type, reference_id, warehouse_id, branch_id
         FROM stock_movements WHERE tenant_id = $1 AND reference_id = $2 ORDER BY type ASC, id ASC`,
        [tenant.tenantId, legacySaleId],
      )).rows

      expect(saleAfterVoid.status).toBe('void')
      expect(orderAfterVoid.status).toBe('confirmed')
      expect(stockAfterVoid).toEqual({ current: '20.000', reserved: '5.000' })
      expect(orderItemAfterVoid.fulfilled_quantity).toBe('0.000')
      expect(orderItemAfterVoid.fulfilled_base_quantity).toBe('0.000')
      expectNoSnapshot(orderItemAfterVoid)
      expectNoSnapshot(saleLineAfterVoid)
      expect(movementsAfterVoid).toEqual([
        {
          item_id: legacyVoidItem,
          type: 'in',
          quantity: '2.000',
          reference_type: 'sale_void',
          reference_id: legacySaleId,
          warehouse_id: tenant.warehouseId,
          branch_id: tenant.branchId,
        },
        {
          item_id: legacyVoidItem,
          type: 'out',
          quantity: '2.000',
          reference_type: 'sale',
          reference_id: legacySaleId,
          warehouse_id: tenant.warehouseId,
          branch_id: tenant.branchId,
        },
      ])
      expect(movementsAfterVoid.filter((row) => row.reference_type === 'sale_void')).toHaveLength(1)

      const afterFirstVoid = await captureTenantSnapshot(pg, tenant.tenantId, voidSnapshotTables)
      const secondVoidRes = await sendVoid()
      const secondVoidBody = (await secondVoidRes.json()) as { error?: unknown }
      expect(secondVoidRes.status).toBe(400)
      expect(secondVoidBody.error).toBe('This sale has already been voided')
      await expectUnchanged(pg, tenant.tenantId, afterFirstVoid)
    } finally {
      mockSession = null
      if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = prevRole
    }
  })
})
