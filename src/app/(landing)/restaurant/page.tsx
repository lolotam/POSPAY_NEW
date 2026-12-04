import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('ar', 'restaurant')

export default function Restaurant() {
  return <BusinessTypePage locale="ar" type="restaurant" />
}
