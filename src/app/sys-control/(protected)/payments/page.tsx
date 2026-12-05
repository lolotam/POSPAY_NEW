import { requireAdminPage } from '@/lib/admin/page-guard'
import PaymentsClient from './PaymentsClient'

export const dynamic = 'force-dynamic'

export default async function PaymentsPage() {
  await requireAdminPage()

  return <PaymentsClient />
}
