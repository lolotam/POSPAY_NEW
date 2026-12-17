'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { button, primary } from '@/components/attendance/presentation'
import { BookingDialog } from './BookingEditor'
import { bookingApi, bookingRequest, bookingWrite, BookingRequestError, control, useBookingError } from './booking-ui'

type Buffer = { itemId: string; version: number; bufferMinutes: number }

function BufferForm({ itemId, close }: { itemId: string; close: () => void }) {
  const t = useTranslations('serviceAppointments')
  const text = useBookingError()
  const [current, setCurrent] = useState<Buffer>()
  const [minutes, setMinutes] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [pending, setPending] = useState<{ key: string; body: { expectedVersion: number; bufferMinutes: number } }>()
  const path = bookingApi + '/buffers/' + encodeURIComponent(itemId)
  useEffect(() => {
    const abort = new AbortController()
    bookingRequest<Buffer>(path, { signal: abort.signal })
      .then(row => { if (!abort.signal.aborted) { setCurrent(row); setMinutes(String(row.bufferMinutes)); setError('') } })
      .catch(cause => { if (!abort.signal.aborted) setError(text(cause)) })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, retry])
  const valid = /^\d+$/.test(minutes) && Number(minutes) <= 1440
  async function save() {
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    if (!current || (!pending && !valid)) return
    const attempt = pending ?? { key: crypto.randomUUID(),
      body: { expectedVersion: current.version, bufferMinutes: Number(minutes) } }
    try {
      await bookingRequest(path, bookingWrite('PUT', attempt.body, attempt.key))
      close()
    } catch (cause) {
      if (cause instanceof BookingRequestError && cause.code === 'BUFFER_CHANGED') setCurrent(undefined)
      if (!(cause instanceof BookingRequestError) || ['REQUEST_IN_PROGRESS', 'BOOKING_DEPENDENCY_UNAVAILABLE'].includes(cause.code)) setPending(attempt)
      setError(text(cause))
    }
  }
  return <div className="grid gap-3">
    <p>{t('bufferHelp')}</p>
    {error && <p role="alert">{error}</p>}
    {current ? <>
      <Field className="grid gap-1"><FieldLabel>{t('bufferMinutes')}</FieldLabel>
        <Input className={control} inputMode="numeric" disabled={!!pending} value={minutes}
          onChange={event => setMinutes(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button className={button} disabled={!!pending} onClick={() => setMinutes('0')}>{t('resetBuffer')}</Button>
        <Button className={primary} disabled={!pending && !valid} onClick={save}>{t(pending ? 'retryWrite' : 'save')}</Button>
      </div>
    </> : error ? <Button className={button} onClick={() => setRetry(retry + 1)}>{t('retry')}</Button> : <p role="status">{t('loading')}</p>}
  </div>
}

export function ServiceBufferEditor({ itemId }: { itemId: string }) {
  const t = useTranslations('serviceAppointments')
  return <BookingDialog title={t('editBuffer')}>{close => <BufferForm itemId={itemId} close={close} />}</BookingDialog>
}
