/**
 * The release of the stored file of a revision that is gone (station 4.13,
 * T071 and T086).
 *
 * This module is the SEAM of the station with the shared lifecycle of the
 * platform (PR #167, spec 007 slice 1). It is ONE small place, and it is the
 * only place of the station that removes a stored file:
 *
 *   - the release of the rows of the general files that are associated with
 *     the revision runs INSIDE the transaction of the request, through the
 *     shared helper `releaseDocumentFiles`: the helper locks the rows in id
 *     order, authorizes every one of them, and refuses the release when a
 *     row of ANOTHER company points at one of them
 *     (`FOREIGN_FILE_DEPENDENCIES`), which rolls the whole transaction
 *     back;
 *   - the physical removal of the objects runs AFTER the commit, through the
 *     shared helper `deleteObjectIfUnreferenced`: an object is removed only
 *     when no row of the company names its key any more, and a failure never
 *     brings back the revision that is gone.
 *
 * The station keeps NO guard of its own any more: a second guard is a second
 * answer to the same question, and the two answers drift.
 */

import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { releaseDocumentFiles, type ReleasableFileRow } from '@/lib/utils/file-cleanup'
import type { TenantDb } from '@/lib/db/tenant-context'
import { StaffDocumentError } from './errors'
import { staffDocumentInternalLocator } from './storage'

/** The code of the refusal of the guarded release. */
export const FOREIGN_FILE_DEPENDENCIES = 'FOREIGN_FILE_DEPENDENCIES'

/** The type that carries the association of a general file with a revision. */
export const STAFF_DOCUMENT_ATTACHMENT_TYPE = 'staff_document'

/**
 * The authorizer of the rows of the general files.
 *
 * The caller of the release builds it: it carries the screen of the company
 * and the fresh permission of the station, and it is asked about EVERY row
 * before the first row is removed.
 */
export type StaffDocumentReleaseAuthorizer = (row: ReleasableFileRow) => Promise<void>

/** The options of the guarded release. */
export interface StaffDocumentReleaseOptions {
  /** The company of the revision. */
  tenantId: string
  /** The revision that goes away. */
  documentId: string
  /** The key of the private object of the revision. */
  objectKey: string
  /**
   * The authorizer of the caller.
   *
   * The authorizer is asked about every row of the release, and a refusal of
   * it rolls the transaction back. A refusal is never reported as a foreign
   * dependency: the two refusals answer two different questions.
   */
  authorize?: StaffDocumentReleaseAuthorizer
}

/**
 * The guarded release of the rows that are associated with a revision that
 * goes away.
 *
 * The function runs INSIDE the transaction of the request, and it is the
 * seam of the platform: the rows are released by the shared helper, which
 * locks them in id order and refuses a dependency of another company before
 * the first row is removed.
 *
 * @param tx - The tenant transaction of the request
 * @param options - The company, the revision and the object of the revision
 * @returns The locators of the objects that the release gives back
 */
export async function releaseStaffDocumentFiles(
  tx: TenantDb,
  options: StaffDocumentReleaseOptions,
): Promise<string[]> {
  return releaseDocumentFiles(
    tx,
    options.tenantId,
    STAFF_DOCUMENT_ATTACHMENT_TYPE,
    options.documentId,
    async (row) => {
      // The row is a row of the company of the revision: a row of another
      // company is a dependency of another company, and it is refused the
      // same way the shared helper refuses one.
      if (row.tenantId !== options.tenantId) {
        throw new Error(FOREIGN_FILE_DEPENDENCIES)
      }

      // The row is attached to THIS revision: a row that is attached to
      // another revision is a conflict of the file, never a silent removal.
      if (
        row.attachedToType !== STAFF_DOCUMENT_ATTACHMENT_TYPE ||
        row.attachedToId !== options.documentId
      ) {
        throw new StaffDocumentError(
          'DOCUMENT_CONFLICT',
          409,
          'The file of the revision is not attached to the revision.',
        )
      }

      // The screen of the company and the fresh permission of the station
      // are asked about the row before the first row is removed.
      await options.authorize?.(row)
    },
  )
}

/** What the release of the objects of a revision needs. */
export interface StaffDocumentObjectRelease {
  /** The company of the revision. */
  tenantId: string
  /** The slug of the company, whose bucket holds the objects. */
  tenantSlug: string
  /** The key of the dedicated private object of the revision. */
  objectKey: string | null
  /** The locators that the guarded release gave back. */
  locators: string[]
}

/** What the removal of the objects of a revision did. */
export interface StaffDocumentObjectReleaseOutcome {
  /** The objects that are gone from the bucket. */
  deleted: number
  /** The objects that a row of the company still names. */
  kept: number
}

/**
 * Removes the objects of a revision that is gone, after the commit.
 *
 * Every locator of the guarded release and the dedicated private object of
 * the revision go through the shared helper of the platform: an object is
 * removed only when a scan of the company proved that no row names its key
 * any more, and a failure is written down instead of stopping the request.
 *
 * @param release - The company, the slug, the dedicated object and the locators
 */
export async function releaseStaffDocumentObjects(
  release: StaffDocumentObjectRelease,
): Promise<StaffDocumentObjectReleaseOutcome> {
  const locators = new Set<string>()

  for (const locator of release.locators) {
    if (locator) locators.add(locator)
  }

  // The dedicated object of the revision is a private object of the reserved
  // namespace: the platform removes it through the private path of its key.
  if (release.objectKey) {
    locators.add(staffDocumentInternalLocator(release.objectKey))
  }

  let deleted = 0
  let kept = 0

  for (const locator of locators) {
    const outcome = await deleteObjectIfUnreferenced(
      release.tenantId,
      locator,
      release.tenantSlug,
      'staff_documents.release',
      // The station owns the reserved namespace: it removes the objects
      // of the namespace, and no other path does.
      { allowReservedKeySpace: true },
    )
    if (outcome.deleted) deleted += 1
    else if (outcome.kept) kept += 1
  }

  return { deleted, kept }
}
