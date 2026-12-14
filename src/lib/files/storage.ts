import crypto from 'crypto'
import { uploadToR2, deleteFromR2, existsInR2, keyFromUrl, listByPrefix, deleteManyFromR2 } from './r2'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'
import { isReservedKeySpace, isStaffDocumentKey, STATION_FOLDER } from './reserved-key-spaces'

export { STORAGE_TOP_LEVEL_FOLDERS } from './storage-folders'

const MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB default

interface ValidateOptions {
  maxSize?: number
}

interface StoreOptions {
  tenantSlug: string
  isPrivate?: boolean
}

interface StoreResult {
  fileUrl: string
  contentHash: string
  fileSize: number
}

export function computeFileHash(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

/**
 * Check the size of an uploaded file.
 *
 * The type of a file is decided by its content, never by the file name or the MIME type the
 * client sent: that is the job of `checkUploadedFileType` in `@/lib/uploads/file-signature`.
 * A route that accepts an upload therefore only takes the size check from here.
 */
export function validateFile(
  file: { size: number },
  options?: ValidateOptions
): { valid: boolean; error?: string } {
  const maxSize = options?.maxSize ?? MAX_FILE_SIZE

  if (file.size > maxSize) {
    const maxMB = Math.round(maxSize / 1024 / 1024)
    return { valid: false, error: `File too large. Maximum size is ${maxMB}MB` }
  }

  return { valid: true }
}

export async function storeFile(
  buffer: Buffer,
  originalName: string,
  options: StoreOptions
): Promise<StoreResult> {
  const { tenantSlug, isPrivate = false } = options

  const contentHash = computeFileHash(buffer)
  const ext = originalName.split('.').pop()?.toLowerCase() || 'bin'
  const hashPrefix = contentHash.substring(0, 2)
  const timestamp = Date.now()
  // Spec 007, review round 1, finding R1-10: the key of a new write is
  // unique. The hash and the millisecond are not enough: two concurrent
  // uploads of the same bytes would write the same key, and the rollback of
  // one of them would remove the object of the other. The random component
  // makes every write of the same bytes its own object.
  const unique = crypto.randomBytes(6).toString('hex')
  const fileName = `${contentHash.substring(0, 12)}-${timestamp}-${unique}.${ext}`

  // Detect MIME type from extension
  const mimeTypes: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain',
    doc: 'application/msword', xls: 'application/vnd.ms-excel',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    svg: 'image/svg+xml',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo',
    webm: 'video/webm', ogg: 'video/ogg',
    zip: 'application/zip', rar: 'application/x-rar-compressed',
    '7z': 'application/x-7z-compressed',
  }
  const contentType = mimeTypes[ext] || 'application/octet-stream'

  let r2Key: string
  let fileUrl: string

  if (isPrivate) {
    r2Key = `private/${tenantSlug}/${hashPrefix}/${fileName}`
    // Private files store the R2 key path (not CDN URL) — served via download API
    fileUrl = `/storage/private/${tenantSlug}/${hashPrefix}/${fileName}`
  } else {
    r2Key = `${tenantSlug}/${hashPrefix}/${fileName}`
    // Public files get a CDN URL
    fileUrl = await uploadToR2(r2Key, buffer, contentType)
    return { fileUrl, contentHash, fileSize: buffer.length }
  }

  await uploadToR2(r2Key, buffer, contentType)

  return {
    fileUrl,
    contentHash,
    fileSize: buffer.length,
  }
}

/**
 * The company whose object a key of the bucket names.
 *
 * The bucket holds the objects of every company, and the key carries the
 * name of the company that wrote the object: `{slug}/`, `private/{slug}/`,
 * `thumbnails/{slug}/`, `private/thumbnails/{slug}/`, `logos/{tenantId}`
 * and `items/{tenantId}/`.
 */
export type StorageKeyOwner =
  | { kind: 'tenant-slug'; slug: string }
  | { kind: 'tenant-id'; tenantId: string }

