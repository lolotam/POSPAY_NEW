/**
 * Which rows still point at an object (station 1.9c.iv, review round 2, finding 7).
 *
 * The de-duplication of the files module shares one object between the rows
 * with the same bytes, so an object may only be deleted when NO row points at
 * it any more. The check has to be made by STORAGE KEY and not by content
 * hash: after the station, the same bytes may live twice — once as a public
 * object and once as the private copy — and a row that shares the hash of
 * another row does not share its object. Counting by hash leaves the object of
 * the deleted row orphaned (and, in the other direction, deletes an object
 * another row still needs).
 *
 * Every stored form of a key is compared: the CDN url, the legacy `/uploads/`
 * path, the `/storage/private/` path and the bare key.
 */

import { keyFromUrl } from './r2'

/** Every stored url form that points at an object key. */
export function storedUrlsOfKey(key: string): string[] {
  const publicBase = (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '')
  const urls = new Set<string>([key, `/uploads/${key}`])
  if (publicBase) urls.add(`${publicBase}/${key}`)
  if (key.startsWith('private/')) {
    urls.add(`/storage/private/${key.slice('private/'.length)}`)
  }
  return [...urls]
}

/** The objects a files row points at: its original and its private copy. */
export function objectUrlsOfRow(row: {
  fileUrl?: string | null
  privateFileUrl?: string | null
}): Array<{ key: string; url: string }> {
  const objects: Array<{ key: string; url: string }> = []
  for (const url of [row.fileUrl, row.privateFileUrl]) {
    if (!url) continue
    const key = keyFromUrl(url)
    if (!key) continue
    if (objects.some((object) => object.key === key)) continue
    objects.push({ key, url })
  }
  return objects
}
