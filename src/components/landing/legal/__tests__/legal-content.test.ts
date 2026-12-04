/** @jest-environment node */

import { privacyAr } from '@/components/landing/legal/privacy.ar'
import { privacyEn } from '@/components/landing/legal/privacy.en'
import { termsAr } from '@/components/landing/legal/terms.ar'
import { termsEn } from '@/components/landing/legal/terms.en'
import type { LegalDocument } from '@/components/landing/legal/types'
import { LEGAL_ENTITY } from '@/lib/config/legal'

const ARABIC_LETTER = /[\u0600-\u06FF]/
const PLACEHOLDER_PATTERN = /placeholder|TBD|lorem/i

/**
 * The names of the providers the legal pages must never write down: they are
 * described by category, so a vendor name here is a regression.
 */
const VENDOR_NAME_PATTERN =
  /\b(google|facebook|meta|microsoft|apple|amazon|aws|stripe|twilio|sendgrid|cloudflare|vercel|supabase|openai|anthropic)\b/i

const LEGAL_PAIRS: { name: string; ar: LegalDocument; en: LegalDocument }[] = [
  { name: 'privacy', ar: privacyAr, en: privacyEn },
  { name: 'terms', ar: termsAr, en: termsEn },
]

const ALL_LEGAL_DOCS: { name: string; locale: 'ar' | 'en'; doc: LegalDocument }[] = [
  { name: 'privacy.ar', locale: 'ar', doc: privacyAr },
  { name: 'privacy.en', locale: 'en', doc: privacyEn },
  { name: 'terms.ar', locale: 'ar', doc: termsAr },
  { name: 'terms.en', locale: 'en', doc: termsEn },
]

describe('legal content parity and completeness', () => {
  it.each(LEGAL_PAIRS)(
    '$name has the same section ids in the same order in Arabic and English',
    ({ ar, en }) => {
      const arIds = ar.sections.map((section) => section.id)
      const enIds = en.sections.map((section) => section.id)

      expect(arIds.length).toBeGreaterThan(0)
      expect(arIds).toEqual(enIds)
    },
  )

  it.each(ALL_LEGAL_DOCS)(
    '$name has no empty title, intro, heading, paragraph, or bullet',
    ({ name, doc }) => {
      expect(doc.title.trim().length).toBeGreaterThan(0)
      expect(doc.intro.trim().length).toBeGreaterThan(0)

      for (const section of doc.sections) {
        expect({ section: `${name}#${section.id}`, heading: section.heading.trim().length > 0 }).toEqual({
          section: `${name}#${section.id}`,
          heading: true,
        })
        expect(section.paragraphs.length).toBeGreaterThan(0)

        for (const paragraph of section.paragraphs) {
          expect(paragraph.trim().length).toBeGreaterThan(0)
        }

        if (section.bullets) {
          expect(section.bullets.length).toBeGreaterThan(0)
          for (const bullet of section.bullets) {
            expect(bullet.trim().length).toBeGreaterThan(0)
          }
        }
      }
    },
  )

  it.each(ALL_LEGAL_DOCS.filter((entry) => entry.locale === 'ar'))(
    '$name contains an Arabic letter in every section heading',
    ({ name, doc }) => {
      const missingArabic = doc.sections
        .filter((section) => !ARABIC_LETTER.test(section.heading))
        .map((section) => `${name}#${section.id}: ${section.heading}`)

      expect(missingArabic).toEqual([])
    },
  )

  it.each(ALL_LEGAL_DOCS)(
    '$name contains no placeholder, TBD, or lorem text',
    ({ name, doc }) => {
      const hits: string[] = []

      if (PLACEHOLDER_PATTERN.test(doc.title)) hits.push(`${name}:title`)
      if (PLACEHOLDER_PATTERN.test(doc.intro)) hits.push(`${name}:intro`)

      for (const section of doc.sections) {
        if (PLACEHOLDER_PATTERN.test(section.heading)) {
          hits.push(`${name}#${section.id}:heading`)
        }
        section.paragraphs.forEach((paragraph, index) => {
          if (PLACEHOLDER_PATTERN.test(paragraph)) {
            hits.push(`${name}#${section.id}:paragraph[${index}]`)
          }
        })
        section.bullets?.forEach((bullet, index) => {
          if (PLACEHOLDER_PATTERN.test(bullet)) {
            hits.push(`${name}#${section.id}:bullet[${index}]`)
          }
        })
      }

      expect(hits).toEqual([])
    },
  )
})

describe('the legal pages name no vendor', () => {
  it.each(ALL_LEGAL_DOCS)('$name describes its providers by category', ({ name, doc }) => {
    const hits: string[] = []

    if (VENDOR_NAME_PATTERN.test(doc.title)) hits.push(`${name}:title`)
    if (VENDOR_NAME_PATTERN.test(doc.intro)) hits.push(`${name}:intro`)

    for (const section of doc.sections) {
      if (VENDOR_NAME_PATTERN.test(section.heading)) {
        hits.push(`${name}#${section.id}:heading`)
      }
      section.paragraphs.forEach((paragraph, index) => {
        if (VENDOR_NAME_PATTERN.test(paragraph)) {
          hits.push(`${name}#${section.id}:paragraph[${index}]`)
        }
      })
      section.bullets?.forEach((bullet, index) => {
        if (VENDOR_NAME_PATTERN.test(bullet)) {
          hits.push(`${name}#${section.id}:bullet[${index}]`)
        }
      })
    }

    expect(hits).toEqual([])
  })
})

describe('LEGAL_ENTITY', () => {
  it('has non-empty name, governingLaw.en/ar, and courts.en/ar', () => {
    expect(LEGAL_ENTITY.name.trim().length).toBeGreaterThan(0)
    expect(LEGAL_ENTITY.governingLaw.en.trim().length).toBeGreaterThan(0)
    expect(LEGAL_ENTITY.governingLaw.ar.trim().length).toBeGreaterThan(0)
    expect(LEGAL_ENTITY.courts.en.trim().length).toBeGreaterThan(0)
    expect(LEGAL_ENTITY.courts.ar.trim().length).toBeGreaterThan(0)
  })
})
