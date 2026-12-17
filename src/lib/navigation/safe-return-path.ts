const VALIDATION_ORIGIN = 'http://n'

function isSafeReturnPath(value: string): boolean {
  // A single leading slash also excludes whitespace and schemes before the path.
  if (!value.startsWith('/') || /[\\\x00-\x1f\x7f]/.test(value)) return false

  const [pathname] = value.split(/[?#]/, 1)
  if (pathname.includes('//') || /\/\.{1,2}(?:\/|$)/.test(pathname)) return false

  const url = new URL(value, VALIDATION_ORIGIN)
  return url.origin === VALIDATION_ORIGIN && !url.pathname.startsWith('//')
}

export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback

  try {
    return isSafeReturnPath(value) && isSafeReturnPath(decodeURIComponent(value)) ? value : fallback
  } catch {
    return fallback
  }
}
