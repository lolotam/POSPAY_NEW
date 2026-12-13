import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { PricingPage } from '@/components/landing/pages/PricingPage'
import { getLandingAnnualAmount } from '@/components/landing/page/annual-plan'

export const metadata: Metadata = pageMetadata('en', 'pricing')

/** The landing copy refreshes every five minutes, so a moved price shows up. */
export const revalidate = 300

export default async function EnglishPricing() {
  const annualAmount = await getLandingAnnualAmount()

  return <PricingPage locale="en" annualAmount={annualAmount} />
}
