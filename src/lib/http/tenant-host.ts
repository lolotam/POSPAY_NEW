import type { NextRequest } from 'next/server'
import { DEFAULT_BASE_DOMAIN, RESERVED_SUBDOMAINS } from '@/lib/navigation/product-theme'
import { readTrustedProxyHops } from './client-ip'

const RESERVED_SUBDOMAIN_SET = new Set(RESERVED_SUBDOMAINS)
export function candidateHost(headers: Headers) {
  const hops = readTrustedProxyHops()
  const chain = hops && headers.get('x-forwarded-host')
  if (chain) return chain.split(',').at(-hops)?.trim().toLowerCase() || null
  return headers.get('host')?.toLowerCase() || (hops ? headers.get('x-original-host')?.toLowerCase() : null)
}

/**
 * The host a request is routed on: the forwarded or Host header when it is on
 * the allow-list, the trusted request URL host otherwise. The router and the
 * theme decision both use it, so they cannot disagree.
 */
export function effectiveHost(request: { headers: Headers; nextUrl?: Pick<NextRequest['nextUrl'], 'host'> }, baseDomain: string): string {
  const urlHost = request.nextUrl?.host ?? ''
  // Get the actual host from headers (respecting x-forwarded-host and Host header)
  // Try multiple headers in order of preference:
  // 1. x-forwarded-host (standard proxy header)
  // 2. host (direct Host header from request)
  // 3. x-original-host (some proxies use this)
  // 4. Fallback to request.nextUrl.host
  const host = candidateHost(request.headers) || urlHost

  // ==================== SECURITY: Host Header Validation ====================
  // Validate the candidate host against allowed patterns to prevent host header
  // injection attacks. Untrusted x-forwarded-host / x-original-host headers
  // could otherwise manipulate subdomain routing.
  const allowedHostsEnv = process.env.ALLOWED_HOSTS
  const isAllowedHost = (host: string): boolean => {
    const clean = host.split(':')[0].toLowerCase()

    // Always allow localhost (development)
    if (isLocalhost(clean)) return true

    // Allow only our specific Railway deployment URLs
    if (clean === 'retail-smart-pos-web-production.up.railway.app' || clean.endsWith('.up.railway.app')) return true

    // Allow the base domain and any subdomain of it
    const base = baseDomain.toLowerCase()
    if (clean === base || clean.endsWith(`.${base}`)) return true

    // Allow explicitly listed hosts from ALLOWED_HOSTS env var
    if (allowedHostsEnv) {
      const allowedList = allowedHostsEnv.split(',').map(h => h.trim().toLowerCase())
      if (allowedList.includes(clean)) return true
    }

    return false
  }

  // If the host is not in the allow-list, fall back to the trusted
  // request.nextUrl.host which is derived from the actual request URL
  return /^[a-z0-9.-]+(?::\d+)?$/.test(host) && isAllowedHost(host) ? host : urlHost
}

export function isLocalhost(host: string): boolean {
  const hostname = host.split(':')[0].toLowerCase()
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost')
}

export function tenantSubdomain(host: string, baseDomain: string) {
  // Extract subdomain from hostname
  const extractSubdomain = (host: string): string | null => {
    const cleanHost = host.split(':')[0].toLowerCase() // Remove port and normalize case

    // Check if it's our domain
    if (cleanHost === baseDomain) return null // Root domain
    if (cleanHost.endsWith(`.${baseDomain}`)) {
      const subdomain = cleanHost.replace(`.${baseDomain}`, '')
      if (subdomain && !RESERVED_SUBDOMAIN_SET.has(subdomain)) {
        return subdomain
      }
    }
    return null
  }


  return extractSubdomain(host)
}

export function registerOrigin(request: Request, owner?: string) {
  const host = candidateHost(request.headers)
  const base = (process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN).toLowerCase()
  if (!host) return null
  const slug = tenantSubdomain(host, base)
  if (!slug || !/^[a-z0-9-]+$/.test(slug) || host !== slug + '.' + base || (owner !== undefined && slug !== owner)) return null
  const origin = 'https://' + host
  const supplied = request.headers.get('origin')
  if ((request.method !== 'GET' || supplied !== null) && supplied !== origin) return null
  return origin
}
