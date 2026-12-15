import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'

const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
})

const BUCKET = process.env.R2_BUCKET_NAME || 'retailsmart-uploads'
const PUBLIC_URL = (process.env.R2_PUBLIC_URL || '').replace(/\/$/, '')

/** The prefix of every confidential object (staff files, private attachments). */
export const PRIVATE_KEY_PREFIX = 'private/'

/**
 * The private bucket is not configured: its name or one of its credentials is
 * missing, or the name is the public bucket. Every read, write, listing or
 * deletion of a private key refuses instead of falling back to the public
 * bucket; the routes answer 503.
 */
export class PrivateStorageUnavailableError extends Error {
  constructor() {
    super(
      'Private file storage is not configured (R2_PRIVATE_BUCKET_NAME, R2_PRIVATE_ACCESS_KEY_ID, R2_PRIVATE_SECRET_ACCESS_KEY)'
    )
    this.name = 'PrivateStorageUnavailableError'
  }
}

interface PrivateStorageConfig {
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

/**
 * The private bucket and its own credentials (a token scoped to that bucket
 * only), read on every call so a deployment that sets them needs no restart
 * of this module. Missing or shared with the public bucket: refused.
 */
function privateStorageConfig(): PrivateStorageConfig {
  const bucket = (process.env.R2_PRIVATE_BUCKET_NAME || '').trim()
  const accessKeyId = (process.env.R2_PRIVATE_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = (process.env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim()
  if (!bucket || !accessKeyId || !secretAccessKey || bucket === BUCKET) {
    throw new PrivateStorageUnavailableError()
  }
  return { bucket, accessKeyId, secretAccessKey }
}

let privateClient: { key: string; client: S3Client } | null = null

function privateS3Client(config: PrivateStorageConfig): S3Client {
  const cacheKey = `${config.accessKeyId}:${config.secretAccessKey}`
  if (!privateClient || privateClient.key !== cacheKey) {
    privateClient = {
      key: cacheKey,
      client: new S3Client({
        region: 'auto',
        endpoint: process.env.R2_ENDPOINT,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      }),
    }
  }
  return privateClient.client
}

/**
 * The canonical form of an object key: backslashes read as slashes, runs of
 * slashes collapsed, no leading slash. A key that differs only in those ways
 * names the same object for the decision of its bucket, so a legacy url such
 * as `/uploads//private/...` can never reach the public bucket.
 */
export function normalizeObjectKey(key: string): string {
  return key.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+/, '')
}

/**
 * True when the key (or listing prefix) belongs to the private bucket: the
 * `private` folder itself or anything under it, in canonical form.
 */
export function isPrivateKey(key: string): boolean {
  const canonical = normalizeObjectKey(key)
  return canonical === PRIVATE_KEY_PREFIX.slice(0, -1) || canonical.startsWith(PRIVATE_KEY_PREFIX)
}

/**
 * Refuses (PrivateStorageUnavailableError) unless the private bucket and its
 * credentials are configured. A caller that is about to drop the rows naming
 * private objects checks this FIRST, so the rows never go while the objects
 * cannot be removed.
 */
export function assertPrivateStorageConfigured(): void {
  privateStorageConfig()
}

/**
 * Refuses (PrivateStorageUnavailableError) when any of the urls names a
 * private object and the private bucket is not configured. A route calls it
 * BEFORE it drops a row or answers from a cache, so a missing configuration is
 * a 503 and never a quiet success.
 */
export function assertPrivateStorageForUrls(urls: Array<string | null | undefined>): void {
  if (urls.some((url) => url && urlNamesPrivateObject(url))) assertPrivateStorageConfigured()
}

function decodedOrSame(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * One segment of a path without the percent-escapes it may carry, or the
 * segment itself when it is not a valid escape sequence. `decodeURI` keeps the
 * escapes of the reserved characters, so an encoded slash (`%2f`) never reads
 * as a separator, and two segments that differ only in the encoding of the
 * same characters are equal.
 */
function decodedPathSegment(segment: string): string {
  try {
    return decodeURI(segment)
  } catch {
    return segment
  }
}

/**
 * True when a stored url or key names a private object, in every form a row
 * may carry: the current CDN form, a legacy `/uploads/` or
 * `/storage/private/` path (encoded or not), an older CDN host (its path is
 * read as the key, only when the url is not on the current CDN base), or a
 * bare key. A false positive only asks for the
 * configuration; a false negative would let a row go while its object stays.
 */
export function urlNamesPrivateObject(url: string): boolean {
  const candidates: string[] = []
  const key = keyFromUrl(url)
  if (key !== null) candidates.push(key, decodedOrSame(key))
  if (key === null && /^https?:\/\//i.test(url)) {
    try {
      const path = new URL(url).pathname
      candidates.push(path, decodedOrSame(path))
    } catch {
      // Not a url the bucket could serve: nothing more to read from it.
    }
  } else if (!url.startsWith('/')) {
    candidates.push(url, decodedOrSame(url))
  }
  return candidates.some((candidate) => isPrivateKey(candidate))
}

/** The client that holds the key: the private one for a private key. */
function clientFor(key: string): S3Client {
  return isPrivateKey(key) ? privateS3Client(privateStorageConfig()) : r2
}

function clientForBucket(bucket: string): S3Client {
  return bucket === BUCKET ? r2 : privateS3Client(privateStorageConfig())
}

/**
 * The bucket of a key. A key under `private/` lives in the private bucket,
 * which has no public access at all, so no public URL can ever reach it.
 */
export function bucketFor(key: string): string {
  return isPrivateKey(key) ? privateStorageConfig().bucket : BUCKET
}

function rethrowIfPrivateUnavailable(error: unknown): void {
  if (error instanceof PrivateStorageUnavailableError) throw error
}

/**
 * Whether stored CDN URLs can be mapped back to R2 keys at all.
 */
export function isR2PublicUrlConfigured(): boolean {
  return PUBLIC_URL.length > 0
}

/**
 * Upload a file to R2 and return its public CDN URL.
 */
export async function uploadToR2(
  key: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  await clientFor(key).send(
    new PutObjectCommand({
      Bucket: bucketFor(key),
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  )
  return cdnUrl(key)
}

/**
 * Delete a file from R2 by its key.
 */
export async function deleteFromR2(key: string): Promise<boolean> {
  try {
    await clientFor(key).send(
      new DeleteObjectCommand({
        Bucket: bucketFor(key),
        Key: key,
      })
    )
    return true
  } catch (error) {
    rethrowIfPrivateUnavailable(error)
    return false
  }
}

/**
 * Get a file from R2 as a buffer.
 */
export async function getFromR2(
  key: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    const response = await clientFor(key).send(
      new GetObjectCommand({
        Bucket: bucketFor(key),
        Key: key,
      })
    )
    if (!response.Body) return null
    const bytes = await response.Body.transformToByteArray()
    return {
      buffer: Buffer.from(bytes),
      contentType: response.ContentType || 'application/octet-stream',
    }
  } catch (error) {
    rethrowIfPrivateUnavailable(error)
    return null
  }
}

/**
 * Check if a file exists in R2.
 */
export async function existsInR2(key: string): Promise<boolean> {
  try {
    await clientFor(key).send(
      new HeadObjectCommand({
        Bucket: bucketFor(key),
        Key: key,
      })
    )
    return true
  } catch (error) {
    rethrowIfPrivateUnavailable(error)
    return false
  }
}

/**
 * List all object keys under a prefix in R2.
 * Handles pagination automatically.
 */
export async function listByPrefix(prefix: string): Promise<string[]> {
  const keys: string[] = []
  let continuationToken: string | undefined

  do {
    const response = await clientFor(prefix).send(
      new ListObjectsV2Command({
        Bucket: bucketFor(prefix),
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      })
    )
    if (response.Contents) {
      for (const obj of response.Contents) {
        if (obj.Key) keys.push(obj.Key)
      }
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined
  } while (continuationToken)

  return keys
}

/**
 * Delete multiple files from R2 in a single batch (up to 1000 per call).
 * Returns count of successfully deleted objects.
 */
export async function deleteManyFromR2(keys: string[]): Promise<number> {
  if (keys.length === 0) return 0

  // A batch goes to one bucket: the keys are grouped by the bucket they live
  // in (a private key refuses here when the private bucket is not set).
  const byBucket = new Map<string, string[]>()
  for (const key of keys) {
    const bucket = bucketFor(key)
    const bucketKeys = byBucket.get(bucket)
    if (bucketKeys) bucketKeys.push(key)
    else byBucket.set(bucket, [key])
  }

  let deleted = 0
  for (const [bucket, bucketKeys] of byBucket) {
    // R2/S3 batch delete supports up to 1000 keys per request
    for (let i = 0; i < bucketKeys.length; i += 1000) {
      const batch = bucketKeys.slice(i, i + 1000)
      try {
        const response = await clientForBucket(bucket).send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: batch.map(key => ({ Key: key })),
              Quiet: true,
            },
          })
        )
        deleted += batch.length - (response.Errors?.length || 0)
      } catch {
        // Fall back to individual deletes
        for (const key of batch) {
          if (await deleteFromR2(key)) deleted++
        }
      }
    }
  }
  return deleted
}


/**
 * Write an object without building a delivery URL.
 *
 * The staff file of a salon is confidential: its objects are written and read
 * through the application, and the transport never answers a public URL. The
 * function returns nothing on purpose: the caller keeps the key it built.
 *
 * @param key - The key of the object
 * @param buffer - The bytes of the object
 * @param contentType - The detected content type of the bytes
 */
export async function putPrivateObjectToR2(
  key: string,
  buffer: Buffer,
  contentType: string
): Promise<void> {
  await clientFor(key).send(
    new PutObjectCommand({
      Bucket: bucketFor(key),
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  )
}

/**
 * One page of the objects under a prefix, with the continuation of the listing.
 *
 * The reconciliation of the station reads the objects of the reserved
 * namespace in bounded pages: it never loads the whole inventory of the
 * bucket in memory, and it knows how old every object is.
 *
 * @param prefix - The prefix of the namespace
 * @param maxKeys - The largest number of objects of the page
 * @param continuationToken - The token of the page to read, if any
 */
export interface ObjectPage {
  objects: Array<{
    key: string
    lastModified: Date
  }>
  nextContinuationToken: string | null
}

export async function listObjectPage(
  prefix: string,
  maxKeys: number = 500,
  continuationToken?: string
): Promise<ObjectPage> {
  const response = await clientFor(prefix).send(
    new ListObjectsV2Command({
      Bucket: bucketFor(prefix),
      Prefix: prefix,
      ContinuationToken: continuationToken,
      MaxKeys: maxKeys,
    })
  )

  const objects: ObjectPage['objects'] = []
  for (const object of response.Contents ?? []) {
    if (!object.Key) continue
    objects.push({
      key: object.Key,
      lastModified: object.LastModified ? new Date(object.LastModified) : new Date(0),
    })
  }

  return {
    objects,
    nextContinuationToken: response.IsTruncated ? response.NextContinuationToken ?? null : null,
  }
}
/**
 * Build the public CDN URL for an R2 key.
 */
export function cdnUrl(key: string): string {
  return `${PUBLIC_URL}/${key}`
}

/**
 * A stored value without its query string and its fragment.
 *
 * The key of an object never carries either of them, so every reader of a
 * stored url resolves the SAME key whether the row carries `?v=2` or not.
 * The case of the value is kept.
 */
export function withoutUrlSuffix(value: string): string {
  const cut = value.search(/[?#]/)
  return cut === -1 ? value : value.slice(0, cut)
}

/** The configured public base of the bucket, without a trailing slash. */
export function publicBaseUrl(): string {
  return PUBLIC_URL
}

/**
 * The key of the object of an address on the public base of the bucket, or
 * null when the address is not on that base.
 *
 * The origin is compared after parsing, so the host is read without its case
 * and the default port of the scheme (`:443` of https, `:80` of http) is not
 * part of it: the same object is named by every form of the same origin. The
 * path of the base is compared with the path of the value in one encoding, so
 * a base that carries characters outside ASCII names the same object whether
 * it is written raw or percent-encoded. The path of the base is removed
 * exactly once, so a key never starts with the path of the base and the
 * address of a key that starts with it keeps one copy of it.
 *
 * @param value - The url a row carried, without its query string
 */
function keyOfPublicBase(value: string): string | null {
  if (!PUBLIC_URL) return null
  let parsed: URL
  let base: URL
  try {
    parsed = new URL(value)
    base = new URL(PUBLIC_URL)
  } catch {
    return null
  }
  if (parsed.origin !== base.origin) return null

  // The path is read on the value itself: the parser removes the dot segments
  // of a path, and a reader of a stored value resolves the key of the value
  // it was given, not of the address the parser would normalise it to.
  const authority = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(value)
  if (!authority) return null
  const path = value.slice(authority[0].length)
  const basePath = base.pathname.replace(/\/+$/, '')
  if (basePath) {
    // The path of the base and the path of the value are compared in ONE
    // encoding, segment by segment: the base may be written raw or
    // percent-encoded, and both name the same object. The segments are
    // compared and not the whole path, so an encoded slash never stands for a
    // separator, and the key is read on the raw segments of the value: the
    // path of the base is removed exactly once.
    const segments = path.split('/')
    const baseSegments = basePath.split('/')
    if (segments.length <= baseSegments.length) return null
    if (baseSegments.some((segment, index) => decodedPathSegment(segments[index]) !== decodedPathSegment(segment))) {
      return null
    }
    return normalizeObjectKey(segments.slice(baseSegments.length).join('/'))
  }
  if (!path.startsWith('/')) return null
  return normalizeObjectKey(path.slice(1))
}

/**
 * Extract the R2 object key from a CDN URL or legacy /uploads/ path.
 * Returns null if the URL doesn't match either format.
 */
export function keyFromUrl(url: string): string | null {
  const value = withoutUrlSuffix(url.trim())

  // CDN URL: https://cdn.retailsmarterp.com/tenantSlug/ab/hash-123.png
  const fromBase = keyOfPublicBase(value)
  if (fromBase !== null) return fromBase

  // Legacy local path: /uploads/tenantSlug/ab/hash-123.png
  if (value.startsWith('/uploads/')) {
    return normalizeObjectKey(value.slice('/uploads/'.length))
  }

  // Legacy private path: /storage/private/tenantSlug/ab/hash-123.png
  if (value.startsWith('/storage/private/')) {
    return 'private/' + normalizeObjectKey(value.slice('/storage/private/'.length))
  }

  return null
}
