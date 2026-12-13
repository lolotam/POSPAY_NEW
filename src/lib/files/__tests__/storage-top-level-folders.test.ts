/**
 * The top-level folders of the bucket.
 *
 * Every writer of the bucket writes under one of these folders, and a company
 * may never take the name of one of them as its business code: the listing of
 * the folder of a company whose code is the name of a folder reads the folder
 * of every company.
 *
 * The list lives in one place, and the list of the reserved business codes is
 * built from it, so a new folder of the bucket is reserved the day it is added.
 */

import { STORAGE_TOP_LEVEL_FOLDERS } from '@/lib/files/storage-folders'
import { RESERVED_SLUGS } from '@/lib/utils/reserved-slugs'

/** Every folder the writers of the bucket use, and the ones it reserves. */
const EXPECTED_FOLDERS = [
  'private',
  'thumbnails',
  'logos',
  'items',
  'avatars',
  'public',
  'staff-documents',
]

describe('the top-level folders of the bucket', () => {
  it('names every folder of the bucket', () => {
    expect([...STORAGE_TOP_LEVEL_FOLDERS].sort()).toEqual([...EXPECTED_FOLDERS].sort())
  })

  it('is reserved as a business code, every folder of it', () => {
    for (const folder of STORAGE_TOP_LEVEL_FOLDERS) {
      expect(RESERVED_SLUGS.has(folder)).toBe(true)
    }
  })

  it('names no folder twice', () => {
    expect(new Set(STORAGE_TOP_LEVEL_FOLDERS).size).toBe(STORAGE_TOP_LEVEL_FOLDERS.length)
  })
})
