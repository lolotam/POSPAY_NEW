'use client'

import { useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { ERROR_MESSAGE_KEYS, STATUS_FALLBACK_KEYS } from './message-keys'
import type { ErrorDependency, ErrorParams } from './catalogue'
import type { ErrorDescriptor } from './resolve'

export type { ErrorDescriptor }

/** The key of the caption of every kind of dependent record. */
const DEPENDENCY_KEYS = {
  workOrder: 'dependencyKinds.workOrder',
  vehicle: 'dependencyKinds.vehicle',
  layaway: 'dependencyKinds.layaway',
  appointment: 'dependencyKinds.appointment',
  sale: 'dependencyKinds.sale',
} as const

/** The number of a parameter, or null when it carries none. */
function numberParam(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The text of a parameter, or null when it carries none. */
function stringParam(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The dependent records of a parameter, or null when it carries none. */
function dependencyList(value: unknown): ErrorDependency[] | null {
  if (!Array.isArray(value)) return null
  return value as ErrorDependency[]
}

/**
 * The display of a public outcome.
 *
 * The adapter only ever translates a descriptor it has read and checked, so
 * a language switch renders the same outcome in the new language, and a
 * response the adapter does not understand falls back to the generic message
 * of its status instead of showing the prose of the server.
 *
 * A code that carries parameters has two sentences: the sentence without a
 * value, and the sentence that shows the value. The second one is used only
 * when the value is really there.
 */
export function useErrorDisplay() {
  const t = useTranslations('errors')

  /**
   * The caption of the dependent records of a customer.
   *
   * The kinds and the counts are read from the descriptor, never from the
   * English sentences of the body, so the screen shows them in its own
   * language.
   */
  const dependencyText = useCallback(
    (dependencies: ErrorDependency[]): string =>
      dependencies
        .map((dependency) =>
          t(DEPENDENCY_KEYS[dependency.kind], { count: dependency.count }),
        )
        .join(', '),
    [t],
  )

  /** The sentence of a descriptor. */
  const describe = useCallback(
    (descriptor: ErrorDescriptor): string => {
      const params: ErrorParams | undefined = descriptor.params

      switch (descriptor.code) {
        case 'RATE_LIMITED': {
          const seconds = numberParam(params?.retryAfterSeconds)
          return seconds === null
            ? t('codes.RATE_LIMITED')
            : t('codesWithParams.RATE_LIMITED', { retryAfterSeconds: seconds })
        }
        case 'DELIVERY_RATE_LIMITED': {
          const seconds = numberParam(params?.retryAfterSeconds)
          return seconds === null
            ? t('codes.DELIVERY_RATE_LIMITED')
            : t('codesWithParams.DELIVERY_RATE_LIMITED', { retryAfterSeconds: seconds })
        }
        case 'OVERPAYMENT': {
          const remaining = stringParam(params?.remaining)
          return remaining === null
            ? t('codes.OVERPAYMENT')
            : t('codesWithParams.OVERPAYMENT', { remaining })
        }
        case 'VERIFICATION_CODE_INCORRECT': {
          const remaining = numberParam(params?.remaining)
          return remaining === null
            ? t('codes.VERIFICATION_CODE_INCORRECT')
            : t('codesWithParams.VERIFICATION_CODE_INCORRECT', { remaining })
        }
        case 'STOCK_TRANSFER_INSUFFICIENT_STOCK': {
          const itemName = stringParam(params?.itemName)
          const available = numberParam(params?.available)
          const requested = numberParam(params?.requested)
          return itemName === null || available === null || requested === null
            ? t('codes.STOCK_TRANSFER_INSUFFICIENT_STOCK')
            : t('codesWithParams.STOCK_TRANSFER_INSUFFICIENT_STOCK', {
                itemName,
                available,
                requested,
              })
        }
        case 'CUSTOMER_HAS_DEPENDENCIES': {
          const dependencies = dependencyList(params?.dependencies)
          return dependencies === null
            ? t('codes.CUSTOMER_HAS_DEPENDENCIES')
            : t('codesWithParams.CUSTOMER_HAS_DEPENDENCIES', {
                dependencies: dependencyText(dependencies),
              })
        }
        case 'AMOUNT_OVER_OUTSTANDING': {
          const amount = stringParam(params?.amount)
          return amount === null
            ? t('codes.AMOUNT_OVER_OUTSTANDING')
            : t('codesWithParams.AMOUNT_OVER_OUTSTANDING', { amount })
        }
        case 'LAYAWAY_DEPOSIT_TOO_LOW': {
          const amount = stringParam(params?.amount)
          return amount === null
            ? t('codes.LAYAWAY_DEPOSIT_TOO_LOW')
            : t('codesWithParams.LAYAWAY_DEPOSIT_TOO_LOW', { amount })
        }
        default:
          return t(ERROR_MESSAGE_KEYS[descriptor.code])
      }
    },
    [t, dependencyText],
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
