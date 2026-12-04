import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { FeaturesPage } from '@/components/landing/pages/FeaturesPage'

export const metadata: Metadata = pageMetadata('ar', 'features')

export default function Features() {
  return <FeaturesPage locale="ar" />
}
