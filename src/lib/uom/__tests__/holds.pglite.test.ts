/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  createUomTenant,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { BranchScopeError } from '@/lib/branches/errors'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db/tenant-context'
import { computeHoldExpiry, validateHeldSaleItemReferences } from '@/lib/held-sales/references'
import {
  computePhysicalAvailability,
  extractHoldBaseQuantities,
  recalledHoldAddBackMills,
} from '@/lib/pos/hold-stock'
import {
  buildHeldSaleCartSnapshots,
  consumeLockedHeldSale,
  extractUomClient,
  heldSaleBodyOptions,
  loadLockedPhysicalAvailability,
  parseHeldSaleCartItems,
  parseHeldSaleCartLine,
  validateHoldResumeAvailability,
  validateLockedHeldSaleForResume,
} from '@/lib/uom/holds'
import { isUomError, UOM_ERROR_STATUS, type UomErrorCode } from '@/lib/uom/errors'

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

import { GET as listHoldsRoute, POST as createHoldRoute } from '@/app/api/held-sales/route'
import {
  GET as getHoldRoute,
  PUT as updateHoldRoute,
} from '@/app/api/held-sales/[id]/route'

jest.setTimeout(300000)

interface HoldCartLineResponse {
  itemId: string
  name: string
  quantity: string | number
  unitPrice: string
  total: string
  itemUnitId?: string
  unitCode?: string
  baseUnitCode?: string
  conversionFactor?: string
  quantityIncrement?: string
  unitVersion?: number
  baseQuantity?: string
  pricingBaseAmount?: string | null
  measuredQuantity?: string
  measurementUnitCode?: string
}

interface HoldResponseBody {
  id: string
  holdNumber: string
  expiresAt: string
  subtotal: string
  branchId: string
  warehouseId: string | null
  posOpeningEntryId: string | null
  notes: string | null
  cartItems: HoldCartLineResponse[]
  performersInvalid?: string[]
  code?: string
  error?: string
}

interface ErrorResponseBody {
  code?: string
  error?: string
}

function makeSession(
  tenant: UomTenantFixture,
  actor?: { id: string; role: 'owner' | 'manager' },
): CompanySession {
  const role = actor?.role ?? 'owner'
  return {
    user: {
      id: actor?.id ?? tenant.userId,
      accountId: null,
      email: tenant.slug + '-' + role + '@example.test',
      name: role === 'owner' ? 'Owner' : 'Manager',
      role,
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company',
    },
  }
}

function jsonRequest(url: string, method: 'POST' | 'PUT', body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readHoldCounter(pg: PGlite, tenantId: string): Promise<bigint> {
  const res = await pg.query<{ last_value: string }>(
    `SELECT last_value::text AS last_value
     FROM document_counters
     WHERE tenant_id = $1 AND series = 'HOLD'`,
    [tenantId],
  )
  return res.rows[0] ? BigInt(res.rows[0].last_value) : BigInt(0)
}

async function seedGramMapping(
  pg: PGlite,
  tenantId: string,
  itemId: string,
  sellingPrice: string | null,
): Promise<string> {
  const gramUnit = await pg.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'g', 'Gram', 'غرام')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const mapping = await pg.query<{ id: string }>(
    `INSERT INTO item_units (
       tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
       is_base, allow_purchase, allow_sale, allow_consumption,
       is_default_purchase, is_default_sale, selling_price, is_active, version
     ) VALUES ($1, $2, $3, 0.001, 1.0000, false, true, true, true, false, false, $4, true, 1)
     RETURNING id`,
    [tenantId, itemId, gramUnit.rows[0].id, sellingPrice],
  )
  return mapping.rows[0].id
}

async function seedFractionalUnitOnWholeItem(
  pg: PGlite,
  tenantId: string,
  itemId: string,
): Promise<string> {
  const unit = await pg.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'half', 'Half', 'نصف')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const mapping = await pg.query<{ id: string }>(
    `INSERT INTO item_units (
       tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
       is_base, allow_purchase, allow_sale, allow_consumption,
       is_default_purchase, is_default_sale, selling_price, is_active, version
     ) VALUES ($1, $2, $3, 0.5, 1.0000, false, true, true, false, false, false, '0.200', true, 1)
     RETURNING id`,
    [tenantId, itemId, unit.rows[0].id],
  )
  return mapping.rows[0].id
}

