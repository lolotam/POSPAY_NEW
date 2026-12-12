import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { SalonPage } from '@/components/landing/salon/SalonPage'

export const metadata: Metadata = pageMetadata('en', 'salon')

export default function EnglishSalon() {
  return <SalonPage locale="en" />
}
