import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { LegalPage } from '@/components/landing/legal/LegalPage'

export const metadata: Metadata = pageMetadata('en', 'privacy')

export default function EnglishPrivacy() {
  return <LegalPage locale="en" kind="privacy" />
}
