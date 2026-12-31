'use client'

import { useEffect, useRef, useState } from 'react'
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
type Loaded = { path: string; version: number; view?: LinkView }
type Guard = { path: string; version: number; deadline: number; closed: boolean }
type ScopedVersion = { path: string; version: number }
type Notice = {
  path: string
  kind: 'create' | 'attempt'
  target: string
  version: number
  pendingKey?: string
  error?: string
  queued?: boolean
}
const providerLabels = { tap: 'Tap', myfatoorah: 'MyFatoorah', upayments: 'UPayments' }

function resolveNotice(
  noticeState: Notice | undefined,
  path: string,
  pending: { key: string } | undefined,
  view: LinkView | undefined,
  attempt: LinkView['attempt'],
  activeVersion: number,
  providers: LinkView['providers'],
): Notice | undefined {
  if (!noticeState || noticeState.path !== path) return undefined
  if (pending) {
    return noticeState.pendingKey === pending.key && (!attempt || attempt.id === noticeState.target)
      ? noticeState : undefined
  }
  if (!view) return undefined
  if (noticeState.kind === 'attempt') {
    return attempt?.id === noticeState.target && activeVersion === noticeState.version
      ? noticeState : undefined
  }
  return !attempt && !view.reviewRequired && ['awaiting', 'link_pending'].includes(view.state) && providers.length > 0
    ? noticeState : undefined
}

/** Tightens the expiry guard for a single (path, version) without letting older versions overwrite newer ones. */
function tightenGuard(previous: Guard | undefined, path: string, version: number, candidate: number, closed = false): Guard {
  const samePath = previous?.path === path ? previous : undefined
  if (samePath && samePath.version > version) return samePath
  const prior = samePath?.version === version ? samePath : undefined
  const deadline = Math.min(prior?.deadline ?? Infinity, candidate)
  const nextClosed = closed || (prior?.closed ?? false) || deadline <= Date.now()
  if (prior && prior.deadline === deadline && prior.closed === nextClosed) return prior
  return { path, version, deadline, closed: nextClosed }
}

