import { Boxes, Mail } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Band } from '@/components/landing/page/Band'
import { FaqList } from '@/components/landing/page/FaqList'
import { FeatureGrid, type FeatureGridItem } from '@/components/landing/page/FeatureGrid'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { OfferCard } from '@/components/landing/page/OfferCard'
import { PageHero } from '@/components/landing/page/PageHero'
import { Reveal } from '@/components/landing/motion/Reveal'
import { SectionHead } from '@/components/landing/page/SectionHead'

/** The icon of every line of what the subscription includes. */
const INCLUDED_ICONS = [<Boxes key="modules" size={20} />, <Mail key="support" size={20} />]

/**
 * The pricing page.
 *
 * The offer, what the subscription includes and the questions around it. The
 * yearly plan is stated on it, activated by our team; the price of the plan
 * is read by the route and given to the offer card.
 */
export function PricingPage({
  locale,
  annualAmount,
}: {
  locale: LandingLocale
  annualAmount: string | null
}) {
  const dictionary = getDictionary(locale)

  const included: FeatureGridItem[] = dictionary.pricing.included.map((item, index) => ({
    icon: INCLUDED_ICONS[index],
    title: item.title,
    text: item.text,
  }))

  return (
    <>
      <PageHero
        eyebrow={dictionary.pricing.eyebrow}
        title={dictionary.pricing.title}
        lead={dictionary.pricing.lead}
      />

      <Band tone="surface">
        <Reveal>
          <OfferCard locale={locale} annualAmount={annualAmount} />
        </Reveal>
      </Band>

      <Band tone="paper-2">
        <SectionHead
          title={dictionary.pricing.includedTitle}
          lead={dictionary.pricing.includedLead}
        />
        <FeatureGrid items={included} />
      </Band>

      <Band tone="surface">
        <SectionHead title={dictionary.pricing.faqTitle} lead={dictionary.pricing.faqLead} />
        <FaqList items={dictionary.pricing.faq} />
      </Band>

      <FinalBand locale={locale} />
    </>
  )
}

export default PricingPage
