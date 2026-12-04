import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { LegalPage } from '@/components/landing/legal/LegalPage'

export const metadata: Metadata = pageMetadata('ar', 'privacy')

export default function Privacy() {
  return <LegalPage locale="ar" kind="privacy" />
}
