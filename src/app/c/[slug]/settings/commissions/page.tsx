'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Textarea } from '@ui-sdk/react/textarea'
import {
  Ban,
  Check,
  ChevronDown,
  DollarSign,
  Edit2,
  Eye,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { moneyInputStep } from '@/lib/money'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { toast } from '@/components/ui/toast'
import { hasPermission } from '@/lib/auth/roles'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney } from '@/lib/utils/money-values'
import { PageTabs, Breadcrumb } from '@/components/ui/page-header'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Pagination } from '@/components/ui/pagination'
import { CancellationReasonModal } from '@/components/modals'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { hierarchyStyles, type SettingsTranslator } from '@/components/settings/hierarchy-shared'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'

// ==================== TYPES ====================

interface CommissionRate {
  id: string
  tenantId: string
  userId: string | null
  serviceTypeId: string | null
  categoryId: string | null
  rate: string
  rateType: 'percentage' | 'fixed'
  isActive: boolean
  userName: string | null
  serviceTypeName: string | null
  categoryName: string | null
}

interface Commission {
  id: string
  tenantId: string
  userId: string
  saleId: string | null
  workOrderId: string | null
  itemName: string | null
  amount: string
  rate: string
  rateType: string
  commissionAmount: string
  status: 'pending' | 'approved' | 'paid' | 'cancelled'
  payoutId: string | null
  approvedBy: string | null
  approvedAt: string | null
  createdAt: string
  userName: string | null
  saleInvoiceNo: string | null
  workOrderNo: string | null
}

interface CommissionPayout {
  id: string
  tenantId: string
  payoutNo: string
  userId: string
  periodStart: string | null
  periodEnd: string | null
  totalAmount: string
  commissionsCount: number
  status: 'draft' | 'approved' | 'paid' | 'cancelled'
  paymentMethod: string | null
  paymentReference: string | null
  paidAt: string | null
  paidBy: string | null
  approvedBy: string | null
  approvedAt: string | null
  notes: string | null
  createdBy: string | null
  createdAt: string
  userName: string | null
  commissions?: Commission[]
}

interface UserOption {
  id: string
  fullName: string
}

/**
 * The staff directory answers `{ id, name, role }`: the pickers of this screen
 * need the name, and they ask no Manage Users of the person who sets a
 * commission.
 */
function toUserOptions(data: unknown): UserOption[] {
  const list = Array.isArray(data) ? data : (data as { data?: unknown[] } | null)?.data || []
  return (list as Array<{ id: string; name?: string; fullName?: string }>).map((u) => ({
    id: u.id,
    fullName: u.name || u.fullName || '',
  }))
}

interface ServiceTypeOption {
  id: string
  name: string
}

interface CategoryOption {
  id: string
  name: string
}

interface PaginationInfo {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

// ==================== HELPERS ====================

/**
 * The value of the option that means "every one of them". The screen keeps an
 * empty string in its state and sends it as `null`, so the option of the
 * list carries an id of its own.
 */
const ALL_OPTION = '__all__'

/**
 * The sentence of a failed request. The routes of this screen keep their
 * legacy bodies, so the adapter reads the outcome of the body and the page
 * never shows the English sentence of the server.
 */
function useApiError() {
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const messageFor = useCallback(
    (body: unknown, status: number): string => {
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(status)
    },
    [describe, describeStatus],
  )

  return { messageFor, describeNetwork }
}

/** The caption of a commission status, without touching the value of the enum. */
function commissionStatusLabel(status: string, t: SettingsTranslator): string {
  switch (status) {
    case 'pending':
      return t('commissionsEntries.status.pending')
    case 'approved':
      return t('commissionsEntries.status.approved')
    case 'paid':
      return t('commissionsEntries.status.paid')
    case 'cancelled':
      return t('commissionsEntries.status.cancelled')
    default:
      return status
  }
}

/** The caption of a payout status, without touching the value of the enum. */
function payoutStatusLabel(status: string, t: SettingsTranslator): string {
  switch (status) {
    case 'draft':
      return t('commissionsPayouts.status.draft')
    case 'approved':
      return t('commissionsPayouts.status.approved')
    case 'paid':
      return t('commissionsPayouts.status.paid')
    case 'cancelled':
      return t('commissionsPayouts.status.cancelled')
    default:
      return status
  }
}

/**
 * The caption of a payment method. The id of the method is what the server
 * stores and what the screen sends back; only the caption is translated.
 */
function paymentMethodLabel(method: string, t: SettingsTranslator): string {
  switch (method) {
    case 'cash':
      return t('commissionsPayouts.paymentMethod.cash')
    case 'bank_transfer':
      return t('commissionsPayouts.paymentMethod.bank_transfer')
    case 'cheque':
      return t('commissionsPayouts.paymentMethod.cheque')
    case 'other':
      return t('commissionsPayouts.paymentMethod.other')
    default:
      return method
  }
}

// ==================== STATUS COLORS ====================

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  paid: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-surface-2 text-pp-fg-muted',
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
}

// ==================== MAIN PAGE COMPONENT ====================

export default function CommissionsPage() {
  const { data: session } = useSession()
  const { tenantSlug } = useCompany()
  const t = useTranslations('settings')
  const [activeTab, setActiveTab] = useState('rates')

  // Check permission
  if (session && !hasPermission(session.user.role, 'manageCommissions')) {
    return (
      <div className="p-8 text-center">
        <p className="text-pp-fg-muted">{t('commissions.accessDenied')}</p>
      </div>
    )
  }

  const tabs = [
    { id: 'rates', label: t('commissions.tabs.rates') },
    { id: 'matrix', label: t('commissions.tabs.matrix') },
    { id: 'commissions', label: t('commissions.tabs.entries') },
    { id: 'payouts', label: t('commissions.tabs.payouts') },
  ]

  return (
    <PermissionGuard permission="manageCommissions">
    <div className="space-y-6">
      {/* Breadcrumb */}
      <Breadcrumb
        items={[
          { label: t('nav.settings'), href: `/c/${tenantSlug}/settings` },
          { label: t('commissions.title') },
        ]}
      />

      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2 text-pp-fg">
          <DollarSign size={24} aria-hidden="true" />
          {t('commissions.title')}
        </h1>
        <p className="text-sm text-pp-fg-muted mt-1">
          {t('commissions.subtitle')}
        </p>
      </div>

      {/* Tabs */}
      <PageTabs tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} />

      {/* Tab Content */}
      <div className="mt-6">
        {activeTab === 'rates' && <CommissionRatesTab />}
        {activeTab === 'matrix' && <RateMatrixTab />}
        {activeTab === 'commissions' && <CommissionsTab />}
        {activeTab === 'payouts' && <PayoutsTab />}
      </div>
    </div>
    </PermissionGuard>
  )
}

// ==================== COMMISSION RATES TAB ====================

