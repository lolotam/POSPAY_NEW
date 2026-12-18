import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import UsersClient from './UsersClient'

export const dynamic = 'force-dynamic'

export default async function UsersPage() {
  await requireAdminPage()

  return <UsersClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('users') }
}
