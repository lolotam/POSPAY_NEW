'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { Checkbox, CheckboxGroup, CheckboxIndicator } from '@ui-sdk/react/checkbox'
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
import {
  ArrowRightLeft,
  Building2,
  Check,
  ChevronDown,
  Edit2,
  Loader2,
  PowerOff,
  Star,
  X,
} from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import {
  HierarchyAccessDenied,
  HierarchyPageHeader,
  displayLocalizedName,
  hierarchyStyles,
  isValidIanaTimeZone,
  resolveHierarchyApiError,
} from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { hasPermission } from '@/lib/auth/roles'
import { cn } from '@/lib/utils'

interface ActivityOption {
  id: string
  name: string
  nameAr: string | null
  businessType: string
  isDefault: boolean
  isActive: boolean
}

import { KitchenOutputField } from './KitchenOutputField'
import { KitchenStationSettings } from '@/components/restaurant/KitchenStationSettings'
import type { KitchenOutput } from '@/lib/print/output-mode'

interface BranchRow {
  kitchenOutput: KitchenOutput
  id: string
  tenantId: string
  activityId: string
  name: string
  nameAr: string | null
  code: string
  address: string | null
  phone: string | null
  timezone: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
  activityName: string
  activityNameAr: string | null
  activityIsActive: boolean
  warehouseCount: number
  posProfileCount: number
}

interface AssignmentWarehouse {
  id: string
  label: string
  code: string
  branchId: string | null
  branchName: string | null
  isActive: boolean
}

interface AssignmentProfile {
  id: string
  label: string
  code: string | null
  branchId: string | null
  branchName: string | null
  warehouseId: string | null
  status: string
  isActive: boolean
}

interface BranchAssignmentsResponse {
  branch: {
    id: string
    name: string
    nameAr: string | null
    code: string
    activityId: string
    isDefault: boolean
    isActive: boolean
  }
  warehouses: AssignmentWarehouse[]
  posProfiles: AssignmentProfile[]
}

