'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { RefreshCw, Settings2, Loader2 } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { useRealtimeData, useModuleAccess } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { useMyScope } from '@/hooks/useMyScope'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { WorkspaceConfig, WorkspaceBlock, MetricValues } from '@/lib/workspace/types'
import { stripBasePathFromBlocks, toRelativeHref } from '@/lib/workspace/shortcut-catalog'
import { HeadingBlock } from './blocks/HeadingBlock'
import { ParagraphBlock } from './blocks/ParagraphBlock'
import { NumberCardBlock } from './blocks/NumberCardBlock'
import { ShortcutBlock } from './blocks/ShortcutBlock'
import { ChartBlock } from './blocks/ChartBlock'
import { QuickListBlock } from './blocks/QuickListBlock'
import { CardBlock } from './blocks/CardBlock'
import { SpacerBlock } from './blocks/SpacerBlock'
import { WorkspaceCustomizer } from './WorkspaceCustomizer'
import { ShortcutPickerModal } from './ShortcutPickerModal'
import { workspaceDefaultDisplay } from './default-display'
import { usePageReadLifecycle } from './usePageReadLifecycle'
import { filterSupplierBlocks } from './supplier-visibility'


interface WorkspaceRendererProps {
  workspaceKey: string
  canViewSuppliers?: boolean
  /** For settings page: renders custom content for settings_content blocks */
  renderSettingsContent?: (section: string) => React.ReactNode
}

