import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('ar', 'dealership')

export default function Dealership() {
  return <BusinessTypePage locale="ar" type="dealership" />
}
