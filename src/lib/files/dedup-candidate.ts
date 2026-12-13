/**
 * The candidate of a de-duplication an upload may reuse (spec 007, review
 * round 1, finding R1-03).
 *
 * The de-duplication of the files module reuses the object of another row
 * with the same bytes, so the bytes are never stored twice. The reuse is
 * only safe when the two rows live in the same place:
 *
 *   1. The source row has to be inside the scope of the person. A row of
 *      another branch is not a candidate: reusing its object would hand a
 *      document of that branch to this one.
 *   2. The reuse may not widen the scope of the source. A row of branch A
 *      may not be reused on a document of branch B: the people of B would
 *      read an object of A. The rule is the rule of the link route of the
 *      estimate attachments.
 *
 * A hidden match is never a refusal. When no candidate is accessible, the
 * upload stores its own copy of the bytes: the answer of the upload is the
 * answer of an upload, not the disclosure of a row of another branch.
 *
 * The reuse NEVER waits (review round 5, CB-R5-02): the locks of the source
 * (the document it hangs on and the row of the file itself) are taken with
 * `FOR SHARE SKIP LOCKED`, so a source another transaction holds is not a
 * source, and the bytes are stored again. Two uploads that write on two
 * estimates of the same branch hold two estimates and wait for the estimate
 * of the other one: with locks that wait, PostgreSQL answers one of them
 * with 40P01 and its route with 500.
 */

import { and, eq } from 'drizzle-orm'
import { scopeOf, visibleRow } from '@/lib/branches/scope'
import {
  lockAttachmentParentNoWait,
  resolveAttachmentBranchFromParent,
} from '@/lib/files/attachment-access'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import { files } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The row of the files table that may hold the object of an upload. */
export interface DedupCandidate {
  id: string
  fileUrl: string | null
  contentHash: string | null
  isPrivate: boolean | null
  attachedToType: string | null
  attachedToId: string | null
  branchId: string | null
  linkedFromFileId: string | null
  linkSourceBranchId: string | null
}

/**
 * The columns of the source row the decision of the reuse reads.
 */
const sourceColumns = {
  id: files.id,
  fileUrl: files.fileUrl,
  contentHash: files.contentHash,
  isPrivate: files.isPrivate,
  attachedToType: files.attachedToType,
  attachedToId: files.attachedToId,
  branchId: files.branchId,
  linkedFromFileId: files.linkedFromFileId,
  linkSourceBranchId: files.linkSourceBranchId,
}

/**
 * The row of the source, read WITHOUT a lock.
 *
 * The read learns the document the source hangs on, so the document can be
 * locked BEFORE the row of the source: the removal of a document locks the
 * document and then its files, and the two requests that met on these two
 * rows took them in the opposite order, and PostgreSQL answered one of them
 * with 40P01.
 *
 * null means the source is gone: the bytes are stored again.
 */
async function readSourceRow(
  db: TenantDb,
  id: string,
  tenantId: string,
): Promise<DedupCandidate | null> {
  const rows = await db
    .select(sourceColumns)
    .from(files)
    .where(and(eq(files.id, id), eq(files.tenantId, tenantId)))
    .limit(1)

  return rows[0] ?? null
}

/**
 * The row of the source, locked and read again.
 *
 * Spec 007, review round 2 (CX-R2-02): the row of the source is locked
 * before it is read, and the hash, the key and the scope are taken from the
 * LOCKED row. The row cannot vanish between the read of the candidates and
 * the write of the new row, so the new row never points at an object that
 * the removal of the last reference has already taken away.
 *
 * Spec 007, review round 5 (CB-R5-02): the lock NEVER waits. The reuse of
 * the object of the source is an optimisation, so a source another
 * transaction holds is not a source: the lock is taken with `FOR SHARE
 * SKIP LOCKED`, and the candidate is unusable. The bytes are stored again.
 *
 * null means the source is gone, or another transaction holds it: the bytes
 * are stored again.
 */
async function lockSourceRow(
  db: TenantDb,
  id: string,
  tenantId: string,
): Promise<DedupCandidate | null> {
  const rows = await db
    .select(sourceColumns)
    .from(files)
    .where(and(eq(files.id, id), eq(files.tenantId, tenantId)))
    .for('share', { skipLocked: true })
    .limit(1)

  return rows[0] ?? null
}

