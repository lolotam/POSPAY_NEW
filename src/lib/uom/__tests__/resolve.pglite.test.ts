/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  createLegacyItem,
  seedReferenceFixture,
  seedTenantIsolationFixture,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import {
  resolveConsumptionRelationship,
  resolveItemUnits,
  type ResolvedItemUnit,
  type UomQueryable,
} from '@/lib/uom/resolve'
import type { ConversionContext } from '@/lib/uom/types'
import { UOM_ERROR_STATUS, type UomErrorCode } from '@/lib/uom/errors'

jest.setTimeout(300000)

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

interface CustomMapping {
  id: string
  unitId: string
  itemId: string
}

async function addUnit(
  pg: PGlite,
  tenantId: string,
  code: string,
  nameEn: string,
  nameAr: string,
): Promise<string> {
  return one(await pg.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [tenantId, code, nameEn, nameAr],
  ), 'unit ' + code).id
}

async function addMapping(
  pg: PGlite,
  values: {
    tenantId: string
    itemId: string
    unitId: string
    factor: string
    increment: string
    allowPurchase: boolean
    allowSale: boolean
    allowConsumption: boolean
    active: boolean
  },
): Promise<string> {
  return one(await pg.query<{ id: string }>(
    `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
        is_active, version)
     VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, false, false, $9, 1) RETURNING id`,
    [
      values.tenantId, values.itemId, values.unitId, values.factor, values.increment,
      values.allowPurchase, values.allowSale, values.allowConsumption, values.active,
    ],
  ), 'mapping').id
}

