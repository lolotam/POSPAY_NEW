'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { useSession } from 'next-auth/react'
import { X, Plus, Check, RotateCcw, GripVertical, Maximize2, ArrowLeft } from 'lucide-react'
import type { WorkspaceConfig, WorkspaceBlock, WorkspaceBlockType, MetricValues } from '@/lib/workspace/types'
import { getIcon } from './icon-map'
import { getMetricKeys, getChartKeys, getQuickListKeys } from './add-block-options'
import { usePermission } from '@/hooks/usePermission'

// Block renderer - imported lazily to avoid circular deps
import { HeadingBlock } from './blocks/HeadingBlock'
import { ParagraphBlock } from './blocks/ParagraphBlock'
import { NumberCardBlock } from './blocks/NumberCardBlock'
import { ShortcutBlock } from './blocks/ShortcutBlock'
import { ChartBlock } from './blocks/ChartBlock'
import { QuickListBlock } from './blocks/QuickListBlock'
import { CardBlock } from './blocks/CardBlock'
import { SpacerBlock } from './blocks/SpacerBlock'

// --- Types ---

interface WorkspaceCustomizerProps {
  config: WorkspaceConfig
  localizeBlock: (block: WorkspaceBlock) => WorkspaceBlock
  onSave: (blocks: WorkspaceBlock[]) => void
  onCancel: () => void
  onReset: () => void
  metrics?: MetricValues
  metricsLoading?: boolean
  basePath?: string
  colorScheme?: string
  renderSettingsContent?: (section: string) => React.ReactNode
}

interface DragState {
  draggedIdx: number | null
  dropTargetIdx: number | null
  dropSide: 'before' | 'after'
}

interface ResizeState {
  index: number
  startX: number
  startColSpan: number
  colUnit: number
  startEdge: number
  isRtl: boolean
}

// --- Helpers ---

function getColSpanClass(colSpan?: number): string {
  if (!colSpan || colSpan === 12) return ''
  const classes: Record<number, string> = {
    2: 'sm:col-span-2',
    3: 'sm:col-span-3',
    4: 'sm:col-span-4',
    5: 'sm:col-span-5',
    6: 'sm:col-span-6',
    7: 'sm:col-span-7',
    8: 'sm:col-span-8',
    9: 'sm:col-span-9',
    10: 'sm:col-span-10',
    11: 'sm:col-span-11',
  }
  return classes[colSpan] || ''
}

function getBlockLabel(
  block: WorkspaceBlock,
  t: ReturnType<typeof useTranslations<'workspace'>>,
): string {
  switch (block.type) {
    case 'heading':
      return block.data.text
    case 'paragraph':
      return block.data.text.slice(0, 40) + (block.data.text.length > 40 ? '...' : '')
    case 'number_card':
      return block.data.label
    case 'shortcut':
      return t('customizer.blockLabels.shortcuts', {
        count: block.data.shortcuts.length,
        countText: String(block.data.shortcuts.length),
      })
    case 'chart':
      return block.data.title
    case 'quick_list':
      return block.data.title
    case 'card':
      return block.data.title
    case 'spacer':
      return t('customizer.blockLabels.spacer', { height: block.data.height || 16 })
    case 'settings_content':
      return block.data.section.replace(/_/g, ' ')
    default:
      return ''
  }
}

// --- Main Component ---

