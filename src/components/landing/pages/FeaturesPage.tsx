import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Band } from '@/components/landing/page/Band'
import { FeatureGroups } from '@/components/landing/page/FeatureGroups'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { PageHero } from '@/components/landing/page/PageHero'
import { SectionHead } from '@/components/landing/page/SectionHead'

/**
 * The features page.
 *
 * Every module of the product, one after the other, with the sentence that
 * introduces it and the bullets it lists.
 */
export function FeaturesPage({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  return (
    <>
      <PageHero
        eyebrow={dictionary.features.eyebrow}
        title={dictionary.features.title}
        lead={dictionary.features.lead}
      />

      <Band tone="surface">
        <SectionHead title={dictionary.features.groupsTitle} />
        <FeatureGroups groups={dictionary.features.groups} />
      </Band>

      <FinalBand locale={locale} />
    </>
  )
}

export default FeaturesPage
