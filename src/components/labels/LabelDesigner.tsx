'use client'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Save, ZoomIn, ZoomOut, Grid3x3, Eye, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { LabelElement, LabelTemplate, LabelShape } from '@/lib/labels/types'
import { ElementToolbox } from './ElementToolbox'
import { LabelCanvas } from './LabelCanvas'
import { ElementProperties } from './ElementProperties'
import { LabelPreview } from './LabelPreview'
import { useUnsavedChangesWarning } from '@/hooks'
import { toast } from '@/components/ui/toast'

interface PresetData {
  name: string
  description: string
  widthMm: number
  heightMm: number
  labelShape: LabelShape
  cornerRadius: number | null
  elements: LabelElement[]
}

interface LabelDesignerProps {
  templateId?: string
  initialData?: LabelTemplate
  presetData?: PresetData
  tenantSlug: string
}

const ZOOM_LEVELS = [0.5, 0.75, 1, 1.5, 2, 3]

export function LabelDesigner({ templateId, initialData, presetData, tenantSlug }: LabelDesignerProps) {
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  const src = presetData || initialData
  const [name, setName] = useState(src?.name || t('labels.designer.defaultName'))
  const [description, setDescription] = useState(src?.description || '')
  const [widthMm, setWidthMm] = useState(src ? Number(src.widthMm) : 50)
  const [heightMm, setHeightMm] = useState(src ? Number(src.heightMm) : 25)
  const [labelShape, setLabelShape] = useState<LabelShape>((src?.labelShape as LabelShape) || 'rectangle')
  const [cornerRadius, setCornerRadius] = useState<number | null>(src?.cornerRadius ?? null)
  const [elements, setElements] = useState<LabelElement[]>(src?.elements || [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [showGrid, setShowGrid] = useState(true)
  const [showPreview, setShowPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [isDirty, setIsDirty] = useState(false)
  const [history, setHistory] = useState<LabelElement[][]>([])
  const [codeWord, setCodeWord] = useState<string>('')

  useUnsavedChangesWarning(isDirty)

  // Fetch code word from tenant label settings
  useEffect(() => {
    fetch('/api/label-settings')
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.json() })
      .then(data => setCodeWord(data.codeWord || ''))
      .catch(() => {})
  }, [])

  const selectedElement = elements.find(el => el.id === selectedId) || null

  function pushHistory() {
    setHistory(prev => [...prev.slice(-20), elements.map(el => ({ ...el }))])
  }

  function undo() {
    if (history.length === 0) return
    const prev = history[history.length - 1]
    setHistory(h => h.slice(0, -1))
    setElements(prev)
    setIsDirty(true)
  }

  const handleAddElement = useCallback((element: LabelElement) => {
    pushHistory()
    setElements(prev => [...prev, element])
    setSelectedId(element.id)
    setIsDirty(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements])

  const handleUpdateElement = useCallback((id: string, updates: Partial<LabelElement>) => {
    setElements(prev => prev.map(el => el.id === id ? { ...el, ...updates } as LabelElement : el))
    setIsDirty(true)
  }, [])

  const handleChangeElement = useCallback((updated: LabelElement) => {
    pushHistory()
    setElements(prev => prev.map(el => el.id === updated.id ? updated : el))
    setIsDirty(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements])

  const handleDeleteElement = useCallback(() => {
    if (!selectedId) return
    pushHistory()
    setElements(prev => prev.filter(el => el.id !== selectedId))
    setSelectedId(null)
    setIsDirty(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, elements])

  const handleDuplicateElement = useCallback(() => {
    if (!selectedId) return
    const el = elements.find(e => e.id === selectedId)
    if (!el) return
    pushHistory()
    const newEl = { ...el, id: `el-${Date.now()}-dup`, x: el.x + 2, y: el.y + 2 }
    setElements(prev => [...prev, newEl])
    setSelectedId(newEl.id)
    setIsDirty(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, elements])

  // Keyboard shortcuts
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        handleDeleteElement()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'd') {
        e.preventDefault()
        handleDuplicateElement()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault()
        undo()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleDeleteElement, handleDuplicateElement])

  async function handleSave() {
    setSaving(true)
    try {
      const body = {
        name,
        description: description || undefined,
        widthMm,
        heightMm,
        labelShape,
        cornerRadius: labelShape === 'rounded-rectangle' ? cornerRadius : undefined,
        elements,
      }

      const url = templateId ? `/api/label-templates/${templateId}` : '/api/label-templates'
      const method = templateId ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(t('labels.designer.savedToast'))
        setIsDirty(false)

        // If creating new, redirect to edit page
        if (!templateId && data.id) {
          window.location.href = `/c/${tenantSlug}/settings/label-templates/${data.id}`
        }
      } else {
        const err = await res.json().catch(() => null)
        toast.error(err?.error || t('labels.designer.saveFailed'))
      }
    } catch {
      toast.error(t('labels.designer.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const zoomIndex = ZOOM_LEVELS.indexOf(zoom)

  return (
    <div className="flex flex-col min-h-[calc(100dvh-8rem)] lg:h-[calc(100dvh-8rem)]">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 px-4 py-2 border-b border-pp-border bg-pp-surface">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
          <Input
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setIsDirty(true) }}
            className="h-auto min-h-[44px] xl:min-h-0 text-[16px] sm:text-[16px] md:text-lg font-semibold border-none shadow-none focus-visible:ring-2 focus-visible:ring-pp-ring bg-transparent dark:bg-transparent text-pp-fg placeholder:text-pp-fg-muted w-full sm:w-64 px-1"
            placeholder={t('labels.designer.templateNamePlaceholder')}
            aria-label={t('labels.designer.templateNamePlaceholder')}
          />
          <Input
            type="text"
            value={description}
            onChange={(e) => { setDescription(e.target.value); setIsDirty(true) }}
            className="h-auto min-h-[44px] xl:min-h-0 text-[16px] sm:text-[16px] md:text-sm text-pp-fg-muted border-none shadow-none focus-visible:ring-2 focus-visible:ring-pp-ring bg-transparent dark:bg-transparent placeholder:text-pp-fg-muted w-full sm:w-48 px-1"
            placeholder={t('labels.designer.descriptionPlaceholder')}
            aria-label={t('labels.designer.descriptionPlaceholder')}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={undo}
            disabled={history.length === 0}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft disabled:opacity-30 rounded"
            title={t('labels.designer.undo')}
            aria-label={t('labels.designer.undo')}
          >
            <Undo2 size={16} className="rtl:-scale-x-100" />
          </Button>
          <div className="flex items-center gap-1 border border-pp-border rounded px-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => { if (zoomIndex > 0) setZoom(ZOOM_LEVELS[zoomIndex - 1]) }}
              disabled={zoomIndex <= 0}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft disabled:opacity-30"
              aria-label={t('labels.designer.zoomOut')}
            >
              <ZoomOut size={14} />
            </Button>
            <span className="text-xs text-pp-fg-soft w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => { if (zoomIndex < ZOOM_LEVELS.length - 1) setZoom(ZOOM_LEVELS[zoomIndex + 1]) }}
              disabled={zoomIndex >= ZOOM_LEVELS.length - 1}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft disabled:opacity-30"
              aria-label={t('labels.designer.zoomIn')}
            >
              <ZoomIn size={14} />
            </Button>
          </div>
          <button
            type="button"
            onClick={() => setShowGrid(!showGrid)}
            aria-pressed={showGrid}
            className={`inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 rounded ${showGrid ? 'bg-pp-accent-soft text-pp-accent-soft-fg ring-1 ring-pp-accent' : 'text-pp-fg-muted hover:text-pp-fg-soft'}`}
            title={t('labels.designer.toggleGrid')}
            aria-label={t('labels.designer.toggleGrid')}
          >
            <Grid3x3 size={16} />
          </button>
          <button
            type="button"
            onClick={() => setShowPreview(!showPreview)}
            aria-pressed={showPreview}
            className={`inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 rounded ${showPreview ? 'bg-pp-accent-soft text-pp-accent-soft-fg ring-1 ring-pp-accent' : 'text-pp-fg-muted hover:text-pp-fg-soft'}`}
            title={t('labels.designer.togglePreview')}
            aria-label={t('labels.designer.togglePreview')}
          >
            <Eye size={16} />
          </button>
          <Button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            <Save size={14} />
            {saving ? t('common.saving') : tCommon('save')}
          </Button>
        </div>
      </div>

      {/* Main content */}
      <div className="flex flex-col lg:flex-row flex-1 lg:overflow-hidden">
        <div className="order-2 lg:order-1 lg:flex lg:overflow-hidden">
          <ElementToolbox
            widthMm={widthMm}
            heightMm={heightMm}
            labelShape={labelShape}
            cornerRadius={cornerRadius}
            onWidthChange={(w) => { setWidthMm(w); setIsDirty(true) }}
            onHeightChange={(h) => { setHeightMm(h); setIsDirty(true) }}
            onShapeChange={(s) => { setLabelShape(s); setIsDirty(true) }}
            onCornerRadiusChange={(r) => { setCornerRadius(r); setIsDirty(true) }}
            onAddElement={handleAddElement}
          />
        </div>

        <div className="order-1 lg:order-2 flex-1 flex flex-col min-w-0 lg:overflow-hidden">
          <LabelCanvas
            widthMm={widthMm}
            heightMm={heightMm}
            labelShape={labelShape}
            cornerRadius={cornerRadius}
            elements={elements}
            selectedId={selectedId}
            zoom={zoom}
            showGrid={showGrid}
            onSelectElement={setSelectedId}
            onUpdateElement={handleUpdateElement}
            codeWord={codeWord}
          />

          {/* Preview panel */}
          {showPreview && (
            <div className="border-t border-pp-border p-4 bg-pp-surface-2 overflow-x-auto">
              <h4 className="text-xs font-semibold text-pp-fg-muted uppercase mb-2">{t('labels.designer.previewSample')}</h4>
              <LabelPreview
                template={{ widthMm, heightMm, elements, labelShape, cornerRadius }}
                codeWord={codeWord}
                maxWidth={400}
              />
            </div>
          )}
        </div>

        <div className="order-3 lg:flex lg:overflow-hidden">
          <ElementProperties
            element={selectedElement}
            onChange={handleChangeElement}
            onDelete={handleDeleteElement}
            onDuplicate={handleDuplicateElement}
            codeWord={codeWord}
          />
        </div>
      </div>
    </div>
  )
}
