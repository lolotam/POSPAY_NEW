import { and, asc, eq, inArray } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { items, recipeIngredients } from '@/lib/db/schema'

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
