'use client'

import { useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { formatAmount } from '@/components/landing/format'
import { getDictionary } from '@/components/landing/i18n'
import { dirOf } from '@/components/landing/i18n/locale'
import type { LandingDictionary, LandingLocale } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'

/** The small card that is shown in both directions. */
function DirectionCard({
  locale,
  dictionary,
}: {
  locale: LandingLocale
  dictionary: LandingDictionary
}) {
  const dir = dirOf(locale)

  return (
    <div className="lp-card lp-direction__card" dir={dir} lang={locale} data-dir={dir}>
      <span className="lp-direction__label">
        {locale === 'ar' ? dictionary.arabic.rtlLabel : dictionary.arabic.ltrLabel}
      </span>
      <p className="lp-direction__title">{dictionary.arabic.cardTitle}</p>
      <p className="lp-section__lead">{dictionary.arabic.cardItem}</p>
      <p className="lp-receipt__total">
        <span>{dictionary.arabic.cardTotalLabel}</span>
        <span className="lp-num">
          {formatAmount(dictionary.money.exampleFils, dictionary.money.currencyLabel)}
        </span>
      </p>
    </div>
  )
}

/**
 * The band that shows the Arabic interface first.
 *
 * The same card is shown twice, right to left and left to right, and the
 * switch turns them around. The note under it says plainly what is built
 * today and what is not.
 */
export function ArabicFirst({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const arabic = getDictionary('ar')
  const english = getDictionary('en')
  const [flipped, setFlipped] = useState(false)

  const cards = flipped
    ? [
        { locale: 'en' as LandingLocale, dictionary: english },
        { locale: 'ar' as LandingLocale, dictionary: arabic },
      ]
    : [
        { locale: 'ar' as LandingLocale, dictionary: arabic },
        { locale: 'en' as LandingLocale, dictionary: english },
      ]

  return (
    <section className="lp-band lp-band--paper-2">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.arabic.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.arabic.lead}</p>
        </Reveal>

        <div className="lp-direction">
          {cards.map((card) => (
            <Reveal key={card.locale}>
              <DirectionCard locale={card.locale} dictionary={card.dictionary} />
            </Reveal>
          ))}
        </div>

        <Reveal>
          <button
            type="button"
            className="lp-direction__switch"
            aria-label={dictionary.arabic.switchLabel}
            onClick={() => setFlipped((value) => !value)}
          >
            <ArrowLeftRight size={16} aria-hidden="true" />
            <span>{dictionary.arabic.switchLabel}</span>
          </button>
        </Reveal>

        <Reveal>
          <p className="lp-note">{dictionary.arabic.honestNote}</p>
        </Reveal>
      </div>
    </section>
  )
}

export default ArabicFirst
