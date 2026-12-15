/**
 * Client IP extraction behind reverse proxies.
 *
 * Pure TypeScript on purpose: no `next/*` or Node imports, so it runs unchanged in
 * edge middleware, route handlers and the Node websocket server.
 *
 * Why rightmost-based: every proxy APPENDS the address it saw to X-Forwarded-For, but
 * the client can send any value it likes in the entries to the LEFT. Only the entries
 * added by our own trusted proxies (the rightmost ones) can be believed. With
 * TRUSTED_PROXY_HOPS = N we use the Nth entry from the right, i.e. the address the
 * outermost trusted proxy saw as its peer.
 */

// 45 is the longest textual IPv6 form; it keeps the IP part of admin_rate_limits.bucket_key (varchar(255)) bounded.
const MAX_IP_LENGTH = 45
const DEFAULT_TRUSTED_PROXY_HOPS = 1

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const IPV6_HEX_GROUP = /^[0-9a-fA-F]{1,4}$/

function isIpv4(value: string): boolean {
  const match = IPV4_PATTERN.exec(value)
  if (!match) return false
  return match.slice(1).every((octet) => Number(octet) <= 255)
}

function isIpv6(value: string): boolean {
  if (!value.includes(':') || value.includes(':::')) return false
  if (value.indexOf('::') !== value.lastIndexOf('::')) return false

  const groups = value.split(':')
  // A trailing dotted IPv4 (e.g. ::ffff:192.0.2.1) takes the place of two hex groups.
  let ipv4Tail = false
  const last = groups[groups.length - 1]
  if (last.includes('.')) {
    if (!isIpv4(last)) return false
    groups.pop()
    ipv4Tail = true
  }

  const compressed = value.includes('::')
  // Empty strings only come from "::"; without it any empty group is malformed.
  const hexGroups = groups.filter((group) => group !== '')
  if (!compressed && hexGroups.length !== groups.length) return false
  if (!hexGroups.every((group) => IPV6_HEX_GROUP.test(group))) return false

  const groupCount = hexGroups.length + (ipv4Tail ? 2 : 0)
  return compressed ? groupCount < 8 : groupCount === 8
}

function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null
  const value = raw.trim()
  if (!value || value.length > MAX_IP_LENGTH) return null
  return isIpv4(value) || isIpv6(value) ? value : null
}

export function readTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS
  if (raw === undefined || raw.trim() === '') return DEFAULT_TRUSTED_PROXY_HOPS
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return DEFAULT_TRUSTED_PROXY_HOPS
  const hops = Number(trimmed)
  return Number.isSafeInteger(hops) ? hops : DEFAULT_TRUSTED_PROXY_HOPS
}

/**
 * Returns the client IP seen by the outermost trusted proxy, or null when it cannot
 * be determined (callers keep their own fallback such as 'unknown' or the socket
 * address). TRUSTED_PROXY_HOPS is read on every call; 0 means forwarded headers are
 * not trusted at all.
 */
export function getClientIp(readHeader: (name: string) => string | null | undefined): string | null {
  const hops = readTrustedProxyHops()
  if (hops === 0) return null

  const forwardedFor = readHeader('x-forwarded-for')
  if (forwardedFor) {
    const entries = forwardedFor
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
    if (entries.length > 0) {
      const picked = normalizeIp(entries[Math.max(0, entries.length - hops)])
      if (picked) return picked
    }
  }

  return normalizeIp(readHeader('x-real-ip'))
}
