/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

/**
 * Station 2.7d (review round 1, P2-6): the save and the read of the recipe.
 *
 * The screen of the recipe used to send a request the schema of the route
 * refuses (the item was `itemId` and the waste was `wastePercent`), and it
 * summed a `totalCost` of a line that the route never writes: the route
 * answers the cost of the recipe on the recipe itself.
 *
 * The body of this suite is the body the screen test captured, character for
 * character (`src/lib/recipes/test-support/screen-requests.ts`), so the
 * request the screen sends is a request the route accepts, and the cost of the
 * screen is the cost the route answers.
 *
 * The suite replaces `withTenant` with a plain callback, so RLS never applies
 * here: a read that is not scoped by the tenant answers the recipe of the
 * other company.
 */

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
import { SCREEN_RECIPE_IDS, SCREEN_INGREDIENT_REQUEST } from '@/lib/recipes/test-support/screen-requests'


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

const TENANT_B_ID = '33333333-3333-4333-8333-333333333333'
const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'
const RECIPE_B_ID = '55555555-5555-4555-8555-555555555555'
const ITEM_B_ID = '66666666-6666-4666-8666-666666666666'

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

describe('The save and the read of the recipe of the screen (PGlite, review round 1, P2-6)', () => {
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

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Primary Owner',
      phone: '+15550000001',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: SCREEN_RECIPE_IDS.tenantId,
        name: 'Tenant A Restaurant',
        slug: 'tenant-a-restaurant',
        email: 'a@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B Restaurant',
        slug: 'tenant-b-restaurant',
        email: 'b@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
    ])

    // The recipe of the other company is inserted first, so a read that is not
    // scoped by the tenant answers it.
    await testDb.insert(schema.recipes).values([
      {
        id: RECIPE_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Recipe of B',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
      },
      {
        id: SCREEN_RECIPE_IDS.recipeId,
        tenantId: SCREEN_RECIPE_IDS.tenantId,
        name: 'Croissant',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
      },
    ])

    // The item of the ingredient of the screen, and the item of the other
    // company: the foreign key of the line of an ingredient points at
    // `items.id` alone, so the line could name the item of another company
    // (review round 2, P1-4).
    await testDb.insert(schema.items).values([
      {
        id: SCREEN_RECIPE_IDS.ingredientItemId,
        tenantId: SCREEN_RECIPE_IDS.tenantId,
        name: 'Butter',
        unit: 'kg',
        sku: 'BUT-1',
        costPrice: '4.000',
        sellingPrice: '4.000',
        trackStock: false,
      },
      {
        id: ITEM_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Butter of B',
        sku: 'BUT-B-1',
        costPrice: '9.000',
        sellingPrice: '9.000',
        trackStock: false,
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

  it('accepts the request of the screen and writes the line', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SCREEN_RECIPE_IDS.tenantId))

    const request = new NextRequest(
      `http://localhost/api/recipes/${SCREEN_RECIPE_IDS.recipeId}/ingredients`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...SCREEN_INGREDIENT_REQUEST }),
      },
    )
    const response = await addIngredient(request, {
      params: Promise.resolve({ id: SCREEN_RECIPE_IDS.recipeId }),
    })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ingredientItemId).toBe(SCREEN_RECIPE_IDS.ingredientItemId)
    // The columns of the line keep their own decimals.
    expect(body.quantity).toBe('1.5000')
    expect(body.wastePercentage).toBe('10.00')

    const [line] = await testDb.select().from(schema.recipeIngredients)
    expect(line.tenantId).toBe(SCREEN_RECIPE_IDS.tenantId)
    expect(line.recipeId).toBe(SCREEN_RECIPE_IDS.recipeId)
  })

  it('refuses the request of the screen on the recipe of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SCREEN_RECIPE_IDS.tenantId))

    const request = new NextRequest(
      `http://localhost/api/recipes/${RECIPE_B_ID}/ingredients`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...SCREEN_INGREDIENT_REQUEST }),
      },
    )
    const response = await addIngredient(request, {
      params: Promise.resolve({ id: RECIPE_B_ID }),
    })

    expect(response.status).toBe(404)
    expect(await testDb.select().from(schema.recipeIngredients)).toHaveLength(1)
  })

  it('refuses the item of another company on the recipe of this company', async () => {
    // Review round 2, P1-4: the route checks the company of the recipe, but it
    // used to save the item without checking its company, and the foreign key
    // of the line points at `items.id` alone.
    mockAuthWithCompany.mockResolvedValue(buildSession(SCREEN_RECIPE_IDS.tenantId))

    const request = new NextRequest(
      `http://localhost/api/recipes/${SCREEN_RECIPE_IDS.recipeId}/ingredients`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...SCREEN_INGREDIENT_REQUEST,
          ingredientItemId: ITEM_B_ID,
        }),
      },
    )
    const response = await addIngredient(request, {
      params: Promise.resolve({ id: SCREEN_RECIPE_IDS.recipeId }),
    })

    expect(response.status).toBe(404)
    const lines = await testDb.select().from(schema.recipeIngredients)
    expect(lines.some((line) => line.ingredientItemId === ITEM_B_ID)).toBe(false)
  })

  it('answers only the lines of the company of the recipe', async () => {
    // A line of another company that points at the recipe of this company:
    // the read of the lines names the company in the query itself, so the line
    // never answers here (principle I).
    await testDb.insert(schema.recipeIngredients).values({
      tenantId: TENANT_B_ID,
      recipeId: SCREEN_RECIPE_IDS.recipeId,
      ingredientItemId: ITEM_B_ID,
      quantity: '1.0000',
      unit: 'pcs',
      wastePercentage: '0.00',
    })

    mockAuthWithCompany.mockResolvedValue(buildSession(SCREEN_RECIPE_IDS.tenantId))

    const request = new NextRequest(
      `http://localhost/api/recipes/${SCREEN_RECIPE_IDS.recipeId}/ingredients`,
    )
    const response = await getIngredients(request, {
      params: Promise.resolve({ id: SCREEN_RECIPE_IDS.recipeId }),
    })

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{ ingredientItemId: string }>
    expect(body.length).toBeGreaterThan(0)
    expect(body.some((line) => line.ingredientItemId === ITEM_B_ID)).toBe(false)
  })

  it('answers the cost of the recipe on the recipe, the way the screen reads it', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(SCREEN_RECIPE_IDS.tenantId))

    const request = new NextRequest(`http://localhost/api/recipes/${SCREEN_RECIPE_IDS.recipeId}`)
    const response = await getRecipe(request, {
      params: Promise.resolve({ id: SCREEN_RECIPE_IDS.recipeId }),
    })

    expect(response.status).toBe(200)
    const body = await response.json()

    // The cost of the recipe is on the recipe: the screen sums no line that the
    // route never writes. The line of the screen costs 4.000 x 1.5 / 0.9.
    expect(body.totalCost).toBe('6.667')
    const lines = body.ingredients as Array<{ totalCost?: string }>
    expect(lines[0]?.totalCost).toBeUndefined()
  })

  it('preserves four-decimal kg quantities on legacy creation and edits', async () => {
    const { tenantId, recipeId: id } = SCREEN_RECIPE_IDS
    mockAuthWithCompany.mockResolvedValue(buildSession(tenantId))
    const url = `http://localhost/api/recipes/${id}/ingredients`
    const headers = { 'content-type': 'application/json' }
    const created = await addIngredient(new NextRequest(url, {
      method: 'POST', headers, body: JSON.stringify({ ...SCREEN_INGREDIENT_REQUEST, quantity: '0.0025' }),
    }), { params: Promise.resolve({ id }) })
    expect(created.status).toBe(200)
    const line = await created.json()
    expect(line).toMatchObject({ quantity: '0.0025', itemUnitId: null, baseQuantity: null })
    const edit = async (quantity: string) => {
      const result = await updateIngredient(new NextRequest(`${url}/${line.id}`, {
        method: 'PUT', headers, body: JSON.stringify({ quantity }),
      }), { params: Promise.resolve({ id, ingredientId: line.id }) })
      expect(result.status).toBe(200)
      return result.json()
    }
    expect(await edit('0.0030')).toMatchObject({ itemUnitId: expect.any(String), baseQuantity: '0.0030000000000' })
    expect(await edit('0.0035')).toMatchObject({ quantity: '0.0035', itemUnitId: null, baseQuantity: null })
  })
})
