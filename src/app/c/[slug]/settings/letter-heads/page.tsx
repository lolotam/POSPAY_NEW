'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { Home, ChevronRight, Plus, Star, Pencil, Trash2, Eye, Loader2, Sparkles } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AITemplateDesigner } from '@/components/print/AITemplateDesigner'
import { sanitizeHtml } from '@/lib/utils/sanitize-html'

interface LetterHead {
  id: string
  name: string
  isDefault: boolean
  headerHtml: string | null
  footerHtml: string | null
  headerImage: string | null
  footerImage: string | null
  headerHeight: number
  footerHeight: number
  alignment: 'left' | 'center' | 'right'
  isActive: boolean
  createdAt: string
}

export default function LetterHeadsPage() {
  const { tenantSlug, tenantName } = useCompany()
  const [letterHeads, setLetterHeads] = useState<LetterHead[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [showAIDesigner, setShowAIDesigner] = useState(false)

  // Form state
  const [form, setForm] = useState({
    name: '',
    headerHtml: '',
    footerHtml: '',
    headerImage: '',
    footerImage: '',
    headerHeight: 60,
    footerHeight: 30,
    alignment: 'center' as 'left' | 'center' | 'right',
    isDefault: false,
  })

  const fetchLetterHeads = useCallback(async () => {
    try {
      const res = await fetch('/api/letter-heads')
      if (res.ok) {
        const data = await res.json()
        setLetterHeads(data)
      }
    } catch (err) {
      console.error('Failed to load letter heads:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useRealtimeData(fetchLetterHeads, { entityType: 'letter-head' })

  function resetForm() {
    setForm({
      name: '',
      headerHtml: '',
      footerHtml: '',
      headerImage: '',
      footerImage: '',
      headerHeight: 60,
      footerHeight: 30,
      alignment: 'center',
      isDefault: false,
    })
    setEditingId(null)
  }

  function openCreate() {
    resetForm()
    setShowModal(true)
  }

  function openEdit(lh: LetterHead) {
    setForm({
      name: lh.name,
      headerHtml: lh.headerHtml || '',
      footerHtml: lh.footerHtml || '',
      headerImage: lh.headerImage || '',
      footerImage: lh.footerImage || '',
      headerHeight: lh.headerHeight,
      footerHeight: lh.footerHeight,
      alignment: lh.alignment,
      isDefault: lh.isDefault,
    })
    setEditingId(lh.id)
    setShowModal(true)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error('Name is required')
      return
    }

    setSaving(true)
    try {
      const url = editingId ? `/api/letter-heads/${editingId}` : '/api/letter-heads'
      const method = editingId ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })

      if (res.ok) {
        toast.success(editingId ? 'Letter head updated' : 'Letter head created')
        setShowModal(false)
        resetForm()
        fetchLetterHeads()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to save')
      }
    } catch {
      toast.error('Error saving letter head')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this letter head?')) return
    setDeleting(id)
    try {
      const res = await fetch(`/api/letter-heads/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success('Letter head deleted')
        fetchLetterHeads()
      } else {
        toast.error('Failed to delete')
      }
    } catch {
      toast.error('Error deleting')
    } finally {
      setDeleting(null)
    }
  }

  async function handleSetDefault(id: string) {
    try {
      const res = await fetch(`/api/letter-heads/${id}/set-default`, { method: 'POST' })
      if (res.ok) {
        toast.success('Default letter head updated')
        fetchLetterHeads()
      }
    } catch {
      toast.error('Error setting default')
    }
  }

  const inputClass = 'min-h-[44px] xl:min-h-0 w-full border border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent'

  return (
    <div className="space-y-4 p-4 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label="Dashboard">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-accent">Settings</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Letter Heads</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">Letter Heads</h1>
          <p className="text-sm text-pp-fg-muted mt-1">Configure company branding for printed documents</p>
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
            onClick={openCreate}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Plus size={14} />
            New Letter Head
          </Button>
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <Loader2 size={24} className="animate-spin mx-auto text-pp-fg-muted" />
        </div>
      ) : letterHeads.length === 0 ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <p className="text-pp-fg-muted">No letter heads configured. Create one to add branding to your printed documents.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {letterHeads.map((lh) => (
            <div key={lh.id} className="bg-pp-surface rounded border border-pp-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-pp-surface-2 rounded flex items-center justify-center text-pp-fg-muted">
                  <Eye size={18} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-pp-fg">{lh.name}</span>
                    {lh.isDefault && (
                      <span className="px-2 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded-full">Default</span>
                    )}
                  </div>
                  <p className="text-sm text-pp-fg-muted">
                    {lh.alignment} aligned | Header: {lh.headerHeight}mm | Footer: {lh.footerHeight}mm
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                {!lh.isDefault && (
                  <button
                    type="button"
                    onClick={() => handleSetDefault(lh.id)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-warning transition-colors"
                    title="Set as default"
                    aria-label="Set as default"
                  >
                    <Star size={16} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEdit(lh)}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-accent transition-colors"
                  title="Edit"
                  aria-label="Edit"
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(lh.id)}
                  disabled={deleting === lh.id}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-danger transition-colors disabled:opacity-50"
                  title="Delete"
                  aria-label="Delete"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => { if (!saving) { setShowModal(false); resetForm() } }}
        title={editingId ? 'Edit Letter Head' : 'New Letter Head'}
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
                placeholder="e.g. Standard Header"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Alignment</label>
              <select
                value={form.alignment}
                onChange={(e) => setForm({ ...form, alignment: e.target.value as 'left' | 'center' | 'right' })}
                className={inputClass}
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Header HTML</label>
            <textarea
              value={form.headerHtml}
              onChange={(e) => setForm({ ...form, headerHtml: e.target.value })}
              className={inputClass}
              rows={3}
              placeholder="Company name, address, contact info..."
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Header Image URL</label>
            <Input
              value={form.headerImage}
              onChange={(e) => setForm({ ...form, headerImage: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder="https://... or /uploads/logos/..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Header Height (mm)</label>
              <Input
                type="number"
                value={form.headerHeight}
                onChange={(e) => setForm({ ...form, headerHeight: parseInt(e.target.value) || 60 })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                min={0}
                max={150}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">Footer Height (mm)</label>
              <Input
                type="number"
                value={form.footerHeight}
                onChange={(e) => setForm({ ...form, footerHeight: parseInt(e.target.value) || 30 })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                min={0}
                max={100}
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Footer HTML</label>
            <textarea
              value={form.footerHtml}
              onChange={(e) => setForm({ ...form, footerHtml: e.target.value })}
              className={inputClass}
              rows={2}
              placeholder="Terms, thank you message, website..."
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Footer Image URL</label>
            <Input
              value={form.footerImage}
              onChange={(e) => setForm({ ...form, footerImage: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full border-pp-border-strong rounded px-3 py-2 text-sm bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder="https://... or /uploads/..."
            />
          </div>

          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
              className="rounded border-pp-border-strong accent-pp-accent"
            />
            <span className="text-sm text-pp-fg-soft">Set as default letter head</span>
          </label>

          {/* Live Preview */}
          {(form.headerHtml || form.headerImage || form.footerHtml || form.footerImage) && (
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-2">Preview</label>
              {/* eslint-disable-next-line custom-rules/no-raw-palette -- print colour */}
              <div className="border border-pp-border-strong rounded bg-white p-4" style={{ minHeight: 200 }}>
                {/* Header */}
                <div
                  // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                  className="border-b border-dashed border-gray-300 pb-2 mb-4"
                  style={{ minHeight: form.headerHeight / 3, textAlign: form.alignment }}
                >
                  {form.headerImage && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={form.headerImage} alt="Header" className="max-h-16 inline-block" />
                  )}
                  {form.headerHtml && (
                    // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                    <div className="text-sm text-gray-700" dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.headerHtml) }} />
                  )}
                </div>
                {/* Body placeholder */}
                {/* eslint-disable-next-line custom-rules/no-raw-palette -- print colour */}
                <div className="text-center text-gray-400 text-sm py-6">
                  [Document content will appear here]
                </div>
                {/* Footer */}
                <div
                  // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                  className="border-t border-dashed border-gray-300 pt-2 mt-4"
                  style={{ minHeight: form.footerHeight / 3, textAlign: form.alignment }}
                >
                  {form.footerImage && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={form.footerImage} alt="Footer" className="max-h-12 inline-block" />
                  )}
                  {form.footerHtml && (
                    // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                    <div className="text-xs text-gray-500" dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.footerHtml) }} />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* AI Designer Modal */}
      <AITemplateDesigner
        mode="letterhead"
        companyName={tenantName || 'My Business'}
        isOpen={showAIDesigner}
        onClose={() => setShowAIDesigner(false)}
        onApplyLetterhead={(design) => {
          setForm({
            name: design.name,
            headerHtml: design.headerHtml,
            footerHtml: design.footerHtml,
            headerImage: '',
            footerImage: '',
            headerHeight: design.headerHeight,
            footerHeight: design.footerHeight,
            alignment: 'center',
            isDefault: false,
          })
          setEditingId(null)
          setShowModal(true)
        }}
      />
    </div>
  )
}
