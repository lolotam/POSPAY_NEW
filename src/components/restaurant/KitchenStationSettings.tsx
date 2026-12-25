'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Input } from '@ui-sdk/react/input'
import { useLocale, useTranslations } from 'next-intl'
import { useKitchenStationPermissions } from '@/hooks/useKitchenStationPermissions'
import type { AppMessages } from '@/i18n/messages'
import type { StationBlockingSummary, StationConfig } from '@/lib/pos/kitchen-stations'
import type { StationEdit } from '@/lib/validation/schemas/kitchen-stations'

const control = 'min-h-[44px] min-w-[44px] max-w-full whitespace-normal rounded-lg border border-pp-fg-muted px-3 disabled:opacity-60'
const codes: Extract<keyof AppMessages['errors']['codes'], `KITCHEN_${string}`>[] = [
  'KITCHEN_STATION_INELIGIBLE', 'KITCHEN_STATION_NAME_INVALID', 'KITCHEN_STATION_NAME_EXISTS',
  'KITCHEN_STATION_ASSIGNMENT_INVALID', 'KITCHEN_DEFAULT_STATION_REQUIRED', 'KITCHEN_STATION_BUSY',
  'KITCHEN_STATION_FORBIDDEN', 'KITCHEN_STATION_NOT_FOUND', 'KITCHEN_STATION_CHANGED',
  'KITCHEN_STATION_ACTIVATION_DISABLED',
]

type PendingImpact =
  | { kind: 'deactivate'; revision: number; station: StationConfig['stations'][number] }
  | { kind: 'disable'; revision: number }

function isBlockingSummary(value: unknown): value is StationBlockingSummary {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.stationId === 'string' &&
    typeof row.name === 'string' &&
    typeof row.nameAr === 'string' &&
    typeof row.active === 'number' && Number.isFinite(row.active) &&
    typeof row.notices === 'number' && Number.isFinite(row.notices) &&
    typeof row.deliveries === 'number' && Number.isFinite(row.deliveries)
}

export function KitchenStationSettings({ branchId }: { branchId?: string }) {
  const { configure, pending } = useKitchenStationPermissions()
  const t = useTranslations('settings.kitchenStations')
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const connected = () => setOnline(true)
    const disconnected = () => setOnline(false)
    window.addEventListener('online', connected)
    window.addEventListener('offline', disconnected)
    return () => {
      window.removeEventListener('online', connected)
      window.removeEventListener('offline', disconnected)
    }
  }, [])
  if (!configure) return branchId ? null : <p role="status">{t(pending ? 'loading' : 'unavailable')}</p>
  if (!online) return <p role="status">{t('offline')}</p>
  return <section className="min-w-0 space-y-3 border-t border-pp-border pt-4 [overflow-wrap:anywhere]">
    <h2 className="font-semibold">{t('title')}</h2>
    {branchId ? <Panel key={branchId} id={branchId}/> : <BranchPicker/>}
  </section>
}

function BranchPicker() {
  const t = useTranslations('settings.kitchenStations')
  const locale = useLocale()
  const [list, setList] = useState<{ id: string; name: string; nameAr: string | null }[]>()
  const [id, select] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    fetch('/api/branches/kitchen-stations', { signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw Error()
      const data = await response.json()
      if (!signal.aborted) setList(data)
    }).catch(() => { if (!signal.aborted) fail(true) })
    return () => controller.abort()
  }, [])
  if (failed) return <p role="alert">{t('unavailable')}</p>
  if (!list?.length) return <p role="status">{t(list ? 'none' : 'loading')}</p>
  return <>
    <div className="flex flex-wrap gap-2">
      {list.map(b => <Button key={b.id} className={control + ' aria-pressed:font-bold aria-pressed:border-pp-accent'}
        aria-pressed={id === b.id} onClick={() => select(b.id)}>{locale === 'ar' && b.nameAr || b.name}</Button>)}
    </div>
    {id && <Panel key={id} id={id}/>}
  </>
}

