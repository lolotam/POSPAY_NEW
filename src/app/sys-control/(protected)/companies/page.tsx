import { redirect } from 'next/navigation'
import { validateAdminSession } from '@/lib/admin'
import { listAdminCompanies } from '@/lib/admin/companies'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-GB', DATE_FORMAT)
}

/** The company record's own status. */
function tenantStatusTone(status: string): BadgeTone {
  if (status === 'active') return 'success'
  if (status === 'suspended' || status === 'locked') return 'danger'
  return 'neutral'
}

/** The subscription's status. Null means the company has no subscription. */
function subscriptionStatusTone(status: string | null): BadgeTone {
  switch (status) {
    case 'active':
      return 'success'
    case 'trial':
      return 'info'
    case 'past_due':
      return 'warning'
    case 'locked':
    case 'cancelled':
      return 'danger'
    default:
      return 'neutral'
  }
}

/**
 * A date cell. A missing date is named, and a date that has passed is marked
 * as overdue when the date it holds is a deadline.
 */
function DateCell({
  date,
  emptyLabel,
  deadline,
  now,
}: {
  date: Date | null
  emptyLabel: string
  deadline: boolean
  /** The moment the page was rendered, so every row compares against the same time. */
  now: number
}) {
  if (!date) {
    return <span className="text-pp-xs text-pp-fg-muted md:text-pp-sm">{emptyLabel}</span>
  }

  const overdue = deadline && date.getTime() < now

  return (
    <time
      dateTime={date.toISOString()}
      className={cn('text-pp-xs whitespace-nowrap md:text-pp-sm', overdue ? 'text-pp-danger' : 'text-pp-fg')}
    >
      {formatDate(date)}
      {overdue && <span className="sr-only"> (overdue)</span>}
    </time>
  )
}

export default async function AdminCompaniesPage() {
  const session = await validateAdminSession()

  if (!session) {
    redirect('/sys-control/login')
  }

  const companies = await listAdminCompanies()
  const now = new Date().getTime()

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">Companies</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
          Every company on the platform with its subscription. Read only.
        </p>
      </div>

      <p className="text-pp-sm text-pp-fg-muted">
        {companies.length} {companies.length === 1 ? 'company' : 'companies'}
      </p>

      <Card className="overflow-hidden p-0">
        {companies.length === 0 ? (
          <p className="px-[16px] py-[24px] text-center text-pp-sm text-pp-fg-muted">
            No companies yet.
          </p>
        ) : (
          <div role="region" aria-label="Companies" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Company
                </th>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Company status
                </th>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Subscription status
                </th>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Trial ends
                </th>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Current period ends
                </th>
                <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Plan expires (company)
                </th>
              </tr>
            </thead>
            <tbody>
              {companies.map((company) => (
                <tr key={company.id} className="h-[40px] border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2">
                  <td className="px-[16px]">
                    <span className="block text-pp-xs font-medium text-pp-fg md:text-pp-sm">{company.name}</span>
                    <span className="block text-pp-xs text-pp-fg-muted">
                      <bdi dir="ltr">{company.slug}</bdi>
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <Badge tone={tenantStatusTone(company.tenantStatus)}>{company.tenantStatus}</Badge>
                  </td>
                  <td className="px-[16px]">
                    {company.subscriptionStatus === null ? (
                      <Badge tone="neutral">No subscription</Badge>
                    ) : (
                      <Badge tone={subscriptionStatusTone(company.subscriptionStatus)}>
                        {company.subscriptionStatus}
                      </Badge>
                    )}
                  </td>
                  <td className="px-[16px]">
                    <DateCell date={company.trialEndsAt} emptyLabel="No trial date" deadline now={now} />
                  </td>
                  <td className="px-[16px]">
                    <DateCell date={company.currentPeriodEnd} emptyLabel="No period end" deadline now={now} />
                  </td>
                  <td className="px-[16px]">
                    <DateCell date={company.planExpiresAt} emptyLabel="Not set" deadline={false} now={now} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
    </div>
  )
}
