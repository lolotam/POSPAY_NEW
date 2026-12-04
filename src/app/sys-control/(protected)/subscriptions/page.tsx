import { requireAdminPage } from '@/lib/admin/page-guard'
import SubscriptionsClient from './SubscriptionsClient'

export const dynamic = 'force-dynamic'

export default async function SubscriptionsPage() {
  await requireAdminPage()

  return <SubscriptionsClient />
}
