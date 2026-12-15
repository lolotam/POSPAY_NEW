/**
 * The canonical form of a URL a request body carries.
 *
 * A writer that takes a URL from a body (the image of an item, the image of a
 * diagram view, the file of a vehicle document, the logo of the setup) stores
 * an address of an object of the bucket. The rules of this module decide which
 * addresses that is, and what the row stores:
 *
 *   - the address has to be on the storage of THIS deployment: the public base
 *     of the bucket (the host `uploadToR2` answers and `keyFromUrl` reads), or
 *     a path of the application itself. An address on another host is refused,
 *     whatever its path is: the same path on another host is another address,
 *     and a row that stored it would point at a server this company does not
 *     own.
 *   - the key is read by the ONE function every reader of a stored value uses
 *     (`storageKeyOf`, which asks the resolver of the bucket first): a legacy
 *     `/uploads/` path and the path of a public base that carries a path are
 *     part of the address, never of the key. A writer that computed its own
 *     key would store an address the release scan reads as another object.
 *   - the query string and the fragment are dropped, and the row stores the
 *     canonical URL, so the value the reference scan reads and the value a
 *     later request sends are the same.
 *   - a private object is named by its own path form
 *     (`/storage/private/...`). A public address never names a private
 *     object: the private bucket has no public access at all.
 *   - a path that carries a dot segment (`.`, `..`, in their percent-encoded
 *     forms too) is not an address: the key keeps the segment and the client
 *     that fetches the address removes it, so the row would name one object
 *     and point at another. Such a value is refused, never normalised.
 */

import { cdnUrl, isPrivateKey, isR2PublicUrlConfigured, publicBaseUrl, withoutUrlSuffix } from './r2'
import { storageKeyOf } from './storage-lifecycle'

/** The canonical key and URL of a value a request body carried. */
export interface CanonicalStorageUrl {
  /** The key of the object, as the bucket knows it. */
  key: string
  /** The URL a row stores. */
  url: string
}

/**
 * True when a path of the value carries a dot segment.
 *
 * The parser of a URL and the client that fetches an address remove `.` and
 * `..` from a path, while the key of the bucket keeps them: such an address
 * names one object and resolves to another, so it is refused instead of being
 * normalised. A segment is read in every form it can be written in: `.`, `..`,
 * the percent-encoded forms of the dot (`%2e`, `%2E`, mixed) and a slash that
 * is encoded (`%2f`).
 */
function hasDotSegment(value: string): boolean {
  return value.split(/\/|%2f/i).some((segment) => {
    const dots = segment.replace(/%2e/gi, '.')
    return dots === '.' || dots === '..'
  })
}

/**
 * True when a value carries a backslash, in its percent-encoded forms too.
 *
 * The canonical key of the bucket reads a backslash as a slash
 * (`normalizeObjectKey`), so a value that carries one names one object for
 * the key and another for the address the client fetches. It is refused like
 * a dot segment, never normalised.
 */
function hasBackslash(value: string): boolean {
  return /\\|%5c/i.test(value)
}

/**
 * The canonical key and URL of a value a request body carried, or null when
 * the value is not an address of the storage of this deployment.
 *
 * @param value - The value of the request body
 */
export function canonicalStorageUrlOf(value: string | null | undefined): CanonicalStorageUrl | null {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return null
  const bare = withoutUrlSuffix(trimmed)
  if (hasBackslash(bare) || hasDotSegment(bare)) return null

  if (/^https?:\/\//i.test(bare)) {
    let parsed: URL
    try {
      parsed = new URL(bare)
    } catch {
      return null
    }
    const base = publicBaseUrl()
    if (!base) return null
    let baseUrl: URL
    try {
      baseUrl = new URL(base)
    } catch {
      return null
    }
    // The origin decides, after parsing: the host is read without its case
    // and the default port of the scheme is not part of it. A path of this
    // deployment on another origin is another address, so it is refused
    // before anything else is read.
    if (parsed.origin !== baseUrl.origin) return null

    const key = storageKeyOf(bare)
    // A public address never names a private object.
    if (!key || isPrivateKey(key)) return null
    return { key, url: cdnUrl(key) }
  }

  // The explicit form of a private object.
  if (bare.startsWith('/storage/private/')) {
    const key = storageKeyOf(bare)
    const rest = key?.slice('private/'.length)
    if (!key || !rest) return null
    return { key, url: '/storage/private/' + rest }
  }

  // A path of the application itself: the object of the public bucket.
  if (bare.startsWith('/')) {
    const key = storageKeyOf(bare)
    if (!key || isPrivateKey(key)) return null
    return { key, url: isR2PublicUrlConfigured() ? cdnUrl(key) : '/' + key }
  }

  // A bare key, a scheme the bucket does not serve: not an address.
  return null
}
