'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations, useLocale } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { button, branchLabel, type Branch } from './presentation'

export type Confirmation = { action: 'clock_in' | 'clock_out'; branch: Branch; localDate: string; localTime: string; timeZone: string }
export type Status = {
  status: 'clocked_in' | 'clocked_out' | 'assistance_required'
  allowedActions: Confirmation['action'][]
  eligibleBranches: Branch[]
  openAttendance?: { id: string; branch: Branch } | null
  latestAction?: (Omit<Confirmation, 'branch'> & { branchName: string; branchNameAr: string | null; branchCode: string }) | null
}

export function LocalEvidence({ data }: { data: Omit<Confirmation, 'branch'> }) {
  const format = useFormatting()
  return <bdi>{format.formatCivilDate(data.localDate)} · {format.formatWallTime(data.localTime.slice(0, 8))} · {data.timeZone}</bdi>
}

export function AttendanceStatus({ status, loading, refresh, children }: {
  status?: Status; loading: boolean; refresh: () => void; children?: React.ReactNode
}) {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const latest = status?.latestAction
  return <>
    {loading && <p role="status">{t('loading')}</p>}
    {status?.status === 'assistance_required' ? <h2>{t('assistance')}</h2> : status && <>
      <h2 className="text-xl font-medium">{t(status.status)}</h2>
      {latest ? <div className="space-y-1 rounded-xl border p-4">
        <h3>{t('latest')} · {t(latest.action)}</h3>
        <p>{branchLabel({ name: latest.branchName, nameAr: latest.branchNameAr, code: latest.branchCode }, locale)}</p>
        <LocalEvidence data={latest} />
      </div> : status.status === 'clocked_out' && <p>{t('noHistory')}</p>}
      {status.status === 'clocked_out' && !status.eligibleBranches.length && <p>{t('empty')}</p>}
      {children}
    </>}
    <Button className={button} onClick={refresh}>{t('refresh')}</Button>
  </>
}
