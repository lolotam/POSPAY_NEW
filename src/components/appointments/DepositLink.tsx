'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { button } from '@/components/attendance/presentation'
import { bookingApi, bookingRequest, BookingSelect, bookingWrite, isDecisiveBookingError, useBookingError } from './booking-ui'
import { usePendingBookingWrite } from './pending-write'

type LinkView = {
  state: string
  version?: number
  providers: Array<'tap' | 'myfatoorah' | 'upayments'>
  reviewRequired?: boolean
  creationUnknown?: boolean
  attempt: { id: string; url: string | null; phone: string | null; expiresAt: string } | null
}
const providerLabels = { tap: 'Tap', myfatoorah: 'MyFatoorah', upayments: 'UPayments' }

export function DepositLink({ appointmentId, branchId, appointmentVersion, depositVersion, onChange }: {
  appointmentId: string; branchId: string; appointmentVersion: number; depositVersion: number; onChange?: () => void
}) {
  const t = useTranslations('serviceAppointments.depositLink')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
  const describe = useBookingError()
  const path = `${bookingApi}/${appointmentId}/deposit/payment-link`
  const [view, setView] = useState<LinkView>()
  const [revision, refresh] = useState(0)
  const [provider, setProvider] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [queued, setQueued] = useState(false)
  const [expiredAt, setExpiredAt] = useState<string>()
  const { pending, remember, clear } = usePendingBookingWrite<object, string>('deposit-link', appointmentId)
  const preparing = view?.attempt?.url === null && !view.creationUnknown
  useEffect(() => {
    let active = true
    const load = () => { bookingRequest<LinkView>(path).then(value => {
      if (active) setView(value)
    }, () => { if (active) setView(undefined) }) }
    if (preparing) {
      const timer = setInterval(load, 2500)
      return () => { active = false; clearInterval(timer) }
    }
    load()
    return () => { active = false }
  }, [path, preparing, revision, depositVersion])
  const expiresAt = view?.attempt?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const delay = Date.parse(expiresAt) - Date.now()
    if (delay > 2_147_483_647) return
    const timer = setTimeout(() => {
      setExpiredAt(expiresAt)
      refresh(value => value + 1)
    }, Math.max(delay, 0))
    return () => clearTimeout(timer)
  }, [expiresAt])

  async function act(suffix: string, input: object) {
    const intent = pending ?? remember(input, suffix)
    setBusy(true)
    setQueued(false)
    setError('')
    try {
      await bookingRequest(path + (intent.display ?? ''), bookingWrite('POST', intent.body, intent.key))
      clear(intent)
      setQueued(intent.display?.endsWith('/send') ?? false)
      onChange?.()
    } catch (cause) {
      setError(describe(cause))
      if (isDecisiveBookingError(cause) && cause.status < 500) clear(intent)
    } finally {
      setBusy(false)
      refresh(value => value + 1)
    }
  }

  if (!view || !Array.isArray(view.providers) || (!view.providers.length && !view.attempt && !view.reviewRequired)) return null
  const attempt = view.attempt?.expiresAt === expiredAt ? null : view.attempt
  const phone = attempt?.phone?.replace(/[\s()-]/g, '')
  const whatsapp = attempt?.url && phone && /^\+[1-9]\d{7,14}$/.test(phone)
    ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(attempt.url)}` : null
  const selected = view.providers.includes(provider as keyof typeof providerLabels) ? provider : view.providers[0]
  return <section className="grid gap-2" aria-label={t('title')}>
    {(view.reviewRequired || view.creationUnknown) && <p role="status">{t('review')}</p>}
    {error && <p role="alert">{error}</p>}
    {queued && <p role="status">{t('queued')}</p>}
    {pending && <Button className={button} disabled={busy} onClick={() => act(pending.display ?? '', pending.body)}>
      {t('retry')}
    </Button>}
    {!pending && !view.reviewRequired && attempt && <div className="flex flex-wrap gap-2">
      {!attempt.url && !view.creationUnknown && <p role="status">{t('preparing')}</p>}
      {attempt.url && (['sms', 'email'] as const).map(channel => <Button key={channel}
        className={button} disabled={busy} onClick={() => act('/' + attempt.id + '/send', { branchId, channel, locale })}>
        {t(channel)}
      </Button>)}
      {whatsapp && <a className={button} href={whatsapp} rel="noopener noreferrer" target="_blank">{t('whatsapp')}</a>}
      <Button className={button} disabled={busy} onClick={() => act('/' + attempt.id + '/cancel', { branchId })}>
        {t('cancel')}
      </Button>
    </div>}
    {!pending && !view.reviewRequired && !attempt && ['awaiting', 'link_pending'].includes(view.state) &&
      view.providers.length > 0 && <div className="flex flex-wrap items-end gap-2">
        <BookingSelect label={t('provider')} value={selected} setValue={setProvider}
          rows={view.providers.map(id => ({ id, label: providerLabels[id] }))} />
        <Button className={button} disabled={busy} onClick={() => act('', { branchId, provider: selected,
          expectedDepositVersion: view.version ?? depositVersion, expectedAppointmentVersion: appointmentVersion })}>
          {t('create')}
        </Button>
      </div>}
  </section>
}
