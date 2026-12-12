/**
 * The request the screen of the recipe really sends when an ingredient is
 * added.
 *
 * The screen test asserts that the body it captured is this body, and the
 * route test drives this body into POST /api/recipes/[id]/ingredients: the
 * request the screen sends is a request the route accepts (station 2.7d,
 * review round 1, P2-6).
 */

/** The rows of the fixture: the recipe of the company and its ingredient. */
export const SCREEN_RECIPE_IDS = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  recipeId: '22222222-2222-4222-8222-222222222222',
  ingredientItemId: '9c5b94b1-35ad-49bb-b118-8e8fc24abf80',
} as const

/** The body of the screen: the item, the quantity, the unit and the waste. */
export const SCREEN_INGREDIENT_REQUEST = {
  ingredientItemId: SCREEN_RECIPE_IDS.ingredientItemId,
  quantity: 1.5,
  unit: 'kg',
  wastePercentage: 10,
} as const
