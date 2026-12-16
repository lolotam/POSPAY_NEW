/**
 * One owner of the PosPay product scope (`html[data-theme="pospay"]`).
 *
 * The root layout runs the boot script before the first paint, and
 * `src/components/providers/ProductThemeScope.tsx` re-runs the same decision
 * on every navigation. Both use the functions below, so the preview and the
 * product always agree on when the scope is on.
 */

import { DEFAULT_LOCALE } from '@/i18n/config'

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
export const DEFAULT_BASE_DOMAIN = 'pospay.systems'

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

/**
 * The hostname a configured landing host names.
 *
 * A value may carry a scheme, a path, a port and capitals in any deployment,
 * so all of them are dropped and the result is lowercased. `null` when the
 * value names no host at all.
 *
 * Both entry points — the function and the boot script — go through this
 * helper, so an explicit override is read the same way on both sides.
 */
export function normalizeLandingHost(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null

  const host = trimmed
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase()

  return host || null
}

/**
 * The landing hostname, resolved from `NEXT_PUBLIC_LANDING_DOMAIN`.
 *
 * `null` when the variable is unset, which leaves every host exactly as it
 * was.
 */
export function resolveLandingHost(): string | null {
  return normalizeLandingHost(process.env.NEXT_PUBLIC_LANDING_DOMAIN)
}

/** Whether a host is the configured landing host, port and case aside. */
function isLandingHost(host: string, landingHost: string | null): boolean {
  if (!landingHost) return false
  return host.split(':')[0].toLowerCase() === landingHost
}

/** The preview carries the scope even when the flag is off, so it can be reviewed. */
function isPreviewPath(pathname: string): boolean {
  return pathname === '/design-system' || pathname.startsWith('/design-system/')
}

/**
 * The landing routes.
 *
 * They carry the scope whatever the Phase 2 flag says, like the preview: the
 * landing site is built with the new tokens, so it has to look the same in
 * every rollout state.
 */
export const LANDING_PATHS: readonly string[] = [
  '/',
  '/features',
  '/pricing',
  '/about',
  '/contact',
  '/privacy',
  '/terms',
  '/retail',
  '/restaurant',
  '/supermarket',
  '/auto-service',
  '/dealership',
  '/salon',
]

/** The prefix of the English half of the landing site. */
const EN_LANDING_PREFIX = '/en'

/** Drops the trailing slash, so `/features/` and `/features` name the same route. */
function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1)
  return pathname
}

/**
 * Whether a path belongs to the landing site.
 *
 * Arabic is the default language, so the landing paths are the plain ones.
 * English adds the `/en` prefix: `/en` is the English home and `/en/features`
 * the English features page. The segment boundary matters, so `/features/x`
 * and `/enx` are not landing paths.
 */
