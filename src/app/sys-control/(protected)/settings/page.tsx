import { requireAdminPage } from '@/lib/admin/page-guard'
import SettingsClient from './SettingsClient'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  await requireAdminPage()

  return <SettingsClient />
}
