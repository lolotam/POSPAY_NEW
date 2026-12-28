import { localeFromPathname } from '@/components/landing/i18n/locale'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { edgeDb } from '@/lib/edge-db'
import { effectiveHost, tenantSubdomain } from '@/lib/http/tenant-host'
import { isResetTokenPath, NO_ANALYTICS_REQUEST_HEADER } from '@/lib/navigation/reset-token-paths'
import { GUEST_DISPLAY_REQUEST_HEADER } from '@/lib/navigation/guest-display'
import { resetContext, setResetTokenCookie, type ResetContext } from '@/lib/auth/reset-token-cookie'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'
import {
  DEFAULT_BASE_DOMAIN,
  THEME_REQUEST_HEADER,
  LANDING_LOCALE_HEADER,
  isLandingPath,
  resolveServerThemeAttribute,
} from '@/lib/navigation/product-theme'

// Domain configuration from environment
const BASE_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN
const LANDING_DOMAIN = process.env.NEXT_PUBLIC_LANDING_DOMAIN || 'www.pospay.systems'
const APP_DOMAIN = process.env.NEXT_PUBLIC_APP_DOMAIN || 'app.pospay.systems'

// Sensitive parameters that should never appear in URLs
const SENSITIVE_PARAMS = ['password', 'pwd', 'pass', 'secret', 'token', 'apikey', 'api_key']

// Routes where we should be extra careful about sensitive data in URLs
const AUTH_ROUTES = ['/login', '/register', '/reset-password', '/forgot-password']

// The standalone guest display (plan 021 §§7, 8, 13.4): one exact path, served
// on the app host, on tenant subdomains and in local development without staff
// authentication, tenant lookup, rewrite, redirect or cookies.
const GUEST_DISPLAY_PATH = '/customer-display'
// The response policy of the guest display.
const GUEST_DISPLAY_CACHE_CONTROL = 'private, no-store'
// The internal marker the guest branch stamps on its response, so
// forwardPathname can identify that response exactly — never by matching the
// cache policy string. It is read and stripped inside the middleware and the
// client never sees it.
const GUEST_DISPLAY_INTERNAL_MARKER = 'x-pospay-customer-display-internal'

/**
 * The parameters that travel with the redirect from the domain of the account
 * to the workspace of a company.
 *
 * The link of a reminder of the staff file carries the destination of the file
 * and the identity of the company (station 4.13, P2-9). Every other parameter
 * is dropped unless explicitly allowed for the target path.
 */
const ALLOWED_DOMAIN_REDIRECT_PARAMS = ['destination', 'company'] as const

const TENANT_PATH_PARAMS: Partial<Record<string, { params: readonly string[]; onRedirect?: boolean; onRewrite?: boolean }>> = {
  '/forgot-password': { params: ['token'], onRedirect: true, onRewrite: false },
  '/pos': { params: ['appointment', 'version'] },
  '/service-appointments': { params: ['appointment', 'version'] },
}

function copyTenantPathParams(
  target: string, source: URLSearchParams, destination: URLSearchParams, mode: 'redirect' | 'rewrite',
): void {
  const rule = TENANT_PATH_PARAMS[target]
  if (!rule || !(mode === 'redirect' ? rule.onRedirect : rule.onRewrite !== false)) return
  for (const name of rule.params) {
    const value = source.get(name)
    if (value) destination.set(name, value)
  }
}

function resetTokenCookieRedirect(request: NextRequest, context: ResetContext): NextResponse | null {
  const { pathname, searchParams } = request.nextUrl
  if (!isResetTokenPath(pathname)) return null

  const tokens = searchParams.getAll('token')
  if (tokens.length === 0) return null

  const cleanUrl = publicUrl(request, context)
  cleanUrl.searchParams.delete('token')
  const response = NextResponse.redirect(cleanUrl, 302)
  if (tokens.length === 1 && tokens[0]) {
    setResetTokenCookie(response, tokens[0], context)
  }
  return response
}

function publicUrl(request: NextRequest, context: ResetContext): URL {
  const url = new URL(context.origin)
  url.pathname = request.nextUrl.pathname
  url.search = request.nextUrl.search
  return url
}

/**
 * The parameters of the request that travel with the redirect to the
 * workspace of a company.
 *
 * @param searchParams - The parameters of the request
 */
function allowedRedirectParams(searchParams: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams()
  for (const name of ALLOWED_DOMAIN_REDIRECT_PARAMS) {
    const value = searchParams.get(name)
    if (value) kept.set(name, value)
  }
  return kept
}

