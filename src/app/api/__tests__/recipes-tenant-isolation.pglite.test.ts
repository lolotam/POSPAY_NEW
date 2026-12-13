/** @jest-environment node */

/**
 * Review round 2, P1-4: the isolation of the recipe and of its lines.
 *
 * The read of the recipe and the read of its lines name the tenant in their
 * query, and the POST of a line checks the company of the item it stores. The
 * update of a line, the update of the recipe and the delete of the recipe did
 * not: they filtered by the id alone, so their isolation depended on RLS
 * alone, and the line could be written against the item of another company.
 *
 * The suite replaces `withTenant` with a plain callback, so RLS never applies
 * here: a query that is not scoped by the tenant answers the row of the other
 * company (principle I).
 */

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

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
import {
  DELETE as deleteRecipe,
  GET as getRecipe,
  PUT as updateRecipe,
} from '@/app/api/recipes/[id]/route'
import {
  DELETE as deleteIngredient,
  PUT as updateIngredient,
} from '@/app/api/recipes/[id]/ingredients/[ingredientId]/route'

import { GET as listRecipes, POST as createRecipe } from '@/app/api/recipes/route'
import { GET as getIngredients } from '@/app/api/recipes/[id]/ingredients/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_B_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const RECIPE_A_ID = '44444444-4444-4444-8444-444444444444'
const RECIPE_B_ID = '55555555-5555-4555-8555-555555555555'
const ITEM_A_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_B_ID = '77777777-7777-4777-8777-777777777777'
const LINE_A_ID = '88888888-8888-4888-8888-888888888888'
const LINE_B_ID = '99999999-9999-4999-8999-999999999999'

