import { getDictionary } from '@/components/landing/i18n'
import { dirOf } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { ParallaxHeading } from '@/components/landing/motion/ParallaxHeading'
import { Reveal } from '@/components/landing/motion/Reveal'
import { CompanyCard } from './CompanyCard'

/** The lines that join the account to its companies. */
const CONNECTIONS = [
  'M50 16 C 50 26, 25 22, 25 34',
  'M50 16 C 50 26, 75 22, 75 34',
  'M50 16 C 50 34, 25 40, 25 68',
  'M50 16 C 50 34, 75 40, 75 68',
]

/**
 * The band that shows one account and several companies.
 *
 * The account card sits above the companies and the lines between them are
 * drawn while the band comes into view.
 */
export function Companies({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const dir = dirOf(locale)

  return (
    <section className="lp-band lp-band--ink">
      <div className="lp-inner">
        <Reveal>
          <ParallaxHeading dir={dir}>
            <h2 className="lp-h2">{dictionary.companies.title}</h2>
          </ParallaxHeading>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.companies.lead}</p>
        </Reveal>

        <Reveal className="lp-companies">
          <div className="lp-card lp-companies__account">
            <h3 className="lp-company__name">{dictionary.companies.accountTitle}</h3>
            <p className="lp-section__lead">{dictionary.companies.accountBody}</p>
          </div>

          <svg
            className="lp-companies__lines"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {CONNECTIONS.map((path) => (
              <path key={path} className="lp-company-line" pathLength={100} d={path} />
            ))}
          </svg>

          <div className="lp-companies__grid">
            {dictionary.companies.companies.map((company) => (
              <CompanyCard
                key={company.address}
                company={company}
                labels={dictionary.companies}
              />
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  )
}

export default Companies
