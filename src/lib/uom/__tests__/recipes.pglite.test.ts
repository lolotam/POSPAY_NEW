/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import {
  createUomTenant,
  seedReferenceFixture,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { planIngredientConsumption } from '@/lib/uom/consumption'
import { isUomError } from '@/lib/uom/errors'

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getRecipe } from '@/app/api/recipes/[id]/route'
import {
  GET as getIngredients,
  POST as addIngredient,
} from '@/app/api/recipes/[id]/ingredients/route'
import { PUT as updateIngredient } from '@/app/api/recipes/[id]/ingredients/[ingredientId]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

interface IngredientResponse {
  id: string
  ingredientItemId: string
  quantity: string
  unit: string
  notes: string | null
  itemUnitId: string | null
  conversionFactor: string | null
  baseQuantity: string | null
  baseUnitCode: string | null
  unitVersion: number | null
  quantityIncrement: string | null
}

interface RecipeResponse {
  id: string
  totalCost: string
  ingredients: IngredientResponse[]
}

function buildSession(tenant: UomTenantFixture) {
  return {
    user: {
      id: tenant.userId,
      email: `${tenant.slug}@example.test`,
      name: 'Owner',
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: null,
      mode: 'company' as const,
    },
  }
}

async function seedRecipe(tenantId: string, name: string): Promise<string> {
  const [recipe] = await testDb
    .insert(schema.recipes)
    .values({
      tenantId,
      name,
      yieldQuantity: '1.00',
      yieldUnit: 'portion',
    })
    .returning({ id: schema.recipes.id })
  return recipe.id
}

async function seedLitreItemWithMlMapping(tenantId: string): Promise<{ itemId: string; mlMappingId: string }> {
  const litreUnitRes = await pglite.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'litre', 'Litre', 'لتر')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const mlUnitRes = await pglite.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'ml', 'Millilitre', 'مل')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const litreUnitId = litreUnitRes.rows[0].id
  const mlUnitId = mlUnitRes.rows[0].id

  const itemId = await pglite.transaction(async (tx) => {
    const itemRes = await tx.query<{ id: string }>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock, is_active)
       VALUES ($1, 'Olive Oil', 'OIL-L', 'litre', '3.000', '2.000', true, true)
       RETURNING id`,
      [tenantId],
    )
    const createdItemId = itemRes.rows[0].id
    await tx.query(
      'DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
      [tenantId, createdItemId],
    )
    await tx.query(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 1, '0.0010', true, true, true, true, false, false, true, 1)`,
      [tenantId, createdItemId, litreUnitId],
    )
    return createdItemId
  })

  const mlRes = await pglite.query<{ id: string }>(
    `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
     VALUES ($1, $2, $3, 0.001, '0.0010', false, false, false, true, false, false, true, 1)
     RETURNING id`,
    [tenantId, itemId, mlUnitId],
  )
  return { itemId, mlMappingId: mlRes.rows[0].id }
}

async function seedNonConsumptionMapping(tenantId: string, itemId: string): Promise<string> {
  const unitRes = await pglite.query<{ id: string }>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, 'pack', 'Pack', 'عبوة')
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenantId],
  )
  const mappingRes = await pglite.query<{ id: string }>(
    `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
     VALUES ($1, $2, $3, 5, '1.0000', false, true, true, false, false, false, true, 1)
     RETURNING id`,
    [tenantId, itemId, unitRes.rows[0].id],
  )
  return mappingRes.rows[0].id
}

