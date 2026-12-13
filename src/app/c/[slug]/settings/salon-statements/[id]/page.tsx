'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { SalonStatementAccessGate } from '@/components/commissions/SalonStatementAccessGate'
import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

// The read of one statement is company-only, so the page is wrapped in
// <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and the
// screen is never mounted, so no refused request is made. The access gate
// does the same for a person without Manage Commissions.
export default function SalonStatementDetailPage() {
  return (
    <CompanyScopeGuard>
      <SalonStatementAccessGate surface="management">
        <SalonStatementDetailScreen />
      </SalonStatementAccessGate>
    </CompanyScopeGuard>
  )
}