export function WorkspaceRenderer({ workspaceKey, renderSettingsContent, canViewSuppliers = true }: WorkspaceRendererProps) {
  const t = useTranslations('workspace')
  const formatting = useFormatting()
  const params = useParams()
  const slug = params.slug as string
  const basePath = `/c/${slug}`

  const [config, setConfig] = useState<WorkspaceConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [metrics, setMetrics] = useState<MetricValues>({})
  const [metricsLoading, setMetricsLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  // Shortcut picker state
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerBlockId, setPickerBlockId] = useState<string | null>(null)

  const configControllerRef = useRef<AbortController | null>(null)
  const configRequestIdRef = useRef(0)
  const metricsControllerRef = useRef<AbortController | null>(null)
  const metricsRequestIdRef = useRef(0)
  const mountedRef = useRef(true)
  const pageHiddenRef = useRef(false)
  const workspaceKeyRef = useRef(workspaceKey)
  const metricKeysRef = useRef<string[]>([])
  const lastMetricsSignatureRef = useRef<string | null>(null)
  const configLoadedForKeyRef = useRef<string | null>(null)
  const refreshRunRef = useRef(0)
  const refreshLockedRef = useRef(false)

  // Business context for shortcut picker
  const { data: session } = useSession()
  const company = useCompanyOptional()
  const businessType = company?.businessType || session?.user?.businessType
  const { title, description, localizeBlock } = workspaceDefaultDisplay(config, businessType, t, formatting.formatCount(7))
  const role = session?.user?.role
  const { isModuleEnabled } = useModuleAccess()
  // A branch-limited person is not offered the company-only screens.
  const { scope } = useMyScope({
    userId: session?.user?.id,
    tenantId: session?.user?.tenantId,
    tenantSlug: session?.user?.tenantSlug ?? slug,
  })

  // Fetch workspace config
  const fetchConfig = useCallback(async () => {
    if (pageHiddenRef.current) return
    const requestWorkspaceKey = workspaceKey
    const requestId = ++configRequestIdRef.current
    configControllerRef.current?.abort()
    const controller = new AbortController()
    configControllerRef.current = controller
    const isCurrent = () =>
      mountedRef.current &&
      workspaceKeyRef.current === requestWorkspaceKey &&
      configRequestIdRef.current === requestId &&
      !controller.signal.aborted
    try {
      const res = await fetch(`/api/workspace/${workspaceKey}`, { signal: controller.signal })
      if (!isCurrent()) return
      if (res.ok) {
        const data = await res.json()
        if (!isCurrent()) return
        configLoadedForKeyRef.current = workspaceKey
        setConfig(data.config)
      } else {
        console.error(`Failed to fetch workspace config (${res.status})`)
      }
    } catch (error) {
      if (isCurrent()) {
        console.error('Failed to fetch workspace config:', error)
      }
    } finally {
      if (isCurrent()) {
        if (configControllerRef.current === controller) configControllerRef.current = null
        setLoading(false)
      } else if (configControllerRef.current === controller) {
        configControllerRef.current = null
      }
    }
  }, [workspaceKey])

  const visibleBlocks = useMemo(
    () => filterSupplierBlocks(config?.blocks ?? [], canViewSuppliers),
    [config, canViewSuppliers],
  )

  // Collect all metric keys from visible blocks
  const metricKeys = useMemo(() => {
    if (!config) return []
    const keys = new Set<string>()
    for (const block of visibleBlocks) {
      if (block.type === 'number_card') {
        keys.add(block.data.metricKey)
      }
      if (block.type === 'shortcut') {
        for (const s of block.data.shortcuts) {
          if (s.countMetricKey) keys.add(s.countMetricKey)
        }
      }
    }
    return Array.from(keys)
  }, [config, visibleBlocks])

  metricKeysRef.current = metricKeys
  workspaceKeyRef.current = workspaceKey

  // Fetch metrics in batch
  const fetchMetrics = useCallback(async () => {
    if (pageHiddenRef.current) return
    const keys = metricKeysRef.current
    const requestWorkspaceKey = workspaceKeyRef.current
    const signature = requestWorkspaceKey + '|' + keys.join('\u0001')
    lastMetricsSignatureRef.current = signature
    if (keys.length === 0) {
      metricsRequestIdRef.current += 1
      metricsControllerRef.current?.abort()
      metricsControllerRef.current = null
      setMetricsLoading(false)
      return
    }
    const requestId = ++metricsRequestIdRef.current
    metricsControllerRef.current?.abort()
    const controller = new AbortController()
    metricsControllerRef.current = controller
    const isCurrent = () =>
      mountedRef.current &&
      workspaceKeyRef.current === requestWorkspaceKey &&
      metricsRequestIdRef.current === requestId &&
      !controller.signal.aborted
    try {
      const res = await fetch(`/api/workspace/number-card?keys=${keys.join(',')}`, {
        signal: controller.signal,
      })
      if (!isCurrent()) return
      if (res.ok) {
        const data = await res.json()
        if (!isCurrent()) return
        setMetrics(data)
      } else {
        console.error(`Failed to fetch metrics (${res.status})`)
      }
    } catch (error) {
      if (isCurrent()) console.error('Failed to fetch metrics:', error)
    } finally {
      if (isCurrent()) {
        if (metricsControllerRef.current === controller) metricsControllerRef.current = null
        setMetricsLoading(false)
      } else if (metricsControllerRef.current === controller) {
        metricsControllerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      configRequestIdRef.current += 1
      configControllerRef.current?.abort()
      configControllerRef.current = null
      metricsRequestIdRef.current += 1
      metricsControllerRef.current?.abort()
      metricsControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      metricsRequestIdRef.current += 1
      metricsControllerRef.current?.abort()
      metricsControllerRef.current = null
      lastMetricsSignatureRef.current = null
    }
  }, [workspaceKey])

  const handlePageHide = useCallback(() => {
    pageHiddenRef.current = true
    refreshRunRef.current += 1
    refreshLockedRef.current = false
    configRequestIdRef.current += 1
    configControllerRef.current?.abort()
    configControllerRef.current = null
    metricsRequestIdRef.current += 1
    metricsControllerRef.current?.abort()
    metricsControllerRef.current = null
  }, [])

  const handlePageShow = useCallback(() => {
    pageHiddenRef.current = false
    if (!mountedRef.current) return
    refreshRunRef.current += 1
    refreshLockedRef.current = false
    setRefreshing(false)
    void fetchConfig()
    if (configLoadedForKeyRef.current === workspaceKey && metricKeysRef.current.length > 0) {
      void fetchMetrics()
    }
  }, [fetchConfig, fetchMetrics, workspaceKey])

  usePageReadLifecycle(handlePageHide, handlePageShow)

  // Initial load
  useEffect(() => {
    void fetchConfig()
  }, [fetchConfig])

  // Fetch metrics when config loads or its metric keys change
  useEffect(() => {
    if (!config) return
    if (configLoadedForKeyRef.current !== workspaceKey) return
    if (pageHiddenRef.current) return
    const signature = workspaceKey + '|' + metricKeys.join('\u0001')
    if (lastMetricsSignatureRef.current === signature) return
    void fetchMetrics()
  }, [config, workspaceKey, metricKeys, fetchMetrics])

  // Real-time updates for metrics + all blocks
  const refreshAll = useCallback(async () => {
    if (pageHiddenRef.current) return
    setMetricsLoading(true)
    setRefreshKey(k => k + 1)
    await fetchMetrics()
  }, [fetchMetrics])

  useRealtimeData(refreshAll, {
    entityType: ['sale', 'work-order', 'item', 'appointment', 'estimate', 'customer', 'purchase-order', 'warehouse', 'warehouse-stock', 'supplier', 'vehicle'],
    enabled: !editMode,
  })

  // Manual refresh
  const handleRefresh = useCallback(async () => {
    if (pageHiddenRef.current || refreshLockedRef.current) return
    refreshLockedRef.current = true
    const runId = ++refreshRunRef.current
    setRefreshing(true)
    setMetricsLoading(true)
    setRefreshKey(k => k + 1)
    try {
      await Promise.all([fetchConfig(), fetchMetrics()])
    } finally {
      if (refreshRunRef.current === runId) {
        refreshLockedRef.current = false
        if (mountedRef.current && !pageHiddenRef.current) {
          setRefreshing(false)
        }
      }
    }
  }, [fetchConfig, fetchMetrics])

  // Save customization (strips basePath from hrefs before persisting)
  const handleSave = useCallback(async (blocks: WorkspaceBlock[]) => {
    try {
      // Normalize: strip basePath from all hrefs before saving to DB
      const normalizedBlocks = stripBasePathFromBlocks(blocks, basePath)

      const res = await fetch(`/api/workspace/${workspaceKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocks: normalizedBlocks }),
      })
      if (res.ok) {
        const data = await res.json()
        if (!mountedRef.current || pageHiddenRef.current) return
        setConfig(data.config)
        setEditMode(false)
        // Re-fetch metrics for new blocks
        setMetricsLoading(true)
        await fetchMetrics()
      } else {
        const errorBody = await res.json().catch(() => ({}))
        console.error(`Failed to save workspace (${res.status}):`, errorBody.error || '')
      }
    } catch (error) {
      console.error('Failed to save workspace:', error)
    }
  }, [workspaceKey, basePath, fetchMetrics])

  // Reset to default
  const handleReset = useCallback(async () => {
    try {
      await fetch(`/api/workspace/${workspaceKey}`, { method: 'DELETE' })
      if (!mountedRef.current || pageHiddenRef.current) return
      await fetchConfig()
      if (!mountedRef.current || pageHiddenRef.current) return
      setMetricsLoading(true)
      await fetchMetrics()
    } catch (error) {
      console.error('Failed to reset workspace:', error)
    }
  }, [workspaceKey, fetchConfig, fetchMetrics])

  // Open shortcut picker for a specific shortcut block
  const handleOpenPicker = useCallback((blockId: string) => {
    setPickerBlockId(blockId)
    setPickerOpen(true)
  }, [])

  // Save shortcuts from picker
  const handlePickerSave = useCallback(async (newShortcuts: Array<{ label: string; href: string; icon: string; color?: string; countMetricKey?: string }>) => {
    if (!config || !pickerBlockId) return

    // Update the target shortcut block with new shortcuts
    const updatedBlocks = config.blocks.map((block) => {
      if (block.id === pickerBlockId && block.type === 'shortcut') {
        return {
          ...block,
          data: { ...block.data, shortcuts: newShortcuts },
        } as typeof block
      }
      return block
    })

    await handleSave(updatedBlocks)
    setPickerOpen(false)
    setPickerBlockId(null)
  }, [config, pickerBlockId, handleSave])

  // Get current shortcuts for the picker (normalized to relative hrefs)
  const pickerCurrentShortcuts = useMemo(() => {
    if (!config || !pickerBlockId) return []
    const block = config.blocks.find((b) => b.id === pickerBlockId)
    if (!block || block.type !== 'shortcut') return []
    return block.data.shortcuts.map((s) => ({
      ...s,
      href: toRelativeHref(s.href),
    }))
  }, [config, pickerBlockId])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (!config) {
    return (
      <div className="text-center py-24 text-pp-fg-muted">
        {t('renderer.notFound')}
      </div>
    )
  }

  if (editMode && canViewSuppliers) {
    return (
      <WorkspaceCustomizer
        config={{ ...config, title }}
        localizeBlock={localizeBlock}
        onSave={handleSave}
        onCancel={() => setEditMode(false)}
        onReset={handleReset}
        metrics={metrics}
        metricsLoading={metricsLoading}
        basePath={basePath}
        colorScheme={config.colorScheme}
        renderSettingsContent={renderSettingsContent}
      />
    )
  }

  return (
    <div className="space-y-3">
      {/* Compact Module Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <h1 className="text-lg font-semibold text-pp-fg">{title}</h1>
          <span className="text-sm text-pp-fg-muted hidden sm:inline">{description}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            onClick={() => { void handleRefresh() }}
            disabled={refreshing}
            focusableWhenDisabled
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring data-disabled:opacity-100"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {t('renderer.refresh')}
          </Button>
          {canViewSuppliers && <button
            onClick={() => setEditMode(true)}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" />
            {t('renderer.customize')}
          </button>}
        </div>
      </div>

      {/* Blocks Grid */}
      <div className="grid grid-cols-12 gap-3">
        {visibleBlocks.map((storedBlock) => {
          const block = localizeBlock(storedBlock, true)
          // For settings_content blocks, pre-check if the section renders content
          if (block.type === 'settings_content') {
            if (!renderSettingsContent) return null
            const content = renderSettingsContent(block.data.section)
            if (!content) return null
            return (
              <div key={block.id} className={`col-span-12 ${getColSpanClass(block.colSpan)} flex`}>
                {content}
              </div>
            )
          }

          return (
            <div key={block.id} className={`col-span-12 ${getColSpanClass(block.colSpan)} flex`}>
              <BlockRenderer
                block={block}
                metrics={metrics}
                metricsLoading={metricsLoading}
                colorScheme={config.colorScheme}
                basePath={basePath}
                renderSettingsContent={renderSettingsContent}
                onAddShortcut={handleOpenPicker}
                refreshKey={refreshKey}
              />
            </div>
          )
        })}
      </div>

      {/* Shortcut Picker Modal */}
      {pickerOpen && pickerBlockId && (
        <ShortcutPickerModal
          isOpen={pickerOpen}
          onClose={() => { setPickerOpen(false); setPickerBlockId(null) }}
          onSave={handlePickerSave}
          currentShortcuts={pickerCurrentShortcuts}
          businessType={businessType}
          role={role}
          isModuleEnabled={isModuleEnabled}
          scope={scope}
        />
      )}
    </div>
  )
}

function getColSpanClass(colSpan?: number): string {
  if (!colSpan || colSpan === 12) return ''
  const classes: Record<number, string> = {
    1: 'sm:col-span-1',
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

interface BlockRendererProps {
  block: WorkspaceBlock
  metrics: MetricValues
  metricsLoading: boolean
  colorScheme: string
  basePath: string
  renderSettingsContent?: (section: string) => React.ReactNode
  onAddShortcut?: (blockId: string) => void
  refreshKey: number
}

function BlockRenderer({ block, metrics, metricsLoading, colorScheme, basePath, renderSettingsContent, onAddShortcut, refreshKey }: BlockRendererProps) {
  switch (block.type) {
    case 'heading':
      return <HeadingBlock block={block} />
    case 'paragraph':
      return <ParagraphBlock block={block} />
    case 'number_card':
      return <NumberCardBlock block={block} metrics={metrics} loading={metricsLoading} />
    case 'shortcut':
      return (
        <ShortcutBlock
          block={block}
          metrics={metrics}
          colorScheme={colorScheme}
          onAddShortcut={onAddShortcut ? () => onAddShortcut(block.id) : undefined}
        />
      )
    case 'chart':
      return <ChartBlock block={block} refreshKey={refreshKey} />
    case 'quick_list':
      return <QuickListBlock block={block} basePath={basePath} refreshKey={refreshKey} />
    case 'card':
      return <CardBlock block={block} />
    case 'spacer':
      return <SpacerBlock block={block} />
    case 'settings_content':
      if (renderSettingsContent) {
        return <>{renderSettingsContent(block.data.section)}</>
      }
      return null
    default:
      return null
  }
}
