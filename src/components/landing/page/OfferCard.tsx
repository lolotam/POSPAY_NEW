import { Button } from '@ui-sdk/react/button'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import { getSalesContact, hasSalesContact } from '@/components/landing/i18n/sales'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { appHref } from '@/components/landing/shell/app'
import { SalesActions } from './SalesActions'

/**
 * The offer of the landing site.
 *
 * One place for the first month, so the home page, the pricing page and the
 * pages of the business types all say the same thing. The second door is the
 * sales number when this deployment has one, and the contact page when it does
 * not.
 */
export function OfferCard({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const sales = getSalesContact()

  return (
    <div className="lp-offer">
      <h3 className="lp-offer__title">{dictionary.offer.first}</h3>
      <p className="lp-section__lead">{dictionary.offer.second}</p>
      <div className="lp-offer__actions">
        <Button data-variant="accent" data-size="lg" render={<a href={appHref('/register')} />}>
          {dictionary.offer.primaryCta}
        </Button>

        <SalesActions locale={locale} sales={sales} />

        {hasSalesContact(sales) ? null : (
          <Button
            data-variant="secondary"
            data-size="lg"
            render={<a href={localizedHref('/contact', locale)} />}
          >
            {dictionary.offer.secondaryCta}
          </Button>
        )}
      </div>
    </div>
  )
}

export default OfferCard
