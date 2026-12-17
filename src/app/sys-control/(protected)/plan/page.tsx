import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import PlanClient from './PlanClient'

export const dynamic = 'force-dynamic'

export default async function PlanPage() {
  await requireAdminPage()

  return <PlanClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('yearlySubscriptionPlan') }
}
