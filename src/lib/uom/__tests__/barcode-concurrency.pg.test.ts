/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { Pool, type PoolClient } from 'pg'
import type { PGlite } from '@electric-sql/pglite'
import { createUomTenant, seedReferenceFixture, setStock, type ReferenceFixture, type UomTenantFixture } from '../test-support/fixtures'
import { resolveExactBarcodeLookup } from '../barcode'
import { uomErrorResponse } from '../http'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import type { CompanySession } from '@/lib/auth'

let mockPool: unknown
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

interface RaceOutcome {
  label: string
  status: number
  code: string | null
  error: string | null
}

function asCompanySession(tenant: UomTenantFixture): CompanySession {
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

function makeBarrier(count: number): () => Promise<void> {
  let remaining = count
  let release: (() => void) | null = null
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return async () => {
    remaining -= 1
    if (remaining === 0 && release) release()
    await ready
  }
}

function pgShimOf(client: PoolClient): PGlite {
  return {
    query: client.query.bind(client),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      await client.query('BEGIN')
      try {
        const value = await fn(client)
        await client.query('COMMIT')
        return value
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      }
    },
  } as unknown as PGlite
}

async function runContendedUpdate(
  pool: Pool,
  tenantId: string,
  label: string,
  waitBarrier: () => Promise<void>,
  sqlText: string,
  params: unknown[],
): Promise<RaceOutcome> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL ROLE app_user')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    await client.query("SELECT set_config('app.branch_ids', '*', true)")
    await waitBarrier()
    await client.query(sqlText, params)
    await client.query('COMMIT')
    return { label, status: 200, code: null, error: null }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    const mapped = uomErrorResponse(err)
    if (!mapped) throw err
    const body = (await mapped.json()) as { code: string; error: string }
    return { label, status: mapped.status, code: body.code, error: body.error }
  } finally {
    client.release()
  }
}

async function readMoneyAndStockBaseline(
  client: PoolClient,
  tenantId: string,
  itemIds: string[],
) {
  const stock = await client.query<{ item_id: string; current_stock: string; reserved_stock: string }>(
    `SELECT item_id, current_stock::text AS current_stock, reserved_stock::text AS reserved_stock
     FROM warehouse_stock
     WHERE tenant_id = $1 AND item_id = ANY($2::uuid[])
     ORDER BY item_id`,
    [tenantId, itemIds],
  )
  const prices = await client.query<{ id: string; selling_price: string; cost_price: string }>(
    `SELECT id, selling_price::text AS selling_price, cost_price::text AS cost_price
     FROM items
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])
     ORDER BY id`,
    [tenantId, itemIds],
  )
  const counts = await client.query<{ sales_count: string; purchases_count: string }>(
    `SELECT
       (SELECT count(*)::text FROM sales WHERE tenant_id = $1) AS sales_count,
       (SELECT count(*)::text FROM purchases WHERE tenant_id = $1) AS purchases_count`,
    [tenantId],
  )
  return {
    stock: stock.rows,
    prices: prices.rows,
    counts: counts.rows[0],
  }
}

// TEST_PG_URL must point at a migrated disposable local test database.
const url = process.env.TEST_PG_URL
const describePg = url ? describe : describe.skip

