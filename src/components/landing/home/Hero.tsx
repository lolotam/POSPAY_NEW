import { Button } from '@ui-sdk/react/button'
import type { CSSProperties } from 'react'
import { formatAmount } from '@/components/landing/format'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Marquee } from '@/components/landing/motion/Marquee'
import { Reveal } from '@/components/landing/motion/Reveal'
import { LandingImage } from '@/components/landing/page/LandingImage'
import { appHref } from '@/components/landing/shell/app'
import { ReceiptCard } from './ReceiptCard'

/** The headline is written as two sentences, one under the other. */
function headlineLines(headline: string): string[] {
  const breakAt = headline.indexOf('. ')
  if (breakAt === -1) return [headline]

  return [headline.slice(0, breakAt + 1), headline.slice(breakAt + 2)]
}

/**
 * The first band of the landing site.
 *
 * The promise, the two doors into the product and the picture that shows the
 * counter it all starts at.
 */
export function Hero({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const lines = headlineLines(dictionary.hero.headline)

  return (
    <section className="lp-band lp-band--paper">
      <div className="lp-inner">
        <div className="lp-hero">
          <div>
            <Reveal>
              <p className="lp-eyebrow lp-hero__eyebrow">{dictionary.hero.eyebrow}</p>
            </Reveal>

            <h1 className="lp-display lp-hero__headline">
              {lines.map((line, index) => (
                <span
                  key={line}
                  className="lp-hero__line"
                  style={{ '--lp-i': index } as CSSProperties}
                >
                  {line}
                </span>
              ))}
            </h1>

            <Reveal>
              <p className="lp-lead lp-hero__lead">{dictionary.hero.lead}</p>
            </Reveal>

            <Reveal>
              <div className="lp-hero__actions">
                <Button data-variant="accent" data-size="lg" render={<a href={appHref('/register')} />}>
                  {dictionary.hero.primaryCta}
                </Button>
                <Button
                  data-variant="secondary"
                  data-size="lg"
                  render={<a href={localizedHref('/features', locale)} />}
                >
                  {dictionary.hero.secondaryCta}
                </Button>
              </div>
            </Reveal>

            <Reveal>
              <p className="lp-hero__trust">{dictionary.hero.trustLine}</p>
            </Reveal>
          </div>

          <div className="lp-hero__visual">
            <Reveal>
              <div className="lp-hero__frame">
                <LandingImage
                  name="hero-counter"
                  alt={dictionary.images.hero}
                  width={1600}
                  height={1067}
                  sizes="(min-width: 1024px) 46vw, 100vw"
                  priority
                />
              </div>
            </Reveal>

            <ReceiptCard
              className="lp-hero__receipt"
              title={dictionary.hero.receiptTitle}
              totalLabel={dictionary.hero.receiptTotalLabel}
              total={formatAmount(
                dictionary.money.exampleFils,
                dictionary.money.currencyLabel,
              )}
            />

            <p className="lp-hero__switch">
              <span>{dictionary.hero.companySwitchLabel}</span>
              <span>{dictionary.companies.companies[0].name}</span>
            </p>
          </div>
        </div>

        <Marquee
          className="lp-hero__marquee"
          pauseLabel={dictionary.hero.marqueePause}
          playLabel={dictionary.hero.marqueePlay}
          items={dictionary.hero.marquee.map((fact) => (
            <span key={fact} className="lp-chip">
              {fact}
            </span>
          ))}
        />
      </div>
    </section>
  )
}

export default Hero
