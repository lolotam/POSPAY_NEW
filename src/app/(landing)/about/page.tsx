import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { AboutPage } from '@/components/landing/pages/AboutPage'

export const metadata: Metadata = pageMetadata('ar', 'about')

export default function About() {
  return <AboutPage locale="ar" />
}
