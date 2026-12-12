'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

// The read of one statement is company-only, so the page is wrapped in
// <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and the
// screen is never mounted, so no refused request is made.
export default function SalonStatementDetailPage() {
  return (
    <CompanyScopeGuard>
      <SalonStatementDetailScreen />
    </CompanyScopeGuard>
  )
}
