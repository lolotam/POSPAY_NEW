import { notFound } from 'next/navigation'
import { authWithCompany } from '@/lib/auth'
import { isSalonBusinessType } from '@/lib/business-type'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { SalonStatementAccessGate } from '@/components/commissions/SalonStatementAccessGate'
import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'

/**
 * The settlement queue of the salon commission statements (station 4.6).
 *
 * The page is a thin server component: it asks the business type of the
 * company, and it renders the screen only for a salon. A company that is not
 * a salon gets the page of "not found", and not a refusal: the answer does
 * not disclose that the page exists.
 *
 * Every primary call of the screen is company-only, so the page is wrapped in
 * <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and
 * the screen is never mounted, so no refused request is made. The access gate
 * does the same for a person without Manage Accounting.
 */
export default async function CommissionSettlementsPage() {
  const session = await authWithCompany()
  if (!session || !isSalonBusinessType(session.user.businessType)) {
    notFound()
  }

  return (
    <CompanyScopeGuard>
      <SalonStatementAccessGate surface="settlement">
        <CommissionSettlementsScreen />
      </SalonStatementAccessGate>
    </CompanyScopeGuard>
  )
}
