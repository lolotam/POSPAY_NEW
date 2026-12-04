import { Button } from '@ui-sdk/react/button'
import { getDictionary } from '@/components/landing/i18n'
import { dirOf, localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { ParallaxHeading } from '@/components/landing/motion/ParallaxHeading'
import { Reveal, RevealGroup } from '@/components/landing/motion/Reveal'
import { appHref } from '@/components/landing/shell/app'

/**
 * The closing band.
 *
 * The one thing the visitor is asked to do: open the first company.
 */
export function FinalBand({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const dir = dirOf(locale)

  return (
    <section className="lp-band lp-band--accent">
      <div className="lp-inner">
        <RevealGroup className="lp-final">
          <Reveal>
            <ParallaxHeading dir={dir}>
              <h2 className="lp-h2">{dictionary.final.title}</h2>
            </ParallaxHeading>
          </Reveal>

          <Reveal>
            <p className="lp-lead">{dictionary.final.lead}</p>
          </Reveal>

          <Reveal>
            <div className="lp-final__actions">
              <Button data-variant="primary" data-size="lg" render={<a href={appHref('/register')} />}>
                {dictionary.final.primaryCta}
              </Button>
              <Button
                data-variant="secondary"
                data-size="lg"
                render={<a href={localizedHref('/contact', locale)} />}
              >
                {dictionary.final.secondaryCta}
              </Button>
            </div>
          </Reveal>
        </RevealGroup>
      </div>
    </section>
  )
}

export default FinalBand
