import { getClientIp } from '@/lib/http/client-ip'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { consumeRateLimitAttempt } from '@/lib/auth/rate-limit'
import { requireBranchAccess } from '@/lib/branches/scope'
import { authenticated } from '@/lib/pos/offline/device'
import { options } from '@/lib/pos/offline/webauthn'
import { issue } from '@/lib/pos/offline/device'
import { validateBody } from '@/lib/validation/helpers'
import { ceremony } from '@/lib/validation/schemas/offline-pos'

export async function POST(request: Request) {
  const result = await consumeRateLimitAttempt(getClientIp(name=>request.headers.get(name)) ?? 'unknown',
      { category: 'offline-challenge', maxAttempts: 60, windowMs: 60000 })
    if (result.limited || !result.attempts) return NextResponse.json({ error: 'RATE_LIMITED' }, {
      status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil((result.retryAfterMs ?? 60000) / 1000))) },
    })
  return authenticated(request, requireBranchAccess, async c => {
    await c.db.execute(sql`select public.cleanup_offline_challenges()`)
    const parsed = await validateBody(request, ceremony)
    if (!parsed.success) return parsed.response
    const purpose = parsed.data.purpose
    return issue(c, parsed.data, purpose === 'credential_register' || purpose === 'credential_assert'
      ? (_, device) => options(c, device, purpose === 'credential_register', 'replace' in parsed.data ? parsed.data.replace : undefined) : undefined)
  })
}
