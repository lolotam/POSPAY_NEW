import { requireAdminPage } from '@/lib/admin/page-guard'
import MessagesClient from './MessagesClient'

export const dynamic = 'force-dynamic'

export default async function AdminMessagesPage() {
  await requireAdminPage()

  return <MessagesClient />
}
