import {
  Brain,
  Clock,
  Package,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { getDictionary } from '@/components/landing/i18n'
import type { BusinessTypeId, LandingLocale } from '@/components/landing/i18n/types'
import { Band } from '@/components/landing/page/Band'
import { BusinessTypeMock } from '@/components/landing/page/BusinessTypeMock'
import { FaqList } from '@/components/landing/page/FaqList'
import { FeatureGrid, type FeatureGridItem } from '@/components/landing/page/FeatureGrid'
import { FeatureGroups } from '@/components/landing/page/FeatureGroups'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { LandingImage } from '@/components/landing/page/LandingImage'
import { PageHero } from '@/components/landing/page/PageHero'
import { SectionHead } from '@/components/landing/page/SectionHead'

/** The icon of every highlight, in the order the dictionary lists them. */
const HIGHLIGHT_ICONS: Record<BusinessTypeId, ReactNode[]> = {
  retail: [
    <Package key="reorder" size={20} />,
    <TrendingUp key="trends" size={20} />,
    <Sparkles key="customers" size={20} />,
  ],
  restaurant: [
    <TrendingUp key="sales" size={20} />,
    <Clock key="waste" size={20} />,
    <Sparkles key="peak" size={20} />,
  ],
  supermarket: [
    <Brain key="sales" size={20} />,
    <ShieldCheck key="expiry" size={20} />,
    <Sparkles key="pricing" size={20} />,
  ],
  'auto-service': [
    <Settings key="patterns" size={20} />,
    <Package key="parts" size={20} />,
    <TrendingUp key="revenue" size={20} />,
  ],
  dealership: [
    <Settings key="patterns" size={20} />,
    <Users key="customers" size={20} />,
    <TrendingUp key="revenue" size={20} />,
  ],
}

/**
 * The page of one kind of business.
 *
 * The five pages share this one component; the words, the picture and the mock
 * come from the dictionary entry of the type, so a page changes when its
 * content changes and nothing else.
 */
export function BusinessTypePage({
  locale,
  type,
}: {
  locale: LandingLocale
  type: BusinessTypeId
}) {
  const dictionary = getDictionary(locale)
  const content = dictionary.businessTypes[type]

  const highlights: FeatureGridItem[] = content.highlights.map((highlight, index) => ({
    icon: HIGHLIGHT_ICONS[type][index],
    title: highlight.title,
    text: highlight.text,
  }))

  return (
    <>
      <PageHero
        eyebrow={content.hero.eyebrow}
        title={content.hero.title}
        lead={content.hero.lead}
        image={
          <div className="lp-page-hero__media">
            <div className="lp-scene__frame">
              <LandingImage
                name={content.image.name}
                alt={content.image.alt}
                width={1600}
                height={1200}
                sizes="(min-width: 1024px) 46vw, 100vw"
                priority
              />
            </div>

            <div className="lp-scene__mock" dir="ltr" aria-hidden="true">
              <div className="lp-scene__mock-inner">
                <BusinessTypeMock id={content.mock} />
              </div>
            </div>
          </div>
        }
      />

      <Band tone="paper-2">
        <SectionHead title={content.featuresTitle} lead={content.featuresLead} />
        <FeatureGroups groups={content.featureGroups} />
      </Band>

      <Band tone="surface">
        <SectionHead title={content.highlightsTitle} />
        <FeatureGrid items={highlights} />
      </Band>

      <Band tone="paper-2">
        <SectionHead title={dictionary.faq.title} lead={dictionary.faq.lead} />
        <FaqList items={dictionary.faq.items} />
      </Band>

      <FinalBand locale={locale} />
    </>
  )
}

export default BusinessTypePage