function buildSession(tenantId: string) {
  return {
    user: {
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: 'tenant-a',
      tenantName: 'Tenant A',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

/** A request with a body. */
function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('The recipe and its lines never reach another company (PGlite, review round 2, P1-4)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Owner',
      phone: '+15550000001',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Tenant A',
        slug: 'tenant-a',
        email: 'a@example.com',
        currency: 'KWD',
        businessType: 'restaurant',
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B',
        slug: 'tenant-b',
        email: 'b@example.com',
        currency: 'KWD',
        businessType: 'restaurant',
      },
    ])

    await testDb.insert(schema.items).values([
      {
        id: ITEM_A_ID,
        tenantId: TENANT_A_ID,
        name: 'Butter of A',
        sku: 'BUT-A',
        costPrice: '4.000',
        sellingPrice: '4.000',
        trackStock: false,
      },
      {
        id: ITEM_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Butter of B',
        sku: 'BUT-B',
        costPrice: '9.000',
        sellingPrice: '9.000',
        trackStock: false,
      },
    ])

    await testDb.insert(schema.recipes).values([
      {
        id: RECIPE_A_ID,
        tenantId: TENANT_A_ID,
        name: 'Recipe of A',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
      },
      {
        id: RECIPE_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Recipe of B',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
      },
    ])

    await testDb.insert(schema.recipeIngredients).values([
      {
        id: LINE_A_ID,
        tenantId: TENANT_A_ID,
        recipeId: RECIPE_A_ID,
        ingredientItemId: ITEM_A_ID,
        quantity: '1.0000',
        unit: 'pcs',
        wastePercentage: '0.00',
      },
      {
        id: LINE_B_ID,
        tenantId: TENANT_B_ID,
        recipeId: RECIPE_B_ID,
        ingredientItemId: ITEM_B_ID,
        quantity: '2.0000',
        unit: 'pcs',
        wastePercentage: '0.00',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('refuses a foreign item on the recipe itself', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))
    const response = await updateRecipe(
      jsonRequest(`http://localhost/api/recipes/${RECIPE_A_ID}`, 'PUT', { name: 'Recipe of A', itemId: ITEM_B_ID }),
      { params: Promise.resolve({ id: RECIPE_A_ID }) },
    )
    expect(response.status).toBe(404)
    const createResponse = await createRecipe(jsonRequest('http://localhost/api/recipes', 'POST', { name: 'Foreign link', itemId: ITEM_B_ID }))
    expect(createResponse.status).toBe(404)
    const recipe = await testDb.query.recipes.findFirst({ where: eq(schema.recipes.id, RECIPE_A_ID) })
    expect(recipe?.itemId).toBeNull()
  })

  it('omits foreign item data from legacy recipe and ingredient references', async () => {
    await testDb.update(schema.recipes).set({ itemId: ITEM_B_ID }).where(eq(schema.recipes.id, RECIPE_A_ID))
    await testDb.update(schema.recipeIngredients).set({ ingredientItemId: ITEM_B_ID }).where(eq(schema.recipeIngredients.id, LINE_A_ID))
    try {
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))
      const context = { params: Promise.resolve({ id: RECIPE_A_ID }) }
      const url = `http://localhost/api/recipes/${RECIPE_A_ID}`
      const recipe = await getRecipe(new NextRequest(url), context)
      const list = await listRecipes(new NextRequest('http://localhost/api/recipes?all=true'))
      const ingredients = await getIngredients(new NextRequest(`${url}/ingredients`), context)
      expect(recipe.status).toBe(200)
      expect(ingredients.status).toBe(200)
      expect(await recipe.json()).toMatchObject({
        item: null, ingredients: [{ ingredientItem: null }], totalCost: '0.000',
      })
      expect(list.status).toBe(200)
      expect(await list.json()).toEqual([expect.objectContaining({
        id: RECIPE_A_ID, item: null, ingredients: [expect.objectContaining({ ingredientItem: null })], totalCost: '0.000',
      })])
      expect(await ingredients.json()).toEqual([expect.objectContaining({ ingredientItem: null })])
    } finally {
      await testDb.update(schema.recipes).set({ itemId: null }).where(eq(schema.recipes.id, RECIPE_A_ID))
      await testDb.update(schema.recipeIngredients).set({ ingredientItemId: ITEM_A_ID }).where(eq(schema.recipeIngredients.id, LINE_A_ID))
    }
  })

  it('refuses the item of another company when a line is updated', async () => {
    // The recipe is of this company, the item is not: the line may not be
    // written against the item of the other company.
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await updateIngredient(
      jsonRequest(
        `http://localhost/api/recipes/${RECIPE_A_ID}/ingredients/${LINE_A_ID}`,
        'PUT',
        { ingredientItemId: ITEM_B_ID },
      ),
      { params: Promise.resolve({ id: RECIPE_A_ID, ingredientId: LINE_A_ID }) },
    )

    expect(response.status).toBe(404)
    const [line] = await testDb.select().from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, LINE_A_ID))
    expect(line.ingredientItemId).toBe(ITEM_A_ID)
  })

  it('never updates a line of another company', async () => {
    // The line belongs to the company of the other recipe, and the recipe in
    // the path is the one of this company: the line is not found here.
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await updateIngredient(
      jsonRequest(
        `http://localhost/api/recipes/${RECIPE_A_ID}/ingredients/${LINE_B_ID}`,
        'PUT',
        { quantity: 9 },
      ),
      { params: Promise.resolve({ id: RECIPE_A_ID, ingredientId: LINE_B_ID }) },
    )

    expect(response.status).toBe(404)
    const [line] = await testDb.select().from(schema.recipeIngredients)
      .where(eq(schema.recipeIngredients.id, LINE_B_ID))
    expect(Number(line.quantity)).toBe(2)
  })

  it('never deletes a line of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await deleteIngredient(
      new NextRequest(
        `http://localhost/api/recipes/${RECIPE_A_ID}/ingredients/${LINE_B_ID}`,
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ id: RECIPE_A_ID, ingredientId: LINE_B_ID }) },
    )

    expect(response.status).toBe(404)
    const lines = await testDb.select().from(schema.recipeIngredients)
    expect(lines.some((line) => line.id === LINE_B_ID)).toBe(true)
  })

  it('never updates the recipe of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await updateRecipe(
      jsonRequest(`http://localhost/api/recipes/${RECIPE_B_ID}`, 'PUT', {
        name: 'Renamed by A',
      }),
      { params: Promise.resolve({ id: RECIPE_B_ID }) },
    )

    expect(response.status).toBe(404)
    const [recipe] = await testDb.select().from(schema.recipes)
      .where(eq(schema.recipes.id, RECIPE_B_ID))
    expect(recipe.name).toBe('Recipe of B')
  })

  it('never deletes the recipe of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await deleteRecipe(
      new NextRequest(`http://localhost/api/recipes/${RECIPE_B_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: RECIPE_B_ID }) },
    )

    expect(response.status).toBe(404)
    const recipes = await testDb.select().from(schema.recipes)
    expect(recipes.some((recipe) => recipe.id === RECIPE_B_ID)).toBe(true)
  })
})
