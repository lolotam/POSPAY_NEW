/**
 * The top-level folders of the bucket.
 *
 * Every writer of the bucket writes under one of these folders:
 *
 * - `{slug}/` — the public objects of a company;
 * - `private/{slug}/` and `private/thumbnails/{slug}/` — the private ones;
 * - `thumbnails/{slug}/` — the public thumbnails;
 * - `logos/{tenantId}.{ext}` — the logo of a company;
 * - `items/{tenantId}/{itemId}.{ext}` — the image of an item;
 * - `avatars/{accountId}/{hash}.{ext}` — the avatar of an account.
 *
 * The name of a folder is never the business code of a company: the files of a
 * company are listed under its business code, so a company whose code is the
 * name of a folder lists the folder of every company, and the deletion of its
 * own files removes the objects of all of them. The folders are therefore
 * reserved business codes (see `RESERVED_SLUGS`, which is built from this
 * list).
 *
 * `public` and `staff-documents` are reserved although no writer writes
 * under them today: the writer of the future finds the name already reserved.
 */
export const STORAGE_TOP_LEVEL_FOLDERS = [
  'private',
  'thumbnails',
  'logos',
  'items',
  'avatars',
  'public',
  'staff-documents',
] as const

export type StorageTopLevelFolder = (typeof STORAGE_TOP_LEVEL_FOLDERS)[number]

/** True when the name is the name of a top-level folder of the bucket. */
export function isStorageTopLevelFolder(name: string): boolean {
  return (STORAGE_TOP_LEVEL_FOLDERS as readonly string[]).includes(name)
}
