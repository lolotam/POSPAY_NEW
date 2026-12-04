import { Lock } from 'lucide-react'
import type { LandingDictionary } from '@/components/landing/i18n/types'

type CompanyEntry = LandingDictionary['companies']['companies'][number]

interface CompanyCardProps {
  company: CompanyEntry
  labels: LandingDictionary['companies']
}

/**
 * One company of the account.
 *
 * It shows what every company of an account has of its own: an address, a
 * business type, a currency and its data.
 */
export function CompanyCard({ company, labels }: CompanyCardProps) {
  return (
    <article className="lp-card lp-company">
      <h3 className="lp-company__name">{company.name}</h3>

      <p className="lp-company__address">
        <span>{labels.addressLabel}</span>
        <bdi dir="ltr">{company.address}</bdi>
      </p>

      <div className="lp-company__row">
        <span>
          {labels.typeLabel}: {company.type}
        </span>
        <span>
          {labels.currencyLabel}: <bdi dir="ltr">{company.currency}</bdi>
        </span>
      </div>

      <p className="lp-company__own">
        <Lock size={14} aria-hidden="true" />
        <span>{labels.ownData}</span>
        <span className="lp-sr-only">{labels.lockLabel}</span>
      </p>
    </article>
  )
}

export default CompanyCard
