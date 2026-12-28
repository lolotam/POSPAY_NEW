import type { NextRequest } from 'next/server'
import { validateBody } from '@/lib/validation/helpers'
import {
  MOBILE_SESSION_PATH,
  loginBodyWithinLimit,
  mobileBearerCredential,
  mobileIngressRefusal,
  mobileJson,
  mobileRefusal,
  mobileUnavailableRefusal,
  withBoundedLoginBody,
} from '@/lib/mobile/contract'
import {
  authenticateMobileCredential,
  loginMobileAccount,
  mobileLoginSchema,
  revokeMobileSession,
} from '@/lib/mobile/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_SESSION_PATH)
  if (ingress) return ingress

  if (!loginBodyWithinLimit(request)) return mobileRefusal(400, 'INVALID_REQUEST')
  const parsed = await validateBody(withBoundedLoginBody(request), mobileLoginSchema, { strictBody: true })
  if (!parsed.success) return mobileRefusal(400, 'INVALID_REQUEST')

  const result = await loginMobileAccount(parsed.data)
  if (!result.ok) {
    const retryAfter = result.retryAfterSeconds === undefined
      ? undefined
      : { 'Retry-After': String(result.retryAfterSeconds) }
    return mobileRefusal(result.status, result.code, retryAfter)
  }
  return mobileJson({ token: result.token, expiresAt: result.expiresAt.toISOString() })
}

export async function GET(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_SESSION_PATH)
  if (ingress) return ingress

  const session = await authenticateMobileCredential(mobileBearerCredential(request))
  if (!session.ok) return mobileRefusal(session.status, session.code)
  return mobileJson({ authenticated: true })
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, MOBILE_SESSION_PATH)
  if (ingress) return ingress

  const session = await authenticateMobileCredential(mobileBearerCredential(request))
  if (!session.ok) return mobileRefusal(session.status, session.code)

  try {
    await revokeMobileSession(session.sessionId)
  } catch {
    return mobileUnavailableRefusal('sign-out')
  }
  return mobileJson({ authenticated: false })
}
