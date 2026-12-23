import { and, asc, eq, inArray } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { items, recipeIngredients } from '@/lib/db/schema'
import type { RecipeCostLine } from './cost'

export async function readRecipeIngredients(db: TenantDb, tenantId: string, recipeIds: string[]) {
  if (recipeIds.length === 0) return []

  const rows = await db
    .select({ ingredient: recipeIngredients, ingredientItem: items })
    .from(recipeIngredients)
    .leftJoin(items, and(
      eq(items.id, recipeIngredients.ingredientItemId),
      eq(items.tenantId, tenantId),
    ))
    .where(and(
      inArray(recipeIngredients.recipeId, recipeIds),
      eq(recipeIngredients.tenantId, tenantId),
    ))
    .orderBy(asc(recipeIngredients.sortOrder))

  return rows.map(({ ingredient, ingredientItem }) => ({ ...ingredient, ingredientItem }))
}

/**
 * The cost line of one stored ingredient row (station 6.1, FR-078): the price
 * of the item of the ingredient, the entered quantity and its waste share,
 * and — when the row carries a resolved unit snapshot — its exact base
 * equivalent. A legacy unresolved row passes `baseQuantity: null`, so its
 * cost keeps the column-precision calculation of `src/lib/recipes/cost.ts`.
 */
export function toRecipeCostLine(ingredient: {
  quantity: string
  wastePercentage?: string | null
  baseQuantity?: string | null
  ingredientItem?: { costPrice: string } | null
}): RecipeCostLine {
  return {
    costPrice: ingredient.ingredientItem?.costPrice || '0',
    quantity: ingredient.quantity,
    wastePercent: ingredient.wastePercentage || '0',
    baseQuantity: ingredient.baseQuantity ?? null,
  }
}
