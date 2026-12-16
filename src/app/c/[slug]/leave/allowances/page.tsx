import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { redirect } from 'next/navigation'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { companyHR } from '@/lib/leave/access'
import { LeaveAllowances } from '@/components/leave/LeaveAllowances'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { session } = await requireCompanySession(slug)
  if (!await withTenantTransaction(session, tx => companyHR(tx, session))) redirect('/c/' + slug + '/dashboard')
  return <CompanyScopeGuard><LeaveAllowances /></CompanyScopeGuard>
}
