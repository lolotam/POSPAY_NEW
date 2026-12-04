import type { ReactNode } from 'react'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { LEGAL_ENTITY } from '@/lib/config/legal'

/**
 * The values a legal text may name.
 *
 * The texts live in their own files and name a value as `{{name}}`, so the
 * entity, the governing law and the courts are written once, in the config,
 * and both pages in both languages read them from there.
 */
const LEGAL_TOKENS = ['entity', 'governingLaw', 'courts'] as const

type LegalToken = (typeof LEGAL_TOKENS)[number]

function isLegalToken(value: string): value is LegalToken {
  return (LEGAL_TOKENS as readonly string[]).includes(value)
}

export type LegalValues = Record<LegalToken, string>

/** The legal values of a language. */
export function legalValues(locale: LandingLocale): LegalValues {
  return {
    entity: LEGAL_ENTITY.name,
    governingLaw: LEGAL_ENTITY.governingLaw[locale],
    courts: LEGAL_ENTITY.courts[locale],
  }
}

/** A sentence with every `{{name}}` replaced by the value it stands for. */
export function legalText(text: string, values: LegalValues): ReactNode[] {
  return text.split(/(\{\{[a-zA-Z]+\}\})/).map((part) => {
    if (!part.startsWith('{{')) return part

    const name = part.slice(2, -2)
    return isLegalToken(name) ? values[name] : part
  })
}
