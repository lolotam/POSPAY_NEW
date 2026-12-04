import { Building2, Coins, Heart, Languages, Layers, Lightbulb, Shield, Store, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'
import { Band } from '@/components/landing/page/Band'
import { FeatureGrid, type FeatureGridItem } from '@/components/landing/page/FeatureGrid'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { PageHero } from '@/components/landing/page/PageHero'
import { SectionHead } from '@/components/landing/page/SectionHead'

/** The icon of every fact, in the order the dictionary lists them. */
const FACT_ICONS: ReactNode[] = [
  <Layers key="platform" size={20} />,
  <Building2 key="companies" size={20} />,
  <Store key="types" size={20} />,
  <Coins key="money" size={20} />,
  <Languages key="arabic" size={20} />,
]

/** The icon of every value, in the order the dictionary lists them. */
const VALUE_ICONS: ReactNode[] = [
  <Lightbulb key="innovation" size={20} />,
  <Heart key="customer" size={20} />,
  <Shield key="trust" size={20} />,
  <Zap key="simplicity" size={20} />,
]

/**
 * The about page.
 *
 * What PosPay is, the five things that follow from it and the values behind
 * it. No history, no numbers about customers and no promise the product does
 * not keep.
 */
export function AboutPage({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  const facts: FeatureGridItem[] = dictionary.about.facts.map((fact, index) => ({
    icon: FACT_ICONS[index],
    title: fact.title,
    text: fact.text,
  }))

  const values: FeatureGridItem[] = dictionary.about.values.map((value, index) => ({
    icon: VALUE_ICONS[index],
    title: value.title,
    text: value.text,
  }))

  return (
    <>
      <PageHero
        eyebrow={dictionary.about.eyebrow}
        title={dictionary.about.title}
        lead={dictionary.about.lead}
      />

      <Band tone="surface">
        <SectionHead title={dictionary.about.storyTitle} />
        <div className="lp-prose">
          {dictionary.about.story.map((paragraph) => (
            <Reveal key={paragraph}>
              <p>{paragraph}</p>
            </Reveal>
          ))}
        </div>
      </Band>

      <Band tone="paper-2">
        <SectionHead title={dictionary.about.factsTitle} />
        <FeatureGrid items={facts} />
      </Band>

      <Band tone="surface">
        <SectionHead title={dictionary.about.valuesTitle} />
        <FeatureGrid items={values} />
      </Band>

      <FinalBand locale={locale} />
    </>
  )
}

export default AboutPage
