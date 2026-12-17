/**
 * The business codes no company may take.
 *
 * A business code is the name of the company in the bucket: the objects of a
 * company live under `{slug}/`, `private/{slug}/` and `thumbnails/{slug}/`.
 * A company whose code is the name of a top-level folder of the bucket reads
 * the folder of every company when it deletes its own files, so the folders of
 * the bucket are reserved business codes.
 */

import { isReservedSlug, RESERVED_SLUGS } from '@/lib/utils/reserved-slugs'

/** The top-level folders of the bucket (see STORAGE_TOP_LEVEL_FOLDERS). */
const BUCKET_FOLDERS = [
  'private',
  'thumbnails',
  'logos',
  'items',
  'avatars',
  'public',
  'staff-documents',
]

describe('the reserved business codes', () => {
  it.each([
    'plan', 'ntfy', 'supabase', 'app2', 'staging', 'app', 'www', 'api', 'admin', 'mail', 'traefik', 'dokploy',
  ])('reserves the infrastructure host %s', slug => {
    expect(isReservedSlug(slug)).toBe(true)
  })

  it('reserves every top-level folder of the bucket', () => {
    for (const folder of BUCKET_FOLDERS) {
      expect(RESERVED_SLUGS.has(folder)).toBe(true)
    }
  })

  it('keeps the names that were reserved before the folders of the bucket', () => {
    for (const name of ['www', 'app', 'api', 'admin', 'pos', 'system', 'cdn']) {
      expect(RESERVED_SLUGS.has(name)).toBe(true)
    }
  })
})
