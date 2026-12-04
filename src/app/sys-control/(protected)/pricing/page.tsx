import { requireAdminPage } from '@/lib/admin/page-guard'
import PricingClient from './PricingClient'

export const dynamic = 'force-dynamic'

export default async function PricingPage() {
  await requireAdminPage()

  return <PricingClient />
}