export function isLandingPath(pathname: string): boolean {
  const path = normalizePath(pathname)

  if (path === EN_LANDING_PREFIX) return true

  if (path.startsWith(`${EN_LANDING_PREFIX}/`)) {
    const rest = path.slice(EN_LANDING_PREFIX.length)
    return rest !== '/' && LANDING_PATHS.includes(rest)
  }

  return LANDING_PATHS.includes(path)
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

/** Tenant workspace, account portal and super admin routes. */
function isProductPath(pathname: string): boolean {
  if (isTenantWorkspacePath(pathname)) return true
  // The account portal joined the scope on 2026-12-05 (owner decision)
  if (pathname === '/account' || pathname.startsWith('/account/')) return true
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
 * - A landing path does when the host is not a tenant host, whatever the flag
 *   says: the landing site is built with the PosPay tokens.
 * - `/c/<slug>`, `/account` and `/sys-control` do when the flag is on.
 * - A tenant subdomain does when the flag is on, whatever the path, so a
 *   cashier can open `tenant.<base-domain>/pos` directly.
 *
 * The configured landing host is never a tenant host, even when its label in
 * front of the base domain is not a reserved subdomain: the middleware serves
 * the landing site there, so the landing paths carry the scope whatever the
 * flag says and no other path of that host is scoped.
 *
 * Segment boundaries decide: `/cars`, `/accounts` and `/sys-controller` are not product
 * paths, and `www.<base-domain>` is a reserved subdomain, not a tenant.
 */
export function isPospayThemeRoute(input: {
  host: string
  pathname: string
  enabled: boolean
  baseDomain: string
  reservedSubdomains: readonly string[]
  /** The configured landing host; resolved from the environment by default. */
  landingHost?: string | null
}): boolean {
  const pathname = input.pathname

  if (isPreviewPath(pathname)) return true

  const landingHost =
    input.landingHost === undefined ? resolveLandingHost() : normalizeLandingHost(input.landingHost)
  const tenantHost =
    !isLandingHost(input.host, landingHost) &&
    isTenantHost(input.host, input.baseDomain, input.reservedSubdomains)

  if (isLandingPath(pathname) && !tenantHost) return true
  if (!input.enabled) return false
  if (isProductPath(pathname)) return true

  return tenantHost
}

/**
 * The request header the middleware forwards with the decision for `<html>`:
 * `pospay` when the request belongs to the product scope, empty otherwise. One
 * decision, taken where the host is known, so the layout cannot disagree.
 */
export const THEME_REQUEST_HEADER = 'x-pp-theme'
export const LANDING_LOCALE_HEADER = 'x-pp-landing-locale'

/**
 * The `data-theme` value the server renders on `<html>`.
 *
 * `'pospay'` when the request belongs to the product scope, `undefined` when
 * it does not or when the request carries no path (the boot script and
 * ProductThemeScope then decide in the browser, as before).
 */
export function resolveServerThemeAttribute(input: {
  host: string
  pathname: string
}): 'pospay' | undefined {
  if (!input.pathname) return undefined
  const host = input.host.split(',')[0].trim().split(':')[0]
  return isPospayThemeRoute({
    host,
    pathname: input.pathname,
    enabled: POSPAY_PHASE2_ENABLED,
    baseDomain: resolveBaseDomain(),
    reservedSubdomains: RESERVED_SUBDOMAINS,
  })
    ? 'pospay'
    : undefined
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
  /** The landing routes; the shared list by default. */
  landingPaths?: readonly string[]
  /** The configured landing host; resolved from the environment by default. */
  landingHost?: string | null
}): string {
  const landingHost =
    config.landingHost === undefined ? resolveLandingHost() : normalizeLandingHost(config.landingHost)

  const bootConfig = JSON.stringify({
    enabled: config.enabled,
    baseDomain: config.baseDomain,
    reservedSubdomains: config.reservedSubdomains,
    landingPaths: config.landingPaths ?? LANDING_PATHS,
    landingHost,
    defaultLocale: DEFAULT_LOCALE,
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

    // The copy of isLandingPath: a trailing slash counts as the same route.
    function isLandingPath(path) {
      var normalized = path.length > 1 && path.charAt(path.length - 1) === '/' ? path.slice(0, -1) : path;
      if (normalized === '/en') return true;
      if (normalized.indexOf('/en/') === 0) {
        var rest = normalized.slice(3);
        return rest !== '/' && config.landingPaths.indexOf(rest) !== -1;
      }
      return config.landingPaths.indexOf(normalized) !== -1;
    }

    // The configured landing host is never a tenant, whatever its label.
    var landingHost = (config.landingHost || '').toLowerCase();
    var isLandingHost = landingHost.length > 0 && host === landingHost;

    // A tenant subdomain is the label in front of the base domain that is not reserved.
    var isTenant = false;
    var suffix = '.' + baseDomain;
    if (!isLandingHost && baseDomain && host.length > suffix.length && host.slice(-suffix.length) === suffix) {
      var label = host.slice(0, host.length - suffix.length);
      isTenant = label.length > 0 && config.reservedSubdomains.indexOf(label) === -1;
    }

    if (pathname === '/design-system' || pathname.indexOf('/design-system/') === 0) {
      scoped = true;
    } else if (isLandingPath(pathname) && !isTenant) {
      scoped = true;
    } else if (config.enabled) {
      // /c/ needs a non-empty slug, the same rule isProductPath applies.
      if (pathname.indexOf('/c/') === 0 && pathname.slice(3).split('/')[0].length > 0) {
        scoped = true;
      } else if (pathname === '/sys-control' || pathname.indexOf('/sys-control/') === 0) {
        scoped = true;
      } else if (pathname === '/account' || pathname.indexOf('/account/') === 0) {
        scoped = true;
      } else {
        scoped = isTenant;
      }
    }

    if (scoped) {
      document.documentElement.dataset.theme = 'pospay';
    }

    // The app's language and direction before the first paint. The landing
    // site and the design-system preview set their own; every other page
    // prefers the cookie, then the language resolved by the server.
    var isDesignSystem = pathname === '/design-system' || pathname.indexOf('/design-system/') === 0;
    var isLanding = isLandingHost || (isLandingPath(pathname) && !isTenant);
    if (!isDesignSystem && !isLanding) {
      var match = document.cookie.match(/(?:^|;\\s*)pp_locale=([^;]*)/);
      var serverLanguage = document.documentElement.lang;
      var fallback = serverLanguage === 'ar' || serverLanguage === 'en' ? serverLanguage : config.defaultLocale;
      var locale = match && (match[1] === 'en' || match[1] === 'ar') ? match[1] : fallback;
      document.documentElement.lang = locale;
      document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    }
  } catch (e) {}
})();`
}
