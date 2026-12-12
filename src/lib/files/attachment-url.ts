/**
 * The URL of the object of an attachment (station 1.9c.iv, R-A1, R-A7, R-A8).
 *
 * This module has no import on purpose: the list routes (server) and the
 * attachment screens (client) both read it. The URL carries no right of its
 * own: the session and the branch scope of the person decide every answer, so
 * the link may be shared, logged and expired without exposing anything.
 */

/**
 * The route that streams the object of an attachment.
 *
 * The object never leaves the server as a CDN URL: the route reads the row,
 * resolves the branch of its parent and answers the bytes (or the 404 of a row
 * that is missing or outside the scope of the person).
 */
export function attachmentContentUrl(fileId: string): string {
  return `/api/attachments/${fileId}`
}

/** The fields a list answer may carry for the object of an attachment. */
export interface AttachmentUrlRow {
  contentUrl?: string | null
  filePath?: string | null
  photoUrl?: string | null
}

/**
 * The URL an attachment screen renders.
 *
 * `contentUrl` first: a branch-parented row carries it while the private
 * mode is on. The legacy fields are the fallback of the rollback switch
 * (`ATTACHMENTS_PRIVATE` unset or `false`, section 2.6) and of a row that
 * predates the unified `files` table.
 */
export function attachmentUrlOf(row: AttachmentUrlRow): string | null {
  return row.contentUrl ?? row.filePath ?? row.photoUrl ?? null
}

/**
 * The URL of the object of a photo of an inspection.
 *
 * A photo of an inspection is an attachment of a branch document (the work
 * order), so it is read through the route that streams the object. A photo
 * written before the unified `files` table has no row of its own: the route
 * reads it from `inspection_photos` by the id of the photo, so it is served
 * through the same session and the same branch check. The URL of the object is
 * never the answer of this function.
 */
export function inspectionPhotoContentUrl(photo: {
  id?: string | null
  fileId?: string | null
}): string | null {
  const id = photo.fileId ?? photo.id
  return id ? attachmentContentUrl(id) : null
}
