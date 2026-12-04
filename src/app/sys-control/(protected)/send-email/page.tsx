import { requireAdminPage } from '@/lib/admin/page-guard'
import SendEmailClient from './SendEmailClient'

export const dynamic = 'force-dynamic'

export default async function SendEmailPage() {
  await requireAdminPage()

  return <SendEmailClient />
}
