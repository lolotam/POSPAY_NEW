import { requireAdminPage } from '@/lib/admin/page-guard'
import AuditLogsClient from './AuditLogsClient'

export const dynamic = 'force-dynamic'

export default async function AuditLogsPage() {
  await requireAdminPage()

  return <AuditLogsClient />
}
