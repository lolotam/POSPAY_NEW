import { getTranslations } from 'next-intl/server'
import { requireAdminPage } from '@/lib/admin/page-guard'
import ConversationClient from './ConversationClient'

export const dynamic = 'force-dynamic'

export default async function AdminConversationPage() {
  await requireAdminPage()

  return <ConversationClient />
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('conversation') }
}
