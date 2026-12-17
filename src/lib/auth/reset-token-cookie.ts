import type { NextRequest, NextResponse } from 'next/server'
import { effectiveHost, isLocalhost } from '@/lib/http/tenant-host'
import { DEFAULT_BASE_DOMAIN } from '@/lib/navigation/product-theme'

const RESET_COOKIE_OPTIONS = { httpOnly: true, sameSite: 'lax', path: '/' } as const

type CookieReader = { get(name: string): { value: string } | undefined }

export type ResetContext = { local: boolean; origin: string }

export function resetContext(request: {
  headers: Headers
  nextUrl?: Pick<NextRequest['nextUrl'], 'host' | 'protocol'>
}): ResetContext {
  const host = effectiveHost(request, process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN)
  const local = isLocalhost(host)
  const protocol = local && request.nextUrl?.protocol !== 'https:' ? 'http' : 'https'
  return { local, origin: protocol + '://' + host }
}

function cookieName({ local }: ResetContext): string {
  return local ? 'pospay_reset_token' : '__Host-pospay_reset_token'
}

export function readResetTokenCookie(cookies: CookieReader, context: ResetContext): string | undefined {
  return cookies.get(cookieName(context))?.value
}

export function setResetTokenCookie(response: NextResponse, token: string, context: ResetContext): void {
  response.cookies.set(cookieName(context), token, {
    ...RESET_COOKIE_OPTIONS,
    secure: !context.local,
    maxAge: 900,
  })
}

export function clearResetTokenCookie(response: NextResponse, context: ResetContext): NextResponse {
  response.cookies.set(cookieName(context), '', {
    ...RESET_COOKIE_OPTIONS,
    secure: !context.local,
    maxAge: 0,
  })
  return response
}