export default function BranchesSettingsPage() {
  const { data: session, status: sessionStatus } = useSession()
  const { tenantSlug, role: companyRole } = useCompany()
  const locale = useLocale()
  const formatting = useFormatting()
  const t = useTranslations('settings')

  const displayActivityName = useCallback((name: string, nameAr: string | null) => {
    const key = `businessTypes.${name}` as Parameters<typeof t>[0]
    if (locale === 'ar' && nameAr?.trim()) return nameAr
    return t.has(key) ? t(key) : displayLocalizedName(locale, name, nameAr)
  }, [locale, t])

  const role = companyRole || session?.user?.role || ''
  const canManageTenant = sessionStatus !== 'loading' && hasPermission(role, 'manageTenant')

  const [branches, setBranches] = useState<BranchRow[]>([])
  const [activeActivities, setActiveActivities] = useState<ActivityOption[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editingBranch, setEditingBranch] = useState<BranchRow | null>(null)
  const [activityIdInput, setActivityIdInput] = useState('')
  const [nameInput, setNameInput] = useState('')
  const [nameArInput, setNameArInput] = useState('')
  const [codeInput, setCodeInput] = useState('')
  const [addressInput, setAddressInput] = useState('')
  const [phoneInput, setPhoneInput] = useState('')
  const [kitchenOutput,setKitchenOutput] = useState<KitchenOutput>('kds')
  const restaurant = !!editingBranch?.isActive && activeActivities.some(a=>a.id===activityIdInput && a.businessType==='restaurant')
  const [timezoneInput, setTimezoneInput] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [activityInvalid, setActivityInvalid] = useState(false)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [codeInvalid, setCodeInvalid] = useState(false)
  const [timezoneInvalid, setTimezoneInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [pendingActionId, setPendingActionId] = useState<string | null>(null)
  const [deactivateTarget, setDeactivateTarget] = useState<BranchRow | null>(null)
  const [deactivateError, setDeactivateError] = useState<string | null>(null)
  const [deactivating, setDeactivating] = useState(false)

  const [assignBranch, setAssignBranch] = useState<BranchRow | null>(null)
  const [assignLoading, setAssignLoading] = useState(false)
  const [assignData, setAssignData] = useState<BranchAssignmentsResponse | null>(null)
  const [assignError, setAssignError] = useState<string | null>(null)
  const [selectedWarehouseIds, setSelectedWarehouseIds] = useState<string[]>([])
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([])
  const [assignSaving, setAssignSaving] = useState(false)
  // The request that loads the assignments of the open dialog. A request that
  // is still running when the dialog closes (or another branch opens) is
  // aborted, so a late answer cannot overwrite the data of the next dialog.
  const assignRequestRef = useRef<AbortController | null>(null)

  const fetchActiveActivities = useCallback(async () => {
    if (!canManageTenant) return
    try {
      const res = await fetch('/api/activities')
      if (res.ok) {
        const data: ActivityOption[] = await res.json()
        setActiveActivities(data)
      } else if (res.status === 403) {
        const payload = await res.json().catch(() => null)
        setForbiddenMessage(resolveHierarchyApiError(t, res.status, payload))
      }
    } catch {
      // Keep previously loaded activities on transient failure
    }
  }, [canManageTenant, t])

  const fetchBranches = useCallback(async () => {
    if (!canManageTenant) return
    setRefreshing(true)
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const query = params.toString()
      const res = await fetch(query ? `/api/branches?${query}` : '/api/branches')
      if (res.ok) {
        const data: BranchRow[] = await res.json()
        setBranches(data)
        setPageError(null)
        setForbiddenMessage(null)
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.loadError'))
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

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchBranches(), fetchActiveActivities()])
  }, [fetchBranches, fetchActiveActivities])

  useRealtimeData(refreshAll, {
    entityType: ['branch', 'activity', 'warehouse', 'pos-profile'],
    enabled: canManageTenant,
    refreshOnMount: false,
  })

  useEffect(() => {
    if (sessionStatus === 'loading') return
    if (!canManageTenant) {
      setLoading(false)
      return
    }
    void refreshAll()
  }, [sessionStatus, canManageTenant, refreshAll])

  // A request that is still running when the page goes away is aborted.
  useEffect(() => {
    return () => {
      assignRequestRef.current?.abort()
    }
  }, [])

  const activitySelectItems = useMemo(() => {
    const items = activeActivities.map((activity) => ({
      value: activity.id,
      label: displayActivityName(activity.name, activity.nameAr),
      disabled: false,
    }))
    if (editingBranch && !items.some((item) => item.value === editingBranch.activityId)) {
      items.unshift({
        value: editingBranch.activityId,
        label: displayActivityName(editingBranch.activityName, editingBranch.activityNameAr),
        disabled: true,
      })
    }
    return items
  }, [activeActivities, editingBranch, displayActivityName])

  const branchesById = useMemo(
    () => new Map(branches.map((branch) => [branch.id, branch])),
    [branches],
  )

  const assignWarehousesById = useMemo(
    () => new Map((assignData?.warehouses ?? []).map((warehouse) => [warehouse.id, warehouse])),
    [assignData],
  )

  function openCreateDialog() {
    const defaultActivity =
      activeActivities.find((item) => item.isDefault) ?? activeActivities[0] ?? null
    setEditingBranch(null)
    setActivityIdInput(defaultActivity?.id ?? '')
    setNameInput('')
    setNameArInput('')
    setCodeInput('')
    setAddressInput('')
    setPhoneInput('')
    setTimezoneInput('')
    setFormError(null)
    setActivityInvalid(false)
    setNameInvalid(false)
    setCodeInvalid(false)
    setTimezoneInvalid(false)
    setFormOpen(true)
  }

  function openEditDialog(branch: BranchRow) {
    setKitchenOutput(branch.kitchenOutput ?? 'kds')
    setEditingBranch(branch)
    setActivityIdInput(branch.activityId)
    setNameInput(branch.name)
    setNameArInput(branch.nameAr ?? '')
    setCodeInput(branch.code)
    setAddressInput(branch.address ?? '')
    setPhoneInput(branch.phone ?? '')
    setTimezoneInput(branch.timezone ?? '')
    setFormError(null)
    setActivityInvalid(false)
    setNameInvalid(false)
    setCodeInvalid(false)
    setTimezoneInvalid(false)
    setFormOpen(true)
  }

  async function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault()
    const trimmedName = nameInput.trim()
    const trimmedNameAr = nameArInput.trim()
    const normalizedCode = codeInput.trim().toUpperCase()
    const trimmedAddress = addressInput.trim()
    const trimmedPhone = phoneInput.trim()
    const trimmedTimezone = timezoneInput.trim()

    let firstError: string | null = null

    if (!activityIdInput) {
      setActivityInvalid(true)
      firstError = firstError ?? t('branches.validation.activityRequired')
    } else {
      setActivityInvalid(false)
    }

    if (!trimmedName) {
      setNameInvalid(true)
      firstError = firstError ?? t('branches.validation.nameRequired')
    } else {
      setNameInvalid(false)
    }

    if (!normalizedCode) {
      setCodeInvalid(true)
      firstError = firstError ?? t('branches.validation.codeRequired')
    } else if (normalizedCode.length > 20) {
      setCodeInvalid(true)
      firstError = firstError ?? t('branches.validation.codeTooLong')
    } else {
      setCodeInvalid(false)
    }

    if (trimmedTimezone && !isValidIanaTimeZone(trimmedTimezone)) {
      setTimezoneInvalid(true)
      firstError = firstError ?? t('branches.validation.timezoneInvalid')
    } else {
      setTimezoneInvalid(false)
    }

    if (firstError) {
      setFormError(firstError)
      return
    }

    setSubmitting(true)
    setFormError(null)
    try {
      const url = editingBranch ? `/api/branches/${editingBranch.id}` : '/api/branches'
      const method = editingBranch ? 'PATCH' : 'POST'
      const body = {
        activityId: activityIdInput,
        name: trimmedName,
        nameAr: trimmedNameAr || null,
        code: normalizedCode,
        address: trimmedAddress || null,
        phone: trimmedPhone || null,
        ...(restaurant && kitchenOutput !== editingBranch?.kitchenOutput ? { kitchenOutput } : {}),
        timezone: trimmedTimezone || null,
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        if (editingBranch && 'kitchenOutput' in body) {
          const otherChanges = body.activityId !== editingBranch.activityId || body.name !== editingBranch.name ||
            body.code !== editingBranch.code || body.nameAr !== (editingBranch.nameAr || null) ||
            body.address !== (editingBranch.address || null) || body.phone !== (editingBranch.phone || null) ||
            body.timezone !== (editingBranch.timezone || null)
          toast.success(otherChanges
            ? [t('branches.toasts.updated'), t('kitchenOutput.saved')].join(' ')
            : t('kitchenOutput.saved'))
        } else {
          toast.success(editingBranch ? t('branches.toasts.updated') : t('branches.toasts.created'))
        }
        setFormOpen(false)
        await refreshAll()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.toasts.saveError'))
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

  async function handleMakeDefault(branch: BranchRow) {
    setPendingActionId(branch.id)
    setPageError(null)
    try {
      const res = await fetch(`/api/branches/${branch.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ makeDefault: true }),
      })
      if (res.ok) {
        toast.success(t('branches.toasts.madeDefault'))
        await fetchBranches()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.toasts.actionError'))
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
      const res = await fetch(`/api/branches/${deactivateTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deactivate: true }),
      })
      if (res.ok) {
        toast.success(t('branches.toasts.deactivated'))
        setDeactivateTarget(null)
        await fetchBranches()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.toasts.actionError'))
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

  async function openAssignDialog(branch: BranchRow) {
    // The request of the dialog that is closing is aborted: its answer
    // belongs to that dialog, not to the one that opens now.
    assignRequestRef.current?.abort()
    const controller = new AbortController()
    assignRequestRef.current = controller

    setAssignBranch(branch)
    setAssignData(null)
    setAssignError(null)
    setSelectedWarehouseIds([])
    setSelectedProfileIds([])
    setAssignLoading(true)
    try {
      const res = await fetch(`/api/branches/${branch.id}/assignments`, {
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (res.ok) {
        const data: BranchAssignmentsResponse = await res.json()
        if (controller.signal.aborted) return
        setAssignData(data)
      } else {
        const payload = await res.json().catch(() => null)
        if (controller.signal.aborted) return
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.assignDialog.loadError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        }
        setAssignError(message)
        toast.error(message)
      }
    } catch {
      if (controller.signal.aborted) return
      const message = t('common.networkError')
      setAssignError(message)
      toast.error(message)
    } finally {
      if (!controller.signal.aborted) {
        setAssignLoading(false)
      }
    }
  }

  function closeAssignDialog() {
    assignRequestRef.current?.abort()
    assignRequestRef.current = null
    setAssignBranch(null)
  }

  async function handleAssignSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!assignBranch) return
    if (selectedWarehouseIds.length === 0 && selectedProfileIds.length === 0) {
      setAssignError(t('branches.assignDialog.selectAtLeastOne'))
      return
    }

    setAssignSaving(true)
    setAssignError(null)
    try {
      const res = await fetch(`/api/branches/${assignBranch.id}/assignments`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseIds: selectedWarehouseIds,
          posProfileIds: selectedProfileIds,
        }),
      })
      if (res.ok) {
        toast.success(t('branches.assignDialog.saved'))
        closeAssignDialog()
        await fetchBranches()
      } else {
        const payload = await res.json().catch(() => null)
        const message = resolveHierarchyApiError(t, res.status, payload, t('branches.assignDialog.saveError'))
        if (res.status === 403) {
          setForbiddenMessage(message)
        }
        setAssignError(message)
        toast.error(message)
      }
    } catch {
      const message = t('common.networkError')
      setAssignError(message)
      toast.error(message)
    } finally {
      setAssignSaving(false)
    }
  }

  function formatCurrentBranchLabel(targetBranchId: string, rowBranchId: string | null, rowBranchName: string | null): string {
    if (!rowBranchId) return t('branches.assignDialog.unassigned')
    if (rowBranchId === targetBranchId) return t('branches.assignDialog.thisBranch')
    const matched = branchesById.get(rowBranchId)
    const displayBranch = matched
      ? displayLocalizedName(locale, matched.name, matched.nameAr)
      : (rowBranchName ?? rowBranchId)
    return t('branches.assignDialog.currentBranch', { branch: displayBranch })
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
        pageTitle={t('branches.title')}
        subtitle={t('branches.subtitle')}
        showInactive={showInactive}
        onShowInactiveChange={setShowInactive}
        onRefresh={() => {
          void refreshAll()
        }}
        refreshing={refreshing}
        addLabel={t('branches.add')}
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
          aria-label={t('branches.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('branches.loading')}</span>
        </div>
      ) : branches.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <Building2 className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('branches.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">{t('branches.emptyDescription')}</p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={openCreateDialog}
            className={hierarchyStyles.primaryButton}
          >
            {t('branches.add')}
          </Button>
        </div>
      ) : (
        <div
          role="region"
          aria-label={t('branches.tableCaption')}
          tabIndex={0}
          className={hierarchyStyles.tableContainer}
        >
          <table className="w-full border-collapse text-pp-xs sm:text-pp-sm">
            <caption className="sr-only">{t('branches.tableCaption')}</caption>
            <thead>
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.code')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.name')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.activity')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.status')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.default')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.warehouses')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.registers')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                >
                  {t('branches.columns.actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {branches.map((branch) => {
                const branchLabel = displayLocalizedName(locale, branch.name, branch.nameAr)
                const activityLabel = displayActivityName(branch.activityName, branch.activityNameAr)
                const isActionBusy = pendingActionId === branch.id

                return (
                  <tr
                    key={branch.id}
                    className={cn(
                      'transition-colors hover:bg-pp-surface-2',
                      !branch.isActive && 'opacity-65',
                    )}
                  >
                    <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                      <span className="inline-block rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 font-mono text-pp-xs text-pp-fg">
                        <bdi dir="ltr">{branch.code}</bdi>
                      </span>
                    </td>
                    <td className="px-2.5 py-2.5 font-medium whitespace-nowrap text-pp-fg sm:px-4">
                      {branchLabel}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                      <span>{activityLabel}</span>
                      {!branch.activityIsActive && (
                        <span className="ms-1.5 text-pp-2xs text-pp-fg-muted">
                          ({t('common.inactive')})
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                      <Badge tone={branch.isActive ? 'success' : 'neutral'} dot>
                        {branch.isActive ? t('common.active') : t('common.inactive')}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                      {branch.isDefault ? (
                        <Badge tone="accent">
                          <Star className="size-3" aria-hidden="true" />
                          <span>{t('common.default')}</span>
                        </Badge>
                      ) : (
                        <span className="text-pp-fg-muted">{t('common.none')}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 text-end tabular-nums whitespace-nowrap text-pp-fg sm:px-4">
                      {formatting.formatCount(branch.warehouseCount)}
                    </td>
                    <td className="px-2.5 py-2.5 text-end tabular-nums whitespace-nowrap text-pp-fg sm:px-4">
                      {formatting.formatCount(branch.posProfileCount)}
                    </td>
                    <td className="px-2.5 py-2 text-end whitespace-nowrap sm:px-4">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          disabled={isActionBusy}
                          onClick={() => openEditDialog(branch)}
                          className={hierarchyStyles.rowActionButton}
                        >
                          <Edit2 className="size-3.5" aria-hidden="true" />
                          <span>{t('branches.actions.edit')}</span>
                        </Button>

                        {branch.isActive && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={isActionBusy}
                            onClick={() => {
                              void openAssignDialog(branch)
                            }}
                            className={hierarchyStyles.rowActionButton}
                          >
                            <ArrowRightLeft className="size-3.5" aria-hidden="true" />
                            <span>{t('branches.actions.assign')}</span>
                          </Button>
                        )}

                        {branch.isActive && !branch.isDefault && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={isActionBusy}
                            onClick={() => {
                              void handleMakeDefault(branch)
                            }}
                            className={hierarchyStyles.rowActionButton}
                          >
                            {isActionBusy ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Star className="size-3.5" aria-hidden="true" />
                            )}
                            <span>{t('branches.actions.makeDefault')}</span>
                          </Button>
                        )}

                        {branch.isActive && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            disabled={isActionBusy}
                            onClick={() => {
                              setDeactivateError(null)
                              setDeactivateTarget(branch)
                            }}
                            className={hierarchyStyles.rowDangerButton}
                          >
                            <PowerOff className="size-3.5" aria-hidden="true" />
                            <span>{t('branches.actions.deactivate')}</span>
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

      {/* Create / Edit Branch Dialog */}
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
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[540px]')}>
          <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
            <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {editingBranch ? t('branches.editTitle') : t('branches.createTitle')}
            </DialogTitle>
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

            <Field name="activityId" invalid={activityInvalid || undefined} className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('branches.fields.activity')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Select
                items={activitySelectItems}
                value={activityIdInput || null}
                onValueChange={(nextValue) => {
                  setActivityIdInput(nextValue ?? '')
                  if (activityInvalid && nextValue) setActivityInvalid(false)
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue placeholder={t('branches.fields.activityPlaceholder')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {activitySelectItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                      disabled={item.disabled}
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
              {activityInvalid && (
                <FieldError match className={hierarchyStyles.fieldError}>
                  {t('branches.validation.activityRequired')}
                </FieldError>
              )}
            </Field>

            <KitchenOutputField restaurant={restaurant} value={kitchenOutput} onChange={setKitchenOutput}/>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field name="name" invalid={nameInvalid || undefined} className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('branches.fields.name')} <span className="text-pp-danger" aria-hidden="true">*</span>
                </FieldLabel>
                <Input
                  value={nameInput}
                  maxLength={255}
                  required
                  placeholder={t('branches.fields.namePlaceholder')}
                  onValueChange={(value) => {
                    setNameInput(value)
                    if (nameInvalid && value.trim()) setNameInvalid(false)
                  }}
                  className={hierarchyStyles.input}
                />
                {nameInvalid && (
                  <FieldError match className={hierarchyStyles.fieldError}>
                    {t('branches.validation.nameRequired')}
                  </FieldError>
                )}
              </Field>

              <Field name="nameAr" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('branches.fields.nameAr')}
                </FieldLabel>
                <Input
                  value={nameArInput}
                  maxLength={255}
                  dir="rtl"
                  placeholder={t('branches.fields.nameArPlaceholder')}
                  onValueChange={(value) => setNameArInput(value)}
                  className={hierarchyStyles.input}
                />
              </Field>
            </div>

            <Field name="code" invalid={codeInvalid || undefined} className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('branches.fields.code')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                value={codeInput}
                maxLength={20}
                dir="ltr"
                required
                placeholder={t('branches.fields.codePlaceholder')}
                onValueChange={(value) => {
                  const upper = value.toUpperCase()
                  setCodeInput(upper)
                  if (codeInvalid && upper.trim()) setCodeInvalid(false)
                }}
                className={cn(hierarchyStyles.input, 'font-mono')}
              />
              <FieldDescription className={hierarchyStyles.fieldDescription}>
                {t('branches.fields.codeHint')}
              </FieldDescription>
              {codeInvalid && (
                <FieldError match className={hierarchyStyles.fieldError}>
                  {codeInput.trim().length > 20
                    ? t('branches.validation.codeTooLong')
                    : t('branches.validation.codeRequired')}
                </FieldError>
              )}
            </Field>

            <Field name="address" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('branches.fields.address')}
              </FieldLabel>
              <Input
                value={addressInput}
                maxLength={500}
                placeholder={t('branches.fields.addressPlaceholder')}
                onValueChange={(value) => setAddressInput(value)}
                className={hierarchyStyles.input}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field name="phone" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('branches.fields.phone')}
                </FieldLabel>
                <Input
                  type="tel"
                  value={phoneInput}
                  maxLength={50}
                  dir="ltr"
                  placeholder={t('branches.fields.phonePlaceholder')}
                  onValueChange={(value) => setPhoneInput(value)}
                  className={hierarchyStyles.input}
                />
              </Field>

              <Field name="timezone" invalid={timezoneInvalid || undefined} className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('branches.fields.timezone')}
                </FieldLabel>
                <Input
                  value={timezoneInput}
                  maxLength={100}
                  dir="ltr"
                  placeholder={t('branches.fields.timezonePlaceholder')}
                  onValueChange={(value) => {
                    setTimezoneInput(value)
                    if (timezoneInvalid) setTimezoneInvalid(false)
                  }}
                  className={hierarchyStyles.input}
                />
                <FieldDescription className={hierarchyStyles.fieldDescription}>
                  {t('branches.fields.timezoneHint')}
                </FieldDescription>
                {timezoneInvalid && (
                  <FieldError match className={hierarchyStyles.fieldError}>
                    {t('branches.validation.timezoneInvalid')}
                  </FieldError>
                )}
              </Field>
            </div>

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
                    ? editingBranch
                      ? t('common.updating')
                      : t('common.creating')
                    : editingBranch
                      ? t('common.save')
                      : t('common.create')}
                </span>
              </Button>
            </div>
          </form>
          {formOpen && restaurant && editingBranch && editingBranch.activityId === activityIdInput && (
            <KitchenStationSettings branchId={editingBranch.id}/>
          )}
        </DialogContent>
      </Dialog>

      {/* Assign Warehouses & POS Profiles Dialog */}
      <Dialog
        open={Boolean(assignBranch)}
        modal
        dismissible={!assignSaving}
        closeOnOutsidePress={!assignSaving}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (assignSaving) {
              details.cancel()
              return
            }
            closeAssignDialog()
          }
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[580px]')}>
          <div className="flex items-start justify-between gap-3 border-b border-pp-border pb-3">
            <div className="min-w-0">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {assignBranch
                  ? t('branches.assignDialog.title', {
                      name: displayLocalizedName(locale, assignBranch.name, assignBranch.nameAr),
                    })
                  : ''}
              </DialogTitle>
              <DialogDescription className="mt-1 text-start text-pp-xs text-pp-fg-muted">
                {t('branches.assignDialog.description')}
              </DialogDescription>
            </div>
            <DialogClose
              disabled={assignSaving}
              aria-label={t('common.closeDialog')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <form onSubmit={handleAssignSubmit} className="flex flex-col gap-4">
            {assignError && (
              <div
                role="alert"
                className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
              >
                {assignError}
              </div>
            )}

            {assignLoading ? (
              <div
                role="status"
                aria-label={t('branches.assignDialog.loading')}
                className="flex items-center justify-center gap-2 py-8 text-pp-sm text-pp-fg-muted"
              >
                <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                <span>{t('branches.assignDialog.loading')}</span>
              </div>
            ) : assignData && assignBranch ? (
              <div className="space-y-5">
                <section className="space-y-2">
                  <h3 id="assign-warehouses-heading" className="m-0 text-pp-sm font-semibold text-pp-fg">
                    {t('branches.assignDialog.warehousesSection')}
                  </h3>
                  {assignData.warehouses.length === 0 ? (
                    <p className="m-0 text-pp-xs text-pp-fg-muted">
                      {t('branches.assignDialog.noWarehouses')}
                    </p>
                  ) : (
                    <CheckboxGroup
                      aria-labelledby="assign-warehouses-heading"
                      value={selectedWarehouseIds}
                      onValueChange={(next) => {
                        setSelectedWarehouseIds(next)
                        if (assignError) setAssignError(null)
                      }}
                      className="divide-y divide-pp-border rounded-[var(--pp-radius-md)] border border-pp-border"
                    >
                      {assignData.warehouses.map((warehouse) => (
                        <label
                          key={warehouse.id}
                          className="flex min-h-[44px] cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-pp-surface-2"
                        >
                          <Checkbox value={warehouse.id} className={cn(hierarchyStyles.checkbox, 'mt-0.5')}>
                            <CheckboxIndicator>
                              <Check className="size-3.5" aria-hidden="true" />
                            </CheckboxIndicator>
                          </Checkbox>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-pp-sm text-pp-fg">
                                {warehouse.label}
                              </span>
                              <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-1.5 py-0.5 font-mono text-pp-2xs text-pp-fg-soft">
                                <bdi dir="ltr">{warehouse.code}</bdi>
                              </span>
                              {!warehouse.isActive && (
                                <Badge tone="neutral">{t('branches.assignDialog.inactiveBadge')}</Badge>
                              )}
                            </div>
                            <p className="mt-0.5 text-pp-xs text-pp-fg-muted">
                              {formatCurrentBranchLabel(assignBranch.id, warehouse.branchId, warehouse.branchName)}
                            </p>
                          </div>
                        </label>
                      ))}
                    </CheckboxGroup>
                  )}
                </section>

                <section className="space-y-2">
                  <h3 id="assign-registers-heading" className="m-0 text-pp-sm font-semibold text-pp-fg">
                    {t('branches.assignDialog.registersSection')}
                  </h3>
                  {assignData.posProfiles.length === 0 ? (
                    <p className="m-0 text-pp-xs text-pp-fg-muted">
                      {t('branches.assignDialog.noRegisters')}
                    </p>
                  ) : (
                    <CheckboxGroup
                      aria-labelledby="assign-registers-heading"
                      value={selectedProfileIds}
                      onValueChange={(next) => {
                        setSelectedProfileIds(next)
                        if (assignError) setAssignError(null)
                      }}
                      className="divide-y divide-pp-border rounded-[var(--pp-radius-md)] border border-pp-border"
                    >
                      {assignData.posProfiles.map((profile) => {
                        const linkedWarehouse = profile.warehouseId
                          ? assignWarehousesById.get(profile.warehouseId)
                          : undefined

                        return (
                          <label
                            key={profile.id}
                            className="flex min-h-[44px] cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-pp-surface-2"
                          >
                            <Checkbox value={profile.id} className={cn(hierarchyStyles.checkbox, 'mt-0.5')}>
                              <CheckboxIndicator>
                                <Check className="size-3.5" aria-hidden="true" />
                              </CheckboxIndicator>
                            </Checkbox>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-pp-sm text-pp-fg">
                                  {profile.label}
                                </span>
                                {profile.code && (
                                  <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-1.5 py-0.5 font-mono text-pp-2xs text-pp-fg-soft">
                                    <bdi dir="ltr">{profile.code}</bdi>
                                  </span>
                                )}
                                {!profile.isActive && (
                                  <Badge tone="neutral">{t('branches.assignDialog.inactiveBadge')}</Badge>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-pp-xs text-pp-fg-muted">
                                <span>
                                  {formatCurrentBranchLabel(assignBranch.id, profile.branchId, profile.branchName)}
                                </span>
                                <span>
                                  {linkedWarehouse
                                    ? t('branches.assignDialog.linkedWarehouse', { warehouse: linkedWarehouse.label })
                                    : t('branches.assignDialog.noLinkedWarehouse')}
                                </span>
                              </div>
                            </div>
                          </label>
                        )
                      })}
                    </CheckboxGroup>
                  )}
                </section>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <DialogClose
                disabled={assignSaving}
                render={
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    disabled={assignSaving}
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
                disabled={assignSaving || assignLoading || !assignData}
                aria-busy={assignSaving || undefined}
                className={hierarchyStyles.primaryButton}
              >
                {assignSaving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                <span>{assignSaving ? t('branches.assignDialog.saving') : t('branches.assignDialog.save')}</span>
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
            {t('branches.confirmDeactivate.title')}
          </AlertDialogTitle>
          <AlertDialogDescription className="m-0 text-start text-pp-sm text-pp-fg-soft">
            {deactivateTarget
              ? t('branches.confirmDeactivate.message', {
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
              <span>{deactivating ? t('branches.actions.deactivating') : t('branches.confirmDeactivate.confirm')}</span>
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
