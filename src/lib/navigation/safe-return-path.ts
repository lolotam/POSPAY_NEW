function isSafeReturnPath(path: string): boolean {
  // A single leading slash also excludes whitespace and schemes before the path.
  return path.startsWith('/') && !path.startsWith('//') && !/[\\\x00-\x1f\x7f]/.test(path)
}

export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!value || !isSafeReturnPath(value)) return fallback

  try {
    return isSafeReturnPath(decodeURIComponent(value)) ? value : fallback
  } catch {
    return fallback
  }
}
