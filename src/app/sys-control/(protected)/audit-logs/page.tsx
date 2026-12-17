import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import AuditLogsClient from './AuditLogsClient'

export const dynamic = 'force-dynamic'

export default async function AuditLogsPage() {
  await requireAdminPage()

  return <AuditLogsClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('auditLogs') }
}
