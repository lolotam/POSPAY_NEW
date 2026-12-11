'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormLabel } from '@/components/ui/form-elements'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Layers, Plus, Edit2, Loader2, Search, GripVertical, Trash2 } from 'lucide-react'

interface SalaryComponent {
  id: string
  name: string
  abbreviation: string
  componentType: 'earning' | 'deduction'
  formulaExpression: string | null
  defaultAmount: string | null
  isActive: boolean
}

interface StructureComponent {
  id?: string
  componentId: string
  overrideFormula?: string
  overrideAmount?: number | null
  sortOrder: number
  isActive?: boolean
  component?: SalaryComponent
}

interface SalaryStructure {
  id: string
  name: string
  description: string | null
  isActive: boolean
  components: StructureComponent[]
  createdAt: string
  updatedAt: string
}

function SalaryStructuresPageInner() {
  const t = useTranslations('staff')
  const {
    data: structures,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<SalaryStructure>({
    endpoint: '/api/salary-structures',
    entityType: 'salary-structure',
    storageKey: 'salary-structures-page-size',
  })

  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<SalaryStructure | null>(null)
  const [saving, setSaving] = useState(false)
  const [allComponents, setAllComponents] = useState<SalaryComponent[]>([])

  const [form, setForm] = useState({
    name: '',
    description: '',
    components: [] as StructureComponent[],
  })

  useEffect(() => {
    fetch('/api/salary-components?all=true&active=true')
      .then((r) => r.json())
      .then((data) => setAllComponents(Array.isArray(data) ? data : data.data || []))
      .catch(() => {})
  }, [])

  // The stored component type stays the payload; only the caption is translated.
  const componentTypeLabel = (type?: string) =>
    type === 'earning'
      ? t('common.componentType.earning')
      : type === 'deduction'
        ? t('common.componentType.deduction')
        : ''

  function openCreate() {
    setEditing(null)
    setForm({ name: '', description: '', components: [] })
    setShowModal(true)
  }

  function openEdit(structure: SalaryStructure) {
    setEditing(structure)
    setForm({
      name: structure.name,
      description: structure.description || '',
      components: (structure.components || []).map((c, i) => ({
        componentId: c.componentId,
        overrideFormula: c.overrideFormula || '',
        overrideAmount: c.overrideAmount ? Number(c.overrideAmount) : null,
        sortOrder: c.sortOrder ?? i,
      })),
    })
    setShowModal(true)
  }

  function addComponent(componentId: string) {
    if (form.components.some((c) => c.componentId === componentId)) {
      toast.error(t('salaryStructures.messages.componentAlreadyAdded'))
      return
    }
    setForm((prev) => ({
      ...prev,
      components: [
        ...prev.components,
        { componentId, sortOrder: prev.components.length, overrideFormula: '' },
      ],
    }))
  }

  function removeComponent(idx: number) {
    setForm((prev) => ({
      ...prev,
      components: prev.components.filter((_, i) => i !== idx),
    }))
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error(t('salaryStructures.messages.nameRequired'))
      return
    }
    setSaving(true)
    try {
      const url = editing
        ? `/api/salary-structures/${editing.id}`
        : '/api/salary-structures'
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          description: form.description.trim() || null,
          components: form.components.map((c, i) => ({
            componentId: c.componentId,
            overrideFormula: c.overrideFormula || null,
            overrideAmount: c.overrideAmount,
            sortOrder: i,
          })),
          ...(editing ? { expectedUpdatedAt: editing.updatedAt } : {}),
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || t('salaryStructures.messages.saveFailed'))
        return
      }
      toast.success(editing ? t('salaryStructures.messages.updated') : t('salaryStructures.messages.created'))
      setShowModal(false)
      refresh()
    } catch {
      toast.error(t('salaryStructures.messages.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  function getComponentName(componentId: string) {
    const comp = allComponents.find((c) => c.id === componentId)
    return comp ? `${comp.name} (${comp.abbreviation})` : componentId
  }

  function getComponentType(componentId: string) {
    return allComponents.find((c) => c.id === componentId)?.componentType
  }

  return (
    <PermissionGuard permission="manageSalaryComponents">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr') },
            { label: t('salaryStructures.title') },
          ]}
        />

        <div className="flex items-center justify-between gap-4">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('salaryStructures.searchPlaceholder')}
              aria-label={t('salaryStructures.searchPlaceholder')}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted"
            />
          </div>
          <Button
            type="button"
            onClick={openCreate}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            {t('salaryStructures.addStructure')}
          </Button>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : structures.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Layers className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('salaryStructures.empty')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('salaryStructures.columns.name')}</th>
                      <th className="px-4 py-3">{t('salaryStructures.columns.description')}</th>
                      <th className="px-4 py-3">{t('salaryStructures.columns.components')}</th>
                      <th className="px-4 py-3">{t('salaryStructures.columns.status')}</th>
                      <th className="px-4 py-3 w-20">{t('salaryStructures.columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {structures.map((s) => (
                      <tr key={s.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-medium">{s.name}</td>
                        <td className="px-4 py-3 text-sm text-pp-fg-muted">{s.description || '—'}</td>
                        <td className="px-4 py-3 text-sm">
                          <span className="text-pp-fg-soft">
                            {t('salaryStructures.componentCount', {
                              count: s.components?.length || 0,
                              countText: String(s.components?.length || 0),
                            })}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                            s.isActive ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-surface-2 text-pp-fg-soft'
                          }`}>
                            {s.isActive ? t('common.status.active') : t('common.status.inactive')}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => openEdit(s)}
                            className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-primary"
                            title={t('common.actions.edit')}
                            aria-label={t('common.actions.edit')}
                          >
                            <Edit2 className="w-4 h-4" />
                          </Button>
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
            </>
          )}
        </div>

        <Modal
          isOpen={showModal}
          onClose={() => setShowModal(false)}
          title={editing ? t('salaryStructures.editTitle') : t('salaryStructures.createTitle')}
          size="lg"
        >
          <div className="space-y-4">
            <FormField>
              <FormLabel required>{t('salaryStructures.fields.name')}</FormLabel>
              <FormInput
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder={t('salaryStructures.placeholders.name')}
              />
            </FormField>

            <FormField>
              <FormLabel>{t('salaryStructures.fields.description')}</FormLabel>
              <textarea
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm"
                rows={2}
                placeholder={t('salaryStructures.placeholders.description')}
              />
            </FormField>

            <div>
              <FormLabel>{t('salaryStructures.fields.components')}</FormLabel>
              <div className="mt-2 space-y-2">
                {form.components.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2 p-2 border border-pp-border rounded bg-pp-surface-2">
                    <GripVertical className="w-4 h-4 text-pp-fg-muted flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">{getComponentName(c.componentId)}</span>
                        <span className={`text-xs px-1.5 py-0.5 rounded ${
                          getComponentType(c.componentId) === 'earning'
                            ? 'bg-pp-info-soft text-pp-info'
                            : 'bg-pp-danger-soft text-pp-danger'
                        }`}>
                          {componentTypeLabel(getComponentType(c.componentId))}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={c.overrideFormula || ''}
                        onChange={(e) => {
                          const updated = [...form.components]
                          updated[idx] = { ...updated[idx], overrideFormula: e.target.value }
                          setForm((p) => ({ ...p, components: updated }))
                        }}
                        placeholder={t('salaryStructures.placeholders.overrideFormula')}
                        aria-label={t('salaryStructures.placeholders.overrideFormula')}
                        className="mt-1 w-full px-2 py-1 border border-pp-border-strong rounded text-xs bg-pp-surface text-pp-fg"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeComponent(idx)}
                      className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger"
                      title={t('common.actions.edit')}
                      aria-label={t('common.actions.edit')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>

              {allComponents.length > 0 && (
                <div className="mt-3">
                  <select
                    aria-label={t('salaryStructures.fields.components')}
                    onChange={(e) => {
                      if (e.target.value) addComponent(e.target.value)
                      e.target.value = ''
                    }}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg-muted"
                    defaultValue=""
                  >
                    <option value="">{t('salaryStructures.addComponentOption')}</option>
                    {allComponents
                      .filter((c) => !form.components.some((fc) => fc.componentId === c.id))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.abbreviation}) — {componentTypeLabel(c.componentType)}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowModal(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('common.actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editing ? t('common.actions.update') : t('common.actions.create')}
            </Button>
          </ModalFooter>
        </Modal>
      </div>
    </PermissionGuard>
  )
}

export default function SalaryStructuresPage() {
  return (
    <CompanyScopeGuard>
      <SalaryStructuresPageInner />
    </CompanyScopeGuard>
  )
}