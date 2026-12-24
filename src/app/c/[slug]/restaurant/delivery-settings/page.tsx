'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { button } from '@/components/attendance/presentation'
import { useCanConfigureDelivery, usePermissionsPending } from '@/hooks/usePermission'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { deliveryPolicyConfigSchema } from '@/lib/validation/schemas/restaurant-delivery'
import { normalizeDeliveryAmount } from '@/lib/pos/delivery/calc'
import type { DeliveryDayHours, WeeklyHours } from '@/lib/pos/delivery/types'
import { DeliveryAreaEditor, type DeliveryAreaDraft } from '@/components/restaurant/DeliveryAreaEditor'
import {
  DeliveryHoursEditor,
  buildCalendarExceptions,
  buildWeeklyHours,
  dayHoursToDraft,
  weeklyHoursToDraft,
  type DeliveryExceptionDraft,
  type WeeklyHoursDraft,
} from '@/components/restaurant/DeliveryHoursEditor'
import { DeliveryPolicyActivation } from '@/components/restaurant/DeliveryPolicyActivation'

interface BranchOption {
  id: string
  name: string
  nameAr: string | null
  code: string
}

interface PolicyAreaView {
  id: string
  nameAr: string
  nameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
}

interface PolicyExceptionView {
  localDate: string
  hours: DeliveryDayHours
}

interface PolicyView {
  branch: { id: string; name: string; nameAr: string | null; code: string }
  currency: string
  timeZone: string | null
  revision: number
  isActive: boolean
  activatedAt: string | null
  weeklyHours: WeeklyHours | null
  areas: PolicyAreaView[]
  calendarExceptions: PolicyExceptionView[]
  updatedAt: string | null
  updatedBy: string | null
}

interface DraftState {
  areas: DeliveryAreaDraft[]
  hours: WeeklyHoursDraft
  exceptions: DeliveryExceptionDraft[]
}

function normalizeDraftAmount(value: string | null, currency: string): string {
  if (value === null) return ''
  const trimmed = value.trim()
  if (trimmed === '') return ''
  try {
    return normalizeDeliveryAmount(trimmed, currency)
  } catch {
    return value
  }
}

function viewToDraft(view: PolicyView): DraftState {
  return {
    areas: view.areas.map((area) => ({
      key: area.id,
      id: area.id,
      nameAr: area.nameAr,
      nameEn: area.nameEn,
      fee: normalizeDraftAmount(area.fee, view.currency),
      minimumOrder: normalizeDraftAmount(area.minimumOrder, view.currency),
      freeDeliveryFrom: normalizeDraftAmount(area.freeDeliveryFrom, view.currency),
      isActive: area.isActive,
    })),
    hours: weeklyHoursToDraft(view.weeklyHours),
    exceptions: view.calendarExceptions.map((exception, index) => ({
      key: `exception-${index}-${exception.localDate}`,
      localDate: exception.localDate,
      day: dayHoursToDraft(exception.hours),
    })),
  }
}

type ValidationNotice = 'incomplete' | 'zoneInvalid' | 'zoneOverlap' | 'hoursInvalid'

function classifyClientIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): ValidationNotice {
  const normalized = issues.map((issue) => ({
    field: issue.path.map(String).join('.'),
    message: issue.message,
  }))
  if (
    normalized.some(
      (issue) =>
        issue.message.includes('complete weekly calendar') ||
        issue.message.includes('at least one active delivery area'),
    )
  ) {
    return 'incomplete'
  }
  if (
    normalized.some((issue) => {
      const field = issue.field
      return (
        field === 'weeklyHours' ||
        field.startsWith('weeklyHours.') ||
        field === 'calendarExceptions' ||
        field.startsWith('calendarExceptions.')
      )
    })
  ) {
    return 'hoursInvalid'
  }
  if (
    normalized.some((issue) => {
      const field = issue.field
      return (
        (field === 'areas' || field.startsWith('areas.')) &&
        /unique|duplicate|overlap/i.test(issue.message)
      )
    })
  ) {
    return 'zoneOverlap'
  }
  return 'zoneInvalid'
}

const NOTICES = {
  saved: 'saved',
  incomplete: 'incomplete',
  zoneInvalid: 'zoneInvalid',
  zoneOverlap: 'zoneOverlap',
  hoursInvalid: 'hoursInvalid',
  conflict: 'conflict',
  saveFailed: 'saveFailed',
  forbidden: 'forbidden',
  notFound: 'notFound',
  loadFailed: 'loadFailed',
} as const