describePg('US6 barcode concurrency races (T113, FR-074)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let pool: Pool

  beforeAll(() => {
    const target = new URL(url!)
    expect(['localhost', '127.0.0.1', '[::1]']).toContain(target.hostname)
    expect(target.pathname).toMatch(/test|disposable/i)
    pool = new Pool({ connectionString: url, max: 6 })
    mockPool = pool
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterAll(async () => {
    if (pool) await pool.end()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
  })

  async function seedTwoFixtures(): Promise<{
    tenant: UomTenantFixture
    first: ReferenceFixture
    second: ReferenceFixture
    setupClient: PoolClient
  }> {
    const setupClient = await pool.connect()
    const pg = pgShimOf(setupClient)
    const tenant = await createUomTenant(pg, 'bc-race-' + randomUUID())
    const first = await seedReferenceFixture(pg, tenant, 'WD')
    const second = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, first.itemId, '48.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, second.itemId, '24.000')
    return { tenant, first, second, setupClient }
  }

  test('US6 FR-074 mapping-vs-mapping race for 000777 commits one winner and refuses one 409 UOM_BARCODE_DUPLICATE', async () => {
    const { tenant, first, second, setupClient } = await seedTwoFixtures()
    try {
      const before = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      const waitBarrier = makeBarrier(2)

      const outcomes = await Promise.all([
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'mapping-first',
          waitBarrier,
          'UPDATE item_units SET barcode = $1 WHERE tenant_id = $2 AND id = $3',
          ['000777', tenant.tenantId, first.cartonMappingId],
        ),
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'mapping-second',
          waitBarrier,
          'UPDATE item_units SET barcode = $1 WHERE tenant_id = $2 AND id = $3',
          ['000777', tenant.tenantId, second.cartonMappingId],
        ),
      ])

      const winners = outcomes.filter((o) => o.status === 200)
      const losers = outcomes.filter((o) => o.status !== 200)
      expect(winners).toHaveLength(1)
      expect(losers).toHaveLength(1)
      expect(losers[0].status).toBe(409)
      expect(losers[0].code).toBe('UOM_BARCODE_DUPLICATE')

      const expectedItemUnitId = winners[0].label === 'mapping-first' ? first.cartonMappingId : second.cartonMappingId
      const expectedItemId = winners[0].label === 'mapping-first' ? first.itemId : second.itemId

      const session = asCompanySession(tenant)
      const resolved = await withTenant(session, (db) => resolveExactBarcodeLookup(db, {
        tenantId: tenant.tenantId,
        barcode: '000777',
        context: 'sale',
        warehouseId: tenant.warehouseId,
        scope: scopeOf(session),
      }))
      expect(resolved.itemId).toBe(expectedItemId)
      expect(resolved.itemUnitId).toBe(expectedItemUnitId)
      expect(resolved.matchedSource).toBe('unit-barcode')
      expect(resolved.conversionFactor).toBe('24')
      expect(resolved.resolvedPrice).toBe(winners[0].label === 'mapping-first' ? '7.800' : '8.400')

      const after = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      expect(after).toEqual(before)
    } finally {
      setupClient.release()
    }
  }, 120_000)

  test('US6 FR-074 item-vs-mapping race for 000777 commits one winner and refuses one 409 UOM_BARCODE_DUPLICATE', async () => {
    const { tenant, first, second, setupClient } = await seedTwoFixtures()
    try {
      const before = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      const waitBarrier = makeBarrier(2)

      const outcomes = await Promise.all([
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'item-barcode',
          waitBarrier,
          'UPDATE items SET barcode = $1 WHERE tenant_id = $2 AND id = $3',
          ['000777', tenant.tenantId, first.itemId],
        ),
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'mapping-barcode',
          waitBarrier,
          'UPDATE item_units SET barcode = $1 WHERE tenant_id = $2 AND id = $3',
          ['000777', tenant.tenantId, second.cartonMappingId],
        ),
      ])

      const winners = outcomes.filter((o) => o.status === 200)
      const losers = outcomes.filter((o) => o.status !== 200)
      expect(winners).toHaveLength(1)
      expect(losers).toHaveLength(1)
      expect(losers[0].status).toBe(409)
      expect(losers[0].code).toBe('UOM_BARCODE_DUPLICATE')

      const session = asCompanySession(tenant)
      const resolved = await withTenant(session, (db) => resolveExactBarcodeLookup(db, {
        tenantId: tenant.tenantId,
        barcode: '000777',
        context: 'sale',
        warehouseId: tenant.warehouseId,
        scope: scopeOf(session),
      }))
      if (winners[0].label === 'item-barcode') {
        expect(resolved.itemId).toBe(first.itemId)
        expect(resolved.itemUnitId).toBe(first.baseMappingId)
        expect(resolved.matchedSource).toBe('item-barcode')
        expect(resolved.conversionFactor).toBe('1')
        expect(resolved.resolvedPrice).toBe('0.350')
      } else {
        expect(resolved.itemId).toBe(second.itemId)
        expect(resolved.itemUnitId).toBe(second.cartonMappingId)
        expect(resolved.matchedSource).toBe('unit-barcode')
        expect(resolved.conversionFactor).toBe('24')
        expect(resolved.resolvedPrice).toBe('8.400')
      }

      const after = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      expect(after).toEqual(before)
    } finally {
      setupClient.release()
    }
  }, 120_000)

  test('US6 FR-074 PLU-vs-mapping race for 000778 commits one winner and refuses one 409 UOM_BARCODE_DUPLICATE', async () => {
    const { tenant, first, second, setupClient } = await seedTwoFixtures()
    try {
      const before = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      const waitBarrier = makeBarrier(2)

      const outcomes = await Promise.all([
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'item-plu',
          waitBarrier,
          'UPDATE items SET plu_code = $1 WHERE tenant_id = $2 AND id = $3',
          ['000778', tenant.tenantId, first.itemId],
        ),
        runContendedUpdate(
          pool,
          tenant.tenantId,
          'mapping-barcode',
          waitBarrier,
          'UPDATE item_units SET barcode = $1 WHERE tenant_id = $2 AND id = $3',
          ['000778', tenant.tenantId, second.cartonMappingId],
        ),
      ])

      const winners = outcomes.filter((o) => o.status === 200)
      const losers = outcomes.filter((o) => o.status !== 200)
      expect(winners).toHaveLength(1)
      expect(losers).toHaveLength(1)
      expect(losers[0].status).toBe(409)
      expect(losers[0].code).toBe('UOM_BARCODE_DUPLICATE')

      const session = asCompanySession(tenant)
      const resolved = await withTenant(session, (db) => resolveExactBarcodeLookup(db, {
        tenantId: tenant.tenantId,
        barcode: '000778',
        context: 'sale',
        warehouseId: tenant.warehouseId,
        scope: scopeOf(session),
      }))
      if (winners[0].label === 'item-plu') {
        expect(resolved.itemId).toBe(first.itemId)
        expect(resolved.itemUnitId).toBe(first.baseMappingId)
        expect(resolved.matchedSource).toBe('item-plu')
        expect(resolved.conversionFactor).toBe('1')
        expect(resolved.resolvedPrice).toBe('0.350')
      } else {
        expect(resolved.itemId).toBe(second.itemId)
        expect(resolved.itemUnitId).toBe(second.cartonMappingId)
        expect(resolved.matchedSource).toBe('unit-barcode')
        expect(resolved.conversionFactor).toBe('24')
        expect(resolved.resolvedPrice).toBe('8.400')
      }

      const after = await readMoneyAndStockBaseline(setupClient, tenant.tenantId, [first.itemId, second.itemId])
      expect(after).toEqual(before)
    } finally {
      setupClient.release()
    }
  }, 120_000)
})
