/**
 * The category names of a setup, normalised the same way everywhere.
 *
 * A name is trimmed and its inner whitespace is collapsed to a single space,
 * so the name that is stored is the name the owner typed. Two names that
 * differ only in case or in spacing are the same category: the first spelling
 * wins, so a salon's own default spelling survives an owner who retypes it.
 */

/** The name as it is stored: trimmed, with its inner whitespace collapsed. */
export function normalizeCategoryName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

/** The comparison key of a name: normalised and lowercased. */
export function categoryNameKey(value: string): string {
  return normalizeCategoryName(value).toLowerCase()
}

/**
 * The unique names of a list, in the order they were given.
 *
 * The empty names are dropped and a name that repeats another one whatever its
 * case or spacing is kept once, with its first spelling. The list is walked
 * once, so a long list stays linear.
 */
export function dedupeCategoryNames(names: string[]): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const name of names) {
    const normalized = normalizeCategoryName(name)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(normalized)
  }
  return unique
}
