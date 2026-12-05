import { requireAdminPage } from '@/lib/admin/page-guard'
import ConversationClient from './ConversationClient'

export const dynamic = 'force-dynamic'

export default async function AdminConversationPage() {
  await requireAdminPage()

  return <ConversationClient />
}