/** Check if an origin URL belongs to one of our subdomains */
function isOurOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.split(':')[0].toLowerCase()
    const base = BASE_DOMAIN.split(':')[0].toLowerCase()
    return host === base || host.endsWith(`.${base}`)
  } catch {
    return false
  }
}

/** Add CORS headers for cross-subdomain page requests (RSC, prefetch) */
function addSubdomainCors(response: NextResponse, origin: string): NextResponse {
  response.headers.set('Access-Control-Allow-Origin', origin)
  response.headers.set('Access-Control-Allow-Credentials', 'true')
  response.headers.set('Access-Control-Allow-Headers', 'RSC, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Router-State-Tree, Next-Url, Content-Type')
  response.headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
  return response
}

/** Whether the path is the standalone guest display itself: no prefix, no suffix. */
function isGuestDisplayPath(pathname: string): boolean {
  return pathname === GUEST_DISPLAY_PATH
}

/** The landing path of a privacy page, matching the exact path only. */
function privacyLandingPath(pathname: string): '/privacy' | '/en/privacy' | null {
  if (pathname === '/privacy') return '/privacy'
  if (pathname === '/en/privacy') return '/en/privacy'
  return null
}

/**
 * The uncached pass-through response of the standalone guest display. The
 * internal route marker lets forwardPathname identify this response exactly;
 * it is stripped there before the response leaves the middleware.
 */
function guestDisplayResponse(): NextResponse {
  const response = NextResponse.next()
  response.headers.set('Cache-Control', GUEST_DISPLAY_CACHE_CONTROL)
  response.headers.set(GUEST_DISPLAY_INTERNAL_MARKER, '1')
  return response
}

/**
 * Reads and strips the internal guest marker from the response. Only the
 * guest branch stamps it, so a truthy result identifies the standalone guest
 * display response exactly, and the marker never leaves the middleware.
 */
function takeGuestDisplayMarker(response: NextResponse): boolean {
  const isGuestDisplay = response.headers.get(GUEST_DISPLAY_INTERNAL_MARKER) === '1'
  response.headers.delete(GUEST_DISPLAY_INTERNAL_MARKER)
  return isGuestDisplay
}

/**
 * Forwards the product scope, the reset-page analytics decision and the
 * guest-display decision for the path the browser asked for to the root
 * layout as request headers.
 *
 * The resolved pathname travels as the `x-pathname` request header; the
 * carrier copies it to `x-middleware-request-x-pathname`, and it overwrites
 * any incoming client header of that name.
 *
 * The override headers are built with the public `NextResponse.next({ request })`
 * API and copied onto the real response, so every branch of the router gets
 * the headers without being touched. Redirects only need the referrer policy.
 */
function forwardPathname(request: NextRequest, response: NextResponse): NextResponse {
  const path = request.nextUrl.pathname
  const isReset = isResetTokenPath(path)
  if (isReset) response.headers.set('Referrer-Policy', 'no-referrer')

  const isGuestDisplay = takeGuestDisplayMarker(response)
  if (response.headers.has('location')) return response

  const forwarded = new Headers(request.headers)
  const rewriteTarget = response.headers.get('x-middleware-rewrite')
  let rewritePathname: string | null = null
  if (rewriteTarget) {
    try {
      rewritePathname = new URL(rewriteTarget, request.url).pathname
    } catch {
      rewritePathname = null
    }
  }
  const resolvedPathname = response.headers.get('x-pathname') || rewritePathname || path
  forwarded.set('x-pathname', resolvedPathname)
  forwarded.delete(NO_ANALYTICS_REQUEST_HEADER)
  // A caller-supplied guest header never travels: the guest decision is the
  // middleware's alone, set only on the standalone guest page.
  forwarded.delete(GUEST_DISPLAY_REQUEST_HEADER)
  if (isReset || isGuestDisplay) forwarded.set(NO_ANALYTICS_REQUEST_HEADER, '1')
  if (isGuestDisplay) forwarded.set(GUEST_DISPLAY_REQUEST_HEADER, '1')
  // A tenant rewrite can share a public URL with a landing page.
  forwarded.delete(LANDING_LOCALE_HEADER)
  if (!response.headers.has('x-middleware-rewrite') && isLandingPath(path)) {
    forwarded.set(LANDING_LOCALE_HEADER, localeFromPathname(path))
  }
  forwarded.set(
    THEME_REQUEST_HEADER,
    resolveServerThemeAttribute({
      host: effectiveHost(request, BASE_DOMAIN),
      pathname: request.nextUrl.pathname,
    }) ?? '',
  )
  const carrier = NextResponse.next({ request: { headers: forwarded } })
  carrier.headers.forEach((value, key) => {
    if (key === 'x-middleware-override-headers' || key.startsWith('x-middleware-request-')) {
      response.headers.set(key, value)
    }
  })
  return response
}

