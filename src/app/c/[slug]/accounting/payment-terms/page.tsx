'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Calendar,
  X,
  FileText,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'
import { ConfirmModal } from '@/components/ui/confirm-modal'

interface PaymentTerm {
  id: string
  name: string
  invoicePortion: string
  dueDateBasedOn: string
  creditDays: number
  discountType: string | null
  discount: string | null
  discountValidityDays: number | null
  description: string | null
  isActive: boolean
  createdAt: string
}

interface PaymentTermsTemplate {
  id: string
  name: string
  isActive: boolean
  items?: { id: string; paymentTermId: string; sortOrder: number; paymentTerm?: PaymentTerm }[]
  createdAt: string
}

const emptyTermForm = {
  name: '',
  invoicePortion: '100',
  dueDateBasedOn: 'days_after_invoice',
  creditDays: 30,
  discountType: '',
  discount: '',
  discountValidityDays: '',
  description: '',
  isActive: true,
}

const emptyTemplateForm = {
  name: '',
  isActive: true,
  items: [] as { paymentTermId: string; sortOrder: number }[],
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function PaymentTermsPageInner() {
  const t = useTranslations('accounting')
  const [activeTab, setActiveTab] = useState<'terms' | 'templates'>('terms')

  // Terms state
  const [showTermModal, setShowTermModal] = useState(false)
  const [editingTerm, setEditingTerm] = useState<PaymentTerm | null>(null)
  const [termForm, setTermForm] = useState(emptyTermForm)
  const [savingTerm, setSavingTerm] = useState(false)
  const [deleteTerm, setDeleteTerm] = useState<PaymentTerm | null>(null)
  const [deletingTerm, setDeletingTerm] = useState(false)

  // Templates state
  const [templates, setTemplates] = useState<PaymentTermsTemplate[]>([])
  const [_templatesLoading, setTemplatesLoading] = useState(true)
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<PaymentTermsTemplate | null>(null)
  const [templateForm, setTemplateForm] = useState(emptyTemplateForm)
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [deleteTemplate, setDeleteTemplate] = useState<PaymentTermsTemplate | null>(null)
  const [deletingTemplate, setDeletingTemplate] = useState(false)

  // All terms for template dropdowns
  const [allTerms, setAllTerms] = useState<PaymentTerm[]>([])

  const {
    data: terms,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: refreshTerms,
  } = usePaginatedData<PaymentTerm>({
    endpoint: '/api/accounting/payment-terms',
    entityType: 'payment-term',
    storageKey: 'payment-terms-page-size',
  })

  // Enum codes stay unchanged; only their display label is translated.
  const dueDateBasedOnLabels: Record<string, string> = {
    days_after_invoice: t('paymentTerms.dueDateBasedOn.days_after_invoice'),
    days_after_month_end: t('paymentTerms.dueDateBasedOn.days_after_month_end'),
    months_after_month_end: t('paymentTerms.dueDateBasedOn.months_after_month_end'),
  }

  // Fetch all terms for template selector
  useEffect(() => {
    async function fetchAllTerms() {
      try {
        const res = await fetch('/api/accounting/payment-terms?all=true')
        if (res.ok) {
          const data = await res.json()
          setAllTerms(Array.isArray(data) ? data : data.data || [])
        }
      } catch { /* silent */ }
    }
    fetchAllTerms()
  }, [terms])

  // Fetch templates
  const fetchTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/payment-terms-templates?all=true')
      if (res.ok) {
        const data = await res.json()
        setTemplates(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error(t('paymentTerms.loadTemplatesFailed'))
    } finally {
      setTemplatesLoading(false)
    }
  }, [t])

  const { refresh: refreshTemplates } = useRealtimeData(fetchTemplates, { entityType: 'payment-terms-template' })

  // Term handlers
  function handleAddTerm() {
    setEditingTerm(null)
    setTermForm(emptyTermForm)
    setShowTermModal(true)
  }

  function handleEditTerm(term: PaymentTerm) {
    setEditingTerm(term)
    setTermForm({
      name: term.name,
      invoicePortion: String(term.invoicePortion),
      dueDateBasedOn: term.dueDateBasedOn,
      creditDays: term.creditDays,
      discountType: term.discountType || '',
      discount: term.discount ? String(term.discount) : '',
      discountValidityDays: term.discountValidityDays ? String(term.discountValidityDays) : '',
      description: term.description || '',
      isActive: term.isActive,
    })
    setShowTermModal(true)
  }

  async function handleSaveTerm(e: React.FormEvent) {
    e.preventDefault()
    if (!termForm.name.trim()) { toast.error(t('paymentTerms.nameRequired')); return }

    setSavingTerm(true)
    try {
      const body = {
        name: termForm.name.trim(),
        invoicePortion: parseFloat(termForm.invoicePortion),
        dueDateBasedOn: termForm.dueDateBasedOn,
        creditDays: termForm.creditDays,
        discountType: termForm.discountType || null,
        discount: termForm.discount ? parseFloat(termForm.discount) : null,
        discountValidityDays: termForm.discountValidityDays ? parseInt(termForm.discountValidityDays) : null,
        description: termForm.description || null,
        isActive: termForm.isActive,
      }

      const url = editingTerm ? `/api/accounting/payment-terms/${editingTerm.id}` : '/api/accounting/payment-terms'
      const res = await fetch(url, {
        method: editingTerm ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingTerm ? t('paymentTerms.termUpdated') : t('paymentTerms.termCreated'))
        setShowTermModal(false)
        setEditingTerm(null)
        refreshTerms()
      } else {
        const data = await res.json()
        toast.error(data.error || t('paymentTerms.saveFailed'))
      }
    } catch {
      toast.error(t('paymentTerms.saveError'))
    } finally {
      setSavingTerm(false)
    }
  }

  async function handleDeleteTerm() {
    if (!deleteTerm) return
    setDeletingTerm(true)
    try {
      const res = await fetch(`/api/accounting/payment-terms/${deleteTerm.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('paymentTerms.termDeleted'))
        setDeleteTerm(null)
        refreshTerms()
      } else {
        const data = await res.json()
        toast.error(data.error || t('paymentTerms.deleteFailed'))
      }
    } catch {
      toast.error(t('paymentTerms.deleteError'))
    } finally {
      setDeletingTerm(false)
    }
  }

  // Template handlers
  function handleAddTemplate() {
    setEditingTemplate(null)
    setTemplateForm({ ...emptyTemplateForm, items: [{ paymentTermId: '', sortOrder: 1 }] })
    setShowTemplateModal(true)
  }

  async function handleEditTemplate(template: PaymentTermsTemplate) {
    setEditingTemplate(template)
    try {
      const res = await fetch(`/api/accounting/payment-terms-templates/${template.id}`)
      if (res.ok) {
        const data = await res.json()
        const payload = data.data || data
        setTemplateForm({
          name: payload.name,
          isActive: payload.isActive,
          items: payload.items?.length > 0
            ? payload.items.map((item: { paymentTermId: string; sortOrder: number }) => ({ paymentTermId: item.paymentTermId, sortOrder: item.sortOrder }))
            : [{ paymentTermId: '', sortOrder: 1 }],
        })
        setShowTemplateModal(true)
      }
    } catch {
      toast.error(t('paymentTerms.loadTemplateDetailsFailed'))
    }
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!templateForm.name.trim()) { toast.error(t('paymentTerms.nameRequired')); return }

    const validItems = templateForm.items.filter((item) => item.paymentTermId)
    if (validItems.length === 0) {
      toast.error(t('paymentTerms.atLeastOneTerm'))
      return
    }

    setSavingTemplate(true)
    try {
      const body = {
        name: templateForm.name.trim(),
        isActive: templateForm.isActive,
        items: validItems,
      }

      const url = editingTemplate
        ? `/api/accounting/payment-terms-templates/${editingTemplate.id}`
        : '/api/accounting/payment-terms-templates'

      const res = await fetch(url, {
        method: editingTemplate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingTemplate ? t('paymentTerms.templateUpdated') : t('paymentTerms.templateCreated'))
        setShowTemplateModal(false)
        setEditingTemplate(null)
        refreshTemplates()
      } else {
        const data = await res.json()
        toast.error(data.error || t('paymentTerms.saveFailed'))
      }
    } catch {
      toast.error(t('paymentTerms.templateSaveError'))
    } finally {
      setSavingTemplate(false)
    }
  }

  async function handleDeleteTemplate() {
    if (!deleteTemplate) return
    setDeletingTemplate(true)
    try {
      const res = await fetch(`/api/accounting/payment-terms-templates/${deleteTemplate.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('paymentTerms.templateDeleted'))
        setDeleteTemplate(null)
        refreshTemplates()
      } else {
        const data = await res.json()
        toast.error(data.error || t('paymentTerms.deleteFailed'))
      }
    } catch {
      toast.error(t('paymentTerms.templateDeleteError'))
    } finally {
      setDeletingTemplate(false)
    }
  }

  if (loading && terms.length === 0) {
    return <PageLoading text={t('paymentTerms.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('paymentTerms.title')}
      search={activeTab === 'terms' ? search : undefined}
      setSearch={activeTab === 'terms' ? setSearch : undefined}
      onRefresh={activeTab === 'terms' ? refreshTerms : refreshTemplates}
      searchPlaceholder={t('paymentTerms.searchPlaceholder')}
      actionContent={
        <button
          onClick={activeTab === 'terms' ? handleAddTerm : handleAddTemplate}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {activeTab === 'terms' ? t('paymentTerms.addTerm') : t('paymentTerms.addTemplate')}
        </button>
      }
    >
      {/* Tabs */}
      <div className="flex border-b border-pp-border bg-pp-surface px-4">
        <button
          onClick={() => setActiveTab('terms')}
          className={`min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'terms'
              ? 'border-pp-primary text-pp-primary'
              : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
          }`}
        >
          {t('paymentTerms.termsTab')}
        </button>
        <button
          onClick={() => setActiveTab('templates')}
          className={`min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'templates'
              ? 'border-pp-primary text-pp-primary'
              : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
          }`}
        >
          {t('paymentTerms.templatesTab')}
        </button>
      </div>

      {activeTab === 'terms' ? (
        <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t('paymentTerms.caption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.nameColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.portionColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.dueDateBasedOnColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.creditDaysColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.statusColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.actionsColumn')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {terms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                    <div className="flex flex-col items-center gap-2">
                      <Calendar size={32} className="text-pp-fg-muted" />
                      <p>{t('paymentTerms.noTerms')}</p>
                    </div>
                  </td>
                </tr>
              ) : (
                terms.map((term) => (
                  <tr
                    key={term.id}
                    onClick={() => handleEditTerm(term)}
                    className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">{term.name}</td>
                    <td className="px-3 py-2.5 text-end text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      <bdi dir="ltr">{term.invoicePortion}%</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      {dueDateBasedOnLabels[term.dueDateBasedOn] || term.dueDateBasedOn.replace(/_/g, ' ')}
                    </td>
                    <td className="px-3 py-2.5 text-end text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      <bdi dir="ltr">{term.creditDays}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <StatusBadge status={term.isActive ? 'active' : 'inactive'} size="sm" />
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => handleEditTerm(term)} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors">
                          <Pencil size={16} />
                        </button>
                        <button onClick={() => setDeleteTerm(term)} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t border-pp-border px-4 pagination-sticky"
          />
        </div>
      ) : (
        <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t('paymentTerms.templatesCaption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.nameColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.termsColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.statusColumn')}</th>
                <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentTerms.actionsColumn')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {templates.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-12 text-center text-pp-fg-muted">
                    <div className="flex flex-col items-center gap-2">
                      <FileText size={32} className="text-pp-fg-muted" />
                      <p>{t('paymentTerms.noTemplates')}</p>
                    </div>
                  </td>
                </tr>
              ) : (
                templates.map((template) => (
                  <tr
                    key={template.id}
                    onClick={() => handleEditTemplate(template)}
                    className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">{template.name}</td>
                    <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                        <bdi dir="ltr">{template.items?.length || 0}</bdi>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <StatusBadge status={template.isActive ? 'active' : 'inactive'} size="sm" />
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => handleEditTemplate(template)} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors">
                          <Pencil size={16} />
                        </button>
                        <button onClick={() => setDeleteTemplate(template)} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Term Modal */}
      {showTermModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-lg p-6 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingTerm ? t('paymentTerms.editTermTitle') : t('paymentTerms.addTermTitle')}
            </h2>
            <form onSubmit={handleSaveTerm} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.nameLabel')}</label>
                <input type="text" value={termForm.name} onChange={(e) => setTermForm({ ...termForm, name: e.target.value })} className={inputClass} placeholder={t('paymentTerms.namePlaceholder')} required />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.invoicePortionLabel')}</label>
                  <input type="number" step="0.01" min="0" max="100" value={termForm.invoicePortion} onChange={(e) => setTermForm({ ...termForm, invoicePortion: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.creditDaysLabel')}</label>
                  <input type="number" min="0" value={termForm.creditDays} onChange={(e) => setTermForm({ ...termForm, creditDays: parseInt(e.target.value) || 0 })} className={inputClass} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.dueDateBasedOnLabel')}</label>
                <select value={termForm.dueDateBasedOn} onChange={(e) => setTermForm({ ...termForm, dueDateBasedOn: e.target.value })} className={selectClass}>
                  <option value="days_after_invoice">{t('paymentTerms.dueDateBasedOn.days_after_invoice')}</option>
                  <option value="days_after_month_end">{t('paymentTerms.dueDateBasedOn.days_after_month_end')}</option>
                  <option value="months_after_month_end">{t('paymentTerms.dueDateBasedOn.months_after_month_end')}</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.discountTypeLabel')}</label>
                  <select value={termForm.discountType} onChange={(e) => setTermForm({ ...termForm, discountType: e.target.value })} className={selectClass}>
                    <option value="">{t('paymentTerms.discountTypes.none')}</option>
                    <option value="percentage">{t('paymentTerms.discountTypes.percentage')}</option>
                    <option value="amount">{t('paymentTerms.discountTypes.amount')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.discountLabel')}</label>
                  <input type="number" step="0.01" min="0" value={termForm.discount} onChange={(e) => setTermForm({ ...termForm, discount: e.target.value })} className={inputClass} placeholder="0.00" disabled={!termForm.discountType} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.validityLabel')}</label>
                  <input type="number" min="0" value={termForm.discountValidityDays} onChange={(e) => setTermForm({ ...termForm, discountValidityDays: e.target.value })} className={inputClass} disabled={!termForm.discountType} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.descriptionLabel')}</label>
                <textarea value={termForm.description} onChange={(e) => setTermForm({ ...termForm, description: e.target.value })} className={inputClass} rows={2} />
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="termActive" checked={termForm.isActive} onChange={(e) => setTermForm({ ...termForm, isActive: e.target.checked })} className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring" />
                <label htmlFor="termActive" className="text-sm text-pp-fg-soft">{t('paymentTerms.activeLabel')}</label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setShowTermModal(false); setEditingTerm(null) }} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">{t('common.cancel')}</button>
                <button type="submit" disabled={savingTerm} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                  {savingTerm && <Loader2 size={14} className="animate-spin" />}
                  {editingTerm ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Template Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-lg p-6 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingTemplate ? t('paymentTerms.editTemplateTitle') : t('paymentTerms.addTemplateTitle')}
            </h2>
            <form onSubmit={handleSaveTemplate} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('paymentTerms.nameLabel')}</label>
                <input type="text" value={templateForm.name} onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })} className={inputClass} placeholder={t('paymentTerms.templateNamePlaceholder')} required />
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="templateActive" checked={templateForm.isActive} onChange={(e) => setTemplateForm({ ...templateForm, isActive: e.target.checked })} className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring" />
                <label htmlFor="templateActive" className="text-sm text-pp-fg-soft">{t('paymentTerms.activeLabel')}</label>
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-pp-fg-soft">{t('paymentTerms.paymentTermsLabel')}</label>
                  <button
                    type="button"
                    onClick={() => setTemplateForm({ ...templateForm, items: [...templateForm.items, { paymentTermId: '', sortOrder: templateForm.items.length + 1 }] })}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                  >
                    <Plus size={14} /> {t('paymentTerms.addTermRow')}
                  </button>
                </div>
                <div className="space-y-2">
                  {templateForm.items.map((item, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <span className="text-xs text-pp-fg-muted w-6">{index + 1}.</span>
                      <select
                        value={item.paymentTermId}
                        onChange={(e) => {
                          const newItems = [...templateForm.items]
                          newItems[index] = { ...newItems[index], paymentTermId: e.target.value }
                          setTemplateForm({ ...templateForm, items: newItems })
                        }}
                        className={selectClass + ' flex-1'}
                      >
                        <option value="">{t('paymentTerms.selectTerm')}</option>
                        {allTerms.filter((term) => term.isActive).map((term) => (
                          <option key={term.id} value={term.id}>{term.name} ({term.invoicePortion}%)</option>
                        ))}
                      </select>
                      {templateForm.items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setTemplateForm({ ...templateForm, items: templateForm.items.filter((_, i) => i !== index) })}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setShowTemplateModal(false); setEditingTemplate(null) }} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">{t('common.cancel')}</button>
                <button type="submit" disabled={savingTemplate} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                  {savingTemplate && <Loader2 size={14} className="animate-spin" />}
                  {editingTemplate ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal isOpen={!!deleteTerm} onClose={() => setDeleteTerm(null)} onConfirm={handleDeleteTerm} title={t('paymentTerms.deleteTermTitle')} message={t('paymentTerms.deleteTermMessage', { name: deleteTerm?.name ?? '' })} confirmText={t('paymentTerms.deleteConfirmText')} variant="danger" processing={deletingTerm} />
      <ConfirmModal isOpen={!!deleteTemplate} onClose={() => setDeleteTemplate(null)} onConfirm={handleDeleteTemplate} title={t('paymentTerms.deleteTemplateTitle')} message={t('paymentTerms.deleteTemplateMessage', { name: deleteTemplate?.name ?? '' })} confirmText={t('paymentTerms.deleteConfirmText')} variant="danger" processing={deletingTemplate} />
    </ListPageLayout>
  )
}

export default function PaymentTermsPage() {
  return (
    <CompanyScopeGuard>
      <PaymentTermsPageInner />
    </CompanyScopeGuard>
  )
}