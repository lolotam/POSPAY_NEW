import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { PricingPage } from '@/components/landing/pages/PricingPage'

export const metadata: Metadata = pageMetadata('en', 'pricing')

export default function EnglishPricing() {
  return <PricingPage locale="en" />
}
