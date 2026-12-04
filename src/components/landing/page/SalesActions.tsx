import { Button } from '@ui-sdk/react/button'
import { getDictionary } from '@/components/landing/i18n'
import type { SalesContact } from '@/components/landing/i18n/sales'
import type { LandingLocale } from '@/components/landing/i18n/types'

interface SalesActionsProps {
  locale: LandingLocale
  sales: SalesContact
}

/**
 * The ways to reach the sales team when this deployment has a number.
 *
 * Every button stands for a value that is really set, so a deployment without
 * a number shows nothing here and the caller keeps its own way to talk to us.
 */
export function SalesActions({ locale, sales }: SalesActionsProps) {
  const dictionary = getDictionary(locale)

  return (
    <>
      {sales.phone ? (
        <Button
          data-variant="secondary"
          data-size="lg"
          render={<a href={`tel:${sales.phone}`} />}
        >
          {dictionary.offer.call}
          <bdi dir="ltr">{sales.phone}</bdi>
        </Button>
      ) : null}

      {sales.whatsappHref ? (
        <Button
          data-variant="secondary"
          data-size="lg"
          render={<a href={sales.whatsappHref} target="_blank" rel="noopener noreferrer" />}
        >
          {dictionary.offer.whatsapp}
        </Button>
      ) : null}
    </>
  )
}

export default SalesActions
