import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { PricingPage } from '@/components/landing/pages/PricingPage'
import { getLandingAnnualAmount } from '@/components/landing/page/annual-plan'

export const metadata: Metadata = pageMetadata('ar', 'pricing')

/** The landing copy refreshes every five minutes, so a moved price shows up. */
export const revalidate = 300

export default async function Pricing() {
  const annualAmount = await getLandingAnnualAmount()

  return <PricingPage locale="ar" annualAmount={annualAmount} />
}
