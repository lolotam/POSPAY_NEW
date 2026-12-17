import { localeFromPathname } from '@/components/landing/i18n/locale'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { edgeDb } from '@/lib/edge-db'
import { getClientIp } from '@/lib/http/client-ip'
import { candidateHost as resolveHost, tenantSubdomain } from '@/lib/http/tenant-host'
import { isResetTokenPath, NO_ANALYTICS_REQUEST_HEADER } from '@/lib/navigation/reset-token-paths'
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

/**
 * The parameters that travel with the redirect from the domain of the account
 * to the workspace of a company.
 *
 * The link of a reminder of the staff file carries the destination of the file
 * and the identity of the company (station 4.13, P2-9). Every other parameter
 * is dropped unless explicitly allowed for the target path.
 */
const ALLOWED_DOMAIN_REDIRECT_PARAMS = ['destination', 'company'] as const

const TENANT_PATH_PARAMS: Partial<Record<string, { params: readonly string[]; onRedirect?: boolean }>> = {
  '/forgot-password': { params: ['token'], onRedirect: true },
  '/pos': { params: ['appointment', 'version'] },
  '/service-appointments': { params: ['appointment', 'version'] },
}

function copyTenantPathParams(
  target: string, source: URLSearchParams, destination: URLSearchParams, mode: 'redirect' | 'rewrite',
): void {
  const rule = TENANT_PATH_PARAMS[target]
  if (!rule || (mode === 'redirect' && !rule.onRedirect)) return
  for (const name of rule.params) {
    const value = source.get(name)
    if (value) destination.set(name, value)
  }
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

/**
 * The host a request is routed on: the forwarded or Host header when it is on
 * the allow-list, the trusted request URL host otherwise. The router and the
 * theme decision both use it, so they cannot disagree.
 */
function effectiveHost(request: NextRequest): string {
  const { hostname } = request.nextUrl
  // Get the actual host from headers (respecting x-forwarded-host and Host header)
  // Try multiple headers in order of preference:
  // 1. x-forwarded-host (standard proxy header)
  // 2. host (direct Host header from request)
  // 3. x-original-host (some proxies use this)
  // 4. Fallback to request.nextUrl.hostname
  const candidateHost = resolveHost(request.headers) || hostname

  // ==================== SECURITY: Host Header Validation ====================
  // Validate the candidate host against allowed patterns to prevent host header
  // injection attacks. Untrusted x-forwarded-host / x-original-host headers
  // could otherwise manipulate subdomain routing.
  const allowedHostsEnv = process.env.ALLOWED_HOSTS
  const isAllowedHost = (host: string): boolean => {
    const clean = host.split(':')[0].toLowerCase()

    // Always allow localhost (development)
    if (clean === 'localhost' || clean === '127.0.0.1') return true

    // Allow only our specific Railway deployment URLs
    if (clean === 'retail-smart-pos-web-production.up.railway.app' || clean.endsWith('.up.railway.app')) return true

    // Allow the base domain and any subdomain of it
    const base = BASE_DOMAIN.toLowerCase()
    if (clean === base || clean.endsWith(`.${base}`)) return true

    // Allow explicitly listed hosts from ALLOWED_HOSTS env var
    if (allowedHostsEnv) {
      const allowedList = allowedHostsEnv.split(',').map(h => h.trim().toLowerCase())
      if (allowedList.includes(clean)) return true
    }

    return false
  }

  // If the host is not in the allow-list, fall back to the trusted
  // request.nextUrl.hostname which is derived from the actual request URL
  return isAllowedHost(candidateHost) ? candidateHost : hostname
}

/**
 * Forwards the product scope and reset-page analytics decision for the path
 * the browser asked for to the root layout as request headers.
 *
 * The override headers are built with the public `NextResponse.next({ request })`
 * API and copied onto the real response, so every branch of the router gets
 * the headers without being touched. Redirects only need the referrer policy.
 */
function forwardPathname(request: NextRequest, response: NextResponse): NextResponse {
  const path = request.nextUrl.pathname
  const isReset = isResetTokenPath(path)
  if (isReset) response.headers.set('Referrer-Policy', 'no-referrer')
  if (response.headers.has('location')) return response

  const forwarded = new Headers(request.headers)
  forwarded.delete(NO_ANALYTICS_REQUEST_HEADER)
  if (isReset) forwarded.set(NO_ANALYTICS_REQUEST_HEADER, '1')
  // A tenant rewrite can share a public URL with a landing page.
  forwarded.delete(LANDING_LOCALE_HEADER)
  if (!response.headers.has('x-middleware-rewrite') && isLandingPath(path)) {
    forwarded.set(LANDING_LOCALE_HEADER, localeFromPathname(path))
  }
  forwarded.set(
    THEME_REQUEST_HEADER,
    resolveServerThemeAttribute({
      host: effectiveHost(request),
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
  const originalHost = effectiveHost(request)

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

  // ==================== SECURITY: Sensitive Params ====================
  const authPathname = pathname.replace(/^\/c\/[^/]+(?=\/|$)/, '')
  const isAuthRoute = AUTH_ROUTES.some(route => authPathname.startsWith(route))

  if (isAuthRoute) {
    const isPasswordResetRoute = authPathname === '/forgot-password' || authPathname === '/reset-password'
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
      const cleanUrl = request.nextUrl.clone()
      sensitiveParamsFound.forEach(param => cleanUrl.searchParams.delete(param))

      console.warn(
        `[SECURITY] Stripped sensitive params from URL: ${pathname}`,
        `Params removed: ${sensitiveParamsFound.join(', ')}`,
        `IP: ${getClientIp((name) => request.headers.get(name)) || 'unknown'}`
      )

      return NextResponse.redirect(cleanUrl, 302)
    }
  }

  // ==================== SUBDOMAIN ROUTING ====================
  // Use BASE_DOMAIN env var directly (don't rely solely on NODE_ENV)
  const isRealDomain = BASE_DOMAIN && BASE_DOMAIN !== 'localhost'
  const baseDomain = (isRealDomain ? BASE_DOMAIN : 'localhost').toLowerCase()

  const subdomain = tenantSubdomain(normalizedHostname, baseDomain)

  // Determine protocol for redirects (https for real domains, http locally)
  const protocol = isRealDomain ? 'https' : 'http'

  // ==================== ROUTING LOGIC ====================

  // 1. LANDING DOMAIN (Landing Page Only)
  const isLandingDomain = normalizedHostname === LANDING_DOMAIN.toLowerCase()
  const isBaseDomain = normalizedHostname === BASE_DOMAIN.toLowerCase()
  
  if (isLandingDomain || (isRealDomain && isBaseDomain)) {
    // In production, redirect root domain to landing domain
    if (isRealDomain && isBaseDomain) {
      return NextResponse.redirect(`${protocol}://${LANDING_DOMAIN}${pathname}`)
    }

    // Block access to app/tenant routes
    const blockedPaths = ['/c/', '/account', '/login', '/register', '/dashboard', '/pos']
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
    const appResponse = NextResponse.next()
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

    // The page of a payment is not a page of the company: the customer
    // comes back to it after paying, and it is the same page for every
    // company. It is never rewritten into the workspace of a company.
    if (pathname === '/pay' || pathname.startsWith('/pay/')) {
      return NextResponse.next()
    }

    try {
      const tenant = await edgeDb.getTenantBySlug(subdomain)

      if (tenant) {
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
  const isLocalhost = normalizedHostname === 'localhost' || normalizedHostname.startsWith('localhost:')

  if (isRailwayUrl) {
    // In production, redirect Railway URL to the main app domain
    if (isRealDomain) {
      return NextResponse.redirect(`${protocol}://${APP_DOMAIN}${pathname}`, 301)
    }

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

  if (isLocalhost) {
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