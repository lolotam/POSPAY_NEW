import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import SettingsClient from './SettingsClient'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  await requireAdminPage()

  return <SettingsClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('settings') }
}
