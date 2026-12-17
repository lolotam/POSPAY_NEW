'use client'

import { useEffect, useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { DateInput } from '@ui-sdk/react/date-input'
import { TimeInput } from '@ui-sdk/react/time-input'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { useFormatting } from '@/hooks/useFormatting'
import { button } from '@/components/attendance/presentation'
import type { AppMessages } from '@/i18n/messages'

export const bookingApi = '/api/service-appointments'
export const control = 'min-h-[44px] min-w-[44px] max-w-full rounded-lg border border-pp-border bg-pp-surface px-3 py-2 text-pp-fg'
const segments = control + ' flex flex-wrap items-center gap-1 [&_[role=spinbutton]]:min-h-[44px] [&_[role=spinbutton]]:min-w-[44px] [&_[role=spinbutton]]:text-center'

export type AppointmentBranch = { id: string; name: string; timeZone: string; today: string }
export type BookingOption = { id: string; label: string; durationMinutes?: number; bufferMinutes?: number }
export type OptionsPage = { rows: BookingOption[]; nextCursor: string | null }

export class BookingRequestError extends Error {
  constructor(readonly status: number, readonly code?: string, readonly offsets?: number[]) { super(code) }
}

export function isDecisiveBookingError(error: unknown): error is BookingRequestError & { code: string } {
  return error instanceof BookingRequestError && error.status >= 400 && error.status < 500
    && Boolean(error.code)
}

export async function bookingRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new BookingRequestError(response.status, typeof body?.code === 'string' && body.code ? body.code : undefined, body?.offsets)
  }
  return response.json()
}

export function bookingWrite(method: 'POST' | 'PUT', body: object, key?: string): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) }, body: JSON.stringify(body) }
}

export function useBookingError() {
  const t = useTranslations('serviceAppointments')
  return (error: unknown) => {
    if (!navigator.onLine) return t('errors.offline')
    if (error instanceof BookingRequestError) {
      if (!error.code && error.status === 401) return t('errors.UNAUTHORIZED')
      if (!error.code && error.status === 403) return t('errors.FORBIDDEN')
      const decisive = isDecisiveBookingError(error)
      if (decisive || ['REQUEST_IN_PROGRESS', 'BOOKING_DEPENDENCY_UNAVAILABLE', 'BOOKING_POLICY_UNAVAILABLE', 'BOOKING_PAYROLL_CLOSING'].includes(error.code ?? '')) {
        const code = error.code as keyof AppMessages['serviceAppointments']['errors']
        if (t.has(`errors.${code}`)) return t(`errors.${code}`)
        if (decisive) return t('errors.generic')
      }
    }
    return t('errors.uncertain')
  }
}

export function BookingDate({ label, value, setValue }: { label: string; value: string; setValue: (date: string) => void }) {
  const locale = useLocale()
  return <Field className="grid min-w-0 gap-1"><FieldLabel>{label}</FieldLabel>
    <DateInput locale={locale + '-u-ca-gregory-nu-latn'} value={value || null} onValueChange={date => setValue(date ?? '')}
      className={segments} />
  </Field>
}

export function BookingTime({ label, value, setValue }: { label: string; value: string; setValue: (time: string) => void }) {
  const locale = useLocale()
  const format = useFormatting()
  return <Field className="grid min-w-0 gap-1"><FieldLabel>{label}</FieldLabel>
    <TimeInput locale={locale + '-u-nu-latn'} hourCycle={format.context.timeFormat === '12h' ? 12 : 24}
      value={value || null} onValueChange={time => setValue(time ?? '')} className={segments} />
  </Field>
}

export function BookingSelect({ label, rows, value, setValue, disabled }: {
  label: string; rows: BookingOption[]; value: string; setValue: (id: string) => void; disabled?: boolean
}) {
  const t = useTranslations('serviceAppointments')
  const id = useId()
  return <div className="grid min-w-0 gap-1"><Select value={value || null} onValueChange={id => setValue(id ?? '')} disabled={disabled}
    items={rows.map(row => ({ value: row.id, label: row.label }))}>
    <SelectLabel id={id}>{label}</SelectLabel>
    <SelectTrigger aria-labelledby={id} className={control + ' w-full text-start break-words'}>
      <SelectValue placeholder={t('choose')} />
    </SelectTrigger>
    <SelectContent className="z-50 max-h-[min(45dvh,320px)] max-w-[calc(100vw-32px)] overflow-auto rounded-lg border border-pp-border bg-pp-surface p-1 shadow-lg">
      {rows.map(row => <SelectItem key={row.id} value={row.id} className="flex min-h-[44px] items-center rounded px-3 py-2 break-all data-highlighted:bg-pp-surface-2">
        {row.label}
      </SelectItem>)}
    </SelectContent>
  </Select></div>
}

export function BookingPicker({ branchId, kind, value, pick, allowAll, initialSelection }: {
  branchId: string; kind: 'customer' | 'staff' | 'service'; value: string; pick: (row: BookingOption) => void; allowAll?: boolean
  initialSelection?: BookingOption
}) {
  const t = useTranslations('serviceAppointments')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState<OptionsPage>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState(initialSelection)
  const query = new URLSearchParams({ branchId, kind, search }).toString()
  useEffect(() => {
    const abort = new AbortController()
    bookingRequest<OptionsPage>(bookingApi + '/options?' + query, { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) setPage(result) })
      .catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [query, retry])
  const label = t(kind)
  const rows = page?.rows ?? []
  const options = selected && !rows.some(row => row.id === selected.id) ? [selected, ...rows] : rows
  const withAll = allowAll ? [{ id: 'all', label: t('allStaff') }, ...options] : options
  return <div className="grid min-w-0 gap-2">
    <Field className="grid gap-1"><FieldLabel>{t('searchFor', { label })}</FieldLabel>
      <Input className={control} value={search} onChange={event => { setPage(undefined); setFailed(false); setSearch(event.target.value) }} />
    </Field>
    <BookingSelect label={label} rows={withAll} value={value || (allowAll ? 'all' : '')} setValue={id => {
      const option = withAll.find(row => row.id === id)
      if (option) { setSelected(option); pick(option) }
    }} />
    {page && !rows.length && <p role="status">{t(kind === 'staff' ? 'noStaff' : 'noMatches')}</p>}
    {page?.nextCursor && <Button className={button} onClick={async () => {
      try {
        const next = await bookingRequest<OptionsPage>(bookingApi + '/options?' + query + '&cursor=' + encodeURIComponent(page.nextCursor!))
        setPage(active => active === page ? { rows: [...page.rows, ...next.rows], nextCursor: next.nextCursor } : active)
        setFailed(false)
      } catch { setFailed(true) }
    }}>{t('moreOptions')}</Button>}
    {failed && <Button className={button} onClick={() => { setFailed(false); setRetry(value => value + 1) }}>{t('retry')}</Button>}
  </div>
}