export function WorkspaceCustomizer({
  config,
  localizeBlock,
  onSave,
  onCancel,
  onReset,
  metrics = {},
  metricsLoading = false,
  basePath = '',
  colorScheme = 'blue',
  renderSettingsContent,
}: WorkspaceCustomizerProps) {
  const t = useTranslations('workspace')
  const [blocks, setBlocks] = useState<WorkspaceBlock[]>([...config.blocks])
  const [showAddPanel, setShowAddPanel] = useState(false)
  const [dragState, setDragState] = useState<DragState>({
    draggedIdx: null,
    dropTargetIdx: null,
    dropSide: 'before',
  })
  const [resizeState, setResizeState] = useState<ResizeState | null>(null)
  const [resizingColSpan, setResizingColSpan] = useState<number | null>(null)

  const gridRef = useRef<HTMLDivElement>(null)

  const Icon = getIcon(config.icon)

  // --- Drag and Drop ---

  const handleDragStart = useCallback((e: React.DragEvent, idx: number) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(idx))
    // Small timeout so the browser captures the drag image before opacity change
    setTimeout(() => {
      setDragState((prev) => ({ ...prev, draggedIdx: idx }))
    }, 0)
  }, [])

  const handleDragOver = useCallback(
    (e: React.DragEvent, idx: number) => {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'

      if (dragState.draggedIdx === null || dragState.draggedIdx === idx) return

      // Determine before/after based on cursor position relative to element center
      const rect = e.currentTarget.getBoundingClientRect()
      const midY = rect.top + rect.height / 2
      const side: 'before' | 'after' = e.clientY < midY ? 'before' : 'after'

      setDragState((prev) => ({
        ...prev,
        dropTargetIdx: idx,
        dropSide: side,
      }))
    },
    [dragState.draggedIdx]
  )

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      const { draggedIdx, dropTargetIdx, dropSide } = dragState
      if (draggedIdx === null || dropTargetIdx === null) return
      if (draggedIdx === dropTargetIdx) return

      setBlocks((prev) => {
        const newBlocks = [...prev]
        const [dragged] = newBlocks.splice(draggedIdx, 1)
        // Calculate insert position after removal
        let insertIdx = dropTargetIdx
        if (draggedIdx < dropTargetIdx) {
          insertIdx -= 1 // Adjust for the removed item
        }
        if (dropSide === 'after') {
          insertIdx += 1
        }
        newBlocks.splice(insertIdx, 0, dragged)
        return newBlocks
      })

      setDragState({ draggedIdx: null, dropTargetIdx: null, dropSide: 'before' })
    },
    [dragState]
  )

  const handleDragEnd = useCallback(() => {
    setDragState({ draggedIdx: null, dropTargetIdx: null, dropSide: 'before' })
  }, [])

  // --- Resize ---

  const handleResizeStart = useCallback(
    (e: React.PointerEvent, idx: number) => {
      e.preventDefault()
      e.stopPropagation()

      const gridEl = gridRef.current
      if (!gridEl) return

      const gridWidth = gridEl.getBoundingClientRect().width
      const colUnit = gridWidth / 12
      const blockEl = (e.currentTarget as HTMLElement).parentElement
      if (!blockEl) return

      const isRtl =
        getComputedStyle(gridEl).direction === 'rtl' ||
        gridEl.closest('[dir]')?.getAttribute('dir')?.toLowerCase() === 'rtl'
      const rect = blockEl.getBoundingClientRect()
      const startEdge = isRtl ? rect.right : rect.left
      const currentColSpan = blocks[idx].colSpan || 12

      setResizeState({
        index: idx,
        startX: e.clientX,
        startColSpan: currentColSpan,
        colUnit,
        startEdge,
        isRtl,
      })
      setResizingColSpan(currentColSpan)

      // Capture pointer for smooth tracking
      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    },
    [blocks]
  )

  const handleResizeMove = useCallback(
    (e: React.PointerEvent) => {
      if (!resizeState) return

      const { startEdge, isRtl, colUnit } = resizeState
      const mouseX = e.clientX
      const widthFromStart = isRtl ? startEdge - mouseX : mouseX - startEdge
      let newColSpan = Math.round(widthFromStart / colUnit)
      newColSpan = Math.max(2, Math.min(12, newColSpan))

      setResizingColSpan(newColSpan)
      setBlocks((prev) => {
        const newBlocks = [...prev]
        newBlocks[resizeState.index] = { ...newBlocks[resizeState.index], colSpan: newColSpan }
        return newBlocks
      })
    },
    [resizeState]
  )

  const handleResizeEnd = useCallback(() => {
    setResizeState(null)
    setResizingColSpan(null)
  }, [])

  // Apply cursor style to body during resize
  useEffect(() => {
    if (resizeState) {
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
      return () => {
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
  }, [resizeState])

  // --- Block Operations ---

  const removeBlock = useCallback((index: number) => {
    setBlocks((prev) => prev.filter((_, i) => i !== index))
  }, [])

  const addBlock = useCallback((block: WorkspaceBlock) => {
    setBlocks((prev) => [...prev, block])
    setShowAddPanel(false)
  }, [])

  // --- Block Content Renderer ---

  const renderBlockContent = useCallback(
    (block: WorkspaceBlock) => {
      switch (block.type) {
        case 'heading':
          return <HeadingBlock block={block} />
        case 'paragraph':
          return <ParagraphBlock block={block} />
        case 'number_card':
          return <NumberCardBlock block={block} metrics={metrics} loading={metricsLoading} />
        case 'shortcut':
          return <ShortcutBlock block={block} metrics={metrics} colorScheme={colorScheme} />
        case 'chart':
          return <ChartBlock block={block} />
        case 'quick_list':
          return <QuickListBlock block={block} basePath={basePath} />
        case 'card':
          return <CardBlock block={block} />
        case 'spacer':
          return <SpacerBlock block={block} />
        case 'settings_content':
          if (renderSettingsContent) {
            return <>{renderSettingsContent(block.data.section)}</>
          }
          return (
            <div className="p-4 bg-pp-surface-2 rounded border border-dashed border-pp-border text-sm text-pp-fg-muted">
              {t('customizer.settingsSection', { section: block.data.section.replace(/_/g, ' ') })}
            </div>
          )
        default:
          return null
      }
    },
    [metrics, metricsLoading, colorScheme, basePath, renderSettingsContent, t]
  )

  // --- Render ---

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between p-4 bg-pp-info-soft rounded-2xl border border-pp-info">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line react-hooks/static-components */}
          <Icon className="w-5 h-5 text-pp-primary" />
          <div>
            <h2 className="font-semibold text-pp-info">
              {t('customizer.title', { title: config.title })}
            </h2>
            <p className="text-sm text-pp-primary">
              {t('customizer.subtitle')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onReset}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('customizer.reset')}
          </button>
          <button
            onClick={onCancel}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            {t('customizer.cancel')}
          </button>
          <button
            onClick={() => onSave(blocks)}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            {t('customizer.save')}
          </button>
        </div>
      </div>

      {/* Visual Grid Editor */}
      <div ref={gridRef} className="grid grid-cols-12 gap-4">
        {blocks.map((block, index) => {
          const displayBlock = localizeBlock(block)
          const isDragged = dragState.draggedIdx === index
          const isDropTarget = dragState.dropTargetIdx === index
          const isResizing = resizeState?.index === index

          return (
            <div
              key={block.id}
              className={`col-span-12 ${getColSpanClass(block.colSpan)} relative group transition-opacity ${
                isDragged ? 'opacity-40' : ''
              }`}
              onDragOver={(e) => handleDragOver(e, index)}
              onDrop={handleDrop}
            >
              {/* Drop indicator - before */}
              {isDropTarget && dragState.dropSide === 'before' && (
                <div className="absolute -top-2 start-0 end-0 h-1 bg-pp-primary rounded-full z-20" />
              )}

              {/* Editable block wrapper */}
              <div
                className={`relative rounded-md border-2 transition-colors ${
                  isResizing
                    ? 'border-pp-primary ring-2 ring-pp-ring'
                    : 'border-transparent group-hover:border-pp-primary'
                }`}
              >
                {/* Live block content (non-interactive) */}
                <div className="pointer-events-none select-none">
                  {renderBlockContent(displayBlock)}
                </div>

                {/* Hover overlay controls */}
                <div className="absolute inset-0 rounded-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                  {/* Top bar with drag handle + label + delete */}
                  <div className="absolute top-0 start-0 end-0 flex items-center justify-between px-1 py-0.5 pointer-events-auto">
                    {/* Drag handle */}
                    <div
                      draggable
                      onDragStart={(e) => handleDragStart(e, index)}
                      onDragEnd={handleDragEnd}
                      className="flex items-center gap-1 px-1.5 py-0.5 bg-pp-surface/90 rounded shadow-sm border border-pp-border cursor-grab active:cursor-grabbing"
                      title={t('customizer.dragToReorder')}
                    >
                      <GripVertical className="w-3.5 h-3.5 text-pp-fg-muted" />
                      <span className="text-[10px] font-medium text-pp-fg-muted max-w-[120px] truncate">
                        {getBlockLabel(displayBlock, t)}
                      </span>
                    </div>

                    {/* Delete button */}
                    <button
                      onClick={() => removeBlock(index)}
                      className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 bg-pp-surface/90 rounded shadow-sm border border-pp-border text-pp-fg-muted hover:text-pp-danger hover:border-pp-danger transition-colors"
                      title={t('customizer.removeBlock')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Resize handle on the block's trailing edge */}
                <div className="absolute top-0 -end-1 w-3 h-full cursor-col-resize opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-10"
                  onPointerDown={(e) => handleResizeStart(e, index)}
                  onPointerMove={handleResizeMove}
                  onPointerUp={handleResizeEnd}
                  title={t('customizer.dragToResize')}
                >
                  <div className="w-1 h-8 bg-pp-info rounded-full" />
                </div>

                {/* ColSpan badge - shown during resize or hover */}
                <div
                  className={`absolute -bottom-1 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 px-1.5 py-0.5 text-[10px] font-bold rounded shadow-sm z-20 transition-opacity ${
                    isResizing
                      ? 'opacity-100 bg-pp-primary text-pp-primary-fg'
                      : 'opacity-0 group-hover:opacity-100 bg-pp-surface text-pp-fg-muted border border-pp-border'
                  }`}
                >
                  <span className="flex items-center gap-0.5">
                    <Maximize2 className="w-2.5 h-2.5" />
                    {isResizing ? resizingColSpan : (block.colSpan || 12)}/12
                  </span>
                </div>
              </div>

              {/* Drop indicator - after */}
              {isDropTarget && dragState.dropSide === 'after' && (
                <div className="absolute -bottom-2 start-0 end-0 h-1 bg-pp-primary rounded-full z-20" />
              )}
            </div>
          )
        })}
      </div>

      {/* Add Block Button / Panel */}
      {!showAddPanel ? (
        <button
          onClick={() => setShowAddPanel(true)}
          className="min-h-[44px] xl:min-h-0 w-full flex items-center justify-center gap-2 p-4 border-2 border-dashed border-pp-border rounded-md text-pp-fg-muted hover:border-pp-info hover:text-pp-info hover:bg-pp-info-soft/50 transition-colors"
        >
          <Plus className="w-5 h-5" />
          <span className="text-sm font-medium">{t('customizer.addBlock')}</span>
        </button>
      ) : (
        <AddBlockPanel onAdd={addBlock} onClose={() => setShowAddPanel(false)} />
      )}
    </div>
  )
}

