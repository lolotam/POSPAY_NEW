import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { checkRateLimit, recordRateLimitAttempt, CHECK_EMAIL_RATE_LIMIT } from '@/lib/auth/rate-limit'
import { getClientIp } from '@/lib/http/client-ip'
import { validateBody } from '@/lib/validation/helpers'
import { errorResponse } from '@/lib/errors/response'
import { checkEmailSchema } from '@/lib/validation/schemas/auth'

export async function POST(request: NextRequest) {
  try {
    // Database-backed rate limiting by IP
    const ip = getClientIp((name) => request.headers.get(name)) || 'unknown'

    const rateLimitResult = await checkRateLimit(ip, CHECK_EMAIL_RATE_LIMIT)
    if (rateLimitResult.limited) {
      return errorResponse(
        request,
        { error: 'Too many requests. Please try again later.' },
        { status: 429, issue: { code: 'RATE_LIMITED' } }
      )
    }

    await recordRateLimitAttempt(ip, CHECK_EMAIL_RATE_LIMIT)

    const parsed = await validateBody(request, checkEmailSchema)
    if (!parsed.success) return parsed.response
    const { email } = parsed.data

    const existing = await db.query.accounts.findFirst({
      where: eq(accounts.email, email),
      columns: { id: true },
    })

    return NextResponse.json({ available: !existing })
  } catch {
    return errorResponse(
      request,
      { error: 'Failed to check email' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}
