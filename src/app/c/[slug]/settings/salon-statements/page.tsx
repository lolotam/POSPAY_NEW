'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { SalonStatementsScreen } from '@/components/commissions/SalonStatementsScreen'

// Every primary call of the screen is company-only, so the page is wrapped in
// <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and the
// screen is never mounted, so no refused request is made.
export default function SalonStatementsPage() {
  return (
    <CompanyScopeGuard>
      <SalonStatementsScreen />
    </CompanyScopeGuard>
  )
}
