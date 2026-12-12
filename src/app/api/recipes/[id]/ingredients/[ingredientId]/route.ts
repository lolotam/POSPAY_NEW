import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { items, recipes, recipeIngredients } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateRecipeIngredientSchema } from '@/lib/validation/schemas/restaurant'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { z } from 'zod'

// PUT update ingredient
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; ingredientId: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), ingredientId: z.string().uuid() }))
      if (!paramsParsed.success) return paramsParsed.response
      const { id: recipeId, ingredientId } = paramsParsed.data
      const parsed = await validateBody(request, updateRecipeIngredientSchema)
      if (!parsed.success) return parsed.response
      const { ingredientItemId, quantity, unit, wastePercentage, notes, sortOrder } = parsed.data

      // Verify recipe exists. The tenant is named in the query itself, so the
      // isolation of a recipe of another company never depends on RLS alone
      // (principle I).
      const recipe = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, recipeId), eq(recipes.tenantId, session!.user.tenantId)),
      })

      if (!recipe) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // Verify ingredient belongs to this recipe, and to this company.
      const existing = await db.query.recipeIngredients.findFirst({
        where: and(
          eq(recipeIngredients.id, ingredientId),
          eq(recipeIngredients.recipeId, recipeId),
          eq(recipeIngredients.tenantId, session!.user.tenantId),
        ),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Ingredient not found' }, { status: 404 })
      }

      // The item of the ingredient belongs to the company of the recipe
      // (review round 2, P1-4): the foreign key of the line points at
      // `items.id` alone, so a line could otherwise be written against the
      // item of another company.
      if (ingredientItemId !== undefined) {
        const ingredientItem = await db.query.items.findFirst({
          where: and(
            eq(items.id, ingredientItemId),
            eq(items.tenantId, session!.user.tenantId),
          ),
          columns: { id: true },
        })

        if (!ingredientItem) {
          return NextResponse.json({ error: 'Ingredient item not found' }, { status: 404 })
        }
      }

      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      if (ingredientItemId !== undefined) updateData.ingredientItemId = ingredientItemId
      if (quantity !== undefined) updateData.quantity = String(quantity)
      if (unit !== undefined) updateData.unit = unit || 'pcs'
      if (wastePercentage !== undefined) updateData.wastePercentage = String(wastePercentage)
      if (notes !== undefined) updateData.notes = notes || null
      if (sortOrder !== undefined) updateData.sortOrder = sortOrder

      // The tenant is named in the query itself, so a line of another company
      // is never written here (principle I).
      const [updated] = await db.update(recipeIngredients)
        .set(updateData)
        .where(and(
          eq(recipeIngredients.id, ingredientId),
          eq(recipeIngredients.recipeId, recipeId),
          eq(recipeIngredients.tenantId, session!.user.tenantId),
        ))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Ingredient not found' }, { status: 404 })
      }

      // Update recipe's updatedAt. The tenant is named in the query itself, so
      // the touch of a recipe never reaches the recipe of another company
      // (principle I).
      await db.update(recipes)
        .set({ updatedAt: new Date() })
        .where(and(
          eq(recipes.id, recipeId),
          eq(recipes.tenantId, session!.user.tenantId),
        ))

      // Broadcast recipe change to connected clients
      logAndBroadcast(session!.user.tenantId, 'recipe', 'updated', recipeId)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/recipes/[id]/ingredients/[ingredientId]', error)
    return NextResponse.json({ error: 'Failed to update recipe ingredient' }, { status: 500 })
  }
}

// DELETE remove ingredient from recipe
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; ingredientId: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), ingredientId: z.string().uuid() }))
      if (!paramsParsed.success) return paramsParsed.response
      const { id: recipeId, ingredientId } = paramsParsed.data
      const tenantId = session!.user.tenantId

      // Verify recipe exists. The tenant is named in the query itself, so the
      // isolation of a recipe of another company never depends on RLS alone
      // (principle I).
      const recipe = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, recipeId), eq(recipes.tenantId, session!.user.tenantId)),
      })

      if (!recipe) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // The tenant is named in the query itself, so a line of another company
      // is never deleted here (principle I).
      const [deleted] = await db.delete(recipeIngredients)
        .where(and(
          eq(recipeIngredients.id, ingredientId),
          eq(recipeIngredients.recipeId, recipeId),
          eq(recipeIngredients.tenantId, session!.user.tenantId),
        ))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Ingredient not found' }, { status: 404 })
      }

      // Update recipe's updatedAt. The tenant is named in the query itself, so
      // the touch of a recipe never reaches the recipe of another company
      // (principle I).
      await db.update(recipes)
        .set({ updatedAt: new Date() })
        .where(and(
          eq(recipes.id, recipeId),
          eq(recipes.tenantId, session!.user.tenantId),
        ))

      // Broadcast recipe change to connected clients
      logAndBroadcast(tenantId, 'recipe', 'updated', recipeId)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/recipes/[id]/ingredients/[ingredientId]', error)
    return NextResponse.json({ error: 'Failed to delete recipe ingredient' }, { status: 500 })
  }
}
