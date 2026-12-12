'use client'

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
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
  Car,
  Check,
  ChevronDown,
  Edit2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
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
import { Textarea } from '@ui-sdk/react/textarea'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { bodyTypeDisplayNames } from '@/lib/data/default-vehicle-types'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'
import { cn } from '@/lib/utils'

interface VehicleType {
  id: string
  name: string
  bodyType: string
  description: string | null
  wheelCount: number
  isSystemDefault: boolean
  isActive: boolean
  diagramViews: Array<{
    id: string
    viewName: string
    imageUrl: string | null
    imageWidth: number | null
    imageHeight: number | null
  }>
}

export default function VehicleTypesPage() {
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [vehicleTypes, setVehicleTypes] = useState<VehicleType[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [editingType, setEditingType] = useState<VehicleType | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    bodyType: 'sedan',
    description: '',
    wheelCount: 4,
  })
  const [submitting, setSubmitting] = useState(false)

  // Diagram management state
  const [diagramModalType, setDiagramModalType] = useState<VehicleType | null>(null)
  const [uploadingDiagram, setUploadingDiagram] = useState(false)
  const [deletingDiagram, setDeletingDiagram] = useState(false)

  // Confirm modal states
  const [showDeleteDiagramConfirm, setShowDeleteDiagramConfirm] = useState(false)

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

  /**
   * The label of a body type is a display label: the value that goes to the
   * server stays the value of the enumeration.
   */
  function bodyTypeLabel(value: string): string {
    switch (value) {
      case 'motorcycle':
        return t('vehicleTypes.bodyTypes.motorcycle')
      case 'scooter':
        return t('vehicleTypes.bodyTypes.scooter')
      case 'three_wheeler':
        return t('vehicleTypes.bodyTypes.three_wheeler')
      case 'sedan':
        return t('vehicleTypes.bodyTypes.sedan')
      case 'hatchback':
        return t('vehicleTypes.bodyTypes.hatchback')
      case 'suv':
        return t('vehicleTypes.bodyTypes.suv')
      case 'pickup':
        return t('vehicleTypes.bodyTypes.pickup')
      case 'van':
        return t('vehicleTypes.bodyTypes.van')
      case 'coupe':
        return t('vehicleTypes.bodyTypes.coupe')
      case 'wagon':
        return t('vehicleTypes.bodyTypes.wagon')
      case 'convertible':
        return t('vehicleTypes.bodyTypes.convertible')
      case 'mini_truck':
        return t('vehicleTypes.bodyTypes.mini_truck')
      case 'lorry':
        return t('vehicleTypes.bodyTypes.lorry')
      case 'bus':
        return t('vehicleTypes.bodyTypes.bus')
      case 'other':
        return t('vehicleTypes.bodyTypes.other')
      default:
        return value
    }
  }

  const bodyTypeItems = Object.keys(bodyTypeDisplayNames).map((value) => ({
    value,
    label: bodyTypeLabel(value),
  }))

  const fetchVehicleTypes = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (showInactive) params.set('includeInactive', 'true')
      const res = await fetch(`/api/vehicle-types?${params}`)
      if (res.ok) {
        const data = await res.json()
        setVehicleTypes(data)
      } else {
        toast.error(await readFailure(res))
      }
    } catch (err) {
      console.error('Error fetching vehicle types:', err)
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [showInactive, readFailure, describeNetwork])

  // Real-time updates via WebSocket
  useRealtimeData(fetchVehicleTypes, { entityType: 'vehicle-type', refreshOnMount: false })

  useEffect(() => {
    fetchVehicleTypes()
  }, [fetchVehicleTypes])

  async function handleCreate(event?: FormEvent) {
    event?.preventDefault()
    if (!formData.name.trim()) {
      toast.error(t('vehicleTypes.validation.nameRequired'))
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/vehicle-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        toast.success(t('vehicleTypes.toasts.created'))
        setShowCreateModal(false)
        setFormData({ name: '', bodyType: 'sedan', description: '', wheelCount: 4 })
        fetchVehicleTypes()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdate(event?: FormEvent) {
    event?.preventDefault()
    if (!editingType) return
    if (!formData.name.trim()) {
      toast.error(t('vehicleTypes.validation.nameRequired'))
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/vehicle-types/${editingType.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        toast.success(t('vehicleTypes.toasts.updated'))
        setEditingType(null)
        fetchVehicleTypes()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(type: VehicleType) {
    try {
      const res = await fetch(`/api/vehicle-types/${type.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !type.isActive }),
      })

      if (res.ok) {
        toast.success(
          type.isActive ? t('vehicleTypes.toasts.deactivated') : t('vehicleTypes.toasts.activated'),
        )
        fetchVehicleTypes()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    }
  }

  function openEditModal(type: VehicleType) {
    setFormData({
      name: type.name,
      bodyType: type.bodyType,
      description: type.description || '',
      wheelCount: type.wheelCount,
    })
    setEditingType(type)
  }

  async function handleDiagramUpload(e: ChangeEvent<HTMLInputElement>) {
    if (!diagramModalType || !e.target.files?.length) return

    const file = e.target.files[0]

    // Validate file type
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      toast.error(t('vehicleTypes.diagram.invalidType'))
      e.target.value = ''
      return
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast.error(t('vehicleTypes.diagram.fileTooLarge'))
      e.target.value = ''
      return
    }

    setUploadingDiagram(true)

    try {
      // Get image dimensions
      const img = document.createElement('img')
      const imageUrl = URL.createObjectURL(file)

      await new Promise<void>((resolve) => {
        img.onload = () => resolve()
        img.src = imageUrl
      })

      const formData = new FormData()
      formData.append('file', file)
      formData.append('width', img.naturalWidth.toString())
      formData.append('height', img.naturalHeight.toString())

      URL.revokeObjectURL(imageUrl)

      const res = await fetch(`/api/vehicle-types/${diagramModalType.id}/diagram`, {
        method: 'POST',
        body: formData,
      })

      if (res.ok) {
        toast.success(t('vehicleTypes.toasts.diagramUploaded'))
        fetchVehicleTypes()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setUploadingDiagram(false)
      e.target.value = ''
    }
  }

  function handleDeleteDiagram() {
    if (!diagramModalType) return
    setShowDeleteDiagramConfirm(true)
  }

  async function performDeleteDiagram() {
    if (!diagramModalType) return

    setShowDeleteDiagramConfirm(false)
    setDeletingDiagram(true)

    try {
      const res = await fetch(`/api/vehicle-types/${diagramModalType.id}/diagram`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success(t('vehicleTypes.toasts.diagramDeleted'))
        fetchVehicleTypes()
      } else {
        toast.error(await readFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setDeletingDiagram(false)
    }
  }

  // Check if a vehicle type has a diagram
  function hasDiagram(type: VehicleType): boolean {
    return type.diagramViews.some(v => v.imageUrl != null)
  }

  // Get the diagram image URL for a vehicle type
  function getDiagramUrl(type: VehicleType): string | null {
    const view = type.diagramViews.find(v => v.imageUrl != null)
    return view?.imageUrl || null
  }

  const systemTypes = vehicleTypes.filter(type => type.isSystemDefault)
  const customTypes = vehicleTypes.filter(type => !type.isSystemDefault)

  return (
    <ListPageLayout
      module={t('nav.settings')}
      moduleHref="/settings"
      title={t('vehicleTypes.title')}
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
            onClick={() => {
              setFormData({ name: '', bodyType: 'sedan', description: '', wheelCount: 4 })
              setShowCreateModal(true)
            }}
            className={hierarchyStyles.primaryButton}
          >
            <Plus size={16} aria-hidden="true" />
            {t('vehicleTypes.actions.add')}
          </Button>
        </div>
      }
      onRefresh={fetchVehicleTypes}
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
        ) : (
          <>
            {systemTypes.length === 0 && customTypes.length === 0 && (
              <div className="mb-6 rounded-[var(--pp-radius-lg)] border border-pp-warning/30 bg-pp-warning-soft p-6">
                <p className="text-pp-sm text-pp-warning">{t('vehicleTypes.empty.hint')}</p>
              </div>
            )}

            {/* System Default Types */}
            {systemTypes.length > 0 && (
              <div className="mb-8">
                <h2 className="mb-4 text-pp-lg font-semibold text-pp-fg">
                  {t('vehicleTypes.sections.systemDefaults')}
                </h2>
                <div className="grid gap-3">
                  {systemTypes.map((type) => (
                    <div
                      key={type.id}
                      className={cn(
                        'flex flex-col justify-between gap-3 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-4 sm:flex-row sm:items-center sm:gap-4',
                        !type.isActive && 'opacity-50',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-4">
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] bg-pp-surface-2">
                          <Car size={24} className="text-pp-fg-muted" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-pp-fg">{type.name}</span>
                            <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 text-pp-xs text-pp-fg-soft">
                              {bodyTypeLabel(type.bodyType)}
                            </span>
                            <span className="text-pp-xs text-pp-fg-muted">
                              {t.rich('vehicleTypes.counts.wheels', {
                                count: String(type.wheelCount),
                                bdi: (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
                              })}
                            </span>
                            {type.wheelCount >= 3 && (
                              hasDiagram(type) ? (
                                <span className="rounded-[var(--pp-radius-sm)] bg-pp-success-soft px-2 py-0.5 text-pp-xs text-pp-success">
                                  {t('vehicleTypes.badges.diagram')}
                                </span>
                              ) : (
                                <span className="rounded-[var(--pp-radius-sm)] bg-pp-warning-soft px-2 py-0.5 text-pp-xs text-pp-warning">
                                  {t('vehicleTypes.badges.noDiagram')}
                                </span>
                              )
                            )}
                            {type.wheelCount < 3 && (
                              <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 text-pp-xs text-pp-fg-muted">
                                {t('vehicleTypes.badges.checklistOnly')}
                              </span>
                            )}
                          </div>
                          <p className="text-pp-sm text-pp-fg-muted">
                            {type.description ||
                              t('vehicleTypes.defaultDescription', { name: type.name.toLowerCase() })}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                        {/* Diagram button - only for 3+ wheel vehicles */}
                        {type.wheelCount >= 3 && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            onClick={() => setDiagramModalType(type)}
                            title={t('vehicleTypes.actions.manageDiagram')}
                            aria-label={t('vehicleTypes.actions.manageDiagram')}
                            className={cn(
                              hierarchyStyles.rowActionButton,
                              'p-2 xl:min-h-0 xl:min-w-0',
                            )}
                          >
                            <ImageIcon size={18} aria-hidden="true" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          onClick={() => handleToggleActive(type)}
                          title={type.isActive ? t('vehicleTypes.actions.deactivate') : t('vehicleTypes.actions.activate')}
                          aria-label={type.isActive ? t('vehicleTypes.actions.deactivate') : t('vehicleTypes.actions.activate')}
                          className={cn(
                            hierarchyStyles.rowActionButton,
                            'p-2 xl:min-h-0 xl:min-w-0',
                            type.isActive
                              ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                              : 'text-pp-success hover:bg-pp-success-soft',
                          )}
                        >
                          {type.isActive ? (
                            <EyeOff size={18} aria-hidden="true" />
                          ) : (
                            <Eye size={18} aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Custom Types */}
            <div>
              <h2 className="mb-4 text-pp-lg font-semibold text-pp-fg">
                {t('vehicleTypes.sections.customTypes')}
              </h2>
              {customTypes.length === 0 ? (
                <div className="rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface-2 p-8 text-center">
                  <Car size={32} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
                  <p className="text-pp-fg-muted">{t('vehicleTypes.empty.customTitle')}</p>
                  <p className="mt-1 text-pp-sm text-pp-fg-muted">
                    {t('vehicleTypes.empty.customDescription')}
                  </p>
                </div>
              ) : (
                <div className="grid gap-3">
                  {customTypes.map((type) => (
                    <div
                      key={type.id}
                      className={cn(
                        'flex flex-col justify-between gap-3 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-4 sm:flex-row sm:items-center sm:gap-4',
                        !type.isActive && 'opacity-50',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-4">
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] bg-pp-accent-soft">
                          <Car size={24} className="text-pp-accent" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-pp-fg">{type.name}</span>
                            <span className="rounded-[var(--pp-radius-sm)] bg-pp-accent-soft px-2 py-0.5 text-pp-xs text-pp-accent-soft-fg">
                              {t('vehicleTypes.badges.custom')}
                            </span>
                            <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 text-pp-xs text-pp-fg-soft">
                              {bodyTypeLabel(type.bodyType)}
                            </span>
                            <span className="text-pp-xs text-pp-fg-muted">
                              {t.rich('vehicleTypes.counts.wheels', {
                                count: String(type.wheelCount),
                                bdi: (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
                              })}
                            </span>
                            {type.wheelCount >= 3 && (
                              hasDiagram(type) ? (
                                <span className="rounded-[var(--pp-radius-sm)] bg-pp-success-soft px-2 py-0.5 text-pp-xs text-pp-success">
                                  {t('vehicleTypes.badges.diagram')}
                                </span>
                              ) : (
                                <span className="rounded-[var(--pp-radius-sm)] bg-pp-warning-soft px-2 py-0.5 text-pp-xs text-pp-warning">
                                  {t('vehicleTypes.badges.noDiagram')}
                                </span>
                              )
                            )}
                            {type.wheelCount < 3 && (
                              <span className="rounded-[var(--pp-radius-sm)] bg-pp-surface-2 px-2 py-0.5 text-pp-xs text-pp-fg-muted">
                                {t('vehicleTypes.badges.checklistOnly')}
                              </span>
                            )}
                          </div>
                          {type.description && (
                            <p className="text-pp-sm text-pp-fg-muted">{type.description}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                        {/* Diagram button - only for 3+ wheel vehicles */}
                        {type.wheelCount >= 3 && (
                          <Button
                            type="button"
                            data-variant="secondary"
                            pendingAnnouncement=""
                            onClick={() => setDiagramModalType(type)}
                            title={t('vehicleTypes.actions.manageDiagram')}
                            aria-label={t('vehicleTypes.actions.manageDiagram')}
                            className={cn(
                              hierarchyStyles.rowActionButton,
                              'p-2 xl:min-h-0 xl:min-w-0',
                            )}
                          >
                            <ImageIcon size={18} aria-hidden="true" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          onClick={() => openEditModal(type)}
                          title={t('vehicleTypes.actions.edit')}
                          aria-label={t('vehicleTypes.actions.edit')}
                          className={cn(
                            hierarchyStyles.rowActionButton,
                            'p-2 xl:min-h-0 xl:min-w-0',
                          )}
                        >
                          <Edit2 size={18} aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          onClick={() => handleToggleActive(type)}
                          title={type.isActive ? t('vehicleTypes.actions.deactivate') : t('vehicleTypes.actions.activate')}
                          aria-label={type.isActive ? t('vehicleTypes.actions.deactivate') : t('vehicleTypes.actions.activate')}
                          className={cn(
                            hierarchyStyles.rowActionButton,
                            'p-2 xl:min-h-0 xl:min-w-0',
                            type.isActive
                              ? 'text-pp-fg-muted hover:bg-pp-surface-2'
                              : 'text-pp-success hover:bg-pp-success-soft',
                          )}
                        >
                          {type.isActive ? (
                            <EyeOff size={18} aria-hidden="true" />
                          ) : (
                            <Eye size={18} aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* Create/Edit Dialog */}
        <Dialog
          open={showCreateModal || !!editingType}
          modal
          dismissible={!submitting}
          closeOnOutsidePress={!submitting}
          onOpenChange={(nextOpen, details) => {
            if (!nextOpen) {
              if (submitting) {
                details.cancel()
                return
              }
              setShowCreateModal(false)
              setEditingType(null)
            }
          }}
        >
          <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
          <DialogContent className={hierarchyStyles.dialogContent}>
            <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {editingType ? t('vehicleTypes.form.editTitle') : t('vehicleTypes.form.createTitle')}
              </DialogTitle>
              <DialogClose
                disabled={submitting}
                aria-label={t('common.closeDialog')}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
              >
                <X className="size-4" aria-hidden="true" />
              </DialogClose>
            </div>

            <form
              onSubmit={editingType ? handleUpdate : handleCreate}
              noValidate
              className="flex flex-col gap-4"
            >
              <Field name="name" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('vehicleTypes.fields.name')}
                </FieldLabel>
                <Input
                  value={formData.name}
                  required
                  placeholder={t('vehicleTypes.fields.namePlaceholder')}
                  onValueChange={(value) => setFormData({ ...formData, name: value })}
                  className={hierarchyStyles.input}
                />
              </Field>

              <Field name="bodyType" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('vehicleTypes.fields.bodyType')}
                </FieldLabel>
                <Select
                  items={bodyTypeItems}
                  value={formData.bodyType}
                  disabled={!!editingType}
                  onValueChange={(nextValue) => {
                    if (nextValue) setFormData({ ...formData, bodyType: nextValue })
                  }}
                >
                  <SelectTrigger
                    disabled={!!editingType}
                    className={hierarchyStyles.selectTrigger}
                  >
                    <SelectValue placeholder={t('vehicleTypes.fields.bodyType')} />
                    <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={hierarchyStyles.selectContent}>
                    {bodyTypeItems.map((item) => (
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

              <Field name="wheelCount" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('vehicleTypes.fields.wheelCount')}
                </FieldLabel>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  value={String(formData.wheelCount)}
                  onValueChange={(value) =>
                    setFormData({ ...formData, wheelCount: parseInt(value) || 4 })
                  }
                  className={cn(hierarchyStyles.input, 'w-24')}
                />
              </Field>

              <Field name="description" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('vehicleTypes.fields.description')}
                </FieldLabel>
                <Textarea
                  value={formData.description}
                  rows={2}
                  placeholder={t('vehicleTypes.fields.descriptionPlaceholder')}
                  onValueChange={(value) => setFormData({ ...formData, description: value })}
                  className={cn(hierarchyStyles.input, 'resize-y')}
                />
              </Field>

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
                      ? editingType
                        ? t('common.updating')
                        : t('common.creating')
                      : editingType
                        ? t('vehicleTypes.actions.update')
                        : t('common.create')}
                  </span>
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* Diagram Management Dialog */}
        <Dialog
          open={!!diagramModalType}
          modal
          dismissible={!deletingDiagram}
          closeOnOutsidePress={!deletingDiagram}
          onOpenChange={(nextOpen, details) => {
            if (!nextOpen) {
              if (deletingDiagram) {
                details.cancel()
                return
              }
              setDiagramModalType(null)
            }
          }}
        >
          <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
          <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[580px]')}>
            <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {diagramModalType
                  ? t('vehicleTypes.diagram.title', { name: diagramModalType.name })
                  : t('vehicleTypes.actions.manageDiagram')}
              </DialogTitle>
              <DialogClose
                disabled={deletingDiagram}
                aria-label={t('common.closeDialog')}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
              >
                <X className="size-4" aria-hidden="true" />
              </DialogClose>
            </div>

            {diagramModalType &&
              (hasDiagram(diagramModalType) ? (
                // Show existing diagram
                <div className="space-y-4">
                  <div className="rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2 p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getDiagramUrl(diagramModalType) || ''}
                      alt={t('vehicleTypes.diagram.imageAlt', { name: diagramModalType.name })}
                      className="mx-auto max-h-[300px] max-w-full object-contain"
                    />
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <label className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-accent px-4 py-2 text-pp-sm font-medium text-pp-accent transition-colors hover:bg-pp-accent-soft xl:min-h-0">
                      <Upload size={18} aria-hidden="true" />
                      {t('vehicleTypes.diagram.replaceImage')}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        onChange={handleDiagramUpload}
                        disabled={uploadingDiagram}
                        className="hidden"
                      />
                    </label>
                    <Button
                      type="button"
                      data-variant="danger"
                      pendingAnnouncement=""
                      onClick={handleDeleteDiagram}
                      disabled={deletingDiagram}
                      aria-busy={deletingDiagram || undefined}
                      className={hierarchyStyles.dangerButton}
                    >
                      {deletingDiagram ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 size={18} aria-hidden="true" />
                      )}
                      {t('vehicleTypes.actions.delete')}
                    </Button>
                  </div>
                </div>
              ) : (
                // Upload prompt
                <div className="space-y-4">
                  <div className="rounded-[var(--pp-radius-md)] border-2 border-dashed border-pp-border-strong bg-pp-surface-2 p-8 text-center">
                    <ImageIcon size={48} className="mx-auto mb-4 text-pp-fg-muted" aria-hidden="true" />
                    <p className="mb-2 text-pp-fg-soft">{t('vehicleTypes.diagram.emptyTitle')}</p>
                    <p className="mb-4 text-pp-sm text-pp-fg-muted">
                      {t('vehicleTypes.diagram.emptyDescription')}
                      <br />
                      {t('vehicleTypes.diagram.recommendation')}
                    </p>
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--pp-radius-md)] bg-pp-primary px-4 py-2 text-pp-sm font-medium text-pp-primary-fg transition-colors hover:bg-pp-primary-hover xl:min-h-0">
                      {uploadingDiagram ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload size={18} aria-hidden="true" />
                      )}
                      {t('vehicleTypes.diagram.uploadImage')}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        onChange={handleDiagramUpload}
                        disabled={uploadingDiagram}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ))}
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={showDeleteDiagramConfirm}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setShowDeleteDiagramConfirm(false)
          }}
        >
          <AlertDialogBackdrop className={hierarchyStyles.dialogBackdrop} />
          <AlertDialogContent
            initialFocus="auto"
            className={cn(hierarchyStyles.dialogContent, 'max-w-[440px]')}
          >
            <AlertDialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {t('vehicleTypes.diagram.deleteTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="m-0 text-start text-pp-sm text-pp-fg-soft">
              {t('vehicleTypes.diagram.deleteMessage')}
            </AlertDialogDescription>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              <AlertDialogClose
                render={
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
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
                onClick={() => {
                  void performDeleteDiagram()
                }}
                className={hierarchyStyles.dangerButton}
              >
                {t('vehicleTypes.actions.delete')}
              </Button>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </ListPageLayout>
  )
}
