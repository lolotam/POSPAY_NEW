/**
 * The one serializer of the answers that carry the object of an attachment
 * (station 1.9c.iv, R-A1, R-A7, review round 1 findings 1 and 2).
 *
 * Every answer of an inspection — the list, the detail, the damage marks, the
 * responses and the photos — goes through `serializeInspectionAnswer`, so no
 * route can answer the raw `photoUrl` of a row by forgetting the serializer.
 * The file manager and the attachment lists go through the same module.
 *
 * The private mode decides which shape is answered (section 2.6):
 *
 *   - ON: the row carries `contentUrl`, the route that streams the object,
 *     and the URL of the object is not in the answer;
 *   - OFF (the rollback): the row carries the legacy field the client
 *     rendered before the station, so a rollback is a real rollback and not a
 *     page of broken images.
 */

import { attachmentContentUrl } from './attachment-url'
import { isBranchParentedAttachmentType } from './attachment-access'
import { isPrivateStoredUrl } from './attachment-storage'

/** True for a plain object (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A files row, as the list routes read it. */
export interface AttachmentFileRow extends Record<string, unknown> {
  id: string
  fileUrl: string
}

/**
 * The answer of a list route for one attachment.
 *
 * While the private mode is on, the row carries `contentUrl` and the URL of
 * the object is dropped. While it is off, the row carries the legacy
 * `filePath` and no `contentUrl`, so the client renders the path it rendered
 * before the station.
 */
export function serializeAttachmentRow(
  row: AttachmentFileRow,
  privateMode: boolean
): Record<string, unknown> {
  // The private copy of the object is a key of the storage of the server
  // (review round 3, finding 1): it is never answered, in either mode.
  const { fileUrl, privateFileUrl: _privateFileUrl, ...rest } = row
  if (!privateMode) {
    // The rollback (review round 2, finding 2). A row the copy script copied
    // still carries the ORIGINAL url in `fileUrl`, so the client renders what
    // it rendered before the station. A row that was BORN private has no
    // public original: `/storage/private/...` is not a URL the CDN serves, so
    // it is never answered as a link — the row is read through the protected
    // route instead.
    if (isPrivateStoredUrl(fileUrl)) {
      return { ...rest, contentUrl: attachmentContentUrl(row.id) }
    }
    return { ...rest, filePath: fileUrl }
  }
  return { ...rest, contentUrl: attachmentContentUrl(row.id) }
}

/**
 * The row without a thumbnail whose object lives under `private/`.
 *
 * A thumbnail is an object of the same class as the file: a private one is a
 * key of the storage of the server and leaves through no answer. Every other
 * field of the row is kept.
 */
function withoutPrivateThumbnail(row: Record<string, unknown>): Record<string, unknown> {
  if (!isPrivateStoredUrl(row.thumbnailUrl as string | null | undefined)) return row
  const { thumbnailUrl: _thumbnailUrl, ...rest } = row
  return rest
}

/**
 * The answer of the file manager for one row.
 *
 * The rows of a branch document are attachments: they are serialized like
 * every attachment, and their thumbnail is an object of the same class, so it
 * is dropped as well. The rows of the file manager itself and of the master
 * data keep their fields: they are company-only screens and tenant-wide data
 * the station leaves public on purpose (R-A6, OD-A5).
 *
 * Station 1.9c.v: a row that is NOT tied to a branch document but whose
 * object lives under `private/` is the exception. Its raw `fileUrl` is a key
 * of the storage of the server — the CDN does not serve that prefix and the
 * path is never answered — so the row is served through the route that
 * streams the object, in both modes.
 */
export function serializeFileManagerRow(
  row: AttachmentFileRow,
  privateMode: boolean
): Record<string, unknown> {
  const isBranchRow = isBranchParentedAttachmentType(row.attachedToType as string | null)
  // The private copy of the object is a key of the storage of the server
  // (review round 3, finding 1): it leaves through no answer of the file
  // manager, in either mode and whatever the type of the row.
  const { privateFileUrl: _privateFileUrl, ...safeRow } = row

  // Station 1.9c.v: a row whose object lives under `private/` is answered
  // through the protected route and never as a raw `/storage/private/...`
  // path, whatever its type and whatever the mode. A row born private has no
  // public original to fall back to (review round 2, finding 2), and the
  // switch of the rollout is the rollback of the branch documents: it says
  // nothing about a row that is not tied to one. Its thumbnail is an object
  // of the same class, so it is dropped as well.
  if (isPrivateStoredUrl(safeRow.fileUrl)) {
    const { fileUrl: _fileUrl, thumbnailUrl: _thumbnailUrl, ...rest } = safeRow
    return { ...rest, contentUrl: attachmentContentUrl(row.id) }
  }

  if (!privateMode) {
    // The rollback: the rows of the file manager itself and of the master
    // data keep their fields.
    return withoutPrivateThumbnail(safeRow)
  }
  if (!isBranchRow) return withoutPrivateThumbnail(safeRow)
  const { fileUrl: _fileUrl, thumbnailUrl: _thumbnailUrl, ...rest } = safeRow
  return { ...rest, contentUrl: attachmentContentUrl(row.id) }
}

