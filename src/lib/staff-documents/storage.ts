/**
 * The private storage of the staff file (station 4.13, T028).
 *
 * The documents of a staff file are confidential: they live under a reserved
 * namespace of the private attachments, and they are served through the
 * application.
 *
 * The rules of the namespace (data-model.md section 3):
 *
 *   - the key is built by the server: the company, the revision and the
 *     extension of the row are the segments of it, and nothing else is
 *     accepted;
 *   - the namespace is private whatever the state of the general rollout of
 *     the private attachments is: the switch of the general attachments never
 *     changes the privacy of a staff document;
 *   - the transport never builds a public URL: a staff document is not
 *     delivered by the CDN, and no reusable signed URL is ever handed out;
 *   - the namespace is recognised BEFORE the generic private namespace, so the
 *     generic parsers never read 'staff-documents' as the slug of a company;
 *   - the objects of the namespace are excluded from the deduplication and
 *     from the general deletion of a slug.
 */

/** The prefix of the reserved namespace. */
export const STAFF_DOCUMENT_PREFIX = 'private/staff-documents/'

/** The extension of the internal locator of a private object. */
export const PRIVATE_LOCATOR_PREFIX = '/storage/private/'

import {
  deleteFromR2,
  getFromR2,
  listObjectPage,
  putPrivateObjectToR2,
} from '@/lib/files/r2'
import { isStaffDocumentKey as isReservedStaffDocumentKey } from '@/lib/files/reserved-key-spaces'

/**
 * The key of one revision.
 *
 * @param tenantId - The company of the document
 * @param documentId - The revision of the document
 * @param extension - The canonical extension of the content
 */
export function staffDocumentObjectKey(
  tenantId: string,
  documentId: string,
  extension: string,
): string {
  return `${STAFF_DOCUMENT_PREFIX}${tenantId}/${documentId}.${extension}`
}

/**
 * The internal locator of one revision: the form the shared lifecycle of the
 * storage understands. It never leaves the server.
 *
 * The private path of the platform carries the key of the object WITHOUT its
 * 'private/' segment: the key 'private/salon-a/ab/permit.pdf' is served and
 * removed through '/storage/private/salon-a/ab/permit.pdf'. The reserved
 * namespace of the station follows the same rule, so the object of a
 * revision is removed by the shared helper of the platform.
 */
export function staffDocumentInternalLocator(objectKey: string): string {
  const key = objectKey.startsWith('private/')
    ? objectKey.slice('private/'.length)
    : objectKey
  return `${PRIVATE_LOCATOR_PREFIX}${key}`
}

/**
 * True when the key belongs to the reserved namespace of the station.
 *
 * The check runs BEFORE the generic private namespace is parsed, so a key of
 * the station is never read as a key of a company.
 *
 * Station 4.13, P2-10: the namespace is recognised by its SHAPE and not by
 * its prefix. A company whose business code is 'staff-documents' (a company
 * that exists before the station) keeps its own private files under
 * 'private/staff-documents/{subpath}/', and those files are NOT objects of
 * the staff file: they belong to that company, and the paths of the platform
 * serve and remove them like the files of any other company. The rule lives
 * in the platform module of the reserved key spaces, so the station and the
 * platform read the namespace the same way.
 */
export function isStaffDocumentKey(key: string | null | undefined): boolean {
  return isReservedStaffDocumentKey(key)
}

/**
 * The company that owns a key of the reserved namespace, when the key is
 * well formed.
 *
 * The ownership is read from the key itself: the company of a document that no
 * longer exists can still be verified, which is what the reconciliation needs
 * after the erasure of a company.
 */
export function staffDocumentKeyTenantId(
  key: string | null | undefined,
): string | null {
  if (!isStaffDocumentKey(key)) return null
  const segments = key!.slice(STAFF_DOCUMENT_PREFIX.length).split('/')
  if (segments.length !== 2) return null
  const [tenantId, fileName] = segments
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    return null
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$/i.test(fileName)) {
    return null
  }
  return tenantId.toLowerCase()
}

/**
 * Writes the bytes of one revision under the reserved namespace.
 *
 * The transport returns no URL: the application serves the bytes itself.
 *
 * @param tenantId - The company of the document
 * @param documentId - The revision of the document
 * @param extension - The canonical extension of the content
 * @param bytes - The bytes of the document
 * @param mimeType - The detected content type of the bytes
 * @returns The key of the object that was written
 */
export async function storeStaffDocumentObject(
  tenantId: string,
  documentId: string,
  extension: string,
  bytes: Buffer,
  mimeType: string,
): Promise<string> {
  const key = staffDocumentObjectKey(tenantId, documentId, extension)
  await putPrivateObjectToR2(key, bytes, mimeType)
  return key
}

/**
 * Reads the bytes of one revision.
 *
 * @param objectKey - The key of the object
 * @returns The bytes and the content type of the object, or null when the
 *   object is missing or cannot be read
 */
export async function readStaffDocumentObject(
  objectKey: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!isStaffDocumentKey(objectKey)) return null
  return getFromR2(objectKey)
}

/**
 * Removes the object of one revision.
 *
 * @param objectKey - The key of the object
 * @returns True when the object is gone
 */
export async function removeStaffDocumentObject(objectKey: string): Promise<boolean> {
  if (!isStaffDocumentKey(objectKey)) return false
  return deleteFromR2(objectKey)
}

/**
 * One bounded page of the objects of the reserved namespace.
 */
export interface StaffObjectPage {
  objects: Array<{ key: string; lastModified: Date }>
  nextContinuationToken: string | null
}

/**
 * Reads one bounded page of the objects of the reserved namespace.
 *
 * The page holds at most 500 objects, and the continuation of the provider is
 * returned so the scan can resume where it stopped.
 */
export async function listStaffDocumentObjects(
  continuationToken?: string,
): Promise<StaffObjectPage> {
  return listObjectPage(STAFF_DOCUMENT_PREFIX, 500, continuationToken)
}
