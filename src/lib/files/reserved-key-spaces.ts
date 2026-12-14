/**
 * The reserved key spaces of the bucket (station 4.13, P1).
 *
 * A reserved key space is NOT a company: the objects of the space belong to
 * the platform, and the paths of the platform that remove objects in bulk
 * never touch them. The objects of the reserved namespace of the staff file
 * are removed one revision at a time, by the path that checks the references
 * of the company under the lock of the key.
 *
 * The prefix of the space is read before the generic private branch: the
 * generic branch would read 'staff-documents' as the slug of a company.
 */

import { keyFromUrl } from './r2'
import { STORAGE_TOP_LEVEL_FOLDERS } from './storage-folders'

/**
 * The folder of the bucket that holds the private objects of a company.
 */
const PRIVATE_FOLDER = 'private'

/**
 * The folder of the bucket that the bucket reserves for the objects of the
 * platform.
 */
export const STATION_FOLDER = 'staff-documents'

/**
 * The prefixes of the bucket that belong to the platform, not to a company.
 *
 * The reserved space is the folder the bucket reserves for the station, under
 * the private folder of the bucket. The two names are read from the list of
 * the top-level folders of the bucket: there is no second list of the names
 * of the folders to keep in step, and a folder that leaves the list of the
 * bucket is reported by the test of the reserved spaces.
 */
export const RESERVED_KEY_SPACE_PREFIXES: readonly string[] = STORAGE_TOP_LEVEL_FOLDERS.filter(
  folder => folder === STATION_FOLDER,
).flatMap(folder =>
  STORAGE_TOP_LEVEL_FOLDERS.filter(inner => inner === PRIVATE_FOLDER).map(inner => `${inner}/${folder}/`),
)

/**
 * True when the key is under a reserved prefix of the bucket, whatever its
 * shape inside the prefix.
 *
 * Station 4.13, P1-2: the classification of a key of the staff file is
 * STRUCTURAL (the exact shape of the key), but the paths that serve the
 * bytes, that copy them and that derive a variant of them refuse the WHOLE
 * prefix: a derived variant of a document (a thumbnail of it) is not a key
 * of the staff file, and it is still the bytes of the staff file.
 *
 * The prefixes are read from the list of the folders of the bucket
 * (STORAGE_TOP_LEVEL_FOLDERS): the name of the reserved space is never
 * written here.
 *
 * @param key - The key of the object, as the bucket knows it
 */
export function isReservedKeySpacePath(key: string | null | undefined): boolean {
  if (!key) return false
  const value = String(key).replace(/^\/+/, '')
  return RESERVED_KEY_SPACE_PREFIXES.some((prefix) => value.startsWith(prefix))
}

/**
 * True when the url names an object that is under a reserved prefix.
 *
 * @param url - The url a row carried
 */
export function isReservedPathUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const key = keyFromUrl(url)
  if (key) return isReservedKeySpacePath(key)
  return isReservedKeySpacePath(url)
}

/**
 * The extensions the staff file stores.
 */
const STAFF_DOCUMENT_EXTENSIONS: readonly string[] = ['pdf', 'jpg', 'png']

/**
 * A uuid, in the form the database writes.
 */
const UUID_SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/**
 * The shape of a key of the staff file:
 * 'private/staff-documents/{tenantId}/{documentId}.{extension}'.
 *
 * Station 4.13, P2-10: the classification is STRUCTURAL, not a prefix. A
 * company whose business code is the name of the folder of the staff file
 * ('staff-documents', a company that exists before the station) keeps its own
 * private files under 'private/staff-documents/{subpath}/'. Those files are
 * the files of that company, and the paths of the platform have to serve them
 * and delete them like the files of any other company.
 *
 * Only the exact shape above belongs to the staff file: both segments are
 * uuids and the extension is one of the extensions the staff file accepts.
 * Every other key under the prefix is a private key of the company whose
 * business code is 'staff-documents'.
 */
const STAFF_DOCUMENT_KEY_PATTERN = new RegExp(
  `^${PRIVATE_FOLDER}/${STATION_FOLDER}/${UUID_SEGMENT}/${UUID_SEGMENT}\\.(?:${STAFF_DOCUMENT_EXTENSIONS.join('|')})$`,
  'i',
)

/**
 * True when the key is a key of the staff file of a company.
 *
 * @param key - The key of the object, as the bucket knows it
 */
export function isStaffDocumentKey(key: string | null | undefined): boolean {
  if (!key) return false
  const value = String(key).replace(/^\/+/, '')
  return STAFF_DOCUMENT_KEY_PATTERN.test(value)
}

/**
 * True when the key belongs to a reserved key space of the platform.
 *
 * Station 4.13, P2-10: the reserved space is the namespace of the staff file,
 * and a key belongs to it only when it has the exact shape of a key of the
 * staff file. A key under the same prefix that does not have that shape is a
 * private key of the company whose business code is the name of the folder.
 *
 * @param key - The key of the object, as the bucket knows it
 */
export function isReservedKeySpace(key: string | null | undefined): boolean {
  return isStaffDocumentKey(key)
}

/**
 * True when the url names an object of a reserved key space.
 *
 * The url of a row of the general files may carry the key in three forms:
 * the bare key, the private locator of the platform and the public url of
 * the CDN. Every form is read here, so no general path of the platform
 * serves an object of the reserved namespace of the staff file.
 *
 * @param url - The url a row carried
 */
export function isReservedUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const key = keyFromUrl(url)
  if (key) return isReservedKeySpace(key)
  return isReservedKeySpace(url)
}
