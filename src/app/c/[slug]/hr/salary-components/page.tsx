'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Calculator, Plus, Edit2, Loader2, Search, Eye, AlertCircle, Check } from 'lucide-react'

interface SalaryComponent {
  id: string
  name: string
  abbreviation: string
  componentType: 'earning' | 'deduction'
  formulaExpression: string | null
  defaultAmount: string | null
  isStatutory: boolean
  isFlexibleBenefit: boolean
  dependsOnPaymentDays: boolean
  doNotIncludeInTotal: boolean
  isPayableByEmployer: boolean
  description: string | null
  sortOrder: number
  isActive: boolean
  createdAt: string
}

const emptyForm = {
  name: '',
  abbreviation: '',
  componentType: 'earning' as 'earning' | 'deduction',
  formulaExpression: '',
  defaultAmount: '',
  isStatutory: false,
  isFlexibleBenefit: false,
  dependsOnPaymentDays: true,
  doNotIncludeInTotal: false,
  isPayableByEmployer: false,
  description: '',
  sortOrder: 0,
}

function SalaryComponentsPageInner() {
  const formatting = useFormatting()
  const t = useTranslations('staff')
  const { currency } = useCurrency()
  const [typeFilter, setTypeFilter] = useState('')
  const additionalParams: Record<string, string> = {}
  if (typeFilter) additionalParams.componentType = typeFilter

  const {
    data: components,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<SalaryComponent>({
    endpoint: '/api/salary-components',
    entityType: 'salary-component',
    storageKey: 'salary-components-page-size',
    additionalParams,
  })

  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<SalaryComponent | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [previewResult, setPreviewResult] = useState<string | null>(null)
  const [viewComponent, setViewComponent] = useState<SalaryComponent | null>(null)

  // The stored component type stays the payload; only the caption is translated.
  const componentTypeLabel = (type: string) =>
    type === 'earning' ? t('common.componentType.earning') : t('common.componentType.deduction')

  function openCreate() {
    setEditing(null)
    setForm({ ...emptyForm })
    setPreviewResult(null)
    setShowModal(true)
  }

  function openEdit(component: SalaryComponent) {
    setEditing(component)
    setForm({
      name: component.name,
      abbreviation: component.abbreviation,
      componentType: component.componentType,
      formulaExpression: component.formulaExpression || '',
      defaultAmount: component.defaultAmount || '',
      isStatutory: component.isStatutory,
      isFlexibleBenefit: component.isFlexibleBenefit,
      dependsOnPaymentDays: component.dependsOnPaymentDays,
      doNotIncludeInTotal: component.doNotIncludeInTotal,
      isPayableByEmployer: component.isPayableByEmployer,
      description: component.description || '',
      sortOrder: component.sortOrder,
    })
    setPreviewResult(null)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditing(null)
    setForm({ ...emptyForm })
    setPreviewResult(null)
  }

  const handleNameChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const name = e.target.value
    setForm((prev) => {
      // Auto-generate abbreviation from name if user hasn't manually edited it
      // or if abbreviation is currently empty
      const autoAbbr = name
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 10)
      return { ...prev, name, abbreviation: autoAbbr }
    })
  }, [])

  function previewFormula() {
    if (!form.formulaExpression.trim()) {
      setPreviewResult(null)
      return
    }
    try {
      const expression = form.formulaExpression.trim()
      const preview = expression
        .replace(/\bbase\b/g, '50,000')
        .replace(/\bgross\b/g, '65,000')
        .replace(/\bnet\b/g, '55,000')
        .replace(/\bamount\b/g, '10,000')
      setPreviewResult(t('salaryComponents.previewWith', { preview }))
    } catch {
      setPreviewResult(t('salaryComponents.previewFailed'))
    }
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error(t('salaryComponents.messages.nameRequired'))
      return
    }
    if (!form.abbreviation.trim()) {
      toast.error(t('salaryComponents.messages.abbreviationRequired'))
      return
    }

    setSaving(true)
    try {
      const url = editing
        ? `/api/salary-components/${editing.id}`
        : '/api/salary-components'
      const res = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          abbreviation: form.abbreviation.trim().toUpperCase(),
          componentType: form.componentType,
          formulaExpression: form.formulaExpression.trim() || null,
          defaultAmount: form.defaultAmount ? parseFloat(form.defaultAmount) : null,
          isStatutory: form.isStatutory,
          isFlexibleBenefit: form.isFlexibleBenefit,
          dependsOnPaymentDays: form.dependsOnPaymentDays,
          doNotIncludeInTotal: form.doNotIncludeInTotal,
          isPayableByEmployer: form.isPayableByEmployer,
          description: form.description.trim() || null,
          sortOrder: form.sortOrder,
        }),
      })

      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || t('salaryComponents.messages.saveFailed'))
        return
      }

      toast.success(editing ? t('salaryComponents.messages.updated') : t('salaryComponents.messages.created'))
      handleCloseModal()
      refresh()
    } catch {
      toast.error(t('salaryComponents.messages.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleActive(component: SalaryComponent) {
    try {
      const res = await fetch(`/api/salary-components/${component.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !component.isActive }),
      })
      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || t('salaryComponents.messages.statusFailed'))
        return
      }
      toast.success(
        component.isActive
          ? t('salaryComponents.messages.deactivated')
          : t('salaryComponents.messages.activated')
      )
      refresh()
    } catch {
      toast.error(t('salaryComponents.messages.statusFailed'))
    }
  }

  return (
    <PermissionGuard permission="manageSalaryComponents">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr') },
            { label: t('salaryComponents.title') },
          ]}
        />

        {/* Toolbar */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('salaryComponents.searchPlaceholder')}
              aria-label={t('salaryComponents.searchPlaceholder')}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted"
            />
          </div>
          <select
            value={typeFilter}
            aria-label={t('salaryComponents.columns.type')}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
          >
            <option value="">{t('salaryComponents.allTypes')}</option>
            <option value="earning">{t('common.componentType.earning')}</option>
            <option value="deduction">{t('common.componentType.deduction')}</option>
          </select>
          <div className="flex-1" />
          <Button
            type="button"
            onClick={openCreate}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            {t('salaryComponents.addComponent')}
          </Button>
        </div>

        {/* Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : components.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Calculator className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('salaryComponents.empty')}</p>
              <p className="text-xs mt-1">{t('salaryComponents.emptyHint')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('salaryComponents.columns.name')}</th>
                      <th className="px-4 py-3">{t('salaryComponents.columns.abbr')}</th>
                      <th className="px-4 py-3">{t('salaryComponents.columns.type')}</th>
                      <th className="px-4 py-3">{t('salaryComponents.columns.formulaAmount')}</th>
                      <th className="px-4 py-3">{t('salaryComponents.columns.flags')}</th>
                      <th className="px-4 py-3 text-center">{t('salaryComponents.columns.sort')}</th>
                      <th className="px-4 py-3">{t('salaryComponents.columns.status')}</th>
                      <th className="px-4 py-3 w-24">{t('salaryComponents.columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {components.map((comp) => (
                      <tr key={comp.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-medium text-pp-fg">
                          {comp.name}
                        </td>
                        <td className="px-4 py-3 text-sm text-pp-fg-soft font-mono">
                          <bdi dir="ltr">{comp.abbreviation}</bdi>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                              comp.componentType === 'earning'
                                ? 'bg-pp-info-soft text-pp-info'
                                : 'bg-pp-danger-soft text-pp-danger'
                            }`}
                          >
                            {componentTypeLabel(comp.componentType)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-pp-fg-soft">
                          {comp.formulaExpression ? (
                            <span className="font-mono text-xs bg-pp-surface-2 px-1.5 py-0.5 rounded">
                              <bdi dir="ltr">{comp.formulaExpression}</bdi>
                            </span>
                          ) : comp.defaultAmount ? (
                            <span>
                              {displayMoney(comp.defaultAmount, currency)}
                            </span>
                          ) : (
                            <span className="text-pp-fg-muted">--</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            {comp.isStatutory && (
                              <span
                                title={t('salaryComponents.flagStatutory')}
                                aria-label={t('salaryComponents.flagStatutory')}
                                className="inline-flex items-center justify-center w-5 h-5 rounded bg-pp-accent-soft text-pp-accent-soft-fg text-[10px] font-bold"
                              >
                                S
                              </span>
                            )}
                            {comp.isPayableByEmployer && (
                              <span
                                title={t('salaryComponents.flagEmployer')}
                                aria-label={t('salaryComponents.flagEmployer')}
                                className="inline-flex items-center justify-center w-5 h-5 rounded bg-pp-warning-soft text-pp-warning text-[10px] font-bold"
                              >
                                E
                              </span>
                            )}
                            {!comp.isStatutory && !comp.isPayableByEmployer && (
                              <span className="text-pp-fg-muted text-xs">--</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-center text-pp-fg-muted">
                          {comp.sortOrder}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                              comp.isActive
                                ? 'bg-pp-success-soft text-pp-success'
                                : 'bg-pp-surface-2 text-pp-fg-soft'
                            }`}
                          >
                            {comp.isActive ? t('common.status.active') : t('common.status.inactive')}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => setViewComponent(comp)}
                              className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-primary"
                              title={t('salaryComponents.viewDetails')}
                              aria-label={t('salaryComponents.viewDetails')}
                            >
                              <Eye className="w-4 h-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => openEdit(comp)}
                              className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-primary"
                              title={t('salaryComponents.editAction')}
                              aria-label={t('salaryComponents.editAction')}
                            >
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleToggleActive(comp)}
                              className={`h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 ${
                                comp.isActive
                                  ? 'text-pp-fg-muted hover:text-pp-danger'
                                  : 'text-pp-fg-muted hover:text-pp-success'
                              }`}
                              title={comp.isActive ? t('salaryComponents.deactivate') : t('salaryComponents.activate')}
                              aria-label={comp.isActive ? t('salaryComponents.deactivate') : t('salaryComponents.activate')}
                            >
                              {comp.isActive ? (
                                <AlertCircle className="w-4 h-4" />
                              ) : (
                                <Check className="w-4 h-4" />
                              )}
                            </Button>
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
            </>
          )}
        </div>

        {/* Create/Edit Modal */}
        <Modal
          isOpen={showModal}
          onClose={handleCloseModal}
          title={editing ? t('salaryComponents.editTitle') : t('salaryComponents.createTitle')}
          size="lg"
        >
          <div className="space-y-4">
            {/* Name and Abbreviation */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField label={t('salaryComponents.fields.name')} required>
                <FormInput
                  value={form.name}
                  onChange={handleNameChange}
                  placeholder={t('salaryComponents.placeholders.name')}
                />
              </FormField>
              <FormField
                label={t('salaryComponents.fields.abbreviation')}
                required
                hint={t('salaryComponents.hints.abbreviation')}
              >
                <FormInput
                  value={form.abbreviation}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      abbreviation: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder={t('salaryComponents.placeholders.abbreviation')}
                  maxLength={10}
                  className="font-mono uppercase"
                />
              </FormField>
            </div>

            {/* Component Type */}
            <FormField label={t('salaryComponents.fields.componentType')} required>
              <FormSelect
                value={form.componentType}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    componentType: e.target.value as 'earning' | 'deduction',
                  }))
                }
              >
                <option value="earning">{t('common.componentType.earning')}</option>
                <option value="deduction">{t('common.componentType.deduction')}</option>
              </FormSelect>
            </FormField>

            {/* Formula Expression */}
            <FormField
              label={t('salaryComponents.fields.formulaExpression')}
              hint={t('salaryComponents.hints.formula', { abbr: 'ABBREVIATION' })}
            >
              <div className="flex gap-2">
                <FormInput
                  value={form.formulaExpression}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      formulaExpression: e.target.value,
                    }))
                  }
                  placeholder={t('salaryComponents.placeholders.formula')}
                  className="flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={previewFormula}
                  disabled={!form.formulaExpression.trim()}
                  className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-1.5 text-xs border border-pp-border rounded hover:bg-pp-surface-2 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {t('salaryComponents.preview')}
                </Button>
              </div>
              {previewResult && (
                <div className="mt-2 p-2 bg-pp-info-soft border border-pp-info rounded text-xs text-pp-info font-mono">
                  <bdi dir="ltr">{previewResult}</bdi>
                </div>
              )}
            </FormField>

            {/* Default Amount */}
            <FormField
              label={t('salaryComponents.fields.defaultAmount')}
              hint={t('salaryComponents.hints.defaultAmount')}
            >
              <FormInput
                type="number"
                step={moneyInputStep(currency)}
                min="0"
                value={form.defaultAmount}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, defaultAmount: e.target.value }))
                }
                placeholder={moneyText(0, currency)}
              />
            </FormField>

            {/* Checkboxes */}
            <div className="border-t border-pp-border pt-4 mt-4">
              <FormLabel className="mb-3">{t('salaryComponents.fields.options')}</FormLabel>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isStatutory}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, isStatutory: e.target.checked }))
                    }
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <span>{t('salaryComponents.options.isStatutory')}</span>
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isFlexibleBenefit}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isFlexibleBenefit: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <span>{t('salaryComponents.options.isFlexibleBenefit')}</span>
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.dependsOnPaymentDays}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        dependsOnPaymentDays: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <span>{t('salaryComponents.options.dependsOnPaymentDays')}</span>
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.doNotIncludeInTotal}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        doNotIncludeInTotal: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <span>{t('salaryComponents.options.doNotIncludeInTotal')}</span>
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isPayableByEmployer}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        isPayableByEmployer: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                  />
                  <span>{t('salaryComponents.options.isPayableByEmployer')}</span>
                </label>
              </div>
            </div>

            {/* Description */}
            <FormField label={t('salaryComponents.fields.description')}>
              <textarea
                value={form.description}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm resize-y min-h-[60px]"
                rows={2}
                placeholder={t('salaryComponents.placeholders.description')}
              />
            </FormField>

            {/* Sort Order */}
            <FormField
              label={t('salaryComponents.fields.sortOrder')}
              hint={t('salaryComponents.hints.sortOrder')}
            >
              <FormInput
                type="number"
                min="0"
                value={form.sortOrder}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    sortOrder: parseInt(e.target.value) || 0,
                  }))
                }
                placeholder="0"
                className="w-32"
              />
            </FormField>
          </div>

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={handleCloseModal}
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

        {/* View Detail Modal */}
        <Modal
          isOpen={!!viewComponent}
          onClose={() => setViewComponent(null)}
          title={viewComponent ? `${viewComponent.name} (${viewComponent.abbreviation})` : ''}
          size="md"
        >
          {viewComponent && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.componentType')}
                  </span>
                  <span
                    className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                      viewComponent.componentType === 'earning'
                        ? 'bg-pp-info-soft text-pp-info'
                        : 'bg-pp-danger-soft text-pp-danger'
                    }`}
                  >
                    {componentTypeLabel(viewComponent.componentType)}
                  </span>
                </div>
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.status')}
                  </span>
                  <span
                    className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                      viewComponent.isActive
                        ? 'bg-pp-success-soft text-pp-success'
                        : 'bg-pp-surface-2 text-pp-fg-soft'
                    }`}
                  >
                    {viewComponent.isActive ? t('common.status.active') : t('common.status.inactive')}
                  </span>
                </div>
              </div>

              {viewComponent.formulaExpression && (
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.formula')}
                  </span>
                  <code className="block bg-pp-surface-2 px-2 py-1.5 rounded text-xs font-mono">
                    <bdi dir="ltr">{viewComponent.formulaExpression}</bdi>
                  </code>
                </div>
              )}

              {viewComponent.defaultAmount && (
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.defaultAmount')}
                  </span>
                  <span>
                    {displayMoney(viewComponent.defaultAmount, currency)}
                  </span>
                </div>
              )}

              <div>
                <span className="text-pp-fg-muted block text-xs mb-1">
                  {t('salaryComponents.properties.title')}
                </span>
                <div className="flex flex-wrap gap-2">
                  {viewComponent.isStatutory && (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-pp-accent-soft text-pp-accent-soft-fg">
                      {t('salaryComponents.properties.statutory')}
                    </span>
                  )}
                  {viewComponent.isFlexibleBenefit && (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-pp-info-soft text-pp-info">
                      {t('salaryComponents.properties.flexibleBenefit')}
                    </span>
                  )}
                  {viewComponent.dependsOnPaymentDays && (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-pp-warning-soft text-pp-warning">
                      {t('salaryComponents.properties.dependsOnPaymentDays')}
                    </span>
                  )}
                  {viewComponent.doNotIncludeInTotal && (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-pp-surface-3 text-pp-fg-soft">
                      {t('salaryComponents.properties.notInTotal')}
                    </span>
                  )}
                  {viewComponent.isPayableByEmployer && (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-pp-warning-soft text-pp-warning">
                      {t('salaryComponents.properties.employer')}
                    </span>
                  )}
                  {!viewComponent.isStatutory &&
                    !viewComponent.isFlexibleBenefit &&
                    !viewComponent.dependsOnPaymentDays &&
                    !viewComponent.doNotIncludeInTotal &&
                    !viewComponent.isPayableByEmployer && (
                      <span className="text-xs text-pp-fg-muted">
                        {t('salaryComponents.properties.none')}
                      </span>
                    )}
                </div>
              </div>

              {viewComponent.description && (
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.description')}
                  </span>
                  <p className="text-pp-fg-soft">{viewComponent.description}</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-pp-border">
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.sortOrder')}
                  </span>
                  <span>{viewComponent.sortOrder}</span>
                </div>
                <div>
                  <span className="text-pp-fg-muted block text-xs mb-0.5">
                    {t('salaryComponents.detailLabels.created')}
                  </span>
                  <span>{formatting.formatCivilDate(viewComponent.createdAt)}</span>
                </div>
              </div>
            </div>
          )}

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setViewComponent(null)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('common.actions.close')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (viewComponent) {
                  setViewComponent(null)
                  openEdit(viewComponent)
                }
              }}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover flex items-center gap-2"
            >
              <Edit2 className="w-4 h-4" />
              {t('common.actions.edit')}
            </Button>
          </ModalFooter>
        </Modal>
      </div>
    </PermissionGuard>
  )
}

export default function SalaryComponentsPage() {
  return (
    <CompanyScopeGuard>
      <SalaryComponentsPageInner />
    </CompanyScopeGuard>
  )
}