'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { AttendanceResults } from '@/components/attendance/AttendanceResults'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { button } from '@/components/attendance/presentation'

export default function ResultsPage() {
  const company = useCompany()
  const flags = useAttendanceNavigation(company, true)
  const t = useTranslations('staff.attendance')
  const [personal, setPersonal] = useState(false)
  if (flags === undefined) return <p>{t('loading')}</p>
  if (!flags?.management && !flags?.personalRoster) return <p>{t('access')}</p>
  const manager = !!flags.management && !(flags.personalRoster && personal)
  return <>
    {flags.management && flags.personalRoster && <Button className={button} onClick={() => setPersonal(!personal)}>
      {t(manager ? 'results.mine' : 'results.manage')}
    </Button>}
    <AttendanceResults key={[company.tenantId, company.userId, manager].join(':')} manager={manager} />
  </>
}
