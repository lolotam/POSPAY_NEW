'use client'

import { useCallback } from 'react'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'

/**
 * The sentence of a stored failure.
 *
 * The record of a send keeps what it kept, so the log of the company still
 * shows what the provider answered. The screen, the export of that screen
 * and the dialog of the details show the sentence of the public outcome
 * instead: the answer of a provider never becomes a display path for its
 * diagnostics.
 */
export function useFailureText(): (errorMessage?: string | null) => string {
  const { describe } = useErrorDisplay()

  return useCallback(
    (errorMessage?: string | null): string => {
      if (!errorMessage) return ''

      const descriptor = resolveErrorDescriptor({ error: errorMessage })
      return descriptor ? describe(descriptor) : describe({ code: 'DELIVERY_FAILED' })
    },
    [describe],
  )
}
