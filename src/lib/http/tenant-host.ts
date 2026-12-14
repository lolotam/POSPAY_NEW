import { DEFAULT_BASE_DOMAIN, RESERVED_SUBDOMAINS } from '@/lib/navigation/product-theme'
import { readTrustedProxyHops } from './client-ip'

const RESERVED_SUBDOMAIN_SET = new Set(RESERVED_SUBDOMAINS)
export function candidateHost(headers: Headers) {
  const hops = readTrustedProxyHops()
  const chain = hops && headers.get('x-forwarded-host')
  if (chain) return chain.split(',').at(-hops)?.trim().toLowerCase() || null
  return headers.get('host')?.toLowerCase() || (hops ? headers.get('x-original-host')?.toLowerCase() : null)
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
