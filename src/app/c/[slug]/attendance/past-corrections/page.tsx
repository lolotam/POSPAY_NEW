'use client'

import { useTranslations } from 'next-intl'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { PastCorrection } from '@/components/attendance/PastCorrection'

export default function PastCorrectionPage() {
  const company = useCompany()
  const flags = useAttendanceNavigation(company, true)
  const t = useTranslations('staff.attendance')
  if (flags === undefined) return <p>{t('loading')}</p>
  if (!flags?.past) return <p>{t('access')}</p>
  return <PastCorrection key={company.tenantId + ':' + company.userId} />
}
