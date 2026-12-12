import { Button } from '@ui-sdk/react/button'
import { ArrowRight, Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { formatAmount } from '@/components/landing/format'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Marquee } from '@/components/landing/motion/Marquee'
import { Reveal } from '@/components/landing/motion/Reveal'
import { appHref } from '@/components/landing/shell/app'
import { Printer } from './Printer'
import './counter.css'
import './pointer.css'

/** The headline is written as two sentences, one under the other. */
function headlineLines(headline: string): string[] {
  const breakAt = headline.indexOf('. ')

  if (breakAt === -1) return [headline]

  return [headline.slice(0, breakAt + 1), headline.slice(breakAt + 2)]
}

/**
 * The first band of the landing site.
 *
 * The promise on one side, the machine that prints the promise on the other:
 * an orange printer with the slip of the company coming out of its slot,
 * standing on the counter of a coffee shop in the evening.
 *
 * The photograph is a layer of its own under the copy, and the chapter is
 * the one of ScrollCraft: the engine writes --sc-p on the section, and the
 * slip of the paper prints with it while the counter stays in place. The
 * ticker of the facts is not part of the picture: it follows the section in
 * its own cream band.
 */
export function Hero({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const lines = headlineLines(dictionary.hero.headline)
  const company = dictionary.companies.companies[0]
  const printedModules = dictionary.modules.tabs
    .filter((tab) => tab.id === 'inventory' || tab.id === 'accounting' || tab.id === 'marketing')
    .map((tab) => tab.label)

  return (
    <>
      <section className="lp-band lp-band--paper lp-hero--home" data-sc-act="flow">
        <div className="lp-counter-track">
          <div className="lp-counter-stage" data-sc-spotlight="">
            <div className="lp-counter-photo" aria-hidden="true" />
            <div className="lp-counter-scrim" aria-hidden="true" />

            <div className="lp-inner">
              <div className="lp-hero">
                <div className="lp-hero__copy">
                  <Reveal>
                    <p className="lp-eyebrow lp-hero__eyebrow">
                      <span className="lp-hero__eyebrow-mark" aria-hidden="true">
                        <svg viewBox="0 0 16 16" width="16" height="16" focusable="false">
                          <path
                            d="M8 0.5 9.4 6.6 15.5 8 9.4 9.4 8 15.5 6.6 9.4 0.5 8 6.6 6.6Z"
                            fill="currentColor"
                          />
                        </svg>
                      </span>
                      <span className="lp-hero__eyebrow-rule" aria-hidden="true" />
                      <span>{dictionary.hero.eyebrow}</span>
                    </p>
                  </Reveal>

                  <h1 className="lp-display lp-hero__headline">
                    {lines.map((line, index) => (
                      <span
                        key={line}
                        className={
                          index === 0
                            ? 'lp-hero__line lp-hero__line--ink'
                            : 'lp-hero__line lp-hero__line--accent'
                        }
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
                      <Button
                        data-variant="accent"
                        data-size="lg"
                        render={<a href={appHref('/register')} />}
                      >
                        <span>{dictionary.hero.primaryCta}</span>
                        <ArrowRight
                          size={18}
                          aria-hidden="true"
                          className="lp-hero__cta-arrow"
                        />
                      </Button>
                      <Button
                        data-variant="secondary"
                        data-size="lg"
                        render={<a href={localizedHref('/features', locale)} />}
                      >
                        <span>{dictionary.hero.secondaryCta}</span>
                        <ArrowRight
                          size={18}
                          aria-hidden="true"
                          className="lp-hero__cta-arrow lp-hero__cta-arrow--secondary"
                        />
                      </Button>
                    </div>
                  </Reveal>

                  <Reveal>
                    <p className="lp-hero__trust">
                      <Check
                        size={16}
                        aria-hidden="true"
                        className="lp-hero__trust-mark"
                      />
                      <span>{dictionary.hero.trustLine}</span>
                    </p>
                  </Reveal>
                </div>

                <div className="lp-hero__visual">
                  <div className="lp-hero__printer">
                    <Printer
                      companyName={company.name}
                      title={dictionary.hero.receiptTitle}
                      totalLabel={dictionary.hero.receiptTotalLabel}
                      total={formatAmount(
                        dictionary.money.exampleFils,
                        dictionary.money.currencyLabel,
                      )}
                      label={dictionary.hero.companySwitchLabel}
                      printedLabels={printedModules}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="lp-hero__marquee-band">
        <div className="lp-inner">
          <Marquee
            className="lp-hero__marquee"
            pauseLabel={dictionary.hero.marqueePause}
            playLabel={dictionary.hero.marqueePlay}
            items={dictionary.hero.marquee.map((fact) => (
              <span key={fact} className="lp-fact">
                {fact}
              </span>
            ))}
          />
        </div>
      </div>
    </>
  )
}

export default Hero