export function DepositLink({ appointmentId, branchId, appointmentVersion, depositVersion, onChange, pendingText, pendingDeadline, parentRefresh }: {
  appointmentId: string; branchId: string; appointmentVersion: number; depositVersion: number; onChange?: () => void
  pendingText?: string; pendingDeadline?: string | null; parentRefresh?: number
}) {
  const t = useTranslations('serviceAppointments.depositLink')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
  const describe = useBookingError()
  const path = `${bookingApi}/${appointmentId}/deposit/payment-link`
  const [loaded, setLoaded] = useState<Loaded>()
  // One boundary per (appointment, deposit version): the earliest known deadline
  // (Infinity while unknown, -Infinity once retired or without an attempt)
  // observed from same-version parent and child responses alike. `closed`
  // records that the boundary elapsed, so the viewer fallback, the active
  // attempt, sharing and the click guards all stop at that same moment. Older
  // versions never constrain a newer version, and an omitted field never widens
  // or revives the same version's boundary.
  const [guard, setGuard] = useState<Guard>()
  const known = loaded?.path === path ? loaded : undefined
  const activeVersion = Math.max(depositVersion, known?.version ?? 0)
  const g = guard?.path === path && guard.version === activeVersion ? guard : undefined
  const parsedDeadline = pendingDeadline === null ? -Infinity
    : pendingDeadline === undefined ? NaN : Date.parse(pendingDeadline)
  const parentDeadline = Number.isNaN(parsedDeadline) ? undefined : parsedDeadline
  const ownParentDeadline = depositVersion >= activeVersion ? parentDeadline : undefined
  const limit = Math.min(g?.deadline ?? Infinity, ownParentDeadline ?? Infinity)
  const closed = Boolean(g?.closed) || limit <= Date.now()
  useEffect(() => {
    if (ownParentDeadline === undefined) return
    setGuard(previous => tightenGuard(previous, path, depositVersion, ownParentDeadline))
  }, [path, depositVersion, ownParentDeadline])
  const [missing, setMissing] = useState<ScopedVersion>()
  const [failed, setFailed] = useState<ScopedVersion>()
  const [invalidated, setInvalidated] = useState<ScopedVersion>()
  const [revision, refresh] = useState(0)
  const [provider, setProvider] = useState('')
  const [busyPath, setBusyPath] = useState<string | null>(null)
  const busy = busyPath === path
  const [noticeState, setNotice] = useState<Notice>()
  const mountedRef = useRef(true)
  const pathRef = useRef(path)
  pathRef.current = path
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const versionRef = useRef({ path, version: depositVersion })
  const parentRef = useRef({ path, version: depositVersion, deadline: pendingDeadline })
  const lastParentRefreshRef = useRef({ path, count: parentRefresh ?? 0 })
  const { pending, remember, clear } = usePendingBookingWrite<object, string>('deposit-link', appointmentId)
  const view = known?.version === activeVersion ? known.view : undefined
  const offered = view?.attempt
  const attempt = offered && !closed ? offered : null
  const preparing = attempt?.url === null && !view?.creationUnknown
  useEffect(() => {
    if (invalidated && (invalidated.path !== path || activeVersion > invalidated.version)) {
      setInvalidated(undefined)
    }
  }, [invalidated, path, activeVersion])
  useEffect(() => {
    const prev = parentRef.current
    const knownVersion = versionRef.current.path === path ? versionRef.current.version : 0
    parentRef.current = { path, version: depositVersion, deadline: pendingDeadline }
    if (prev.path === path && prev.version === depositVersion && prev.deadline !== pendingDeadline
      && depositVersion >= knownVersion) {
      refresh(value => value + 1)
    }
  }, [path, depositVersion, pendingDeadline])
  useEffect(() => {
    const nextCount = parentRefresh ?? 0
    const prev = lastParentRefreshRef.current
    lastParentRefreshRef.current = { path, count: nextCount }
    if (prev.path === path && nextCount > prev.count && failed?.path === path) {
      refresh(value => value + 1)
    }
  }, [path, parentRefresh, failed?.path])
  useEffect(() => {
    let active = true
    let latest = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    if (versionRef.current.path !== path || versionRef.current.version < depositVersion) {
      versionRef.current = { path, version: depositVersion }
    }
    function finish(ticket: number) {
      if (!active || ticket !== latest || !preparing) return
      timer = setTimeout(load, 2500)
    }
    function load() {
      const ticket = ++latest
      bookingRequest<LinkView>(path).then(value => {
        if (!active || ticket !== latest) return
        const childVersion = typeof value.version === 'number' ? value.version : depositVersion
        const currentVersion = versionRef.current.path === path ? versionRef.current.version : 0
        if (childVersion < Math.max(depositVersion, currentVersion)) return
        versionRef.current = { path, version: childVersion }
        const deadline = value.attempt ? Date.parse(value.attempt.expiresAt) : NaN
        const candidate = Number.isFinite(deadline) ? deadline : -Infinity
        setGuard(previous => tightenGuard(previous, path, childVersion, candidate))
        const live = value.attempt && deadline > Date.now() ? value.attempt : null
        setMissing(undefined)
        setFailed(undefined)
        setInvalidated(undefined)
        setLoaded(previous => {
          if (previous?.path === path && previous.version > childVersion) return previous
          return { path, version: childVersion, view: { ...value, attempt: live } }
        })
      }, cause => {
        if (!active || ticket !== latest) return
        const currentVersion = versionRef.current.path === path ? versionRef.current.version : 0
        const targetVersion = Math.max(depositVersion, currentVersion)
        setLoaded(previous => {
          if (previous?.path === path && previous.version > targetVersion) return previous
          return { path, version: targetVersion }
        })
        if (cause instanceof BookingRequestError && cause.status === 404) {
          setMissing(previous => previous?.path === path && previous.version === targetVersion
            ? previous : { path, version: targetVersion })
          setFailed(undefined)
        } else {
          setMissing(undefined)
          setFailed(previous => previous?.path === path && previous.version === targetVersion
            ? previous : { path, version: targetVersion })
        }
      }).then(() => finish(ticket))
    }
    load()
    return () => { active = false; clearTimeout(timer) }
  }, [path, depositVersion, preparing, revision])
  const hasAttempt = Boolean(offered)
  useEffect(() => {
    if (!g || g.closed || g.deadline === Infinity) return
    const delay = g.deadline - Date.now()
    if (delay > 2_147_483_647) return
    const timer = setTimeout(() => {
      setGuard(previous => previous?.path === path && previous.version === activeVersion
        ? { ...previous, closed: true } : previous)
      if (hasAttempt) refresh(value => value + 1)
    }, Math.max(delay, 0))
    return () => clearTimeout(timer)
  }, [path, activeVersion, g, hasAttempt])

  // A click can land after the deadline but before the timer fires, so the
  // handler rechecks the same boundary the timer uses and closes it once.
  function live() {
    if (!attempt) return false
    const deadline = Date.parse(attempt.expiresAt)
    if (limit > Date.now() && deadline > Date.now()) return true
    setGuard(previous => tightenGuard(previous, path, activeVersion,
      Math.min(limit, Number.isFinite(deadline) ? deadline : Infinity), true))
    refresh(value => value + 1)
    return false
  }

  async function act(suffix: string, input: object) {
    const intent = pending ?? remember(input, suffix)
    // Feedback belongs to the attempt the request targets (from the saved
    // suffix), not to whichever attempt happens to be shown when it settles.
    const target = (intent.display ?? '').split('/')[1] ?? ''
    const kind = target ? 'attempt' : 'create'
    const originPath = path
    const originVersion = activeVersion
    setBusyPath(originPath)
    setNotice({ path: originPath, kind, target, version: originVersion, pendingKey: intent.key })
    try {
      await bookingRequest(path + (intent.display ?? ''), bookingWrite('POST', intent.body, intent.key))
      clear(intent)
      if (!mountedRef.current || pathRef.current !== originPath) return
      if (intent.display?.endsWith('/send')) {
        setNotice({ path: originPath, kind, target, version: originVersion, queued: true })
      }
      onChange?.()
    } catch (cause) {
      const decisive = isDecisiveBookingError(cause) && cause.status < 500
      if (decisive) clear(intent)
      if (!mountedRef.current || pathRef.current !== originPath) return
      if (decisive && (kind === 'attempt' || cause.status === 409)) {
        setInvalidated({ path: originPath, version: originVersion })
      }
      setNotice({
        path: originPath,
        kind,
        target,
        version: originVersion,
        ...(decisive ? {} : { pendingKey: intent.key }),
        error: describe(cause),
      })
    } finally {
      if (mountedRef.current && pathRef.current === originPath) {
        setBusyPath(null)
        refresh(value => value + 1)
      }
    }
  }

  const providers = Array.isArray(view?.providers) ? view.providers : []
  const notice = resolveNotice(noticeState, path, pending, view, attempt, activeVersion, providers)

  if (!view) {
    const showMissingPending = Boolean(pendingText) && missing?.path === path && missing.version === activeVersion && !closed
    const showTransientViewerPending = Boolean(pendingText) && failed?.path === path && failed.version === activeVersion
      && ownParentDeadline !== undefined && Number.isFinite(ownParentDeadline) && !closed
      && !(invalidated?.path === path && invalidated.version === activeVersion)
    if (pending) {
      return <section className="grid gap-2" aria-label={t('title')}>
        {(showMissingPending || showTransientViewerPending) && <p role="status">{pendingText}</p>}
        {notice?.error && <p role="alert">{notice.error}</p>}
        <Button className={button} disabled={busy} onClick={() => act(pending.display ?? '', pending.body)}>
          {t('retry')}
        </Button>
      </section>
    }
    if (showMissingPending) {
      return <section className="grid gap-2" aria-label={t('title')}>
        <p role="status">{pendingText}</p>
      </section>
    }
    if (showTransientViewerPending) return <p role="status">{pendingText}</p>
    return null
  }
  if (!pending && !providers.length && !attempt && !view.reviewRequired) return null
  const phone = attempt?.phone?.replace(/[\s()-]/g, '')
  const whatsapp = attempt?.url && phone && /^\+[1-9]\d{7,14}$/.test(phone)
    ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(attempt.url)}` : null
  const selected = providers.includes(provider as keyof typeof providerLabels) ? provider : providers[0]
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
      providers.length > 0 && <div className="flex flex-wrap items-end gap-2">
        <BookingSelect label={t('provider')} value={selected} setValue={setProvider}
          rows={providers.map(id => ({ id, label: providerLabels[id] }))} />
        <Button className={button} disabled={busy} onClick={() => act('', { branchId, provider: selected,
          expectedDepositVersion: view.version ?? activeVersion, expectedAppointmentVersion: appointmentVersion })}>
          {t('create')}
        </Button>
      </div>}
  </section>
}
