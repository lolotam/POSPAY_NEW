const VALIDATION_ORIGIN = 'http://n'
const UNSAFE_CHARACTERS = /[\\\x00-\x1f\x7f]/
const ENCODED_PATH_DELIMITERS = /%(2e|2f|5c|25|23|3f)/i

function isSafePathname(pathname: string): boolean {
  // A single leading slash also excludes whitespace and schemes before the path.
  return pathname.startsWith('/') &&
    !pathname.includes('//') &&
    !/\/\.{1,2}\s*(?:\/|$)/.test(pathname) &&
    !UNSAFE_CHARACTERS.test(pathname)
}

export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!value || UNSAFE_CHARACTERS.test(value)) return fallback

  const [pathname] = value.split(/[?#]/, 1)
  if (!isSafePathname(pathname) || ENCODED_PATH_DELIMITERS.test(pathname)) return fallback

  try {
    if (!isSafePathname(decodeURIComponent(pathname))) return fallback

    const url = new URL(value, VALIDATION_ORIGIN)
    return url.origin === VALIDATION_ORIGIN && isSafePathname(url.pathname) ? value : fallback
  } catch {
    return fallback
  }
}
