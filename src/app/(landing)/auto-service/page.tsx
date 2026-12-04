import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { BusinessTypePage } from '@/components/landing/pages/BusinessTypePage'

export const metadata: Metadata = pageMetadata('ar', 'auto-service')

export default function AutoService() {
  return <BusinessTypePage locale="ar" type="auto-service" />
}
