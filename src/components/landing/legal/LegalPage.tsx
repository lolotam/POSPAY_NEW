import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Band } from '@/components/landing/page/Band'
import { PageHero } from '@/components/landing/page/PageHero'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { LEGAL_ENTITY } from '@/lib/config/legal'
import { privacyAr } from './privacy.ar'
import { privacyEn } from './privacy.en'
import { termsAr } from './terms.ar'
import { termsEn } from './terms.en'
import type { LegalDocument } from './types'
import { legalText, legalValues } from './values'

/** The two legal pages of the site. */
export type LegalKind = 'privacy' | 'terms'

/** The text of every legal page, in every language. */
const DOCUMENTS: Record<LegalKind, Record<LandingLocale, LegalDocument>> = {
  privacy: { ar: privacyAr, en: privacyEn },
  terms: { ar: termsAr, en: termsEn },
}

/**
 * A legal page.
 *
 * The words live in typed content files, the entity details come from the
 * config, and this component draws the frame: the title, the list of sections
 * and the sections themselves. The shell of the site is already around it.
 */
export function LegalPage({ locale, kind }: { locale: LandingLocale; kind: LegalKind }) {
  const dictionary = getDictionary(locale)
  const document = DOCUMENTS[kind][locale]
  const values = legalValues(locale)

  return (
    <>
      <PageHero
        eyebrow={`${dictionary.legal.lastUpdatedLabel}: ${LEGAL_ENTITY.lastUpdated}`}
        title={document.title}
        lead={legalText(document.intro, values)}
      />

      <Band tone="surface">
        <div className="lp-legal">
          <nav className="lp-legal__toc" aria-label={dictionary.legal.tocLabel}>
            <ol>
              {document.sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.heading}</a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="lp-prose">
            {document.sections.map((section) => (
              <section key={section.id} id={section.id} className="lp-legal__section">
                <h2>{section.heading}</h2>

                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{legalText(paragraph, values)}</p>
                ))}

                {section.bullets ? (
                  <ul>
                    {section.bullets.map((bullet) => (
                      <li key={bullet}>{legalText(bullet, values)}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}

            <section className="lp-legal__section">
              <h2>{dictionary.legal.entityTitle}</h2>
              <ul>
                <li>{LEGAL_ENTITY.name}</li>

                {LEGAL_ENTITY.registeredAddress ? (
                  <li>
                    {dictionary.legal.addressLabel}: {LEGAL_ENTITY.registeredAddress}
                  </li>
                ) : null}

                {LEGAL_ENTITY.phone ? (
                  <li>
                    {dictionary.legal.phoneLabel}: <bdi dir="ltr">{LEGAL_ENTITY.phone}</bdi>
                  </li>
                ) : null}

                <li>
                  {dictionary.legal.emailLabel}:{' '}
                  <a href={`mailto:${CONTACT_EMAILS.support}`}>
                    <bdi dir="ltr">{CONTACT_EMAILS.support}</bdi>
                  </a>
                  {' · '}
                  <a href={`mailto:${CONTACT_EMAILS.hello}`}>
                    <bdi dir="ltr">{CONTACT_EMAILS.hello}</bdi>
                  </a>
                </li>
              </ul>
            </section>
          </div>
        </div>
      </Band>
    </>
  )
}

export default LegalPage
