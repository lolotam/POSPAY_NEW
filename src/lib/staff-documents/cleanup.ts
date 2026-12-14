/**
 * The reconciliation of the objects of the staff file (station 4.13, T029).
 *
 * The station writes its objects BEFORE the row of the revision exists: an
 * upload that is interrupted between the two leaves an object that no row
 * references. The reconciliation compares the objects of the reserved
 * namespace with the rows that reference them, and it removes ONLY the
 * object that is provably a leftover.
 *
 * The rules of the reconciliation (data-model.md section 9):
 *
 *   - the scan reads BOUNDED pages of 500 objects, and it returns the
 *     continuation of the provider so the next sweep resumes where this one
 *     stopped;
 *   - an object is a candidate only when it is OLD ENOUGH: 24 hours of
 *     background age, so an upload that is still in flight is never touched;
 *   - the ownership of an object is read from its OWN key: the company of the
 *     object and the revision it names. An object of no company, of a
 *     malformed company, or of another company than the one that is verified
 *     is preserved;
 *   - the object-specific advisory lock of the upload is taken before the
 *     object is removed, and an object whose lock is busy is preserved and
 *     stays eligible for the next sweep;
 *   - an object that any row still references is preserved;
 *   - a storage failure is counted and never stops the scan: the failure
 *     stays discoverable through the next sweep.
 *
 * The module NEVER logs a key, a locator, a file name or a content.
 */

/** The oldest an object has to be before the scan may touch it. */
export const MINIMUM_ORPHAN_AGE_MS = 24 * 60 * 60 * 1000

/** The largest number of objects of one page of the scan. */
export const MAX_OBJECTS_PER_PAGE = 500

/** The timeout of one storage operation of the scan. */
export const STORAGE_OPERATION_TIMEOUT_MS = 15_000

/** One object of the reserved namespace, as the provider answers it. */
export interface StaffObjectCandidate {
  /** The key of the object. */
  key: string
  /** The instant the object was written the last time. */
  lastModified: Date
}

/** One bounded page of the objects of the reserved namespace. */
export interface StaffObjectPage {
  /** The objects of the page. */
  objects: StaffObjectCandidate[]
  /** The continuation of the provider, or null at the end of the scan. */
  nextContinuationToken: string | null
}

/**
 * What the reconciliation needs from the outside.
 *
 * The dependencies are injected so the rules of the reconciliation can be
 * proven without a storage provider and without a network.
 */
/**
 * What the removal of one object did.
 *
 * `retained` is the answer of the RETENTION guard: the object belongs to a
 * company that the periodic cleanup may not touch, so it is preserved.
 */
export type CleanupRemoval = 'removed' | 'referenced' | 'failed' | 'retained'

export interface CleanupDependencies {
  /** Reads one bounded page of the objects of the reserved namespace. */
  listObjects: (continuationToken?: string) => Promise<StaffObjectPage>
  /**
   * Removes the object of the key when no row of the company names its key
   * any more.
   *
   * The check of the references is the SHARED one of the platform: the scan
   * reads every column that can hold the key, and the removal happens only
   * when the scan proved that nothing names it.
   */
  removeIfUnreferenced: (key: string) => Promise<CleanupRemoval>
  /**
   * Takes the lock of the key and runs the work while the lock is held.
   *
   * The lock is held through the check of the references and through the
   * removal of the object: an object that is checked and removed under one
   * lock can never be checked twice at the same time.
   */
  withKeyLock: <T>(
    key: string,
    work: () => Promise<T>,
  ) => Promise<{ locked: boolean; value?: T }>
}

/** What the reconciliation did. */
export interface ReconciliationResult {
  /** The objects the scan read. */
  scanned: number
  /** The objects the scan removed. */
  removed: number
  /** The objects the scan preserved, and why it preserved them. */
  skipped: number
  /** The objects the scan could not remove. */
  failed: number
  /** The continuation of the provider, or null at the end of the scan. */
  nextContinuationToken: string | null
}

/** What the scan was told to do. */
export interface ReconciliationOptions {
  /** The instant of the scan. */
  now?: Date
  /** The oldest an object has to be before the scan may touch it. */
  minimumAgeMs?: number
  /**
   * The company whose objects the scan may remove.
   *
   * The scan runs inside the verified context of ONE company, and an object
   * that belongs to another company is preserved: the scan never removes an
   * object on behalf of a company it did not verify.
   */
  tenantId?: string
  /**
   * The continuation of the provider, so that the scan resumes where the
   * previous sweep stopped.
   */
  continuationToken?: string
}

/**
 * The revision that the key of an object names, and the company that owns it.
 *
 * The answer is null when the key does not belong to the reserved namespace
 * of the station, or when it names no revision of the station: such an object
 * is never removed by the scan.
 *
 * @param key - The key of the object
 */
export function staffObjectOwner(
  key: string,
): { tenantId: string; documentId: string } | null {
  const match =
    /^private\/staff-documents\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(pdf|jpg|png)$/i.exec(
      key,
    )
  if (!match) return null
  return {
    tenantId: match[1].toLowerCase(),
    documentId: match[2].toLowerCase(),
  }
}

/**
 * Runs one bounded scan of the objects of the reserved namespace.
 *
 * The scan never throws for the failure of ONE object: the failure is
 * counted, and the scan goes on with the next object of the page.
 *
 * @param dependencies - What the scan needs from the outside
 * @param options - The instant of the scan and the background age
 * @returns What the scan did
 */
export async function reconcileStaffDocumentObjects(
  dependencies: CleanupDependencies,
  options: ReconciliationOptions = {},
): Promise<ReconciliationResult> {
  const now = options.now ?? new Date()
  const minimumAgeMs = options.minimumAgeMs ?? MINIMUM_ORPHAN_AGE_MS
  const tenantId = options.tenantId?.toLowerCase()

  const page = await dependencies.listObjects(options.continuationToken)

  let scanned = 0
  let removed = 0
  let skipped = 0
  let failed = 0

  for (const object of page.objects.slice(0, MAX_OBJECTS_PER_PAGE)) {
    scanned += 1

    // The ownership of the object is read from its own key: an object of no
    // company is preserved.
    const owner = staffObjectOwner(object.key)
    if (!owner) {
      skipped += 1
      continue
    }

    // The scan removes objects of the company it verified, and of no other.
    if (tenantId && owner.tenantId !== tenantId) {
      skipped += 1
      continue
    }

    // A young object is never a leftover: the upload may still be in flight.
    if (now.getTime() - object.lastModified.getTime() < minimumAgeMs) {
      skipped += 1
      continue
    }

    // The lock of the object is the lock of its upload: an object whose lock
    // is busy is preserved and stays eligible for the next sweep. The lock
    // is held through the check of the references and through the removal.
    let outcome: CleanupRemoval
    try {
      const locked = await dependencies.withKeyLock(object.key, async () =>
        dependencies.removeIfUnreferenced(object.key),
      )
      if (!locked.locked) {
        skipped += 1
        continue
      }
      outcome = locked.value ?? 'failed'
    } catch {
      // The failure of one object never stops the scan, and the object stays
      // discoverable through the next sweep.
      outcome = 'failed'
    }

    if (outcome === 'removed') {
      removed += 1
    } else if (outcome === 'referenced' || outcome === 'retained') {
      // A preserved object is not a failure: it is work that is not for this
      // sweep, and the object stays in the bucket.
      skipped += 1
    } else {
      failed += 1
    }
  }

  return {
    scanned,
    removed,
    skipped,
    failed,
    nextContinuationToken: page.nextContinuationToken,
  }
}
