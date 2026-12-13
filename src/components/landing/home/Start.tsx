import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Reveal, RevealGroup } from '@/components/landing/motion/Reveal'
import { OfferCard } from '@/components/landing/page/OfferCard'

/**
 * The band that shows the three steps to the first sale and the offer.
 */
export function Start({
  locale,
  annualAmount,
}: {
  locale: LandingLocale
  annualAmount: string | null
}) {
  const dictionary = getDictionary(locale)

  return (
    <section className="lp-band lp-band--paper">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.start.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.start.lead}</p>
        </Reveal>

        <RevealGroup className="lp-steps">
          {dictionary.start.steps.map((step, index) => (
            <Reveal key={step.title} className="lp-card lp-step">
              <span className="lp-step__number">{index + 1}</span>
              <h3 className="lp-step__title">{step.title}</h3>
              <p className="lp-section__lead">{step.body}</p>
            </Reveal>
          ))}
        </RevealGroup>

        <Reveal>
          <OfferCard locale={locale} annualAmount={annualAmount} />
        </Reveal>
      </div>
    </section>
  )
}

export default Start
