/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'

import { privacyAr } from '@/components/landing/legal/privacy.ar'
import { privacyEn } from '@/components/landing/legal/privacy.en'
import { termsAr } from '@/components/landing/legal/terms.ar'
import { termsEn } from '@/components/landing/legal/terms.en'
import { legalText, legalValues } from '@/components/landing/legal/values'
import { LEGAL_ENTITY } from '@/lib/config/legal'

const repoRoot = process.cwd()

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8')
}

const LEGAL_SOURCES = [
  'src/app/(auth)/register/_components/LegalModal.tsx',
  'src/lib/config/legal.ts',
  'src/components/landing/legal/terms.en.ts',
  'src/components/landing/legal/terms.ar.ts',
  'src/components/landing/legal/privacy.en.ts',
  'src/components/landing/legal/privacy.ar.ts',
]

// The legal text of the register modal moved to the messages of the auth
// namespace in station 2.6, so the copy it renders is checked there.
const AUTH_MESSAGES_EN = 'messages/en/auth.json'
const AUTH_MESSAGES_AR = 'messages/ar/auth.json'

describe('the legal text names Kuwait, never Sri Lanka', () => {
  it.each(LEGAL_SOURCES)('%s mentions no Sri Lanka', (relativePath) => {
    expect(readSource(relativePath)).not.toMatch(/sri\s*lanka/i)
  })

  it.each([AUTH_MESSAGES_EN, AUTH_MESSAGES_AR])('%s mentions no Sri Lanka', (relativePath) => {
    const source = readSource(relativePath)

    expect(source).not.toMatch(/sri\s*lanka/i)
    expect(source).not.toMatch(/سري\s*لانكا/i)
  })

  it('the register legal modal names the State of Kuwait and its courts', () => {
    // The copy of the modal lives in the messages of the auth namespace
    // since station 2.6, in both languages.
    const english = readSource(AUTH_MESSAGES_EN)

    expect(english).toMatch(/laws of the State of Kuwait/i)
    expect(english).toMatch(/courts of the State of Kuwait/i)

    const arabic = readSource(AUTH_MESSAGES_AR)

    expect(arabic).toMatch(/قوانين دولة الكويت/)
    expect(arabic).toMatch(/محاكم دولة الكويت/)
  })

  it('the legal config names the State of Kuwait in both languages', () => {
    expect(LEGAL_ENTITY.governingLaw.en).toMatch(/State of Kuwait/i)
    expect(LEGAL_ENTITY.courts.en).toMatch(/courts of the State of Kuwait/i)
    expect(LEGAL_ENTITY.governingLaw.ar).toMatch(/الكويت/)
    expect(LEGAL_ENTITY.courts.ar).toMatch(/الكويت/)
  })

  it('the rendered legal pages resolve the governing law to Kuwait', () => {
    const enValues = legalValues('en')
    const arValues = legalValues('ar')

    const enGoverningLaw = termsEn.sections
      .find((section) => section.id === 'governing-law')
      ?.paragraphs.map((paragraph) => legalText(paragraph, enValues).join(''))
      .join(' ')

    const arGoverningLaw = termsAr.sections
      .find((section) => section.id === 'governing-law')
      ?.paragraphs.map((paragraph) => legalText(paragraph, arValues).join(''))
      .join(' ')

    expect(enGoverningLaw).toBeTruthy()
    expect(enGoverningLaw).toMatch(/State of Kuwait/i)
    expect(enGoverningLaw).not.toMatch(/sri\s*lanka/i)

    expect(arGoverningLaw).toBeTruthy()
    expect(arGoverningLaw).toMatch(/الكويت/)
    expect(arGoverningLaw).not.toMatch(/سري\s*لانكا/i)
  })

  it('every legal document is free of Sri Lanka in both languages', () => {
    const documents = [privacyAr, privacyEn, termsAr, termsEn]

    for (const document of documents) {
      const text = [
        document.title,
        document.intro,
        ...document.sections.flatMap((section) => [
          section.heading,
          ...section.paragraphs,
          ...(section.bullets ?? []),
        ]),
      ].join(' ')

      expect(text).not.toMatch(/sri\s*lanka/i)
      expect(text).not.toMatch(/سري\s*لانكا/i)
    }
  })
})
