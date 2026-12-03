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
 * way on the prefixed route and on the clean subdomain URL. The prefix only
 * matches on a segment boundary, so `/c/acmex/pos` keeps its own path.
 */
export function tenantRelativePath(pathname: string, companySlug: string): string {
  const prefix = `/c/${companySlug}`
  const relative =
    pathname === prefix || pathname.startsWith(`${prefix}/`)
      ? pathname.slice(prefix.length)
      : pathname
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

/** The path of a row, without its query string. */
function rowPath(href: string): string {
  const mark = href.indexOf('?')
  return mark === -1 ? href : href.slice(0, mark)
}

/** The query string of a row, without its leading `?`. */
function rowQuery(href: string): string {
  const mark = href.indexOf('?')
  return mark === -1 ? '' : href.slice(mark + 1)
}

/**
 * How well a row matches the current location.
 *
 * `pathLength` ranks the nested rows, `requiredParams` counts the query
 * parameters the row needs, and `presentParams` counts the ones the URL
 * carries with the same value.
 */
interface RowMatch {
  pathLength: number
  requiredParams: number
  presentParams: number
}

/** The match of a row, or nothing when the row is on another path. */
function matchRow(
  href: string,
  relativePath: string,
  urlParams: URLSearchParams,
): RowMatch | null {
  const path = rowPath(href)
  if (!path) return null
  if (relativePath !== path && !relativePath.startsWith(`${path}/`)) return null

  const required = new URLSearchParams(rowQuery(href))
  let present = 0
  required.forEach((value, key) => {
    if (urlParams.get(key) === value) present += 1
  })

  return { pathLength: path.length, requiredParams: required.size, presentParams: present }
}

/**
 * The ranking of two rows that match the same location.
 *
 * The longer path wins. Among rows with the same path, the row whose query
 * parameters are all in the URL wins, and the row that needs the most of them
 * wins next.
 */
function outranks(candidate: RowMatch, current: RowMatch): boolean {
  if (candidate.pathLength !== current.pathLength) {
    return candidate.pathLength > current.pathLength
  }

  const candidateSatisfied = candidate.presentParams === candidate.requiredParams
  const currentSatisfied = current.presentParams === current.requiredParams
  if (candidateSatisfied !== currentSatisfied) return candidateSatisfied

  return candidate.requiredParams > current.requiredParams
}

/**
 * The one row the shell marks as the current page.
 *
 * The longest matching path wins. Among rows with the same path, the row
 * whose required query parameters are all in the URL wins, and the row that
 * needs the most of them wins next. Extra URL parameters never narrow the
 * match, so one row stays active and the breadcrumb names the same row.
 */
export function findActiveSidebarItem<T extends { href: string }>(
  items: readonly T[],
  relativePath: string,
  search: string,
): T | null {
  const urlParams = new URLSearchParams(tenantSearch(search))
  let active: T | null = null
  let activeMatch: RowMatch | null = null

  for (const item of items) {
    const match = matchRow(item.href, relativePath, urlParams)
    if (!match) continue
    if (!activeMatch || outranks(match, activeMatch)) {
      active = item
      activeMatch = match
    }
  }

  return active
}

/**
 * The row the breadcrumb names, kept for the callers that ask for it by name.
 *
 * It returns the same single row as {@link findActiveSidebarItem}.
 */
export function pickActiveSidebarItem<T extends { href: string; label: string }>(
  items: readonly T[],
  relativePath: string,
  search: string,
): T | null {
  return findActiveSidebarItem(items, relativePath, search)
}
