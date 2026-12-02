import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { tenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { isValidInternalSecret } from '@/lib/security/internal-secret'

// Rate limiting map: slug -> { count, firstRequest }
const slugRateLimitMap = new Map<string, { count: number; firstRequest: number }>()
const RATE_LIMIT_WINDOW = 60 * 1000 // 1 minute
const RATE_LIMIT_MAX = 5 // Max 5 requests per minute per slug
let lookupLastCleanup = Date.now()
const CLEANUP_INTERVAL = 5 * 60 * 1000 // 5 minutes

function cleanupExpiredEntries() {
  const now = Date.now()
  if (now - lookupLastCleanup > CLEANUP_INTERVAL) {
    lookupLastCleanup = now
    for (const [key, entry] of slugRateLimitMap) {
      if (now - entry.firstRequest > RATE_LIMIT_WINDOW) slugRateLimitMap.delete(key)
    }
  }
}

// GET lookup tenant by slug (internal use for middleware)
export async function GET(request: NextRequest) {
  const startTime = Date.now()
  const MIN_RESPONSE_TIME = 100 // Minimum response time in ms

  try {
    const slug = request.nextUrl.searchParams.get('slug')
    
    if (!slug) {
      return NextResponse.json({ error: 'Slug required' }, { status: 400 })
    }

    // Verify internal request using shared secret
    if (!isValidInternalSecret(request.headers.get('x-internal-secret') ?? undefined)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Periodically clean expired entries to prevent memory leaks
    cleanupExpiredEntries()

    // Rate limiting by slug
    const now = Date.now()
    const rateLimit = slugRateLimitMap.get(slug)
    if (rateLimit) {
      if (now - rateLimit.firstRequest < RATE_LIMIT_WINDOW) {
        if (rateLimit.count >= RATE_LIMIT_MAX) {
          const elapsed = Date.now() - startTime
          if (elapsed < MIN_RESPONSE_TIME) {
            await new Promise(resolve => setTimeout(resolve, MIN_RESPONSE_TIME - elapsed))
          }
          return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
        }
        rateLimit.count++
      } else {
        slugRateLimitMap.set(slug, { count: 1, firstRequest: now })
      }
    } else {
      slugRateLimitMap.set(slug, { count: 1, firstRequest: now })
    }

    // Query tenant by slug
    const tenant = await db.query.tenants.findFirst({
      where: and(
        eq(tenants.slug, slug),
        eq(tenants.status, 'active')
      ),
      columns: { id: true, slug: true, name: true }
    })

    // Ensure minimum response time
    const elapsed = Date.now() - startTime
    if (elapsed < MIN_RESPONSE_TIME) {
      await new Promise(resolve => setTimeout(resolve, MIN_RESPONSE_TIME - elapsed))
    }

    if (tenant) {
      return NextResponse.json({ tenant: { id: tenant.id, slug: tenant.slug } })
    } else {
      return NextResponse.json({ tenant: null })
    }
  } catch (error) {
    logError('api/lookup-tenant/slug', error)
    const elapsed = Date.now() - startTime
    if (elapsed < 100) {
      await new Promise(resolve => setTimeout(resolve, 100 - elapsed))
    }
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 })
  }
}