/** The candidate an upload may reuse, and the scope of its source. */
export interface ReusableObject {
  /** The row that stores the object. */
  candidate: DedupCandidate
  /**
   * The branch of the source of the object, when the source belongs to one.
   * It is written on the new row, so the row keeps the scope of the source
   * after the source is gone.
   */
  sourceBranchId: string | null
}

/**
 * The candidate whose object the upload may reuse, or null when there is
 * none.
 *
 * @param db - The tenant transaction of the caller
 * @param session - The session of the request, with its loaded scope
 * @param candidates - The rows of the tenant that already store these bytes
 * @param wantPrivate - The privacy class the new row needs
 * @param targetBranchId - The branch of the document the upload writes on
 */
export async function findReusableObject(
  db: TenantDb,
  session: object,
  candidates: DedupCandidate[],
  wantPrivate: boolean,
  targetBranchId: string | null,
  tenantId: string,
): Promise<ReusableObject | null> {
  const scope = scopeOf(session)

  for (const candidate of candidates) {
    // Spec 007, review round 4 (CX-R4-01): the document the source hangs on
    // is discovered WITHOUT a lock, and it is locked BEFORE the row of the
    // source. The removal of a document locks the document first and its
    // files afterwards, so the two requests that met on these two rows took
    // them in the opposite order, and PostgreSQL answered one of them with
    // 40P01.
    const preview = await readSourceRow(db, candidate.id, tenantId)
    if (!preview) continue

    // The document of the source is locked first, in the order of the
    // project: the estimate, the work order, the inspection.
    //
    // Spec 007, review round 5 (CB-R5-02): the lock NEVER waits. The reuse
    // of the object of the source is an optimisation, so the source is
    // unusable when another transaction holds its document: the bytes are
    // stored again. The two requests of the cross-estimate race hold two
    // estimates and wait for the estimate of the other one, and PostgreSQL
    // answered one of them with 40P01 and its route with 500.
    const parent = await lockAttachmentParentNoWait(db, preview, tenantId)
    if (parent.kind === 'contended') continue

    // Spec 007, review round 2 (CX-R2-02): the row of the source is locked
    // here, and everything this decision needs is read again from the
    // locked row. A source that is gone is not a candidate any more: the
    // bytes are stored again, and the upload never points at an object that
    // the removal of the last reference has already taken away.
    const source = await lockSourceRow(db, candidate.id, tenantId)
    if (!source) continue

    // The bytes of the locked row have to be the bytes of the upload.
    if (!source.contentHash || source.contentHash !== candidate.contentHash) continue

    // The object of another row is reused only when it is in the class this
    // row needs: a private row never points at an object the CDN serves.
    if (!canReuseStoredObject(source, wantPrivate)) continue

    // The document of the source did not move between the two reads, so the
    // locked document is the document of the locked row. A row that moved is
    // not a candidate any more: the bytes are stored again, and the upload
    // never reuses an object whose scope was not locked.
    if (preview.attachedToType !== source.attachedToType) continue
    if (preview.attachedToId !== source.attachedToId) continue

    // The ancestors that decide the scope of the source are locked with it,
    // so the branch of the source cannot change while the row is written.
    const resolution = resolveAttachmentBranchFromParent(
      source,
      parent.kind === 'locked' ? parent.parent.branchId : null,
    )

    if (resolution.kind === 'branch') {
      // The source has to be inside the scope of the person.
      if (!visibleRow(scope, { branchId: resolution.branchId })) continue
      // And the reuse may not widen the scope of the source.
      if (resolution.branchId !== targetBranchId) continue
      return { candidate: source, sourceBranchId: resolution.branchId }
    }

    if (resolution.kind === 'company-only') {
      // A company-only family, or a parent whose branch cannot be resolved:
      // only a company wide person may copy it, and only onto a document
      // that belongs to no branch.
      if (scope.mode !== 'company') continue
      if (targetBranchId) continue
      return { candidate: source, sourceBranchId: null }
    }

    // A tenant wide row is master data every branch may already read: the
    // copy widens nothing.
    return { candidate: source, sourceBranchId: null }
  }

  return null
}
