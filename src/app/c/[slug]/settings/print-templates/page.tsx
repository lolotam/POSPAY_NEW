'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { Home, ChevronRight, Plus, Star, Pencil, Trash2, Loader2, FileText, Sparkles } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AITemplateDesigner } from '@/components/print/AITemplateDesigner'
import { PAPER_SIZES, type PaperSize } from '@/lib/print/types'

interface PrintTemplate {
  id: string
  name: string
  documentType: string
  letterHeadId: string | null
  paperSize: string
  orientation: string
  margins: { top: number; right: number; bottom: number; left: number } | null
  showLogo: boolean
  showHeader: boolean
  showFooter: boolean
  customCss: string | null
  headerFields: string[] | null
  bodyFields: string[] | null
  footerFields: string[] | null
  isDefault: boolean
  isActive: boolean
}

interface LetterHead {
  id: string
  name: string
  isDefault: boolean
}

const DOCUMENT_TYPES = [
  { value: 'receipt', label: 'Receipt' },
  { value: 'work_order', label: 'Work Order' },
  { value: 'estimate', label: 'Estimate' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'purchase_order', label: 'Purchase Order' },
  { value: 'purchase_invoice', label: 'Purchase Invoice' },
  { value: 'stock_transfer', label: 'Stock Transfer' },
]

