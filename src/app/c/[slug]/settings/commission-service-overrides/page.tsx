'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import {
  Check,
  ChevronDown,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { CommissionAccessDenied } from '@/components/commissions/access-denied'
import { commissionErrorKey } from '@/components/commissions/errors'
import { loadServices, loadStaff, type ServiceOption, type StaffOption } from '@/components/commissions/lookups'
import { bpsToPercent } from '@/components/commissions/plan-body'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { hasPermission } from '@/lib/auth/roles'
import { cn } from '@/lib/utils'

interface OverrideRow {
  id: string
  userId: string
  userName: string | null
  serviceId: string
  serviceName: string | null
  ruleKind: string
  rulePctBps: number | null
  ruleFixedAmount: string | null
  effectiveFrom: string
  createdAt: string
}

interface OverridesPagination {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/** The day of today, in the shape the API reads a date. */
function todayIso(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** An override whose date has arrived is in effect and cannot be deleted. */
function isInEffect(effectiveFrom: string, today: string): boolean {
  return effectiveFrom <= today
}

/**
 * The service overrides of the company (station 4.4, decision P1).
 *
 * An override beats the plan of the staff member for one service. An override
 * is a history of inputs: one per staff member, per service and per date, and
 * an override that has reached its date is never edited and never deleted.
 */
function CommissionServiceOverridesPageInner() {
  const { data: session, status: sessionStatus } = useSession()
  const { tenantSlug, role: companyRole } = useCompany()
  const t = useTranslations('commissions')

  const role = companyRole || session?.user?.role || ''
  const canManage = sessionStatus !== 'loading' && hasPermission(role, 'manageCommissions')

  const [overrides, setOverrides] = useState<OverrideRow[]>([])
  const [pagination, setPagination] = useState<OverridesPagination>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
  })
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [services, setServices] = useState<ServiceOption[]>([])
  const [staffFilter, setStaffFilter] = useState('')
  const [serviceFilter, setServiceFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [staffIdInput, setStaffIdInput] = useState('')
  const [serviceIdInput, setServiceIdInput] = useState('')
  const [ruleKindInput, setRuleKindInput] = useState<
    'FOLLOW_PLAN' | 'ZERO' | 'PCT' | 'FIXED'
  >('PCT')
  const [percentInput, setPercentInput] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [effectiveFromInput, setEffectiveFromInput] = useState(todayIso())
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const messageOf = useCallback((key: string) => t(key as Parameters<typeof t>[0]), [t])
  const today = todayIso()

  // The number of the last request: a late answer of an old request never
  // replaces the rows of a newer one, so the reader always sees the filter
  // he chose.
  const requestSeq = useRef(0)

  const activeStaff = useMemo(() => staff.filter((row) => row.isActive), [staff])

  const staffItems = useMemo(
    () => activeStaff.map((person) => ({ value: person.id, label: person.fullName })),
    [activeStaff],
  )
  const serviceItems = useMemo(
    () => services.map((service) => ({ value: service.id, label: service.name })),
    [services],
  )

  const loadOverrides = useCallback(async () => {
    if (!canManage) return
    const requestId = ++requestSeq.current
    setRefreshing(true)
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '25' })
      if (staffFilter) params.set('userId', staffFilter)
      if (serviceFilter) params.set('serviceId', serviceFilter)
      const res = await fetch(`/api/commission-service-overrides?${params.toString()}`)
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        if (requestId !== requestSeq.current) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setPageError(message)
        toast.error(message)
        return
      }
      const body = await res.json()
      if (requestId !== requestSeq.current) return
      setOverrides(body?.data ?? [])
      setPagination(body?.pagination ?? { page, pageSize: 25, total: 0, totalPages: 0 })
      setPageError(null)
    } catch {
      if (requestId !== requestSeq.current) return
      const message = messageOf('errors.networkError')
      setPageError(message)
      toast.error(message)
    } finally {
      if (requestId === requestSeq.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [canManage, messageOf, page, serviceFilter, staffFilter])

  const loadLookups = useCallback(async () => {
    const [staffResult, serviceResult] = await Promise.all([loadStaff(), loadServices()])
    if (staffResult.ok) setStaff(staffResult.rows)
    if (serviceResult.ok) setServices(serviceResult.rows)
    if (!staffResult.ok) {
      setPageError(messageOf(commissionErrorKey(staffResult.status, null)))
    }
  }, [messageOf])

  useEffect(() => {
    if (sessionStatus === 'loading') return
    if (!canManage) {
      setLoading(false)
      return
    }
    void loadLookups()
  }, [sessionStatus, canManage, loadLookups])

  useEffect(() => {
    if (!canManage) return
    void loadOverrides()
  }, [canManage, loadOverrides])

  async function handleDelete(row: OverrideRow) {
    setPendingDeleteId(row.id)
    try {
      const res = await fetch(`/api/commission-service-overrides/${row.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('overrides.toasts.deleted'))
        await loadOverrides()
      } else {
        const payload = await res.json().catch(() => null)
        const message = messageOf(commissionErrorKey(res.status, payload))
        toast.error(message)
        await loadOverrides()
      }
    } catch {
      toast.error(messageOf('errors.networkError'))
    } finally {
      setPendingDeleteId(null)
    }
  }

  async function handleSubmit() {
    if (!staffIdInput) {
      setFormError(t('overrides.validation.staffRequired'))
      return
    }
    if (!serviceIdInput) {
      setFormError(t('overrides.validation.serviceRequired'))
      return
    }
    if (!effectiveFromInput) {
      setFormError(t('overrides.validation.dateRequired'))
      return
    }

    // The rule of the plan of the staff member, and the rule that earns
    // nothing, carry no value: the field of the value is not shown for
    // them, and the request carries none.
    let rulePctBps: number | undefined
    let ruleFixedAmount: string | undefined
    if (ruleKindInput === 'PCT') {
      const trimmed = percentInput.trim()
      if (!trimmed) {
        setFormError(t('overrides.validation.percentRequired'))
        return
      }
      const value = Number(trimmed)
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        setFormError(t('overrides.validation.percentRange'))
        return
      }
      const fraction = trimmed.split('.')[1] ?? ''
      if (fraction.length > 2) {
        setFormError(t('overrides.validation.percentPrecision'))
        return
      }
      rulePctBps = Math.round(value * 100)
    } else if (ruleKindInput === 'FIXED') {
      const trimmed = amountInput.trim()
      if (!trimmed) {
        setFormError(t('overrides.validation.amountRequired'))
        return
      }
      // A fixed rule carries a money text of three decimals: a text that is
      // not a number, or a number with more decimals than the money of the
      // engine, is told apart from a missing amount.
      if (!/^\d+(\.\d+)?$/.test(trimmed)) {
        setFormError(t('overrides.validation.amountInvalid'))
        return
      }
      const [whole = '0', fraction = ''] = trimmed.split('.')
      if (fraction.length > 3) {
        setFormError(t('overrides.validation.amountInvalid'))
        return
      }
      ruleFixedAmount = `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(3, '0')}`
    }

    setSubmitting(true)
    setFormError(null)
    try {
      const res = await fetch('/api/commission-service-overrides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: staffIdInput,
          serviceId: serviceIdInput,
          ruleKind: ruleKindInput,
          ...(rulePctBps !== undefined ? { rulePctBps } : {}),
          ...(ruleFixedAmount !== undefined ? { ruleFixedAmount } : {}),
          effectiveFrom: effectiveFromInput,
        }),
      })
      if (res.ok) {
        toast.success(t('overrides.toasts.created'))
        setFormOpen(false)
        setStaffIdInput('')
        setServiceIdInput('')
        setPercentInput('')
        setAmountInput('')
        setEffectiveFromInput(todayIso())
        await loadOverrides()
      } else {
        const payload = await res.json().catch(() => null)
        const message = messageOf(commissionErrorKey(res.status, payload))
        setFormError(message)
        toast.error(message)
      }
    } catch {
      const message = messageOf('errors.networkError')
      setFormError(message)
      toast.error(message)
    } finally {
      setSubmitting(false)
    }
  }

  if (sessionStatus !== 'loading' && !canManage) {
    return <CommissionAccessDenied tenantSlug={tenantSlug} />
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="m-0 text-pp-2xl font-semibold text-pp-fg">
            {t('overrides.title')}
          </h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('overrides.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            disabled={refreshing}
            onClick={() => {
              void loadOverrides()
            }}
            className={hierarchyStyles.secondaryButton}
          >
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
            <span>{t('common.refresh')}</span>
          </Button>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => {
              setFormError(null)
              setFormOpen(true)
            }}
            className={hierarchyStyles.primaryButton}
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{t('overrides.add')}</span>
          </Button>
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field name="staffFilter" className={hierarchyStyles.field}>
          <FieldLabel className={hierarchyStyles.fieldLabel}>
            {t('overrides.filters.staff')}
          </FieldLabel>
          <Select
            items={staffItems}
            value={staffFilter || null}
            onValueChange={(value) => {
              setStaffFilter(value ?? '')
              setPage(1)
            }}
          >
            <SelectTrigger className={hierarchyStyles.selectTrigger}>
              <SelectValue placeholder={t('overrides.filters.allStaff')} />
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

        <Field name="serviceFilter" className={hierarchyStyles.field}>
          <FieldLabel className={hierarchyStyles.fieldLabel}>
            {t('overrides.filters.service')}
          </FieldLabel>
          <Select
            items={serviceItems}
            value={serviceFilter || null}
            onValueChange={(value) => {
              setServiceFilter(value ?? '')
              setPage(1)
            }}
          >
            <SelectTrigger className={hierarchyStyles.selectTrigger}>
              <SelectValue placeholder={t('overrides.filters.allServices')} />
              <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className={hierarchyStyles.selectContent}>
              {serviceItems.map((item) => (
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

        <div className="flex items-end">
          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            disabled={!staffFilter && !serviceFilter}
            onClick={() => {
              setStaffFilter('')
              setServiceFilter('')
              setPage(1)
            }}
            className={hierarchyStyles.secondaryButton}
          >
            <X className="size-4" aria-hidden="true" />
            <span>{t('overrides.filters.clear')}</span>
          </Button>
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          aria-label={t('overrides.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('overrides.loading')}</span>
        </div>
      ) : overrides.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <SlidersHorizontal className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">
            {t('overrides.emptyTitle')}
          </h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">
            {t('overrides.emptyDescription')}
          </p>
        </div>
      ) : (
        <>
          <div
            role="region"
            aria-label={t('overrides.tableCaption')}
            tabIndex={0}
            className={hierarchyStyles.tableContainer}
          >
            <table className="w-full border-collapse text-pp-xs sm:text-pp-sm">
              <caption className="sr-only">{t('overrides.tableCaption')}</caption>
              <thead>
                <tr className="border-b border-pp-border bg-pp-surface-2">
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.staff')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.service')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.rule')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.effectiveFrom')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.status')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('overrides.columns.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {overrides.map((row) => {
                  const inEffect = isInEffect(row.effectiveFrom, today)
                  const busy = pendingDeleteId === row.id
                  return (
                    <tr key={row.id} className="transition-colors hover:bg-pp-surface-2">
                      <td className="px-2.5 py-2.5 font-medium whitespace-nowrap text-pp-fg sm:px-4">
                        {row.userName ?? t('common.none')}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                        {row.serviceName ?? t('common.none')}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                        {row.ruleKind === 'PCT' ? (
                          t('overrides.ruleSummary.percent', {
                            percent: bpsToPercent(row.rulePctBps ?? 0),
                          })
                        ) : row.ruleKind === 'FIXED' ? (
                          t('overrides.ruleSummary.fixed', {
                            amount: row.ruleFixedAmount ?? '0.000',
                          })
                        ) : row.ruleKind === 'ZERO' ? (
                          t('overrides.ruleSummary.zero')
                        ) : (
                          t('overrides.ruleSummary.followPlan')
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                        <bdi dir="ltr">{row.effectiveFrom}</bdi>
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                        <Badge tone={inEffect ? 'success' : 'info'} dot>
                          {inEffect
                            ? t('overrides.status.inEffect')
                            : t('overrides.status.scheduled')}
                        </Badge>
                      </td>
                      <td className="px-2.5 py-2 text-end whitespace-nowrap sm:px-4">
                        {inEffect ? (
                          <Tooltip type="description">
                            <TooltipTrigger
                              render={(props) => {
                                // The part renders a button; the span carries the
                                // tooltip of a button that cannot be pressed.
                                const { type: _type, ...rest } = props
                                return (
                                  <span {...rest} tabIndex={0} className="inline-flex" />
                                )
                              }}
                              className="inline-flex"
                            >
                              <Button
                                type="button"
                                data-variant="secondary"
                                pendingAnnouncement=""
                                disabled
                                aria-disabled="true"
                                className={hierarchyStyles.rowDangerButton}
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                                <span>{t('overrides.actions.delete')}</span>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                              {t('overrides.deleteDisabledHint')}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={busy}
                            onClick={() => {
                              void handleDelete(row)
                            }}
                            className={hierarchyStyles.rowDangerButton}
                          >
                            {busy ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            )}
                            <span>{t('overrides.actions.delete')}</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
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

      {/* A new service override */}
      <Dialog
        open={formOpen}
        modal
        dismissible={!submitting}
        closeOnOutsidePress={!submitting}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (submitting) {
              details.cancel()
              return
            }
          }
          setFormOpen(nextOpen)
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[540px]')}>
          <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
            <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {t('overrides.createTitle')}
            </DialogTitle>
            <DialogClose
              disabled={submitting}
              aria-label={t('common.close')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <div className="flex flex-col gap-4">
            {formError && (
              <div
                role="alert"
                className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
              >
                {formError}
              </div>
            )}

            <Field name="staff" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('overrides.fields.staff')}{' '}
                <span className="text-pp-danger" aria-hidden="true">
                  *
                </span>
              </FieldLabel>
              <Select
                items={staffItems}
                value={staffIdInput || null}
                onValueChange={(value) => {
                  setStaffIdInput(value ?? '')
                  if (formError) setFormError(null)
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue placeholder={t('overrides.fields.staffPlaceholder')} />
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

            <Field name="service" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('overrides.fields.service')}{' '}
                <span className="text-pp-danger" aria-hidden="true">
                  *
                </span>
              </FieldLabel>
              <Select
                items={serviceItems}
                value={serviceIdInput || null}
                onValueChange={(value) => {
                  setServiceIdInput(value ?? '')
                  if (formError) setFormError(null)
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue placeholder={t('overrides.fields.servicePlaceholder')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {serviceItems.map((item) => (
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

            <Field name="ruleKind" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('overrides.fields.ruleKind')}
              </FieldLabel>
              <Select
                items={[
                  {
                    value: 'FOLLOW_PLAN',
                    label: t('overrides.fields.ruleKindOptions.followPlan'),
                  },
                  { value: 'ZERO', label: t('overrides.fields.ruleKindOptions.zero') },
                  { value: 'PCT', label: t('overrides.fields.ruleKindOptions.percent') },
                  { value: 'FIXED', label: t('overrides.fields.ruleKindOptions.fixed') },
                ]}
                value={ruleKindInput}
                onValueChange={(value) => {
                  if (!value) return
                  setRuleKindInput(
                    value as 'FOLLOW_PLAN' | 'ZERO' | 'PCT' | 'FIXED',
                  )
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('overrides.fields.ruleKind')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {[
                    {
                      value: 'FOLLOW_PLAN',
                      label: t('overrides.fields.ruleKindOptions.followPlan'),
                    },
                    { value: 'ZERO', label: t('overrides.fields.ruleKindOptions.zero') },
                    { value: 'PCT', label: t('overrides.fields.ruleKindOptions.percent') },
                    { value: 'FIXED', label: t('overrides.fields.ruleKindOptions.fixed') },
                  ].map((item) => (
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

            {ruleKindInput === 'PCT' && (
              <Field name="percent" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('overrides.fields.percent')}
                </FieldLabel>
                <Input
                  value={percentInput}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="10"
                  onValueChange={(value) => {
                    setPercentInput(value)
                    if (formError) setFormError(null)
                  }}
                  className={hierarchyStyles.input}
                />
              </Field>
            )}

            {ruleKindInput === 'FIXED' && (
              <Field name="amount" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('overrides.fields.amount')}
                </FieldLabel>
                <Input
                  value={amountInput}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="5.000"
                  onValueChange={(value) => {
                    setAmountInput(value)
                    if (formError) setFormError(null)
                  }}
                  className={hierarchyStyles.input}
                />
              </Field>
            )}

            <Field name="effectiveFrom" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('overrides.fields.effectiveFrom')}{' '}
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
                  if (formError) setFormError(null)
                }}
                className={hierarchyStyles.input}
              />
            </Field>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <Button
                type="button"
                data-variant="secondary"
                pendingAnnouncement=""
                disabled={submitting}
                onClick={() => setFormOpen(false)}
                className={hierarchyStyles.secondaryButton}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                data-variant="primary"
                pendingAnnouncement=""
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={() => {
                  void handleSubmit()
                }}
                className={hierarchyStyles.primaryButton}
              >
                {submitting && (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                )}
                <span>{t('common.create')}</span>
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * The service overrides of the company (station 1.9c, part C).
 *
 * Every primary call of the screen is company-only, so the page is wrapped in
 * <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and
 * the page is never mounted, so no refused request is made.
 */
export default function CommissionServiceOverridesPage() {
  return (
    <CompanyScopeGuard>
      <CommissionServiceOverridesPageInner />
    </CompanyScopeGuard>
  )
}
