/**
 * Pure helpers for the tenant shell navigation.
 *
 * The shell compares tenant-relative paths, because the same screen is
 * reachable as `/c/<slug>/items` in local development and as `/items` on a
 * clean tenant subdomain. The full hrefs keep the `/c/<slug>` prefix and
 * their query strings for navigation.
 */

/**
 * The path of a tenant screen without the `/c/<slug>` prefix.
 *
 * `/c/acme/pos` and `/pos` both become `/pos`, so the shell reacts the same
 * way on the prefixed route and on the clean subdomain URL.
 */
export function tenantRelativePath(pathname: string, companySlug: string): string {
  const prefix = `/c/${companySlug}`
  const relative = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname
  if (!relative) return '/'
  return relative.startsWith('/') ? relative : `/${relative}`
}

/** The query string of a location without its leading `?`. */
export function tenantSearch(search: string): string {
  return search.startsWith('?') ? search.slice(1) : search
}

/**
 * The legacy per-row active rule, on tenant-relative paths: a row matches its
 * own path or anything below it.
 *
 * A query string never narrows the match, exactly as in the old sidebar, so
 * several rows can be active at the same time.
 */
export function isSidebarItemActive(item: { href: string }, relativePath: string): boolean {
  const itemPath = item.href.split('?')[0]
  if (!itemPath) return false
  return relativePath === itemPath || relativePath.startsWith(`${itemPath}/`)
}

/**
 * The row the breadcrumb names: an exact path with a matching query first,
 * then the longest matching prefix.
 */
export function pickActiveSidebarItem<T extends { href: string; label: string }>(
  items: readonly T[],
  relativePath: string,
  search: string,
): T | null {
  const candidates = items.filter((item) => isSidebarItemActive(item, relativePath))
  if (candidates.length === 0) return null

  const query = tenantSearch(search)
  const exact = candidates.find((item) => {
    const [path, itemQuery] = item.href.split('?')
    return path === relativePath && itemQuery !== undefined && itemQuery === query
  })
  if (exact) return exact

  return candidates.reduce((best, item) => {
    const bestLength = best.href.split('?')[0].length
    const length = item.href.split('?')[0].length
    return length > bestLength ? item : best
  })
}