function CommissionRatesTab() {
  const moneyLocale = useMoneyLocale()
  const { currency } = useCompany()
  const t = useTranslations('settings')
  const { messageFor, describeNetwork } = useApiError()
  const [rates, setRates] = useState<CommissionRate[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingRate, setEditingRate] = useState<CommissionRate | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  // Options for dropdowns
  const [users, setUsers] = useState<UserOption[]>([])
  const [serviceTypes, setServiceTypes] = useState<ServiceTypeOption[]>([])
  const [categories, setCategories] = useState<CategoryOption[]>([])

  // Form state
  const [formData, setFormData] = useState({
    userId: '',
    serviceTypeId: '',
    categoryId: '',
    rate: '',
    rateType: 'percentage' as 'percentage' | 'fixed',
  })

  // Pagination
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [pagination, setPagination] = useState<PaginationInfo>({ page: 1, pageSize: 25, total: 0, totalPages: 0 })

  const userItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissions.rates.dialog.fields.allUsers') },
      ...users.map((user) => ({ value: user.id, label: user.fullName })),
    ],
    [users, t],
  )

  const serviceTypeItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissions.rates.dialog.fields.allServiceTypes') },
      ...serviceTypes.map((serviceType) => ({ value: serviceType.id, label: serviceType.name })),
    ],
    [serviceTypes, t],
  )

  const categoryItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissions.rates.dialog.fields.allCategories') },
      ...categories.map((category) => ({ value: category.id, label: category.name })),
    ],
    [categories, t],
  )

  const rateTypeItems = useMemo(
    () => [
      { value: 'percentage', label: t('commissions.rates.dialog.fields.percentage') },
      { value: 'fixed', label: t('commissions.rates.dialog.fields.fixedAmount', { currency }) },
    ],
    [currency, t],
  )

  const fetchRates = useCallback(async () => {
    try {
      const res = await fetch(`/api/commission-rates?page=${page}&pageSize=${pageSize}`)
      if (res.ok) {
        const result = await res.json()
        if (result.data) {
          setRates(result.data)
          setPagination(result.pagination)
        } else {
          setRates(result)
        }
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (err) {
      console.error('Error fetching rates:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, messageFor, describeNetwork])

  const fetchOptions = useCallback(async () => {
    try {
      const [usersRes, serviceTypesRes, categoriesRes] = await Promise.all([
        fetch('/api/users/directory'),
        fetch('/api/service-types?all=true'),
        fetch('/api/categories?all=true'),
      ])

      if (usersRes.ok) {
        const data = await usersRes.json()
        setUsers(toUserOptions(data))
      }
      if (serviceTypesRes.ok) {
        const data = await serviceTypesRes.json()
        setServiceTypes(Array.isArray(data) ? data : data.data || [])
      }
      if (categoriesRes.ok) {
        const data = await categoriesRes.json()
        setCategories(Array.isArray(data) ? data : data.data || [])
      }
    } catch (err) {
      console.error('Error fetching options:', err)
    }
  }, [])

  useRealtimeData(fetchRates, { entityType: 'commission-rate', refreshOnMount: false })

  useEffect(() => {
    fetchRates()
    fetchOptions()
  }, [fetchRates, fetchOptions])

  function openCreateModal() {
    setEditingRate(null)
    setFormData({ userId: '', serviceTypeId: '', categoryId: '', rate: '', rateType: 'percentage' })
    setShowModal(true)
  }

  function openEditModal(rate: CommissionRate) {
    setEditingRate(rate)
    setFormData({
      userId: rate.userId || '',
      serviceTypeId: rate.serviceTypeId || '',
      categoryId: rate.categoryId || '',
      rate: rate.rate,
      rateType: rate.rateType,
    })
    setShowModal(true)
  }

  function closeModal() {
    setShowModal(false)
    setEditingRate(null)
    setFormData({ userId: '', serviceTypeId: '', categoryId: '', rate: '', rateType: 'percentage' })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.rate || parseFloat(formData.rate) < 0) {
      toast.error(t('commissions.rates.validation.invalidRate'))
      return
    }

    setSubmitting(true)

    try {
      const payload = {
        userId: formData.userId || null,
        serviceTypeId: formData.serviceTypeId || null,
        categoryId: formData.categoryId || null,
        rate: parseFloat(formData.rate),
        rateType: formData.rateType,
      }

      if (editingRate) {
        const res = await fetch(`/api/commission-rates/${editingRate.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })

        if (res.ok) {
          toast.success(t('commissions.rates.toasts.updated'))
          closeModal()
          fetchRates()
        } else {
          const body = await res.json().catch(() => null)
          toast.error(messageFor(body, res.status))
        }
      } else {
        const res = await fetch('/api/commission-rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })

        if (res.ok) {
          toast.success(t('commissions.rates.toasts.created'))
          closeModal()
          fetchRates()
        } else {
          const body = await res.json().catch(() => null)
          toast.error(messageFor(body, res.status))
        }
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm(t('commissions.rates.confirmDelete.message'))) return

    setDeleting(id)
    try {
      const res = await fetch(`/api/commission-rates/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('commissions.rates.toasts.deleted'))
        fetchRates()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setDeleting(null)
    }
  }

  async function toggleStatus(rate: CommissionRate) {
    try {
      const res = await fetch(`/api/commission-rates/${rate.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !rate.isActive }),
      })

      if (res.ok) {
        toast.success(rate.isActive ? t('commissions.rates.toasts.deactivated') : t('commissions.rates.toasts.activated'))
        fetchRates()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    }
  }

  return (
    <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="text-sm text-pp-fg-muted">
          {t('commissions.rates.description')}
        </div>
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={openCreateModal}
          className={hierarchyStyles.primaryButton}
        >
          <Plus size={18} aria-hidden="true" />
          <span>{t('commissions.rates.add')}</span>
        </Button>
      </div>

      {/* Table */}
      {loading ? (
        <div
          role="status"
          aria-label={t('common.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      ) : rates.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <DollarSign className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('commissions.rates.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">{t('commissions.rates.emptyDescription')}</p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={openCreateModal}
            className={hierarchyStyles.primaryButton}
          >
            <Plus size={18} aria-hidden="true" />
            <span>{t('commissions.rates.add')}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)]">
            <div
              role="region"
              aria-label={t('commissions.rates.tableCaption')}
              tabIndex={0}
              className={cn(hierarchyStyles.tableContainer, 'rounded-none border-0 shadow-none')}
            >
              <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
                <caption className="sr-only">{t('commissions.rates.tableCaption')}</caption>
                <thead className="bg-pp-surface-2 border-b border-pp-border">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissions.rates.columns.user')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissions.rates.columns.scope')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissions.rates.columns.rate')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissions.rates.columns.status')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissions.rates.columns.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {rates.map((rate) => (
                    <tr key={rate.id}>
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg">
                          {rate.userName || t('commissions.rates.defaultAllUsers')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                        {rate.serviceTypeName || rate.categoryName || t('commissions.rates.all')}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg tabular-nums">
                          {rate.rateType === 'percentage' ? (
                            <bdi dir="ltr">{rate.rate}%</bdi>
                          ) : (
                            <bdi>{displayMoney(rate.rate, currency, { symbol: true, locale: moneyLocale })}</bdi>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => { void toggleStatus(rate) }}
                          className={cn(
                            'min-h-[44px] xl:min-h-0 px-2 py-1 rounded text-xs font-medium',
                            rate.isActive
                              ? 'bg-pp-success-soft text-pp-success'
                              : 'bg-pp-surface-2 text-pp-fg-muted',
                          )}
                        >
                          {rate.isActive ? t('common.active') : t('common.inactive')}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(rate)}
                            className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
                            title={t('commissions.rates.actions.edit')}
                            aria-label={t('commissions.rates.actions.edit')}
                          >
                            <Edit2 size={16} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => { void handleDelete(rate.id) }}
                            disabled={deleting === rate.id}
                            className={cn(hierarchyStyles.rowDangerButton, 'px-2 p-1.5')}
                            title={t('commissions.rates.actions.delete')}
                            aria-label={t('commissions.rates.actions.delete')}
                          >
                            {deleting === rate.id ? (
                              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 size={16} aria-hidden="true" />
                            )}
                          </button>
                        </div>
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
              onPageSizeChange={setPageSize}
              className="border-t border-pp-border px-4"
            />
          </div>
        </>
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={closeModal}
        title={editingRate ? t('commissions.rates.dialog.editTitle') : t('commissions.rates.dialog.addTitle')}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={closeModal}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="rate-form"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={submitting}
              aria-busy={submitting || undefined}
              className={hierarchyStyles.primaryButton}
            >
              {submitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>{editingRate ? t('commissions.rates.dialog.update') : t('common.create')}</span>
            </Button>
          </ModalFooter>
        }
      >
        <form id="rate-form" onSubmit={handleSubmit} className="space-y-4">
          <Field name="userId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissions.rates.dialog.fields.user')}
            </FieldLabel>
            <Select
              items={userItems}
              value={formData.userId || ALL_OPTION}
              onValueChange={(nextValue) => {
                setFormData({ ...formData, userId: nextValue === ALL_OPTION ? '' : (nextValue ?? '') })
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger}>
                <SelectValue placeholder={t('commissions.rates.dialog.fields.allUsers')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {userItems.map((item) => (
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
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('commissions.rates.dialog.fields.userHint')}
            </FieldDescription>
          </Field>

          <Field name="serviceTypeId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissions.rates.dialog.fields.serviceType')}
            </FieldLabel>
            <Select
              items={serviceTypeItems}
              value={formData.serviceTypeId || ALL_OPTION}
              onValueChange={(nextValue) => {
                setFormData({
                  ...formData,
                  serviceTypeId: nextValue === ALL_OPTION ? '' : (nextValue ?? ''),
                  categoryId: '',
                })
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger} disabled={!!formData.categoryId}>
                <SelectValue placeholder={t('commissions.rates.dialog.fields.allServiceTypes')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {serviceTypeItems.map((item) => (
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
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('commissions.rates.dialog.fields.serviceTypeHint')}
            </FieldDescription>
          </Field>

          <Field name="categoryId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissions.rates.dialog.fields.category')}
            </FieldLabel>
            <Select
              items={categoryItems}
              value={formData.categoryId || ALL_OPTION}
              onValueChange={(nextValue) => {
                setFormData({
                  ...formData,
                  categoryId: nextValue === ALL_OPTION ? '' : (nextValue ?? ''),
                  serviceTypeId: '',
                })
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger} disabled={!!formData.serviceTypeId}>
                <SelectValue placeholder={t('commissions.rates.dialog.fields.allCategories')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {categoryItems.map((item) => (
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
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('commissions.rates.dialog.fields.categoryHint')}
            </FieldDescription>
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field name="rateType" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('commissions.rates.dialog.fields.rateType')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Select
                items={rateTypeItems}
                value={formData.rateType}
                onValueChange={(nextValue) => {
                  setFormData({ ...formData, rateType: (nextValue ?? 'percentage') as 'percentage' | 'fixed' })
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {rateTypeItems.map((item) => (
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

            <Field name="rate" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('commissions.rates.dialog.fields.rateValue')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                type="number"
                step={formData.rateType === 'percentage' ? '0.01' : '1'}
                min="0"
                max={formData.rateType === 'percentage' ? '100' : undefined}
                value={formData.rate}
                onValueChange={(value) => setFormData({ ...formData, rate: value })}
                placeholder={formData.rateType === 'percentage' ? '10' : '500'}
                className={hierarchyStyles.input}
              />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  )
}

// ==================== COMMISSIONS TAB ====================

function CommissionsTab() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const { currency } = useCompany()
  const t = useTranslations('settings')
  const { messageFor, describeNetwork } = useApiError()
  const [commissions, setCommissions] = useState<Commission[]>([])
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState<string | null>(null)

  // Filters
  const [filterUserId, setFilterUserId] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [filterDateFrom, setFilterDateFrom] = useState('')
  const [filterDateTo, setFilterDateTo] = useState('')

  // Users for filter
  const [users, setUsers] = useState<UserOption[]>([])

  // Pagination
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [pagination, setPagination] = useState<PaginationInfo>({ page: 1, pageSize: 25, total: 0, totalPages: 0 })

  // Cancellation modal
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const userItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissionsEntries.filters.allUsers') },
      ...users.map((user) => ({ value: user.id, label: user.fullName })),
    ],
    [users, t],
  )

  const statusItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissionsEntries.filters.allStatuses') },
      { value: 'pending', label: t('commissionsEntries.status.pending') },
      { value: 'approved', label: t('commissionsEntries.status.approved') },
      { value: 'paid', label: t('commissionsEntries.status.paid') },
      { value: 'cancelled', label: t('commissionsEntries.status.cancelled') },
    ],
    [t],
  )

  const fetchCommissions = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('pageSize', String(pageSize))
      if (filterUserId) params.set('userId', filterUserId)
      if (filterStatus) params.set('status', filterStatus)
      if (filterDateFrom) params.set('dateFrom', filterDateFrom)
      if (filterDateTo) params.set('dateTo', filterDateTo)

      const res = await fetch(`/api/commissions?${params}`)
      if (res.ok) {
        const result = await res.json()
        if (result.data) {
          setCommissions(result.data)
          setPagination(result.pagination)
        } else {
          setCommissions(result)
        }
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (err) {
      console.error('Error fetching commissions:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, filterUserId, filterStatus, filterDateFrom, filterDateTo, messageFor, describeNetwork])

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch('/api/users/directory')
      if (res.ok) {
        const data = await res.json()
        setUsers(toUserOptions(data))
      }
    } catch (err) {
      console.error('Error fetching users:', err)
    }
  }, [])

  useRealtimeData(fetchCommissions, { entityType: ['commission', 'commission-payout'], refreshOnMount: false })

  useEffect(() => {
    fetchCommissions()
    fetchUsers()
  }, [fetchCommissions, fetchUsers])

  async function handleApprove(id: string) {
    setProcessing(id)
    try {
      const res = await fetch(`/api/commissions/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      })

      if (res.ok) {
        toast.success(t('commissionsEntries.toasts.approved'))
        fetchCommissions()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setProcessing(null)
    }
  }

  function handleCancelClick(id: string) {
    setCancellingId(id)
    setShowCancelModal(true)
  }

  async function handleCancel(reason: string) {
    if (!cancellingId) return

    setProcessing(cancellingId)
    setShowCancelModal(false)

    try {
      const res = await fetch(`/api/commissions/${cancellingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })

      if (res.ok) {
        toast.success(t('commissionsEntries.toasts.cancelled'))
        fetchCommissions()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setProcessing(null)
      setCancellingId(null)
    }
  }

  function formatAmount(amount: string | number) {
    return displayMoney(amount, currency, { symbol: true, locale: moneyLocale })
  }

  return (
    <>
      {/* Filters */}
      <div className="bg-pp-surface rounded border border-pp-border p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Field name="filterUserId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsEntries.filters.user')}
            </FieldLabel>
            <Select
              items={userItems}
              value={filterUserId || ALL_OPTION}
              onValueChange={(nextValue) => {
                setFilterUserId(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
                setPage(1)
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger}>
                <SelectValue placeholder={t('commissionsEntries.filters.allUsers')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {userItems.map((item) => (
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
          <Field name="filterStatus" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsEntries.filters.status')}
            </FieldLabel>
            <Select
              items={statusItems}
              value={filterStatus || ALL_OPTION}
              onValueChange={(nextValue) => {
                setFilterStatus(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
                setPage(1)
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger}>
                <SelectValue placeholder={t('commissionsEntries.filters.allStatuses')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {statusItems.map((item) => (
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
          <Field name="filterDateFrom" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsEntries.filters.fromDate')}
            </FieldLabel>
            <Input
              type="date"
              value={filterDateFrom}
              onValueChange={(value) => {
                setFilterDateFrom(value)
                setPage(1)
              }}
              className={hierarchyStyles.input}
            />
          </Field>
          <Field name="filterDateTo" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsEntries.filters.toDate')}
            </FieldLabel>
            <Input
              type="date"
              value={filterDateTo}
              onValueChange={(value) => {
                setFilterDateTo(value)
                setPage(1)
              }}
              className={hierarchyStyles.input}
            />
          </Field>
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div
          role="status"
          aria-label={t('common.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      ) : commissions.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('commissionsEntries.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">{t('commissionsEntries.emptyDescription')}</p>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)]">
            <div
              role="region"
              aria-label={t('commissionsEntries.tableCaption')}
              tabIndex={0}
              className={cn(hierarchyStyles.tableContainer, 'rounded-none border-0 shadow-none')}
            >
              <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
                <caption className="sr-only">{t('commissionsEntries.tableCaption')}</caption>
                <thead className="bg-pp-surface-2 border-b border-pp-border">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.date')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.user')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.reference')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.item')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.amount')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.commission')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.status')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsEntries.columns.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {commissions.map((commission) => (
                    <tr key={commission.id}>
                      <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                        <bdi dir="ltr">{formatting.formatCivilDate(commission.createdAt)}</bdi>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg">{commission.userName || '-'}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {commission.saleInvoiceNo ? (
                          <span className="text-pp-accent">
                            {t('commissionsEntries.reference.sale')}{' '}
                            <bdi dir="ltr">#{commission.saleInvoiceNo}</bdi>
                          </span>
                        ) : commission.workOrderNo ? (
                          <span className="text-pp-info">
                            {t('commissionsEntries.reference.workOrder')}{' '}
                            <bdi dir="ltr">#{commission.workOrderNo}</bdi>
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft">{commission.itemName || '-'}</td>
                      <td className="px-4 py-3 text-end text-pp-fg-soft tabular-nums">
                        <bdi>{formatAmount(commission.amount)}</bdi>
                      </td>
                      <td className="px-4 py-3 text-end tabular-nums whitespace-nowrap">
                        <span className="font-medium text-pp-fg">
                          <bdi>{formatAmount(commission.commissionAmount)}</bdi>
                        </span>
                        <span className="text-xs text-pp-fg-muted ms-1">
                          ({commission.rateType === 'percentage' ? (
                            <bdi dir="ltr">{commission.rate}%</bdi>
                          ) : (
                            t('commissionsEntries.rateType.fixed')
                          )})
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('px-2 py-1 rounded text-xs font-medium capitalize', statusColors[commission.status])}>
                          {commissionStatusLabel(commission.status, t)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-end">
                        {commission.status === 'pending' && (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => { void handleApprove(commission.id) }}
                              disabled={processing === commission.id}
                              className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5 text-pp-success hover:bg-pp-success-soft')}
                              title={t('commissionsEntries.actions.approve')}
                              aria-label={t('commissionsEntries.actions.approve')}
                            >
                              {processing === commission.id ? (
                                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                              ) : (
                                <Check size={16} aria-hidden="true" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCancelClick(commission.id)}
                              disabled={processing === commission.id}
                              className={cn(hierarchyStyles.rowDangerButton, 'px-2 p-1.5')}
                              title={t('commissionsEntries.actions.cancel')}
                              aria-label={t('commissionsEntries.actions.cancel')}
                            >
                              <X size={16} aria-hidden="true" />
                            </button>
                          </div>
                        )}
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
              onPageSizeChange={setPageSize}
              className="border-t border-pp-border px-4"
            />
          </div>
        </>
      )}

      {/* Cancellation Modal */}
      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => {
          setShowCancelModal(false)
          setCancellingId(null)
        }}
        onConfirm={handleCancel}
        title={t('commissionsEntries.cancelDialog.title')}
        itemName={t('commissionsEntries.cancelDialog.itemName')}
        processing={processing === cancellingId}
        documentType="sales_invoice"
      />
    </>
  )
}

// ==================== PAYOUTS TAB ====================

function PayoutsTab() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const { currency } = useCompany()
  const t = useTranslations('settings')
  const { messageFor, describeNetwork } = useApiError()
  const [payouts, setPayouts] = useState<CommissionPayout[]>([])
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState<string | null>(null)

  // Create payout modal
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createFormData, setCreateFormData] = useState({
    userId: '',
    periodStart: '',
    periodEnd: '',
    notes: '',
  })
  const [creatingPayout, setCreatingPayout] = useState(false)
  const [eligibleAmount, setEligibleAmount] = useState<number | null>(null)
  const [loadingEligible, setLoadingEligible] = useState(false)

  // View detail modal
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [selectedPayout, setSelectedPayout] = useState<CommissionPayout | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  // Mark as paid modal
  const [showPayModal, setShowPayModal] = useState(false)
  const [payingPayoutId, setPayingPayoutId] = useState<string | null>(null)
  const [paymentMethod, setPaymentMethod] = useState('')
  const [paymentReference, setPaymentReference] = useState('')

  // Users for dropdown
  const [users, setUsers] = useState<UserOption[]>([])

  // Pagination
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [pagination, setPagination] = useState<PaginationInfo>({ page: 1, pageSize: 25, total: 0, totalPages: 0 })

  const userItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissionsPayouts.createDialog.selectUser') },
      ...users.map((user) => ({ value: user.id, label: user.fullName })),
    ],
    [users, t],
  )

  const paymentMethodItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissionsPayouts.payDialog.selectMethod') },
      { value: 'cash', label: t('commissionsPayouts.paymentMethod.cash') },
      { value: 'bank_transfer', label: t('commissionsPayouts.paymentMethod.bank_transfer') },
      { value: 'cheque', label: t('commissionsPayouts.paymentMethod.cheque') },
      { value: 'other', label: t('commissionsPayouts.paymentMethod.other') },
    ],
    [t],
  )

  const fetchPayouts = useCallback(async () => {
    try {
      const res = await fetch(`/api/commission-payouts?page=${page}&pageSize=${pageSize}`)
      if (res.ok) {
        const result = await res.json()
        if (result.data) {
          setPayouts(result.data)
          setPagination(result.pagination)
        } else {
          setPayouts(result)
        }
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (err) {
      console.error('Error fetching payouts:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, messageFor, describeNetwork])

  // The people a payout may be created for: the users of the company who hold
  // approved commissions that no payout has taken yet, active or not. The
  // staff directory answers the active staff only, so a person who was
  // deactivated could never be paid what is owed to them.
  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch('/api/commission-payouts/options')
      if (res.ok) {
        const data = await res.json()
        setUsers(toUserOptions(data))
      }
    } catch (err) {
      console.error('Error fetching users:', err)
    }
  }, [])

  useRealtimeData(fetchPayouts, { entityType: 'commission-payout', refreshOnMount: false })

  useEffect(() => {
    fetchPayouts()
    fetchUsers()
  }, [fetchPayouts, fetchUsers])

  // Check eligible amount when user/dates change
  useEffect(() => {
    async function checkEligible() {
      if (!createFormData.userId || !createFormData.periodStart || !createFormData.periodEnd) {
        setEligibleAmount(null)
        return
      }

      setLoadingEligible(true)
      try {
        const params = new URLSearchParams({
          userId: createFormData.userId,
          dateFrom: createFormData.periodStart,
          dateTo: createFormData.periodEnd,
          unpaidOnly: 'true',
        })
        const res = await fetch(`/api/commissions?${params}`)
        if (res.ok) {
          const result = await res.json()
          const total = (result.data || result).reduce((sum: number, c: Commission) => sum + parseFloat(c.commissionAmount), 0)
          setEligibleAmount(total)
        }
      } catch (err) {
        console.error('Error checking eligible amount:', err)
      } finally {
        setLoadingEligible(false)
      }
    }

    checkEligible()
  }, [createFormData.userId, createFormData.periodStart, createFormData.periodEnd])

  function openCreateModal() {
    setCreateFormData({ userId: '', periodStart: '', periodEnd: '', notes: '' })
    setEligibleAmount(null)
    setShowCreateModal(true)
  }

  function closeCreateModal() {
    setShowCreateModal(false)
    setCreateFormData({ userId: '', periodStart: '', periodEnd: '', notes: '' })
    setEligibleAmount(null)
  }

  async function handleCreatePayout(e: React.FormEvent) {
    e.preventDefault()

    if (!createFormData.userId || !createFormData.periodStart || !createFormData.periodEnd) {
      toast.error(t('commissionsPayouts.validation.requiredFields'))
      return
    }

    if (eligibleAmount === null || eligibleAmount <= 0) {
      toast.error(t('commissionsPayouts.validation.noEligible'))
      return
    }

    setCreatingPayout(true)
    try {
      const res = await fetch('/api/commission-payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createFormData),
      })

      if (res.ok) {
        toast.success(t('commissionsPayouts.toasts.created'))
        closeCreateModal()
        fetchPayouts()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setCreatingPayout(false)
    }
  }

  async function handleViewDetail(id: string) {
    setLoadingDetail(true)
    setShowDetailModal(true)

    try {
      const res = await fetch(`/api/commission-payouts/${id}`)
      if (res.ok) {
        const data = await res.json()
        setSelectedPayout(data)
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
        setShowDetailModal(false)
      }
    } catch {
      toast.error(describeNetwork())
      setShowDetailModal(false)
    } finally {
      setLoadingDetail(false)
    }
  }

  function closeDetailModal() {
    setShowDetailModal(false)
    setSelectedPayout(null)
  }

  async function handleApprove(id: string) {
    setProcessing(id)
    try {
      const res = await fetch(`/api/commission-payouts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      })

      if (res.ok) {
        toast.success(t('commissionsPayouts.toasts.approved'))
        fetchPayouts()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setProcessing(null)
    }
  }

  function openPayModal(id: string) {
    setPayingPayoutId(id)
    setPaymentMethod('')
    setPaymentReference('')
    setShowPayModal(true)
  }

  function closePayModal() {
    setShowPayModal(false)
    setPayingPayoutId(null)
    setPaymentMethod('')
    setPaymentReference('')
  }

  async function handleMarkAsPaid(e: React.FormEvent) {
    e.preventDefault()

    if (!payingPayoutId || !paymentMethod) {
      toast.error(t('commissionsPayouts.validation.paymentMethodRequired'))
      return
    }

    setProcessing(payingPayoutId)
    try {
      const res = await fetch(`/api/commission-payouts/${payingPayoutId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'paid',
          paymentMethod,
          paymentReference,
        }),
      })

      if (res.ok) {
        toast.success(t('commissionsPayouts.toasts.markedPaid'))
        closePayModal()
        fetchPayouts()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setProcessing(null)
    }
  }

  async function handleCancel(id: string) {
    if (!confirm(t('commissionsPayouts.confirmCancel.message'))) return

    setProcessing(id)
    try {
      const res = await fetch(`/api/commission-payouts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })

      if (res.ok) {
        toast.success(t('commissionsPayouts.toasts.cancelled'))
        fetchPayouts()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setProcessing(null)
    }
  }

  function formatAmount(amount: string | number) {
    return displayMoney(amount, currency, { symbol: true, locale: moneyLocale })
  }

  return (
    <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="text-sm text-pp-fg-muted">
          {t('commissionsPayouts.description')}
        </div>
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={openCreateModal}
          className={hierarchyStyles.primaryButton}
        >
          <Plus size={18} aria-hidden="true" />
          <span>{t('commissionsPayouts.create')}</span>
        </Button>
      </div>

      {/* Table */}
      {loading ? (
        <div
          role="status"
          aria-label={t('common.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      ) : payouts.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <DollarSign className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('commissionsPayouts.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">{t('commissionsPayouts.emptyDescription')}</p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={openCreateModal}
            className={hierarchyStyles.primaryButton}
          >
            <Plus size={18} aria-hidden="true" />
            <span>{t('commissionsPayouts.create')}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)]">
            <div
              role="region"
              aria-label={t('commissionsPayouts.tableCaption')}
              tabIndex={0}
              className={cn(hierarchyStyles.tableContainer, 'rounded-none border-0 shadow-none')}
            >
              <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
                <caption className="sr-only">{t('commissionsPayouts.tableCaption')}</caption>
                <thead className="bg-pp-surface-2 border-b border-pp-border">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.payoutNo')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.user')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.period')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.amount')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-center text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.items')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.status')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.payment')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                      {t('commissionsPayouts.columns.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {payouts.map((payout) => (
                    <tr key={payout.id}>
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg"><bdi dir="ltr">{payout.payoutNo}</bdi></span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft">
                        {payout.userName || '-'}
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                        <bdi dir="ltr">
                          {formatting.formatCivilDate(payout.periodStart)} - {formatting.formatCivilDate(payout.periodEnd)}
                        </bdi>
                      </td>
                      <td className="px-4 py-3 text-end tabular-nums">
                        <span className="font-medium text-pp-fg"><bdi>{formatAmount(payout.totalAmount)}</bdi></span>
                      </td>
                      <td className="px-4 py-3 text-center text-pp-fg-soft tabular-nums">
                        <bdi dir="ltr">{formatting.formatCount(payout.commissionsCount)}</bdi>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('px-2 py-1 rounded text-xs font-medium capitalize', statusColors[payout.status])}>
                          {payoutStatusLabel(payout.status, t)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft">
                        {payout.paymentMethod ? (
                          <div>
                            <div className="capitalize">{paymentMethodLabel(payout.paymentMethod, t)}</div>
                            {payout.paidAt && (
                              <div className="text-xs text-pp-fg-muted">
                                <bdi dir="ltr">{formatting.formatCivilDate(payout.paidAt)}</bdi>
                              </div>
                            )}
                          </div>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => { void handleViewDetail(payout.id) }}
                            className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
                            title={t('commissionsPayouts.actions.viewDetails')}
                            aria-label={t('commissionsPayouts.actions.viewDetails')}
                          >
                            <Eye size={16} aria-hidden="true" />
                          </button>

                          {payout.status === 'draft' && (
                            <>
                              <button
                                type="button"
                                onClick={() => { void handleApprove(payout.id) }}
                                disabled={processing === payout.id}
                                className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5 text-pp-success hover:bg-pp-success-soft')}
                                title={t('commissionsPayouts.actions.approve')}
                                aria-label={t('commissionsPayouts.actions.approve')}
                              >
                                {processing === payout.id ? (
                                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                                ) : (
                                  <Check size={16} aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => { void handleCancel(payout.id) }}
                                disabled={processing === payout.id}
                                className={cn(hierarchyStyles.rowDangerButton, 'px-2 p-1.5')}
                                title={t('commissionsPayouts.actions.cancel')}
                                aria-label={t('commissionsPayouts.actions.cancel')}
                              >
                                <Ban size={16} aria-hidden="true" />
                              </button>
                            </>
                          )}

                          {payout.status === 'approved' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPayModal(payout.id)}
                                disabled={processing === payout.id}
                                className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5 text-pp-accent hover:bg-pp-accent-soft')}
                                title={t('commissionsPayouts.actions.markAsPaid')}
                                aria-label={t('commissionsPayouts.actions.markAsPaid')}
                              >
                                <DollarSign size={16} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => { void handleCancel(payout.id) }}
                                disabled={processing === payout.id}
                                className={cn(hierarchyStyles.rowDangerButton, 'px-2 p-1.5')}
                                title={t('commissionsPayouts.actions.cancel')}
                                aria-label={t('commissionsPayouts.actions.cancel')}
                              >
                                <Ban size={16} aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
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
              onPageSizeChange={setPageSize}
              className="border-t border-pp-border px-4"
            />
          </div>
        </>
      )}

      {/* Create Payout Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={closeCreateModal}
        title={t('commissionsPayouts.createDialog.title')}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={closeCreateModal}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="create-payout-form"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={creatingPayout || eligibleAmount === null || eligibleAmount <= 0}
              aria-busy={creatingPayout || undefined}
              className={hierarchyStyles.primaryButton}
            >
              {creatingPayout && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>{t('commissionsPayouts.create')}</span>
            </Button>
          </ModalFooter>
        }
      >
        <form id="create-payout-form" onSubmit={handleCreatePayout} className="space-y-4">
          <Field name="userId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsPayouts.createDialog.user')} <span className="text-pp-danger" aria-hidden="true">*</span>
            </FieldLabel>
            <Select
              items={userItems}
              value={createFormData.userId || ALL_OPTION}
              onValueChange={(nextValue) => {
                setCreateFormData({ ...createFormData, userId: nextValue === ALL_OPTION ? '' : (nextValue ?? '') })
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                <SelectValue placeholder={t('commissionsPayouts.createDialog.selectUser')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {userItems.map((item) => (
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field name="periodStart" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('commissionsPayouts.createDialog.periodStart')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                type="date"
                value={createFormData.periodStart}
                onValueChange={(value) => setCreateFormData({ ...createFormData, periodStart: value })}
                className={hierarchyStyles.input}
              />
            </Field>

            <Field name="periodEnd" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('commissionsPayouts.createDialog.periodEnd')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Input
                type="date"
                value={createFormData.periodEnd}
                onValueChange={(value) => setCreateFormData({ ...createFormData, periodEnd: value })}
                className={hierarchyStyles.input}
              />
            </Field>
          </div>

          {/* Eligible Amount Display */}
          {createFormData.userId && createFormData.periodStart && createFormData.periodEnd && (
            <div className={cn('p-4 rounded', eligibleAmount && eligibleAmount > 0 ? 'bg-pp-success-soft' : 'bg-pp-surface-2')}>
              <div className="text-sm text-pp-fg-soft">{t('commissionsPayouts.createDialog.eligibleAmount')}</div>
              {loadingEligible ? (
                <div className="flex items-center gap-2 text-pp-fg-muted mt-1">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  {t('commissionsPayouts.createDialog.calculating')}
                </div>
              ) : (
                <div className={cn('text-2xl font-bold tabular-nums', eligibleAmount && eligibleAmount > 0 ? 'text-pp-success' : 'text-pp-fg-muted')}>
                  <bdi>{formatAmount(eligibleAmount || 0)}</bdi>
                </div>
              )}
              {eligibleAmount === 0 && (
                <div className="text-sm text-pp-warning mt-1">
                  {t('commissionsPayouts.createDialog.noApproved')}
                </div>
              )}
            </div>
          )}

          <Field name="notes" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsPayouts.createDialog.notes')}
            </FieldLabel>
            <Textarea
              value={createFormData.notes}
              onValueChange={(value) => setCreateFormData({ ...createFormData, notes: value })}
              className={cn(hierarchyStyles.input, 'min-h-[80px] resize-y')}
              rows={3}
              placeholder={t('commissionsPayouts.createDialog.notesPlaceholder')}
            />
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('commissionsPayouts.createDialog.notesHint')}
            </FieldDescription>
          </Field>
        </form>
      </Modal>

      {/* View Detail Modal */}
      <Modal
        isOpen={showDetailModal}
        onClose={closeDetailModal}
        title={
          selectedPayout
            ? t.rich('commissionsPayouts.detail.title', {
                number: selectedPayout.payoutNo,
                bdi: (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
              })
            : t('commissionsPayouts.detail.titleEmpty')
        }
        size="lg"
      >
        {loadingDetail ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 size={24} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
          </div>
        ) : selectedPayout ? (
          <div className="space-y-4">
            {/* Payout Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.user')}</span>
                <span className="ms-2 font-medium text-pp-fg">{selectedPayout.userName}</span>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.status')}</span>
                <span className={cn('ms-2 px-2 py-0.5 rounded text-xs font-medium capitalize', statusColors[selectedPayout.status])}>
                  {payoutStatusLabel(selectedPayout.status, t)}
                </span>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.period')}</span>
                <span className="ms-2 text-pp-fg">
                  <bdi dir="ltr">
                    {formatting.formatCivilDate(selectedPayout.periodStart)} - {formatting.formatCivilDate(selectedPayout.periodEnd)}
                  </bdi>
                </span>
              </div>
              <div>
                <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.total')}</span>
                <span className="ms-2 font-bold text-pp-fg tabular-nums"><bdi>{formatAmount(selectedPayout.totalAmount)}</bdi></span>
              </div>
              {selectedPayout.paymentMethod && (
                <>
                  <div>
                    <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.paymentMethod')}</span>
                    <span className="ms-2 capitalize text-pp-fg">{paymentMethodLabel(selectedPayout.paymentMethod, t)}</span>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('commissionsPayouts.detail.fields.reference')}</span>
                    <span className="ms-2 text-pp-fg">
                      {selectedPayout.paymentReference ? <bdi dir="ltr">{selectedPayout.paymentReference}</bdi> : '-'}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Linked Commissions */}
            <div className="border-t border-pp-border pt-4">
              <h4 className="font-medium mb-3 text-pp-fg">
                {t.rich('commissionsPayouts.detail.includedCommissions', {
                  count: formatting.formatCount(selectedPayout.commissionsCount),
                  bdi: (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
                })}
              </h4>
              <div
                role="region"
                aria-label={t('commissionsPayouts.detail.tableCaption')}
                tabIndex={0}
                className={cn(hierarchyStyles.tableContainer, 'max-h-64 overflow-y-auto')}
              >
                <table className="w-full min-w-[560px] text-[12px] sm:text-pp-sm">
                  <caption className="sr-only">{t('commissionsPayouts.detail.tableCaption')}</caption>
                  <thead className="bg-pp-surface-2 sticky top-0">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                        {t('commissionsPayouts.detail.columns.date')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                        {t('commissionsPayouts.detail.columns.reference')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                        {t('commissionsPayouts.detail.columns.item')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-soft whitespace-nowrap">
                        {t('commissionsPayouts.detail.columns.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {selectedPayout.commissions?.map((commission) => (
                      <tr key={commission.id}>
                        <td className="px-3 py-2 text-pp-fg-soft whitespace-nowrap">
                          <bdi dir="ltr">{formatting.formatCivilDate(commission.createdAt)}</bdi>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {commission.saleInvoiceNo ? (
                            <span className="text-pp-accent">
                              {t('commissionsEntries.reference.sale')}{' '}
                              <bdi dir="ltr">#{commission.saleInvoiceNo}</bdi>
                            </span>
                          ) : commission.workOrderNo ? (
                            <span className="text-pp-info">
                              {t('commissionsEntries.reference.workOrder')}{' '}
                              <bdi dir="ltr">#{commission.workOrderNo}</bdi>
                            </span>
                          ) : '-'}
                        </td>
                        <td className="px-3 py-2 text-pp-fg-soft">{commission.itemName || '-'}</td>
                        <td className="px-3 py-2 text-end font-medium text-pp-fg tabular-nums">
                          <bdi>{formatAmount(commission.commissionAmount)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Notes */}
            {selectedPayout.notes && (
              <div className="border-t border-pp-border pt-4">
                <h4 className="font-medium mb-2 text-pp-fg">{t('commissionsPayouts.detail.notes')}</h4>
                <p className="text-sm text-pp-fg-soft">{selectedPayout.notes}</p>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Mark as Paid Modal */}
      <Modal
        isOpen={showPayModal}
        onClose={closePayModal}
        title={t('commissionsPayouts.payDialog.title')}
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={closePayModal}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="pay-form"
              data-variant="success"
              pendingAnnouncement=""
              disabled={processing === payingPayoutId}
              aria-busy={processing === payingPayoutId || undefined}
              className={cn(hierarchyStyles.primaryButton, 'bg-pp-success border-pp-success text-pp-primary-fg hover:bg-pp-success/90')}
            >
              {processing === payingPayoutId && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>{t('commissionsPayouts.payDialog.confirm')}</span>
            </Button>
          </ModalFooter>
        }
      >
        <form id="pay-form" onSubmit={handleMarkAsPaid} className="space-y-4">
          <Field name="paymentMethod" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsPayouts.payDialog.paymentMethod')} <span className="text-pp-danger" aria-hidden="true">*</span>
            </FieldLabel>
            <Select
              items={paymentMethodItems}
              value={paymentMethod || ALL_OPTION}
              onValueChange={(nextValue) => {
                setPaymentMethod(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                <SelectValue placeholder={t('commissionsPayouts.payDialog.selectMethod')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {paymentMethodItems.map((item) => (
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

          <Field name="paymentReference" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('commissionsPayouts.payDialog.reference')}
            </FieldLabel>
            <Input
              value={paymentReference}
              onValueChange={(value) => setPaymentReference(value)}
              placeholder={t('commissionsPayouts.payDialog.referencePlaceholder')}
              className={hierarchyStyles.input}
            />
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('commissionsPayouts.payDialog.referenceHint')}
            </FieldDescription>
          </Field>
        </form>
      </Modal>
    </>
  )
}

// ==================== APPLY ALL CONTROL ====================

function ApplyAllControl({ onApply }: { onApply: (rate: string, rateType: 'percentage' | 'fixed') => void }) {
  const { currency } = useCurrency()
  const t = useTranslations('settings')
  const [rate, setRate] = useState('')
  const [rateType, setRateType] = useState<'percentage' | 'fixed'>('percentage')

  const rateTypeItems = useMemo(
    () => [
      { value: 'percentage', label: '%' },
      { value: 'fixed', label: t('commissions.matrix.fixed') },
    ],
    [t],
  )

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-pp-fg-muted">{t('commissions.matrix.applyToAll')}</span>
      <Input
        type="number"
        step={rateType === 'percentage' ? '0.01' : moneyInputStep(currency)}
        value={rate}
        onValueChange={(value) => setRate(value)}
        className="w-20 h-auto min-h-[44px] xl:min-h-0 px-2 py-1 border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
        placeholder="0"
      />
      <Select
        items={rateTypeItems}
        value={rateType}
        onValueChange={(nextValue) => {
          setRateType((nextValue ?? 'percentage') as 'percentage' | 'fixed')
        }}
      >
        <SelectTrigger
          className="w-auto min-h-[44px] xl:min-h-0 px-2 py-1 border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
          aria-label={t('commissions.matrix.rateType')}
        >
          <SelectValue />
          <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
        </SelectTrigger>
        <SelectContent className={hierarchyStyles.selectContent}>
          {rateTypeItems.map((item) => (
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
      <Button
        type="button"
        data-variant="primary"
        pendingAnnouncement=""
        onClick={() => {
          if (!rate) return
          onApply(rate, rateType)
        }}
        disabled={!rate}
        className={cn(hierarchyStyles.primaryButton, 'px-2.5 py-1 text-xs')}
      >
        <span>{t('commissions.matrix.apply')}</span>
      </Button>
    </div>
  )
}

// ==================== RATE MATRIX TAB ====================

interface MatrixCell {
  rate: string
  rateType: 'percentage' | 'fixed'
}

function RateMatrixTab() {
  const { currency } = useCurrency()
  const t = useTranslations('settings')
  const { messageFor, describeNetwork } = useApiError()
  const employeeLabelId = useId()
  const [users, setUsers] = useState<UserOption[]>([])
  const [categories, setCategories] = useState<CategoryOption[]>([])
  const [serviceTypes, setServiceTypes] = useState<ServiceTypeOption[]>([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  // Matrix data: key is `cat-${categoryId}` or `svc-${serviceTypeId}`, value is cell
  const [matrixData, setMatrixData] = useState<Record<string, MatrixCell>>({})

  const employeeItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('commissions.matrix.selectEmployee') },
      ...users.map((user) => ({ value: user.id, label: user.fullName })),
    ],
    [users, t],
  )

  const rateTypeItems = useMemo(
    () => [
      { value: 'percentage', label: '%' },
      { value: 'fixed', label: t('commissions.matrix.fixed') },
    ],
    [t],
  )

  // Load users, categories, service types
  useEffect(() => {
    async function loadOptions() {
      try {
        const [usersRes, catsRes, svcsRes] = await Promise.all([
          fetch('/api/users/directory'),
          fetch('/api/categories?all=true'),
          fetch('/api/service-types?all=true'),
        ])
        if (usersRes.ok) {
          const data = await usersRes.json()
          setUsers(toUserOptions(data))
        }
        if (catsRes.ok) {
          const data = await catsRes.json()
          setCategories(Array.isArray(data) ? data : data.data || [])
        }
        if (svcsRes.ok) {
          const data = await svcsRes.json()
          setServiceTypes(Array.isArray(data) ? data : data.data || [])
        }
      } catch {
        toast.error(describeNetwork())
      } finally {
        setLoading(false)
      }
    }
    loadOptions()
  }, [describeNetwork])

  // Load matrix data for selected user
  useEffect(() => {
    if (!selectedUserId) {
      setMatrixData({})
      return
    }
    async function loadMatrix() {
      setLoading(true)
      try {
        const res = await fetch(`/api/commission-rates/matrix?userId=${selectedUserId}`)
        if (res.ok) {
          const data = await res.json()
          const mapped: Record<string, MatrixCell> = {}
          if (data.categoryRates) {
            for (const r of data.categoryRates) {
              mapped[`cat-${r.categoryId}`] = { rate: r.rate, rateType: r.rateType }
            }
          }
          if (data.serviceTypeRates) {
            for (const r of data.serviceTypeRates) {
              mapped[`svc-${r.serviceTypeId}`] = { rate: r.rate, rateType: r.rateType }
            }
          }
          setMatrixData(mapped)
          setDirty(false)
        }
      } catch {
        toast.error(describeNetwork())
      } finally {
        setLoading(false)
      }
    }
    loadMatrix()
  }, [selectedUserId, describeNetwork])

  function updateCell(key: string, rate: string) {
    setDirty(true)
    setMatrixData((prev) => ({
      ...prev,
      [key]: { rate, rateType: prev[key]?.rateType || 'percentage' },
    }))
  }

  function updateCellType(key: string, rateType: 'percentage' | 'fixed') {
    setDirty(true)
    setMatrixData((prev) => ({
      ...prev,
      [key]: { rate: prev[key]?.rate || '', rateType },
    }))
  }

  async function handleSave() {
    if (!selectedUserId) return
    setSaving(true)
    try {
      const entries: Array<{
        userId: string
        categoryId?: string
        serviceTypeId?: string
        rate: number
        rateType: string
      }> = []

      for (const [key, cell] of Object.entries(matrixData)) {
        if (!cell.rate || Number(cell.rate) === 0) continue
        if (key.startsWith('cat-')) {
          entries.push({
            userId: selectedUserId,
            categoryId: key.replace('cat-', ''),
            rate: Number(cell.rate),
            rateType: cell.rateType,
          })
        } else if (key.startsWith('svc-')) {
          entries.push({
            userId: selectedUserId,
            serviceTypeId: key.replace('svc-', ''),
            rate: Number(cell.rate),
            rateType: cell.rateType,
          })
        }
      }

      const res = await fetch('/api/commission-rates/matrix', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: selectedUserId, entries }),
      })
      if (res.ok) {
        toast.success(t('commissions.matrix.toasts.saved'))
        setDirty(false)
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label id={employeeLabelId} className="text-sm font-medium text-pp-fg-soft">
            {t('commissions.matrix.employee')}
          </label>
          <Select
            items={employeeItems}
            value={selectedUserId || ALL_OPTION}
            onValueChange={(nextValue) => {
              setSelectedUserId(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
            }}
          >
            <SelectTrigger
              className={cn(hierarchyStyles.selectTrigger, 'w-full sm:w-auto sm:min-w-[200px]')}
              aria-labelledby={employeeLabelId}
            >
              <SelectValue placeholder={t('commissions.matrix.selectEmployee')} />
              <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className={hierarchyStyles.selectContent}>
              {employeeItems.map((item) => (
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
        </div>
        {selectedUserId && (
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => { void handleSave() }}
            disabled={saving || !dirty}
            aria-busy={saving || undefined}
            className={hierarchyStyles.primaryButton}
          >
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="size-4" aria-hidden="true" />
            )}
            <span>{t('commissions.matrix.saveAll')}</span>
          </Button>
        )}
      </div>

      {!selectedUserId ? (
        <div className="text-center py-12 text-pp-fg-muted">
          <DollarSign className="w-12 h-12 mx-auto mb-3 text-pp-border-strong" aria-hidden="true" />
          <p>{t('commissions.matrix.empty')}</p>
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" aria-hidden="true" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Category Rates Grid */}
          {categories.length > 0 && (
            <div className="overflow-hidden rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)]">
              <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-4 flex-wrap">
                <h3 className="text-sm font-semibold text-pp-fg">{t('commissions.matrix.categoryRates')}</h3>
                <ApplyAllControl
                  onApply={(rate, rateType) => {
                    setDirty(true)
                    setMatrixData((prev) => {
                      const next = { ...prev }
                      for (const cat of categories) {
                        next[`cat-${cat.id}`] = { rate, rateType }
                      }
                      return next
                    })
                  }}
                />
              </div>
              <div
                role="region"
                aria-label={t('commissions.matrix.categoryTableCaption')}
                tabIndex={0}
                className={cn(hierarchyStyles.tableContainer, 'rounded-none border-0 shadow-none')}
              >
                <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
                  <caption className="sr-only">{t('commissions.matrix.categoryTableCaption')}</caption>
                  <thead className="bg-pp-surface-2 table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase">
                      <th scope="col" className="px-4 py-2 whitespace-nowrap">
                        {t('commissions.matrix.columns.category')}
                      </th>
                      <th scope="col" className="px-4 py-2 w-32 whitespace-nowrap">
                        {t('commissions.matrix.columns.rate')}
                      </th>
                      <th scope="col" className="px-4 py-2 w-32 whitespace-nowrap">
                        {t('commissions.matrix.columns.type')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {categories.map((cat) => {
                      const key = `cat-${cat.id}`
                      const cell = matrixData[key]
                      return (
                        <tr key={cat.id} className="hover:bg-pp-surface-2">
                          <td className="px-4 py-2 font-medium text-pp-fg">{cat.name}</td>
                          <td className="px-4 py-2">
                            <Input
                              type="number"
                              step={cell?.rateType === 'percentage' ? '0.01' : moneyInputStep(currency)}
                              value={cell?.rate || ''}
                              onValueChange={(value) => updateCell(key, value)}
                              className="h-auto min-h-[44px] xl:min-h-0 w-full min-w-[80px] px-2 py-1 border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent text-sm"
                              placeholder="0"
                            />
                          </td>
                          <td className="px-4 py-2">
                            <Select
                              items={rateTypeItems}
                              value={cell?.rateType || 'percentage'}
                              onValueChange={(nextValue) => {
                                updateCellType(key, (nextValue ?? 'percentage') as 'percentage' | 'fixed')
                              }}
                            >
                              <SelectTrigger className={cn(hierarchyStyles.selectTrigger, 'w-full min-w-[80px]')}>
                                <SelectValue />
                                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                              </SelectTrigger>
                              <SelectContent className={hierarchyStyles.selectContent}>
                                {rateTypeItems.map((item) => (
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
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Service Type Rates Grid */}
          {serviceTypes.length > 0 && (
            <div className="overflow-hidden rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)]">
              <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-4 flex-wrap">
                <h3 className="text-sm font-semibold text-pp-fg">{t('commissions.matrix.serviceTypeRates')}</h3>
                <ApplyAllControl
                  onApply={(rate, rateType) => {
                    setDirty(true)
                    setMatrixData((prev) => {
                      const next = { ...prev }
                      for (const svc of serviceTypes) {
                        next[`svc-${svc.id}`] = { rate, rateType }
                      }
                      return next
                    })
                  }}
                />
              </div>
              <div
                role="region"
                aria-label={t('commissions.matrix.serviceTypeTableCaption')}
                tabIndex={0}
                className={cn(hierarchyStyles.tableContainer, 'rounded-none border-0 shadow-none')}
              >
                <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
                  <caption className="sr-only">{t('commissions.matrix.serviceTypeTableCaption')}</caption>
                  <thead className="bg-pp-surface-2 table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase">
                      <th scope="col" className="px-4 py-2 whitespace-nowrap">
                        {t('commissions.matrix.columns.serviceType')}
                      </th>
                      <th scope="col" className="px-4 py-2 w-32 whitespace-nowrap">
                        {t('commissions.matrix.columns.rate')}
                      </th>
                      <th scope="col" className="px-4 py-2 w-32 whitespace-nowrap">
                        {t('commissions.matrix.columns.type')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {serviceTypes.map((svc) => {
                      const key = `svc-${svc.id}`
                      const cell = matrixData[key]
                      return (
                        <tr key={svc.id} className="hover:bg-pp-surface-2">
                          <td className="px-4 py-2 font-medium text-pp-fg">{svc.name}</td>
                          <td className="px-4 py-2">
                            <Input
                              type="number"
                              step={cell?.rateType === 'percentage' ? '0.01' : moneyInputStep(currency)}
                              value={cell?.rate || ''}
                              onValueChange={(value) => updateCell(key, value)}
                              className="h-auto min-h-[44px] xl:min-h-0 w-full min-w-[80px] px-2 py-1 border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent text-sm"
                              placeholder="0"
                            />
                          </td>
                          <td className="px-4 py-2">
                            <Select
                              items={rateTypeItems}
                              value={cell?.rateType || 'percentage'}
                              onValueChange={(nextValue) => {
                                updateCellType(key, (nextValue ?? 'percentage') as 'percentage' | 'fixed')
                              }}
                            >
                              <SelectTrigger className={cn(hierarchyStyles.selectTrigger, 'w-full min-w-[80px]')}>
                                <SelectValue />
                                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                              </SelectTrigger>
                              <SelectContent className={hierarchyStyles.selectContent}>
                                {rateTypeItems.map((item) => (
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
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
