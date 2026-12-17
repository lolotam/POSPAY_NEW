import { redirect } from 'next/navigation'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { approverBranches } from '@/lib/leave/decisions'
import { LeaveDecisions } from '@/components/leave/LeaveDecisions'

export default async function LeaveQueue({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { session } = await requireCompanySession(slug)
  const allowed = await withTenantTransaction(session, tx => approverBranches(tx, session, scopeOf(session)))
  if (!allowed) redirect('/c/' + slug + '/dashboard')
  return <LeaveDecisions />
}