/**
 * The prefixes of the bucket that belong to the platform, not to a company.
 *
 * An avatar of an account lives under `avatars/{accountId}/`. An account is
 * not a company: no company owns that object, and no company may remove it.
 *
 * Spec 007, review round 3 (CX-R2-01): the fallback below reads the first
 * segment of a key as the slug of a company. Without this list, the key of an
 * account avatar was read as the object of the company whose slug happens to
 * be `avatars` — and `avatars` is a slug a company may take, because the
 * reserved list of the slugs does not name it. The object of another company
 * was then removed by the request of that company.
 *
 * Every prefix of the bucket that is written outside the writers of a company
 * has to be listed here. The writers of a company write under the slug of the
 * company (`{slug}/`, `private/{slug}/`, `thumbnails/{slug}/`,
 * `private/thumbnails/{slug}/`) or under its identifier (`logos/{tenantId}`,
 * `items/{tenantId}/`); the only other writer is the account avatar route.
 */
export const PLATFORM_STORAGE_PREFIXES: ReadonlySet<string> = new Set(['avatars'])

/**
 * A uuid, in the form the database writes.
 */
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The owner of the object of a key, or null when the key names no company.
 *
 * @param key - The key of the object, as the bucket knows it
 */
export function storageKeyOwner(key: string): StorageKeyOwner | null {
  const value = String(key ?? '').replace(/^\/+/, '')
  if (!value) return null

  const segmentAfter = (prefix: string): string =>
    value.slice(prefix.length).split('/')[0] ?? ''

  if (value.startsWith('private/thumbnails/')) {
    const slug = segmentAfter('private/thumbnails/')
    return slug ? { kind: 'tenant-slug', slug } : null
  }
  // Station 4.13, T086: the reserved namespace of the staff file carries the
  // identifier of the company in the key, and it is read BEFORE the generic
  // private branch: the generic branch would read 'staff-documents' as the
  // slug of a company, and no company owns that slug.
  //
  // Station 4.13, P2-10: the namespace is read by its SHAPE and not by its
  // prefix. A key of the staff file names the company by its uuid:
  // 'private/staff-documents/{tenantId}/{documentId}.{ext}'. A key under the
  // same prefix that does not have that shape is a private key of the
  // company whose business code is 'staff-documents' (a company that exists
  // before the station), and it belongs to that company.
  if (value.startsWith('private/staff-documents/')) {
    const segment = segmentAfter('private/staff-documents/')
    // The folder of the staff file carries the IDENTIFIER of the company: a
    // key under the folder of a company belongs to that company.
    if (UUID_SEGMENT.test(segment)) {
      return { kind: 'tenant-id', tenantId: segment }
    }
    // A company whose business code is the name of the folder (a company that
    // exists before the station) keeps its own private files under it: those
    // keys are the private keys of that company.
    return { kind: 'tenant-slug', slug: STATION_FOLDER }
  }
  if (value.startsWith('private/')) {
    const slug = segmentAfter('private/')
    return slug ? { kind: 'tenant-slug', slug } : null
  }
  if (value.startsWith('thumbnails/')) {
    const slug = segmentAfter('thumbnails/')
    return slug ? { kind: 'tenant-slug', slug } : null
  }
  if (value.startsWith('logos/')) {
    const tenantId = segmentAfter('logos/').split('.')[0] ?? ''
    return tenantId ? { kind: 'tenant-id', tenantId } : null
  }
  if (value.startsWith('items/')) {
    const tenantId = segmentAfter('items/')
    return tenantId ? { kind: 'tenant-id', tenantId } : null
  }

  const slug = value.split('/')[0] ?? ''
  if (!slug) return null
  // Spec 007, review round 3 (CX-R2-01): a prefix of the platform names no
  // company. The key of an account avatar is never the object of a company
  // whose slug reads like that prefix.
  if (PLATFORM_STORAGE_PREFIXES.has(slug)) return null
  return { kind: 'tenant-slug', slug }
}

/**
 * True when the key names an object of this company.
 *
 * A key that names no company at all is not owned by anybody: the answer is
 * false, and the object stays in the bucket. The same is true for the key of
 * another company: the bucket is shared, and an object of another company is
 * never removed by this request.
 *
 * @param key - The key of the object, as the bucket knows it
 * @param tenantSlug - The slug of the company of the request
 * @param tenantId - The identifier of the company of the request, when it is known
 */
