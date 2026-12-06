'use client'

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { BusinessTypeMockId, LandingLocale } from '@/components/landing/i18n/types'
import { PinnedScenes, type PinnedScene } from '@/components/landing/motion/PinnedScenes'
import { Reveal } from '@/components/landing/motion/Reveal'
import { BusinessTypeMock } from '@/components/landing/page/BusinessTypeMock'
import { LandingImage } from '@/components/landing/page/LandingImage'

/**
 * The kinds of business the band shows, in the order it shows them.
 *
 * Salons and laundries sit among the kinds that have a page of their own:
 * they have no page and no mock, so their scene shows the picture, the
 * claims and nothing else.
 */
const SCENE_ORDER = [
  'salon',
  'restaurant',
  'laundry',
  'retail',
  'supermarket',
  'auto-service',
  'dealership',
] as const

/** One kind of business, as the band shows it. */
interface Scene {
  id: string
  label: string
  tagline: string
  claims: string[]
  /** The picture of the scene and what it shows. */
  image: { name: string; alt: string }
  /** The screen of the kind, for the kinds that have one. */
  mock?: BusinessTypeMockId
  /** The link to the page of the kind, for the kinds that have one. */
  linkLabel?: string
}

/**
 * The band that shows the kinds of business.
 *
 * On a desktop the scene is pinned and the steps scroll it along; on a phone
 * the scenes stack. The picture and the mock of every kind come from the
 * dictionary, so the home page and the page of the type show the same ones.
 */
export function BusinessTypes({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  /** The scene of one kind of business, taken from the dictionary. */
  function buildScene(id: string): Scene {
    const page = dictionary.types.items.find((item) => item.id === id)

    if (page) {
      const content = dictionary.businessTypes[page.id]

      return {
        id: page.id,
        label: page.label,
        tagline: page.tagline,
        claims: page.claims,
        image: content.image,
        mock: content.mock,
        linkLabel: page.linkLabel,
      }
    }

    const kind = dictionary.types.more.items.find((item) => item.id === id)

    if (!kind) {
      throw new Error(`Unknown business type: ${id}`)
    }

    return {
      id: kind.id,
      label: kind.label,
      tagline: kind.tagline,
      claims: kind.claims,
      image: kind.image,
    }
  }

  const scenes: PinnedScene[] = SCENE_ORDER.map((id) => {
    const scene = buildScene(id)

    return {
      id: scene.id,
      label: scene.label,
      node: sceneNode(scene, locale),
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

/**
 * One scene of the band.
 *
 * The mock screen and the link to the page of the kind are drawn only for the
 * kinds that have them; the others show the picture, the title and the claims
 * alone.
 */
function sceneNode(scene: Scene, locale: LandingLocale) {
  return (
    <div className="lp-scene">
      <div className="lp-scene__visual">
        <div className="lp-scene__frame">
          <LandingImage
            name={scene.image.name}
            alt={scene.image.alt}
            width={1600}
            height={1200}
            sizes="(min-width: 1024px) 46vw, 100vw"
          />
        </div>
      </div>

      <div className="lp-scene__copy">
        <h3 className="lp-scene__title">{scene.label}</h3>
        <p className="lp-section__lead">{scene.tagline}</p>

        <ul className="lp-scene__claims">
          {scene.claims.map((claim) => (
            <li key={claim} className="lp-claim">
              <span className="lp-claim__mark" aria-hidden="true" />
              <span>{claim}</span>
            </li>
          ))}
        </ul>

        {scene.mock ? (
          <div className="lp-scene__mock" dir="ltr" aria-hidden="true">
            <div className="lp-scene__mock-inner">
              <BusinessTypeMock id={scene.mock} />
            </div>
          </div>
        ) : null}

        {scene.linkLabel ? (
          <Link className="lp-scene__link" href={localizedHref(`/${scene.id}`, locale)}>
            <span>{scene.linkLabel}</span>
            <ArrowRight size={16} aria-hidden="true" className="rtl:-scale-x-100" />
          </Link>
        ) : null}
      </div>
    </div>
  )
}

export default BusinessTypes
