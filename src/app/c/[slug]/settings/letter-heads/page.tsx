'use client'

import { useState, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Home, ChevronRight, Plus, Star, Pencil, Trash2, Eye, Loader2, Sparkles, Check, ChevronDown } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Textarea } from '@ui-sdk/react/textarea'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AITemplateDesigner } from '@/components/print/AITemplateDesigner'
import { sanitizeHtml } from '@/lib/utils/sanitize-html'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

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
  const t = useTranslations('print')
  const tNav = useTranslations('nav')
  const { describe, describeStatus } = useErrorDisplay()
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

  /** The sentence of a refusal of the server, in the language of the screen. */
  function messageOf(body: unknown, status: number): string {
    const descriptor = resolveErrorDescriptor(body)
    return descriptor ? describe(descriptor) : describeStatus(status)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error(t('letterHeads.errorNameRequired'))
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
        toast.success(editingId ? t('letterHeads.successUpdated') : t('letterHeads.successCreated'))
        setShowModal(false)
        resetForm()
        fetchLetterHeads()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('letterHeads.errorSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm(t('letterHeads.deleteConfirm'))) return
    setDeleting(id)
    try {
      const res = await fetch(`/api/letter-heads/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('letterHeads.successDeleted'))
        fetchLetterHeads()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('letterHeads.errorDelete'))
    } finally {
      setDeleting(null)
    }
  }

  async function handleSetDefault(id: string) {
    try {
      const res = await fetch(`/api/letter-heads/${id}/set-default`, { method: 'POST' })
      if (res.ok) {
        toast.success(t('letterHeads.successDefaultUpdated'))
        fetchLetterHeads()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('letterHeads.errorSetDefault'))
    }
  }

  const alignmentItems = useMemo(
    () => [
      { value: 'left', label: t('letterHeads.alignmentLeft') },
      { value: 'center', label: t('letterHeads.alignmentCenter') },
      { value: 'right', label: t('letterHeads.alignmentRight') },
    ],
    [t]
  )

  return (
    <div className="space-y-4 p-4 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <nav aria-label={tNav('breadcrumb')} className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label={tNav('labels.dashboard')}>
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-accent">{tNav('settings')}</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('letterHeads.title')}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">{t('letterHeads.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">{t('letterHeads.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowAIDesigner(true)}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium"
          >
            <Sparkles size={14} className="text-pp-accent" />
            {t('letterHeads.designWithAi')}
          </Button>
          <Button
            type="button"
            onClick={openCreate}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium"
          >
            <Plus size={14} />
            {t('letterHeads.newLetterHead')}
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
          <p className="text-pp-fg-muted">{t('letterHeads.empty')}</p>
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
                      <span className="px-2 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded-full">{t('letterHeads.defaultBadge')}</span>
                    )}
                  </div>
                  <p className="text-sm text-pp-fg-muted">
                    {t('letterHeads.summary', {
                      alignment: alignmentItems.find((item) => item.value === lh.alignment)?.label ?? lh.alignment,
                      headerHeight: lh.headerHeight,
                      footerHeight: lh.footerHeight,
                    })}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                {!lh.isDefault && (
                  <button
                    type="button"
                    onClick={() => handleSetDefault(lh.id)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-warning transition-colors"
                    title={t('letterHeads.setDefault')}
                    aria-label={t('letterHeads.setDefault')}
                  >
                    <Star size={16} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEdit(lh)}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-accent transition-colors"
                  title={t('letterHeads.edit')}
                  aria-label={t('letterHeads.edit')}
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(lh.id)}
                  disabled={deleting === lh.id}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-danger transition-colors disabled:opacity-50"
                  title={t('letterHeads.delete')}
                  aria-label={t('letterHeads.delete')}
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
        title={editingId ? t('letterHeads.modalEditTitle') : t('letterHeads.modalNewTitle')}
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => { setShowModal(false); resetForm() }}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm"
            >
              {t('preview.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {editingId ? t('printTemplates.update') : t('printTemplates.create')}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field name="name" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldName')}</FieldLabel>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={hierarchyStyles.input}
                placeholder={t('letterHeads.fieldNamePlaceholder')}
              />
            </Field>
            <Field name="alignment" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldAlignment')}</FieldLabel>
              <Select
                items={alignmentItems}
                value={form.alignment}
                onValueChange={(nextValue) => setForm({ ...form, alignment: (nextValue ?? 'center') as 'left' | 'center' | 'right' })}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('letterHeads.fieldAlignment')} />
                  <ChevronDown size={14} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {alignmentItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                      className={hierarchyStyles.selectItem}
                    >
                      <span className="flex-1 truncate">{item.label}</span>
                      <SelectItemIndicator className="text-pp-accent">
                        <Check size={14} aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field name="headerHtml" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldHeaderHtml')}</FieldLabel>
            <Textarea
              value={form.headerHtml}
              onValueChange={(value) => setForm({ ...form, headerHtml: value })}
              className={hierarchyStyles.input}
              rows={3}
              placeholder={t('letterHeads.headerHtmlPlaceholder')}
            />
          </Field>

          <Field name="headerImage" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldHeaderImage')}</FieldLabel>
            <Input
              value={form.headerImage}
              onChange={(e) => setForm({ ...form, headerImage: e.target.value })}
              className={hierarchyStyles.input}
              placeholder={t('letterHeads.headerImagePlaceholder')}
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field name="headerHeight" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldHeaderHeight')}</FieldLabel>
              <Input
                type="number"
                value={form.headerHeight}
                onChange={(e) => setForm({ ...form, headerHeight: parseInt(e.target.value) || 60 })}
                className={hierarchyStyles.input}
                min={0}
                max={150}
              />
            </Field>
            <Field name="footerHeight" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldFooterHeight')}</FieldLabel>
              <Input
                type="number"
                value={form.footerHeight}
                onChange={(e) => setForm({ ...form, footerHeight: parseInt(e.target.value) || 30 })}
                className={hierarchyStyles.input}
                min={0}
                max={100}
              />
            </Field>
          </div>

          <Field name="footerHtml" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldFooterHtml')}</FieldLabel>
            <Textarea
              value={form.footerHtml}
              onValueChange={(value) => setForm({ ...form, footerHtml: value })}
              className={hierarchyStyles.input}
              rows={2}
              placeholder={t('letterHeads.footerHtmlPlaceholder')}
            />
          </Field>

          <Field name="footerImage" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('letterHeads.fieldFooterImage')}</FieldLabel>
            <Input
              value={form.footerImage}
              onChange={(e) => setForm({ ...form, footerImage: e.target.value })}
              className={hierarchyStyles.input}
              placeholder={t('letterHeads.footerImagePlaceholder')}
            />
          </Field>

          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2">
            <Checkbox
              checked={form.isDefault}
              onCheckedChange={(checked) => setForm({ ...form, isDefault: checked === true })}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check size={12} aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span className="text-sm text-pp-fg-soft">{t('letterHeads.setDefaultLetterHead')}</span>
          </label>

          {/* Live Preview */}
          {(form.headerHtml || form.headerImage || form.footerHtml || form.footerImage) && (
            <div>
              <span className="block text-sm font-medium text-pp-fg-soft mb-2">{t('letterHeads.preview')}</span>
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
                    <img src={form.headerImage} alt={t('letterHeadsPage.headerAlt')} className="max-h-16 inline-block" />
                  )}
                  {form.headerHtml && (
                    // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                    <div className="text-sm text-gray-700" dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.headerHtml) }} />
                  )}
                </div>
                {/* Body placeholder */}
                {/* eslint-disable-next-line custom-rules/no-raw-palette -- print colour */}
                <div className="text-center text-gray-400 text-sm py-6">
                  {t('letterHeads.documentPlaceholder')}
                </div>
                {/* Footer */}
                <div
                  // eslint-disable-next-line custom-rules/no-raw-palette -- print colour
                  className="border-t border-dashed border-gray-300 pt-2 mt-4"
                  style={{ minHeight: form.footerHeight / 3, textAlign: form.alignment }}
                >
                  {form.footerImage && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={form.footerImage} alt={t('letterHeadsPage.footerAlt')} className="max-h-12 inline-block" />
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
        companyName={tenantName || t('letterHeadsPage.companyFallback')}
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
