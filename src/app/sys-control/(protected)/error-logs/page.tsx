import { requireAdminPage } from '@/lib/admin/page-guard'
import ErrorLogsClient from './ErrorLogsClient'

export const dynamic = 'force-dynamic'

export default async function SysControlErrorLogsPage() {
  await requireAdminPage()

  return <ErrorLogsClient />
}
