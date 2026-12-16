import { redirect } from 'next/navigation'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { approverBranches } from '@/lib/leave/decisions'
import { scopeOf } from '@/lib/branches/scope'
import { Overtime } from '@/components/leave/Overtime'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { session } = await requireCompanySession(slug)
  if (!await withTenantTransaction(session, tx => approverBranches(tx, session, scopeOf(session)))) redirect('/c/' + slug + '/dashboard')
  return <Overtime />
}
