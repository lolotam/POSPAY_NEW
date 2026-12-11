'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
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
import { Car, Check, ChevronDown, Clock, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { ConfirmDialog } from '@/components/ui/dialog'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Pagination } from '@/components/ui/pagination'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'
import { cn } from '@/lib/utils'

interface ServiceType {
  id: string
  name: string
}

interface VehicleMake {
  id: string
  name: string
}

interface VehicleModel {
  id: string
  name: string
  makeId: string
}

interface LaborGuide {
  id: string
  tenantId: string
  serviceTypeId: string
  makeId: string | null
  modelId: string | null
  yearFrom: number | null
  yearTo: number | null
  hours: string
  serviceType: { id: string; name: string } | null
  make: { id: string; name: string } | null
  model: { id: string; name: string } | null
}

const emptyFormData = {
  serviceTypeId: '',
  makeId: '',
  modelId: '',
  yearFrom: '',
  yearTo: '',
  hours: '',
}

/**
 * The value of the option that means "every one of them". The screen keeps an
 * empty string in its state and sends it as `null`, so the option of the list
 * carries an id of its own.
 */
const ALL_OPTION = '__all__'

/**
 * The failure of a save. The descriptor is kept instead of the sentence, so a
 * language switch renders the same outcome in the new language.
 */
type FormFailure =
  | { kind: 'network' }
  | { kind: 'outcome'; descriptor: ErrorDescriptor | null; status: number }

