import Image from 'next/image'
import type { CSSProperties } from 'react'
import { getDictionary } from '@/components/landing/i18n'
import { dirOf } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { ParallaxHeading } from '@/components/landing/motion/ParallaxHeading'
import { Reveal } from '@/components/landing/motion/Reveal'
import { CompanyCard } from './CompanyCard'
import './chapters.css'

/**
 * The band that shows one account and several companies.
 *
 * The chapter is an editorial spread: the promise on one side, and on the
 * other the ledger itself, one login drawn down to the four companies it
 * holds.
 */
export function Companies({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const dir = dirOf(locale)

  return (
    <section className="lp-band lp-band--ink lp-companies-band" data-sc-act="flow">
      <div className="lp-inner lp-spread">
        <div className="lp-spread__copy">
          <Reveal>
            <p className="lp-eyebrow lp-spread__eyebrow">{dictionary.companies.eyebrow}</p>
          </Reveal>

          <Reveal>
            <ParallaxHeading dir={dir}>
              <h2 className="lp-h2 lp-spread__title">{dictionary.companies.title}</h2>
            </ParallaxHeading>
          </Reveal>

          <Reveal>
            <p className="lp-lead lp-spread__lead">{dictionary.companies.lead}</p>
          </Reveal>

          <Reveal>
            <ul className="lp-spread__notes">
              {dictionary.companies.notes.map((note) => (
                <li key={note} className="lp-spread__note">
                  <span className="lp-spread__note-mark" aria-hidden="true" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </Reveal>
        </div>

        <Reveal className="lp-map">
          <div className="lp-map__account">
            <span className="lp-map__dot" aria-hidden="true" />

            <span className="lp-map__account-text">
              <span className="lp-map__account-title">{dictionary.companies.accountTitle}</span>
              <span className="lp-map__account-body">{dictionary.companies.accountBody}</span>
            </span>
          </div>

          <ol className="lp-map__list">
            {dictionary.companies.companies.map((company, index) => (
              <li
                key={company.address}
                className="lp-map__row"
                style={{ '--branch': index } as CSSProperties}
              >
                <span className="lp-map__thumb">
                  <Image
                    src={`/landing/type-${company.kind}-800.webp`}
                    alt=""
                    width={64}
                    height={64}
                    sizes="64px"
                    unoptimized
                    loading="lazy"
                    style={{ objectFit: 'cover' }}
                  />
                </span>

                <CompanyCard company={company} labels={dictionary.companies} />
              </li>
            ))}
          </ol>
        </Reveal>
      </div>
    </section>
  )
}

export default Companies