export default function PrintTemplatesPage() {
  const { tenantSlug, tenantName } = useCompany()
  const [templates, setTemplates] = useState<PrintTemplate[]>([])
  const [letterHeads, setLetterHeads] = useState<LetterHead[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [filterDocType, setFilterDocType] = useState('')
  const [showAIDesigner, setShowAIDesigner] = useState(false)

  const [form, setForm] = useState({
    name: '',
    documentType: 'receipt',
    letterHeadId: '',
    paperSize: 'a4',
    orientation: 'portrait',
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
    showLogo: true,
    showHeader: true,
    showFooter: true,
    customCss: '',
    isDefault: false,
  })

  const fetchData = useCallback(async () => {
    try {
      const [templatesRes, lhRes] = await Promise.all([
        fetch('/api/print-templates'),
        fetch('/api/letter-heads'),
      ])
      if (templatesRes.ok) setTemplates(await templatesRes.json())
      if (lhRes.ok) setLetterHeads(await lhRes.json())
    } catch (err) {
      console.error('Failed to load data:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useRealtimeData(fetchData, { entityType: 'print-template' })

  function resetForm() {
    setForm({
      name: '',
      documentType: 'receipt',
      letterHeadId: '',
      paperSize: 'a4',
      orientation: 'portrait',
      margins: { top: 10, right: 10, bottom: 10, left: 10 },
      showLogo: true,
      showHeader: true,
      showFooter: true,
      customCss: '',
      isDefault: false,
    })
    setEditingId(null)
  }

  function openEdit(t: PrintTemplate) {
    setForm({
      name: t.name,
      documentType: t.documentType,
      letterHeadId: t.letterHeadId || '',
      paperSize: t.paperSize,
      orientation: t.orientation,
      margins: t.margins || { top: 10, right: 10, bottom: 10, left: 10 },
      showLogo: t.showLogo,
      showHeader: t.showHeader,
      showFooter: t.showFooter,
      customCss: t.customCss || '',
      isDefault: t.isDefault,
    })
    setEditingId(t.id)
    setShowModal(true)
  }

  async function handleSave() {
    if (!form.name.trim()) { toast.error('Name is required'); return }

    setSaving(true)
    try {
      const url = editingId ? `/api/print-templates/${editingId}` : '/api/print-templates'
      const method = editingId ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          letterHeadId: form.letterHeadId || null,
        }),
      })

      if (res.ok) {
        toast.success(editingId ? 'Template updated' : 'Template created')
        setShowModal(false)
        resetForm()
        fetchData()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to save')
      }
    } catch {
      toast.error('Error saving template')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this template?')) return
    try {
      const res = await fetch(`/api/print-templates/${id}`, { method: 'DELETE' })
      if (res.ok) { toast.success('Deleted'); fetchData() }
    } catch { toast.error('Error deleting') }
  }

  async function handleSetDefault(id: string) {
    try {
      const res = await fetch(`/api/print-templates/${id}/set-default`, { method: 'POST' })
      if (res.ok) { toast.success('Default updated'); fetchData() }
    } catch { toast.error('Error setting default') }
  }

  const filtered = filterDocType ? templates.filter((t) => t.documentType === filterDocType) : templates

  const inputClass = 'min-h-[44px] xl:min-h-0 w-full border border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent'

  return (
    <div className="space-y-4 p-4 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label="Dashboard"><Home size={14} /></Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-accent">Settings</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Print Templates</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">Print Templates</h1>
          <p className="text-sm text-pp-fg-muted mt-1">Configure print layouts for different document types</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAIDesigner(true)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 text-sm font-medium rounded transition-colors"
          >
            <Sparkles size={14} className="text-pp-accent" />
            Design with AI
          </button>
          <Button
            type="button"
            onClick={() => { resetForm(); setShowModal(true) }}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Plus size={14} />
            New Template
          </Button>
        </div>
      </div>

      {/* Filter */}
      <div className="flex gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setFilterDocType('')}
          className={`min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm rounded-full border transition-colors ${!filterDocType ? 'bg-pp-accent-soft border-pp-accent text-pp-accent-soft-fg' : 'border-pp-border-strong text-pp-fg-soft hover:bg-pp-surface-2'}`}
        >
          All
        </button>
        {DOCUMENT_TYPES.map((dt) => (
          <button
            type="button"
            key={dt.value}
            onClick={() => setFilterDocType(dt.value)}
            className={`min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm rounded-full border transition-colors ${filterDocType === dt.value ? 'bg-pp-accent-soft border-pp-accent text-pp-accent-soft-fg' : 'border-pp-border-strong text-pp-fg-soft hover:bg-pp-surface-2'}`}
          >
            {dt.label}
          </button>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <Loader2 size={24} className="animate-spin mx-auto text-pp-fg-muted" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <p className="text-pp-fg-muted">No print templates found. Create one to customize your print layouts.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((t) => {
            const docLabel = DOCUMENT_TYPES.find((d) => d.value === t.documentType)?.label || t.documentType
            return (
              <div key={t.id} className="bg-pp-surface rounded border border-pp-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 bg-pp-info-soft rounded flex items-center justify-center">
                    <FileText size={18} className="text-pp-info" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-pp-fg">{t.name}</span>
                      <span className="px-2 py-0.5 text-xs bg-pp-surface-2 text-pp-fg-soft rounded">{docLabel}</span>
                      {t.isDefault && (
                        <span className="px-2 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded-full">Default</span>
                      )}
                    </div>
                    <p className="text-sm text-pp-fg-muted">
                      {PAPER_SIZES[t.paperSize as PaperSize]?.label || t.paperSize} | {t.orientation}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  {!t.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(t.id)}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-warning transition-colors"
                      title="Set as default"
                      aria-label="Set as default"
                    >
                      <Star size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(t)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-accent transition-colors"
                    title="Edit"
                    aria-label="Edit"
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(t.id)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-danger transition-colors"
                    title="Delete"
                    aria-label="Delete"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => { if (!saving) { setShowModal(false); resetForm() } }}
        title={editingId ? 'Edit Print Template' : 'New Print Template'}
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => { setShowModal(false); resetForm() }}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 text-sm"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 transition-colors"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {editingId ? 'Update' : 'Create'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder="e.g. Standard Invoice"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Document Type</label>
              <select value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })} className={inputClass}>
                {DOCUMENT_TYPES.map((dt) => (
                  <option key={dt.value} value={dt.value}>{dt.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Letter Head</label>
            <select value={form.letterHeadId} onChange={(e) => setForm({ ...form, letterHeadId: e.target.value })} className={inputClass}>
              <option value="">None</option>
              {letterHeads.map((lh) => (
                <option key={lh.id} value={lh.id}>{lh.name}{lh.isDefault ? ' (Default)' : ''}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Paper Size</label>
              <select value={form.paperSize} onChange={(e) => setForm({ ...form, paperSize: e.target.value })} className={inputClass}>
                {Object.entries(PAPER_SIZES).map(([key, { label }]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Orientation</label>
              <select value={form.orientation} onChange={(e) => setForm({ ...form, orientation: e.target.value })} className={inputClass}>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-2">Margins (mm)</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                <div key={side}>
                  <label className="block text-xs text-pp-fg-muted mb-1 capitalize">{side}</label>
                  <Input
                    type="number"
                    value={form.margins[side]}
                    onChange={(e) => setForm({ ...form, margins: { ...form.margins, [side]: parseInt(e.target.value) || 0 } })}
                    min={0}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-medium text-pp-fg-soft">Display Options</label>
            {[
              { key: 'showLogo', label: 'Show Logo' },
              { key: 'showHeader', label: 'Show Header' },
              { key: 'showFooter', label: 'Show Footer' },
              { key: 'isDefault', label: 'Set as default for this document type' },
            ].map(({ key, label }) => (
              <label key={key} className="min-h-[44px] xl:min-h-0 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form[key as keyof typeof form] as boolean}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                  className="rounded border-pp-border-strong accent-pp-accent"
                />
                <span className="text-sm text-pp-fg-soft">{label}</span>
              </label>
            ))}
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Custom CSS (Advanced)</label>
            <textarea
              value={form.customCss}
              onChange={(e) => setForm({ ...form, customCss: e.target.value })}
              className={`${inputClass} font-mono text-xs`}
              rows={3}
              placeholder=".print-content { font-size: 10px; }"
            />
          </div>
        </div>
      </Modal>

      {/* AI Designer Modal */}
      <AITemplateDesigner
        mode="print-template"
        companyName={tenantName || 'My Business'}
        documentType={filterDocType || 'receipt'}
        isOpen={showAIDesigner}
        onClose={() => setShowAIDesigner(false)}
        onApplyTemplate={(design) => {
          setForm(prev => ({
            ...prev,
            name: design.name,
            customCss: design.customCss,
          }))
          setEditingId(null)
          setShowModal(true)
        }}
      />
    </div>
  )
}
