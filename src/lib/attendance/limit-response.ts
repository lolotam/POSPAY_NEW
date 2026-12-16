import { NextRequest, NextResponse } from 'next/server'
import type { ZodError } from 'zod'
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config'
import ar from '../../../messages/ar/staff.json'
import en from '../../../messages/en/staff.json'
import { refuse } from './access'
import { failure } from './http'
import { attendanceLimits, isAttendanceLimit } from './limits'

export function attendanceValidationFailure(request: Request, error: ZodError) {
  const code = error.issues.map(issue => issue.message).find(isAttendanceLimit)
  if (!code) return failure(refuse('INVALID_REQUEST', 400))

  const cookie = request instanceof NextRequest ? request.cookies.get(LOCALE_COOKIE)?.value : undefined
  const language = request.headers.get('accept-language')?.split(/[-,;]/)[0].toLowerCase()
  const locale = resolveLocale(cookie, language)
  const template = (locale === 'ar' ? ar : en).attendance.limits[code]
  const limit = attendanceLimits[code]
  return NextResponse.json({ code, limit, error: template.replace('{limit}', String(limit)) }, { status: 400 })
}