export default function LaborGuidesPage() {
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  // Reference data
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [models, setModels] = useState<VehicleModel[]>([])
  const [filteredModels, setFilteredModels] = useState<VehicleModel[]>([])

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingGuide, setEditingGuide] = useState<LaborGuide | null>(null)
  const [formData, setFormData] = useState(emptyFormData)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [formFailure, setFormFailure] = useState<FormFailure | null>(null)

  // Delete confirm modal
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({
    open: false,
    id: null,
    name: '',
  })

  // Filter state
  const [filterServiceTypeId, setFilterServiceTypeId] = useState('')
  const [filterMakeId, setFilterMakeId] = useState('')

  // Paginated labor guides
  const {
    data: laborGuides,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    setAdditionalParams,
    refresh,
  } = usePaginatedData<LaborGuide>({
    endpoint: '/api/labor-guides',
    entityType: 'labor-guide',
    storageKey: 'labor-guides-page-size',
  })

  /**
   * The sentence of a failed request. The routes of this screen keep their
   * legacy bodies, so the adapter reads the outcome of the body and the page
   * never shows the English sentence of the server.
   */
  const messageFor = useCallback(
    (body: unknown, status: number): string => {
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(status)
    },
    [describe, describeStatus],
  )

  // Fetch reference data
  const fetchServiceTypes = useCallback(async () => {
    try {
      const res = await fetch('/api/service-types?all=true')
      if (res.ok) {
        const data = await res.json()
        setServiceTypes(data)
      }
    } catch (error) {
      console.error('Error fetching service types:', error)
    }
  }, [])

  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes')
      if (res.ok) {
        const data = await res.json()
        setMakes(data)
      }
    } catch (error) {
      console.error('Error fetching vehicle makes:', error)
    }
  }, [])

  const fetchModels = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-models')
      if (res.ok) {
        const data = await res.json()
        setModels(data)
      }
    } catch (error) {
      console.error('Error fetching vehicle models:', error)
    }
  }, [])

  useEffect(() => {
    fetchServiceTypes()
    fetchMakes()
    fetchModels()
  }, [fetchServiceTypes, fetchMakes, fetchModels])

  // Filter models when make changes in form
  useEffect(() => {
    if (formData.makeId) {
      setFilteredModels(models.filter(m => m.makeId === formData.makeId))
    } else {
      setFilteredModels([])
    }
  }, [formData.makeId, models])

  // Apply filters
  useEffect(() => {
    const params: Record<string, string> = {}
    if (filterServiceTypeId) params.serviceTypeId = filterServiceTypeId
    if (filterMakeId) params.makeId = filterMakeId
    setAdditionalParams(params)
  }, [filterServiceTypeId, filterMakeId, setAdditionalParams])

  const filterServiceTypeItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('laborGuides.filters.allServiceTypes') },
      ...serviceTypes.map((serviceType) => ({ value: serviceType.id, label: serviceType.name })),
    ],
    [serviceTypes, t],
  )

  const filterMakeItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('laborGuides.filters.allMakes') },
      ...makes.map((make) => ({ value: make.id, label: make.name })),
    ],
    [makes, t],
  )

  const serviceTypeItems = useMemo(
    () => serviceTypes.map((serviceType) => ({ value: serviceType.id, label: serviceType.name })),
    [serviceTypes],
  )

  const makeItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('laborGuides.filters.allMakes') },
      ...makes.map((make) => ({ value: make.id, label: make.name })),
    ],
    [makes, t],
  )

  const modelItems = useMemo(
    () => [
      { value: ALL_OPTION, label: t('laborGuides.filters.allModels') },
      ...filteredModels.map((model) => ({ value: model.id, label: model.name })),
    ],
    [filteredModels, t],
  )

  function handleAdd() {
    setEditingGuide(null)
    setFormData(emptyFormData)
    setFormError('')
    setFormFailure(null)
    setShowFormModal(true)
  }

  function handleEdit(guide: LaborGuide) {
    setEditingGuide(guide)
    setFormData({
      serviceTypeId: guide.serviceTypeId,
      makeId: guide.makeId || '',
      modelId: guide.modelId || '',
      yearFrom: guide.yearFrom ? String(guide.yearFrom) : '',
      yearTo: guide.yearTo ? String(guide.yearTo) : '',
      hours: guide.hours,
    })
    setFormError('')
    setFormFailure(null)
    setShowFormModal(true)
  }

  function closeFormModal() {
    setShowFormModal(false)
    setEditingGuide(null)
    setFormData(emptyFormData)
    setFormError('')
    setFormFailure(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setFormError('')
    setFormFailure(null)

    if (!formData.serviceTypeId) {
      setFormError(t('laborGuides.validation.serviceTypeRequired'))
      return
    }
    if (!formData.hours || parseFloat(formData.hours) <= 0) {
      setFormError(t('laborGuides.validation.hoursInvalid'))
      return
    }
    if (formData.yearFrom && formData.yearTo && parseInt(formData.yearFrom) > parseInt(formData.yearTo)) {
      setFormError(t('laborGuides.validation.yearRangeInvalid'))
      return
    }

    setSaving(true)

    try {
      const url = editingGuide ? `/api/labor-guides/${editingGuide.id}` : '/api/labor-guides'
      const method = editingGuide ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceTypeId: formData.serviceTypeId,
          makeId: formData.makeId || null,
          modelId: formData.modelId || null,
          yearFrom: formData.yearFrom || null,
          yearTo: formData.yearTo || null,
          hours: parseFloat(formData.hours),
        }),
      })

      if (res.ok) {
        toast.success(editingGuide ? t('laborGuides.toasts.updated') : t('laborGuides.toasts.created'))
        closeFormModal()
        refresh()
      } else {
        const body = await res.json().catch(() => null)
        setFormFailure({
          kind: 'outcome',
          descriptor: resolveErrorDescriptor(body),
          status: res.status,
        })
      }
    } catch {
      setFormFailure({ kind: 'network' })
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/labor-guides/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('laborGuides.toasts.deleted'))
        refresh()
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (error) {
      console.error('Error deleting labor guide:', error)
      toast.error(describeNetwork())
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function getGuideDescription(guide: LaborGuide): string {
    const parts: string[] = []
    if (guide.serviceType) parts.push(guide.serviceType.name)
    if (guide.make) parts.push(guide.make.name)
    if (guide.model) parts.push(guide.model.name)
    if (guide.yearFrom || guide.yearTo) {
      parts.push(`(${guide.yearFrom || '...'}-${guide.yearTo || '...'})`)
    }
    return parts.join(' - ')
  }

  function formatYearRange(yearFrom: number | null, yearTo: number | null): React.ReactNode {
    if (yearFrom && yearTo) return <bdi dir="ltr">{`${yearFrom} - ${yearTo}`}</bdi>
    if (yearFrom) return <bdi dir="ltr">{`${yearFrom}+`}</bdi>
    if (yearTo) {
      return t.rich('laborGuides.yearRange.upTo', {
        year: String(yearTo),
        bdi: (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
      })
    }
    return t('laborGuides.yearRange.allYears')
  }

  const failureMessage =
    formFailure === null
      ? null
      : formFailure.kind === 'network'
        ? describeNetwork()
        : formFailure.descriptor
          ? describe(formFailure.descriptor)
          : describeStatus(formFailure.status)

  if (loading && laborGuides.length === 0) {
    return <PageLoading text={t('laborGuides.loading')} />
  }

  return (
    <ListPageLayout
      module={t('nav.settings')}
      moduleHref="/settings"
      title={t('laborGuides.title')}
      actionContent={
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={handleAdd}
          className={hierarchyStyles.primaryButton}
        >
          <Plus size={16} aria-hidden="true" />
          <span>{t('laborGuides.add')}</span>
        </Button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('laborGuides.searchPlaceholder')}
      filterContent={
        <>
          <Select
            items={filterServiceTypeItems}
            value={filterServiceTypeId || ALL_OPTION}
            onValueChange={(nextValue) => {
              setFilterServiceTypeId(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
            }}
          >
            <SelectTrigger
              className={cn(hierarchyStyles.selectTrigger, 'w-full sm:w-[200px]')}
              aria-label={t('laborGuides.columns.serviceType')}
            >
              <SelectValue />
              <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className={hierarchyStyles.selectContent}>
              {filterServiceTypeItems.map((item) => (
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
          <Select
            items={filterMakeItems}
            value={filterMakeId || ALL_OPTION}
            onValueChange={(nextValue) => {
              setFilterMakeId(nextValue === ALL_OPTION ? '' : (nextValue ?? ''))
            }}
          >
            <SelectTrigger
              className={cn(hierarchyStyles.selectTrigger, 'w-full sm:w-[200px]')}
              aria-label={t('laborGuides.columns.vehicleMake')}
            >
              <SelectValue />
              <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className={hierarchyStyles.selectContent}>
              {filterMakeItems.map((item) => (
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
          {(filterServiceTypeId || filterMakeId) && (
            <Button
              type="button"
              data-variant="ghost"
              pendingAnnouncement=""
              onClick={() => { setFilterServiceTypeId(''); setFilterMakeId('') }}
              aria-label={t('laborGuides.filters.clear')}
              className="inline-flex min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 items-center justify-center rounded-[var(--pp-radius-md)] px-2 py-1.5 text-xs text-pp-fg-muted transition-colors hover:bg-pp-danger-soft hover:text-pp-danger"
            >
              <X size={14} aria-hidden="true" />
            </Button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border m-4 flex flex-col overflow-hidden">
        <div
          role="region"
          aria-label={t('laborGuides.tableCaption')}
          tabIndex={0}
          className={hierarchyStyles.tableContainer}
        >
        <table className="w-full min-w-[720px] text-[12px] sm:text-pp-sm">
          <caption className="sr-only">{t('laborGuides.tableCaption')}</caption>
          <thead className="table-sticky-header bg-pp-surface-2 border-b border-pp-border">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('laborGuides.columns.serviceType')}
              </th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('laborGuides.columns.vehicleMake')}
              </th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('laborGuides.columns.model')}
              </th>
              <th scope="col" className="px-4 py-3 text-start text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('laborGuides.columns.yearRange')}
              </th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('laborGuides.columns.hours')}
              </th>
              <th scope="col" className="px-4 py-3 text-end text-[11px] sm:text-pp-sm font-medium text-pp-fg-muted uppercase whitespace-nowrap">
                {t('common.actions')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {laborGuides.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <Clock size={32} className="text-pp-fg-muted" aria-hidden="true" />
                    <p>{t('laborGuides.emptyTitle')}</p>
                    <p className="text-sm">{t('laborGuides.emptyDescription')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              laborGuides.map((guide) => (
                <tr key={guide.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Clock size={16} className="text-pp-accent flex-shrink-0" aria-hidden="true" />
                      <span className="font-medium text-pp-fg">
                        {guide.serviceType?.name || t('laborGuides.unknownServiceType')}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                    {guide.make ? (
                      <div className="flex items-center gap-1.5">
                        <Car size={14} className="text-pp-fg-muted" aria-hidden="true" />
                        {guide.make.name}
                      </div>
                    ) : (
                      <span className="text-pp-fg-muted">{t('laborGuides.filters.allMakes')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                    {guide.model?.name || (
                      <span className="text-pp-fg-muted">{t('laborGuides.filters.allModels')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-fg-soft whitespace-nowrap">
                    {formatYearRange(guide.yearFrom, guide.yearTo)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-pp-info-soft text-pp-info rounded-full text-sm font-medium">
                      <Clock size={12} aria-hidden="true" />
                      <bdi dir="ltr">{parseFloat(guide.hours).toFixed(2)}</bdi>
                      <span>{t('laborGuides.hoursUnit')}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        data-variant="secondary"
                        pendingAnnouncement=""
                        onClick={() => handleEdit(guide)}
                        aria-label={t('laborGuides.actions.editFor', {
                          name: guide.serviceType?.name || t('laborGuides.unknownServiceType'),
                        })}
                        className={cn(hierarchyStyles.rowActionButton, 'px-2 p-1.5')}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        data-variant="secondary"
                        pendingAnnouncement=""
                        onClick={() =>
                          setDeleteConfirm({
                            open: true,
                            id: guide.id,
                            name: getGuideDescription(guide),
                          })
                        }
                        aria-label={t('laborGuides.actions.deleteFor', {
                          name: guide.serviceType?.name || t('laborGuides.unknownServiceType'),
                        })}
                        className={cn(hierarchyStyles.rowDangerButton, 'px-2 p-1.5')}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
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

      {/* Add/Edit Labor Guide Modal */}
      <Modal
        isOpen={showFormModal}
        onClose={closeFormModal}
        title={editingGuide ? t('laborGuides.form.editTitle') : t('laborGuides.form.newTitle')}
        size="xl"
        footer={
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={closeFormModal}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="labor-guide-form"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={saving}
              aria-busy={saving || undefined}
              className={hierarchyStyles.primaryButton}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              <span>
                {saving
                  ? t('common.saving')
                  : editingGuide
                    ? t('laborGuides.form.update')
                    : t('laborGuides.form.create')}
              </span>
            </Button>
          </ModalFooter>
        }
      >
        <form id="labor-guide-form" onSubmit={handleSubmit} className="space-y-6">
          {(formError || failureMessage) && (
            <div role="alert" className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {formError || failureMessage}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Service Type */}
            <div className="md:col-span-2">
              <Field name="serviceTypeId" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.serviceType')} <span className="text-pp-danger" aria-hidden="true">*</span>
                </FieldLabel>
                <Select
                  items={serviceTypeItems}
                  value={formData.serviceTypeId || null}
                  onValueChange={(nextValue) => {
                    setFormData({ ...formData, serviceTypeId: nextValue ?? '' })
                  }}
                >
                  <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                    <SelectValue placeholder={t('laborGuides.form.serviceTypePlaceholder')} />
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
              </Field>
            </div>

            {/* Vehicle Make */}
            <div>
              <Field name="makeId" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.vehicleMake')}
                </FieldLabel>
                <Select
                  items={makeItems}
                  value={formData.makeId || ALL_OPTION}
                  onValueChange={(nextValue) => {
                    setFormData({
                      ...formData,
                      makeId: nextValue === ALL_OPTION ? '' : (nextValue ?? ''),
                      modelId: '', // Reset model when make changes
                    })
                  }}
                >
                  <SelectTrigger className={hierarchyStyles.selectTrigger}>
                    <SelectValue />
                    <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={hierarchyStyles.selectContent}>
                    {makeItems.map((item) => (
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
                  {t('laborGuides.form.vehicleMakeHint')}
                </FieldDescription>
              </Field>
            </div>

            {/* Vehicle Model */}
            <div>
              <Field name="modelId" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.vehicleModel')}
                </FieldLabel>
                <Select
                  items={modelItems}
                  value={formData.modelId || ALL_OPTION}
                  onValueChange={(nextValue) => {
                    setFormData({
                      ...formData,
                      modelId: nextValue === ALL_OPTION ? '' : (nextValue ?? ''),
                    })
                  }}
                >
                  <SelectTrigger
                    className={hierarchyStyles.selectTrigger}
                    disabled={!formData.makeId}
                  >
                    <SelectValue />
                    <ChevronDown className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={hierarchyStyles.selectContent}>
                    {modelItems.map((item) => (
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
                  {formData.makeId
                    ? t('laborGuides.form.vehicleModelHintAll')
                    : t('laborGuides.form.vehicleModelHintSelectMake')}
                </FieldDescription>
              </Field>
            </div>

            {/* Year From */}
            <div>
              <Field name="yearFrom" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.yearFrom')}
                </FieldLabel>
                <Input
                  type="number"
                  min="1900"
                  max="2100"
                  dir="ltr"
                  value={formData.yearFrom}
                  onValueChange={(value) => setFormData({ ...formData, yearFrom: value })}
                  className={hierarchyStyles.input}
                  placeholder={t('laborGuides.form.yearFromPlaceholder')}
                />
              </Field>
            </div>

            {/* Year To */}
            <div>
              <Field name="yearTo" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.yearTo')}
                </FieldLabel>
                <Input
                  type="number"
                  min="1900"
                  max="2100"
                  dir="ltr"
                  value={formData.yearTo}
                  onValueChange={(value) => setFormData({ ...formData, yearTo: value })}
                  className={hierarchyStyles.input}
                  placeholder={t('laborGuides.form.yearToPlaceholder')}
                />
              </Field>
            </div>

            {/* Hours */}
            <div className="md:col-span-2">
              <Field name="hours" className={hierarchyStyles.field}>
                <FieldLabel className={hierarchyStyles.fieldLabel}>
                  {t('laborGuides.form.laborHours')} <span className="text-pp-danger" aria-hidden="true">*</span>
                </FieldLabel>
                <Input
                  type="number"
                  step="0.25"
                  min="0.25"
                  dir="ltr"
                  value={formData.hours}
                  onValueChange={(value) => setFormData({ ...formData, hours: value })}
                  className={hierarchyStyles.input}
                  placeholder={t('laborGuides.form.laborHoursPlaceholder')}
                  required
                />
                <FieldDescription className={hierarchyStyles.fieldDescription}>
                  {t('laborGuides.form.laborHoursHint')}
                </FieldDescription>
              </Field>
            </div>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={t('laborGuides.confirmDelete.title')}
        message={t('laborGuides.confirmDelete.message', { name: deleteConfirm.name })}
        confirmText={t('laborGuides.confirmDelete.confirm')}
        variant="danger"
      />
    </ListPageLayout>
  )
}