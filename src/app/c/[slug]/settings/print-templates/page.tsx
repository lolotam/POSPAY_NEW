'use client'

import { useState, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Home, ChevronRight, Plus, Star, Pencil, Trash2, Loader2, FileText, Sparkles, Check, ChevronDown } from 'lucide-react'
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
import { PAPER_SIZES } from '@/lib/print/types'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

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

/** The document types a print template can be made for. */
const DOCUMENT_TYPES = [
  'receipt',
  'work_order',
  'estimate',
  'invoice',
  'purchase_order',
  'purchase_invoice',
  'stock_transfer',
] as const

/** The value of the letter head that means "no letter head". */
const NO_LETTER_HEAD = '__none__'

export default function PrintTemplatesPage() {
  const { tenantSlug, tenantName } = useCompany()
  const t = useTranslations('print')
  const tNav = useTranslations('nav')
  const { describe, describeStatus } = useErrorDisplay()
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

  function openEdit(tpl: PrintTemplate) {
    setForm({
      name: tpl.name,
      documentType: tpl.documentType,
      letterHeadId: tpl.letterHeadId || '',
      paperSize: tpl.paperSize,
      orientation: tpl.orientation,
      margins: tpl.margins || { top: 10, right: 10, bottom: 10, left: 10 },
      showLogo: tpl.showLogo,
      showHeader: tpl.showHeader,
      showFooter: tpl.showFooter,
      customCss: tpl.customCss || '',
      isDefault: tpl.isDefault,
    })
    setEditingId(tpl.id)
    setShowModal(true)
  }

  /** The sentence of a refusal of the server, in the language of the screen. */
  function messageOf(body: unknown, status: number): string {
    const descriptor = resolveErrorDescriptor(body)
    return descriptor ? describe(descriptor) : describeStatus(status)
  }

  async function handleSave() {
    if (!form.name.trim()) { toast.error(t('printTemplates.errorNameRequired')); return }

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
        toast.success(editingId ? t('printTemplates.successUpdated') : t('printTemplates.successCreated'))
        setShowModal(false)
        resetForm()
        fetchData()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('printTemplates.errorSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm(t('printTemplates.deleteConfirm'))) return
    try {
      const res = await fetch(`/api/print-templates/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('printTemplates.successDeleted'))
        fetchData()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('printTemplates.errorDelete'))
    }
  }

  async function handleSetDefault(id: string) {
    try {
      const res = await fetch(`/api/print-templates/${id}/set-default`, { method: 'POST' })
      if (res.ok) {
        toast.success(t('printTemplates.successDefaultUpdated'))
        fetchData()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(messageOf(err, res.status))
      }
    } catch {
      toast.error(t('printTemplates.errorSetDefault'))
    }
  }

  const filtered = filterDocType ? templates.filter((tpl) => tpl.documentType === filterDocType) : templates

  const documentTypeItems = useMemo(
    () => DOCUMENT_TYPES.map((value) => ({
      value,
      label: t(`documentTypes.${value}` as Parameters<typeof t>[0]),
    })),
    [t]
  )

  const letterHeadItems = useMemo(
    () => [
      { value: NO_LETTER_HEAD, label: t('printTemplates.letterHeadNone') },
      ...letterHeads.map((lh) => ({
        value: lh.id,
        label: lh.isDefault
          ? `${lh.name}${t('printTemplates.letterHeadDefaultSuffix')}`
          : lh.name,
      })),
    ],
    [letterHeads, t]
  )

  const paperSizeItems = useMemo(
    () => Object.entries(PAPER_SIZES).map(([value, { label }]) => ({
      value,
      label: t(`paperSizes.${value}` as Parameters<typeof t>[0]) || label,
    })),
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
        <Link href={`/c/${tenantSlug}/settings`} className="inline-flex items-center min-h-[44px] xl:min-h-0 hover:text-pp-accent">{tNav('settings')}</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('printTemplates.title')}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-pp-fg">{t('printTemplates.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">{t('printTemplates.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowAIDesigner(true)}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium"
          >
            <Sparkles size={14} className="text-pp-accent" />
            {t('printTemplates.designWithAi')}
          </Button>
          <Button
            type="button"
            onClick={() => { resetForm(); setShowModal(true) }}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium"
          >
            <Plus size={14} />
            {t('printTemplates.newTemplate')}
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
          {t('printTemplates.filterAll')}
        </button>
        {documentTypeItems.map((item) => (
          <button
            type="button"
            key={item.value}
            onClick={() => setFilterDocType(item.value)}
            className={`min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm rounded-full border transition-colors ${filterDocType === item.value ? 'bg-pp-accent-soft border-pp-accent text-pp-accent-soft-fg' : 'border-pp-border-strong text-pp-fg-soft hover:bg-pp-surface-2'}`}
          >
            {item.label}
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
          <p className="text-pp-fg-muted">{t('printTemplates.empty')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((tpl) => {
            const docLabel = t(`documentTypes.${tpl.documentType}` as Parameters<typeof t>[0]) || tpl.documentType
            return (
              <div key={tpl.id} className="bg-pp-surface rounded border border-pp-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 bg-pp-info-soft rounded flex items-center justify-center">
                    <FileText size={18} className="text-pp-info" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-pp-fg">{tpl.name}</span>
                      <span className="px-2 py-0.5 text-xs bg-pp-surface-2 text-pp-fg-soft rounded">{docLabel}</span>
                      {tpl.isDefault && (
                        <span className="px-2 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded-full">{t('printTemplates.defaultBadge')}</span>
                      )}
                    </div>
                    <p className="text-sm text-pp-fg-muted">
                      {paperSizeItems.find((size) => size.value === tpl.paperSize)?.label || tpl.paperSize} | {tpl.orientation}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  {!tpl.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(tpl.id)}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-warning transition-colors"
                      title={t('printTemplates.setDefault')}
                      aria-label={t('printTemplates.setDefault')}
                    >
                      <Star size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(tpl)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-accent transition-colors"
                    title={t('printTemplates.edit')}
                    aria-label={t('printTemplates.edit')}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(tpl.id)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-danger transition-colors"
                    title={t('printTemplates.delete')}
                    aria-label={t('printTemplates.delete')}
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
        title={editingId ? t('printTemplates.modalEditTitle') : t('printTemplates.modalNewTitle')}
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
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldName')}</FieldLabel>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={hierarchyStyles.input}
                placeholder={t('printTemplates.fieldNamePlaceholder')}
              />
            </Field>
            <Field name="documentType" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldDocumentType')}</FieldLabel>
              <Select
                items={documentTypeItems}
                value={form.documentType}
                onValueChange={(nextValue) => setForm({ ...form, documentType: nextValue ?? 'receipt' })}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('printTemplates.fieldDocumentType')} />
                  <ChevronDown size={14} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {documentTypeItems.map((item) => (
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

          <Field name="letterHeadId" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldLetterHead')}</FieldLabel>
            <Select
              items={letterHeadItems}
              value={form.letterHeadId || NO_LETTER_HEAD}
              onValueChange={(nextValue) => setForm({ ...form, letterHeadId: nextValue === NO_LETTER_HEAD ? '' : (nextValue ?? '') })}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger}>
                <SelectValue placeholder={t('printTemplates.letterHeadNone')} />
                <ChevronDown size={14} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {letterHeadItems.map((item) => (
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field name="paperSize" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldPaperSize')}</FieldLabel>
              <Select
                items={paperSizeItems}
                value={form.paperSize}
                onValueChange={(nextValue) => setForm({ ...form, paperSize: nextValue ?? 'a4' })}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('printTemplates.fieldPaperSize')} />
                  <ChevronDown size={14} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {paperSizeItems.map((item) => (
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
            <Field name="orientation" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldOrientation')}</FieldLabel>
              <Select
                items={[
                  { value: 'portrait', label: t('printTemplates.portrait') },
                  { value: 'landscape', label: t('printTemplates.landscape') },
                ]}
                value={form.orientation}
                onValueChange={(nextValue) => setForm({ ...form, orientation: nextValue ?? 'portrait' })}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('printTemplates.fieldOrientation')} />
                  <ChevronDown size={14} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  <SelectItem value="portrait" label={t('printTemplates.portrait')} className={hierarchyStyles.selectItem}>
                    <span className="flex-1 truncate">{t('printTemplates.portrait')}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                  <SelectItem value="landscape" label={t('printTemplates.landscape')} className={hierarchyStyles.selectItem}>
                    <span className="flex-1 truncate">{t('printTemplates.landscape')}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field name="margins" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldMargins')}</FieldLabel>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                <Input
                  key={side}
                  aria-label={t(`printTemplates.margin${side[0].toUpperCase()}${side.slice(1)}` as Parameters<typeof t>[0])}
                  type="number"
                  value={form.margins[side]}
                  onChange={(e) => setForm({ ...form, margins: { ...form.margins, [side]: parseInt(e.target.value) || 0 } })}
                  min={0}
                  className={hierarchyStyles.input}
                />
              ))}
            </div>
          </Field>

          <div className="space-y-2">
            <span className="block text-sm font-medium text-pp-fg-soft">{t('printTemplates.displayOptions')}</span>
            {([
              { key: 'showLogo', label: t('printTemplates.showLogo') },
              { key: 'showHeader', label: t('printTemplates.showHeader') },
              { key: 'showFooter', label: t('printTemplates.showFooter') },
              { key: 'isDefault', label: t('printTemplates.setDefaultForType') },
            ] as const).map(({ key, label }) => (
              <label key={key} className="min-h-[44px] xl:min-h-0 flex items-center gap-2">
                <Checkbox
                  checked={form[key]}
                  onCheckedChange={(checked) => setForm({ ...form, [key]: checked === true })}
                  className={touchCheckbox}
                >
                  <CheckboxIndicator className={touchCheckboxMark}>
                    <Check size={12} aria-hidden="true" />
                  </CheckboxIndicator>
                </Checkbox>
                <span className="text-sm text-pp-fg-soft">{label}</span>
              </label>
            ))}
          </div>

          <Field name="customCss" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>{t('printTemplates.fieldCustomCss')}</FieldLabel>
            <Textarea
              value={form.customCss}
              onValueChange={(value) => setForm({ ...form, customCss: value })}
              className={`${hierarchyStyles.input} font-mono text-xs`}
              rows={3}
              placeholder={t('printTemplates.customCssPlaceholder')}
            />
          </Field>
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
