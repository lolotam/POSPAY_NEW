import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import PaymentsClient from './PaymentsClient'

export const dynamic = 'force-dynamic'

export default async function PaymentsPage() {
  await requireAdminPage()

  return <PaymentsClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('payments') }
}
