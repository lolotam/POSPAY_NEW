import { requireAdminPage } from '@/lib/admin/page-guard'
import UsersClient from './UsersClient'

export const dynamic = 'force-dynamic'

export default async function UsersPage() {
  await requireAdminPage()

  return <UsersClient />
}
