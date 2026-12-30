'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { button } from '@/components/attendance/presentation'
import { bookingApi, bookingRequest, BookingRequestError, BookingSelect, bookingWrite, isDecisiveBookingError, useBookingError } from './booking-ui'
import { usePendingBookingWrite } from './pending-write'

type LinkView = {
  state: string
  version?: number
  providers: Array<'tap' | 'myfatoorah' | 'upayments'>
  reviewRequired?: boolean
  creationUnknown?: boolean
  attempt: { id: string; url: string | null; phone: string | null; expiresAt: string } | null
}
type Loaded = { key: string; view?: LinkView }
type Guard = { key: string; deadline: number; closed: boolean }
type Notice = { key: string; error?: string; queued?: boolean }
const providerLabels = { tap: 'Tap', myfatoorah: 'MyFatoorah', upayments: 'UPayments' }

export function DepositLink({ appointmentId, branchId, appointmentVersion, depositVersion, onChange, pendingText, pendingDeadline }: {
  appointmentId: string; branchId: string; appointmentVersion: number; depositVersion: number; onChange?: () => void
  pendingText?: string; pendingDeadline?: string | null
}) {
  const t = useTranslations('serviceAppointments.depositLink')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
  const describe = useBookingError()
  const path = `${bookingApi}/${appointmentId}/deposit/payment-link`
  const identity = `${path}#${depositVersion}`
  const [loaded, setLoaded] = useState<Loaded>()
  // One boundary per identity: the earliest known deadline (Infinity while
  // unknown, -Infinity once retired or without an attempt) observed from the
  // parent and the child alike. `closed` records that the boundary elapsed, so
  // the viewer fallback, the active attempt, sharing and the click guards all
  // stop at that same moment. An omitted field never widens or revives it.
  const [guard, setGuard] = useState<Guard>()
  const g = guard?.key === identity ? guard : undefined
  const parsedDeadline = pendingDeadline === null ? -Infinity
    : pendingDeadline === undefined ? NaN : Date.parse(pendingDeadline)
  const parentDeadline = Number.isNaN(parsedDeadline) ? undefined : parsedDeadline
  const limit = Math.min(g?.deadline ?? Infinity, parentDeadline ?? Infinity)
  useEffect(() => {
    if (parentDeadline === undefined) return
    setGuard(previous => {
      const prior = previous?.key === identity ? previous : undefined
      const deadline = Math.min(prior?.deadline ?? Infinity, parentDeadline)
      if (prior && prior.deadline === deadline) return previous
      return { key: identity, deadline, closed: (prior?.closed ?? false) || deadline <= Date.now() }
    })
  }, [identity, parentDeadline])
  const [missing, setMissing] = useState<{ token: string }>()
  const [revision, refresh] = useState(0)
  const [provider, setProvider] = useState('')
  const [busy, setBusy] = useState(false)
  const [noticeState, setNotice] = useState<Notice>()
  const { pending, remember, clear } = usePendingBookingWrite<object, string>('deposit-link', appointmentId)
  const view = loaded?.key === identity ? loaded.view : undefined
  const offered = view?.attempt
  const attempt = offered && !g?.closed ? offered : null
  const preparing = attempt?.url === null && !view?.creationUnknown
  useEffect(() => {
    let active = true
    let latest = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    function finish(ticket: number) {
      if (!active || ticket !== latest || !preparing) return
      timer = setTimeout(load, 2500)
    }
    function load() {
      const ticket = ++latest
      bookingRequest<LinkView>(path).then(value => {
        if (!active || ticket !== latest) return
        const deadline = value.attempt ? Date.parse(value.attempt.expiresAt) : NaN
        const candidate = Number.isFinite(deadline) ? deadline : -Infinity
        setGuard(previous => {
          const prior = previous?.key === identity ? previous : undefined
          const next = Math.min(prior?.deadline ?? Infinity, candidate)
          if (prior && prior.deadline === next) return previous
          return { key: identity, deadline: next, closed: (prior?.closed ?? false) || next <= Date.now() }
        })
        const live = value.attempt && deadline > Date.now() ? value.attempt : null
        setMissing(undefined)
        setLoaded({ key: identity, view: { ...value, attempt: live } })
      }, cause => {
        if (!active || ticket !== latest) return
        setLoaded({ key: identity })
        if (cause instanceof BookingRequestError && cause.status === 404) {
          setMissing(previous => previous?.token === identity ? previous : { token: identity })
        } else setMissing(undefined)
      }).then(() => finish(ticket))
    }
    load()
    return () => { active = false; clearTimeout(timer) }
  }, [path, identity, preparing, revision, pendingDeadline])
  const attemptDeadline = offered ? Date.parse(offered.expiresAt) : NaN
  useEffect(() => {
    if (!g || g.closed || g.deadline === Infinity) return
    const delay = g.deadline - Date.now()
    if (delay > 2_147_483_647) return
    const timer = setTimeout(() => {
      setGuard(previous => previous?.key === identity ? { ...previous, closed: true } : previous)
      if (attemptDeadline === g.deadline) refresh(value => value + 1)
    }, Math.max(delay, 0))
    return () => clearTimeout(timer)
  }, [identity, g, attemptDeadline])

  // A click can land after the deadline but before the timer fires, so the
  // handler rechecks the same boundary the timer uses and closes it once.
  function live() {
    if (!attempt) return false
    const deadline = Date.parse(attempt.expiresAt)
    if (limit > Date.now() && deadline > Date.now()) return true
    setGuard(previous => ({
      key: identity,
      deadline: Math.min(previous?.key === identity ? previous.deadline : Infinity, limit,
        Number.isFinite(deadline) ? deadline : Infinity),
      closed: true,
    }))
    refresh(value => value + 1)
    return false
  }

  async function act(suffix: string, input: object) {
    const intent = pending ?? remember(input, suffix)
    // Feedback belongs to the attempt the request targets (from the saved
    // suffix), not to whichever attempt happens to be shown when it settles.
    const target = (intent.display ?? '').split('/')[1] ?? ''
    const origin = `${identity}|${target}`
    setBusy(true)
    setNotice({ key: origin })
    try {
      await bookingRequest(path + (intent.display ?? ''), bookingWrite('POST', intent.body, intent.key))
      clear(intent)
      if (intent.display?.endsWith('/send')) setNotice({ key: origin, queued: true })
      onChange?.()
    } catch (cause) {
      setNotice({ key: origin, error: describe(cause) })
      if (isDecisiveBookingError(cause) && cause.status < 500) clear(intent)
    } finally {
      setBusy(false)
      refresh(value => value + 1)
    }
  }

  if (!view) {
    if (!pendingText || missing?.token !== identity || g?.closed) return null
    return <section className="grid gap-2" aria-label={t('title')}>
      <p role="status">{pendingText}</p>
    </section>
  }
  if (!Array.isArray(view.providers) || (!view.providers.length && !attempt && !view.reviewRequired)) return null
  const phone = attempt?.phone?.replace(/[\s()-]/g, '')
  const whatsapp = attempt?.url && phone && /^\+[1-9]\d{7,14}$/.test(phone)
    ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(attempt.url)}` : null
  const selected = view.providers.includes(provider as keyof typeof providerLabels) ? provider : view.providers[0]
  const notice = noticeState?.key === `${identity}|${attempt?.id ?? ''}` ? noticeState : undefined
  return <section className="grid gap-2" aria-label={t('title')}>
    {pendingText && attempt && <p role="status">{pendingText}</p>}
    {(view.reviewRequired || view.creationUnknown) && <p role="status">{t('review')}</p>}
    {notice?.error && <p role="alert">{notice.error}</p>}
    {notice?.queued && <p role="status">{t('queued')}</p>}
    {pending && <Button className={button} disabled={busy} onClick={() => act(pending.display ?? '', pending.body)}>
      {t('retry')}
    </Button>}
    {!pending && !view.reviewRequired && attempt && <div className="flex flex-wrap gap-2">
      {!attempt.url && !view.creationUnknown && <p role="status">{t('preparing')}</p>}
      {attempt.url && (['sms', 'email'] as const).map(channel => <Button key={channel}
        className={button} disabled={busy}
        onClick={() => { if (live()) act('/' + attempt.id + '/send', { branchId, channel, locale }) }}>
        {t(channel)}
      </Button>)}
      {whatsapp && <a className={button} href={whatsapp} rel="noopener noreferrer" target="_blank"
        onClick={event => { if (!live()) event.preventDefault() }}
        onAuxClick={event => { if (!live()) event.preventDefault() }}>{t('whatsapp')}</a>}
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
