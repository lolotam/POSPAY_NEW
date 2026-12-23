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
import {
  resolveConsumptionLineSnapshot,
  type ConsumptionUnitSnapshot,
} from '@/lib/uom/consumption'
import { uomErrorResponse } from '@/lib/uom/http'
import { isUomError } from '@/lib/uom/errors'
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
      const parsed = await validateBody(request, updateRecipeIngredientSchema, { preserveIdentifierFields: ['itemUnitId'] })
      if (!parsed.success) return parsed.response
      const {
        ingredientItemId, quantity, unit, wastePercentage, notes, sortOrder,
        itemUnitId, conversionFactor, unitVersion, baseQuantity, uomContractVersion,
      } = parsed.data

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

      // Station 6.1: the edit classifies its own resolution. A structured UOM
      // selection (a mapping id or any contract field) is authoritative: the
      // line re-resolves into the full snapshot and a refusal is a stable 4xx.
      // A plain label edit of the item, the quantity or the unit re-resolves
      // best-effort, so a historical line that cannot resolve (an
      // off-increment quantity, an unconfigured label) keeps its legacy
      // unresolved shape exactly like the recipe sync trigger of migration
      // 0183 decides it. A metadata-only edit never re-resolves: an
      // unresolved historical line stays unresolved, and a resolved line keeps
      // its stored snapshot columns untouched.
      const structuredSelection = itemUnitId != null || conversionFactor != null
        || unitVersion != null || baseQuantity != null || uomContractVersion != null
      const identityOrQuantityEdit = ingredientItemId !== undefined
        || quantity !== undefined || unit !== undefined
      // The identity edit re-resolves against the NEW item: carrying the old
      // item's stored mapping id or unit label would refuse with
      // UOM_ITEM_MISMATCH or UOM_INCOMPATIBLE_UNIT (review round 1, M6).
      const itemChanged = ingredientItemId !== undefined
        && ingredientItemId !== existing.ingredientItemId

      let uomSnapshot: ConsumptionUnitSnapshot | null = null
      let clearLegacySnapshot = false
      if (structuredSelection || identityOrQuantityEdit) {
        const snapshotInput = {
          itemId: ingredientItemId ?? existing.ingredientItemId,
          quantity: quantity !== undefined ? quantity : existing.quantity,
          itemUnitId: (unit !== undefined || itemChanged)
            ? (itemUnitId ?? undefined)
            : (itemUnitId ?? existing.itemUnitId ?? undefined),
          unit: unit !== undefined ? unit : (itemChanged ? undefined : existing.unit),
          conversionFactor,
          unitVersion,
          baseQuantity,
          uomContractVersion,
        }
        try {
          uomSnapshot = await resolveConsumptionLineSnapshot(db, session!.user.tenantId, snapshotInput)
        } catch (error) {
          if (!structuredSelection && isUomError(error) && error.code === 'UOM_QTY_INCREMENT') {
            clearLegacySnapshot = true
          } else {
            throw error
          }
        }
      }

      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      if (uomSnapshot) {
        updateData.quantity = uomSnapshot.quantity
        updateData.unit = uomSnapshot.unitCode
        updateData.itemUnitId = uomSnapshot.itemUnitId
        updateData.conversionFactor = uomSnapshot.conversionFactor
        updateData.baseQuantity = uomSnapshot.baseQuantity
        updateData.baseUnitCode = uomSnapshot.baseUnitCode
        updateData.unitVersion = uomSnapshot.unitVersion
        updateData.quantityIncrement = uomSnapshot.quantityIncrement
        if (ingredientItemId !== undefined) updateData.ingredientItemId = ingredientItemId
      } else {
        if (ingredientItemId !== undefined) updateData.ingredientItemId = ingredientItemId
        if (quantity !== undefined) updateData.quantity = String(quantity)
        if (unit !== undefined) updateData.unit = unit || 'pcs'
        if (clearLegacySnapshot) {
          updateData.itemUnitId = null
          updateData.conversionFactor = null
          updateData.baseQuantity = null
          updateData.baseUnitCode = null
          updateData.unitVersion = null
          updateData.quantityIncrement = null
        }
      }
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
    // Station 6.1: a refusal of the UOM contract (UOM_QTY_INVALID,
    // UOM_INCOMPATIBLE_UNIT, UOM_FACTOR_MISMATCH, ...) is a stable 4xx,
    // never a server fault.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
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
