/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { BranchScopeError } from '@/lib/branches/errors'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { createLegacyItem, createUomTenant, seedReferenceFixture, setStock, type ReferenceFixture, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'
import { isUomError } from '../errors'
import { lockAndValidateSaleUnits } from '../sale'

let pg: PGlite
let mockPool: ReturnType<typeof pgliteAsPool>
let previousDatabaseAppRole: string | undefined
let tenantSequence = 0
jest.setTimeout(300000)
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))

function session(tenant: UomTenantFixture) {
  return { user: { id: tenant.userId, accountId: null, email: `${tenant.slug}@example.test`, name: 'Owner', role: 'owner' as const, tenantId: tenant.tenantId, tenantSlug: tenant.slug, tenantName: tenant.slug, businessType: 'retail' as const, aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const } }
}

function line(_tenant: UomTenantFixture, fixture: ReferenceFixture, overrides: Record<string, unknown> = {}) {
  return {
    itemId: fixture.itemId, name: 'Fixture item', quantity: '1',
    itemUnitId: fixture.baseMappingId, unitVersion: 1, baseQuantity: '1', serialNumberIds: [],
    ...overrides,
  }
}

function lockInput(tenant: UomTenantFixture, lines: Array<ReturnType<typeof line>>, overrides: Record<string, unknown> = {}) {
  return {
    tenantId: tenant.tenantId, branchId: tenant.branchId, warehouseId: tenant.warehouseId,
    scope: { mode: 'company' as const }, currency: 'KWD', uomContractVersion: 1 as const, lines, ...overrides,
  } as Parameters<typeof lockAndValidateSaleUnits>[1]
}

function createTenant(slug: string) {
  tenantSequence += 1
  return createUomTenant(pg, `${slug}-${tenantSequence}`)
}

async function lock(tenant: UomTenantFixture, input: Parameters<typeof lockAndValidateSaleUnits>[1]) {
  return withTenantTransaction(session(tenant), (db) => lockAndValidateSaleUnits(db, input))
}

async function expectCode(action: () => Promise<unknown>, code: string): Promise<void> {
  try { await action() } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
    return
  }
  throw new Error(`Expected UOM refusal ${code}`)
}

