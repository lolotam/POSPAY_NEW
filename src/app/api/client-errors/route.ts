import { sanitizeBrowserInfo, sanitizeErrorMessage, sanitizeUrl, sanitizeUrlsInText } from '@/lib/ai/error-sanitize'
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { withTenant, withoutTenant, type TenantDb } from '@/lib/db'
import { aiErrorLogs } from '@/lib/db/schema'
import { sql, and, gte, eq, isNull } from 'drizzle-orm'
import crypto from 'crypto'
import { validateBody } from '@/lib/validation/helpers'
import { getClientIp } from '@/lib/http/client-ip'
import { clientErrorsSchema } from '@/lib/validation/schemas/public'
import { systemTenant } from '@/lib/db/system-tenant'

interface ClientError {
  message: string
  stack?: string
  url: string
  componentStack?: string
  timestamp: number
}

// Rate limit: max 50 errors per tenant per hour
const rateLimitMap = new Map<string, { count: number; resetAt: number }>()
let lastCleanup = Date.now()

function checkRateLimit(key: string): boolean {
  const now = Date.now()

  // Periodically clean expired entries (every 10 min)
  if (now - lastCleanup > 600_000) {
    lastCleanup = now
    for (const [k, v] of rateLimitMap) {
      if (now > v.resetAt) rateLimitMap.delete(k)
    }
  }

  const entry = rateLimitMap.get(key)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + 3600_000 })
    return true
  }
  if (entry.count >= 50) return false
  entry.count++
  return true
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const tenantId = session?.user?.tenantId || null
    const userId = session?.user?.id || null

    // Rate limit by tenant or IP
    const rateLimitKey = tenantId || getClientIp((name) => request.headers.get(name)) || 'unknown'
    if (!checkRateLimit(rateLimitKey)) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    }

    const parsed = await validateBody(request, clientErrorsSchema)
    if (!parsed.success) return parsed.response
    const { errors, userAgent, browserInfo } = parsed.data

    const batch = errors as ClientError[]
    let logged = 0

    for (const error of batch) {
      if (!error.message) continue

      // Generate fingerprint for dedup
      const firstFrame = error.stack?.split('\n').find((l: string) => l.trim().startsWith('at '))?.trim() || ''
      const normalized = error.message
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
        .replace(/\b\d+\b/g, '<N>')
      const fingerprint = crypto
        .createHash('sha256')
        .update(`frontend:${normalized}:${firstFrame}`)
        .digest('hex')
        .slice(0, 32)

      const stack = error.componentStack
        ? `${error.stack || ''}\n\nComponent Stack:\n${error.componentStack}`
        : error.stack || null

      const logOne = async (dbInstance: TenantDb) => {
        // Try dedup: increment if same fingerprint exists in last 24h, within the caller's own
        // rows only (a caller-controlled fingerprint must not bump another tenant's row)
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
        const [existing] = await dbInstance
          .update(aiErrorLogs)
          .set({
            occurrenceCount: sql`COALESCE(${aiErrorLogs.occurrenceCount}, 1) + 1`,
            lastOccurredAt: new Date(),
          })
          .where(and(
            eq(aiErrorLogs.errorFingerprint, fingerprint),
            gte(aiErrorLogs.createdAt, twentyFourHoursAgo),
            tenantId ? eq(aiErrorLogs.tenantId, tenantId) : isNull(aiErrorLogs.tenantId),
          ))
          .returning({ id: aiErrorLogs.id })

        if (existing) return

        // Insert new entry
        await dbInstance.insert(aiErrorLogs).values({
          tenantId,
          level: 'error',
          source: 'frontend',
          message: sanitizeErrorMessage(error.message).slice(0, 2000),
          // A browser stack names page urls, whose query or path may carry a token:
          // every line goes through the url sanitizer (M3).
          stack: stack ? sanitizeUrlsInText(sanitizeErrorMessage(stack)).replace(/[?#][^\s)]*/g, '') : null,
          errorSource: 'frontend',
          reportedUrl: sanitizeUrl(error.url),
          userAgent: userAgent || null,
          // Only the whitelisted fields of the browser info are stored (M6).
          browserInfo: sanitizeBrowserInfo(browserInfo),
          errorFingerprint: fingerprint,
          occurrenceCount: 1,
          lastOccurredAt: new Date(),
          context: userId ? { userId } : null,
        })
      }

      // Tenant sessions run under RLS; anonymous reports are system rows, written privileged
      if (tenantId) {
        await withTenant(systemTenant(tenantId, 'the client error report may have no tenant'), logOne)
      } else {
        await withoutTenant(logOne)
      }
      logged++
    }

    return NextResponse.json({ logged })
  } catch {
    // Don't log errors about logging errors — avoid infinite loops
    return NextResponse.json({ error: 'Failed to log errors' }, { status: 500 })
  }
}
