import { getDictionary } from '@/components/landing/i18n'
import { getSalesContact, hasSalesContact } from '@/components/landing/i18n/sales'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Band } from '@/components/landing/page/Band'
import { FinalBand } from '@/components/landing/page/FinalBand'
import { PageHero } from '@/components/landing/page/PageHero'
import { SalesActions } from '@/components/landing/page/SalesActions'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { ContactForm } from './ContactForm'

/**
 * The contact page.
 *
 * The form, the two addresses of the team and, when this deployment has one,
 * the sales number. No phone number and no street address are written here.
 */
export function ContactPage({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const sales = getSalesContact()

  return (
    <>
      <PageHero
        eyebrow={dictionary.contact.eyebrow}
        title={dictionary.contact.title}
        lead={dictionary.contact.lead}
      />

      <Band tone="surface">
        <div className="lp-contact">
          <div className="lp-contact__form">
            <h2 className="lp-h3">{dictionary.contact.formTitle}</h2>
            <ContactForm locale={locale} />
          </div>

          <aside className="lp-contact__aside">
            <h2 className="lp-h3">{dictionary.contact.emailsTitle}</h2>
            <ul className="lp-contact__emails">
              <li>
                <a className="lp-contact__email" href={`mailto:${CONTACT_EMAILS.hello}`}>
                  <bdi dir="ltr">{CONTACT_EMAILS.hello}</bdi>
                </a>
              </li>
              <li>
                <a className="lp-contact__email" href={`mailto:${CONTACT_EMAILS.support}`}>
                  <bdi dir="ltr">{CONTACT_EMAILS.support}</bdi>
                </a>
              </li>
            </ul>

            {hasSalesContact(sales) ? (
              <div className="lp-offer__actions">
                <SalesActions locale={locale} sales={sales} />
              </div>
            ) : null}
          </aside>
        </div>
      </Band>

      <FinalBand locale={locale} />
    </>
  )
}

export default ContactPage
