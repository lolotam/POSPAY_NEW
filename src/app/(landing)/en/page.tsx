import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { HomePage } from '@/components/landing/home/HomePage'

export const metadata: Metadata = pageMetadata('en', 'home')

export default function EnglishHomePage() {
  return <HomePage locale="en" />
}
