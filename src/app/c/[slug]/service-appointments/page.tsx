import { notFound } from 'next/navigation'
import { getLocale } from 'next-intl/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { scopeOf } from '@/lib/branches/scope'
import { readBookingBranch, readBookingNavigation } from '@/lib/appointments/booking/read'
import { bookingLocalDate } from '@/lib/appointments/booking/time'
import { ScopedServiceAppointments } from '@/components/appointments/ServiceAppointments'

export default async function ServiceAppointmentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const [{ slug }, session, locale] = await Promise.all([params, authWithCompany(), getLocale()])
  if (!session || session.user.tenantSlug !== slug) notFound()
  const branches = await withTenant(session, async tx => {
    const visible = await readBookingNavigation(tx, session, scopeOf(session))
    const now = new Date()
    return (await Promise.all(visible.map(async branch => {
      const zone = await readBookingBranch(tx, session.user.tenantId, branch.id)
      return zone && { id: branch.id, name: locale === 'ar' && branch.nameAr || branch.name, timeZone: zone.branchZone,
        today: bookingLocalDate(now, zone.branchZone) }
    }))).filter(branch => branch !== null)
  })
  if (!branches.length) notFound()
  return <ScopedServiceAppointments branches={branches} />
}
