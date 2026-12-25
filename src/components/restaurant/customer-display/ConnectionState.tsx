'use client'

import { useTranslations } from 'next-intl'

export type ConnectionStateKind =
  | 'loading'
  | 'empty'
  | 'reconnecting'
  | 'unavailable'
  | 'revoked'
  | 'warning'

/**
 * Neutral guest-facing status text. It never renders refusal codes, internal
 * details, sample order identifiers or staff links.
 */
export function ConnectionState({
  state,
  className,
}: {
  state: ConnectionStateKind
  className?: string
}) {
  const t = useTranslations('restaurant.customerDisplay')
  const role = state === 'loading' || state === 'empty' ? 'status' : 'alert'
  const text =
    state === 'loading'
      ? t('guest.loading')
      : state === 'empty'
        ? t('guest.empty')
        : state === 'unavailable'
          ? t('guest.unavailable')
          : state === 'revoked'
            ? t('guest.revoked')
            : t('guest.reconnecting')

  return (
    <p role={role} className={className}>
      {text}
    </p>
  )
}
