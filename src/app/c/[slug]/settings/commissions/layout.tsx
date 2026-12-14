import { notFound } from 'next/navigation'
import { authWithCompany } from '@/lib/auth'
import { isSalonBusinessType } from '@/lib/business-type'

/**
 * The layout of the old screen of the commissions.
 *
 * The old system of the commissions (the rates, the matrix, the entries and
 * the payouts) belongs to the companies that do not run the engine of the
 * salon: the workshop of the auto service and of the dealership, the sale of
 * the retail store, of the restaurant and of the supermarket all carry a
 * commission of the old calculator.
 *
 * The salon runs one commission system, the one of the plans, the service
 * overrides and the statements. A salon company that opens the address of this
 * screen gets the page of "not found", and not a refusal: the answer does not
 * disclose that the screen exists.
 *
 * The guard sits in the layout and not in the screen: the screen keeps its
 * body, its tabs and its routes.
 */
export default async function CommissionsLayout({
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