/** A version of a file, as the versions route reads it. */
export interface FileVersionRow extends Record<string, unknown> {
  fileUrl: string
}

/**
 * The answer of the versions route for one version (review round 2, finding 4).
 *
 * The stored url of a version is the url of an object. For an attachment of a
 * branch document — and for a row whose object lives under `private/` — that
 * url is never answered: the versions route is a screen of the file manager,
 * and a branch attachment leaves the server only through the route that
 * streams the object (R-A1). There is no streaming route for a version, so the
 * field is dropped.
 *
 * Station 1.9c.v (review round 1, finding 3): the state of the CURRENT row
 * says nothing about an archived version. A file that was private when a
 * version was archived, and that is public today, keeps an archived version
 * under `private/` — so the stored url of the version decides on its own,
 * whatever the caller passes as `guarded`. A raw private key never leaves the
 * server.
 */
export function serializeFileVersionRow(
  version: FileVersionRow,
  guarded: boolean
): Record<string, unknown> {
  const hideStoredUrl = guarded || isPrivateStoredUrl(version.fileUrl)
  if (!hideStoredUrl) return { ...version }
  const { fileUrl: _fileUrl, ...rest } = version
  return rest
}

/** A photo of an inspection, as the routes read it. */
export interface InspectionPhotoRow extends Record<string, unknown> {
  id: string
  fileId?: string | null
  photoUrl?: string | null
}

/**
 * The answer of a route for one photo of an inspection.
 *
 * While the private mode is on, the row carries `contentUrl` and the URL of
 * the object is not answered. A photo written before the unified `files`
 * table has no `fileId`: the route streams it from `inspection_photos` by the
 * id of the photo, so it is served behind the session and the branch check
 * instead of a CDN URL.
 */
export function serializeInspectionPhoto(
  photo: InspectionPhotoRow,
  privateMode: boolean
): Record<string, unknown> {
  // The private copy of the object is a key of the storage of the server
  // (review round 3, finding 1): it is never answered, in either mode.
  const { photoUrl, privatePhotoUrl: _privatePhotoUrl, ...rest } = photo
  if (!privateMode) {
    // The rollback: a photo whose object lives under `private/` has no public
    // original to fall back to, so it is answered through the protected route
    // (review round 2, finding 2).
    if (isPrivateStoredUrl(photoUrl)) {
      const id = photo.fileId ?? photo.id
      return { ...rest, contentUrl: id ? attachmentContentUrl(id) : null }
    }
    return { ...rest, photoUrl: photoUrl ?? null }
  }

  const id = photo.fileId ?? photo.id
  return { ...rest, contentUrl: id ? attachmentContentUrl(id) : null }
}

/** The photos of a value that carries a `photos` list. */
function serializePhotoList(value: unknown, privateMode: boolean): unknown {
  if (!Array.isArray(value)) return value
  return value.map((photo) =>
    isRecord(photo) && typeof photo.id === 'string'
      ? serializeInspectionPhoto(photo as InspectionPhotoRow, privateMode)
      : photo
  )
}

/** The answer of a route that answers the photos of an inspection. */
export function serializeInspectionPhotos(list: unknown, privateMode: boolean): unknown {
  return serializePhotoList(list, privateMode)
}

/**
 * The answer of every route of an inspection.
 *
 * The photos of an inspection are nested in three places: the inspection
 * itself, its damage marks and its responses. All three are serialized here,
 * so no answer of the family can hand out the URL of an object.
 */
export function serializeInspectionAnswer(inspection: unknown, privateMode: boolean): unknown {
  if (!isRecord(inspection)) return inspection

  const out: Record<string, unknown> = { ...inspection }
  if ('photos' in out) out.photos = serializePhotoList(out.photos, privateMode)

  for (const key of ['damageMarks', 'responses']) {
    const children = out[key]
    if (!Array.isArray(children)) continue
    out[key] = children.map((child) => {
      if (!isRecord(child) || !('photos' in child)) return child
      return { ...child, photos: serializePhotoList(child.photos, privateMode) }
    })
  }

  return out
}

/** The answer of a route that answers a list of inspections. */
export function serializeInspectionList(list: unknown, privateMode: boolean): unknown {
  if (!Array.isArray(list)) return list
  return list.map((inspection) => serializeInspectionAnswer(inspection, privateMode))
}