export async function middleware(request: NextRequest) {
  return forwardPathname(request, await routeRequest(request))
}

async function routeRequest(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl
  if (pathname === '/pos/register') return NextResponse.rewrite(new URL('/pos-register.html', request.url))
  if (['/pos/manifest.webmanifest','/pos-register.html','/pos-shell.js','/pos-shell.css','/pos-shell-manifest.js'].includes(pathname)) return NextResponse.next()
  
  // The host the request is routed on (validated; see effectiveHost).
  const originalHost = effectiveHost(request, BASE_DOMAIN)

  // Normalize hostname by removing port for consistent comparisons
  const normalizedHostname = originalHost.split(':')[0].toLowerCase()
  
  // Debug logging (only when DEBUG_MIDDLEWARE env var is set)
  if (process.env.DEBUG_MIDDLEWARE) {
    console.log(`[Middleware] ${normalizedHostname} ${pathname}`)
  }

  // ==================== CORS: Cross-subdomain preflight ====================
  const requestOrigin = request.headers.get('origin')
  if (request.method === 'OPTIONS' && requestOrigin && isOurOrigin(requestOrigin)) {
    return addSubdomainCors(new NextResponse(null, { status: 204 }), requestOrigin)
  }

  // ==================== SUBDOMAIN ROUTING ====================
  // Use BASE_DOMAIN env var directly (don't rely solely on NODE_ENV)
  const isRealDomain = BASE_DOMAIN && BASE_DOMAIN !== 'localhost'
  const baseDomain = (isRealDomain ? BASE_DOMAIN : 'localhost').toLowerCase()

  const subdomain = tenantSubdomain(normalizedHostname, baseDomain)

  // Determine protocol for redirects (https for real domains, http locally)
  const protocol = isRealDomain ? 'https' : 'http'

  const context = resetContext(request)

  // ==================== SECURITY: Sensitive Params ====================
  const authPathname = pathname.replace(/^\/c\/[^/]+(?=\/|$)/, '')
  const isAuthRoute = AUTH_ROUTES.some(route => authPathname.startsWith(route))

  const isLandingDomain = normalizedHostname === LANDING_DOMAIN.toLowerCase()
  const isPasswordResetRoute = isResetTokenPath(pathname)

  if (isAuthRoute && !(isLandingDomain && isPasswordResetRoute)) {
    const isLoginRoute = authPathname === '/login' || authPathname === '/login/'
    const sensitiveParamsFound: string[] = []

    // Convert URLSearchParams entries to array to avoid iteration issues
    const paramsArray = Array.from(searchParams.entries())
    for (const [key] of paramsArray) {
      const lowerKey = key.toLowerCase()
      if (isPasswordResetRoute && key === 'token') continue
      if (SENSITIVE_PARAMS.some(sensitive => lowerKey.includes(sensitive))) {
        sensitiveParamsFound.push(key)
      }
      if (isLoginRoute && (lowerKey === 'email' || lowerKey === 'user' || lowerKey === 'username')) {
        sensitiveParamsFound.push(key)
      }
    }

    if (sensitiveParamsFound.length > 0) {
      const cleanUrl = isPasswordResetRoute
        ? publicUrl(request, context)
        : request.nextUrl.clone()
      sensitiveParamsFound.forEach(param => cleanUrl.searchParams.delete(param))

      console.warn('[SECURITY] Stripped sensitive params from auth URL')

      return NextResponse.redirect(cleanUrl, 302)
    }
  }

  // ==================== ROUTING LOGIC ====================

  // 1. LANDING DOMAIN (Landing Page Only)
  const isBaseDomain = normalizedHostname === BASE_DOMAIN.toLowerCase()
  
  if (isLandingDomain || (isRealDomain && isBaseDomain)) {
    // In production, redirect root domain to landing domain
    if (isRealDomain && isBaseDomain) {
      return NextResponse.redirect(`${protocol}://${LANDING_DOMAIN}${pathname}`)
    }

    // Block access to app/tenant routes
    const blockedPaths = ['/c/', '/account', '/login', '/register', '/dashboard', '/pos', '/reset-password', '/forgot-password']
    if (blockedPaths.some(blocked => pathname.startsWith(blocked))) {
      // Redirect to app domain for these paths
      const redirect = NextResponse.redirect(`${protocol}://${APP_DOMAIN}${pathname}`)
      // Add CORS headers so RSC/prefetch cross-subdomain redirects succeed
      if (requestOrigin && isOurOrigin(requestOrigin)) {
        addSubdomainCors(redirect, requestOrigin)
      }
      return redirect
    }

    // Allow landing page content
    const landingResponse = NextResponse.next()
    if (requestOrigin && isOurOrigin(requestOrigin)) {
      addSubdomainCors(landingResponse, requestOrigin)
    }
    return landingResponse
  }

  // 2. APP DOMAIN (Account Management)
  if (normalizedHostname === APP_DOMAIN.toLowerCase()) {
    // The standalone guest display belongs to no account session: it passes
    // straight through on the app host.
    if (isGuestDisplayPath(pathname)) return guestDisplayResponse()

    // Root path: redirect to account dashboard (account layout handles auth → /login if needed)
    if (pathname === '/') {
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}/account`)
    }

    // Allowed paths for app domain
    const allowedPaths = [
      '/account', '/login', '/register', '/reset-password', '/forgot-password',
      '/verify-email', '/setup', '/billing', '/plans', '/team', '/settings',
      // The page a customer comes back to after paying: it belongs to no
      // company and to no account.
      '/pay'
    ]

    const isAllowed = allowedPaths.some(allowed =>
      pathname === allowed || pathname.startsWith(`${allowed}/`)
    )

    if (!isAllowed) {
      // Check if it's a tenant workspace request
      if (pathname.startsWith('/c/')) {
        const slugMatch = pathname.match(/^\/c\/([^/]+)/)
        if (slugMatch) {
          const slug = slugMatch[1]
          // Validate slug format before redirecting (prevent open redirect)
          const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
          if (slugRegex.test(slug)) {
            // Redirect to tenant subdomain
            //
            // Station 4.13, P2-9: the link of a reminder of the staff file opens
            // '/c/{slug}/login?destination=staff-documents&company=...' on the
            // domain of the account. The redirect to the workspace of the
            // company kept the path and dropped every parameter, so the page
            // of the login opened the dashboard instead of the file of the
            // staff. The parameters that travel with the redirect are the ones
            // on the general allow-list or the target path's allow-list.
            const target = pathname.replace(`/c/${slug}`, '') || '/'
            const kept = allowedRedirectParams(searchParams)
            // A reserved name is an infrastructure host, never a company: no token goes there.
            if (!isReservedSlug(slug)) copyTenantPathParams(target, searchParams, kept, 'redirect')
            const query = kept.toString()
            return NextResponse.redirect(
              `${protocol}://${slug}.${BASE_DOMAIN}${target}${query ? `?${query}` : ''}`,
            )
          }
        }
      }

      // Redirect to landing page for unknown paths
      const landingRedirect = NextResponse.redirect(`${protocol}://${LANDING_DOMAIN}${pathname}`)
      if (requestOrigin && isOurOrigin(requestOrigin)) {
        addSubdomainCors(landingRedirect, requestOrigin)
      }
      return landingRedirect
    }

    // Add CORS headers for cross-subdomain RSC requests (e.g. www → app)
    const appResponse = resetTokenCookieRedirect(request, context) ?? NextResponse.next()
    if (requestOrigin && isOurOrigin(requestOrigin)) {
      addSubdomainCors(appResponse, requestOrigin)
    }
    return appResponse
  }

  // 3. TENANT SUBDOMAIN ([slug].domain.com)
  if (subdomain) {
    // Paths that should only live on the app domain (not on tenant subdomains)
    const appOnlyPaths = ['/register', '/account']
    if (appOnlyPaths.some(p => pathname === p || pathname.startsWith(`${p}/`))) {
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}${pathname}`)
    }

    // Validate subdomain format
    const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/ // lowercase, numbers, hyphens
    if (!slugRegex.test(subdomain)) {
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}/error?code=invalid-subdomain`)
    }

    // Privacy pages are landing pages, not tenant workspace routes. A GET/HEAD
    // request for the exact page on a valid tenant host goes to the configured
    // landing host with its locale; no request query or token travels, and an
    // explicit empty fragment `#` prevents browser fragment carryover.
    if (request.method === 'GET' || request.method === 'HEAD') {
      const privacyPath = privacyLandingPath(pathname)
      if (privacyPath) {
        const privacyRedirect = NextResponse.redirect(`${protocol}://${LANDING_DOMAIN}${privacyPath}#`)
        if (requestOrigin && isOurOrigin(requestOrigin)) {
          addSubdomainCors(privacyRedirect, requestOrigin)
        }
        return privacyRedirect
      }
    }

    // The standalone guest display is served on every valid tenant subdomain
    // without a tenant lookup: the display authorizes itself with its own
    // credential later, and a missing or unreachable tenant record must not
    // take the guest screen down. The invalid-format redirect above stands.
    if (isGuestDisplayPath(pathname)) return guestDisplayResponse()

    // The page of a payment is not a page of the company: the customer
    // comes back to it after paying, and it is the same page for every
    // company. It is never rewritten into the workspace of a company.
    if (pathname === '/pay' || pathname.startsWith('/pay/')) {
      return NextResponse.next()
    }

    try {
      const tenant = await edgeDb.getTenantBySlug(subdomain)

      if (tenant) {
        const resetRedirect = resetTokenCookieRedirect(request, context)
        if (resetRedirect) return resetRedirect

        // Strip /c/slug prefix if already present (prevents double-nesting)
        let targetPath = pathname
        if (pathname.startsWith(`/c/${tenant.slug}`)) {
          targetPath = pathname.slice(`/c/${tenant.slug}`.length) || '/'

          // For full document requests (not RSC/prefetch), redirect to clean URL
          // so the browser shows /dashboard instead of /c/slug/dashboard
          const isRSC = request.headers.get('RSC') === '1'
          const isPrefetch = request.headers.get('Next-Router-Prefetch') === '1'
          const hasRouterState = request.headers.has('Next-Router-State-Tree')

          if (!isRSC && !isPrefetch && !hasRouterState) {
            const cleanUrl = new URL(targetPath, request.url)
            cleanUrl.search = request.nextUrl.search
            return NextResponse.redirect(cleanUrl, 302)
          }
        }

        // Rewrite to internal /c/[slug] path
        const newPath = `/c/${tenant.slug}${targetPath}`
        const rewriteUrl = new URL(newPath, request.url)
        copyTenantPathParams(targetPath, request.nextUrl.searchParams, rewriteUrl.searchParams, 'rewrite')
        const response = NextResponse.rewrite(rewriteUrl)

        // Only set non-sensitive headers on response (tenant-id is internal, not exposed)
        response.headers.set('x-pathname', newPath)

        return response
      } else {
        // Tenant not found - redirect to signup
        return NextResponse.redirect(`${protocol}://${APP_DOMAIN}/register?subdomain=${subdomain}`)
      }
    } catch (error) {
      // Database/network error - fail gracefully
      console.error('Tenant lookup failed:', error)
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}/error?code=tenant-lookup-failed`)
    }
  }

  // 4. RAILWAY URL / LOCALHOST (Development)
  const isRailwayUrl = normalizedHostname.includes('.railway.app')

  if (isRailwayUrl) {
    // In production, redirect Railway URL to the main app domain
    if (isRealDomain) {
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}${pathname}`, 301)
    }

    const resetRedirect = resetTokenCookieRedirect(request, context)
    if (resetRedirect) return resetRedirect

    // Dev: maintain backward compatibility for /c/[slug] routes
    if (pathname.startsWith('/c/')) {
      const slugMatch = pathname.match(/^\/c\/([^/]+)/)
      if (slugMatch) {
        const response = NextResponse.next()
        response.headers.set('x-pathname', pathname)
        response.headers.set('x-tenant-slug', slugMatch[1])
        return response
      }
    }

    return NextResponse.next()
  }

  if (context.local) {
    const resetRedirect = resetTokenCookieRedirect(request, context)
    if (resetRedirect) return resetRedirect

    if (pathname.startsWith('/c/')) {
      const slugMatch = pathname.match(/^\/c\/([^/]+)/)
      if (slugMatch) {
        const response = NextResponse.next()
        response.headers.set('x-pathname', pathname)
        response.headers.set('x-tenant-slug', slugMatch[1])
        return response
      }
    }

    // The standalone guest display passes straight through in local
    // development too.
    if (isGuestDisplayPath(pathname)) return guestDisplayResponse()

    return NextResponse.next()
  }

  // 5. UNKNOWN DOMAIN (Fallback)
  return NextResponse.redirect(`${protocol}://${LANDING_DOMAIN}`)
}

export const config = {
  matcher: [
    // Match all paths except static files, API routes, SSE endpoint, etc.
    // `fonts` is excluded too: the font files under `public/fonts/` are served
    // from the same origin on every host, and rewriting them to `/c/<slug>/…`
    // on a tenant subdomain would 404 and drop the Arabic face.
    '/((?!api|ws|_events|_internal|_next/static|_next/image|favicon.ico|uploads|images|fonts|public|icons|brand/|landing/|sw\\.js|manifest\\.webmanifest|robots\\.txt|og-image\\.png|browserconfig\\.xml|favicon-|android-chrome-|maskable-icon-|apple-touch-icon|mstile-).*)',
  ],
}