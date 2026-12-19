'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { useDataChange } from '@/hooks/useWebSocket'
import { useFormatting } from '@/hooks/useFormatting'
import { useMyScope } from '@/hooks/useMyScope'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { button } from '@/components/attendance/presentation'
import { BookingDialog, BookingEditor } from './BookingEditor'
import { ServiceWaitlist } from './ServiceWaitlist'
import { BookingActions } from './BookingActions'
import { DepositRefund } from './DepositRefund'
import { usePendingBookingWrite } from './pending-write'
import { bookingApi, bookingRequest, BookingDate, BookingPicker, BookingSelect, useBookingError, type AppointmentBranch } from './booking-ui'

export type BookingStatus = 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
type AgendaRow = { id: string; status: BookingStatus; startsAt: string; serviceEndsAt: string; blockedUntil: string;
  staffName?: string; customerName?: string; needsResolution: boolean }
type AgendaPage = { rows: AgendaRow[]; nextCursor: string | null; canCreate: boolean; timeZone: string }

function Agenda({ branch, day, staff, refresh, open, branches, saved }: {
  branch: AppointmentBranch; day: string; staff: string; refresh: number; open: (row: AgendaRow) => void; branches: AppointmentBranch[]; saved: () => void
}) {
  const t = useTranslations('serviceAppointments')
  const text = useBookingError()
  const [page, setPage] = useState<AgendaPage>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [readGeneration, setReadGeneration] = useState(refresh)
  const { pending: pendingCreate } = usePendingBookingWrite('create')
  const abort = useRef<AbortController>(null)
  const query = new URLSearchParams({ branchId: branch.id, day, ...(staff && { staffUserId: staff }) }).toString()
  const active = readGeneration === refresh ? page : undefined
  const format = useFormatting({ timeZone: active?.timeZone ?? branch.timeZone })

  useEffect(() => {
    const request = new AbortController()
    abort.current = request
    bookingRequest<AgendaPage>(bookingApi + '?' + query, { signal: request.signal })
      .then(result => {
        if (!request.signal.aborted) { setReadGeneration(refresh); setPage(result); setError(''); setBusy(false) }
      })
      .catch(cause => {
        if (!request.signal.aborted) { setError(text(cause)); setBusy(false) }
      })
    return () => request.abort()
    // The response is keyed by filters and refresh generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, refresh, retry])

  async function more() {
    const signal = abort.current?.signal
    if (busy || !active?.nextCursor || !signal) return
    setBusy(true)
    setError('')
    try {
      const next = await bookingRequest<AgendaPage>(bookingApi + '?' + query + '&cursor=' + encodeURIComponent(active.nextCursor), { signal })
      if (signal.aborted) return
      const ids = new Set(active.rows.map(row => row.id))
      setPage({ ...next, rows: [...active.rows, ...next.rows.filter(row => !ids.has(row.id))] })
    } catch (cause) {
      if (!signal.aborted) setError(text(cause))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return <section className="grid min-w-0 gap-3" aria-label={t('agenda')}>
    {(!active && !error && (busy || readGeneration !== refresh)) && <p role="status">{t('loading')}</p>}
    {error && <p role="alert">{error}</p>}
    {!active && error && <Button className={button} onClick={() => { setBusy(true); setError(''); setRetry(retry + 1) }}>{t('retry')}</Button>}
    <div><BookingDialog title={t('newBooking')} triggerVisible={!!pendingCreate || active?.canCreate === true}>
      {close => <BookingEditor branches={branches} initialBranch={branch.id} initialDay={day}
        saved={() => { close(); saved() }} refresh={saved} />}
    </BookingDialog></div>
    {active && <>
      <p className="text-sm">{t('availabilityNotice')}</p>
      {!active.canCreate && <p role="status">{t('retired')}</p>}
      {!active.rows.length && !active.nextCursor && <p>{t('empty')}</p>}
      {!!active.rows.length && <div className="min-w-0 max-w-full overflow-x-auto rounded-lg border border-pp-border"
        tabIndex={0} role="region" aria-label={t('agenda')}>
        <table className="min-w-[680px] w-full border-collapse text-start text-sm">
          <thead className="bg-pp-surface-2">
            <tr>{(['customer', 'staff', 'statusLabel', 'start', 'finish', 'release', 'details'] as const).map(key =>
              <th key={key} scope="col" className="p-3 text-start">{t(key)}</th>)}</tr>
          </thead>
          <tbody>{active.rows.map(row => <tr key={row.id} className="border-t border-pp-border">
            <td className="max-w-44 break-words p-3">{row.customerName ?? '—'}</td>
            <td className="max-w-44 break-words p-3">{row.staffName ?? '—'}</td>
            <td className="p-3">
              <span>{t(`status.${row.status}`)}</span>
              {row.needsResolution && <p>{t('resolution')}</p>}
              {(row.status === 'cancelled' || row.status === 'no_show') && <p>{t('released')}</p>}
              {format.formatCivilDate(new Date(row.startsAt)) !== format.formatCivilDate(new Date(Date.parse(row.blockedUntil) - 1)) && <p>{t('overnight')}</p>}
            </td>
            {(['startsAt', 'serviceEndsAt', 'blockedUntil'] as const).map(field => <td key={field} className="whitespace-nowrap p-3">
              <bdi>{format.formatDateTime(row[field])}</bdi>
            </td>)}
            <td className="p-3"><Button className={button} onClick={() => open(row)}>{t('details')}</Button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {active.nextCursor && <>
        <p role="status">{t('incomplete')}</p>
        <Button className={button + ' justify-self-start'} disabled={busy} onClick={more}>{t('loadMore')}</Button>
      </>}
    </>}
  </section>
}

export function ServiceAppointments({ branches }: { branches: AppointmentBranch[] }) {
  const t = useTranslations('serviceAppointments')
  const router = useRouter()
  const params = useSearchParams()
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '')
  const [day, setDay] = useState(branches[0]?.today ?? '')
  const [staff, setStaff] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [id, setId] = useState(params.get('appointment') ?? '')
  const trigger = useRef<HTMLElement | null>(null)
  const refreshAgenda = () => setRefresh(value => value + 1)
  useDataChange('*', event => {
    if (['service', 'service-appointment', 'employee-profile', 'user', 'branch', 'activity', 'settings'].includes(event.type)) {
      refreshAgenda()
    }
  })
  const branch = branches.find(row => row.id === branchId)
  const open = (value: string) => {
    if (value) trigger.current = document.activeElement as HTMLElement | null
    setId(value)
    const url = new URL(window.location.href)
    if (value) url.searchParams.set('appointment', value)
    else url.searchParams.delete('appointment')
    window.history.replaceState(null, '', url)
    if (!value) requestAnimationFrame(() => trigger.current?.focus())
  }
  if (!branch) return <p>{t('errors.NOT_FOUND')}</p>
  return <main className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-4 p-3 md:p-5">
    <h1 className="text-2xl font-semibold">{t('title')}</h1>
    <div className="grid min-w-0 gap-3 rounded-xl border border-pp-border bg-pp-surface p-3 md:grid-cols-3">
      <BookingSelect label={t('branch')} value={branchId} rows={branches.map(row => ({ id: row.id, label: row.name }))}
        setValue={value => { setBranchId(value); setDay(branches.find(row => row.id === value)?.today ?? day); setStaff(''); open('') }} />
      <BookingDate label={t('day')} value={day} setValue={setDay} />
      <BookingPicker key={branchId} branchId={branchId} kind="staff" value={staff} allowAll pick={row => setStaff(row.id === 'all' ? '' : row.id)} />
    </div>
    {day && <Agenda key={[branchId, day, staff].join('/')} branch={branch} day={day} staff={staff} refresh={refresh}
      branches={branches} saved={refreshAgenda} open={row => open(row.id)} />}
    {day && <ServiceWaitlist key={branchId+day} branchId={branchId} day={day} staffId={staff} refresh={refresh} />}
    {!id && <DepositRefund key={branchId} branchId={branchId} refresh={refresh} />}
    {id && <BookingActions key={id} id={id} branches={branches} refresh={refresh}
      close={() => open('')} changed={destination => {
        refreshAgenda()
        if (destination && !branches.some(branch => branch.id === destination)) router.refresh()
      }} />}
  </main>
}

export function ScopedServiceAppointments({ branches }: { branches: AppointmentBranch[] }) {
  const t = useTranslations('serviceAppointments')
  const company = useCompany()
  const { scope, loading } = useMyScope(company)
  if (!scope) return <p role="status">{loading ? t('loading') : t('errors.NOT_FOUND')}</p>
  const visible = scope.mode === 'company' ? branches : branches.filter(branch => scope.branchIds.includes(branch.id))
  const key = JSON.stringify([company.tenantId, company.userId, scope.mode,
    scope.mode === 'scoped' && [...scope.branchIds].sort(), visible.map(branch => branch.id)])
  return <ServiceAppointments key={key} branches={visible} />
}

