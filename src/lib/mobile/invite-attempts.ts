const WINDOW_MS = 60 * 1000
const MAX_ATTEMPTS = 5
const buckets = new Map<string, { count: number; firstRequest: number }>()
let lastCleanup = Date.now()

export function reserveInviteAcceptance(token: string): boolean {
  const now = Date.now()
  if (now - lastCleanup > 5 * WINDOW_MS) {
    lastCleanup = now
    for (const [key, entry] of buckets) {
      if (now - entry.firstRequest > WINDOW_MS) buckets.delete(key)
    }
  }
  const key = token.substring(0, 8)
  const bucket = buckets.get(key)
  if (!bucket || now - bucket.firstRequest >= WINDOW_MS) {
    buckets.set(key, { count: 1, firstRequest: now })
    return true
  }
  if (bucket.count >= MAX_ATTEMPTS) return false
  bucket.count++
  return true
}