describe('recipes consumption unit persistence and costing (PGlite, FR-077, FR-078, FR-080, FR-084)', () => {
  let tenantA: UomTenantFixture
  let tenantB: UomTenantFixture
  let fixtureF: ReferenceFixture
  let fixtureP: ReferenceFixture
  let fixtureFB: ReferenceFixture
  let litreItemId: string
  let mlMappingId: string
  let nonConsumptionMappingId: string
  let recipeBId: string
  let ingredientBId: string

  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    tenantA = await createUomTenant(pglite, 'uom-recipes-a')
    tenantB = await createUomTenant(pglite, 'uom-recipes-b')
    fixtureF = await seedReferenceFixture(pglite, tenantA, 'F')
    fixtureP = await seedReferenceFixture(pglite, tenantA, 'P')
    fixtureFB = await seedReferenceFixture(pglite, tenantB, 'F')

    const litreItem = await seedLitreItemWithMlMapping(tenantA.tenantId)
    litreItemId = litreItem.itemId
    mlMappingId = litreItem.mlMappingId
    nonConsumptionMappingId = await seedNonConsumptionMapping(tenantA.tenantId, fixtureF.itemId)

    recipeBId = await seedRecipe(tenantB.tenantId, 'Tenant B Recipe')
    const [ingredientB] = await testDb
      .insert(schema.recipeIngredients)
      .values({
        tenantId: tenantB.tenantId,
        recipeId: recipeBId,
        ingredientItemId: fixtureFB.itemId,
        quantity: '100.0000',
        unit: 'g',
        wastePercentage: '0.00',
      })
      .returning({ id: schema.recipeIngredients.id })
    ingredientBId = ingredientB.id
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession(tenantA))
  })

  it('persists 2.5000 g of P with exact baseQuantity and 0.010 KWD cost, while single posting refuses (FR-080)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Precision Spice Dish')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureP.itemId,
          quantity: '2.5000',
          unit: 'g',
          itemUnitId: fixtureP.gramMappingId,
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )

    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created).toMatchObject({
      quantity: '2.5000',
      unit: 'g',
      itemUnitId: fixtureP.gramMappingId,
      conversionFactor: '0.001000000',
      baseQuantity: '0.0025000000000',
      baseUnitCode: 'kg',
      unitVersion: 1,
      quantityIncrement: '0.0001',
    })

    const getRes = await getRecipe(
      new NextRequest(`http://localhost/api/recipes/${recipeId}`),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(getRes.status).toBe(200)
    const recipeBody = (await getRes.json()) as RecipeResponse
    expect(recipeBody.totalCost).toBe('0.010')

    let caught: unknown
    try {
      planIngredientConsumption([
        {
          itemId: created.ingredientItemId,
          warehouseId: tenantA.warehouseId,
          direction: 'deduct',
          quantity: created.quantity,
          baseQuantity: created.baseQuantity,
          itemUnitId: created.itemUnitId,
          conversionFactor: created.conversionFactor,
        },
      ])
    } catch (error) {
      caught = error
    }
    expect(isUomError(caught)).toBe(true)
    if (isUomError(caught)) {
      expect(caught.code).toBe('UOM_QTY_NOT_REPRESENTABLE')
    }
  })

  it('persists 250 g of F (1.200 KWD/kg) as 0.2500000000000 kg costing 0.300 KWD (FR-077, FR-078)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Flatbread')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )

    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created).toMatchObject({
      quantity: '250.0000',
      unit: 'g',
      conversionFactor: '0.001000000',
      baseQuantity: '0.2500000000000',
      baseUnitCode: 'kg',
    })

    const getRes = await getRecipe(
      new NextRequest(`http://localhost/api/recipes/${recipeId}`),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(getRes.status).toBe(200)
    const recipeBody = (await getRes.json()) as RecipeResponse
    expect(recipeBody.totalCost).toBe('0.300')
  })

  it('persists 150 ml of litre item (2.000 KWD/l) as 0.1500000000000 l costing 0.300 KWD (FR-077)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Oil Dressing')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: litreItemId,
          quantity: '150',
          unit: 'ml',
          itemUnitId: mlMappingId,
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )

    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created).toMatchObject({
      quantity: '150.0000',
      unit: 'ml',
      itemUnitId: mlMappingId,
      conversionFactor: '0.001000000',
      baseQuantity: '0.1500000000000',
      baseUnitCode: 'litre',
    })

    const getRes = await getRecipe(
      new NextRequest(`http://localhost/api/recipes/${recipeId}`),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(getRes.status).toBe(200)
    const recipeBody = (await getRes.json()) as RecipeResponse
    expect(recipeBody.totalCost).toBe('0.300')
  })

  it('rejects unconfigured unit "litre" on F with HTTP 400 UOM_INCOMPATIBLE_UNIT (FR-077.AC-3, FR-084.AC-1)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Incompatible Unit Recipe')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '1',
          unit: 'litre',
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )

    expect(postRes.status).toBe(400)
    const body = (await postRes.json()) as { code: string }
    expect(body.code).toBe('UOM_INCOMPATIBLE_UNIT')
  })

  it('rejects non-consumption mapping on F with HTTP 400 UOM_CONTEXT_NOT_ALLOWED (FR-077.AC-4)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Blocked Context Recipe')
    const byLabelRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '1',
          unit: 'pack',
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(byLabelRes.status).toBe(400)
    expect(((await byLabelRes.json()) as { code: string }).code).toBe('UOM_CONTEXT_NOT_ALLOWED')

    const byIdRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '1',
          unit: 'pack',
          itemUnitId: nonConsumptionMappingId,
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(byIdRes.status).toBe(400)
    expect(((await byIdRes.json()) as { code: string }).code).toBe('UOM_CONTEXT_NOT_ALLOWED')
  })

  it('keeps historical DB-seeded unresolved legacy row readable and metadata-editable without fabricating density', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Legacy Unresolved Recipe')
    const [legacy] = await testDb
      .insert(schema.recipeIngredients)
      .values({
        tenantId: tenantA.tenantId,
        recipeId,
        ingredientItemId: fixtureF.itemId,
        quantity: '1.0000',
        unit: 'litre',
        itemUnitId: null,
        conversionFactor: null,
        baseQuantity: null,
        baseUnitCode: null,
        unitVersion: null,
        quantityIncrement: null,
        wastePercentage: '0.00',
      })
      .returning({ id: schema.recipeIngredients.id })

    const getRes = await getIngredients(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(getRes.status).toBe(200)
    const rows = (await getRes.json()) as IngredientResponse[]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: legacy.id,
      unit: 'litre',
      itemUnitId: null,
      conversionFactor: null,
      baseQuantity: null,
      baseUnitCode: null,
      unitVersion: null,
      quantityIncrement: null,
    })

    const putRes = await updateIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients/${legacy.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'legacy reviewed' }),
      }),
      { params: Promise.resolve({ id: recipeId, ingredientId: legacy.id }) },
    )
    expect(putRes.status).toBe(200)
    const updated = (await putRes.json()) as IngredientResponse
    expect(updated).toMatchObject({
      id: legacy.id,
      unit: 'litre',
      notes: 'legacy reviewed',
      itemUnitId: null,
      conversionFactor: null,
      baseQuantity: null,
      baseUnitCode: null,
      unitVersion: null,
      quantityIncrement: null,
    })
  })

  it('preserves all 6 snapshot columns on metadata edit and clears all 6 on off-increment edit', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Snapshot Edit Recipe')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '250.0000',
          unit: 'g',
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created).toMatchObject({
      quantity: '250.0000',
      unit: 'g',
      itemUnitId: fixtureF.gramMappingId,
      conversionFactor: '0.001000000',
      baseQuantity: '0.2500000000000',
      baseUnitCode: 'kg',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })

    const metaRes = await updateIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'metadata only' }),
      }),
      { params: Promise.resolve({ id: recipeId, ingredientId: created.id }) },
    )
    expect(metaRes.status).toBe(200)
    const metaUpdated = (await metaRes.json()) as IngredientResponse
    expect(metaUpdated).toMatchObject({
      notes: 'metadata only',
      itemUnitId: created.itemUnitId,
      conversionFactor: created.conversionFactor,
      baseQuantity: created.baseQuantity,
      baseUnitCode: created.baseUnitCode,
      unitVersion: created.unitVersion,
      quantityIncrement: created.quantityIncrement,
    })

    const offIncrementRes = await updateIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ quantity: '250.0005' }),
      }),
      { params: Promise.resolve({ id: recipeId, ingredientId: created.id }) },
    )
    expect(offIncrementRes.status).toBe(200)
    const cleared = (await offIncrementRes.json()) as IngredientResponse
    expect(cleared).toMatchObject({
      quantity: '250.0005',
      unit: 'g',
      itemUnitId: null,
      conversionFactor: null,
      baseQuantity: null,
      baseUnitCode: null,
      unitVersion: null,
      quantityIncrement: null,
    })
  })

  it('enforces two-tenant isolation on recipe ingredients (404)', async () => {
    const recipeAId = await seedRecipe(tenantA.tenantId, 'Tenant A Isolated Recipe')

    const addToB = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeBId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '100',
          unit: 'g',
        }),
      }),
      { params: Promise.resolve({ id: recipeBId }) },
    )
    expect(addToB.status).toBe(404)

    const addItemB = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeAId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureFB.itemId,
          quantity: '100',
          unit: 'g',
        }),
      }),
      { params: Promise.resolve({ id: recipeAId }) },
    )
    expect(addItemB.status).toBe(404)

    const readB = await getIngredients(
      new NextRequest(`http://localhost/api/recipes/${recipeBId}/ingredients`),
      { params: Promise.resolve({ id: recipeBId }) },
    )
    expect(readB.status).toBe(404)

    const editB = await updateIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeBId}/ingredients/${ingredientBId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'cross-tenant probe' }),
      }),
      { params: Promise.resolve({ id: recipeBId, ingredientId: ingredientBId }) },
    )
    expect(editB.status).toBe(404)
  })

  it('switches ingredientItemId without unit/itemUnitId and resolves to the new item active base unit', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Item Switch Recipe')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )
    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created.itemUnitId).toBe(fixtureF.gramMappingId)

    const litreBaseRes = await pglite.query<{ id: string }>(
      `SELECT id FROM item_units
       WHERE tenant_id = $1 AND item_id = $2 AND is_base AND is_active
       LIMIT 1`,
      [tenantA.tenantId, litreItemId],
    )
    const litreBaseMappingId = litreBaseRes.rows[0].id

    const putRes = await updateIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ingredientItemId: litreItemId }),
      }),
      { params: Promise.resolve({ id: recipeId, ingredientId: created.id }) },
    )
    expect(putRes.status).toBe(200)
    const switched = (await putRes.json()) as IngredientResponse
    expect(switched).toMatchObject({
      ingredientItemId: litreItemId,
      quantity: '250.0000',
      unit: 'litre',
      itemUnitId: litreBaseMappingId,
      conversionFactor: '1.000000000',
      baseQuantity: '250.0000000000000',
      baseUnitCode: 'litre',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })
  })

  it('resolves omitted unit and itemUnitId on POST to the item active base unit (kg)', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Default Base Unit Recipe')
    const postRes = await addIngredient(
      new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ingredientItemId: fixtureF.itemId,
          quantity: '2',
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) },
    )

    expect(postRes.status).toBe(200)
    const created = (await postRes.json()) as IngredientResponse
    expect(created).toMatchObject({
      ingredientItemId: fixtureF.itemId,
      quantity: '2.0000',
      unit: 'kg',
      itemUnitId: fixtureF.baseMappingId,
      conversionFactor: '1.000000000',
      baseQuantity: '2.0000000000000',
      baseUnitCode: 'kg',
      unitVersion: 1,
      quantityIncrement: '0.0010',
    })
  })

  it('enforces stable UOM refusal codes on invalid POST contract fields', async () => {
    const recipeId = await seedRecipe(tenantA.tenantId, 'Contract Validation Recipe')
    const cases: Array<{
      label: string
      payload: Record<string, unknown>
      expectedStatus: number
      expectedCode: string
    }> = [
      {
        label: 'empty itemUnitId',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          itemUnitId: '',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'malformed itemUnitId',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          itemUnitId: 'not-a-uuid',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_REFERENCE_INVALID',
      },
      {
        label: 'zero unitVersion',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
          unitVersion: 0,
        },
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
      {
        label: 'stale unitVersion',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
          unitVersion: 99,
        },
        expectedStatus: 409,
        expectedCode: 'UOM_CONFIG_STALE',
      },
      {
        label: 'mismatched baseQuantity',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
          baseQuantity: '0.5000000000000',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_BASE_QTY_MISMATCH',
      },
      {
        label: 'unsupported uomContractVersion',
        payload: {
          ingredientItemId: fixtureF.itemId,
          quantity: '250',
          unit: 'g',
          itemUnitId: fixtureF.gramMappingId,
          uomContractVersion: '999',
        },
        expectedStatus: 400,
        expectedCode: 'UOM_SNAPSHOT_INVALID',
      },
    ]

    for (const testCase of cases) {
      const res = await addIngredient(
        new NextRequest(`http://localhost/api/recipes/${recipeId}/ingredients`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(testCase.payload),
        }),
        { params: Promise.resolve({ id: recipeId }) },
      )
      expect({ label: testCase.label, status: res.status }).toEqual({
        label: testCase.label,
        status: testCase.expectedStatus,
      })
      const body = (await res.json()) as { code: string }
      expect({ label: testCase.label, code: body.code }).toEqual({
        label: testCase.label,
        code: testCase.expectedCode,
      })
    }
  })
})
