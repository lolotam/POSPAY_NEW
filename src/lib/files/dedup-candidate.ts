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
 */

import { scopeOf, visibleRow } from '@/lib/branches/scope'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import { canReuseStoredObject } from '@/lib/files/attachment-storage'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The row of the files table that may hold the object of an upload. */
export interface DedupCandidate {
  id: string
  fileUrl: string | null
  isPrivate: boolean | null
  attachedToType: string | null
  attachedToId: string | null
  branchId: string | null
  linkedFromFileId: string | null
  linkSourceBranchId: string | null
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
    // The object of another row is reused only when it is in the class this
    // row needs: a private row never points at an object the CDN serves.
    if (!canReuseStoredObject(candidate, wantPrivate)) continue

    const resolution = await resolveAttachmentBranch(db, candidate, tenantId)

    if (resolution.kind === 'branch') {
      // The source has to be inside the scope of the person.
      if (!visibleRow(scope, { branchId: resolution.branchId })) continue
      // And the reuse may not widen the scope of the source.
      if (resolution.branchId !== targetBranchId) continue
      return { candidate, sourceBranchId: resolution.branchId }
    }

    if (resolution.kind === 'company-only') {
      // A company-only family, or a parent whose branch cannot be resolved:
      // only a company wide person may copy it, and only onto a document
      // that belongs to no branch.
      if (scope.mode !== 'company') continue
      if (targetBranchId) continue
      return { candidate, sourceBranchId: null }
    }

    // A tenant wide row is master data every branch may already read: the
    // copy widens nothing.
    return { candidate, sourceBranchId: null }
  }

  return null
}
