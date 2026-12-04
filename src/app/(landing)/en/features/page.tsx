import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { FeaturesPage } from '@/components/landing/pages/FeaturesPage'

export const metadata: Metadata = pageMetadata('en', 'features')

export default function EnglishFeatures() {
  return <FeaturesPage locale="en" />
}
