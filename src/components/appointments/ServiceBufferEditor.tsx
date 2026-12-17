'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { button, primary } from '@/components/attendance/presentation'
import { BookingDialog } from './BookingEditor'
import { usePendingBookingWrite } from './pending-write'
import { bookingApi, bookingRequest, bookingWrite, control, isDecisiveBookingError, useBookingError } from './booking-ui'

type Buffer = { itemId: string; version: number; bufferMinutes: number }

function BufferForm({ itemId, close }: { itemId: string; close: () => void }) {
  const t = useTranslations('serviceAppointments')
  const text = useBookingError()
  const [current, setCurrent] = useState<Buffer>()
  const [minutes, setMinutes] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const { pending, remember, clear } = usePendingBookingWrite<{ expectedVersion: number; bufferMinutes: number }>('buffer', itemId)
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
    if (inFlight.current) return
    if (!navigator.onLine) { setError(t('errors.offline')); return }
    if (!pending && (!current || !valid)) return
    const attempt = pending ?? remember({ expectedVersion: current!.version, bufferMinutes: Number(minutes) })
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      await bookingRequest(path, bookingWrite('PUT', attempt.body, attempt.key))
      clear(attempt)
      close()
    } catch (cause) {
      if (isDecisiveBookingError(cause)) {
        clear(attempt)
        if (cause.code === 'BUFFER_CHANGED') setCurrent(undefined)
      }
      setError(text(cause))
    } finally { inFlight.current = false; setBusy(false) }
  }
  return <div className="grid gap-3">
    <p>{t('bufferHelp')}</p>
    {error && <p role="alert">{error}</p>}
    {current || pending ? <>
      <Field className="grid gap-1"><FieldLabel>{t('bufferMinutes')}</FieldLabel>
        <Input className={control} inputMode="numeric" disabled={!!pending} value={pending ? String(pending.body.bufferMinutes) : minutes}
          onChange={event => setMinutes(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button className={button} disabled={!!pending} onClick={() => setMinutes('0')}>{t('resetBuffer')}</Button>
        <Button className={primary} disabled={busy || (!pending && !valid)} onClick={save}>{t(pending ? 'retryWrite' : 'save')}</Button>
      </div>
    </> : error ? <Button className={button} onClick={() => setRetry(retry + 1)}>{t('retry')}</Button> : <p role="status">{t('loading')}</p>}
  </div>
}

export function ServiceBufferEditor({ itemId }: { itemId: string }) {
  const t = useTranslations('serviceAppointments')
  return <BookingDialog title={t('editBuffer')}>{close => <BufferForm itemId={itemId} close={close} />}</BookingDialog>
}
