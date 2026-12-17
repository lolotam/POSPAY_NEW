import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import SubscriptionsClient from './SubscriptionsClient'

export const dynamic = 'force-dynamic'

export default async function SubscriptionsPage() {
  await requireAdminPage()

  return <SubscriptionsClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('subscriptions') }
}
