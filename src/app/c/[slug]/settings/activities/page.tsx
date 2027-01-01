'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useLocale, useTranslations } from 'next-intl'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Check, ChevronDown, Edit2, Layers, Loader2, PowerOff, Star, X } from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import {
  HierarchyAccessDenied,
  HierarchyPageHeader,
  displayLocalizedName,
  hierarchyStyles,
  resolveHierarchyApiError,
} from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { hasPermission } from '@/lib/auth/roles'
import { businessTypeValues } from '@/lib/validation/schemas/common'
import { cn } from '@/lib/utils'

interface ActivityRow {
  id: string
  tenantId: string
  name: string
  nameAr: string | null
  businessType: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
}

function ActivitiesSettingsPageInner() {
  const router = useRouter()
  const { data: session, status: sessionStatus } = useSession()
  const { tenantId, tenantSlug, role: companyRole } = useCompany()
  const locale = useLocale()
  const t = useTranslations('settings')

  const role = companyRole || session?.user?.role || ''
  const canManageTenant = sessionStatus !== 'loading' && hasPermission(role, 'manageTenant')

  const [activities, setActivities] = useState<ActivityRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editingActivity, setEditingActivity] = useState<ActivityRow | null>(null)
  const [nameInput, setNameInput] = useState('')
  const [nameArInput, setNameArInput] = useState('')
  const [businessTypeInput, setBusinessTypeInput] = useState<string>(businessTypeValues[0])
  const [formError, setFormError] = useState<string | null>(null)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [typeInvalid, setTypeInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [pendingActionId, setPendingActionId] = useState<string | null>(null)
  const [deactivateTarget, setDeactivateTarget] = useState<ActivityRow | null>(null)
  const [deactivateError, setDeactivateError] = useState<string | null>(null)
  const [deactivating, setDeactivating] = useState(false)

  const businessTypeItems = useMemo(
    () =>
      businessTypeValues.map((value) => ({
        value,
        label: t(`businessTypes.${value}` as Parameters<typeof t>[0]),
      })),
    [t],
  )

  const formatBusinessType = useCallback(
    (value: string) => {
      if ((businessTypeValues as readonly string[]).includes(value)) {
        return t(`businessTypes.${value}` as Parameters<typeof t>[0])
      }
      return value
    },
    [t],
  )

  const fetchActivities = useCallback(async () => {
    if (!canManageTenant) return
    setRefreshing(true)
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const query = params.toString()
      const res = await fetch(query ? `/api/activities?${query}` : '/api/activities')
      if (res.ok) {
        const data: ActivityRow[] = await res.json()
        setActivities(data)
        setPageError(null)
        setForbiddenMessage(null)
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('activities.loadError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        } else {
          setPageError(message)
        }
        toast.error(message)
      }
    } catch {
      const message = t('common.networkError')
      setPageError(message)
      toast.error(message)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [canManageTenant, showInactive, t])

  useRealtimeData(fetchActivities, {
    entityType: 'activity',
    enabled: canManageTenant,
    refreshOnMount: false,
  })

  useEffect(() => {
    if (sessionStatus === 'loading') return
    if (!canManageTenant) {
      setLoading(false)
      return
    }
    fetchActivities()
  }, [sessionStatus, canManageTenant, fetchActivities])

  function openCreateDialog() {
    setEditingActivity(null)
    setNameInput('')
    setNameArInput('')
    setBusinessTypeInput(businessTypeValues[0])
    setFormError(null)
    setNameInvalid(false)
    setTypeInvalid(false)
    setFormOpen(true)
  }

  function openRenameDialog(activity: ActivityRow) {
    setEditingActivity(activity)
    setNameInput(activity.name)
    setNameArInput(activity.nameAr ?? '')
    setBusinessTypeInput(activity.businessType)
    setFormError(null)
    setNameInvalid(false)
    setTypeInvalid(false)
    setFormOpen(true)
  }

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault()
    const trimmedName = nameInput.trim()
    const trimmedNameAr = nameArInput.trim()
    let invalid = false

    if (!trimmedName) {
      setNameInvalid(true)
      invalid = true
    } else {
      setNameInvalid(false)
    }

    if (!editingActivity && !businessTypeInput) {
      setTypeInvalid(true)
      invalid = true
    } else {
      setTypeInvalid(false)
    }

    if (invalid) {
      setFormError(
        !trimmedName ? t('activities.validation.nameRequired') : t('activities.validation.businessTypeRequired'),
      )
      return
    }

    setSubmitting(true)
    setFormError(null)
    try {
      const url = editingActivity ? `/api/activities/${editingActivity.id}` : '/api/activities'
      const method = editingActivity ? 'PATCH' : 'POST'
      const body = editingActivity
        ? { name: trimmedName, nameAr: trimmedNameAr || null }
        : { name: trimmedName, nameAr: trimmedNameAr || null, businessType: businessTypeInput }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingActivity ? t('activities.toasts.renamed') : t('activities.toasts.created'))
        setFormOpen(false)
        await fetchActivities()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('activities.toasts.saveError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        }
        setFormError(message)
        toast.error(message)
      }
    } catch {
      const message = t('common.networkError')
      setFormError(message)
      toast.error(message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleMakeDefault(activity: ActivityRow) {
    setPendingActionId(activity.id)
    setPageError(null)
    try {
      const res = await fetch(`/api/activities/${activity.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ makeDefault: true }),
      })
      if (res.ok) {
        const saved: Partial<ActivityRow> | null = await res.json().catch(() => null)
        if (saved?.id !== activity.id || saved.tenantId !== tenantId ||
            saved.businessType !== activity.businessType || saved.isDefault !== true) {
          const message = t('activities.toasts.actionError')
          setPageError(message)
          toast.error(message)
          return
        }
        router.refresh()
        toast.success(t('activities.toasts.madeDefault'))
        await fetchActivities()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('activities.toasts.actionError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        } else {
          setPageError(message)
        }
        toast.error(message)
      }
    } catch {
      const message = t('common.networkError')
      setPageError(message)
      toast.error(message)
    } finally {
      setPendingActionId(null)
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTarget) return
    setDeactivating(true)
    setDeactivateError(null)
    try {
      const res = await fetch(`/api/activities/${deactivateTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deactivate: true }),
      })
      if (res.ok) {
        toast.success(t('activities.toasts.deactivated'))
        setDeactivateTarget(null)
        await fetchActivities()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('activities.toasts.actionError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        } else {
          setPageError(message)
        }
        setDeactivateError(message)
        toast.error(message)
      }
    } catch {
      const message = t('common.networkError')
      setDeactivateError(message)
      toast.error(message)
    } finally {
      setDeactivating(false)
    }
  }

  if (sessionStatus === 'loading') {
    return (
      <div className="flex items-center justify-center py-16" role="status" aria-label={t('common.loading')}>
        <Loader2 className="size-7 animate-spin text-pp-fg-muted" aria-hidden="true" />
      </div>
    )
  }

  if (!canManageTenant || forbiddenMessage) {
    return (
      <HierarchyAccessDenied
        tenantSlug={tenantSlug}
        message={forbiddenMessage ?? undefined}
        t={t}
      />
    )
  }

  return (
    <div className="space-y-5">
      <HierarchyPageHeader
        tenantSlug={tenantSlug}
        pageTitle={t('activities.title')}
        subtitle={t('activities.subtitle')}
        showInactive={showInactive}
        onShowInactiveChange={setShowInactive}
        onRefresh={() => {
          void fetchActivities()
        }}
        refreshing={refreshing}
        addLabel={t('activities.add')}
        onAdd={openCreateDialog}
        t={t}
      />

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
          aria-label={t('activities.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('activities.loading')}</span>
        </div>
      ) : activities.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <Layers className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('activities.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">{t('activities.emptyDescription')}</p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={openCreateDialog}
            className={hierarchyStyles.primaryButton}
          >
            {t('activities.add')}
          </Button>
        </div>
      ) : (
        <div
          role="region"
          aria-label={t('activities.tableCaption')}
          tabIndex={0}
          className={hierarchyStyles.tableContainer}
        >
          <table className="w-full border-collapse text-pp-xs sm:text-pp-sm">
            <caption className="sr-only">{t('activities.tableCaption')}</caption>
            <thead>
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('activities.columns.name')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('activities.columns.type')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('activities.columns.status')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('activities.columns.default')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('activities.columns.actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {activities.map((activity) => {
                const displayName = displayLocalizedName(locale, activity.name, activity.nameAr)
                const isActionBusy = pendingActionId === activity.id

                return (
                  <tr
                    key={activity.id}
                    className={cn(
                      'transition-colors hover:bg-pp-surface-2',
                      !activity.isActive && 'opacity-65',
                    )}
                  >
                    <td className="px-2.5 py-2.5 font-medium whitespace-nowrap text-pp-fg sm:px-4">
                      {displayName}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                      {formatBusinessType(activity.businessType)}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                      <Badge tone={activity.isActive ? 'success' : 'neutral'} dot>
                        {activity.isActive ? t('common.active') : t('common.inactive')}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                      {activity.isDefault ? (
                        <Badge tone="accent">
                          <Star className="size-3" aria-hidden="true" />
                          <span>{t('common.default')}</span>
                        </Badge>
                      ) : (
                        <span className="text-pp-fg-muted">{t('common.none')}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-end whitespace-nowrap sm:px-4">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          disabled={isActionBusy}
                          onClick={() => openRenameDialog(activity)}
                          className={hierarchyStyles.rowActionButton}
                        >
                          <Edit2 className="size-3.5" aria-hidden="true" />
                          <span>{t('activities.actions.rename')}</span>
                        </Button>

                        {activity.isActive && !activity.isDefault && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={isActionBusy}
                            onClick={() => {
                              void handleMakeDefault(activity)
                            }}
                            className={hierarchyStyles.rowActionButton}
                          >
                            {isActionBusy ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Star className="size-3.5" aria-hidden="true" />
                            )}
                            <span>{t('activities.actions.makeDefault')}</span>
                          </Button>
                        )}

                        {activity.isActive && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={isActionBusy}
                            onClick={() => {
                              setDeactivateError(null)
                              setDeactivateTarget(activity)
                            }}
                            className={hierarchyStyles.rowDangerButton}
                          >
                            <PowerOff className="size-3.5" aria-hidden="true" />
                            <span>{t('activities.actions.deactivate')}</span>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Rename Activity Dialog */}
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
            setFormOpen(false)
          }
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={hierarchyStyles.dialogContent}>
          <div className="flex items-start justify-between gap-3 border-b border-pp-border pb-3">
            <div className="min-w-0">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {editingActivity ? t('activities.renameTitle') : t('activities.createTitle')}
              </DialogTitle>
              {editingActivity && (
                <DialogDescription className="mt-1 text-start text-pp-xs text-pp-fg-muted">
                  {t('activities.fields.businessTypeFixed')}
                </DialogDescription>
              )}
            </div>
            <DialogClose
              disabled={submitting}
              aria-label={t('common.closeDialog')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <form onSubmit={handleFormSubmit} noValidate className="flex flex-col gap-4">
            {formError && (
              <div
                role="alert"
                className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
              >
                {formError}
              </div>
            )}

            <Field name="name" invalid={nameInvalid || undefined} className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('activities.fields.name')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                value={nameInput}
                maxLength={255}
                required
                placeholder={t('activities.fields.namePlaceholder')}
                onValueChange={(value) => {
                  setNameInput(value)
                  if (nameInvalid && value.trim()) setNameInvalid(false)
                }}
                className={hierarchyStyles.input}
              />
              {nameInvalid && <FieldError match className={hierarchyStyles.fieldError}>{t('activities.validation.nameRequired')}</FieldError>}
            </Field>

            <Field name="nameAr" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('activities.fields.nameAr')}
              </FieldLabel>
              <Input
                value={nameArInput}
                maxLength={255}
                dir="rtl"
                placeholder={t('activities.fields.nameArPlaceholder')}
                onValueChange={(value) => setNameArInput(value)}
                className={hierarchyStyles.input}
              />
            </Field>

            {!editingActivity ? (
              <Field name="businessType" invalid={typeInvalid || undefined} className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('activities.fields.businessType')} <span className="text-pp-danger" aria-hidden="true">*</span>
                </FieldLabel>
                <Select
                  items={businessTypeItems}
                  value={businessTypeInput || null}
                  onValueChange={(nextValue) => {
                    setBusinessTypeInput(nextValue ?? '')
                    if (typeInvalid && nextValue) setTypeInvalid(false)
                  }}
                >
                  <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                    <SelectValue placeholder={t('activities.fields.businessTypePlaceholder')} />
                    <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={hierarchyStyles.selectContent}>
                    {businessTypeItems.map((item) => (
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
                {typeInvalid && (
                  <FieldError match className={hierarchyStyles.fieldError}>
                    {t('activities.validation.businessTypeRequired')}
                  </FieldError>
                )}
              </Field>
            ) : (
              <Field className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('activities.fields.businessType')}
                </FieldLabel>
                <FieldDescription className={hierarchyStyles.fieldDescription}>
                  {formatBusinessType(editingActivity.businessType)}
                </FieldDescription>
              </Field>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <DialogClose
                disabled={submitting}
                render={
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    disabled={submitting}
                    className={hierarchyStyles.secondaryButton}
                  />
                }
              >
                {t('common.cancel')}
              </DialogClose>
              <Button
                type="submit"
                data-variant="primary"
                pendingAnnouncement=""
                disabled={submitting}
                aria-busy={submitting || undefined}
                className={hierarchyStyles.primaryButton}
              >
                {submitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                <span>
                  {submitting
                    ? editingActivity
                      ? t('common.updating')
                      : t('common.creating')
                    : editingActivity
                      ? t('common.save')
                      : t('common.create')}
                </span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Deactivate Confirmation AlertDialog */}
      <AlertDialog
        open={Boolean(deactivateTarget)}
        dismissible={!deactivating}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (deactivating) {
              details.cancel()
              return
            }
            setDeactivateTarget(null)
            setDeactivateError(null)
          }
        }}
      >
        <AlertDialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <AlertDialogContent
          initialFocus="auto"
          className={cn(hierarchyStyles.dialogContent, 'max-w-[440px]')}
        >
          <AlertDialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
            {t('activities.confirmDeactivate.title')}
          </AlertDialogTitle>
          <AlertDialogDescription className="m-0 text-start text-pp-sm text-pp-fg-soft">
            {deactivateTarget
              ? t('activities.confirmDeactivate.message', {
                  name: displayLocalizedName(locale, deactivateTarget.name, deactivateTarget.nameAr),
                })
              : ''}
          </AlertDialogDescription>

          {deactivateError && (
            <div
              role="alert"
              className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
            >
              {deactivateError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <AlertDialogClose
              disabled={deactivating}
              render={
                <Button
                  type="button"
                  data-variant="secondary"
                  pendingAnnouncement=""
                  disabled={deactivating}
                  className={hierarchyStyles.secondaryButton}
                />
              }
            >
              {t('common.cancel')}
            </AlertDialogClose>
            <Button
              type="button"
              data-variant="danger"
              pendingAnnouncement=""
              disabled={deactivating}
              aria-busy={deactivating || undefined}
              onClick={() => {
                void handleConfirmDeactivate()
              }}
              className={hierarchyStyles.dangerButton}
            >
              {deactivating && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              <span>{deactivating ? t('activities.actions.deactivating') : t('activities.confirmDeactivate.confirm')}</span>
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export default function ActivitiesSettingsPage() {
  return (
    <CompanyScopeGuard>
      <ActivitiesSettingsPageInner />
    </CompanyScopeGuard>
  )
}