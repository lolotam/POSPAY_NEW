import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('ar', 'retail')

export default function Retail() {
  return <BusinessTypePage locale="ar" type="retail" />
}
