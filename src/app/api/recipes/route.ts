import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { items, recipes } from '@/lib/db/schema'
import { and, eq, ilike, inArray, sql, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { recipesListSchema, createRecipeSchema } from '@/lib/validation/schemas/restaurant'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { recipeTotalCost } from '@/lib/recipes/cost'
import { readRecipeIngredients } from '@/lib/recipes/ingredients'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET all recipes for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, recipesListSchema)
    if (!parsed.success) return parsed.response
    const { search, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const tenantId = session.user.tenantId
      const currency = await getTenantCurrency(db, tenantId)
      const escaped = search ? escapeLikePattern(search) : ''
      const whereClause = and(eq(recipes.tenantId, tenantId), search
        ? or(
            ilike(recipes.name, `%${escaped}%`),
            ilike(recipes.description, `%${escaped}%`)
          )
        : undefined)

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(recipes)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      // Get the page before loading its items and ingredients.
      const result = await db.query.recipes.findMany({
        where: whereClause,
        orderBy: (recipes, { asc }) => [asc(recipes.name)],
        limit,
        offset,
      })

      const itemIds = [...new Set(result.flatMap((recipe) => recipe.itemId ? [recipe.itemId] : []))]
      const [linkedItems, ingredientRows] = await Promise.all([
        itemIds.length ? db.query.items.findMany({
          where: and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)),
        }) : [],
        readRecipeIngredients(db, tenantId, result.map((recipe) => recipe.id)),
      ])
      const itemById = new Map(linkedItems.map((item) => [item.id, item]))
      const ingredientsByRecipe = new Map<string, typeof ingredientRows>()
      for (const ingredient of ingredientRows) {
        const recipeLines = ingredientsByRecipe.get(ingredient.recipeId)
        if (recipeLines) recipeLines.push(ingredient)
        else ingredientsByRecipe.set(ingredient.recipeId, [ingredient])
      }

      const recipesWithCost = result.map((recipe) => {
        const ingredients = ingredientsByRecipe.get(recipe.id) ?? []
        return {
          ...recipe,
          item: itemById.get(recipe.itemId ?? '') ?? null,
          ingredients,
          totalCost: recipeTotalCost(ingredients.map((ingredient) => ({
            costPrice: ingredient.ingredientItem?.costPrice ?? '0',
            quantity: ingredient.quantity,
            wastePercent: ingredient.wastePercentage ?? '0',
          })), currency),
        }
      })

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(recipesWithCost)
      }

      return NextResponse.json({
        data: recipesWithCost,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    logError('api/recipes', error)
    return NextResponse.json({ error: 'Failed to fetch recipes' }, { status: 500 })
  }
}

// POST create new recipe
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const parsed = await validateBody(request, createRecipeSchema)
      if (!parsed.success) return parsed.response
      const { name, description, itemId, yieldQuantity, yieldUnit, preparationTime, instructions } = parsed.data

      if (itemId) {
        const item = await db.query.items.findFirst({
          where: and(eq(items.id, itemId), eq(items.tenantId, session!.user.tenantId)),
          columns: { id: true },
        })
        if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      const [newRecipe] = await db.insert(recipes).values({
        tenantId: session!.user.tenantId,
        name,
        description: description || null,
        itemId: itemId || null,
        yieldQuantity: yieldQuantity ? String(yieldQuantity) : '1',
        yieldUnit: yieldUnit || 'portion',
        preparationTime: preparationTime ?? null,
        instructions: instructions || null,
        isActive: true,
      }).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'recipe', 'created', newRecipe.id)

      return NextResponse.json(newRecipe)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/recipes', error)
    return NextResponse.json({ error: 'Failed to create recipe' }, { status: 500 })
  }
}
