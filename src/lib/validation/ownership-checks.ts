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

/**
 * The guard of the removal of a row of the files table
 * (spec 007, review round 3, CX-R3-01).
 *
 * The foreign keys that point at a file row act as the owner of the tables
 * they point at, not as the caller: a delete of a file row of one company can
 * erase the history of a file version of another company, or clear the link
 * of a photo of another company. The guard locks the file row of the caller
 * and answers whether a row of another company points at it.
 *
 * The caller has to run the guard inside the same transaction as the delete.
 */
export async function hasForeignFileDependencies(
  db: Pick<TenantDb, 'execute'>,
  fileId: string,
): Promise<boolean> {
  const result = await db.execute<{ blocked: boolean }>(sql`
    SELECT public.pospay_file_row_has_foreign_dependencies(${fileId}::uuid) AS blocked
  `)
  return result.rows[0].blocked
}

/**
 * The guard of the removal of a damage mark
 * (spec 007, review round 3, CB-R3-01).
 *
 * The delete of a damage mark sets the damage_mark_id of the photos that
 * point at it to NULL, and that referential action runs as the owner of the
 * table: it clears the link of a photo of another company. The guard locks
 * the work order, the inspection and the mark of the caller, and answers
 * whether a photo of another company points at the mark.
 *
 * The caller has to run the guard inside the same transaction as the delete.
 */
export async function hasForeignDamageMarkPhotos(
  db: Pick<TenantDb, 'execute'>,
  workOrderId: string,
  inspectionId: string,
  markId: string,
): Promise<boolean> {
  const result = await db.execute<{ blocked: boolean }>(sql`
    SELECT public.pospay_damage_mark_has_foreign_photos(
      ${workOrderId}::uuid,
      ${inspectionId}::uuid,
      ${markId}::uuid
    ) AS blocked
  `)
  return result.rows[0].blocked
}
