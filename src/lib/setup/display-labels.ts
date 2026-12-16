import { restaurantCategories, retailCategories, supermarketCategories } from './seed-data'

/**
 * The setup wizard shows the English default names of categories and
 * accounts (they are the stored data and the codes of the seed). Only the
 * words on the screen are translated, through a key made from the name:
 * `Dairy & Eggs` is `dairyEggs`. A name without a message stays as it is.
 */
export function setupLabelKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_match, next: string | undefined) => (next ? next.toUpperCase() : ''))
}


const DEFAULT_CATEGORY_NAMES = new Set([...retailCategories, ...restaurantCategories, ...supermarketCategories].map((c) => c.name))

/**
 * The keys that may hold the word of a default category name, in the order to
 * try. A category the company wrote is never in the set, so it is never
 * translated, even when it is spelled nearly like a default one.
 */
export function defaultCategoryKeys(name: string): string[] {
  if (!DEFAULT_CATEGORY_NAMES.has(name)) return []
  const key = setupLabelKey(name)
  return [`categoryNames.${key}`, `categories.retail.names.${key}`]
}
