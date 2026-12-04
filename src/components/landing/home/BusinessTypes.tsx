'use client'

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { PinnedScenes, type PinnedScene } from '@/components/landing/motion/PinnedScenes'
import { Reveal } from '@/components/landing/motion/Reveal'
import { BusinessTypeMock } from '@/components/landing/page/BusinessTypeMock'
import { LandingImage } from '@/components/landing/page/LandingImage'

/**
 * The band that shows the five kinds of business.
 *
 * On a desktop the scene is pinned and the steps scroll it along; on a phone
 * the five scenes stack. The picture and the mock of every kind come from the
 * dictionary, so the home page and the page of the type show the same ones.
 */
export function BusinessTypes({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  const scenes: PinnedScene[] = dictionary.types.items.map((item) => {
    const content = dictionary.businessTypes[item.id]

    return {
      id: item.id,
      label: item.label,
      node: (
        <div className="lp-scene">
          <div className="lp-scene__visual">
            <div className="lp-scene__frame">
              <LandingImage
                name={content.image.name}
                alt={content.image.alt}
                width={1600}
                height={1200}
                sizes="(min-width: 1024px) 46vw, 100vw"
              />
            </div>
          </div>

          <div className="lp-scene__copy">
            <h3 className="lp-scene__title">{item.label}</h3>
            <p className="lp-section__lead">{item.tagline}</p>

            <ul className="lp-scene__claims">
              {item.claims.map((claim) => (
                <li key={claim} className="lp-claim">
                  <span className="lp-claim__mark" aria-hidden="true" />
                  <span>{claim}</span>
                </li>
              ))}
            </ul>

            <div className="lp-scene__mock" dir="ltr" aria-hidden="true">
              <div className="lp-scene__mock-inner">
                <BusinessTypeMock id={content.mock} />
              </div>
            </div>

            <Link className="lp-scene__link" href={localizedHref(`/${item.id}`, locale)}>
              <span>{item.linkLabel}</span>
              <ArrowRight size={16} aria-hidden="true" className="rtl:-scale-x-100" />
            </Link>
          </div>
        </div>
      ),
    }
  })

  return (
    <section className="lp-band lp-band--paper">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.types.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.types.lead}</p>
        </Reveal>

        <PinnedScenes scenes={scenes} stepsLabel={dictionary.types.stepsLabel} />
      </div>
    </section>
  )
}

export default BusinessTypes
