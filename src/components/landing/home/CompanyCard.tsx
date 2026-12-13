import { Car, Lock, ShoppingCart, Store, UtensilsCrossed, Wrench, type LucideIcon } from 'lucide-react'
import type { BusinessTypeId, LandingDictionary } from '@/components/landing/i18n/types'

type CompanyEntry = LandingDictionary['companies']['companies'][number]

interface CompanyCardProps {
  company: CompanyEntry
  labels: LandingDictionary['companies']
}

/** The icon of every kind of business a company of the account can run. */
const KIND_ICONS: Record<BusinessTypeId, LucideIcon> = {
  retail: Store,
  restaurant: UtensilsCrossed,
  supermarket: ShoppingCart,
  'auto-service': Wrench,
  dealership: Car,
}

/**
 * One company of the account.
 *
 * It shows what every company of an account has of its own: an address, a
 * business type, a currency and its data.
 */
export function CompanyCard({ company, labels }: CompanyCardProps) {
  const Icon = KIND_ICONS[company.kind]

  return (
    <article className="lp-card lp-company">
      <span className="lp-company__icon" aria-hidden="true">
        <Icon size={18} strokeWidth={1.75} />
      </span>

      <div className="lp-company__main">
        <h3 className="lp-company__name">{company.name}</h3>

        <p className="lp-company__address">
          <span>{labels.addressLabel}</span>
          <bdi dir="ltr">{company.address}</bdi>
        </p>
      </div>

      <p className="lp-company__row">
        <span>
          {labels.typeLabel}: {company.type}
        </span>
        <span>
          {labels.currencyLabel}: <bdi dir="ltr">{company.currency}</bdi>
        </span>
      </p>

      <p className="lp-company__own">
        <Lock size={14} aria-hidden="true" />
        <span>{labels.ownData}</span>
        <span className="lp-sr-only">{labels.lockLabel}</span>
      </p>
    </article>
  )
}

export default CompanyCard