// ============================================
// ADD BLOCK PANEL (kept from original)
// ============================================

interface AddBlockPanelProps {
  onAdd: (block: WorkspaceBlock) => void
  onClose: () => void
}

function AddBlockPanel({ onAdd, onClose }: AddBlockPanelProps) {
  const t = useTranslations('workspace')
  const [selectedType, setSelectedType] = useState<WorkspaceBlockType | null>(null)

  // Form state for different block types
  const [label, setLabel] = useState('')
  const [metricKey, setMetricKey] = useState('')
  const [chartKey, setChartKey] = useState('')
  const [listKey, setListKey] = useState('')
  const [text, setText] = useState('')
  const [color, setColor] = useState('blue')
  const [icon, setIcon] = useState('Package')
  const [href, setHref] = useState('')
  const [chartType, setChartType] = useState<'bar' | 'line' | 'pie' | 'doughnut'>('bar')
  const [colSpan, setColSpan] = useState(12)

  const blockTypes: Array<{ type: WorkspaceBlockType; label: string; description: string }> = [
    { type: 'number_card', label: t('customizer.addPanel.types.number_card.label'), description: t('customizer.addPanel.types.number_card.description') },
    { type: 'chart', label: t('customizer.addPanel.types.chart.label'), description: t('customizer.addPanel.types.chart.description') },
    { type: 'quick_list', label: t('customizer.addPanel.types.quick_list.label'), description: t('customizer.addPanel.types.quick_list.description') },
    { type: 'shortcut', label: t('customizer.addPanel.types.shortcut.label'), description: t('customizer.addPanel.types.shortcut.description') },
    { type: 'card', label: t('customizer.addPanel.types.card.label'), description: t('customizer.addPanel.types.card.description') },
    { type: 'heading', label: t('customizer.addPanel.types.heading.label'), description: t('customizer.addPanel.types.heading.description') },
    { type: 'paragraph', label: t('customizer.addPanel.types.paragraph.label'), description: t('customizer.addPanel.types.paragraph.description') },
    { type: 'spacer', label: t('customizer.addPanel.types.spacer.label'), description: t('customizer.addPanel.types.spacer.description') },
  ]

  const handleAdd = () => {
    const id = `block_${Date.now()}`
    let block: WorkspaceBlock | null = null

    switch (selectedType) {
      case 'number_card':
        if (!metricKey || !label) return
        block = { id, type: 'number_card', colSpan, data: { label, metricKey, color, href: href || '/', icon } }
        break
      case 'chart':
        if (!chartKey || !label) return
        block = { id, type: 'chart', colSpan, data: { title: label, chartKey, chartType, color } }
        break
      case 'quick_list':
        if (!listKey || !label) return
        block = { id, type: 'quick_list', colSpan, data: { title: label, listKey, limit: 5, href: href || '/' } }
        break
      case 'heading':
        if (!text) return
        block = { id, type: 'heading', colSpan, data: { text, level: 3 } }
        break
      case 'paragraph':
        if (!text) return
        block = { id, type: 'paragraph', colSpan, data: { text } }
        break
      case 'spacer':
        block = { id, type: 'spacer', colSpan: 12, data: { height: 16 } }
        break
      case 'card':
        if (!label) return
        block = { id, type: 'card', colSpan, data: { title: label, links: [] } }
        break
      case 'shortcut':
        block = { id, type: 'shortcut', colSpan: 12, data: { shortcuts: [] } }
        break
    }

    if (block) onAdd(block)
  }

  // The appointments belong to the module of the service center: the option
  // of their card is hidden from the companies that do not own the module and
  // from the persons that do not manage the appointments.
  const { data: session } = useSession()
  const canManageAppointments = usePermission('manageAppointments')
  const metricOptions = getMetricKeys({
    businessType: session?.user?.businessType,
    canManageAppointments,
  })
  const chartOptions = getChartKeys()
  const listOptions = getQuickListKeys()

  const colorOptions = ['blue', 'green', 'red', 'purple', 'amber', 'violet', 'emerald', 'slate']
  const iconOptions = ['Package', 'ShoppingCart', 'Users', 'Wrench', 'Calendar', 'FileText', 'Receipt', 'Truck', 'Warehouse', 'AlertTriangle', 'Clock', 'Car', 'DollarSign', 'TrendingUp', 'Star'] as const

  return (
    <div className="bg-pp-surface border border-pp-border rounded-md p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">{t('customizer.addPanel.title')}</h3>
        <button onClick={onClose} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 hover:bg-pp-surface-2 rounded">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Block type selection */}
      {!selectedType ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {blockTypes.map((bt) => (
            <button
              key={bt.type}
              onClick={() => setSelectedType(bt.type)}
              className="min-h-[44px] xl:min-h-0 p-3 border border-pp-border rounded text-start hover:border-pp-info hover:bg-pp-info-soft/50 transition-colors"
            >
              <p className="text-sm font-medium">{bt.label}</p>
              <p className="text-xs text-pp-fg-muted mt-0.5">{bt.description}</p>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <button
            onClick={() => setSelectedType(null)}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1 text-xs text-pp-primary hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:-scale-x-100" />
            {t('customizer.addPanel.backToTypes')}
          </button>

          {/* Number Card config */}
          {selectedType === 'number_card' && (
            <>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.metric')}</label>
                <select value={metricKey} onChange={(e) => setMetricKey(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm">
                  <option value="">{t('customizer.addPanel.selectMetric')}</option>
                  {metricOptions.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.label')}</label>
                <input value={label} onChange={(e) => setLabel(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder={t('customizer.addPanel.cardLabel')} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.color')}</label>
                  <select value={color} onChange={(e) => setColor(e.target.value)} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    {colorOptions.map((c) => <option key={c} value={c}>{t(`customizer.addPanel.colors.${c}` as Parameters<typeof t>[0])}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.icon')}</label>
                  <select value={icon} onChange={(e) => setIcon(e.target.value)} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    {iconOptions.map((i) => <option key={i} value={i}>{t(`workspaceCustomizer.icons.${i}`)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.width')}</label>
                  <select value={colSpan} onChange={(e) => setColSpan(Number(e.target.value))} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    <option value={3}>{t('customizer.addPanel.cols', { count: 3 })}</option>
                    <option value={4}>{t('customizer.addPanel.cols', { count: 4 })}</option>
                    <option value={6}>{t('customizer.addPanel.cols', { count: 6 })}</option>
                    <option value={12}>{t('customizer.addPanel.fullWidth')}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.linkHref')}</label>
                <input value={href} onChange={(e) => setHref(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder="/items" />
              </div>
            </>
          )}

          {/* Chart config */}
          {selectedType === 'chart' && (
            <>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.chartData')}</label>
                <select value={chartKey} onChange={(e) => setChartKey(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm">
                  <option value="">{t('customizer.addPanel.selectChart')}</option>
                  {chartOptions.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.titleField')}</label>
                <input value={label} onChange={(e) => setLabel(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder={t('customizer.addPanel.chartTitle')} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.type')}</label>
                  <select value={chartType} onChange={(e) => setChartType(e.target.value as typeof chartType)} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    <option value="bar">{t('customizer.addPanel.chartTypes.bar')}</option>
                    <option value="line">{t('customizer.addPanel.chartTypes.line')}</option>
                    <option value="pie">{t('customizer.addPanel.chartTypes.pie')}</option>
                    <option value="doughnut">{t('customizer.addPanel.chartTypes.doughnut')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.color')}</label>
                  <select value={color} onChange={(e) => setColor(e.target.value)} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    {colorOptions.map((c) => <option key={c} value={c}>{t(`customizer.addPanel.colors.${c}` as Parameters<typeof t>[0])}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.width')}</label>
                  <select value={colSpan} onChange={(e) => setColSpan(Number(e.target.value))} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                    <option value={4}>{t('customizer.addPanel.cols', { count: 4 })}</option>
                    <option value={6}>{t('customizer.addPanel.cols', { count: 6 })}</option>
                    <option value={8}>{t('customizer.addPanel.cols', { count: 8 })}</option>
                    <option value={12}>{t('customizer.addPanel.fullWidth')}</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {/* Quick List config */}
          {selectedType === 'quick_list' && (
            <>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.listData')}</label>
                <select value={listKey} onChange={(e) => setListKey(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm">
                  <option value="">{t('customizer.addPanel.selectList')}</option>
                  {listOptions.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.titleField')}</label>
                <input value={label} onChange={(e) => setLabel(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder={t('customizer.addPanel.listTitle')} />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.viewAllLink')}</label>
                <input value={href} onChange={(e) => setHref(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder="/sales" />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.width')}</label>
                <select value={colSpan} onChange={(e) => setColSpan(Number(e.target.value))} className="w-full px-2 py-2 border border-pp-border-strong rounded text-sm">
                  <option value={6}>{t('customizer.addPanel.cols', { count: 6 })}</option>
                  <option value={12}>{t('customizer.addPanel.fullWidth')}</option>
                </select>
              </div>
            </>
          )}

          {/* Heading / Paragraph config */}
          {(selectedType === 'heading' || selectedType === 'paragraph') && (
            <div>
              <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.text')}</label>
              <input value={text} onChange={(e) => setText(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder={t('customizer.addPanel.enterText')} />
            </div>
          )}

          {/* Spacer - no config needed */}
          {selectedType === 'spacer' && (
            <p className="text-sm text-pp-fg-muted">{t('customizer.addPanel.spacerHint')}</p>
          )}

          {/* Shortcuts and Cards start empty, user can edit them later */}
          {(selectedType === 'shortcut' || selectedType === 'card') && (
            <p className="text-sm text-pp-fg-muted">
              {selectedType === 'shortcut' ? t('customizer.addPanel.shortcutHint') : t('customizer.addPanel.cardHint')}
            </p>
          )}

          {selectedType === 'card' && (
            <div>
              <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('customizer.addPanel.titleField')}</label>
              <input value={label} onChange={(e) => setLabel(e.target.value)} className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm" placeholder={t('customizer.addPanel.groupTitle')} />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              onClick={() => setSelectedType(null)}
              className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-3 py-1.5 text-sm text-pp-fg-soft border border-pp-border rounded hover:bg-pp-surface-2"
            >
              {t('customizer.addPanel.back')}
            </button>
            <button
              onClick={handleAdd}
              className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-1.5 text-sm font-medium text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover"
            >
              {t('customizer.addPanel.add')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
