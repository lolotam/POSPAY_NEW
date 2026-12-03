/**
 * One owner of the PosPay product scope (`html[data-theme="pospay"]`).
 *
 * The root layout runs the boot script before the first paint, and
 * `src/components/providers/ProductThemeScope.tsx` re-runs the same decision
 * on every navigation. Both use the functions below, so the preview and the
 * product always agree on when the scope is on.
 */

/**
 * Build-time flag, on by default (owner, 2026-12-03). Only the value `0` turns
 * the product scope off and keeps the legacy chrome and styling; unset or any
 * other value keeps it on for the tenant app and the super admin.
 */
export function isPhase2Enabled(value: string | undefined): boolean {
  return value?.trim() !== '0'
}

export const POSPAY_PHASE2_ENABLED = isPhase2Enabled(process.env.NEXT_PUBLIC_POSPAY_PHASE2)

/**
 * Subdomains that never belong to a tenant. The middleware routes on the same
 * list, so there is one source of truth.
 */
export const RESERVED_SUBDOMAINS: readonly string[] = [
  'www', 'app', 'api', 'admin', 'test', 'staging', 'dev',
  'mail', 'email', 'blog', 'support', 'help', 'status',
  'dashboard', 'account', 'login', 'register', 'billing',
]

/**
 * The domain the deployment serves when `NEXT_PUBLIC_BASE_DOMAIN` is unset.
 *
 * The middleware falls back to the same value, so the boot script and the
 * middleware agree on which hosts belong to a tenant.
 */
export const DEFAULT_BASE_DOMAIN = 'retailsmarterp.com'

/**
 * The domain the deployment serves, resolved the way the middleware resolves
 * it: the configured base domain, or `localhost` when it is unset or already
 * `localhost`. The port is dropped and the host is lowercased, so the value
 * can be compared with `window.location.hostname`.
 */
export function resolveBaseDomain(): string {
  const configured = (process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN)
    .trim()
    .toLowerCase()
  const host = configured.split(':')[0]
  return host === 'localhost' ? 'localhost' : host
}

/** The preview carries the scope even when the flag is off, so it can be reviewed. */
function isPreviewPath(pathname: string): boolean {
  return pathname === '/design-system' || pathname.startsWith('/design-system/')
}

/**
 * A tenant workspace path: `/c/` followed by a non-empty slug.
 *
 * `/c/` on its own names no tenant, so it is not a product path.
 */
function isTenantWorkspacePath(pathname: string): boolean {
  if (!pathname.startsWith('/c/')) return false
  return pathname.slice('/c/'.length).split('/')[0].length > 0
}

/** Tenant workspace and super admin routes. */
function isProductPath(pathname: string): boolean {
  if (isTenantWorkspacePath(pathname)) return true
  return pathname === '/sys-control' || pathname.startsWith('/sys-control/')
}

/**
 * A tenant subdomain: the host ends with the base domain and the label in
 * front of it is a tenant name, not a reserved subdomain.
 */
function isTenantHost(
  host: string,
  baseDomain: string,
  reservedSubdomains: readonly string[]
): boolean {
  const cleanHost = host.split(':')[0].toLowerCase()
  const cleanBase = baseDomain.split(':')[0].toLowerCase()
  if (!cleanBase) return false

  const suffix = `.${cleanBase}`
  if (!cleanHost.endsWith(suffix)) return false

  const label = cleanHost.slice(0, cleanHost.length - suffix.length)
  if (!label) return false

  return !reservedSubdomains.includes(label)
}

/**
 * Decides whether a request belongs to the PosPay product scope.
 *
 * - `/design-system` always does: the preview needs the theme to be reviewable.
 * - `/c/<slug>` and `/sys-control` do when the flag is on.
 * - A tenant subdomain does when the flag is on, whatever the path, so a
 *   cashier can open `tenant.<base-domain>/pos` directly.
 *
 * Segment boundaries decide: `/cars` and `/sys-controller` are not product
 * paths, and `www.<base-domain>` is a reserved subdomain, not a tenant.
 */
export function isPospayThemeRoute(input: {
  host: string
  pathname: string
  enabled: boolean
  baseDomain: string
  reservedSubdomains: readonly string[]
}): boolean {
  const pathname = input.pathname

  if (isPreviewPath(pathname)) return true
  if (!input.enabled) return false
  if (isProductPath(pathname)) return true

  return isTenantHost(input.host, input.baseDomain, input.reservedSubdomains)
}

/**
 * The inline script that runs in `<head>` before the first paint.
 *
 * It applies the stored colour scheme and, when the route belongs to the
 * product scope, the `data-theme` attribute. The decision below is a copy of
 * `isPospayThemeRoute`, so both agree on every route.
 *
 * Neither step may stop the page: a blocked localStorage still has to leave
 * the scope to the client component, which applies it again after hydration.
 */
export function buildThemeBootScript(config: {
  enabled: boolean
  baseDomain: string
  reservedSubdomains: readonly string[]
}): string {
  const bootConfig = JSON.stringify({
    enabled: config.enabled,
    baseDomain: config.baseDomain,
    reservedSubdomains: config.reservedSubdomains,
    // `<` becomes `<`, so a value can never close the surrounding <script> tag.
  }).replace(/</g, '\\u003c')

  return `(function () {
  try {
    var theme = localStorage.getItem('theme') || 'system';
    var isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.add(isDark ? 'dark' : 'light');
  } catch (e) {}

  try {
    var config = ${bootConfig};
    var pathname = window.location.pathname || '/';
    var host = (window.location.hostname || '').split(':')[0].toLowerCase();
    var baseDomain = (config.baseDomain || '').split(':')[0].toLowerCase();
    var scoped = false;

    if (pathname === '/design-system' || pathname.indexOf('/design-system/') === 0) {
      scoped = true;
    } else if (config.enabled) {
      // /c/ needs a non-empty slug, the same rule isProductPath applies.
      if (pathname.indexOf('/c/') === 0 && pathname.slice(3).split('/')[0].length > 0) {
        scoped = true;
      } else if (pathname === '/sys-control' || pathname.indexOf('/sys-control/') === 0) {
        scoped = true;
      } else {
        var suffix = '.' + baseDomain;
        if (baseDomain && host.length > suffix.length && host.slice(-suffix.length) === suffix) {
          var label = host.slice(0, host.length - suffix.length);
          scoped = label.length > 0 && config.reservedSubdomains.indexOf(label) === -1;
        }
      }
    }

    if (scoped) {
      document.documentElement.dataset.theme = 'pospay';
    }
  } catch (e) {}
})();`
}
