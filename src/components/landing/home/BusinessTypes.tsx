'use client'

import Link from 'next/link'
import { useState } from 'react'
import {
  ArrowRight,
  Car,
  Monitor,
  Scissors,
  Shirt,
  ShoppingCart,
  Store,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type {
  BusinessTypeMockId,
  LandingLocale,
  MoreBusinessTypeId,
} from '@/components/landing/i18n/types'
import { PinnedScenes, type PinnedScene } from '@/components/landing/motion/PinnedScenes'
import { Reveal } from '@/components/landing/motion/Reveal'
import { MockPOS } from '@/components/landing/mockups'
import { BusinessTypeMock } from '@/components/landing/page/BusinessTypeMock'
import { LandingImage } from '@/components/landing/page/LandingImage'
import './trade-preview.css'

/**
 * The kinds of business the band shows, in the order it shows them.
 *
 * The salon comes first, then the restaurant, then the laundry, which is
 * shown as a retail example. The salon has a setup of its own, while the
 * laundry runs on the retail setup. Neither of the two has a page of its own
 * on this site, so neither of them carries a link to a detail page.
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

/** The kinds of business the band shows. */
type SceneId = (typeof SCENE_ORDER)[number]

/**
 * The screen the kinds without a page of their own show.
 *
 * The salon and the laundry both sell at a counter, so both show the point of
 * sale rather than a screen of another kind of business.
 */
const MORE_MOCKS: Record<MoreBusinessTypeId, BusinessTypeMockId> = {
  salon: 'pos',
  laundry: 'pos',
}

/**
 * The style a browser without scripts gets.
 *
 * The button opens the screen with a script, so a browser without one never
 * shows it.
 */
const NO_SCRIPT_STYLE = `<style>
.lp-root .lp-trade__toggle[data-slot='button'] { display: none; }
</style>`

/**
 * The kinds of business that get a point of sale of their own.
 *
 * They sell at a counter, so they show the point of sale with the
 * products of their trade instead of the products of a restaurant.
 */
const POS_TRADES = ['salon', 'laundry', 'retail'] as const

/** One of the kinds that get a point of sale of their own. */
type PosTrade = (typeof POS_TRADES)[number]

/** Whether the kind of business gets a point of sale of its own. */
function isPosTrade(trade: string): trade is PosTrade {
  return (POS_TRADES as readonly string[]).includes(trade)
}

/** The icon of every kind of business. */
const TRADE_ICONS: Record<SceneId, LucideIcon> = {
  retail: Store,
  restaurant: UtensilsCrossed,
  'auto-service': Wrench,
  supermarket: ShoppingCart,
  dealership: Car,
  salon: Scissors,
  laundry: Shirt,
}

/** One kind of business, as the band shows it. */
interface Scene {
  id: string
  /** The place of the kind in the order of the band. */
  index: number
  label: string
  tagline: string
  claims: string[]
  /** The icon of the trade. */
  icon: LucideIcon
  /** The picture of the scene and what it shows. */
  image: { name: string; alt: string }
  /** The screen the picture opens when the visitor asks for it. */
  mock: BusinessTypeMockId
  /** The label of the button that opens the screen. */
  previewLabel: string
  /** The label of the button that shows the picture again. */
  previewBackLabel: string
  /** The label of the link, for the kinds that have a page of their own. */
  linkLabel?: string
  /** The path that link leads to. */
  linkPath?: string
}

/**
 * The band that shows the kinds of business.
 *
 * On a desktop the scene is pinned and the steps scroll it along; on a phone
 * the scenes stack and the steps are the links that jump to them. The picture
 * and the claims of every kind come from the dictionary, so the home page and
 * the page of the type show the same ones.
 */
export function BusinessTypes({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  /** The scene of one kind of business, taken from the dictionary. */
  function buildScene(id: SceneId, index: number): Scene {
    const page = dictionary.types.items.find((item) => item.id === id)

    if (page) {
      const content = dictionary.businessTypes[page.id]

      return {
        id: page.id,
        index,
        label: page.label,
        tagline: page.tagline,
        claims: page.claims,
        icon: TRADE_ICONS[page.id],
        image: content.image,
        mock: content.mock,
        previewLabel: dictionary.types.previewLabel,
        previewBackLabel: dictionary.types.previewBackLabel,
        linkLabel: page.linkLabel,
        linkPath: `/${page.id}`,
      }
    }

    // The kinds without a page of their own carry no link.
    const kind = dictionary.types.more.items.find((item) => item.id === id)

    if (!kind) {
      throw new Error(`Unknown business type: ${id}`)
    }

    return {
      id: kind.id,
      index,
      label: kind.label,
      tagline: kind.tagline,
      claims: kind.claims,
      icon: TRADE_ICONS[kind.id],
      image: kind.image,
      mock: MORE_MOCKS[kind.id],
      previewLabel: dictionary.types.previewLabel,
      previewBackLabel: dictionary.types.previewBackLabel,
    }
  }

  const scenes: PinnedScene[] = SCENE_ORDER.map((id, index) => {
    const scene = buildScene(id, index)

    return {
      id: scene.id,
      label: scene.label,
      node: sceneNode(scene, locale),
    }
  })

  return (
    <section className="lp-band lp-band--paper lp-types-band">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.types.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.types.lead}</p>
        </Reveal>

        <PinnedScenes scenes={scenes} stepsLabel={dictionary.types.stepsLabel} />
      </div>

      <noscript dangerouslySetInnerHTML={{ __html: NO_SCRIPT_STYLE }} />
    </section>
  )
}

/**
 * One scene of the band.
 *
 * The picture carries the trade, the name of the trade sits above it and the
 * three claims of the kind sit under it, so the scene reads in one look.
 */
function sceneNode(scene: Scene, locale: LandingLocale) {
  const Icon = scene.icon

  return (
    <article className="lp-scene">
      <div className="lp-scene__visual">
        <div className="lp-scene__frame">
          <LandingImage
            name={scene.image.name}
            alt={scene.image.alt}
            width={1600}
            height={1200}
            sizes="(min-width: 1024px) 46vw, 100vw"
          />

          <TradePreview
            id={scene.mock}
            trade={scene.id}
            label={scene.previewLabel}
            backLabel={scene.previewBackLabel}
          />
        </div>
      </div>

      <div className="lp-scene__copy">
        <p className="lp-scene__eyebrow">
          <span className="lp-scene__index" aria-hidden="true">
            {String(scene.index + 1).padStart(2, '0')}
          </span>
          <Icon size={16} aria-hidden="true" />
          <span>{scene.label}</span>
        </p>

        <h3 className="lp-scene__title">{scene.tagline}</h3>

        <ul className="lp-scene__claims">
          {scene.claims.map((claim) => (
            <li key={claim} className="lp-claim">
              <span className="lp-claim__mark" aria-hidden="true" />
              <span>{claim}</span>
            </li>
          ))}
        </ul>

        {scene.linkLabel ? (
          <Link className="lp-scene__link" href={localizedHref(scene.linkPath ?? `/${scene.id}`, locale)}>
            <span>{scene.linkLabel}</span>
            <ArrowRight size={16} aria-hidden="true" className="rtl:-scale-x-100" />
          </Link>
        ) : null}
      </div>
    </article>
  )
}

/**
 * The screen of a kind of business, opened over its picture.
 *
 * The picture stays where it is; the button on it opens the screen of the
 * kind on a light layer, so the visitor sees the software of that kind
 * without leaving the band. The screen is only drawn while it is open.
 */
function TradePreview({
  id,
  trade,
  label,
  backLabel,
}: {
  id: BusinessTypeMockId
  /** The kind of business, so the screen can show its own products. */
  trade: string
  label: string
  backLabel: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <div className="lp-trade">
      <Button
        className="lp-trade__toggle"
        data-variant="secondary"
        aria-expanded={open}
        aria-controls={open ? `trade-preview-${trade}` : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Monitor size={16} aria-hidden="true" />
        <span>{open ? backLabel : label}</span>
      </Button>

      {open ? (
        <div className="lp-trade__layer" id={`trade-preview-${trade}`} dir="ltr" lang="en" role="group">
          <div className="lp-demo__screen">
            <div className="lp-demo__scale">
              {id === 'pos' && isPosTrade(trade) ? (
                <MockPOS trade={trade} />
              ) : (
                <BusinessTypeMock id={id} />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default BusinessTypes