type NoticeKey = keyof typeof NOTICES

type LoadState = 'idle' | 'loading' | 'ready' | 'failed' | 'forbidden' | 'notFound'

export default function DeliverySettingsPage() {
  return (
    <CompanyScopeGuard>
      <DeliverySettingsScreen />
    </CompanyScopeGuard>
  )
}

function DeliverySettingsScreen() {
  const t = useTranslations('restaurant.deliverySettings')
  const errorDisplay = useErrorDisplay()
  const canConfigure = useCanConfigureDelivery()
  const permissionsPending = usePermissionsPending()

  const [branches, setBranches] = useState<BranchOption[] | null>(null)
  const [branchesRetry, setBranchesRetry] = useState(0)
  const [branchId, setBranchId] = useState('')
  const [view, setView] = useState<PolicyView | null>(null)
  const [areas, setAreas] = useState<DeliveryAreaDraft[]>([])
  const [hours, setHours] = useState<WeeklyHoursDraft>(() => weeklyHoursToDraft(null))
  const [exceptions, setExceptions] = useState<DeliveryExceptionDraft[]>([])
  const [intendedActive, setIntendedActive] = useState(false)
  const [loadState, setLoadState] = useState<LoadState>('idle')
  const [loadVersion, setLoadVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [noticeKey, setNoticeKey] = useState<NoticeKey | null>(null)
  const [serverMessage, setServerMessage] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)

  useEffect(() => {
    if (!canConfigure || permissionsPending) return
    const controller = new AbortController()
    setLoadState('loading')
    fetch('/api/branches/options', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error('branches')
        const rows = (await response.json()) as BranchOption[]
        if (controller.signal.aborted) return
        setBranches(rows)
        if (rows.length === 0) {
          setLoadState('idle')
          return
        }
        setBranchId((current) =>
          rows.some((row) => row.id === current) ? current : rows[0].id,
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBranches(null)
          setLoadState('failed')
        }
      })
    return () => controller.abort()
  }, [canConfigure, permissionsPending, branchesRetry])

  useEffect(() => {
    if (!canConfigure || permissionsPending || !branchId) return
    const controller = new AbortController()
    setLoadState('loading')
    setView(null)
    setNoticeKey(null)
    setServerMessage(null)
    setConflict(false)
    fetch(`/api/branches/${encodeURIComponent(branchId)}/delivery-policy`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 403) {
          setLoadState('forbidden')
          return
        }
        if (response.status === 404) {
          setLoadState('notFound')
          return
        }
        if (!response.ok) {
          setLoadState('failed')
          return
        }
        const data = (await response.json()) as PolicyView
        if (controller.signal.aborted) return
        const draft = viewToDraft(data)
        setView(data)
        setAreas(draft.areas)
        setHours(draft.hours)
        setExceptions(draft.exceptions)
        setIntendedActive(data.isActive)
        setLoadState('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadState('failed')
      })
    return () => controller.abort()
  }, [canConfigure, permissionsPending, branchId, loadVersion])

  async function save() {
    if (!view || saving || conflict) return
    setNoticeKey(null)
    setServerMessage(null)
    const payload = {
      expectedRevision: view.revision,
      isActive: intendedActive,
      weeklyHours: buildWeeklyHours(hours),
      areas: areas.map((area) => ({
        ...(area.id ? { id: area.id } : {}),
        nameAr: area.nameAr.trim(),
        nameEn: area.nameEn.trim(),
        fee: area.fee.trim(),
        minimumOrder: area.minimumOrder.trim() === '' ? null : area.minimumOrder.trim(),
        freeDeliveryFrom:
          area.freeDeliveryFrom.trim() === '' ? null : area.freeDeliveryFrom.trim(),
        isActive: area.isActive,
      })),
      calendarExceptions: buildCalendarExceptions(exceptions),
    }
    let schema: ReturnType<typeof deliveryPolicyConfigSchema>
    try {
      schema = deliveryPolicyConfigSchema(view.currency)
    } catch {
      setNoticeKey('zoneInvalid')
      return
    }
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      setNoticeKey(classifyClientIssues(parsed.error.issues))
      return
    }
    setSaving(true)
    try {
      const response = await fetch(
        `/api/branches/${encodeURIComponent(view.branch.id)}/delivery-policy`,
        {
          method: 'PUT',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (response.ok) {
        const next = body as PolicyView
        const draft = viewToDraft(next)
        setView(next)
        setAreas(draft.areas)
        setHours(draft.hours)
        setExceptions(draft.exceptions)
        setIntendedActive(next.isActive)
        setConflict(false)
        setNoticeKey('saved')
        return
      }
      if (response.status === 409) {
        setConflict(true)
        setNoticeKey('conflict')
        return
      }
      if (response.status === 403) {
        setNoticeKey('forbidden')
        return
      }
      if (response.status === 404) {
        setNoticeKey('notFound')
        return
      }
      const descriptor = resolveErrorDescriptor(body)
      if (descriptor) setServerMessage(errorDisplay.describe(descriptor))
      else setNoticeKey('saveFailed')
    } catch {
      setNoticeKey('saveFailed')
    } finally {
      setSaving(false)
    }
  }

  function retryBranches() {
    setLoadState('idle')
    setBranchesRetry((value) => value + 1)
  }

  function reloadPolicy() {
    setLoadVersion((value) => value + 1)
  }

  if (permissionsPending) {
    return (
      <main className="mx-auto grid min-w-0 max-w-5xl gap-4 p-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p role="status">{t('loading')}</p>
      </main>
    )
  }

  if (!canConfigure) {
    return (
      <main className="mx-auto grid min-w-0 max-w-5xl gap-4 p-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
          {t('accessDenied')}
        </p>
      </main>
    )
  }

  const noticeText = noticeKey ? t(NOTICES[noticeKey]) : null
  const noticeTone: 'status' | 'alert' = noticeKey === 'saved' ? 'status' : 'alert'

  return (
    <main className="mx-auto grid min-w-0 max-w-5xl gap-4 p-4">
      <header className="grid min-w-0 gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-pp-fg-soft">{t('description')}</p>
      </header>

      {loadState === 'failed' && branches === null && (
        <div className="grid gap-2">
          <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
            {t('loadFailed')}
          </p>
          <Button type="button" className={button} onClick={retryBranches}>
            {t('retry')}
          </Button>
        </div>
      )}

      {branches !== null && branches.length === 0 && loadState !== 'failed' && (
        <p role="status" className="text-sm text-pp-fg-soft">
          {t('noBranches')}
        </p>
      )}

      {branches !== null && branches.length > 0 && (
        <section className="grid min-w-0 gap-2" aria-label={t('branchSelection')}>
          <h2 className="text-sm font-semibold">{t('branch')}</h2>
          <div className="flex flex-wrap gap-2">
            {branches.map((branch) => (
              <Button
                key={branch.id}
                type="button"
                className={button + ' break-words aria-pressed:bg-pp-accent aria-pressed:text-pp-accent-fg'}
                aria-pressed={branch.id === branchId}
                disabled={saving}
                onClick={() => {
                  if (branch.id === branchId) return
                  setBranchId(branch.id)
                }}
              >
                <bdi>{branch.name}</bdi> · <bdi>{branch.code}</bdi>
              </Button>
            ))}
          </div>
        </section>
      )}

      {loadState === 'loading' && <p role="status">{t('loading')}</p>}

      {loadState === 'forbidden' && (
        <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
          {t('forbidden')}
        </p>
      )}

      {loadState === 'notFound' && (
        <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
          {t('notFound')}
        </p>
      )}

      {loadState === 'failed' && branches !== null && (
        <div className="grid gap-2">
          <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
            {t('loadFailed')}
          </p>
          <Button type="button" className={button} onClick={reloadPolicy}>
            {t('retry')}
          </Button>
        </div>
      )}

      {view && loadState === 'ready' && (
        <div className="grid min-w-0 gap-4">
          <DeliveryPolicyActivation
            branch={view.branch}
            timeZone={view.timeZone}
            revision={view.revision}
            isActive={view.isActive}
            activatedAt={view.activatedAt}
            intendedActive={intendedActive}
            onIntendedActiveChange={setIntendedActive}
            saving={saving}
            conflict={conflict}
            notice={noticeText}
            noticeTone={noticeTone}
            serverMessage={serverMessage}
            onSave={() => void save()}
            onReload={reloadPolicy}
          />
          <DeliveryAreaEditor
            areas={areas}
            currency={view.currency}
            disabled={saving}
            onChange={setAreas}
          />
          <DeliveryHoursEditor
            days={hours}
            exceptions={exceptions}
            disabled={saving}
            onDaysChange={setHours}
            onExceptionsChange={setExceptions}
          />
        </div>
      )}
    </main>
  )
}
