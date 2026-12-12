'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'

// Every primary call of the screen is company-only, so the page is wrapped in
// <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and the
// screen is never mounted, so no refused request is made.
export default function CommissionSettlementsPage() {
  return (
    <CompanyScopeGuard>
      <CommissionSettlementsScreen />
    </CompanyScopeGuard>
  )
}
