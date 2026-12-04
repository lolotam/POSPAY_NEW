import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('en', 'retail')

export default function EnglishRetail() {
  return <BusinessTypePage locale="en" type="retail" />
}
