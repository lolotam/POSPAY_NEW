import { notFound } from 'next/navigation'
import { authWithCompany } from '@/lib/auth'
import { isSalonBusinessType } from '@/lib/business-type'

/**
 * The layout of the commission plans (station 4.4).
 *
 * The plans are the commission engine of the salon, so the screens of the
 * module belong to a salon company. A company of another business type gets
 * the page of "not found", and not a refusal: the answer does not disclose
 * that the page exists.
 *
 * The guard sits in the layout and not in the pages: the layout covers the
 * list of the plans and the detail of one plan, and it asks the business type
 * of the company before anything of the module is rendered.
 *
 * A request without a session is answered the same way: there is no company
 * whose business type could own the module.
 */
export default async function CommissionPlansLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await authWithCompany()

  if (!session || !isSalonBusinessType(session.user.businessType)) {
    notFound()
  }

  return <>{children}</>
}
