import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { HomePage } from '@/components/landing/home/HomePage'
import { getLandingAnnualAmount } from '@/components/landing/page/annual-plan'

export const metadata: Metadata = pageMetadata('ar', 'home')

/** The landing copy refreshes every five minutes, so a moved price shows up. */
export const revalidate = 300

export default async function LandingHomePage() {
  const annualAmount = await getLandingAnnualAmount()

  return <HomePage locale="ar" annualAmount={annualAmount} />
}
