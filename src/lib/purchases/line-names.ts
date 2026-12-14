// R33: the name of a purchase line that points at a catalogue item is the
// name of that item. The screen may send anything as the name, including the
// id of the item, so the server never stores the name the client sent for a
// linked line.

import { and, eq, inArray } from 'drizzle-orm'
import { items } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The catalogue name of every given item of the tenant, keyed by the item id
 * in lower case (a UUID may arrive in upper case; PostgreSQL returns lower).
 * Read it with `catalogueNameOf`.
 */
export async function catalogueItemNames(
  db: TenantDb,
  tenantId: string,
  itemIds: readonly string[]
): Promise<Map<string, string>> {
  const ids = [...new Set(itemIds.map((id) => id.toLowerCase()))]
  if (ids.length === 0) return new Map()

  const rows = await db
    .select({ id: items.id, name: items.name })
    .from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, ids)))

  return new Map(rows.map((row) => [row.id, row.name]))
}

/** The catalogue name of one item, or undefined when it is not an item of the tenant. */
export function catalogueNameOf(names: Map<string, string>, itemId: string): string | undefined {
  return names.get(itemId.toLowerCase())
}

/** The ids among `itemIds` that are not items of the tenant. */
export function unknownItemIds(itemIds: readonly string[], names: Map<string, string>): string[] {
  return [...new Set(itemIds)].filter((id) => catalogueNameOf(names, id) === undefined)
}
