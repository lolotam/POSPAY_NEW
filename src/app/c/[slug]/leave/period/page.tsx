import { redirect } from 'next/navigation'
import { requireCompanySession } from '@/lib/company/require-company-session'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import { periodOptions } from '@/lib/leave/period-facts'
import { PeriodFacts } from '@/components/leave/PeriodFacts'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { session } = await requireCompanySession(slug)
  const options = await withTenantTransaction(session, tx => periodOptions(tx, session), { readSnapshot: true })
    .catch(error => {
      if (error instanceof AbortWrite) return null
      throw error
    })
  if (!options?.branches.length) redirect('/c/' + slug + '/dashboard')
  return <PeriodFacts {...options} />
}
