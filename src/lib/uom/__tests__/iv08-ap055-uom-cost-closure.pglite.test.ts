/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import type { CompanySession } from '@/lib/auth'
import { POST as postSale } from '@/app/api/sales/route'
import { POST as previewReturn } from '@/app/api/sales/[id]/return-preview/route'
import { GET as itemProfitability } from '@/app/api/reports/item-profitability/route'
import { GET as marginAnalysis } from '@/app/api/reports/margin-analysis/route'
import { postVoidToGL } from '@/lib/accounting/auto-post'
import { logError } from '@/lib/ai/error-logger'
import { withoutTenant } from '@/lib/db'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'

let pg: PGlite
let mockSession: CompanySession
jest.mock('@/lib/db/pool', () => {
  const getPool = () => {
    const pool = pgliteAsPool(pg)
    return { ...pool, query: async (sql: string, values?: unknown[]) => (await pool.connect()).query(sql, values) }
  }
  return { getSharedPool: getPool, getTenantPool: getPool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => mockSession,
  resolveUserIdRequired: async (session: CompanySession) => session.user.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.setTimeout(240_000)

const previousRole = process.env.DATABASE_APP_ROLE
const watchedTables = [
  'sales', 'sale_items', 'warehouse_stock', 'stock_movements', 'gl_entries',
  'payments', 'refunds', 'payment_ledger', 'payment_allocations', 'customer_credit_transactions',
]
let tenant: UomTenantFixture
let books: Awaited<ReturnType<typeof ledger>>
let shiftId: string
let caseNumber = 0

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await pg.query<T>(sql, params)).rows
}

async function snapshot() {
  return {
    tables: await captureTenantSnapshot(pg, tenant.tenantId, watchedTables),
    counters: await rows('SELECT * FROM document_counters WHERE tenant_id = $1 ORDER BY series', [tenant.tenantId]),
    keys: await rows('SELECT * FROM idempotency_keys WHERE tenant_id = $1 ORDER BY scope, key', [tenant.tenantId]),
    usage: await rows('SELECT * FROM tenant_usage WHERE tenant_id = $1', [tenant.tenantId]),
  }
}

function request(path: string, body: unknown, key?: string) {
  return new NextRequest('http://localhost/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  })
}

async function responseOf(response: Response) {
  return { status: response.status, body: await response.json() }
}

type UnitLine = { itemId: string; itemUnitId: string; quantity: string; unitPrice: string; total: string }
type Original = { saleId: string; lineId: string; itemId: string }

function saleBody(line: UnitLine) {
  return {
    uomContractVersion: 1, warehouseId: tenant.warehouseId, customerId: tenant.customerId,
    posOpeningEntryId: shiftId, subtotal: line.total, total: line.total, discount: '0', tax: '0',
    cartItems: [{ ...line, name: 'Closure goods', unitVersion: 1 }],
  }
}

function returnRequests(original: Original, itemUnitId: string, quantity: string, unitPrice: string, total: string) {
  const input = { originalSaleItemId: original.lineId, itemId: original.itemId, itemUnitId, unitVersion: 1, quantity }
  return {
    preview: () => previewReturn(request('sales/' + original.saleId + '/return-preview', {
      uomContractVersion: 1, items: [input],
    }), { params: Promise.resolve({ id: original.saleId }) }),
    post: (key = randomUUID()) => postSale(request('sales', {
      ...saleBody({ itemId: original.itemId, itemUnitId, quantity: '-' + quantity, unitPrice, total }),
      cartItems: [{ ...input, name: 'Closure goods', quantity: '-' + quantity, unitPrice, total: '-' + total }],
      isReturn: true, returnAgainst: original.saleId, refundMethod: 'cash',
    }, key)),
  }
}

function lines(saleId: string) {
  return rows<{ id: string; line_cogs: string | null }>(
    `SELECT id, item_id, original_sale_item_id, quantity, base_quantity, conversion_factor, line_cogs, returned_cogs
     FROM sale_items WHERE tenant_id = $1 AND sale_id = $2 ORDER BY id`, [tenant.tenantId, saleId],
  )
}

async function issue(line: UnitLine): Promise<Original> {
  const response = await responseOf(await postSale(request('sales', {
    ...saleBody(line), payments: [{ method: 'cash', amount: line.total }],
  }, randomUUID())))
  expect(response).toMatchObject({ status: 200, body: { id: expect.any(String) } })
  const [issued] = await lines(response.body.id)
  expect(issued).toBeDefined()
  return { saleId: response.body.id, lineId: issued.id, itemId: line.itemId }
}

async function issueCarton() {
  const item = await seedReferenceFixture(pg, tenant, 'WD')
  if (!item.cartonMappingId) throw new Error('Missing carton mapping')
  const original = await issue({
    itemId: item.itemId, itemUnitId: item.cartonMappingId, quantity: '1', unitPrice: '7.800', total: '7.800',
  })
  expect(await lines(original.saleId)).toEqual([expect.objectContaining({
    id: original.lineId, base_quantity: '24.000', conversion_factor: '24.000000000', line_cogs: '6.000',
  })])
  expect(await stock(item.itemId)).toBe('24.000')
  return { original, carton: item.cartonMappingId, piece: item.baseMappingId }
}

async function stock(itemId: string) {
  const [row] = await rows<{ current_stock: string }>(
    'SELECT current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
    [tenant.tenantId, tenant.warehouseId, itemId],
  )
  return row.current_stock
}

function movements(saleId: string) {
  return rows<{ id: string; reference_type: string; sale_item_id: string | null }>(
    `SELECT id, type, quantity, reference_type, sale_item_id FROM stock_movements
     WHERE tenant_id = $1 AND reference_id = $2 ORDER BY reference_type, id`, [tenant.tenantId, saleId],
  )
}

function gl(saleId: string) {
  return rows<{ id: string; voucher_type: string; account_id: string; debit: string; credit: string }>(
    `SELECT id, voucher_type, voucher_number, account_id, debit, credit FROM gl_entries
     WHERE tenant_id = $1 AND voucher_id = $2 ORDER BY id`, [tenant.tenantId, saleId],
  )
}

async function expectVoucherBalance(saleId: string, total: string) {
  expect(await rows(
    'SELECT SUM(debit)::text AS debit, SUM(credit)::text AS credit FROM gl_entries WHERE tenant_id = $1 AND voucher_id = $2',
    [tenant.tenantId, saleId],
  )).toEqual([{ debit: total, credit: total }])
}

async function expectReturn(id: string, original: Original, baseQuantity: string, cost: string, amount: string) {
  expect(await lines(id)).toEqual([expect.objectContaining({
    original_sale_item_id: original.lineId, base_quantity: '-' + baseQuantity, line_cogs: null, returned_cogs: cost,
  })])
  expect(await movements(id)).toEqual([expect.objectContaining({
    reference_type: 'return', type: 'in', quantity: baseQuantity,
  })])
  expect(await rows(
    'SELECT original_sale_id, method, amount FROM refunds WHERE tenant_id = $1 AND sale_id = $2',
    [tenant.tenantId, id],
  )).toEqual([{ original_sale_id: original.saleId, method: 'cash', amount }])
  expect((await gl(id)).filter(row => row.account_id === books.accounts.cogs))
    .toEqual([expect.objectContaining({ debit: '0.000', credit: cost })])
  expect((await gl(id)).filter(row => row.account_id === books.accounts.stock))
    .toEqual([expect.objectContaining({ debit: cost, credit: '0.000' })])
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
})

beforeEach(async () => {
  tenant = await createUomTenant(pg, 'iv08-uom-' + ++caseNumber)
  books = await ledger({ pg, a: tenant }, true)
  mockSession = { user: {
    id: tenant.userId, accountId: null, email: tenant.slug + '@example.test', name: 'Owner',
    role: 'owner', tenantId: tenant.tenantId, tenantSlug: tenant.slug, tenantName: tenant.slug,
    businessType: 'retail', aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company',
  } }
  const [profile] = await rows<{ id: string }>(
    `INSERT INTO pos_profiles (tenant_id, name, branch_id, warehouse_id, status, allow_rate_change)
     VALUES ($1, 'Register', $2, $3, 'active', true) RETURNING id`,
    [tenant.tenantId, tenant.branchId, tenant.warehouseId],
  )
  await rows('INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ($1, $2, $3, true)',
    [tenant.tenantId, profile.id, tenant.userId])
  const [shift] = await rows<{ id: string }>(
    `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
     VALUES ($1, 'OPEN-IV08', $2, $3, $4, $5, 'open') RETURNING id`,
    [tenant.tenantId, profile.id, tenant.userId, tenant.warehouseId, tenant.branchId],
  )
  shiftId = shift.id
  await rows(`INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
    VALUES ($1, $2, 'cash', '100.000')`, [tenant.tenantId, shiftId])
})

afterAll(async () => {
  if (previousRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousRole
  await pg?.close()
})

describe('IV08 A-P05.5 historical unit and cost closure', () => {
  it('rolls back a closed-year carton return and retries the same key with the historical factor', async () => {
    const { original, carton } = await issueCarton()
    await rows('UPDATE item_units SET conversion_factor = 20, version = 2 WHERE tenant_id = $1 AND id = $2',
      [tenant.tenantId, carton])
    const attempt = returnRequests(original, carton, '1', '7.800', '7.800')
    expect(await responseOf(await attempt.preview())).toMatchObject({ status: 200, body: { lines: [{
      conversionFactor: '24.000000000', requestedBaseQuantity: '24.000', cost: '6.000', netRefund: '7.800',
    }] } })
    const setClosed = (closed: boolean) => rows('UPDATE fiscal_years SET is_closed = $1 WHERE tenant_id = $2 AND id = $3',
      [closed, tenant.tenantId, books.fiscalYearId])
    await setClosed(true)
    const before = await snapshot()
    const key = randomUUID()
    jest.mocked(logError).mockClear()
    const refusal = await responseOf(await attempt.post(key))
    expect(refusal.status).toBeGreaterThanOrEqual(400)
    expect(logError).toHaveBeenCalledWith('api/sales', expect.objectContaining({
      code: 'GL_FISCAL_YEAR_CLOSED', message: expect.stringContaining('Cannot post to closed fiscal year'),
    }), expect.objectContaining({ method: 'POST' }))
    expect(await snapshot()).toEqual(before)

    await setClosed(false)
    const retry = await responseOf(await attempt.post(key))
    expect(retry).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    await expectReturn(retry.body.id, original, '24.000', '6.000', '7.800')
    expect(await lines(retry.body.id)).toEqual([expect.objectContaining({ conversion_factor: '24.000000000' })])
    await expectVoucherBalance(retry.body.id, '13.800')
    expect(await stock(original.itemId)).toBe('48.000')
    expect(await rows('SELECT id FROM sales WHERE tenant_id = $1 AND return_against = $2', [tenant.tenantId, original.saleId]))
      .toEqual([{ id: retry.body.id }])
  })

  it('exhausts the carton with a six-pack and 18 pieces, rejects 19, and replays without writes', async () => {
    const { original, piece } = await issueCarton()
    const [pack] = await rows<{ id: string }>(
      `WITH unit AS (
         INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
         VALUES ($1, 'pack6', 'Pack of six', 'Pack of six') RETURNING id
       )
       INSERT INTO item_units (
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment, is_base,
         allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version
       )
       SELECT $1, $2, id, 6, 1, false, true, true, false, false, false, true, 1 FROM unit RETURNING id`, [tenant.tenantId, original.itemId],
    )
    const first = returnRequests(original, pack.id, '1', '1.950', '1.950')
    const partial = await responseOf(await first.post())
    expect(partial).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    await expectReturn(partial.body.id, original, '6.000', '1.500', '1.950')
    expect(await stock(original.itemId)).toBe('30.000')

    const before = await snapshot()
    const excess = returnRequests(original, piece, '19', '0.325', '6.175')
    for (const send of [excess.preview, excess.post]) {
      expect(await responseOf(await send())).toMatchObject({
        status: 400, body: { code: 'RETURN_ITEM_OVER_QUANTITY' },
      })
      expect(await snapshot()).toEqual(before)
    }

    const exact = returnRequests(original, piece, '18', '0.325', '5.850')
    expect(await responseOf(await exact.preview())).toMatchObject({ status: 200, body: { lines: [{
      priorReturnedBaseQuantity: '6.000', requestedBaseQuantity: '18.000', remainingBaseQuantityAfter: '0.000',
      cost: '4.500', netRefund: '5.850',
    }] } })
    const key = randomUUID()
    const committed = await responseOf(await exact.post(key))
    expect(committed).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    expect(committed.body.id).not.toBe(partial.body.id)
    await expectReturn(committed.body.id, original, '18.000', '4.500', '5.850')
    await expectVoucherBalance(committed.body.id, '10.350')
    expect(await stock(original.itemId)).toBe('48.000')
    const exhausted = await snapshot()
    expect(await responseOf(await exact.post(key))).toEqual(committed)
    expect(await snapshot()).toEqual(exhausted)
  })

  it('rejects a fraction the stock scale cannot store before touching stock or GL', async () => {
    const item = await seedReferenceFixture(pg, tenant, 'F')
    if (!item.gramMappingId) throw new Error('Missing gram mapping')
    expect(await stock(item.itemId)).toBe('10.000')
    const before = await snapshot()
    const body = saleBody({
      itemId: item.itemId, itemUnitId: item.gramMappingId, quantity: '0.500', unitPrice: '0.001', total: '0.001',
    })
    expect(await responseOf(await postSale(request('sales', {
      ...body, payments: [{ method: 'cash', amount: '0.001' }],
    }, randomUUID())))).toMatchObject({ status: 400, body: { code: 'UOM_QTY_NOT_REPRESENTABLE' } })
    expect(await snapshot()).toEqual(before)
  })

  it('links preview, real return, source movement and profitability after catalogue cost drift', async () => {
    const item = await seedReferenceFixture(pg, tenant, 'W')
    const reprice = (cost: string) => rows('UPDATE items SET cost_price = $1, selling_price = 2 WHERE tenant_id = $2 AND id = $3',
      [cost, tenant.tenantId, item.itemId])
    await reprice('1.250')
    const original = await issue({
      itemId: item.itemId, itemUnitId: item.baseMappingId, quantity: '4', unitPrice: '2.000', total: '8.000',
    })
    expect(await lines(original.saleId)).toEqual([expect.objectContaining({ base_quantity: '4.000', line_cogs: '5.000' })])
    const issued = await movements(original.saleId)
    expect(issued).toEqual([expect.objectContaining({
      id: expect.any(String), sale_item_id: original.lineId, quantity: '4.000', type: 'out', reference_type: 'sale',
    })])
    await expectVoucherBalance(original.saleId, '21.000')

    const profitability = async () => {
      const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
      const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
      const query = '?groupBy=item&fromDate=' + from + '&toDate=' + to
      return {
        item: await responseOf(await itemProfitability(new NextRequest('http://localhost/api/reports/item-profitability' + query))),
        margin: await responseOf(await marginAnalysis(new NextRequest('http://localhost/api/reports/margin-analysis' + query))),
      }
    }
    await reprice('9.000')
    const attempt = returnRequests(original, item.baseMappingId, '2', '2.000', '4.000')
    expect(await responseOf(await attempt.preview())).toMatchObject({ status: 200, body: { lines: [{
      originalSaleItemId: original.lineId, requestedBaseQuantity: '2.000', cost: '2.500', netRefund: '4.000',
    }] } })
    const returned = await responseOf(await attempt.post())
    expect(returned).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    await expectReturn(returned.body.id, original, '2.000', '2.500', '4.000')
    expect(await rows(
      `SELECT movement.id AS original_movement_id, movement.reference_id AS original_sale_id, returned.returned_cogs
       FROM sale_items returned JOIN stock_movements movement
         ON movement.tenant_id = returned.tenant_id AND movement.sale_item_id = returned.original_sale_item_id
       WHERE returned.tenant_id = $1 AND returned.sale_id = $2`, [tenant.tenantId, returned.body.id],
    )).toEqual([{ original_movement_id: issued[0].id, original_sale_id: original.saleId, returned_cogs: '2.500' }])
    expect(await movements(original.saleId)).toEqual(issued)
    expect(await stock(original.itemId)).toBe('46.000')
    await expectVoucherBalance(returned.body.id, '6.500')

    await reprice('11.111')
    expect(await profitability()).toMatchObject({
      item: { status: 200, body: [{ qtySold: 2, totalRevenue: 4, totalCost: 2.5, totalProfit: 1.5 }] },
      margin: { status: 200, body: {
        data: [{ unitsSold: 2, totalRevenue: 4, totalCost: 2.5, grossProfit: 1.5 }],
        summary: { totalRevenue: 4, totalCost: 2.5, totalProfit: 1.5, itemCount: 1 },
      } },
    })
  })

  it('releases the voided return allowance and keeps both stock and ledger histories', async () => {
    const { original, carton, piece } = await issueCarton()
    const partial = await responseOf(await returnRequests(original, piece, '6', '0.325', '1.950').post())
    expect(partial).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    const id = partial.body.id
    await expectReturn(id, original, '6.000', '1.500', '1.950')
    const all = returnRequests(original, carton, '1', '7.800', '7.800')
    expect(await responseOf(await all.preview())).toMatchObject({
      status: 400, body: { code: 'RETURN_ITEM_OVER_QUANTITY' },
    })
    const originalGL = await gl(id)
    const [restoration] = await movements(id)
    const originalLine = await lines(id)

    // Sales disallows direct return voids. Seed the cancelled history beside
    // the real posted return so the test exercises how preview and POST read it.
    await withoutTenant(async tx => {
      await postVoidToGL(tx, tenant.tenantId, originalGL[0].voucher_type, id)
    })
    await pg.transaction(async tx => {
      await tx.query("UPDATE sales SET status = 'void', voided_at = now() WHERE tenant_id = $1 AND id = $2", [tenant.tenantId, id])
      await tx.query('UPDATE payments SET voided_at = now() WHERE tenant_id = $1 AND sale_id = $2', [tenant.tenantId, id])
      await tx.query('UPDATE warehouse_stock SET current_stock = current_stock - 6 WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3',
        [tenant.tenantId, original.itemId, tenant.warehouseId])
      await tx.query(
        `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity, reference_type, reference_id)
         VALUES ($1, $2, $3, $4, 'out', '6.000', 'return_void', $5)`,
        [tenant.tenantId, tenant.branchId, tenant.warehouseId, original.itemId, id],
      )
    })
    expect(await stock(original.itemId)).toBe('24.000')
    const voidedGL = await gl(id)
    expect(voidedGL).toHaveLength(originalGL.length * 2)
    expect(voidedGL).toEqual(expect.arrayContaining(originalGL))
    for (const entry of originalGL) {
      expect(voidedGL).toContainEqual(expect.objectContaining({
        account_id: entry.account_id, debit: entry.credit, credit: entry.debit,
        voucher_number: expect.stringMatching(/^REV-/),
      }))
    }
    await expectVoucherBalance(id, '6.900')
    const voidedMovements = await movements(id)
    expect(voidedMovements).toEqual([
      restoration, expect.objectContaining({ reference_type: 'return_void', type: 'out', quantity: '6.000' }),
    ])

    const beforePreview = await snapshot()
    expect(await responseOf(await all.preview())).toMatchObject({ status: 200, body: { lines: [{
      priorReturnedBaseQuantity: '0.000', requestedBaseQuantity: '24.000', remainingBaseQuantityAfter: '0.000',
      cost: '6.000', netRefund: '7.800',
    }] } })
    await expectUnchanged(pg, tenant.tenantId, beforePreview.tables)
    const replacement = await responseOf(await all.post())
    expect(replacement).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    expect(replacement.body.id).not.toBe(id)
    await expectReturn(replacement.body.id, original, '24.000', '6.000', '7.800')
    expect(await stock(original.itemId)).toBe('48.000')
    expect(await lines(id)).toEqual(originalLine)
    expect(await movements(id)).toEqual(voidedMovements)
    expect(await gl(id)).toEqual(voidedGL)
    await expectVoucherBalance(replacement.body.id, '13.800')
    await expectVoucherBalance(original.saleId, '21.600')
  })
})