export function storageKeyBelongsToTenant(
  key: string,
  tenantSlug: string,
  tenantId?: string,
): boolean {
  const owner = storageKeyOwner(key)
  if (!owner) return false
  if (owner.kind === 'tenant-slug') {
    return tenantSlug.length > 0 && owner.slug === tenantSlug
  }
  return tenantId !== undefined && tenantId.length > 0 && owner.tenantId === tenantId
}

/**
 * Removes the object of a url from the bucket.
 *
 * Spec 007, review round 2 (CX-R2-01): the bucket holds the objects of every
 * company, and the key of an object names the company that wrote it. The
 * ownership of the key is confirmed BEFORE the object is removed: an object
 * of another company, and an object whose owner is not confirmed, stay in
 * the bucket.
 */
export async function deleteStoredFile(
  fileUrl: string,
  tenantSlug: string,
  thumbnailUrl?: string | null,
  tenantId?: string,
  options?: { allowReservedKeySpace?: boolean },
): Promise<boolean> {
  const key = keyFromUrl(fileUrl)
  if (!key) return false
  // Station 4.13, P3-6: the objects of a reserved key space belong to the
  // station, and the station removes them alone, under the lock of the key
  // and after the check of the references. A general path of the platform
  // never removes them, whatever the company of the request is.
  if (isReservedKeySpace(key) && !options?.allowReservedKeySpace) return false
  if (!storageKeyBelongsToTenant(key, tenantSlug, tenantId)) return false
  const result = await deleteFromR2(key)

  // Also delete thumbnail if it exists
  if (thumbnailUrl) {
    const thumbKey = keyFromUrl(thumbnailUrl)
    if (thumbKey && storageKeyBelongsToTenant(thumbKey, tenantSlug, tenantId)) {
      await deleteFromR2(thumbKey).catch(() => {})
    }
  }

  return result
}

export async function fileExists(fileUrl: string): Promise<boolean> {
  const key = keyFromUrl(fileUrl)
  if (!key) return false
  return existsInR2(key)
}

/**
 * The folders of the bucket that carry the files of a company under its
 * business code.
 *
 * They are the folders that are NOT read when the business code is reserved:
 * the business code is the name of a folder of the platform in that case, and
 * the listing would read the files of every company.
 */
export const SLUG_KEYED_PREFIXES = [
  '{business-code}/',
  'private/{business-code}/',
  'thumbnails/{business-code}/',
  'private/thumbnails/{business-code}/',
] as const

/**
 * The keys of the bucket that the company wrote.
 *
 * The listing of the files of a company is made under its business code
 * (`{slug}/`, `private/{slug}/`, `thumbnails/{slug}/`,
 * `private/thumbnails/{slug}/`) and under its identifier (`logos/{tenantId}`,
 * `items/{tenantId}/`).
 *
 * The business code is the name of the folder of the company in the bucket, so
 * a business code that is the name of a top-level folder of the bucket
 * (`private`, `thumbnails`, `logos`, `items`, `avatars`) would list the
 * folder of every company. Such a business code is never read: only the
 * objects of the identifier of the company are listed, and the operators are
 * told that the rest is left to them.
 *
 * Only the objects the company wrote are returned. A key that names another
 * company, or no company at all, is dropped.
 *
 * The listing is made while the company still holds its business code: the
 * code is freed when the company is deleted, and a company that takes the code
 * in that window writes its files under keys this listing never returns.
 *
 * @param tenantSlug - The business code of the company
 * @param tenantId - The identifier of the company, when it is known
 */
