import { redirect } from 'next/navigation'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { personalBranches } from '@/lib/leave/access'
import { MyLeave } from '@/components/leave/MyLeave'

export default async function LeavePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { session } = await requireCompanySession(slug)
  const branches = await withTenantTransaction(session, tx => personalBranches(tx, session))
  if (!branches.length) redirect('/c/' + slug + '/dashboard')
  return <MyLeave />
}
