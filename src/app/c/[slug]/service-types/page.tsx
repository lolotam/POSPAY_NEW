'use client'

import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { compareMoney, mulMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Plus, Pencil, Trash2, FolderPlus, ChevronDown, ChevronRight, Download, Upload } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { usePaginatedData } from '@/hooks'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { Pagination } from '@/components/ui/pagination'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { AlertModal } from '@/components/ui/alert-modal'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ServiceTypeFormModal } from '@/components/modals'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface ServiceTypeGroup {
  id: string
  name: string
  description: string | null
}

interface ServiceType {
  id: string
  name: string
  description: string | null
  defaultHours: string | null
  defaultRate: string | null
  groupId: string | null
  group: ServiceTypeGroup | null
  isActive: boolean
}

export default function ServiceTypesPage() {
  const t = useTranslations('autoService')
  const formatting = useFormatting()
  const { currency } = useCurrency()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [groups, setGroups] = useState<ServiceTypeGroup[]>([])
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(['ungrouped']))

  // Modal states
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingServiceType, setEditingServiceType] = useState<ServiceType | null>(null)

  // Group form modal
  const [showGroupModal, setShowGroupModal] = useState(false)
  const [editingGroup, setEditingGroup] = useState<ServiceTypeGroup | null>(null)
  const [groupFormData, setGroupFormData] = useState({ name: '', description: '' })
  const [savingGroup, setSavingGroup] = useState(false)

  // Delete confirm modals
  const [deleteServiceConfirm, setDeleteServiceConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [deleteGroupConfirm, setDeleteGroupConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [alertModal, setAlertModal] = useState<{ open: boolean; title: string; message: string; variant: 'error' | 'warning' | 'info' | 'success' }>({ open: false, title: '', message: '', variant: 'error' })

  // Paginated service types with server-side search
  const {
    data: serviceTypes,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: fetchServiceTypes,
  } = usePaginatedData<ServiceType>({
    endpoint: '/api/service-types',
    entityType: ['service', 'service-type-group'],
    storageKey: 'service-types-page-size',
  })

  const fetchGroups = useCallback(async () => {
    try {
      const res = await fetch('/api/service-type-groups')
      if (res.ok) {
        const data = await res.json()
        setGroups(data)
      }
    } catch (error) {
      console.error('Error fetching groups:', error)
    }
  }, [])

  useEffect(() => {
    fetchGroups()
  }, [fetchGroups])

  async function handleGroupSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSavingGroup(true)

    try {
      const url = editingGroup ? `/api/service-type-groups/${editingGroup.id}` : '/api/service-type-groups'
      const method = editingGroup ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(groupFormData),
      })

      if (res.ok) {
        const newGroup = await res.json()
        fetchGroups()
        closeGroupModal()
        toast.success(editingGroup ? t('serviceTypes.groups.updated') : t('shared.groups.created'))
        // If creating, expand the new group
        if (!editingGroup) {
          setExpandedGroups(prev => new Set([...prev, newGroup.id]))
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('serviceTypes.groups.saveFailed'))
      }
    } catch (error) {
      console.error('Error saving group:', error)
      toast.error(t('serviceTypes.groups.saveFailed'))
    } finally {
      setSavingGroup(false)
    }
  }

  async function handleDeleteService() {
    if (!deleteServiceConfirm.id) return

    try {
      const res = await fetch(`/api/service-types/${deleteServiceConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchServiceTypes()
        toast.success(t('serviceTypes.deleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('serviceTypes.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting service type:', error)
      toast.error(t('serviceTypes.deleteFailed'))
    } finally {
      setDeleteServiceConfirm({ open: false, id: null, name: '' })
    }
  }

  function confirmDeleteGroup(id: string, name: string) {
    const groupServices = serviceTypes.filter(s => s.groupId === id)
    if (groupServices.length > 0) {
      setAlertModal({ open: true, title: t('serviceTypes.groups.cannotDeleteTitle'), message: t('serviceTypes.groups.cannotDeleteMessage'), variant: 'warning' })
      return
    }
    setDeleteGroupConfirm({ open: true, id, name })
  }

  async function handleDeleteGroup() {
    if (!deleteGroupConfirm.id) return

    try {
      const res = await fetch(`/api/service-type-groups/${deleteGroupConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        setGroups(groups.filter(g => g.id !== deleteGroupConfirm.id))
        toast.success(t('serviceTypes.groups.deleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('serviceTypes.groups.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting group:', error)
      toast.error(t('serviceTypes.groups.deleteFailed'))
    } finally {
      setDeleteGroupConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(serviceType: ServiceType) {
    setEditingServiceType(serviceType)
    setShowFormModal(true)
  }

  function handleAdd() {
    setEditingServiceType(null)
    setShowFormModal(true)
  }

  function handleEditGroup(group: ServiceTypeGroup) {
    setEditingGroup(group)
    setGroupFormData({
      name: group.name,
      description: group.description || '',
    })
    setShowGroupModal(true)
  }

  function handleAddGroup() {
    setEditingGroup(null)
    setGroupFormData({ name: '', description: '' })
    setShowGroupModal(true)
  }

  function closeGroupModal() {
    setShowGroupModal(false)
    setEditingGroup(null)
    setGroupFormData({ name: '', description: '' })
  }

  function toggleGroup(groupId: string) {
    setExpandedGroups(prev => {
      const newSet = new Set(prev)
      if (newSet.has(groupId)) {
        newSet.delete(groupId)
      } else {
        newSet.add(groupId)
      }
      return newSet
    })
  }

  // Group service types - memoized (search is now server-side)
  const groupedServiceTypes = useMemo(() => {
    const grouped: Record<string, ServiceType[]> = { ungrouped: [] }
    groups.forEach(g => { grouped[g.id] = [] })

    serviceTypes.forEach(st => {
      if (st.groupId && grouped[st.groupId]) {
        grouped[st.groupId].push(st)
      } else {
        grouped['ungrouped'].push(st)
      }
    })
    return grouped
  }, [serviceTypes, groups])

  if (loading && serviceTypes.length === 0) {
    return <PageLoading text={t('serviceTypes.loading')} />
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('serviceTypes.title')}
      actionContent={
        <div className="flex flex-wrap gap-2">
          <button
            onClick={openImport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Upload size={16} />
            {t('shared.import')}
          </button>
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Download size={16} />
            {t('shared.export')}
          </button>
          <button
            onClick={handleAddGroup}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 border border-pp-primary text-pp-primary text-sm font-medium rounded hover:bg-pp-surface-2 transition-colors"
          >
            <FolderPlus size={16} />
            {t('serviceTypes.groups.add')}
          </button>
          <button
            onClick={handleAdd}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('serviceTypes.add')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchServiceTypes}
      searchPlaceholder={t('serviceTypes.search')}
    >
      {/* Grouped View */}
      <div className="space-y-4 list-container-xl">
        {/* Render each group */}
        {groups.map(group => {
          const groupItems = groupedServiceTypes[group.id] || []
          const isExpanded = expandedGroups.has(group.id)

          return (
            <div key={group.id} className="bg-pp-surface rounded border border-pp-border overflow-hidden">
              <div
                className="flex items-center justify-between px-4 py-3 bg-pp-surface-2 cursor-pointer hover:bg-pp-surface-3"
                onClick={() => toggleGroup(group.id)}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} className="rtl:-scale-x-100" />}
                  <span className="font-medium text-pp-fg truncate">{group.name}</span>
                  <span className="text-sm text-pp-fg-muted">{t('serviceTypes.groups.count', { count: formatting.formatCount(groupItems.length) })}</span>
                </div>
                {group.name !== 'Group Service Type' && (
                  <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={() => handleEditGroup(group)}
                      aria-label={t('shared.editNamed', { name: group.name })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      onClick={() => confirmDeleteGroup(group.id, group.name)}
                      aria-label={t('shared.deleteNamed', { name: group.name })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
              </div>
              {isExpanded && groupItems.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm">
                    <caption className="sr-only">{t('serviceTypes.groups.caption')}</caption>
                    <thead className="bg-pp-surface-2 border-t border-pp-border">
                      <tr>
                        <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.name')}</th>
                        <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.description')}</th>
                        <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.hours')}</th>
                        <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.rate')}</th>
                        <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.total')}</th>
                        <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupItems.map((st) => {
                        const hours = st.defaultHours ? parseFloat(st.defaultHours) : 0
                        const rate = st.defaultRate ? parseFloat(st.defaultRate) : 0
                        // Station 2.7d: the line of the service is priced the
                        // way the route of the work orders prices it: the
                        // hours times the rate, rounded once at the decimals
                        // of the currency.
                        const total = mulMoney(
                          st.defaultHours ?? '0',
                          st.defaultRate ?? '0',
                          currency,
                        )
                        return (
                          <tr key={st.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                            <td className="px-4 py-3 font-medium text-pp-fg">{st.name}</td>
                            <td className="px-4 py-3 text-pp-fg-soft">{st.description || '-'}</td>
                            <td className="px-4 py-3 text-end tabular-nums">
                              {hours > 0 ? formatting.formatQuantity(hours.toFixed(2)).replaceAll(',', '') : '-'}
                            </td>
                            <td className="px-4 py-3 text-end tabular-nums">
                              {rate > 0 ? <bdi dir="ltr">{displayMoney(rate, currency)}</bdi> : '-'}
                            </td>
                            <td className="px-4 py-3 text-end font-medium tabular-nums">
                              {compareMoney(total, '0', currency) > 0 ? <bdi dir="ltr">{displayMoney(total, currency)}</bdi> : '-'}
                            </td>
                            <td className="px-4 py-3 text-end">
                              <button
                                onClick={() => handleEdit(st)}
                                aria-label={t('shared.editNamed', { name: st.name })}
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                              >
                                <Pencil size={18} />
                              </button>
                              <button
                                onClick={() => setDeleteServiceConfirm({ open: true, id: st.id, name: st.name })}
                                aria-label={t('shared.deleteNamed', { name: st.name })}
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
                              >
                                <Trash2 size={18} />
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {isExpanded && groupItems.length === 0 && (
                <div className="px-4 py-6 text-center text-pp-fg-muted border-t border-pp-border">
                  {t('serviceTypes.groups.empty')}
                </div>
              )}
            </div>
          )
        })}

        {/* Ungrouped items */}
        {groupedServiceTypes['ungrouped'].length > 0 && (
          <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
            <div
              className="flex items-center justify-between px-4 py-3 bg-pp-surface-2 cursor-pointer hover:bg-pp-surface-3"
              onClick={() => toggleGroup('ungrouped')}
            >
              <div className="flex items-center gap-2">
                {expandedGroups.has('ungrouped') ? <ChevronDown size={18} /> : <ChevronRight size={18} className="rtl:-scale-x-100" />}
                <span className="font-medium text-pp-fg-soft">{t('serviceTypes.groups.ungrouped')}</span>
                <span className="text-sm text-pp-fg-muted">{t('serviceTypes.groups.count', { count: formatting.formatCount(groupedServiceTypes['ungrouped'].length) })}</span>
              </div>
            </div>
            {expandedGroups.has('ungrouped') && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <caption className="sr-only">{t('serviceTypes.groups.ungroupedCaption')}</caption>
                  <thead className="bg-pp-surface-2 border-t border-pp-border">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.name')}</th>
                      <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.description')}</th>
                      <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.hours')}</th>
                      <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('serviceTypes.columns.rate')}</th>
                      <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.total')}</th>
                      <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">{t('shared.columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedServiceTypes['ungrouped'].map((st) => {
                      const hours = st.defaultHours ? parseFloat(st.defaultHours) : 0
                      const rate = st.defaultRate ? parseFloat(st.defaultRate) : 0
                      // Station 2.7d: the line of the service is priced the
                      // way the route of the work orders prices it: the
                      // hours times the rate, rounded once at the decimals of
                      // the currency.
                      const total = mulMoney(
                        st.defaultHours ?? '0',
                        st.defaultRate ?? '0',
                        currency,
                      )
                      return (
                        <tr key={st.id} className="border-t border-pp-border hover:bg-pp-surface-2">
                          <td className="px-4 py-3 font-medium text-pp-fg">{st.name}</td>
                          <td className="px-4 py-3 text-pp-fg-soft">{st.description || '-'}</td>
                          <td className="px-4 py-3 text-end tabular-nums">
                            {hours > 0 ? formatting.formatQuantity(hours.toFixed(2)).replaceAll(',', '') : '-'}
                          </td>
                          <td className="px-4 py-3 text-end tabular-nums">
                            {rate > 0 ? <bdi dir="ltr">{displayMoney(rate, currency)}</bdi> : '-'}
                          </td>
                          <td className="px-4 py-3 text-end font-medium tabular-nums">
                            {compareMoney(total, '0', currency) > 0 ? <bdi dir="ltr">{displayMoney(total, currency)}</bdi> : '-'}
                          </td>
                          <td className="px-4 py-3 text-end">
                            <button
                              onClick={() => handleEdit(st)}
                              aria-label={t('shared.editNamed', { name: st.name })}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-accent hover:bg-pp-accent-soft rounded"
                            >
                              <Pencil size={18} />
                            </button>
                            <button
                              onClick={() => setDeleteServiceConfirm({ open: true, id: st.id, name: st.name })}
                              aria-label={t('shared.deleteNamed', { name: st.name })}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded ms-2"
                            >
                              <Trash2 size={18} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Empty state */}
        {groups.length === 0 && groupedServiceTypes['ungrouped'].length === 0 && (
          <div className="bg-pp-surface rounded border border-pp-border p-8 text-center text-pp-fg-muted">
            {t('serviceTypes.empty')}
          </div>
        )}

        {/* Pagination */}
        <div className="bg-pp-surface rounded border border-pp-border mt-4">
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="px-4"
          />
        </div>
      </div>

      {/* Service Type Form Modal */}
      <ServiceTypeFormModal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingServiceType(null)
        }}
        onSaved={fetchServiceTypes}
        editServiceType={editingServiceType}
      />

      {/* Group Form Modal */}
      <Modal
        isOpen={showGroupModal}
        onClose={closeGroupModal}
        title={editingGroup ? t('serviceTypes.groups.edit') : t('shared.groups.new')}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={closeGroupModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              {t('shared.cancel')}
            </Button>
            <Button
              type="submit"
              form="service-type-group-form"
              disabled={savingGroup}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {savingGroup ? t('shared.saving') : editingGroup ? t('serviceTypes.groups.update') : t('shared.groups.create')}
            </Button>
          </div>
        }
      >
        <form id="service-type-group-form" onSubmit={handleGroupSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.groups.requiredName')}</label>
            <Input
              type="text"
              value={groupFormData.name}
              onChange={(e) => setGroupFormData({ ...groupFormData, name: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder={t('shared.groups.example')}
              required
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.description')}</label>
            <Input
              type="text"
              value={groupFormData.description}
              onChange={(e) => setGroupFormData({ ...groupFormData, description: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder={t('shared.optionalDescription')}
            />
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={deleteServiceConfirm.open}
        onClose={() => setDeleteServiceConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDeleteService}
        title={t('serviceTypes.deleteTitle')}
        message={t('shared.confirmDelete', { name: deleteServiceConfirm.name })}
        confirmText={t('shared.delete')}
        variant="danger"
      />

      <ConfirmModal
        isOpen={deleteGroupConfirm.open}
        onClose={() => setDeleteGroupConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDeleteGroup}
        title={t('serviceTypes.groups.deleteTitle')}
        message={t('serviceTypes.groups.confirmDelete', { name: deleteGroupConfirm.name })}
        confirmText={t('shared.delete')}
        variant="danger"
      />

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal({ ...alertModal, open: false })}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="service-types"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="service-types"
        onComplete={() => fetchServiceTypes()}
      />
    </ListPageLayout>
  )
}
