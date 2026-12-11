'use client'

import { useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { ERROR_MESSAGE_KEYS, STATUS_FALLBACK_KEYS } from './message-keys'
import type { ErrorDescriptor } from './resolve'

export type { ErrorDescriptor }

/**
 * The display of a public outcome.
 *
 * The adapter only ever translates a descriptor it has read and checked, so
 * a language switch renders the same outcome in the new language, and a
 * response the adapter does not understand falls back to the generic message
 * of its status instead of showing the prose of the server.
 */
export function useErrorDisplay() {
  const t = useTranslations('errors')

  /** The sentence of a descriptor. */
  const describe = useCallback(
    (descriptor: ErrorDescriptor): string => t(ERROR_MESSAGE_KEYS[descriptor.code]),
    [t],
  )

  /** The generic sentence of a status, for a body the adapter could not read. */
  const describeStatus = useCallback(
    (status: number): string => {
      const key = STATUS_FALLBACK_KEYS[status as keyof typeof STATUS_FALLBACK_KEYS]
      return key ? t(key) : t('fallback.unexpected')
    },
    [t],
  )

  /** The sentence of a request that never reached the server. */
  const describeNetwork = useCallback((): string => t('fallback.network'), [t])

  return { describe, describeStatus, describeNetwork }
}
