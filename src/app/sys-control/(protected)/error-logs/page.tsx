import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import ErrorLogsClient from './ErrorLogsClient'

export const dynamic = 'force-dynamic'

export default async function SysControlErrorLogsPage() {
  await requireAdminPage()

  return <ErrorLogsClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('errorLogs') }
}
