import type { LandingLocale } from '@/components/landing/i18n/types'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { ArabicFirst } from './ArabicFirst'
import { BusinessTypes } from './BusinessTypes'
import { Companies } from './Companies'
import { Faq } from './Faq'
import { Hero } from './Hero'
import { Modules } from './Modules'
import { Money } from './Money'
import { ScrollStage } from './ScrollStage'
import { Start } from './Start'
import './showcase.css'

/**
 * The home page of the landing site.
 *
 * The bands run from the promise to the first sale: the hero, the account and
 * its companies, the kinds of business, the modules and the screens they
 * open, the money, the Arabic interface, the steps, the questions and the
 * closing band.
 */
export function HomePage({
  locale,
  annualAmount,
}: {
  locale: LandingLocale
  annualAmount: string | null
}) {
  return (
    <ScrollStage>
      <Hero locale={locale} />
      <Companies locale={locale} />
      <BusinessTypes locale={locale} />
      <Modules locale={locale} />
      <Money locale={locale} />
      <ArabicFirst locale={locale} />
      <Start locale={locale} annualAmount={annualAmount} />
      <Faq locale={locale} />
      <FinalBand locale={locale} />
    </ScrollStage>
  )
}

export default HomePage
