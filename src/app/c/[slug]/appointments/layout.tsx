import { notFound } from 'next/navigation'
import { authWithCompany } from '@/lib/auth'
import { isServiceCapableBusinessType } from '@/lib/business-type'

/**
 * The layout of the module of the appointments.
 *
 * The module of the service center belongs to the auto service and to the
 * dealership: the work orders, the appointments, the service types and the
 * vehicles. A company of another business type does not own it, so the
 * screens of the module answer "not found", and not a refusal: the answer
 * does not disclose that the module exists.
 *
 * The guard sits in the layout and not in the pages: the layout covers the
 * list of the appointments and the detail of one appointment, and it asks the
 * business type of the company before anything of the module is rendered.
 *
 * A request without a session is answered the same way: there is no company
 * whose business type could own the module.
 */
export default async function AppointmentsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await authWithCompany()

  if (!session || !isServiceCapableBusinessType(session.user.businessType)) {
    notFound()
  }

  return <>{children}</>
}
