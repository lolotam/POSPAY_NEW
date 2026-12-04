import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { LegalPage } from '@/components/landing/legal/LegalPage'

export const metadata: Metadata = pageMetadata('en', 'terms')

export default function EnglishTerms() {
  return <LegalPage locale="en" kind="terms" />
}
