import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { items, recipes } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateRecipeSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { readRecipeIngredients, toRecipeCostLine } from '@/lib/recipes/ingredients'
import { recipeTotalCost } from '@/lib/recipes/cost'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET single recipe with ingredients
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const tenantId = session.user.tenantId
      // The tenant is named in the query itself: the isolation of a recipe of
      // another company never depends on RLS alone (principle I).
      const recipe = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)),
      })

      if (!recipe) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      const [item, ingredients, currency] = await Promise.all([
        recipe.itemId ? db.query.items.findFirst({
          where: and(eq(items.id, recipe.itemId), eq(items.tenantId, tenantId)),
        }) : null,
        readRecipeIngredients(db, tenantId, [id]),
        getTenantCurrency(db, tenantId),
      ])

      // Calculate totalCost from ingredients.
      //
      // Station 2.7d: the lines are priced by the shared cost of a recipe
      // (`src/lib/recipes/cost.ts`), the same module the screen of the recipe
      // reads, so the cost of the screen and the cost of this answer are the
      // same number. The quantity that has to be bought is the quantity the
      // recipe needs divided by the share that is left after the waste.
      // Station 6.1: a line with a resolved unit snapshot is priced on its
      // exact base equivalent (FR-078); a legacy unresolved line keeps the
      // entered-quantity calculation.
      const totalCost = recipeTotalCost(
        ingredients.map((ingredient) => toRecipeCostLine(ingredient)),
        currency,
      )

      return NextResponse.json({
        ...recipe,
        item: item ?? null,
        ingredients,
        totalCost,
      })
    })
  } catch (error) {
    logError('api/recipes/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch recipe' }, { status: 500 })
  }
}

// PUT update recipe
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateRecipeSchema)
      if (!parsed.success) return parsed.response
      const { name, description, itemId, yieldQuantity, yieldUnit, preparationTime, instructions, isActive } = parsed.data

      // Verify recipe exists. The tenant is named in the query itself, so the
      // isolation of a recipe of another company never depends on RLS alone
      // (principle I).
      const existing = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, id), eq(recipes.tenantId, session!.user.tenantId)),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      if (itemId) {
        const item = await db.query.items.findFirst({
          where: and(eq(items.id, itemId), eq(items.tenantId, session!.user.tenantId)),
          columns: { id: true },
        })
        if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      const [updated] = await db.update(recipes)
        .set({
          name,
          description: description !== undefined ? (description || null) : undefined,
          itemId: itemId !== undefined ? (itemId || null) : undefined,
          yieldQuantity: yieldQuantity ? String(yieldQuantity) : undefined,
          yieldUnit: yieldUnit !== undefined ? (yieldUnit || 'portion') : undefined,
          preparationTime: preparationTime !== undefined ? (preparationTime ?? null) : undefined,
          instructions: instructions !== undefined ? (instructions || null) : undefined,
          isActive: isActive !== undefined ? isActive : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(recipes.id, id), eq(recipes.tenantId, session!.user.tenantId)))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'recipe', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/recipes/[id]', error)
    return NextResponse.json({ error: 'Failed to update recipe' }, { status: 500 })
  }
}

// DELETE recipe
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const tenantId = session!.user.tenantId

      // The tenant is named in the query itself: a recipe of another company
      // is never deleted here, even when RLS does not apply (principle I).
      const [deleted] = await db.delete(recipes)
        .where(and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(tenantId, 'recipe', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/recipes/[id]', error)
    return NextResponse.json({ error: 'Failed to delete recipe' }, { status: 500 })
  }
}
