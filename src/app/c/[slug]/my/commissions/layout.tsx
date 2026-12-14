import { notFound } from 'next/navigation'
import { authWithCompany } from '@/lib/auth'
import { isSalonBusinessType } from '@/lib/business-type'

/**
 * The layout of the self-service of the commissions.
 *
 * The screen shows the commissions and the payouts of the LEGACY engine of
 * the commissions: the rates of the workshop, the matrix and the payouts of
 * the old calculator.
 *
 * The salon runs one commission system, the one of the plans, the service
 * overrides and the statements, so a salon company that opens the address of
 * this screen gets the page of "not found", and not a refusal: the answer
 * does not disclose that the screen exists.
 *
 * The guard sits in the layout and not in the page: the page keeps its body,
 * its tables and its routes.
 *
 * A request without a session is answered the same way: there is no company
 * whose business type could own the screen.
 */
export default async function MyCommissionsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await authWithCompany()

  if (!session || isSalonBusinessType(session.user.businessType)) {
    notFound()
  }

  return <>{children}</>
}
