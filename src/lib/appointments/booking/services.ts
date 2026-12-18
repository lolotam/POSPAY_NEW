import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import { items, serviceBookingBuffers as buffers } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export const bookableService = (tenantId: string) => and(
  eq(items.tenantId, tenantId), eq(items.kind, 'service'), eq(items.isActive, true), gt(items.durationMinutes, 0),
)

export function serviceSnapshots(tx: TenantDb, tenantId: string, itemIds: string[]) {
  return tx.select({
    itemId: items.id, serviceName: items.name, durationMinutes: items.durationMinutes, sellingPrice: items.sellingPrice,
    bufferMinutes: sql<number>`coalesce(${buffers.bufferMinutes}, 0)`,
    bufferVersion: sql<number>`coalesce(${buffers.version}, 0)`,
  }).from(items).leftJoin(buffers, and(eq(buffers.tenantId, tenantId), eq(buffers.itemId, items.id)))
    .where(and(bookableService(tenantId), inArray(items.id, itemIds)))
}

export async function lockBookingServices(tx: TenantDb, tenantId: string, itemIds: string[], mode: 'share' | 'no key update') {
  const ids = [...new Set(itemIds.map(id => id.toLowerCase()))].sort()
  // The parent row exists even without a buffer override, so it also serializes the first edit.
  const locked = await tx.select({ id: items.id }).from(items)
    .where(and(eq(items.tenantId, tenantId), inArray(items.id, ids))).orderBy(items.id)
    .for(mode)
  return locked.length === ids.length
}

export async function readServiceLines(tx: TenantDb, tenantId: string, itemIds: string[]) {
  const rows = await serviceSnapshots(tx, tenantId, [...new Set(itemIds)])
  const byId = new Map(rows.map(row => [row.itemId, row]))
  const ordered = itemIds.map(itemId => byId.get(itemId))
  if (ordered.some(row => !row || row.durationMinutes === null)) return null
  return ordered.map((row, index) => ({ ...row!, durationMinutes: row!.durationMinutes!, position: index + 1 }))
}
