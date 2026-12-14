/**
 * The lock of the row whose stored object a writer reuses.
 *
 * A row that names an object copied from another row (the de-duplication of
 * an upload, a copy, a version) races the release of that object: the removal
 * of the last row commits, the reference scan finds no row, and the object is
 * removed from the bucket while the copy commits a row that names it
 * (#243 review, P1). The writer re-reads its source row FOR SHARE inside its
 * own transaction before it writes:
 *
 *   - a removal that committed first leaves no row: the writer stores its own
 *     bytes (or refuses), and never names an object about to go;
 *   - a writer that locks first makes the removal of the row wait for its
 *     commit, so the reference scan that follows sees the new row and keeps
 *     the object.
 *
 * No object is ever REMOVED while one of these locks is held: removals run
 * after the commit. Some writers (versions, the privacy change, the diagram
 * upload, an upload whose candidate is the wrong privacy class) do hold the
 * lock while they STORE bytes; an abort there leaves an orphan object, never
 * a row naming a removed one.
 */

import { and, eq } from 'drizzle-orm'
import { files } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The columns of a row that name stored objects. */
export interface ReusableFileRow {
  id: string
  fileUrl: string
  thumbnailUrl?: string | null
  privateFileUrl?: string | null
  contentHash?: string | null
}

/**
 * The source row of a de-duplication, locked FOR SHARE, or null.
 *
 * The lock never waits (SKIP LOCKED): reusing an object is an optimisation,
 * so a source another transaction holds, a source that is gone and a source
 * whose objects changed since the first read are not sources, and the caller
 * stores the bytes again.
 *
 * @param db - The tenant transaction of the writer
 * @param row - The candidate row of the first, unlocked read
 * @param tenantId - The tenant of the writer
 */
export async function lockRowForReuse<T extends ReusableFileRow>(
  db: TenantDb,
  row: T | null | undefined,
  tenantId: string,
): Promise<T | null> {
  if (!row) return null
  const [locked] = await db
    .select({
      fileUrl: files.fileUrl,
      thumbnailUrl: files.thumbnailUrl,
      privateFileUrl: files.privateFileUrl,
      contentHash: files.contentHash,
    })
    .from(files)
    .where(and(eq(files.id, row.id), eq(files.tenantId, tenantId)))
    .for('share', { skipLocked: true })
    .limit(1)
  if (!locked) return null
  const unchanged =
    locked.fileUrl === row.fileUrl &&
    (row.thumbnailUrl === undefined || locked.thumbnailUrl === row.thumbnailUrl) &&
    (row.privateFileUrl === undefined || locked.privateFileUrl === row.privateFileUrl) &&
    (row.contentHash === undefined || locked.contentHash === row.contentHash)
  return unchanged ? row : null
}