function Panel({ id }: { id: string }) {
  const t = useTranslations('settings.kitchenStations')
  const errors = useTranslations('errors.codes')
  const locale = useLocale()
  const [config, show] = useState<StationConfig>()
  const [page, go] = useState(0)
  const [attempt, reload] = useState(0)
  const [busy, saving] = useState(false)
  const [message, warn] = useState('')
  const [stale, conflict] = useState(false)
  const [blocking, setBlocking] = useState<StationBlockingSummary[]>([])
  const pending = useRef<{ key: string; body: string } | null>(null)
  const url = '/api/branches/' + id + '/kitchen-stations?page=' + page
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    fetch(url, { signal, cache: 'no-store' }).then(async response => {
      const data = await response.json()
      if (signal.aborted) return
      if (!response.ok || data.branchId !== id) {
        const code = codes.find(key => key === data.code)
        warn(code ? errors(code) : t('unavailable'))
        return
      }
      show(data)
    }).catch(() => { if (!signal.aborted) warn(t('unavailable')) })
    return () => controller.abort()
  }, [url, id, attempt, t, errors])

  function reset(next: number) {
    pending.current = null
    warn('')
    setBlocking([])
    show(undefined)
    conflict(false)
    go(next)
    reload(value => value + 1)
  }

  async function save(edit: StationEdit) {
    if (!config || busy || stale || !navigator.onLine) return
    const body = JSON.stringify({ expectedRevision: config.revision, ...edit })
    const key = pending.current?.body === body ? pending.current.key : crypto.randomUUID()
    pending.current = { key, body }
    saving(true)
    warn('')
    setBlocking([])
    try {
      const response = await fetch(url, { method: 'PUT', body, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
      if ([401, 403, 404, 503].includes(response.status)) show(undefined)
      const data = await response.json()
      if (!response.ok) {
        const code = codes.find(key => key === data.code)
        conflict(code === 'KITCHEN_STATION_CHANGED')
        warn(code ? errors(code) : t('unavailable'))
        setBlocking(response.status === 409 && data.code === 'KITCHEN_STATION_BUSY' && Array.isArray(data.blocking)
          ? data.blocking.filter(isBlockingSummary)
          : [])
        return
      }
      if (data.branchId !== id) throw Error()
      pending.current = null
      setBlocking([])
      show(data)
    } catch {
      warn(t('unavailable'))
    } finally {
      saving(false)
    }
  }

  return <>
    {message && <p className="text-pp-danger" role="alert">{message}</p>}
    {blocking.length > 0 && <div role="region" aria-label={t('blockingHeading')}
      className="min-w-0 space-y-1 rounded-lg border border-pp-border p-3 [overflow-wrap:anywhere]">
      <p className="font-semibold">{t('blockingHeading')}</p>
      <ul className="space-y-1">
        {blocking.map(row => <li key={row.stationId}>
          <strong><bdi>{locale === 'ar' ? row.nameAr || row.name : row.name || row.nameAr}</bdi></strong>{' '}
          <span>{t('busy', {
            active: String(row.active), notices: String(row.notices), deliveries: String(row.deliveries),
          })}</span>
        </li>)}
      </ul>
    </div>}
    {!config && !message && <p role="status">{t('loading')}</p>}
    {(message || config) && <Button className={control} disabled={busy} onClick={() => reset(page)}>
      {t(config ? 'reload' : 'retry')}
    </Button>}
    {config && <>
      {typeof config.legacyActive === 'number' && config.legacyActive > 0 && (
        <p role="status" className="text-sm text-pp-fg-muted">
          {t('legacyActive', { count: String(config.legacyActive) })}
        </p>
      )}
      <fieldset disabled={busy || stale} className="min-w-0 space-y-4">
        <Editor key={config.revision} config={config} save={save}/>
        <div className="flex flex-wrap gap-2">
          {page > 0 && <Button className={control} onClick={() => reset(page - 1)}>{t('previous')}</Button>}
          {config.more && <Button className={control} onClick={() => reset(page + 1)}>{t('next')}</Button>}
        </div>
      </fieldset>
    </>}
  </>
}

function Editor({ config, save }: { config: StationConfig; save: (edit: StationEdit) => Promise<void> }) {
  const t = useTranslations('settings.kitchenStations')
  const locale = useLocale()
  const [id, edit] = useState('')
  const [name, english] = useState('')
  const [nameAr, arabic] = useState('')
  const [subject, select] = useState('')
  const [pendingImpact, setPendingImpact] = useState<PendingImpact | null>(null)
  const { enabled, stations, catalogue } = config
  const draft = !!(id || name || nameAr)
  const label = (station: StationConfig['stations'][number]) => station.name + ' / ' + station.nameAr
  const stationLabel = (station: StationConfig['stations'][number]) =>
    locale === 'ar' ? station.nameAr || station.name : station.name || station.nameAr

  return <>
    <Button disabled={draft || !enabled} className={control} aria-pressed={enabled}
      onClick={() => { if (enabled) setPendingImpact({ kind: 'disable', revision: config.revision }) }}>
      {t(enabled ? 'disable' : 'enable')}
    </Button>
    {!enabled && <p role="status" className="text-sm text-pp-fg-muted">{t('activationDisabled')}</p>}
    {stations.map(s => <div key={s.id} className="space-y-1 border-b border-pp-border pb-3">
      <strong><bdi>{label(s)}</bdi> {s.isGeneral && t('general')} {!s.isActive && t('inactive')}</strong>
      <p>{t('impact', { count: String(s.impact) })}</p>
      {!!(s.active || s.notices || s.deliveries) && <p className="text-pp-danger">
        {t('busy', { active: String(s.active), notices: String(s.notices), deliveries: String(s.deliveries) })}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button className={control} disabled={draft} onClick={() => {
          edit(s.id)
          english(s.name)
          arabic(s.nameAr)
        }}>{t('rename')}</Button>
        {!s.isGeneral && <Button className={control} disabled={draft} onClick={() => {
          if (s.isActive) setPendingImpact({ kind: 'deactivate', revision: config.revision, station: s })
          else void save({ stations: [{ op: 'activate', id: s.id }] })
        }}>{t(s.isActive ? 'deactivate' : 'activate')}</Button>}
      </div>
    </div>)}
    <div className="grid min-w-0 gap-2">
      <label>{t('english')}
        <Input className={control + ' block w-full'} dir="ltr" aria-label={t('english')}
          value={name} maxLength={100} onValueChange={english}/>
      </label>
      <label>{t('arabic')}
        <Input className={control + ' block w-full'} dir="rtl" aria-label={t('arabic')}
          value={nameAr} maxLength={100} onValueChange={arabic}/>
      </label>
      <Button className={control} disabled={!name.trim() || !nameAr.trim()} onClick={() => save({
        stations: [id ? { op: 'rename', id, name, nameAr } : { op: 'create', name, nameAr }],
      })}>{t(id ? 'save' : 'add')}</Button>
      {draft && <Button className={control} onClick={() => { edit(''); english(''); arabic('') }}>{t('cancel')}</Button>}
    </div>
    <h3 className="font-semibold">{t('assignments')}</h3>
    {catalogue.map(row => {
      const { kind, id } = row
      const key = kind + id
      const current = stations.find(s => s.id === row.stationId)
      const target = stations.find(s => s.id === row.effectiveId)
      return <div key={key} className="space-y-2 border-b border-pp-border pb-3">
        <p>{t(kind)} · <bdi>{row.name}</bdi> {!row.isActive && t('inactive')}</p>
        {current && <p>{label(current)} {row.inactive && t('inactive')}</p>}
        {row.fallback && <p>{t('fallback')}</p>}
        {target && <p>{t('destination', { station: label(target) })}</p>}
        <Button className={control} disabled={draft} aria-expanded={subject === key}
          onClick={() => select(subject === key ? '' : key)}>{t('assign', { name: row.name })}</Button>
        {subject === key && <div className="flex flex-wrap gap-2">
          {row.isActive && stations.filter(s => s.isActive).map(s =>
            <Button key={s.id} className={control} disabled={draft} onClick={() => save({
              assignments: [{ kind, id, op: 'set', stationId: s.id }],
            })}>{label(s)}</Button>)}
          {current && <Button className={control} disabled={draft} onClick={() => save({
            assignments: [{ kind, id, op: 'clear' }],
          })}>{t('clear')}</Button>}
        </div>}
      </div>
    })}
    {pendingImpact && (
      <AlertDialog open onOpenChange={(next, details) => {
        if (next) return
        const current = pendingImpact
        setPendingImpact(null)
        if (details.returnValue !== 'confirm' || current.revision !== config.revision) return
        if (current.kind === 'disable') void save({ enabled: false })
        else void save({ stations: [{ op: 'deactivate', id: current.station.id }] })
      }}>
        <AlertDialogBackdrop />
        <AlertDialogContent dir={locale === 'ar' ? 'rtl' : 'ltr'}>
          <AlertDialogTitle>
            {t(pendingImpact.kind === 'deactivate' ? 'confirmDeactivateTitle' : 'confirmDisableTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {pendingImpact.kind === 'deactivate'
              ? t('confirmDeactivateDescription', {
                  station: stationLabel(pendingImpact.station),
                  count: String(pendingImpact.station.impact),
                  revision: String(pendingImpact.revision),
                })
              : t('confirmDisableDescription', { revision: String(pendingImpact.revision) })}
          </AlertDialogDescription>
          <AlertDialogClose className={control}>{t('confirmCancel')}</AlertDialogClose>
          <AlertDialogClose className={control} value="confirm"
            data-agent-confirm={t(pendingImpact.kind === 'deactivate' ? 'confirmDeactivateApply' : 'confirmDisableApply')}>
            {t(pendingImpact.kind === 'deactivate' ? 'confirmDeactivateApply' : 'confirmDisableApply')}
          </AlertDialogClose>
        </AlertDialogContent>
      </AlertDialog>
    )}
  </>
}