async function insertRawHold(
  pg: PGlite,
  tenant: UomTenantFixture,
  holdNumber: string,
  subtotal: string,
  cartItems: unknown,
  options: { warehouseId?: string; branchId?: string; expiresAt?: Date } = {},
): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO held_sales (
       tenant_id, hold_number, customer_id, warehouse_id, branch_id,
       cart_items, subtotal, held_by, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::timestamptz)
     RETURNING id`,
    [
      tenant.tenantId,
      holdNumber,
      tenant.customerId,
      options.warehouseId ?? tenant.warehouseId,
      options.branchId ?? tenant.branchId,
      JSON.stringify(cartItems),
      subtotal,
      tenant.userId,
      (options.expiresAt ?? computeHoldExpiry(24)).toISOString(),
    ],
  )
  return res.rows[0].id
}

async function expectRefusal(
  response: Response,
  expectedCode: UomErrorCode,
): Promise<ErrorResponseBody> {
  const body = (await response.json()) as ErrorResponseBody
  expect(response.status).toBe(UOM_ERROR_STATUS[expectedCode])
  expect(body.code).toBe(expectedCode)
  expect(typeof body.error).toBe('string')
  expect((body.error ?? '').length).toBeGreaterThan(0)
  return body
}

async function expectUomReject(
  fn: () => Promise<unknown>,
  expectedCode: UomErrorCode,
): Promise<void> {
  let caught: unknown = null
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  expect(isUomError(caught)).toBe(true)
  if (isUomError(caught)) {
    expect(caught.code).toBe(expectedCode)
    expect(caught.status).toBe(UOM_ERROR_STATUS[expectedCode])
  }
}

describe('structured holds PGlite suite (T063, T067, T068, T069)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wdA: ReferenceFixture
  let mA: ReferenceFixture
  let pA: ReferenceFixture
  let wB: ReferenceFixture
  let caseSeq = 0

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    a = await createUomTenant(pg, 'uom-holds-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-holds-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    wdA = await seedReferenceFixture(pg, a, 'WD')
    mA = await seedReferenceFixture(pg, a, 'M')
    pA = await seedReferenceFixture(pg, a, 'P')
    wB = await seedReferenceFixture(pg, b, 'W')
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  describe('structured v1 creation, recall, and weighable items', () => {
    it('creates and recalls W, WD, and explicit unitPrice override holds with exact decimal snapshots', async () => {
      mockSession = makeSession(a)
      const createRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '25.200',
          cartItems: [
            {
              itemId: wA.itemId,
              name: 'Fixture W',
              itemUnitId: wA.cartonMappingId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '8.400',
              total: '8.400',
            },
            {
              itemId: wdA.itemId,
              name: 'Fixture WD',
              itemUnitId: wdA.cartonMappingId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '7.800',
              total: '7.800',
            },
            {
              itemId: wA.itemId,
              name: 'Fixture W Override',
              itemUnitId: wA.cartonMappingId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '9.000',
              total: '9.000',
            },
          ],
        }),
      )

      expect(createRes.status).toBe(200)
      const created = (await createRes.json()) as HoldResponseBody
      expect(created.holdNumber).toMatch(/^HOLD-\d{4}$/)
      expect(created.branchId).toBe(a.branchId)
      expect(created.warehouseId).toBe(a.warehouseId)
      expect(created.subtotal).toBe('25.200')
      expect(created.cartItems).toHaveLength(3)

      const [wLine, wdLine, overrideLine] = created.cartItems
      expect(wLine).toMatchObject({
        itemId: wA.itemId,
        itemUnitId: wA.cartonMappingId,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        quantity: '1',
        baseQuantity: '24.000',
        unitPrice: '8.400',
        total: '8.400',
        pricingBaseAmount: '0.350',
      })
      expect(wdLine).toMatchObject({
        itemId: wdA.itemId,
        itemUnitId: wdA.cartonMappingId,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        quantity: '1',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
        pricingBaseAmount: null,
      })
      expect(overrideLine).toMatchObject({
        itemId: wA.itemId,
        itemUnitId: wA.cartonMappingId,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        quantity: '1',
        baseQuantity: '24.000',
        unitPrice: '9.000',
        total: '9.000',
        pricingBaseAmount: null,
      })

      const recallRes = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${created.id}`),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(recallRes.status).toBe(200)
      const recalled = (await recallRes.json()) as HoldResponseBody
      expect(recalled.id).toBe(created.id)
      expect(recalled.cartItems).toEqual(created.cartItems)
      expect(recalled.performersInvalid).toEqual([])
      expect(await readHoldCounter(pg, a.tenantId)).toBe(BigInt(1))

      const listRes = await listHoldsRoute(new NextRequest('http://localhost/api/held-sales'))
      expect(listRes.status).toBe(200)
      const listed = (await listRes.json()) as HoldResponseBody[]
      expect(listed.map((row) => row.id)).toContain(created.id)
    })

    it('creates weighable v1 holds for 0.350 kg and 350 g with exact base quantities', async () => {
      const mGramMappingId = await seedGramMapping(pg, a.tenantId, mA.itemId, '0.003')
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '1.890',
          cartItems: [
            {
              itemId: mA.itemId,
              name: 'Fixture M kg',
              itemUnitId: mA.baseMappingId,
              unitVersion: 1,
              quantity: '0.350',
              measuredQuantity: '0.350',
              measurementUnitCode: 'kg',
              unitPrice: '2.400',
              total: '0.840',
            },
            {
              itemId: mA.itemId,
              name: 'Fixture M g',
              itemUnitId: mGramMappingId,
              unitVersion: 1,
              quantity: '350',
              measuredQuantity: '350',
              measurementUnitCode: 'g',
              unitPrice: '0.003',
              total: '1.050',
            },
          ],
        }),
      )

      expect(res.status).toBe(200)
      const body = (await res.json()) as HoldResponseBody
      expect(body.cartItems[0]).toMatchObject({
        itemId: mA.itemId,
        itemUnitId: mA.baseMappingId,
        unitCode: 'kg',
        baseUnitCode: 'kg',
        conversionFactor: '1.000000000',
        quantityIncrement: '0.0010',
        unitVersion: 1,
        quantity: '0.350',
        baseQuantity: '0.350',
        measuredQuantity: '0.350',
        measurementUnitCode: 'kg',
        unitPrice: '2.400',
        total: '0.840',
        pricingBaseAmount: '2.400',
      })
      expect(body.cartItems[1]).toMatchObject({
        itemId: mA.itemId,
        itemUnitId: mGramMappingId,
        unitCode: 'g',
        baseUnitCode: 'kg',
        conversionFactor: '0.001000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        quantity: '350',
        baseQuantity: '0.350',
        measuredQuantity: '350',
        measurementUnitCode: 'g',
        unitPrice: '0.003',
        total: '1.050',
        pricingBaseAmount: null,
      })
    })

    it('creates derived-rate 350 g weighable hold using exact proportional rate (0.840, not 0.700)', async () => {
      const mGramMappingId = await seedGramMapping(pg, a.tenantId, mA.itemId, null)
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.840',
          cartItems: [
            {
              itemId: mA.itemId,
              name: 'Fixture M g derived',
              itemUnitId: mGramMappingId,
              unitVersion: 1,
              quantity: '350',
              measuredQuantity: '350',
              measurementUnitCode: 'g',
              total: '0.840',
            },
          ],
        }),
      )

      expect(res.status).toBe(200)
      const body = (await res.json()) as HoldResponseBody
      expect(body.subtotal).toBe('0.840')
      expect(body.cartItems[0]).toMatchObject({
        itemId: mA.itemId,
        itemUnitId: mGramMappingId,
        unitCode: 'g',
        baseUnitCode: 'kg',
        conversionFactor: '0.001000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        quantity: '350',
        baseQuantity: '0.350',
        measuredQuantity: '350',
        measurementUnitCode: 'g',
        unitPrice: '0.002',
        total: '0.840',
        pricingBaseAmount: '2.400',
      })
    })

    it('refuses measurement metadata on non-weighable items with UOM_NOT_WEIGHABLE', async () => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.350',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.baseMappingId,
            unitVersion: 1,
            quantity: '1',
            measuredQuantity: '1',
            measurementUnitCode: 'pcs',
            unitPrice: '0.350',
            total: '0.350',
          }],
        }),
      )
      await expectRefusal(res, 'UOM_NOT_WEIGHABLE')
    })

    it.each([
      {
        label: 'missing measurementUnitCode',
        extra: { measuredQuantity: '0.350' },
      },
      {
        label: 'missing measuredQuantity',
        extra: { measurementUnitCode: 'kg' },
      },
      {
        label: 'mismatched measuredQuantity vs quantity',
        extra: { measuredQuantity: '0.400', measurementUnitCode: 'kg' },
      },
      {
        label: 'unknown measurementUnitCode',
        extra: { measuredQuantity: '0.350', measurementUnitCode: 'lb' },
      },
      {
        label: 'measurementUnitCode longer than 50 characters',
        extra: { measuredQuantity: '0.350', measurementUnitCode: 'x'.repeat(51) },
      },
    ])('refuses weighable line with $label as UOM_MEASUREMENT_INVALID', async ({ extra }) => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.840',
          cartItems: [{
            itemId: mA.itemId,
            name: 'Fixture M',
            itemUnitId: mA.baseMappingId,
            unitVersion: 1,
            quantity: '0.350',
            unitPrice: '2.400',
            total: '0.840',
            ...extra,
          }],
        }),
      )
      await expectRefusal(res, 'UOM_MEASUREMENT_INVALID')
    })

    it.each([
      { label: 'unitCode', field: { unitCode: 'carton' } },
      { label: 'baseUnitCode', field: { baseUnitCode: 'pcs' } },
      { label: 'quantityIncrement', field: { quantityIncrement: '1.0000' } },
      { label: 'pricingBaseAmount', field: { pricingBaseAmount: '8.400' } },
    ])('refuses server-owned field $label from client with UOM_SNAPSHOT_INVALID', async ({ field }) => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
            ...field,
          }],
        }),
      )
      await expectRefusal(res, 'UOM_SNAPSHOT_INVALID')
    })

    it.each([
      { label: 'non-1 number', root: { uomContractVersion: 2 }, lineExtra: {} },
      { label: 'string 1', root: { uomContractVersion: '1' }, lineExtra: {} },
      { label: 'null', root: { uomContractVersion: null }, lineExtra: {} },
      { label: 'misplaced inside line', root: {}, lineExtra: { uomContractVersion: 1 } },
    ])('refuses invalid uomContractVersion ($label) with UOM_SNAPSHOT_INVALID', async ({ root, lineExtra }) => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          ...root,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
            ...lineExtra,
          }],
        }),
      )
      await expectRefusal(res, 'UOM_SNAPSHOT_INVALID')
    })

    it('exposes heldSaleBodyOptions preserving UOM metadata keys', () => {
      expect(heldSaleBodyOptions.preserveIdentifierFields).toEqual(
        expect.arrayContaining(['itemUnitId', 'unitVersion', 'uomContractVersion', 'measuredQuantity', 'measurementUnitCode']),
      )
    })
  })

  describe('stable UOM refusal codes', () => {
    it('returns UOM_TOTAL_MISMATCH for line total and root subtotal mismatches', async () => {
      mockSession = makeSession(a)
      const lineMismatch = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '9.000',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '9.000',
          }],
        }),
      )
      await expectRefusal(lineMismatch, 'UOM_TOTAL_MISMATCH')

      const subtotalMismatch = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '9.000',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(subtotalMismatch, 'UOM_TOTAL_MISMATCH')
    })

    it.each([
      { label: 'negative price', unitPrice: '-1.000', total: '-1.000' },
      { label: 'malformed price', unitPrice: 'abc', total: '8.400' },
    ])('returns UOM_PRICE_INVALID for $label', async ({ unitPrice, total }) => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: total,
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice,
            total,
          }],
        }),
      )
      await expectRefusal(res, 'UOM_PRICE_INVALID')
    })

    it('returns UOM_FACTOR_MISMATCH and UOM_BASE_QTY_MISMATCH for wrong assertions', async () => {
      mockSession = makeSession(a)
      const factorRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            conversionFactor: '12',
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(factorRes, 'UOM_FACTOR_MISMATCH')

      const baseQtyRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            baseQuantity: '12.000',
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(baseQtyRes, 'UOM_BASE_QTY_MISMATCH')
    })

    it('returns 409 UOM_CONFIG_STALE and leaves HOLD counter untouched', async () => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 9,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(res, 'UOM_CONFIG_STALE')
      expect(await readHoldCounter(pg, a.tenantId)).toBe(BigInt(0))
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(0)
    })

    it('returns UOM_UNIT_REQUIRED when itemUnitId is omitted in v1 and leaves HOLD counter untouched', async () => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.350',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            unitVersion: 1,
            quantity: '1',
            unitPrice: '0.350',
            total: '0.350',
          }],
        }),
      )
      await expectRefusal(res, 'UOM_UNIT_REQUIRED')
      expect(await readHoldCounter(pg, a.tenantId)).toBe(BigInt(0))
    })

    it('returns UOM_REFERENCE_INVALID for foreign, nonexistent, invalid UUID, missing, or inactive items', async () => {
      mockSession = makeSession(a)
      for (const badUnitId of [wB.cartonMappingId as string, randomUUID(), 'not-a-uuid']) {
        const res = await createHoldRoute(
          jsonRequest('http://localhost/api/held-sales', 'POST', {
            uomContractVersion: 1,
            warehouseId: a.warehouseId,
            subtotal: '8.400',
            cartItems: [{
              itemId: wA.itemId,
              name: 'Fixture W',
              itemUnitId: badUnitId,
              unitVersion: 1,
              quantity: '1',
              unitPrice: '8.400',
              total: '8.400',
            }],
          }),
        )
        await expectRefusal(res, 'UOM_REFERENCE_INVALID')
      }

      const missingItemRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: randomUUID(),
            name: 'Ghost Item',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(missingItemRes, 'UOM_REFERENCE_INVALID')

      await pg.query('UPDATE items SET is_active = false WHERE tenant_id = $1 AND id = $2', [a.tenantId, wA.itemId])
      const inactiveItemRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(inactiveItemRes, 'UOM_REFERENCE_INVALID')

      await expectUomReject(
        () => withTenant(makeSession(a), (db) => validateHeldSaleItemReferences(db, a.tenantId, [wB.itemId])),
        'UOM_REFERENCE_INVALID',
      )
    })

    it('returns UOM_ITEM_MISMATCH when itemUnitId belongs to another item', async () => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '7.800',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wdA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '7.800',
            total: '7.800',
          }],
        }),
      )
      await expectRefusal(res, 'UOM_ITEM_MISMATCH')
    })

    it('returns UOM_UNIT_INACTIVE for inactive mapping and inactive unit', async () => {
      await pg.query('UPDATE item_units SET is_active = false, is_default_purchase = false, is_default_sale = false WHERE tenant_id = $1 AND id = $2', [a.tenantId, wA.cartonMappingId])
      mockSession = makeSession(a)
      const inactiveMappingRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      await expectRefusal(inactiveMappingRes, 'UOM_UNIT_INACTIVE')

      await pg.query('UPDATE units_of_measure SET is_active = false WHERE tenant_id = $1 AND id = $2', [a.tenantId, wdA.cartonUnitId])
      const inactiveUnitRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '7.800',
          cartItems: [{
            itemId: wdA.itemId,
            name: 'Fixture WD',
            itemUnitId: wdA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '7.800',
            total: '7.800',
          }],
        }),
      )
      await expectRefusal(inactiveUnitRes, 'UOM_UNIT_INACTIVE')
    })

    it('returns UOM_CONTEXT_NOT_ALLOWED when allowSale is false', async () => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.350',
          cartItems: [{
            itemId: pA.itemId,
            name: 'Fixture P',
            itemUnitId: pA.gramMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '0.350',
            total: '0.350',
          }],
        }),
      )
      await expectRefusal(res, 'UOM_CONTEXT_NOT_ALLOWED')
    })

    it('returns UOM_QTY_INCREMENT and UOM_QTY_NOT_DIVISIBLE', async () => {
      mockSession = makeSession(a)
      const incrementRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '12.600',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1.5',
            unitPrice: '8.400',
            total: '12.600',
          }],
        }),
      )
      await expectRefusal(incrementRes, 'UOM_QTY_INCREMENT')

      const halfMappingId = await seedFractionalUnitOnWholeItem(pg, a.tenantId, wA.itemId)
      const divisibleRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '0.200',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W Half',
            itemUnitId: halfMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '0.200',
            total: '0.200',
          }],
        }),
      )
      await expectRefusal(divisibleRes, 'UOM_QTY_NOT_DIVISIBLE')
    })

    it('validates direct buildHeldSaleCartSnapshots via extractUomClient', async () => {
      expect(wA.cartonMappingId).not.toBeNull()
      const cartonMappingId = wA.cartonMappingId as string
      const built = await withTenant(makeSession(a), (db) =>
        db.transaction(async (tx) => {
          const client = extractUomClient(tx)
          return buildHeldSaleCartSnapshots(tx, client, {
            tenantId: a.tenantId,
            currency: 'KWD',
            uomContractVersion: 1,
            rawRoot: { uomContractVersion: 1 },
            cartItems: [{
              itemId: wA.itemId,
              name: 'Fixture W',
              itemUnitId: cartonMappingId,
              unitVersion: 1,
              quantity: '2',
              unitPrice: '8.400',
              total: '16.800',
            }],
            subtotal: '16.800',
          })
        }),
      )
      expect(built.subtotal).toBe('16.800')
      expect(built.cartItems).toHaveLength(1)
      expect(built.cartItems[0]).toMatchObject({
        quantity: '2',
        baseQuantity: '48.000',
        unitCode: 'carton',
        baseUnitCode: 'pcs',
      })
    })
  })

  describe('US8.AC-8 unversioned request precedence', () => {
    it.each([
      {
        label: 'foreign valid UUID itemUnitId',
        lineExtra: () => ({ itemUnitId: wB.cartonMappingId }),
        expected: 'UOM_REFERENCE_INVALID' as UomErrorCode,
      },
      {
        label: 'nonexistent valid UUID itemUnitId',
        lineExtra: () => ({ itemUnitId: randomUUID() }),
        expected: 'UOM_REFERENCE_INVALID' as UomErrorCode,
      },
      {
        label: 'own-tenant valid itemUnitId without version',
        lineExtra: () => ({ itemUnitId: wA.cartonMappingId }),
        expected: 'UOM_SNAPSHOT_INVALID' as UomErrorCode,
      },
      {
        label: 'null itemUnitId',
        lineExtra: () => ({ itemUnitId: null }),
        expected: 'UOM_REFERENCE_INVALID' as UomErrorCode,
      },
      {
        label: 'blank itemUnitId',
        lineExtra: () => ({ itemUnitId: '   ' }),
        expected: 'UOM_REFERENCE_INVALID' as UomErrorCode,
      },
      {
        label: 'malformed itemUnitId',
        lineExtra: () => ({ itemUnitId: 'bad-id' }),
        expected: 'UOM_REFERENCE_INVALID' as UomErrorCode,
      },
      {
        label: 'other UOM metadata without itemUnitId',
        lineExtra: () => ({ unitVersion: 1, conversionFactor: '24' }),
        expected: 'UOM_SNAPSHOT_INVALID' as UomErrorCode,
      },
    ])('unversioned POST with $label -> $expected', async ({ lineExtra, expected }) => {
      mockSession = makeSession(a)
      const res = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            quantity: 1,
            unitPrice: '8.400',
            total: '8.400',
            ...lineExtra(),
          }],
        }),
      )
      await expectRefusal(res, expected)
    })

    it('unversioned PUT with foreign or nonexistent valid UUID itemUnitId -> UOM_REFERENCE_INVALID', async () => {
      mockSession = makeSession(a)
      const createRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          expirationHours: 2,
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(createRes.status).toBe(200)
      const created = (await createRes.json()) as HoldResponseBody

      for (const badUnitId of [wB.cartonMappingId as string, randomUUID()]) {
        const res = await updateHoldRoute(
          jsonRequest(`http://localhost/api/held-sales/${created.id}`, 'PUT', {
            warehouseId: a.warehouseId,
            heldSaleRevision: created.expiresAt,
            subtotal: '8.400',
            cartItems: [{
              itemId: wA.itemId,
              name: 'Fixture W',
              itemUnitId: badUnitId,
              quantity: 1,
              unitPrice: '8.400',
              total: '8.400',
            }],
          }),
          { params: Promise.resolve({ id: created.id }) },
        )
        await expectRefusal(res, 'UOM_REFERENCE_INVALID')
      }
    })
  })

  describe('revisions and PUT /api/held-sales/[id]', () => {
    it('updates hold in place keeping holdNumber, advancing expiresAt, and refusing stale revision with 409', async () => {
      mockSession = makeSession(a)
      const createRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          notes: 'initial',
          expirationHours: 2,
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(createRes.status).toBe(200)
      const created = (await createRes.json()) as HoldResponseBody

      const updateRes = await updateHoldRoute(
        jsonRequest(`http://localhost/api/held-sales/${created.id}`, 'PUT', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          heldSaleRevision: created.expiresAt,
          expirationHours: 12,
          subtotal: '16.800',
          notes: 'updated',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '2',
            unitPrice: '8.400',
            total: '16.800',
          }],
        }),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(updateRes.status).toBe(200)
      const updated = (await updateRes.json()) as HoldResponseBody
      expect(updated.id).toBe(created.id)
      expect(updated.holdNumber).toBe(created.holdNumber)
      expect(new Date(updated.expiresAt).getTime()).toBeGreaterThan(new Date(created.expiresAt).getTime())
      expect(updated.subtotal).toBe('16.800')
      expect(updated.notes).toBe('updated')
      expect(updated.cartItems[0]).toMatchObject({ quantity: '2', baseQuantity: '48.000' })

      const staleRes = await updateHoldRoute(
        jsonRequest(`http://localhost/api/held-sales/${created.id}`, 'PUT', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          heldSaleRevision: created.expiresAt,
          subtotal: '8.400',
          notes: 'stale',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(staleRes.status).toBe(409)
      expect(await readHoldCounter(pg, a.tenantId)).toBe(BigInt(1))
    })
  })

  describe('historical snapshot preservation and corrupted row refusal', () => {
    it('preserves accepted snapshot on GET and validateLockedHeldSaleForResume after mapping/item changes', async () => {
      mockSession = makeSession(a)
      const createRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Fixture W',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(createRes.status).toBe(200)
      const created = (await createRes.json()) as HoldResponseBody

      await pg.query(
        `UPDATE item_units
         SET conversion_factor = 12, version = 2, selling_price = '5.000', is_active = false, is_default_purchase = false, is_default_sale = false
         WHERE tenant_id = $1 AND id = $2`,
        [a.tenantId, wA.cartonMappingId],
      )
      await pg.query('UPDATE items SET is_active = false WHERE tenant_id = $1 AND id = $2', [a.tenantId, wA.itemId])

      const getRes = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${created.id}`),
        { params: Promise.resolve({ id: created.id }) },
      )
      expect(getRes.status).toBe(200)
      const recalled = (await getRes.json()) as HoldResponseBody
      expect(recalled.cartItems[0]).toMatchObject({
        conversionFactor: '24.000000000',
        unitVersion: 1,
        baseQuantity: '24.000',
        total: '8.400',
      })

      const validated = await withTenant(makeSession(a), (db) =>
        db.transaction((tx) =>
          validateLockedHeldSaleForResume(tx, {
            tenantId: a.tenantId,
            heldSaleId: created.id,
            warehouseId: a.warehouseId,
            cartItems: recalled.cartItems,
            expectedRevision: created.expiresAt,
            storedExpiresAt: created.expiresAt,
          }),
        ),
      )
      expect(validated.totalBaseMillsByItem.get(wA.itemId.toLowerCase())).toBe(BigInt(24000))
    })

    it.each<{ label: string; buildCartItems: () => unknown[] }>([
      {
        label: 'partially structured line',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Partial',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          itemUnitId: wA.cartonMappingId,
        }],
      },
      {
        label: 'forged baseQuantity',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Forged',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '12.000',
          pricingBaseAmount: '0.350',
        }],
      },
      {
        label: 'mixed legacy and structured lines',
        buildCartItems: () => [
          {
            itemId: wA.itemId,
            name: 'Structured',
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
            itemUnitId: wA.cartonMappingId,
            unitCode: 'carton',
            baseUnitCode: 'pcs',
            conversionFactor: '24.000000000',
            quantityIncrement: '1.0000',
            unitVersion: 1,
            baseQuantity: '24.000',
            pricingBaseAmount: '0.350',
          },
          {
            itemId: wdA.itemId,
            name: 'Legacy',
            quantity: 2,
            unitPrice: '0.350',
            total: '0.700',
          },
        ],
      },
      {
        label: 'missing pricingBaseAmount',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Missing Pricing Base',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '24.000',
        }],
      },
      {
        label: 'non-amount pricingBaseAmount',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Bad Pricing Base',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '24.000',
          pricingBaseAmount: 'not-money',
        }],
      },
      {
        label: 'unpaired measurement (measuredQuantity without measurementUnitCode)',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Unpaired Measurement',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '24.000',
          pricingBaseAmount: '0.350',
          measuredQuantity: '0.350',
        }],
      },
      {
        label: 'quantity violating stored quantityIncrement',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Bad Increment',
          quantity: '1.5',
          unitPrice: '8.400',
          total: '12.600',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '36.000',
          pricingBaseAmount: '0.350',
        }],
      },
      {
        label: 'zero quantity structured line',
        buildCartItems: () => [{
          itemId: wA.itemId,
          name: 'Fixture W',
          quantity: '0',
          unitPrice: '8.400',
          total: '0.000',
          pricingBaseAmount: '0.350',
          itemUnitId: wA.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '24.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          baseQuantity: '0.000',
        }],
      },
    ])('refuses corrupted DB hold ($label) on GET and parseHeldSaleCartItems', async ({ buildCartItems }) => {
      const cartItems = buildCartItems()
      const holdId = await insertRawHold(pg, a, 'HOLD-BAD-01', '8.400', cartItems)
      expect(() => parseHeldSaleCartItems(cartItems)).toThrow()
      try {
        parseHeldSaleCartItems(cartItems)
      } catch (error) {
        expect(isUomError(error)).toBe(true)
        if (isUomError(error)) expect(error.code).toBe('UOM_SNAPSHOT_INVALID')
      }

      mockSession = makeSession(a)
      const res = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${holdId}`),
        { params: Promise.resolve({ id: holdId }) },
      )
      await expectRefusal(res, 'UOM_SNAPSHOT_INVALID')
    })

    it('recalls legacy DB hold with >3dp quantity (1.2345) while rejecting partially structured hold', async () => {
      const legacyId = await insertRawHold(pg, a, 'HOLD-LEG-4DP', '0.432', [{
        itemId: wA.itemId,
        name: 'Legacy Fractional',
        quantity: 1.2345,
        unitPrice: '0.350',
        total: '0.432',
      }])
      const partialId = await insertRawHold(pg, a, 'HOLD-BAD-PAR', '8.400', [{
        itemId: wA.itemId,
        name: 'Partial',
        quantity: '1',
        unitPrice: '8.400',
        total: '8.400',
        itemUnitId: wA.cartonMappingId,
      }])

      mockSession = makeSession(a)
      const legacyRes = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${legacyId}`),
        { params: Promise.resolve({ id: legacyId }) },
      )
      expect(legacyRes.status).toBe(200)
      const legacyBody = (await legacyRes.json()) as HoldResponseBody
      expect(legacyBody.cartItems[0].quantity).toBe(1.2345)

      const partialRes = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${partialId}`),
        { params: Promise.resolve({ id: partialId }) },
      )
      await expectRefusal(partialRes, 'UOM_SNAPSHOT_INVALID')

      const postRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          warehouseId: a.warehouseId,
          subtotal: '0.432',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Legacy Fractional',
            quantity: 1.2345,
            unitPrice: '0.350',
            total: '0.432',
          }],
        }),
      )
      expect(postRes.status).toBe(200)
      const postBody = (await postRes.json()) as HoldResponseBody
      expect(postBody.cartItems[0].quantity).toBe(1.2345)

      const roundTripGetRes = await getHoldRoute(
        new NextRequest(`http://localhost/api/held-sales/${postBody.id}`),
        { params: Promise.resolve({ id: postBody.id }) },
      )
      expect(roundTripGetRes.status).toBe(200)
      const roundTripGetBody = (await roundTripGetRes.json()) as HoldResponseBody
      expect(roundTripGetBody.cartItems[0].quantity).toBe(1.2345)

      const putRes = await updateHoldRoute(
        jsonRequest(`http://localhost/api/held-sales/${postBody.id}`, 'PUT', {
          warehouseId: a.warehouseId,
          heldSaleRevision: postBody.expiresAt,
          expirationHours: 12,
          subtotal: '0.432',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Legacy Fractional',
            quantity: 1.2345,
            unitPrice: '0.350',
            total: '0.432',
          }],
        }),
        { params: Promise.resolve({ id: postBody.id }) },
      )
      expect(putRes.status).toBe(200)
      const putBody = (await putRes.json()) as HoldResponseBody
      expect(putBody.cartItems[0].quantity).toBe(1.2345)
    })

    it('preserves legacy numeric-string quantities on POST/GET/PUT while v1 structured POST rejects them', async () => {
      mockSession = makeSession(a)
      for (const rawQty of ['.5', '1e-4', '1.2345678901234'] as const) {
        const expectedQty = Number(rawQty)
        const postRes = await createHoldRoute(
          jsonRequest('http://localhost/api/held-sales', 'POST', {
            warehouseId: a.warehouseId,
            subtotal: '0.432',
            cartItems: [{
              itemId: wA.itemId,
              name: 'Legacy Numeric String',
              quantity: rawQty,
              unitPrice: '0.350',
              total: '0.432',
            }],
          }),
        )
        expect(postRes.status).toBe(200)
        const postBody = (await postRes.json()) as HoldResponseBody
        expect(postBody.cartItems[0].quantity).toBe(expectedQty)

        const getRes = await getHoldRoute(
          new NextRequest(`http://localhost/api/held-sales/${postBody.id}`),
          { params: Promise.resolve({ id: postBody.id }) },
        )
        expect(getRes.status).toBe(200)
        const getBody = (await getRes.json()) as HoldResponseBody
        expect(getBody.cartItems[0].quantity).toBe(expectedQty)

        const putRes = await updateHoldRoute(
          jsonRequest(`http://localhost/api/held-sales/${postBody.id}`, 'PUT', {
            warehouseId: a.warehouseId,
            heldSaleRevision: postBody.expiresAt,
            expirationHours: 12,
            subtotal: '0.432',
            cartItems: [{
              itemId: wA.itemId,
              name: 'Legacy Numeric String',
              quantity: rawQty,
              unitPrice: '0.350',
              total: '0.432',
            }],
          }),
          { params: Promise.resolve({ id: postBody.id }) },
        )
        expect(putRes.status).toBe(200)
        const putBody = (await putRes.json()) as HoldResponseBody
        expect(putBody.cartItems[0].quantity).toBe(expectedQty)
      }

      for (const badStructuredQty of ['1e-4', '.5'] as const) {
        const res = await createHoldRoute(
          jsonRequest('http://localhost/api/held-sales', 'POST', {
            uomContractVersion: 1,
            warehouseId: a.warehouseId,
            subtotal: '8.400',
            cartItems: [{
              itemId: wA.itemId,
              name: 'Fixture W',
              itemUnitId: wA.cartonMappingId,
              unitVersion: 1,
              quantity: badStructuredQty,
              unitPrice: '8.400',
              total: '8.400',
            }],
          }),
        )
        await expectRefusal(res, 'UOM_QTY_INVALID')
      }
    })

    it('parses valid structured line via parseHeldSaleCartLine', () => {
      const parsed = parseHeldSaleCartLine({
        itemId: wA.itemId,
        name: 'Fixture W',
        quantity: '1',
        unitPrice: '8.400',
        total: '8.400',
        itemUnitId: wA.cartonMappingId,
        unitCode: 'carton',
        baseUnitCode: 'pcs',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 1,
        baseQuantity: '24.000',
        pricingBaseAmount: '0.350',
      })
      expect(parsed.mode).toBe('structured')
    })
  })

  describe('legacy coexistence, hold-stock helpers, resume availability, and single consumption', () => {
    it('supports legacy hold creation and sums legacy + structured holds in exact bigint mills', async () => {
      await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
      mockSession = makeSession(a)

      const legacyRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          warehouseId: a.warehouseId,
          subtotal: '0.700',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Legacy Water',
            quantity: 2,
            unitPrice: '0.350',
            total: '0.700',
          }],
        }),
      )
      expect(legacyRes.status).toBe(200)
      const legacy = (await legacyRes.json()) as HoldResponseBody
      expect(legacy.cartItems[0].quantity).toBe(2)
      expect(legacy.cartItems[0].unitPrice).toBe('0.350')
      expect(legacy.cartItems[0].total).toBe('0.700')

      const structuredRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Carton Water',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(structuredRes.status).toBe(200)
      const structured = (await structuredRes.json()) as HoldResponseBody

      const legacyMap = extractHoldBaseQuantities(legacy.cartItems)
      const structuredMap = extractHoldBaseQuantities(structured.cartItems)
      expect(legacyMap.get(wA.itemId.toLowerCase())).toBe(BigInt(2000))
      expect(structuredMap.get(wA.itemId.toLowerCase())).toBe(BigInt(24000))

      const availability = await withTenant(makeSession(a), (db) =>
        db.transaction((tx) =>
          loadLockedPhysicalAvailability(tx, {
            tenantId: a.tenantId,
            warehouseId: a.warehouseId,
            itemIds: [wA.itemId],
          }),
        ),
      )
      expect(availability.get(wA.itemId.toLowerCase())).toEqual({
        physicalStockMills: BigInt(30000),
        persistentReservedMills: BigInt(0),
        dynamicHeldMills: BigInt(26000),
        effectiveReservedMills: BigInt(26000),
        availableMills: BigInt(4000),
      })
    })

    it('computes computePhysicalAvailability and recalledHoldAddBackMills without double counting', () => {
      expect(
        computePhysicalAvailability({
          physicalStockMills: BigInt(30000),
          persistentReservedMills: BigInt(2000),
          dynamicHeldMills: BigInt(24000),
        }),
      ).toEqual({
        physicalStockMills: BigInt(30000),
        persistentReservedMills: BigInt(2000),
        dynamicHeldMills: BigInt(24000),
        effectiveReservedMills: BigInt(26000),
        availableMills: BigInt(4000),
      })

      expect(
        computePhysicalAvailability({
          physicalStockMills: BigInt(10000),
          persistentReservedMills: BigInt(6000),
          dynamicHeldMills: BigInt(8000),
          ownHoldMills: BigInt(12000),
        }),
      ).toEqual({
        physicalStockMills: BigInt(10000),
        persistentReservedMills: BigInt(6000),
        dynamicHeldMills: BigInt(8000),
        effectiveReservedMills: BigInt(6000),
        availableMills: BigInt(4000),
      })

      expect(
        recalledHoldAddBackMills(
          {
            physicalStockMills: BigInt(5000),
            persistentReservedMills: BigInt(4000),
            dynamicHeldMills: BigInt(4000),
          },
          { holdMills: BigInt(4000), holdInSameWarehouse: true, holdActive: true },
        ),
      ).toBe(BigInt(1000))

      expect(
        recalledHoldAddBackMills(
          {
            physicalStockMills: BigInt(10000),
            persistentReservedMills: BigInt(0),
            dynamicHeldMills: BigInt(4000),
          },
          { holdMills: BigInt(4000), holdInSameWarehouse: false, holdActive: true },
        ),
      ).toBe(BigInt(0))

      expect(
        recalledHoldAddBackMills(
          {
            physicalStockMills: BigInt(10000),
            persistentReservedMills: BigInt(0),
            dynamicHeldMills: BigInt(4000),
          },
          { holdMills: BigInt(4000), holdInSameWarehouse: true, holdActive: false },
        ),
      ).toBe(BigInt(0))
    })

    it('counts warehouse_stock.reserved_stock in persistentReservedMills and blocks resume when available < demand', async () => {
      await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '10.000')
      mockSession = makeSession(a)

      const holdRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Carton Hold',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(holdRes.status).toBe(200)
      const hold = (await holdRes.json()) as HoldResponseBody

      const availability = await withTenant(makeSession(a), (db) =>
        db.transaction((tx) =>
          loadLockedPhysicalAvailability(tx, {
            tenantId: a.tenantId,
            warehouseId: a.warehouseId,
            itemIds: [wA.itemId],
            excludeHeldSaleId: hold.id,
          }),
        ),
      )
      expect(availability.get(wA.itemId.toLowerCase())).toEqual({
        physicalStockMills: BigInt(30000),
        persistentReservedMills: BigInt(10000),
        dynamicHeldMills: BigInt(0),
        effectiveReservedMills: BigInt(10000),
        availableMills: BigInt(20000),
      })

      await expectUomReject(
        () =>
          withTenant(makeSession(a), (db) =>
            db.transaction((tx) =>
              validateHoldResumeAvailability(tx, {
                tenantId: a.tenantId,
                warehouseId: a.warehouseId,
                heldSaleId: hold.id,
                demandByItem: new Map([[wA.itemId.toLowerCase(), BigInt(24000)]]),
              }),
            ),
          ),
        'INSUFFICIENT_STOCK',
      )
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(1)
    })

    it('verifies 30 / 24 / 6 own-hold exclusion, failed resume keeps hold, and single consumption', async () => {
      await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
      mockSession = makeSession(a)

      const ownHoldRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Own Hold',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(ownHoldRes.status).toBe(200)
      const ownHold = (await ownHoldRes.json()) as HoldResponseBody

      const otherHoldRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '2.100',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Other Hold',
            itemUnitId: wA.baseMappingId,
            unitVersion: 1,
            quantity: '6',
            unitPrice: '0.350',
            total: '2.100',
          }],
        }),
      )
      expect(otherHoldRes.status).toBe(200)

      const withoutExclusion = await withTenant(makeSession(a), (db) =>
        db.transaction((tx) =>
          loadLockedPhysicalAvailability(tx, {
            tenantId: a.tenantId,
            warehouseId: a.warehouseId,
            itemIds: [wA.itemId],
          }),
        ),
      )
      expect(withoutExclusion.get(wA.itemId.toLowerCase())?.availableMills).toBe(BigInt(0))

      const withExclusion = await withTenant(makeSession(a), (db) =>
        db.transaction((tx) =>
          validateHoldResumeAvailability(tx, {
            tenantId: a.tenantId,
            warehouseId: a.warehouseId,
            heldSaleId: ownHold.id,
            demandByItem: new Map([[wA.itemId.toLowerCase(), BigInt(24000)]]),
          }),
        ),
      )
      expect(withExclusion.get(wA.itemId.toLowerCase())?.availableMills).toBe(BigInt(24000))

      await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '23.000', '0.000')
      await expectUomReject(
        () =>
          withTenant(makeSession(a), (db) =>
            db.transaction((tx) =>
              validateHoldResumeAvailability(tx, {
                tenantId: a.tenantId,
                warehouseId: a.warehouseId,
                heldSaleId: ownHold.id,
                demandByItem: new Map([[wA.itemId.toLowerCase(), BigInt(24000)]]),
              }),
            ),
          ),
        'INSUFFICIENT_STOCK',
      )
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(2)

      const wrongRevision = new Date(new Date(ownHold.expiresAt).getTime() + 60_000).toISOString()
      const ownerSession = makeSession(a)
      await expectUomReject(
        () =>
          withTenant(ownerSession, (db) =>
            db.transaction((tx) =>
              consumeLockedHeldSale(tx, {
                tenantId: a.tenantId,
                heldSaleId: ownHold.id,
                expectedRevision: wrongRevision,
                warehouseId: a.warehouseId,
                scope: scopeOf(ownerSession),
              }),
            ),
          ),
        'UOM_CONFIG_STALE',
      )
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(2)

      const consumed = await withTenant(ownerSession, (db) =>
        db.transaction((tx) =>
          consumeLockedHeldSale(tx, {
            tenantId: a.tenantId,
            heldSaleId: ownHold.id,
            expectedRevision: ownHold.expiresAt,
            warehouseId: a.warehouseId,
            scope: scopeOf(ownerSession),
          }),
        ),
      )
      expect(consumed.id).toBe(ownHold.id)
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(1)

      await expectUomReject(
        () =>
          withTenant(ownerSession, (db) =>
            db.transaction((tx) =>
              consumeLockedHeldSale(tx, {
                tenantId: a.tenantId,
                heldSaleId: ownHold.id,
                expectedRevision: ownHold.expiresAt,
                warehouseId: a.warehouseId,
                scope: scopeOf(ownerSession),
              }),
            ),
          ),
        'UOM_REFERENCE_INVALID',
      )
    })

    it('refuses consumeLockedHeldSale when scope excludes the hold branch and preserves the hold row', async () => {
      const otherBranch = await pg.query<{ id: string }>(
        `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active)
         VALUES ($1, $2, 'B2', 'Other Branch', false, true)
         RETURNING id`,
        [a.tenantId, a.activityId],
      )
      const otherBranchId = otherBranch.rows[0].id
      const ownerSession = makeSession(a)
      mockSession = ownerSession

      const holdRes = await createHoldRoute(
        jsonRequest('http://localhost/api/held-sales', 'POST', {
          uomContractVersion: 1,
          warehouseId: a.warehouseId,
          subtotal: '8.400',
          cartItems: [{
            itemId: wA.itemId,
            name: 'Scoped Hold',
            itemUnitId: wA.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '8.400',
            total: '8.400',
          }],
        }),
      )
      expect(holdRes.status).toBe(200)
      const hold = (await holdRes.json()) as HoldResponseBody

      let caught: unknown = null
      try {
        await withTenant(ownerSession, (db) =>
          db.transaction((tx) =>
            consumeLockedHeldSale(tx, {
              tenantId: a.tenantId,
              heldSaleId: hold.id,
              expectedRevision: hold.expiresAt,
              warehouseId: a.warehouseId,
              scope: { mode: 'scoped', branchIds: [otherBranchId] },
            }),
          ),
        )
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(BranchScopeError)
      if (caught instanceof BranchScopeError) {
        expect(caught.reason).toBe('BRANCH_OUT_OF_SCOPE')
      }
      expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(1)
    })
  })
})
