import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The caller must lock and authorize the work order in this transaction first. */
export async function hasForeignInspectionChildren(
  db: Pick<TenantDb, 'execute'>,
  workOrderId: string,
  inspectionId: string | null,
): Promise<boolean> {
  const result = await db.execute<{ blocked: boolean }>(sql`
    SELECT public.pospay_inspection_cascade_has_foreign_children(${workOrderId}::uuid, ${inspectionId}::uuid) AS blocked
  `)
  return result.rows[0].blocked
}
