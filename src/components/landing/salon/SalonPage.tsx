import { Button } from '@ui-sdk/react/button'
import { ArrowUpLeft } from 'lucide-react'
import { ScrollStage } from '@/components/landing/home/ScrollStage'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'
import { FaqList } from '@/components/landing/page/FaqList'
import { appHref } from '@/components/landing/shell/app'
import { SalonCalculator } from './SalonCalculator'
import { SalonHero } from './SalonHero'
import { SalonSplitProvider } from './SalonSplit'
import { SalonStories } from './SalonStories'
import { getSalonCopy } from './salon.copy'
import './salon.css'

/**
 * The page of the salons.
 *
 * The page opens with the scene of the salon, shows the split of a service
 * on the till of the salon, then the four sides of running one, the questions
 * that come up before a choice is made, and the way into the program itself.
 *
 * It lives in the shell of the landing site, so the header, the footer and
 * the language of the site are the ones the visitor already knows.
 */
export function SalonPage({ locale }: { locale: LandingLocale }) {
  const copy = getSalonCopy(locale)

  return (
    <ScrollStage>
      <SalonHero locale={locale} />

      {/* The calculator and the report of the owner read the same numbers,
          so they sit under one provider that holds the split of the
          service and the arithmetic that follows it. */}
      <SalonSplitProvider>
        <section
          className="lp-salon-section lp-salon-section--ivory"
          id="salon-calculator"
          data-sc-act="flow"
        >
          <div className="lp-salon-wrap">
            <div className="lp-salon-intro">
              <Reveal>
                <p className="lp-salon-kicker lp-salon-kicker--ink">{copy.calculator.kicker}</p>
              </Reveal>
              <Reveal>
                <h2 className="lp-salon-title">{copy.calculator.title}</h2>
              </Reveal>
              <Reveal>
                <p className="lp-salon-lead">{copy.calculator.lead}</p>
              </Reveal>
            </div>

            <SalonCalculator locale={locale} />
          </div>
        </section>

        <section className="lp-salon-section lp-salon-section--paper" data-sc-act="flow">
          <div className="lp-salon-wrap">
            <Reveal>
              <p className="lp-salon-kicker lp-salon-kicker--ink">{copy.stories.kicker}</p>
            </Reveal>
            <Reveal>
              <h2 className="lp-salon-title">{copy.stories.title}</h2>
            </Reveal>

            <SalonStories locale={locale} />
          </div>
        </section>
      </SalonSplitProvider>

      <section className="lp-salon-section lp-salon-section--ivory">
        <div className="lp-salon-wrap lp-salon-faq">
          <div className="lp-salon-intro">
            <Reveal>
              <p className="lp-salon-kicker lp-salon-kicker--ink">{copy.faq.kicker}</p>
            </Reveal>
            <Reveal>
              <h2 className="lp-salon-title">{copy.faq.title}</h2>
            </Reveal>
          </div>

          <FaqList items={copy.faq.items} />
        </div>
      </section>

      <section className="lp-salon-final">
        <div className="lp-salon-wrap lp-salon-final__inner">
          <h2 className="lp-salon-final__title">{copy.final.title}</h2>

          <p className="lp-salon-final__lead">{copy.final.lead}</p>

          <div className="lp-salon-final__actions">
            <Button
              data-variant="accent"
              data-size="lg"
              render={<a href={appHref('/register')} />}
            >
              <span>{copy.final.primaryCta}</span>
            </Button>

            <Button
              data-variant="secondary"
              data-size="lg"
              render={<a href={localizedHref('/contact', locale)} />}
            >
              <span>{copy.final.secondaryCta}</span>
              <ArrowUpLeft size={18} aria-hidden="true" className="rtl:-scale-x-100" />
            </Button>
          </div>
        </div>
      </section>
    </ScrollStage>
  )
}

export default SalonPage