export async function collectTenantFileKeys(tenantSlug: string, tenantId?: string): Promise<string[]> {
  const slug = tenantSlug ?? ''
  const reserved = slug.length === 0 || isReservedSlug(slug)

  const listedKeys: string[] = []

  if (!reserved) {
    // Public files: {tenantSlug}/...
    for (const key of await listByPrefix(`${slug}/`)) listedKeys.push(key)
    // Private files: private/{tenantSlug}/...
    for (const key of await listByPrefix(`private/${slug}/`)) listedKeys.push(key)
    // Thumbnails (public): thumbnails/{tenantSlug}/...
    for (const key of await listByPrefix(`thumbnails/${slug}/`)) listedKeys.push(key)
    // Thumbnails (private): private/thumbnails/{tenantSlug}/...
    for (const key of await listByPrefix(`private/thumbnails/${slug}/`)) listedKeys.push(key)
  }

  // Logo files: logos/{tenantId}.* (stored under a different prefix)
  if (tenantId) {
    for (const key of await listByPrefix(`logos/${tenantId}`)) listedKeys.push(key)
    // Item images: items/{tenantId}/{itemId}.{ext} (stored by tenantId, not slug)
    for (const key of await listByPrefix(`items/${tenantId}/`)) listedKeys.push(key)
    // Station 4.13: the objects of the staff file of the company live under
    // the IDENTIFIER of the company, never under a business code:
    // 'private/staff-documents/{tenantId}/'. The prefix carries the exact
    // identifier of the company, so the objects of another company are never
    // listed, and the ownership of every key is checked below.
    for (const key of await listByPrefix(`private/staff-documents/${tenantId}/`)) {
      listedKeys.push(key)
    }
  }

  if (reserved) {
    // The folders of the business code were not read: the business code is the
    // name of a folder of the platform, and the files of every company live
    // under it. The objects of the identifier of the company are removed; the
    // rest is left to the cleanup of the bucket. This event tells the
    // operators what is left. It holds no key: a key is a path in the bucket.
    console.warn(
      '[collectTenantFileKeys] r2_cleanup_incomplete',
      JSON.stringify({
        event: 'r2_cleanup_incomplete',
        reason: 'reserved_business_code',
        tenantId: tenantId ?? null,
        businessCode: slug,
        skippedPrefixes: SLUG_KEYED_PREFIXES,
      }),
    )
  }

  // Only the objects the company wrote are removed. A key that names another
  // company, or no company at all, is dropped. Only the number of the dropped
  // keys is logged: a key is a path in the bucket, and it is not written to
  // the log.
  const ownKeys = listedKeys.filter(key => storageKeyBelongsToTenant(key, slug, tenantId))
  const dropped = listedKeys.length - ownKeys.length
  if (dropped > 0) {
    console.warn(`[collectTenantFileKeys] dropped ${dropped} key(s) of the bucket that belong to another company`)
  }

  return ownKeys
}

/**
 * The keys of the objects of the staff file of a company (station 4.13).
 *
 * The objects of the staff file live under the IDENTIFIER of the company:
 * 'private/staff-documents/{tenantId}/'. The listing is narrow on purpose: it
 * returns the objects of the staff file of THIS company and nothing else. A
 * caller that removes them never touches an object of another company, and
 * never touches an object of the same company that does not belong to the
 * staff file (the logo of the company, its public files, its images).
 *
 * The ownership of every key is confirmed before it is returned: the prefix
 * carries the identifier of the company, and a key that names another company
 * is dropped.
 *
 * @param tenantId - The identifier of the company
 */
export async function collectStaffDocumentKeys(tenantId: string): Promise<string[]> {
  const id = tenantId ?? ''
  if (!id) return []

  const listedKeys = await listByPrefix(`private/staff-documents/${id}/`)

  // Only the objects of the staff file of THIS company are returned. Only the
  // number of the dropped keys is logged: a key is a path in the bucket, and
  // it is not written to the log.
  const ownKeys = listedKeys.filter((key) => storageKeyBelongsToTenant(key, '', id))
  const dropped = listedKeys.length - ownKeys.length
  if (dropped > 0) {
    console.warn(`[collectStaffDocumentKeys] dropped ${dropped} key(s) of the bucket that belong to another company`)
  }

  return ownKeys
}

/**
 * Removes the given keys of the bucket.
 *
 * Exactly the keys it is given are removed: a key that was written after the
 * listing (by a company that took the business code in the meantime) is not
 * one of them, and stays in the bucket.
 *
 * @param keys - The keys of the bucket to remove
 * @returns The number of the removed objects
 */
export async function deleteTenantFileKeys(keys: string[]): Promise<number> {
  if (!keys || keys.length === 0) return 0
  return deleteManyFromR2(keys)
}

/**
 * Delete specific R2 files by their URLs.
 * Resolves each URL to an R2 key, then batch-deletes.
 */
export async function deleteFilesByUrls(urls: string[]): Promise<number> {
  const keys: string[] = []
  for (const url of urls) {
    const key = keyFromUrl(url)
    if (key) keys.push(key)
  }
  if (keys.length === 0) return 0
  return deleteManyFromR2(keys)
}
