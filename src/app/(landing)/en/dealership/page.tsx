import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('en', 'dealership')

export default function EnglishDealership() {
  return <BusinessTypePage locale="en" type="dealership" />
}
