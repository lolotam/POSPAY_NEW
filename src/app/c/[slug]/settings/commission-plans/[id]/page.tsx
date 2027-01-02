'use client'

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Edit2,
  Loader2,
  Plus,
  RefreshCw,
  Users,
  X,
} from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { CommissionManageAccess, useCommissionViewActive } from '@/components/commissions/manage-access'
import { commissionErrorKey } from '@/components/commissions/errors'
import { loadStaff, type StaffOption } from '@/components/commissions/lookups'
import {
  PlanFormDialog,
  type PlanFormValues,
} from '@/components/commissions/plan-form-dialog'
import type { WirePlanBody } from '@/components/commissions/plan-body'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { cn } from '@/lib/utils'

interface PlanDetail {
  id: string
  name: string
  description: string | null
  plan: WirePlanBody
  isActive: boolean
  versionCount: number
  createdAt: string
  updatedAt: string
}

interface VersionRow {
  id: string
  planId: string
  userId: string
  userName: string | null
  version: number
  effectiveFrom: string
  wholePeriod: boolean
  createdAt: string
}

interface VersionsPagination {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

interface ApplyResult {
  created: Array<{ userId: string; versionId: string; version: number }>
  skipped: Array<{ userId: string; reason: string }>
}

/** The day of today, in the shape the API reads a date. */
function todayIso(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * One plan of the company and its versions (station 4.4).
 *
 * A version is a snapshot of the rules for one staff member from one date. A
 * version in effect is never edited: the change is another version, and the
 * bulk action that applies the head of the plan to every staff member of the
 * plan is always explicit.
 */
function CommissionPlanDetailPageInner({ id }: { id: string }) {
  const { tenantSlug } = useCompany()
  const t = useTranslations('commissions')
  const active = useCommissionViewActive()

  const [plan, setPlan] = useState<PlanDetail | null>(null)
  const [versions, setVersions] = useState<VersionRow[]>([])
  const [pagination, setPagination] = useState<VersionsPagination>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
  })
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)

  const [editOpen, setEditOpen] = useState(false)
  // The key of the dialog: a new key remounts it, so the form starts on the
  // plan of the screen.
  const [editKey, setEditKey] = useState(0)
  const [editError, setEditError] = useState<string | null>(null)
  const [editSubmitting, setEditSubmitting] = useState(false)

  const [versionOpen, setVersionOpen] = useState(false)
  const [staffIdInput, setStaffIdInput] = useState('')
  const [effectiveFromInput, setEffectiveFromInput] = useState(todayIso())
  const [wholePeriodInput, setWholePeriodInput] = useState(false)
  const [versionError, setVersionError] = useState<string | null>(null)
  const [versionSubmitting, setVersionSubmitting] = useState(false)

  const [applyOpen, setApplyOpen] = useState(false)
  const [applyEffectiveFrom, setApplyEffectiveFrom] = useState(todayIso())
  const [applyWholePeriod, setApplyWholePeriod] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [applySubmitting, setApplySubmitting] = useState(false)
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null)

  const messageOf = useCallback((key: string) => t(key as Parameters<typeof t>[0]), [t])

  // The number of the last request of the plan and of the last request
  // of the versions: a late answer of an old request never replaces the
  // rows of a newer one, so the reader always sees the plan and the
  // versions he asked for. The two reads have their own number, so the
  // plan and the versions never cancel each other.
  const planRequestSeq = useRef(0)
  const versionsRequestSeq = useRef(0)
  const staffRequestSeq = useRef(0)

  const staffName = useCallback(
    (userId: string) => {
      const person = staff.find((row) => row.id === userId)
      return person?.fullName ?? null
    },
    [staff],
  )

  const activeStaff = useMemo(() => staff.filter((row) => row.isActive), [staff])

  const staffItems = useMemo(
    () =>
      activeStaff.map((person) => ({
        value: person.id,
        label: person.fullName,
      })),
    [activeStaff],
  )

  const loadPlan = useCallback(async () => {
    if (!active.current) return
    const requestId = ++planRequestSeq.current
    const isCurrent = () => active.current && requestId === planRequestSeq.current
    setRefreshing(true)
    try {
      const res = await fetch(`/api/commission-plans/${id}`)
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        if (!isCurrent()) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setPageError(message)
        toast.error(message)
        return
      }
      const body = await res.json()
      if (!isCurrent()) return
      setPlan(body as PlanDetail)
      setPageError(null)
    } catch {
      if (!isCurrent()) return
      const message = messageOf('errors.networkError')
      setPageError(message)
      toast.error(message)
    } finally {
      if (isCurrent()) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [active, id, messageOf])

  const loadVersions = useCallback(async () => {
    if (!active.current) return
    const requestId = ++versionsRequestSeq.current
    const isCurrent = () => active.current && requestId === versionsRequestSeq.current
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' })
      const res = await fetch(`/api/commission-plans/${id}/versions?${params.toString()}`)
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        if (!isCurrent()) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setPageError(message)
        toast.error(message)
        return
      }
      const body = await res.json()
      if (!isCurrent()) return
      setVersions(body?.data ?? [])
      setPagination(body?.pagination ?? { page, pageSize: 25, total: 0, totalPages: 0 })
    } catch {
      if (!isCurrent()) return
      const message = messageOf('errors.networkError')
      setPageError(message)
      toast.error(message)
    }
  }, [active, id, messageOf, page])

  const loadStaffList = useCallback(async () => {
    if (!active.current) return
    const requestId = ++staffRequestSeq.current
    const result = await loadStaff()
    if (!active.current || requestId !== staffRequestSeq.current) return
    if (result.ok) {
      setStaff(result.rows)
      return
    }
    setPageError(messageOf(commissionErrorKey(result.status, null)))
  }, [active, messageOf])

  const refreshAll = useCallback(async () => {
    await Promise.all([loadPlan(), loadVersions(), loadStaffList()])
  }, [loadPlan, loadStaffList, loadVersions])

  useEffect(() => {
    void Promise.all([loadPlan(), loadStaffList()])
  }, [loadPlan, loadStaffList])

  useEffect(() => {
    void loadVersions()
  }, [loadVersions])

  async function handleEditSubmit(values: PlanFormValues) {
    if (!active.current) return
    setEditSubmitting(true)
    setEditError(null)
    try {
      const res = await fetch(`/api/commission-plans/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (!active.current) return
      if (res.ok) {
        toast.success(t('plans.toasts.updated'))
        setEditOpen(false)
        await loadPlan()
      } else {
        const payload = await res.json().catch(() => null)
        if (!active.current) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setEditError(message)
        toast.error(message)
      }
    } catch {
      if (!active.current) return
      const message = messageOf('errors.networkError')
      setEditError(message)
      toast.error(message)
    } finally {
      if (active.current) setEditSubmitting(false)
    }
  }

  async function handleCreateVersion() {
    if (!active.current) return
    if (!staffIdInput) {
      setVersionError(t('detail.validation.staffRequired'))
      return
    }
    if (!effectiveFromInput) {
      setVersionError(t('detail.validation.dateRequired'))
      return
    }

    setVersionSubmitting(true)
    setVersionError(null)
    try {
      const res = await fetch(`/api/commission-plans/${id}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: staffIdInput,
          effectiveFrom: effectiveFromInput,
          wholePeriod: wholePeriodInput,
        }),
      })
      if (!active.current) return
      if (res.ok) {
        toast.success(t('detail.toasts.versionCreated'))
        setVersionOpen(false)
        setStaffIdInput('')
        setEffectiveFromInput(todayIso())
        setWholePeriodInput(false)
        await Promise.all([loadVersions(), loadPlan()])
      } else {
        const payload = await res.json().catch(() => null)
        if (!active.current) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setVersionError(message)
        toast.error(message)
      }
    } catch {
      if (!active.current) return
      const message = messageOf('errors.networkError')
      setVersionError(message)
      toast.error(message)
    } finally {
      if (active.current) setVersionSubmitting(false)
    }
  }

  async function handleApplyAll() {
    if (!active.current) return
    if (!applyEffectiveFrom) {
      setApplyError(t('detail.validation.dateRequired'))
      return
    }

    setApplySubmitting(true)
    setApplyError(null)
    try {
      const res = await fetch(`/api/commission-plans/${id}/versions/apply-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          effectiveFrom: applyEffectiveFrom,
          wholePeriod: applyWholePeriod,
        }),
      })
      if (!active.current) return
      if (res.ok) {
        const body = await res.json()
        if (!active.current) return
        setApplyResult({
          created: body?.created ?? [],
          skipped: body?.skipped ?? [],
        })
        toast.success(t('detail.toasts.applied'))
        setApplyOpen(false)
        await Promise.all([loadVersions(), loadPlan()])
      } else {
        const payload = await res.json().catch(() => null)
        if (!active.current) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setApplyError(message)
        toast.error(message)
      }
    } catch {
      if (!active.current) return
      const message = messageOf('errors.networkError')
      setApplyError(message)
      toast.error(message)
    } finally {
      if (active.current) setApplySubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <Link
          href={`/c/${tenantSlug}/settings/commission-plans`}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-pp-sm text-pp-fg-muted transition-colors hover:text-pp-fg"
        >
          <ArrowLeft size={15} className="rtl:-scale-x-100" aria-hidden="true" />
          <span>{t('detail.back')}</span>
        </Link>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="m-0 text-pp-2xl font-semibold text-pp-fg">
              {plan?.name ?? t('detail.title')}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-pp-sm text-pp-fg-muted">
              {plan && (
                <Badge tone={plan.isActive ? 'success' : 'neutral'} dot>
                  {plan.isActive ? t('common.active') : t('common.inactive')}
                </Badge>
              )}
              <span>{t('detail.versionCount', { count: plan?.versionCount ?? 0 })}</span>
            </div>
            {plan?.description && (
              <p className="mt-1 text-pp-sm text-pp-fg-muted">{plan.description}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              disabled={refreshing}
              onClick={() => {
                void refreshAll()
              }}
              className={hierarchyStyles.secondaryButton}
            >
              <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
              <span>{t('common.refresh')}</span>
            </Button>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={() => {
                setEditError(null)
                setEditKey((key) => key + 1)
                setEditOpen(true)
              }}
              className={hierarchyStyles.secondaryButton}
            >
              <Edit2 className="size-4" aria-hidden="true" />
              <span>{t('detail.editPlan')}</span>
            </Button>
            <Button
              type="button"
              data-variant="primary"
              pendingAnnouncement=""
              onClick={() => {
                setStaffIdInput('')
                setEffectiveFromInput(todayIso())
                setWholePeriodInput(false)
                setVersionError(null)
                setVersionOpen(true)
              }}
              className={hierarchyStyles.primaryButton}
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>{t('detail.addVersion')}</span>
            </Button>
          </div>
        </div>
      </div>

      {pageError && (
        <div
          role="alert"
          className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-4 py-3 text-pp-sm text-pp-danger"
        >
          {pageError}
        </div>
      )}

      {loading ? (
        <div
          role="status"
          aria-label={t('detail.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('detail.loading')}</span>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="m-0 text-pp-sm text-pp-fg-soft">{t('detail.applyAllDescription', {
              date: applyEffectiveFrom,
            })}</p>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={() => {
                setApplyError(null)
                setApplyOpen(true)
              }}
              className={hierarchyStyles.secondaryButton}
            >
              <Users className="size-4" aria-hidden="true" />
              <span>{t('detail.applyAll')}</span>
            </Button>
          </div>

          {applyResult && (
            <div className="flex flex-col gap-3 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface px-4 py-4">
              <h2 className="m-0 text-pp-md font-semibold text-pp-fg">
                {t('detail.applyAllResultTitle')}
              </h2>
              <p className="m-0 text-pp-sm text-pp-fg-soft">
                {t('detail.applyAllCreated', { count: applyResult.created.length })}
              </p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-pp-sm text-pp-fg">
                {applyResult.created.map((row) => (
                  <li key={row.versionId}>
                    {staffName(row.userId) ?? t('detail.unknownStaff')}
                  </li>
                ))}
              </ul>
              <p className="m-0 text-pp-sm text-pp-fg-soft">
                {t('detail.applyAllSkipped', { count: applyResult.skipped.length })}
              </p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-pp-sm text-pp-fg">
                {applyResult.skipped.map((row) => (
                  <li key={row.userId}>
                    {staffName(row.userId) ?? t('detail.unknownStaff')}
                    {' — '}
                    {t(
                      `detail.skipReason.${row.reason}` as Parameters<typeof t>[0],
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <h2 className="m-0 text-pp-lg font-semibold text-pp-fg">
            {t('detail.versionsTitle')}
          </h2>

          {versions.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
              <h3 className="m-0 text-pp-md font-semibold text-pp-fg">
                {t('detail.versionsEmptyTitle')}
              </h3>
              <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">
                {t('detail.versionsEmptyDescription')}
              </p>
            </div>
          ) : (
            <>
              <div
                role="region"
                aria-label={t('detail.versionsTableCaption')}
                tabIndex={0}
                className={hierarchyStyles.tableContainer}
              >
                <table className="w-full border-collapse text-pp-xs sm:text-pp-sm">
                  <caption className="sr-only">{t('detail.versionsTableCaption')}</caption>
                  <thead>
                    <tr className="border-b border-pp-border bg-pp-surface-2">
                      <th
                        scope="col"
                        className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                      >
                        {t('detail.columns.staff')}
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                      >
                        {t('detail.columns.version')}
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                      >
                        {t('detail.columns.effectiveFrom')}
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                      >
                        {t('detail.columns.wholePeriod')}
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                      >
                        {t('detail.columns.createdAt')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {versions.map((version) => (
                      <tr key={version.id} className="transition-colors hover:bg-pp-surface-2">
                        <td className="px-2.5 py-2.5 font-medium whitespace-nowrap text-pp-fg sm:px-4">
                          {version.userName ?? staffName(version.userId) ?? t('detail.unknownStaff')}
                        </td>
                        <td className="px-2.5 py-2.5 text-end tabular-nums whitespace-nowrap text-pp-fg sm:px-4">
                          {version.version}
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                          <bdi dir="ltr">{version.effectiveFrom}</bdi>
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                          {version.wholePeriod
                            ? t('detail.wholePeriodYes')
                            : t('detail.wholePeriodNo')}
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                          <bdi dir="ltr">{String(version.createdAt ?? '').slice(0, 10)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                totalPages={pagination.totalPages}
                onPageChange={setPage}
              />
            </>
          )}
        </>
      )}

      {/* The edit of the head of the plan */}
      <PlanFormDialog
        key={editKey}
        open={editOpen}
        plan={
          plan
            ? {
                id: plan.id,
                name: plan.name,
                description: plan.description,
                plan: plan.plan,
                isActive: plan.isActive,
              }
            : null
        }
        submitting={editSubmitting}
        error={editError}
        onOpenChange={setEditOpen}
        onSubmit={(values) => {
          void handleEditSubmit(values)
        }}
      />

      {/* A new version for one staff member */}
      <Dialog
        open={versionOpen}
        modal
        dismissible={!versionSubmitting}
        closeOnOutsidePress={!versionSubmitting}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (versionSubmitting) {
              details.cancel()
              return
            }
          }
          setVersionOpen(nextOpen)
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[480px]')}>
          <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
            <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {t('detail.addVersionTitle')}
            </DialogTitle>
            <DialogClose
              disabled={versionSubmitting}
              aria-label={t('common.close')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <div className="flex flex-col gap-4">
            {versionError && (
              <div
                role="alert"
                className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
              >
                {versionError}
              </div>
            )}

            <Field name="staff" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('detail.fields.staff')}{' '}
                <span className="text-pp-danger" aria-hidden="true">
                  *
                </span>
              </FieldLabel>
              <Select
                items={staffItems}
                value={staffIdInput || null}
                onValueChange={(value) => {
                  setStaffIdInput(value ?? '')
                  if (versionError) setVersionError(null)
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue placeholder={t('detail.fields.staffPlaceholder')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {staffItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                      className={hierarchyStyles.selectItem}
                    >
                      <span className="flex-1 truncate">{item.label}</span>
                      <SelectItemIndicator className="text-pp-accent">
                        <Check className="size-4" aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field name="effectiveFrom" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('detail.fields.effectiveFrom')}{' '}
                <span className="text-pp-danger" aria-hidden="true">
                  *
                </span>
              </FieldLabel>
              <Input
                value={effectiveFromInput}
                type="date"
                dir="ltr"
                required
                onValueChange={(value) => {
                  setEffectiveFromInput(value)
                  if (versionError) setVersionError(null)
                }}
                className={hierarchyStyles.input}
              />
            </Field>

            <label className="inline-flex min-h-[44px] cursor-pointer select-none items-start gap-2 self-start rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface px-3 py-2 text-pp-sm text-pp-fg-soft">
              <Checkbox
                checked={wholePeriodInput}
                onCheckedChange={(checked) => setWholePeriodInput(checked === true)}
                className={hierarchyStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check className="size-3.5" aria-hidden="true" />
                </CheckboxIndicator>
              </Checkbox>
              <span>
                {t('detail.fields.wholePeriod')}
                <span className="block text-pp-xs text-pp-fg-muted">
                  {t('detail.fields.wholePeriodDescription')}
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <Button
                type="button"
                data-variant="secondary"
                pendingAnnouncement=""
                disabled={versionSubmitting}
                onClick={() => setVersionOpen(false)}
                className={hierarchyStyles.secondaryButton}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                data-variant="primary"
                pendingAnnouncement=""
                disabled={versionSubmitting}
                aria-busy={versionSubmitting || undefined}
                onClick={() => {
                  void handleCreateVersion()
                }}
                className={hierarchyStyles.primaryButton}
              >
                {versionSubmitting && (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                )}
                <span>{t('common.create')}</span>
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* The explicit action that applies the head to every staff member */}
      <AlertDialog
        open={applyOpen}
        dismissible={!applySubmitting}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (applySubmitting) {
              details.cancel()
              return
            }
            setApplyOpen(false)
          }
        }}
      >
        <AlertDialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <AlertDialogContent
          initialFocus="auto"
          className={cn(hierarchyStyles.dialogContent, 'max-w-[480px]')}
        >
          <AlertDialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
            {t('detail.applyAllTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription className="m-0 text-start text-pp-sm text-pp-fg-soft">
            {t('detail.applyAllDescription', { date: applyEffectiveFrom })}
          </AlertDialogDescription>

          {applyError && (
            <div
              role="alert"
              className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
            >
              {applyError}
            </div>
          )}

          <Field name="applyEffectiveFrom" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('detail.fields.effectiveFrom')}{' '}
              <span className="text-pp-danger" aria-hidden="true">
                *
              </span>
            </FieldLabel>
            <Input
              value={applyEffectiveFrom}
              type="date"
              dir="ltr"
              required
              onValueChange={(value) => {
                setApplyEffectiveFrom(value)
                if (applyError) setApplyError(null)
              }}
              className={hierarchyStyles.input}
            />
          </Field>

          <label className="inline-flex min-h-[44px] cursor-pointer select-none items-start gap-2 self-start rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface px-3 py-2 text-pp-sm text-pp-fg-soft">
            <Checkbox
              checked={applyWholePeriod}
              onCheckedChange={(checked) => setApplyWholePeriod(checked === true)}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check className="size-3.5" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span>
              {t('detail.fields.wholePeriod')}
              <span className="block text-pp-xs text-pp-fg-muted">
                {t('detail.fields.wholePeriodDescription')}
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <AlertDialogClose
              disabled={applySubmitting}
              render={
                <Button
                  type="button"
                  data-variant="secondary"
                  pendingAnnouncement=""
                  disabled={applySubmitting}
                  className={hierarchyStyles.secondaryButton}
                />
              }
            >
              {t('common.cancel')}
            </AlertDialogClose>
            <Button
              type="button"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={applySubmitting}
              aria-busy={applySubmitting || undefined}
              onClick={() => {
                void handleApplyAll()
              }}
              className={hierarchyStyles.primaryButton}
            >
              {applySubmitting && (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              )}
              <span>{t('detail.applyAll')}</span>
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/**
 * One plan of the company and its versions (station 1.9c, part C).
 *
 * Every primary call of the screen is company-only, so the page is wrapped in
 * <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and
 * the page is never mounted, so no refused request is made.
 */
function CommissionPlanDetailAccess({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { id } = use(params)
  return (
    <CommissionManageAccess>
      <CommissionPlanDetailPageInner key={id} id={id} />
    </CommissionManageAccess>
  )
}

export default function CommissionPlanDetailPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>
}) {
  return (
    <CompanyScopeGuard>
      <CommissionPlanDetailAccess params={params} />
    </CompanyScopeGuard>
  )
}