beforeAll(async () => {
  previousDatabaseAppRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  mockPool = pgliteAsPool(pg)
})
afterAll(async () => {
  if (previousDatabaseAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousDatabaseAppRole
  await pg.close()
})

describe('locked sale UOM plan', () => {
  it('locks sorted and deduplicated item, unit, mapping, stock-pair and serial identifiers', async () => {
    const tenant = await createTenant('sale-lock-sort')
    const w = await seedReferenceFixture(pg, tenant, 'W')
    const s = await seedReferenceFixture(pg, tenant, 'S')
    const flour = await seedReferenceFixture(pg, tenant, 'F')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, w.itemId, '48.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, s.itemId, '12.000')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, flour.itemId, '5.000')
    const plan = await lock(tenant, lockInput(tenant, [
      line(tenant, s, { itemUnitId: s.cartonMappingId, unitVersion: 1, conversionFactor: '12', baseQuantity: '12', serialNumberIds: s.serialIds }),
      line(tenant, w, { itemUnitId: w.cartonMappingId, unitVersion: 1, conversionFactor: '24', baseQuantity: '24' }),
      line(tenant, w),
    ], { ingredients: [
      { itemId: flour.itemId, warehouseId: tenant.warehouseId, direction: 'deduct', quantity: '2.5000', conversionFactor: '0.001' },
      { itemId: flour.itemId, warehouseId: tenant.warehouseId, direction: 'deduct', quantity: '2.5000', conversionFactor: '0.001' },
    ] }))
    expect(plan.ingredientPlan?.groups).toMatchObject([{ baseQuantityText: '0.005' }])
    const { lockSet } = plan
    for (const ids of [lockSet.itemIds, lockSet.unitIds, lockSet.itemUnitIds, lockSet.serialIds]) {
      expect(ids).toEqual([...new Set(ids)].sort())
    }
    expect(lockSet.stockPairs).toEqual([...lockSet.stockPairs].sort((a, b) => `${a.itemId}:${a.warehouseId}` < `${b.itemId}:${b.warehouseId}` ? -1 : `${a.itemId}:${a.warehouseId}` > `${b.itemId}:${b.warehouseId}` ? 1 : 0))
    expect(lockSet.serialIds).toEqual([...s.serialIds].sort())
  })

  it.each([
    ['version bump', 'UPDATE item_units SET version = 2 WHERE id = $1', 'UOM_CONFIG_STALE'],
    ['deactivated mapping', 'UPDATE item_units SET is_active = false, is_default_purchase = false, is_default_sale = false WHERE id = $1', 'UOM_UNIT_INACTIVE'],
    ['deactivated carton unit', 'UPDATE units_of_measure SET is_active = false WHERE id = $1', 'UOM_UNIT_INACTIVE'],
    ['deactivated item', 'UPDATE items SET is_active = false WHERE id = $1', 'UOM_REFERENCE_INVALID'],
    ['revoked sale context', 'UPDATE item_units SET allow_sale = false, is_default_sale = false WHERE id = $1', 'UOM_CONTEXT_NOT_ALLOWED'],
  ])('revalidates %s while locked', async (_case, sql, code) => {
    const tenant = await createTenant(`sale-revalidate-${String(_case).replaceAll(' ', '-')}`)
    const fixture = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '48.000')
    const target = _case === 'deactivated carton unit' ? fixture.cartonUnitId : _case === 'deactivated item' ? fixture.itemId : fixture.cartonMappingId
    await pg.query(sql, [target])
    await expectCode(() => lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      itemUnitId: fixture.cartonMappingId, unitVersion: 1, conversionFactor: '24', baseQuantity: '24',
    })])), code)
  })

  it.each([['29.000', true], ['28.000', false]])('aggregates carton plus pieces against %s physical stock', async (stock, allowed) => {
    const tenant = await createTenant(`sale-stock-${stock.replace('.', '-')}`)
    const fixture = await seedReferenceFixture(pg, tenant, 'WD')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, stock)
    const lines = [
      line(tenant, fixture, { itemUnitId: fixture.cartonMappingId, unitVersion: 1, conversionFactor: '24', quantity: '1', baseQuantity: '24' }),
      line(tenant, fixture, { quantity: '5', baseQuantity: '5' }),
    ]
    if (allowed) {
      await expect(lock(tenant, lockInput(tenant, lines))).resolves.toBeDefined()
      await expectCode(() => lock(tenant, lockInput(tenant, lines, { ingredients: [
        { itemId: fixture.itemId, warehouseId: tenant.warehouseId, direction: 'deduct', quantity: '1', conversionFactor: '1' },
      ] })), 'INSUFFICIENT_STOCK')
    } else await expectCode(() => lock(tenant, lockInput(tenant, lines)), 'INSUFFICIENT_STOCK')
  })

  it('subtracts own holds and persistent warehouse reservations, with negative-stock and untracked overrides', async () => {
    const tenant = await createTenant('sale-hold-lock')
    const fixture = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '30.000', '0.000')
    const insertHold = async (holdNumber: string, quantity: string) => {
      const result = await pg.query<{ id: string }>(
        `INSERT INTO held_sales (tenant_id, hold_number, customer_id, warehouse_id, branch_id, cart_items, subtotal, held_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, '0.000', $7, now() + interval '1 day') RETURNING id`,
        [tenant.tenantId, holdNumber, tenant.customerId, tenant.warehouseId, tenant.branchId,
          JSON.stringify([{ itemId: fixture.itemId, quantity }]), tenant.userId],
      )
      return result.rows[0]?.id ?? ''
    }
    await insertHold('H-LOCK-COMPETING', '6.000')
    const ownHoldId = await insertHold('H-LOCK-OWN', '24.000')
    const carton = line(tenant, fixture, {
      itemUnitId: fixture.cartonMappingId, unitVersion: 1, conversionFactor: '24', baseQuantity: '24',
    })
    await expectCode(() => lock(tenant, lockInput(tenant, [carton])), 'INSUFFICIENT_STOCK')
    await expect(lock(tenant, lockInput(tenant, [carton], { excludeHeldSaleId: ownHoldId }))).resolves.toBeDefined()

    await pg.query('UPDATE held_sales SET expires_at = now() - interval \'1 day\' WHERE tenant_id = $1', [tenant.tenantId])
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '30.000', '10.000')
    await expectCode(() => lock(tenant, lockInput(tenant, [line(tenant, fixture, { quantity: '24', baseQuantity: '24' })])), 'INSUFFICIENT_STOCK')
    await expect(lock(tenant, lockInput(tenant, [line(tenant, fixture, { quantity: '20', baseQuantity: '20' })]))).resolves.toBeDefined()

    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '0.000')
    await expectCode(() => lock(tenant, lockInput(tenant, [line(tenant, fixture)])), 'INSUFFICIENT_STOCK')
    await expect(lock(tenant, lockInput(tenant, [line(tenant, fixture)], { allowNegativeStock: true }))).resolves.toBeDefined()
    await pg.query('UPDATE items SET track_stock = false WHERE tenant_id = $1 AND id = $2', [tenant.tenantId, fixture.itemId])
    await expect(lock(tenant, lockInput(tenant, [line(tenant, fixture)]))).resolves.toBeDefined()
  })

  it('accepts eligible serials and rejects sold or out-of-scope serial references', async () => {
    const tenant = await createTenant('sale-serial-lock')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '12.000')
    const carton = line(tenant, fixture, { itemUnitId: fixture.cartonMappingId, unitVersion: 1, conversionFactor: '12', baseQuantity: '12', serialNumberIds: fixture.serialIds })
    await expect(lock(tenant, lockInput(tenant, [carton]))).resolves.toBeDefined()
    await pg.query("UPDATE item_serial_numbers SET status = 'sold' WHERE id = $1", [fixture.serialIds[0]])
    await expectCode(() => lock(tenant, lockInput(tenant, [carton])), 'UOM_SERIAL_INVALID')
  })

  it('rejects a sold serial and serials belonging to another warehouse, item or tenant', async () => {
    const tenant = await createTenant('sale-serial-scope')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    const otherItemId = await createLegacyItem(pg, tenant.tenantId, { name: 'Other serial item', sku: 'OTHER-S', trackSerialNumbers: true })
    const otherTenant = await createTenant('sale-serial-foreign-tenant')
    const foreignFixture = await seedReferenceFixture(pg, otherTenant, 'S')
    const secondBranch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default) VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenant.tenantId, tenant.activityId],
    )
    const secondWarehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default) VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, secondBranch.rows[0]?.id],
    )
    const attempt = (ids: string[]) => lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      itemUnitId: fixture.cartonMappingId, conversionFactor: '12', baseQuantity: '12', serialNumberIds: ids,
    })]))
    const initial = fixture.serialIds
    await pg.query("UPDATE item_serial_numbers SET status = 'sold' WHERE id = $1", [initial[0]])
    await expectCode(() => attempt(initial), 'UOM_SERIAL_INVALID')
    await pg.query("UPDATE item_serial_numbers SET status = 'available' WHERE id = $1", [initial[0]])
    await pg.query('UPDATE item_serial_numbers SET warehouse_id = $1 WHERE id = $2', [secondWarehouse.rows[0]?.id, initial[0]])
    await expectCode(() => attempt(initial), 'UOM_SERIAL_INVALID')
    await pg.query('UPDATE item_serial_numbers SET warehouse_id = $1, item_id = $2 WHERE id = $3', [tenant.warehouseId, otherItemId, initial[0]])
    await expectCode(() => attempt(initial), 'UOM_SERIAL_INVALID')
    await expectCode(() => attempt([foreignFixture.serialIds[0] ?? '', ...initial.slice(1)]), 'UOM_SERIAL_INVALID')
  })

  it('freezes the locked valuation rate in total and line COGS', async () => {
    const tenant = await createTenant('sale-cogs-lock')
    const fixture = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '48.000')
    const plan = await lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      itemUnitId: fixture.cartonMappingId, conversionFactor: '24', baseQuantity: '24',
    })]))
    expect(plan.totalCogs).toBe('6.000')
    expect(plan.lines[0]?.cost.lineCogs).toBe('6.000')
    await pg.query("UPDATE items SET valuation_rate = '0.300' WHERE id = $1", [fixture.itemId])
    const revalued = await lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      itemUnitId: fixture.cartonMappingId, conversionFactor: '24', baseQuantity: '24',
    })]))
    expect(revalued.lines[0]?.unitCostLocked).toBe('0.300')
    expect(revalued.totalCogs).toBe('7.200')
    const measured = await seedReferenceFixture(pg, tenant, 'M')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, measured.itemId, '5.000')
    const weighed = await lock(tenant, lockInput(tenant, [line(tenant, measured, {
      quantity: '1', measuredQuantity: '0.350', measurementUnitCode: 'kg', unitPrice: undefined, total: '0.840', baseQuantity: '0.350',
    })]))
    expect(weighed.totalCogs).toBe('0.420')
    expect(weighed.lines[0]?.cost.lineCogs).toBe('0.420')
  })

  it('rejects cross-tenant item, mapping and warehouse references plus branch/warehouse mismatches', async () => {
    const a = await createTenant('sale-isolation-a')
    const b = await createTenant('sale-isolation-b')
    const fixtureA = await seedReferenceFixture(pg, a, 'W')
    const fixtureB = await seedReferenceFixture(pg, b, 'W')
    await setStock(pg, a.tenantId, a.warehouseId, fixtureA.itemId, '48.000')
    await setStock(pg, b.tenantId, b.warehouseId, fixtureB.itemId, '48.000')
    await expectCode(() => lock(b, lockInput(b, [line(b, fixtureA)])), 'UOM_REFERENCE_INVALID')
    await expectCode(() => lock(b, lockInput(b, [line(b, fixtureB, {
      itemUnitId: fixtureA.baseMappingId,
    })])), 'UOM_REFERENCE_INVALID')
    await expectCode(() => lock(b, lockInput(b, [line(b, fixtureB)], { warehouseId: a.warehouseId })), 'UOM_REFERENCE_INVALID')

    const branch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default) VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [a.tenantId, a.activityId],
    )
    const warehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default) VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [a.tenantId, branch.rows[0]?.id],
    )
    await expectCode(() => lock(a, lockInput(a, [line(a, fixtureA)], {
      branchId: a.branchId,
      warehouseId: warehouse.rows[0]?.id ?? '',
    })), 'UOM_REFERENCE_INVALID')
    await expectCode(() => lock(a, lockInput(a, [line(a, fixtureA)], {
      branchId: a.branchId,
      ingredients: [{ itemId: fixtureA.itemId, warehouseId: warehouse.rows[0]?.id ?? '', direction: 'deduct', quantity: '1', conversionFactor: '1' }],
    })), 'UOM_REFERENCE_INVALID')
  })

  it('validates required modifiers and uses tenant catalogue prices', async () => {
    const tenant = await createTenant('sale-modifier-validation')
    const fixture = await seedReferenceFixture(pg, tenant, 'W')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '48.000')
    const group = await pg.query<{ id: string }>(
      `INSERT INTO modifier_groups (tenant_id, name, min_selections, max_selections, is_required, is_active)
       VALUES ($1, 'Required modifier', 1, 1, true, true) RETURNING id`,
      [tenant.tenantId],
    )
    const groupId = group.rows[0]?.id ?? ''
    const modifier = await pg.query<{ id: string }>(
      `INSERT INTO modifiers (tenant_id, group_id, name, price, is_active)
       VALUES ($1, $2, 'Extra', '0.250', true) RETURNING id`,
      [tenant.tenantId, groupId],
    )
    const modifierId = modifier.rows[0]?.id ?? ''
    await pg.query(
      'INSERT INTO modifier_group_items (tenant_id, modifier_group_id, item_id) VALUES ($1, $2, $3)',
      [tenant.tenantId, groupId, fixture.itemId],
    )
    await expectCode(() => lock(tenant, lockInput(tenant, [line(tenant, fixture)])), 'MODIFIER_SELECTION_INVALID')
    await expectCode(() => lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      modifiers: [{ id: modifierId, optionId: groupId, price: '0.001', quantity: '0', name: 'Extra' }],
      modifiersValid: true,
    })])), 'MODIFIER_SELECTION_INVALID')
    const plan = await lock(tenant, lockInput(tenant, [line(tenant, fixture, {
      modifiers: [{ id: modifierId, optionId: groupId, price: '0.001', quantity: '1', name: 'Extra' }],
      modifiersValid: true,
    })]))
    expect(plan.lines[0]?.pricing?.modifiersMinor).toBe(BigInt(250))
  })

  it('refuses a branch outside the actor scope', async () => {
    const tenant = await createTenant('sale-scope-lock')
    const fixture = await seedReferenceFixture(pg, tenant, 'W')
    const branch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default) VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenant.tenantId, tenant.activityId],
    )
    const warehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default) VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, branch.rows[0]?.id],
    )
    const scoped = { ...session(tenant), user: { ...session(tenant).user, mode: 'scoped' as const } }
    const scope = { mode: 'scoped' as const, branchIds: [tenant.branchId] }
    const result = withTenantTransaction(scoped, (db) => lockAndValidateSaleUnits(db, {
      ...lockInput(tenant, [line(tenant, fixture)]), branchId: branch.rows[0]?.id ?? '',
      warehouseId: warehouse.rows[0]?.id ?? '', scope,
    }))
    await expect(result).rejects.toBeInstanceOf(BranchScopeError)
    await expect(result).rejects.toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })
})
