import { STORAGE_TOP_LEVEL_FOLDERS } from '@/lib/files/storage-folders'

/**
 * Reserved slugs that cannot be used as tenant/company business codes.
 * Shared between check-slug, pending-companies, and companies routes.
 * Infrastructure hosts route to other services under the base domain and
 * would receive tenant links, including staff reset tokens.
 *
 * The top-level folders of the bucket are reserved too: the business code of a
 * company is the name of its folder in the bucket, so a company whose code is
 * the name of a folder lists the folder of every company when it deletes its
 * own files. The list of the folders is the list of the bucket itself, so a
 * new folder of the bucket is reserved the day it is added.
 */
export const RESERVED_SLUGS = new Set([
  'www', 'app', 'api', 'admin', 'test', 'staging', 'dev',
  'mail', 'email', 'blog', 'support', 'help', 'status',
  'dashboard', 'account', 'login', 'register', 'billing',
  'pos', 'system', 'auth', 'oauth', 'webhook', 'webhooks',
  'cdn', 'assets', 'static', 'img', 'images', 'docs',
  'plan', 'ntfy', 'supabase', 'app2', 'traefik', 'dokploy',
  ...STORAGE_TOP_LEVEL_FOLDERS,
])

/**
 * True when the business code is reserved and no company may take it.
 *
 * @param slug - The business code, as the request wrote it
 */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.trim().toLowerCase())
}