describe('scoped UOM resolver (T015)', () => {
  let pg: PGlite
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture

  let boxMapping: CustomMapping
  let rollMapping: CustomMapping
  let trayMapping: CustomMapping
  let packMapping: CustomMapping
  let inactiveItemId: string
  let inactiveItemMappingId: string

  let queryCount = 0
  function client(): UomQueryable {
    return {
      async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
        queryCount += 1
        const result = await pg.query<R>(text, params)
        return { rows: result.rows }
      },
    }
  }

  beforeAll(async () => {
    pg = await createMigratedPglite()
    const iso = await seedTenantIsolationFixture(pg)
    a = iso.a
    b = iso.b
    wA = iso.wA
    wB = iso.wB

    const purchaseOnlyItem = await createLegacyItem(pg, a.tenantId, {
      name: 'Purchase Only', sku: 'PO-A', unit: 'pcs',
    })
    const boxUnit = await addUnit(pg, a.tenantId, 'box', 'Box', 'صندوق')
    const boxMappingId = await addMapping(pg, {
      tenantId: a.tenantId, itemId: purchaseOnlyItem, unitId: boxUnit,
      factor: '6', increment: '1.0000',
      allowPurchase: true, allowSale: false, allowConsumption: false, active: true,
    })
    boxMapping = { id: boxMappingId, unitId: boxUnit, itemId: purchaseOnlyItem }

    const inactiveMappingItem = await createLegacyItem(pg, a.tenantId, {
      name: 'Inactive Mapping', sku: 'IM-A', unit: 'pcs',
    })
    const rollUnit = await addUnit(pg, a.tenantId, 'roll', 'Roll', 'لفة')
    const rollMappingId = await addMapping(pg, {
      tenantId: a.tenantId, itemId: inactiveMappingItem, unitId: rollUnit,
      factor: '5', increment: '1.0000',
      allowPurchase: true, allowSale: true, allowConsumption: true, active: false,
    })
    rollMapping = { id: rollMappingId, unitId: rollUnit, itemId: inactiveMappingItem }

    const inactiveUnitItem = await createLegacyItem(pg, a.tenantId, {
      name: 'Inactive Unit', sku: 'IU-A', unit: 'pcs',
    })
    const trayUnit = await addUnit(pg, a.tenantId, 'tray', 'Tray', 'صينية')
    const trayMappingId = await addMapping(pg, {
      tenantId: a.tenantId, itemId: inactiveUnitItem, unitId: trayUnit,
      factor: '10', increment: '1.0000',
      allowPurchase: true, allowSale: true, allowConsumption: true, active: true,
    })
    await pg.query('UPDATE units_of_measure SET is_active = false WHERE tenant_id = $1 AND id = $2', [
      a.tenantId, trayUnit,
    ])
    trayMapping = { id: trayMappingId, unitId: trayUnit, itemId: inactiveUnitItem }

    inactiveItemId = await createLegacyItem(pg, a.tenantId, {
      name: 'Inactive Item', sku: 'II-A', unit: 'pcs', isActive: false,
    })
    inactiveItemMappingId = one(await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
      [a.tenantId, inactiveItemId],
    ), 'inactive item base').id

    const versionedItem = await createLegacyItem(pg, a.tenantId, {
      name: 'Versioned', sku: 'VER-A', unit: 'pcs',
    })
    const packUnit = await addUnit(pg, a.tenantId, 'pack', 'Pack', 'عبوة')
    const packMappingId = await addMapping(pg, {
      tenantId: a.tenantId, itemId: versionedItem, unitId: packUnit,
      factor: '12', increment: '1.0000',
      allowPurchase: true, allowSale: true, allowConsumption: true, active: true,
    })
    const updated = one(await pg.query<{ version: number }>(
      'UPDATE item_units SET selling_price = 1.500 WHERE tenant_id = $1 AND id = $2 RETURNING version',
      [a.tenantId, packMappingId],
    ), 'version update')
    expect(updated.version).toBe(2)
    packMapping = { id: packMappingId, unitId: packUnit, itemId: versionedItem }
  })

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('batch-resolves scoped mappings once and preserves factors, increments and versions', async () => {
    queryCount = 0
    await asAppUser(pg, a.tenantId, async () => {
      const resolved = await resolveItemUnits(client(), [
        { tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context: 'sale', branchId: a.branchId },
        { tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId, context: 'purchase' },
        { tenantId: a.tenantId, itemId: wA.itemId, unitCode: ' CARTON ', context: 'sale' },
        { tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context: 'consumption' },
      ], { allowedBranchIds: [a.branchId], canRead: true })

      expect(resolved).toHaveLength(4)
      const expectedBase: ResolvedItemUnit = {
        tenantId: a.tenantId,
        itemId: wA.itemId,
        itemUnitId: wA.baseMappingId,
        unitId: wA.baseUnitId,
        unitCode: 'pcs',
        baseUnitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        isBase: true,
        allowPurchase: true,
        allowSale: true,
        allowConsumption: true,
        isActive: true,
      }
      const expectedCarton: ResolvedItemUnit = {
        tenantId: a.tenantId,
        itemId: wA.itemId,
        itemUnitId: wA.cartonMappingId as string,
        unitId: wA.cartonUnitId as string,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        isBase: false,
        allowPurchase: true,
        allowSale: true,
        allowConsumption: false,
        isActive: true,
      }
      expect(resolved).toEqual([expectedBase, expectedCarton, expectedCarton, expectedBase])
      expect(queryCount).toBeLessThanOrEqual(3)
    })
  })

  it('enforces tenant ownership with explicit predicates and without disclosing foreign rows', async () => {
    // Owner connection: RLS is bypassed, proving the explicit tenant_id predicates in every query.
    const owner = client()
    await expectUomError(() => resolveItemUnits(owner, [{
      tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wB.baseMappingId, context: 'sale',
    }]), 'UOM_REFERENCE_INVALID')
    await expectUomError(() => resolveItemUnits(owner, [{
      tenantId: b.tenantId, itemId: wB.itemId, itemUnitId: wB.baseMappingId, context: 'sale',
    }, {
      tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context: 'sale',
    }]), 'UOM_REFERENCE_INVALID')

    await asAppUser(pg, a.tenantId, async () => {
      const foreignById = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wB.baseMappingId, context: 'sale',
      }]).catch((error: { code?: string; message?: string }) => error)
      const unknownById = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: crypto.randomUUID(), context: 'sale',
      }]).catch((error: { code?: string; message?: string }) => error)
      expect(foreignById).toMatchObject({ code: 'UOM_REFERENCE_INVALID' })
      expect(unknownById).toMatchObject({ code: 'UOM_REFERENCE_INVALID' })
      expect((foreignById as { message?: string }).message).toBe((unknownById as { message?: string }).message)

      const foreignCode = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wB.itemId, unitCode: 'carton', context: 'sale',
      }]).catch((error: { code?: string; message?: string }) => error)
      const unknownCode = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, unitCode: 'kg', context: 'sale',
      }]).catch((error: { code?: string; message?: string }) => error)
      expect(foreignCode).toMatchObject({ code: 'UOM_REFERENCE_INVALID' })
      expect(unknownCode).toMatchObject({ code: 'UOM_INCOMPATIBLE_UNIT' })
      // Foreign item and foreign mapping ids must not disclose which row exists.
      expect((foreignById as { message?: string }).message).toBe((foreignCode as { message?: string }).message)
    })
  })

  it('enforces branch scope and read permissions before loading or revealing mappings', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId,
        context: 'sale', branchId: b.branchId,
      }], { allowedBranchIds: [a.branchId] }), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context: 'sale',
      }], { canRead: false }), 'UOM_PERMISSION_DENIED')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context: 'sale',
      }], { allowedBranchIds: [a.branchId], canRead: false }), 'UOM_PERMISSION_DENIED')
      const allowed = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId,
        context: 'sale', branchId: a.branchId,
      }], { allowedBranchIds: [a.branchId] })
      expect(allowed[0].itemUnitId).toBe(wA.baseMappingId)
    })
  })

  it('enforces item ownership, unit compatibility and identifier shape', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      // Mapping belongs to another item of the same tenant.
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: boxMapping.id, context: 'purchase',
      }]), 'UOM_ITEM_MISMATCH')
      // Malformed or missing references.
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: 'not-a-uuid', context: 'sale',
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: 'not-a-uuid', itemUnitId: wA.baseMappingId, context: 'sale',
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: 'not-a-uuid', unitCode: 'pcs', context: 'sale',
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: 'not-a-uuid', context: 'sale', allowLegacyOmission: true,
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, unitCode: 'carton', context: 'sale',
      }]), 'UOM_ITEM_MISMATCH')      // Nonexistent or foreign items are refused before mismatch, compatibility or omission checks.
      const missingItem = crypto.randomUUID()
      for (const missingRequest of [
        { tenantId: a.tenantId, itemId: missingItem, itemUnitId: wA.baseMappingId, context: 'sale' as const },
        { tenantId: a.tenantId, itemId: missingItem, unitCode: 'pcs', context: 'sale' as const },
        { tenantId: a.tenantId, itemId: missingItem, context: 'sale' as const, allowLegacyOmission: true },
        { tenantId: a.tenantId, itemId: wB.itemId, itemUnitId: wA.baseMappingId, context: 'sale' as const },
      ]) {
        await expectUomError(() => resolveItemUnits(client(), [missingRequest]), 'UOM_REFERENCE_INVALID')
      }
      // Incompatible unit labels and missing selections.
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, unitCode: 'kg', context: 'sale',
      }]), 'UOM_INCOMPATIBLE_UNIT')
      // Case-insensitive UUIDs resolve the same persisted mapping.
      const uppercase = await resolveItemUnits(client(), [{
        tenantId: a.tenantId,
        itemId: wA.itemId.toUpperCase(),
        itemUnitId: wA.baseMappingId.toUpperCase(),
        context: 'sale',
      }])
      expect(uppercase[0].itemUnitId).toBe(wA.baseMappingId)
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, context: 'sale',
      }]), 'UOM_UNIT_REQUIRED')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, unitCode: '   ', context: 'sale',
      }]), 'UOM_UNIT_REQUIRED')
      // Legacy omission resolves the active base mapping at factor one.
      const legacy = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, context: 'sale', allowLegacyOmission: true,
      }])
      expect(legacy[0].itemUnitId).toBe(wA.baseMappingId)
      expect(legacy[0].conversionFactor).toBe('1.000000000')
      const blankLegacy = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, unitCode: '  ', context: 'sale', allowLegacyOmission: true,
      }])
      expect(blankLegacy[0].itemUnitId).toBe(wA.baseMappingId)
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, context: 'sale', allowLegacyOmission: true,
      }]), 'UOM_UNIT_REQUIRED')
    })
  })

  it('applies per-context eligibility across every conversion context', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      const contexts: ConversionContext[] = [
        'purchase', 'sale', 'consumption', 'customer-return', 'supplier-return',
      ]
      const baseResults = await resolveItemUnits(client(), contexts.map((context) => ({
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId, context,
      })))
      expect(baseResults.every((row) => row.itemUnitId === wA.baseMappingId)).toBe(true)

      // Carton permits purchase and sale, not consumption.
      for (const context of ['purchase', 'sale', 'customer-return', 'supplier-return'] as ConversionContext[]) {
        const [row] = await resolveItemUnits(client(), [{
          tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId, context,
        }])
        expect(row.itemUnitId).toBe(wA.cartonMappingId)
      }
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId, context: 'consumption',
      }]), 'UOM_CONTEXT_NOT_ALLOWED')

      // Purchase-only box mapping refuses sale, customer returns and consumption.
      for (const context of ['purchase', 'supplier-return'] as ConversionContext[]) {
        const [row] = await resolveItemUnits(client(), [{
          tenantId: a.tenantId, itemId: boxMapping.itemId, itemUnitId: boxMapping.id, context,
        }])
        expect(row.itemUnitId).toBe(boxMapping.id)
      }
      for (const context of ['sale', 'customer-return', 'consumption'] as ConversionContext[]) {
        await expectUomError(() => resolveItemUnits(client(), [{
          tenantId: a.tenantId, itemId: boxMapping.itemId, itemUnitId: boxMapping.id, context,
        }]), 'UOM_CONTEXT_NOT_ALLOWED')
      }
    })
  })

  it('refuses inactive mappings, inactive units and inactive items', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: rollMapping.itemId, unitCode: 'roll', context: 'sale',
      }]), 'UOM_UNIT_INACTIVE')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: rollMapping.itemId, itemUnitId: rollMapping.id, context: 'sale',
      }]), 'UOM_UNIT_INACTIVE')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: trayMapping.itemId, unitCode: 'tray', context: 'sale',
      }]), 'UOM_UNIT_INACTIVE')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: inactiveItemId, itemUnitId: inactiveItemMappingId, context: 'sale',
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: inactiveItemId, unitCode: 'pcs', context: 'sale',
      }]), 'UOM_REFERENCE_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: inactiveItemId, context: 'sale', allowLegacyOmission: true,
      }]), 'UOM_REFERENCE_INVALID')
    })
  })

  it('enforces expected versions and asserted factors against persisted mappings', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      const [current] = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
        context: 'sale', expectedVersion: 1, assertedFactor: '24.000000000',
      }])
      expect(current.conversionFactor).toBe('24.000000000')

      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
        context: 'sale', expectedVersion: 2,
      }]), 'UOM_CONFIG_STALE')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
        context: 'sale', assertedFactor: '12',
      }]), 'UOM_FACTOR_MISMATCH')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
        context: 'sale', assertedFactor: 'not-a-number',
      }]), 'UOM_SNAPSHOT_INVALID')
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
        context: 'sale', assertedFactor: '24.0000000001',
      }]), 'UOM_SNAPSHOT_INVALID')

      // The updated mapping is at version 2; version 1 submissions are stale.
      await expectUomError(() => resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: packMapping.itemId, itemUnitId: packMapping.id,
        context: 'sale', expectedVersion: 1, assertedFactor: '12',
      }]), 'UOM_CONFIG_STALE')
      const [versioned] = await resolveItemUnits(client(), [{
        tenantId: a.tenantId, itemId: packMapping.itemId, itemUnitId: packMapping.id,
        context: 'sale', expectedVersion: 2, assertedFactor: '12.000000000',
      }])
      expect(versioned.unitVersion).toBe(2)
      expect(versioned.conversionFactor).toBe('12.000000000')
    })
  })

  it('resolves structured and proven legacy consumption relationships', async () => {
    await asAppUser(pg, a.tenantId, async () => {
      const structured = await resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.baseMappingId,
      })
      expect(structured).toMatchObject({
        itemUnitId: wA.baseMappingId,
        unitCode: 'pcs',
        baseUnitCode: 'pcs',
        conversionFactor: '1.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        baseQuantity: null,
      })
      await expectUomError(() => resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, itemUnitId: wA.cartonMappingId,
      }), 'UOM_CONTEXT_NOT_ALLOWED')

      const byCode = await resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'PCS',
      })
      expect(byCode.itemUnitId).toBe(wA.baseMappingId)
      const byArabic = await resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'قطعة',
      })
      expect(byArabic.itemUnitId).toBe(wA.baseMappingId)
      const historical = await resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'pcs', quantity: '2.5000', historical: true,
      })
      expect(historical.baseQuantity).toBe('2.5000')
      const fresh = await resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'pcs', quantity: '2.5000', historical: false,
      })
      expect(fresh.baseQuantity).toBeNull()
      await expectUomError(() => resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'kg',
      }), 'UOM_INCOMPATIBLE_UNIT')
      await expectUomError(() => resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: '   ',
      }), 'UOM_INCOMPATIBLE_UNIT')
      await expectUomError(() => resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: wA.itemId, unitLabel: 'pcs',
      }, { canRead: false }), 'UOM_PERMISSION_DENIED')
      await expectUomError(() => resolveConsumptionRelationship(client(), {
        tenantId: a.tenantId, itemId: 'not-a-uuid', unitLabel: 'pcs',
      }), 'UOM_REFERENCE_INVALID')
    })
  })

  it('reuses one tenant carton vocabulary across independent reference fixtures', async () => {
    const w12 = await seedReferenceFixture(pg, b, 'W12')
    const s = await seedReferenceFixture(pg, b, 'S')
    expect(w12.cartonUnitId).toBe(wB.cartonUnitId)
    expect(s.cartonUnitId).toBe(wB.cartonUnitId)
    expect(w12.cartonMappingId).not.toBe(wB.cartonMappingId)
    expect(s.cartonMappingId).not.toBe(wB.cartonMappingId)
    const cartons = await pg.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM units_of_measure WHERE tenant_id = $1 AND lower(btrim(code)) = 'carton'",
      [b.tenantId],
    )
    expect(cartons.rows[0].count).toBe('1')
  })
})
