'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import {
  Plus,
  ChevronRight,
  ChevronDown,
  Pencil,
  Trash2,
  Folder,
  FileText,
  Loader2,
  Network,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { StatusBadge } from '@/components/ui'
import { ConfirmModal } from '@/components/ui/confirm-modal'

interface CostCenter {
  id: string
  name: string
  parentId: string | null
  isGroup: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
  children?: CostCenter[]
}

const emptyForm = {
  name: '',
  parentId: '',
  isGroup: false,
  isActive: true,
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function CostCenterTreeNode({
  costCenter,
  depth,
  expandedIds,
  toggleExpand,
  onEdit,
  onDelete,
  search,
}: {
  costCenter: CostCenter
  depth: number
  expandedIds: Set<string>
  toggleExpand: (id: string) => void
  onEdit: (cc: CostCenter) => void
  onDelete: (cc: CostCenter) => void
  search: string
}) {
  const t = useTranslations('accounting')
  const isExpanded = expandedIds.has(costCenter.id)
  const hasChildren = costCenter.children && costCenter.children.length > 0
  const searchLower = search.toLowerCase()

  const matchesSelf =
    !search || costCenter.name.toLowerCase().includes(searchLower)

  const hasMatchingDescendant = (cc: CostCenter): boolean => {
    if (!cc.children) return false
    return cc.children.some(
      (child) =>
        child.name.toLowerCase().includes(searchLower) ||
        hasMatchingDescendant(child)
    )
  }

  const shouldShow = matchesSelf || hasMatchingDescendant(costCenter)
  if (!shouldShow) return null

  return (
    <>
      <tr className="border-t border-pp-border hover:bg-pp-surface-2 transition-colors">
        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
          <div className="flex items-center" style={{ paddingInlineStart: `${depth * 24}px` }}>
            {hasChildren ? (
              <button
                onClick={() => toggleExpand(costCenter.id)}
                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-0.5 me-1.5 text-pp-fg-muted hover:text-pp-fg-soft rounded"
                aria-label={isExpanded ? t('costCenters.collapse') : t('costCenters.expand')}
              >
                {isExpanded ? <ChevronDown size={16} /> : <ChevronRight className="rtl:-scale-x-100" size={16} />}
              </button>
            ) : (
              <span className="w-[44px] xl:w-[22px] shrink-0 me-1.5 inline-block" />
            )}
            {costCenter.isGroup ? (
              <Folder size={16} className="me-2 text-pp-warning flex-shrink-0" />
            ) : (
              <FileText size={16} className="me-2 text-pp-fg-muted flex-shrink-0" />
            )}
            <span className="font-medium text-pp-fg text-sm whitespace-nowrap">
              {costCenter.name}
            </span>
          </div>
        </td>
        <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
          <StatusBadge status={costCenter.isActive ? 'active' : 'inactive'} size="sm" />
        </td>
        <td className="px-3 py-2.5 text-end">
          <div className="flex items-center justify-end gap-1">
            <button
              onClick={() => onEdit(costCenter)}
              aria-label={t('costCenters.editCostCenter', { name: costCenter.name })}
              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
            >
              <Pencil size={16} />
            </button>
            <button
              onClick={() => onDelete(costCenter)}
              aria-label={t('costCenters.deleteCostCenter', { name: costCenter.name })}
              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </td>
      </tr>
      {isExpanded &&
        hasChildren &&
        costCenter.children!.map((child) => (
          <CostCenterTreeNode
            key={child.id}
            costCenter={child}
            depth={depth + 1}
            expandedIds={expandedIds}
            toggleExpand={toggleExpand}
            onEdit={onEdit}
            onDelete={onDelete}
            search={search}
          />
        ))}
    </>
  )
}

function CostCentersPageInner() {
  const t = useTranslations('accounting')
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [flatCostCenters, setFlatCostCenters] = useState<CostCenter[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [showModal, setShowModal] = useState(false)
  const [editingCostCenter, setEditingCostCenter] = useState<CostCenter | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleteCostCenter, setDeleteCostCenter] = useState<CostCenter | null>(null)
  const [deleting, setDeleting] = useState(false)

  const fetchCostCenters = useCallback(async () => {
    try {
      const [treeRes, flatRes] = await Promise.all([
        fetch('/api/accounting/cost-centers?tree=true'),
        fetch('/api/accounting/cost-centers?all=true'),
      ])
      if (treeRes.ok) {
        const data = await treeRes.json()
        const tree = Array.isArray(data) ? data : data.data || []
        setCostCenters(tree)
        // Auto-expand root level
        const rootIds = tree.map((cc: CostCenter) => cc.id)
        setExpandedIds((prev) => {
          const next = new Set(prev)
          rootIds.forEach((id: string) => next.add(id))
          return next
        })
      }
      if (flatRes.ok) {
        const data = await flatRes.json()
        setFlatCostCenters(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error(t('costCenters.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const { refresh } = useRealtimeData(fetchCostCenters, { entityType: 'cost-center' })

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  function handleAdd() {
    setEditingCostCenter(null)
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleEdit(costCenter: CostCenter) {
    setEditingCostCenter(costCenter)
    setForm({
      name: costCenter.name,
      parentId: costCenter.parentId || '',
      isGroup: costCenter.isGroup,
      isActive: costCenter.isActive,
    })
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingCostCenter(null)
    setForm(emptyForm)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) {
      toast.error(t('costCenters.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        parentId: form.parentId || null,
        isGroup: form.isGroup,
        isActive: form.isActive,
      }

      const url = editingCostCenter
        ? `/api/accounting/cost-centers/${editingCostCenter.id}`
        : '/api/accounting/cost-centers'
      const method = editingCostCenter ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingCostCenter ? t('costCenters.costCenterUpdated') : t('costCenters.costCenterCreated'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('costCenters.saveFailed'))
      }
    } catch {
      toast.error(t('costCenters.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deleteCostCenter) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/accounting/cost-centers/${deleteCostCenter.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('costCenters.costCenterDeleted'))
        setDeleteCostCenter(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('costCenters.deleteFailed'))
      }
    } catch {
      toast.error(t('costCenters.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  // Filter parent options: only groups, exclude self when editing
  const parentOptions = flatCostCenters.filter(
    (cc) => cc.isGroup && cc.id !== editingCostCenter?.id
  )

  if (loading && costCenters.length === 0) {
    return <PageLoading text={t('costCenters.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('costCenters.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('costCenters.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('costCenters.addCostCenter')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('costCenters.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('costCenters.nameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('costCenters.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('costCenters.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {costCenters.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <Network size={32} className="text-pp-fg-muted" />
                    <p>{t('costCenters.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              costCenters.map((cc) => (
                <CostCenterTreeNode
                  key={cc.id}
                  costCenter={cc}
                  depth={0}
                  expandedIds={expandedIds}
                  toggleExpand={toggleExpand}
                  onEdit={handleEdit}
                  onDelete={setDeleteCostCenter}
                  search={search}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingCostCenter ? t('costCenters.editTitle') : t('costCenters.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('costCenters.nameLabel')}
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('costCenters.namePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('costCenters.parentCostCenterLabel')}
                </label>
                <select
                  value={form.parentId}
                  onChange={(e) => setForm({ ...form, parentId: e.target.value })}
                  className={selectClass}
                >
                  <option value="">{t('costCenters.noneRootLevel')}</option>
                  {parentOptions.map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isGroup"
                  checked={form.isGroup}
                  onChange={(e) => setForm({ ...form, isGroup: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <label htmlFor="isGroup" className="text-sm text-pp-fg-soft">
                  {t('costCenters.isGroupLabel')}
                </label>
              </div>

              {editingCostCenter && (
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="isActive"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <label htmlFor="isActive" className="text-sm text-pp-fg-soft">
                    {t('costCenters.activeLabel')}
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingCostCenter ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteCostCenter}
        onClose={() => setDeleteCostCenter(null)}
        onConfirm={handleDelete}
        title={t('costCenters.deleteTitle')}
        message={t('costCenters.deleteMessage', { name: deleteCostCenter?.name ?? '' })}
        confirmText={t('costCenters.deleteConfirmText')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}

export default function CostCentersPage() {
  return (
    <CompanyScopeGuard>
      <CostCentersPageInner />
    </CompanyScopeGuard>
  )
}