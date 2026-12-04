import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { AboutPage } from '@/components/landing/pages/AboutPage'

export const metadata: Metadata = pageMetadata('en', 'about')

export default function EnglishAbout() {
  return <AboutPage locale="en" />
}
