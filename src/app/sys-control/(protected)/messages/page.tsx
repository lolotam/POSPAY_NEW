import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import MessagesClient from './MessagesClient'

export const dynamic = 'force-dynamic'

export default async function AdminMessagesPage() {
  await requireAdminPage()

  return <MessagesClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('messages') }
}
