import { requireAdminPage } from '@/lib/admin/page-guard'
import PlanClient from './PlanClient'

export const dynamic = 'force-dynamic'

export default async function PlanPage() {
  await requireAdminPage()

  return <PlanClient />
}
