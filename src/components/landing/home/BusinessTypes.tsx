'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowRight, Scissors, WashingMachine } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale, MoreBusinessTypeId } from '@/components/landing/i18n/types'
import { PinnedScenes, type PinnedScene } from '@/components/landing/motion/PinnedScenes'
import { Reveal } from '@/components/landing/motion/Reveal'
import { BusinessTypeMock } from '@/components/landing/page/BusinessTypeMock'
import { LandingImage } from '@/components/landing/page/LandingImage'

const MORE_TYPE_ICONS: Record<MoreBusinessTypeId, ReactNode> = {
  salon: <Scissors size={20} aria-hidden="true" />,
  laundry: <WashingMachine size={20} aria-hidden="true" />,
}

/**
 * The band that shows the five kinds of business.
 *
 * On a desktop the scene is pinned and the steps scroll it along; on a phone
 * the five scenes stack. The picture and the mock of every kind come from the
 * dictionary, so the home page and the page of the type show the same ones.
 * Under them, salons and laundries show as cards: they have no page of their own.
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

        <div className="lp-more-types">
          <Reveal>
            <h3 className="lp-more-types__title">{dictionary.types.more.title}</h3>
          </Reveal>

          <ul className="lp-more-types__grid">
            {dictionary.types.more.items.map((item) => (
              <li key={item.id} className="lp-card lp-feature">
                <span className="lp-feature__icon">{MORE_TYPE_ICONS[item.id]}</span>
                <h4 className="lp-feature__title">{item.label}</h4>
                <p className="lp-more-types__tagline">{item.tagline}</p>

                <ul className="lp-scene__claims">
                  {item.claims.map((claim) => (
                    <li key={claim} className="lp-claim">
                      <span className="lp-claim__mark" aria-hidden="true" />
                      <span>{claim}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

export default BusinessTypes
