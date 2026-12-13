import crypto from 'crypto'
import { uploadToR2, deleteFromR2, existsInR2, keyFromUrl, listByPrefix, deleteManyFromR2 } from './r2'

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
): Promise<boolean> {
  const key = keyFromUrl(fileUrl)
  if (!key) return false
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
 * Delete all R2 objects for a tenant (public + private).
 * Call this BEFORE deleting the tenant's DB records.
 * Optionally pass tenantId to also delete logo files (stored under logos/{tenantId}.*).
 * Returns count of deleted objects.
 */
export async function deleteTenantFiles(tenantSlug: string, tenantId?: string): Promise<number> {
  // Public files: {tenantSlug}/...
  const publicKeys = await listByPrefix(`${tenantSlug}/`)
  // Private files: private/{tenantSlug}/...
  const privateKeys = await listByPrefix(`private/${tenantSlug}/`)
  // Thumbnails (public): thumbnails/{tenantSlug}/...
  const thumbKeys = await listByPrefix(`thumbnails/${tenantSlug}/`)
  // Thumbnails (private): private/thumbnails/{tenantSlug}/...
  const privateThumbKeys = await listByPrefix(`private/thumbnails/${tenantSlug}/`)

  // Logo files: logos/{tenantId}.* (stored under a different prefix)
  let logoKeys: string[] = []
  if (tenantId) {
    logoKeys = await listByPrefix(`logos/${tenantId}`)
  }

  // Item images: items/{tenantId}/{itemId}.{ext} (stored by tenantId, not slug)
  let itemImageKeys: string[] = []
  if (tenantId) {
    itemImageKeys = await listByPrefix(`items/${tenantId}/`)
  }

  const allKeys = [...publicKeys, ...privateKeys, ...thumbKeys, ...privateThumbKeys, ...logoKeys, ...itemImageKeys]
  if (allKeys.length === 0) return 0

  return deleteManyFromR2(allKeys)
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
