'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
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
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import {
  Check,
  Edit2,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Package,
  Plus,
  Star,
  Users,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'
import { cn } from '@/lib/utils'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

interface WarehouseData {
  id: string
  name: string
  code: string
  address: string | null
  phone: string | null
  email: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
  _summary?: {
    stockItems: number
    assignedUsers: number
  }
}

export default function WarehousesPage() {
  const { tenantSlug, businessType } = useCompany()
  const formatting = useFormatting()
  const t = useTranslations('settings')
  const tInventory = useTranslations('inventory')
  // The module of the screen keeps the word of the business type: the stock of
  // a restaurant is its pantry, the stock of a shop is its stock (2.7-gap
  // item 2).
  const stockModuleTerm = tInventory(`business.${resolveBusinessType(businessType)}.stockModule`)
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [warehouses, setWarehouses] = useState<WarehouseData[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [validateForm, setValidateForm] = useState(false)
  const [editingWarehouse, setEditingWarehouse] = useState<WarehouseData | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    address: '',
    phone: '',
    email: '',
    isDefault: false,
  })
  const [submitting, setSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [pageError, setPageError] = useState<ErrorDescriptor | null>(null)
  const [pageErrorStatus, setPageErrorStatus] = useState<number | null>(null)

  const errorMessage = pageError
    ? describe(pageError)
    : pageErrorStatus
      ? describeStatus(pageErrorStatus)
      : null

  /**
   * The failure of a request is read through the error contract: the
   * descriptor is kept, so a language switch renders it again in the new
   * language, and the sentence of the server is never shown as it is.
   */
  const readFailure = useCallback(
    async (res: Response): Promise<string> => {
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      if (descriptor) {
        setPageError(descriptor)
        setPageErrorStatus(res.status)
        return describe(descriptor)
      }
      setPageError(null)
      setPageErrorStatus(res.status)
      return describeStatus(res.status)
    },
    [describe, describeStatus],
  )

  const fetchWarehouses = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      params.set('all', 'true')
      if (!showInactive) params.set('activeOnly', 'true')
      const res = await fetch(`/api/warehouses?${params}`)
      if (res.ok) {
        const data = await res.json()
        setWarehouses(data)
      } else {
        toast.error(await readFailure(res))
      }
    } catch (err) {
      console.error('Error fetching warehouses:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [showInactive, readFailure, describeNetwork])

  useRealtimeData(fetchWarehouses, { entityType: 'warehouse', refreshOnMount: false })

  useEffect(() => {
    fetchWarehouses()
  }, [fetchWarehouses])

  function openCreateModal() {
    setValidateForm(false)
    setFormData({
      name: '',
      code: '',
      address: '',
      phone: '',
      email: '',
      isDefault: false,
    })
    setEditingWarehouse(null)
    setShowModal(true)
  }

  function openEditModal(warehouse: WarehouseData) {
    setValidateForm(false)
    setFormData({
      name: warehouse.name,
      code: warehouse.code,
      address: warehouse.address || '',
      phone: warehouse.phone || '',
      email: warehouse.email || '',
      isDefault: warehouse.isDefault,
    })
    setEditingWarehouse(warehouse)
    setShowModal(true)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()

    setValidateForm(true)
    if (!formData.name.trim() || !formData.code.trim()) return

    setSubmitting(true)
    try {
      const url = editingWarehouse
        ? `/api/warehouses/${editingWarehouse.id}`
        : '/api/warehouses'

      const res = await fetch(url, {
        method: editingWarehouse ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          expectedUpdatedAt: editingWarehouse?.updatedAt,
        }),
      })

      if (res.ok) {
        toast.success(
          editingWarehouse ? t('warehouses.toasts.updated') : t('warehouses.toasts.created'),
        )
        setShowModal(false)
        fetchWarehouses()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(warehouse: WarehouseData) {
    try {
      const res = await fetch(`/api/warehouses/${warehouse.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: !warehouse.isActive,
          name: warehouse.name,
          code: warehouse.code,
        }),
      })

      if (res.ok) {
        toast.success(
          warehouse.isActive ? t('warehouses.toasts.deactivated') : t('warehouses.toasts.activated'),
        )
        fetchWarehouses()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    }
  }

  async function handleDelete() {
    if (!deletingId) return

    setShowDeleteConfirm(false)
    try {
      const res = await fetch(`/api/warehouses/${deletingId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success(t('warehouses.toasts.deleted'))
        fetchWarehouses()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setDeletingId(null)
    }
  }

  const warehouseToDelete = warehouses.find(w => w.id === deletingId)

  return (
    <ListPageLayout
      module={stockModuleTerm}
      moduleHref="/stock"
      title={t('warehouses.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-[44px] items-center gap-2 text-pp-sm text-pp-fg-soft xl:min-h-0">
            <Checkbox
              checked={showInactive}
              onCheckedChange={(checked) => setShowInactive(checked === true)}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check className="size-3.5" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            {t('common.showInactive')}
          </label>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={openCreateModal}
            className={cn(hierarchyStyles.primaryButton, 'xl:min-h-0')}
          >
            <Plus size={16} aria-hidden="true" />
            {t('warehouses.actions.add')}
          </Button>
        </div>
      }
      onRefresh={fetchWarehouses}
    >
      <div className="flex-1 overflow-y-auto p-4">
        {errorMessage && (
          <div
            role="alert"
            className="mb-4 rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-4 py-3 text-pp-sm text-pp-danger"
          >
            {errorMessage}
          </div>
        )}

        {loading ? (
          <div
            role="status"
            aria-label={t('common.loading')}
            className="flex items-center justify-center py-12"
          >
            <Loader2 className="size-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
          </div>
        ) : warehouses.length === 0 ? (
          <div className="rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface-2 p-8 text-center">
            <WarehouseIcon size={32} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
            <p className="text-pp-fg-muted">{t('warehouses.empty.title')}</p>
            <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('warehouses.empty.description')}</p>
            <Button
              type="button"
              data-variant="primary"
              pendingAnnouncement=""
              onClick={openCreateModal}
              className={cn(hierarchyStyles.primaryButton, 'mt-4 xl:min-h-0')}
            >
              {t('warehouses.empty.createAction')}
            </Button>
          </div>
        ) : (
          <div className="grid gap-3">
            {warehouses.map((warehouse) => (
              <div
                key={warehouse.id}
                className={cn(
                  'rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-4',
                  !warehouse.isActive && 'opacity-50',
                )}
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
                    <div
                      className={cn(
                        'flex size-12 shrink-0 items-center justify-center rounded-[var(--pp-radius-md)]',
                        warehouse.isDefault ? 'bg-pp-accent-soft' : 'bg-pp-surface-2',
                      )}
                    >
                      <WarehouseIcon
                        size={24}
                        className={warehouse.isDefault ? 'text-pp-accent' : 'text-pp-fg-muted'}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-pp-fg">{warehouse.name}</span>
                        <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 font-mono text-pp-xs text-pp-fg-soft">
                          <bdi dir="ltr">{warehouse.code}</bdi>
                        </span>
                        {warehouse.isDefault && (
                          <span className="flex items-center gap-1 rounded-[var(--pp-radius-sm)] bg-pp-accent-soft px-2 py-0.5 text-pp-xs text-pp-accent-soft-fg">
                            <Star size={12} aria-hidden="true" />
                            {t('common.default')}
                          </span>
                        )}
                        {!warehouse.isActive && (
                          <span className="rounded-[var(--pp-radius-sm)] bg-pp-danger-soft px-2 py-0.5 text-pp-xs text-pp-danger">
                            {t('common.inactive')}
                          </span>
                        )}
                      </div>
                      {warehouse.address && (
                        <div className="mt-1 flex items-center gap-1 text-pp-sm text-pp-fg-muted">
                          <MapPin size={14} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{warehouse.address}</span>
                        </div>
                      )}
                      <div className="mt-2 flex items-center gap-4 text-pp-xs text-pp-fg-muted">
                        {warehouse._summary && (
                          <>
                            <span className="flex items-center gap-1">
                              <Package size={12} aria-hidden="true" />
                              {t.rich('warehouses.counts.stockItems', {
                                count: formatting.formatCount(warehouse._summary.stockItems),
                                bdi: (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
                              })}
                            </span>
                            <span className="flex items-center gap-1">
                              <Users size={12} aria-hidden="true" />
                              {t.rich('warehouses.counts.assignedUsers', {
                                count: formatting.formatCount(warehouse._summary.assignedUsers),
                                bdi: (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      render={
                        <Link
                          href={`/c/${tenantSlug}/settings/warehouses/${warehouse.id}/stock`}
                        />
                      }
                      title={t('warehouses.actions.manageStock')}
                      aria-label={t('warehouses.actions.manageStock')}
                      className={cn(hierarchyStyles.rowActionButton, 'p-2 xl:min-h-0 xl:min-w-0')}
                    >
                      <Package size={18} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      onClick={() => openEditModal(warehouse)}
                      title={t('warehouses.actions.edit')}
                      aria-label={t('warehouses.actions.edit')}
                      className={cn(hierarchyStyles.rowActionButton, 'p-2 xl:min-h-0 xl:min-w-0')}
                    >
                      <Edit2 size={18} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      onClick={() => handleToggleActive(warehouse)}
                      title={warehouse.isActive ? t('warehouses.actions.deactivate') : t('warehouses.actions.activate')}
                      aria-label={warehouse.isActive ? t('warehouses.actions.deactivate') : t('warehouses.actions.activate')}
                      className={cn(
                        hierarchyStyles.rowActionButton,
                        'p-2 xl:min-h-0 xl:min-w-0',
                        warehouse.isActive
                          ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                          : 'text-pp-success hover:bg-pp-success-soft',
                      )}
                    >
                      {warehouse.isActive ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Create/Edit Dialog */}
        <Dialog
          open={showModal}
          modal
          dismissible={!submitting}
          closeOnOutsidePress={!submitting}
          onOpenChange={(nextOpen, details) => {
            if (!nextOpen) {
              if (submitting) {
                details.cancel()
                return
              }
              setShowModal(false)
            }
          }}
        >
          <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
          <DialogContent className={hierarchyStyles.dialogContent}>
            <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {editingWarehouse ? t('warehouses.form.editTitle') : t('warehouses.form.createTitle')}
              </DialogTitle>
              <DialogClose
                disabled={submitting}
                aria-label={t('common.closeDialog')}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
              >
                <X className="size-4" aria-hidden="true" />
              </DialogClose>
            </div>

            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
              <Field name="name" invalid={validateForm && !formData.name.trim()} className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('warehouses.fields.name')}{' '}
                  <span className="text-pp-danger" aria-hidden="true">
                    *
                  </span>
                </FieldLabel>
                <Input
                  value={formData.name}
                  required
                  placeholder={t('warehouses.fields.namePlaceholder')}
                  onValueChange={(value) => setFormData({ ...formData, name: value })}
                  className={hierarchyStyles.input}
                />
                {validateForm && !formData.name.trim() && (
                  <FieldError match className={hierarchyStyles.fieldError}>
                    {t('warehouses.validation.nameRequired')}
                  </FieldError>
                )}
              </Field>

              <Field name="code" invalid={validateForm && !formData.code.trim()} className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('warehouses.fields.code')}{' '}
                  <span className="text-pp-danger" aria-hidden="true">
                    *
                  </span>
                </FieldLabel>
                <Input
                  value={formData.code}
                  maxLength={20}
                  dir="ltr"
                  required
                  placeholder={t('warehouses.fields.codePlaceholder')}
                  onValueChange={(value) =>
                    setFormData({ ...formData, code: value.toUpperCase() })
                  }
                  className={cn(hierarchyStyles.input, 'font-mono')}
                />
                <FieldDescription className={hierarchyStyles.fieldDescription}>
                  {t('warehouses.fields.codeHint')}
                </FieldDescription>
                {validateForm && !formData.code.trim() && (
                  <FieldError match className={hierarchyStyles.fieldError}>
                    {t('warehouses.validation.codeRequired')}
                  </FieldError>
                )}
              </Field>

              <Field name="address" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('warehouses.fields.address')}
                </FieldLabel>
                <Textarea
                  value={formData.address}
                  rows={2}
                  placeholder={t('warehouses.fields.addressPlaceholder')}
                  onValueChange={(value) => setFormData({ ...formData, address: value })}
                  className={cn(hierarchyStyles.input, 'resize-y')}
                />
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field name="phone" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('warehouses.fields.phone')}
                  </FieldLabel>
                  <Input
                    type="tel"
                    value={formData.phone}
                    dir="ltr"
                    placeholder={t('warehouses.fields.optional')}
                    onValueChange={(value) => setFormData({ ...formData, phone: value })}
                    className={hierarchyStyles.input}
                  />
                </Field>
                <Field name="email" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('warehouses.fields.email')}
                  </FieldLabel>
                  <Input
                    type="email"
                    value={formData.email}
                    dir="ltr"
                    placeholder={t('warehouses.fields.optional')}
                    onValueChange={(value) => setFormData({ ...formData, email: value })}
                    className={hierarchyStyles.input}
                  />
                </Field>
              </div>

              <label className="flex min-h-[44px] items-center gap-2 text-pp-fg xl:min-h-0">
                <Checkbox
                  checked={formData.isDefault}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, isDefault: checked === true })
                  }
                  className={hierarchyStyles.checkbox}
                >
                  <CheckboxIndicator>
                    <Check className="size-3.5" aria-hidden="true" />
                  </CheckboxIndicator>
                </Checkbox>
                <span className="text-pp-sm">{t('warehouses.fields.setDefault')}</span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
                <DialogClose
                  disabled={submitting}
                  render={
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      disabled={submitting}
                      className={cn(hierarchyStyles.secondaryButton, 'xl:min-h-0')}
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
                  className={cn(hierarchyStyles.primaryButton, 'xl:min-h-0')}
                >
                  {submitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {submitting
                      ? editingWarehouse
                        ? t('common.updating')
                        : t('common.creating')
                      : editingWarehouse
                        ? t('warehouses.actions.update')
                        : t('common.create')}
                  </span>
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={showDeleteConfirm}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setShowDeleteConfirm(false)
              setDeletingId(null)
            }
          }}
        >
          <AlertDialogBackdrop className={hierarchyStyles.dialogBackdrop} />
          <AlertDialogContent
            initialFocus="auto"
            className={cn(hierarchyStyles.dialogContent, 'max-w-[440px]')}
          >
            <AlertDialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {t('warehouses.deleteDialog.title')}
            </AlertDialogTitle>
            <AlertDialogDescription className="m-0 text-start text-pp-sm text-pp-fg-soft">
              {warehouseToDelete
                ? t('warehouses.deleteDialog.message', { name: warehouseToDelete.name })
                : ''}
            </AlertDialogDescription>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <AlertDialogClose
                render={
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    className={cn(hierarchyStyles.secondaryButton, 'xl:min-h-0')}
                  />
                }
              >
                {t('common.cancel')}
              </AlertDialogClose>
              <Button
                type="button"
                data-variant="danger"
                pendingAnnouncement=""
                onClick={() => {
                  void handleDelete()
                }}
                className={cn(hierarchyStyles.dangerButton, 'xl:min-h-0')}
              >
                {t('warehouses.actions.delete')}
              </Button>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </ListPageLayout>
  )
}
