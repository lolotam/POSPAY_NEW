/**
 * Which object a new row may reuse (station 1.9c.iv, review round 1, finding 5).
 *
 * The de-duplication of the files module reuses the object of another row with
 * the same bytes, so the bytes are never stored twice. The privacy of the
 * object decides who may read it, so a row may reuse an object only when the
 * object itself is in the class the new row needs:
 *
 *   - a private row may only reuse an object that lives under `private/`.
 *     Reusing a public object would hand a branch document to the CDN, and the
 *     private flag of the row would be a lie;
 *   - a public row may only reuse an object that does NOT live under
 *     `private/`. The CDN does not serve that prefix, so a public row that
 *     points at a private object is a broken image (the diagram of a vehicle
 *     type is the case that matters: it is master data every branch renders).
 *
 * The check reads the STORED key, not the flag of the row: the migration flips
 * `is_private` by SQL while the objects move later (section 2.6), so a row
 * may say "private" while its object is still public. The flag and the key
 * both have to agree before an object is reused.
 */

/** True when the stored URL points at an object under the `private/` prefix. */
export function isPrivateStoredUrl(fileUrl: string | null | undefined): boolean {
  if (!fileUrl) return false
  return fileUrl.startsWith('/storage/private/') || fileUrl.startsWith('private/')
}

/**
 * True when the object of `existing` may be reused by a row that needs
 * `wantPrivate`.
 *
 * @param existing - The row that already stores these bytes
 * @param wantPrivate - The privacy class the new row needs
 */
export function canReuseStoredObject<
  T extends { fileUrl: string | null; isPrivate: boolean | null },
>(existing: T | null | undefined, wantPrivate: boolean): existing is T {
  if (!existing || !existing.fileUrl) return false
  const objectIsPrivate = isPrivateStoredUrl(existing.fileUrl)
  // The flag of the row and the prefix of the object have to agree with the
  // class the new row needs.
  return objectIsPrivate === wantPrivate && existing.isPrivate === wantPrivate
}
