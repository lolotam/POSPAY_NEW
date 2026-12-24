import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { items, recipes, recipeIngredients } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addRecipeIngredientSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { readRecipeIngredients } from '@/lib/recipes/ingredients'
import { parseConsumptionQuantity, resolveConsumptionLineSnapshot, type ConsumptionUnitSnapshot } from '@/lib/uom/consumption'
import { uomErrorResponse } from '@/lib/uom/http'
import { isUomError } from '@/lib/uom/errors'

// GET ingredients for a recipe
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
    const { id: recipeId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify recipe exists (RLS scopes the query). The tenant is named in the
      // query itself: the isolation of a recipe of another company never
      // depends on RLS alone (principle I).
      const recipe = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, recipeId), eq(recipes.tenantId, session.user.tenantId)),
      })

      if (!recipe) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // Get ingredients with ingredientItem relation.
      // The tenant is named in the query itself: the lines of a recipe of
      // another company never answer here, even when the recipe itself is
      // known (principle I).
      const ingredients = await readRecipeIngredients(db, session.user.tenantId, [recipeId])

      return NextResponse.json(ingredients)
    })
  } catch (error) {
    logError('api/recipes/[id]/ingredients', error)
    return NextResponse.json({ error: 'Failed to fetch recipe ingredients' }, { status: 500 })
  }
}

// POST add ingredient to recipe
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id: recipeId } = paramsParsed.data
      const parsed = await validateBody(request, addRecipeIngredientSchema, { preserveIdentifierFields: ['itemUnitId'] })
      if (!parsed.success) return parsed.response
      const {
        ingredientItemId, quantity, unit, wastePercentage, notes, sortOrder,
        itemUnitId, conversionFactor, unitVersion, baseQuantity, uomContractVersion,
      } = parsed.data

      // Verify recipe exists (RLS scopes the query). The tenant is named in the
      // query itself: the isolation of a recipe of another company never
      // depends on RLS alone (principle I).
      const recipe = await db.query.recipes.findFirst({
        where: and(eq(recipes.id, recipeId), eq(recipes.tenantId, session!.user.tenantId)),
      })

      if (!recipe) {
        return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
      }

      // The item of the ingredient belongs to the company of the recipe
      // (review round 2, P1-4): the foreign key of the line points at
      // `items.id` alone, so a line could otherwise be written against the
      // item of another company. The tenant is named in the query itself
      // (principle I).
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

      // Station 6.1: a structured UOM selection (a mapping id or any contract
      // field) resolves into the full line snapshot before the write, and its
      // refusals are the stable UOM contract, translated in the catch below.
      // A plain label line stays legacy: the line keeps the entered quantity
      // and label, and the recipe sync trigger of migration 0183 resolves the
      // label when the quantity sits on the increment of the mapping and
      // leaves the line unresolved otherwise (FR-080 four-decimal precision).
      const structuredSelection = itemUnitId != null || conversionFactor != null
        || unitVersion != null || baseQuantity != null || uomContractVersion != null

      let uomSnapshot: ConsumptionUnitSnapshot | null = null
      try {
        uomSnapshot = await resolveConsumptionLineSnapshot(db, session!.user.tenantId, {
          itemId: ingredientItemId,
          quantity,
          itemUnitId,
          unit,
          conversionFactor,
          unitVersion,
          baseQuantity,
          uomContractVersion,
        })
      } catch (error) {
        if (!structuredSelection && isUomError(error) && error.code === 'UOM_QTY_INCREMENT') {
          // Legacy screen four-decimal base-unit entry (e.g. 0.0025 kg on a 0.0010
          // increment, FR-080 / recipes-ingredients-screen.pglite.test.ts): keep
          // entered quantity/label unresolved until an on-increment edit resolves it.
          parseConsumptionQuantity(quantity)
        } else {
          throw error
        }
      }

      const ingredientValues: typeof recipeIngredients.$inferInsert = {
        tenantId: session!.user.tenantId,
        recipeId,
        ingredientItemId,
        quantity: uomSnapshot ? uomSnapshot.quantity : String(quantity),
        unit: uomSnapshot ? uomSnapshot.unitCode : (unit || 'pcs'),
        wastePercentage: wastePercentage !== undefined ? String(wastePercentage) : '0',
        notes: notes || null,
        sortOrder: sortOrder ?? 0,
        itemUnitId: uomSnapshot?.itemUnitId ?? null,
        conversionFactor: uomSnapshot?.conversionFactor ?? null,
        baseQuantity: uomSnapshot?.baseQuantity ?? null,
        baseUnitCode: uomSnapshot?.baseUnitCode ?? null,
        unitVersion: uomSnapshot?.unitVersion ?? null,
        quantityIncrement: uomSnapshot?.quantityIncrement ?? null,
      }

      const [newIngredient] = await db.insert(recipeIngredients).values(ingredientValues).returning()

      // Update recipe's updatedAt. The tenant is named in the query itself,
      // so the touch of a recipe never reaches the recipe of another company
      // (principle I).
      await db.update(recipes)
        .set({ updatedAt: new Date() })
        .where(and(
          eq(recipes.id, recipeId),
          eq(recipes.tenantId, session!.user.tenantId),
        ))

      // Broadcast recipe change to connected clients
      logAndBroadcast(session!.user.tenantId, 'recipe', 'updated', recipeId)

      return NextResponse.json(newIngredient)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    // Station 6.1: a refusal of the UOM contract (UOM_QTY_INVALID,
    // UOM_INCOMPATIBLE_UNIT, UOM_FACTOR_MISMATCH, ...) is a stable 4xx,
    // never a server fault.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/recipes/[id]/ingredients', error)
    return NextResponse.json({ error: 'Failed to add recipe ingredient' }, { status: 500 })
  }
}
