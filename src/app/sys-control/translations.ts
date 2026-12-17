import type { useTranslations } from 'next-intl'

export type AdminTranslations = ReturnType<typeof useTranslations<'sysControl'>>

type MessageKey = Parameters<AdminTranslations>[0]

const legacyErrorCodes: Partial<Record<string, string>> = {
  'Too many requests. Please try again later.': 'RATE_LIMITED',
  'Validation failed': 'VALIDATION_FAILED',
  'Invalid JSON in request body': 'INVALID_JSON',
  'Content-Type must be application/json': 'UNSUPPORTED_MEDIA_TYPE',
  'Invalid parameters': 'INVALID_PARAMS',
  'Invalid path parameters': 'INVALID_PARAMS',
}

export function adminError(t: AdminTranslations, body: { code?: unknown; error?: unknown; reason?: unknown } | null, fallback: MessageKey) {
  const error = typeof body?.error === 'string' ? body.error : undefined
  const code = typeof body?.code === 'string' ? body.code : error && legacyErrorCodes[error]
  const reasonKey = `api_connector_${body?.reason}` as MessageKey
  if (code === 'CONNECTOR_NOT_AVAILABLE' && t.has(reasonKey)) return t(reasonKey)
  const key = `api_${code}` as MessageKey
  return code && t.has(key) ? t(key) : error || t(fallback)
}

export function adminLabel(t: AdminTranslations, value: string | null | undefined, fallback: MessageKey = 'unknown') {
  if (!value) return t(fallback)
  const key = (value === 'wont_fix' ? 'wonTFix' : value.toLowerCase()).replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()) as MessageKey
  return t.has(key) ? t(key) : t(fallback)
}
