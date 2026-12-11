import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import PaymentConnectorsClient from './PaymentConnectorsClient'

/**
 * The payment connectors of the company.
 *
 * The page is a thin server component: it asks one question, the one that
 * decides who may see the credentials of the provider of the company, and it
 * renders the screen only for the owner of the company.
 *
 * The question is asked here and not only in the screen: a person who is not
 * the owner never gets the screen, and the routes of the connectors ask the
 * same question again for every write.
 */
export default async function PaymentConnectorsSettingsPage() {
  const session = await authWithCompany()
  const user = session?.user

  const allowed =
    !!user &&
    user.role === 'owner' &&
    hasPermission(user.role, 'managePaymentConnectors', user.tenantId, user.customRoleId)

  return (
    <CompanyScopeGuard>
      <PaymentConnectorsClient allowed={allowed} />
    </CompanyScopeGuard>
  )
}
