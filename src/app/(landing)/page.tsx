import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { HomePage } from '@/components/landing/home/HomePage'

export const metadata: Metadata = pageMetadata('ar', 'home')

export default function LandingHomePage() {
  return <HomePage locale="ar" />
}
