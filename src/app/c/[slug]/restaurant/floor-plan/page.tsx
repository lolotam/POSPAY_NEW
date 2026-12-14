'use client'
import { Button as StationButton } from '@ui-sdk/react/button'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useEffect, useRef } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Edit3, Save, RotateCcw, ZoomIn, ZoomOut, Plus, Loader2 } from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { toast } from '@/components/ui/toast'

interface FloorTable {
  id: string
  name: string
  capacity: number
  status: string
  positionX: number | null
  positionY: number | null
  width: number | null
  height: number | null
  shape: string | null
  rotation: number | null
}

const STATUS_COLORS: Record<string, { fill: string; stroke: string; text: string }> = {
  available: { fill: 'var(--pp-success-soft)', stroke: 'var(--pp-success)', text: 'var(--pp-success)' },
  occupied: { fill: 'var(--pp-danger-soft)', stroke: 'var(--pp-danger)', text: 'var(--pp-danger)' },
  reserved: { fill: 'var(--pp-warning-soft)', stroke: 'var(--pp-warning)', text: 'var(--pp-warning)' },
  unavailable: { fill: 'var(--pp-surface-2)', stroke: 'var(--pp-border-strong)', text: 'var(--pp-fg-muted)' },
}

const GRID_SIZE = 10
const DEFAULT_TABLE_WIDTH = 80
const DEFAULT_TABLE_HEIGHT = 60

function FloorPlanPageInner() {
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const formatting = useFormatting()
  const params = useParams()
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const slug = params.slug as string

  /** The label of a stored table status. */
  function statusLabel(status: string): string {
    switch (status) {
      case 'available':
        return t('tableStatus.available')
      case 'occupied':
        return t('tableStatus.occupied')
      case 'reserved':
        return t('tableStatus.reserved')
      default:
        return t('tableStatus.unavailable')
    }
  }

  const [tables, setTables] = useState<FloorTable[]>([])
  const [loading, setLoading] = useState(true)
  const [editMode, setEditMode] = useState(false)
  const [saving, setSaving] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  // Original positions for reset
  const [originalPositions, setOriginalPositions] = useState<Map<string, FloorTable>>(new Map())

  const fetchTables = useCallback(async () => {
    try {
      const res = await fetch('/api/restaurant-tables?all=true')
      if (res.ok) {
        const data = await res.json()
        setTables(data.filter((t: FloorTable) => t.positionX !== null || editMode))
        if (!editMode) {
          setTables(data)
        }
      }
    } catch (error) {
      console.error('Error fetching tables:', error)
    } finally {
      setLoading(false)
    }
  }, [editMode])

  useEffect(() => {
    fetchTables()
  }, [fetchTables])

  useRealtimeData(fetchTables, { reconcile:true, entityType: ['table', 'restaurant-order'], enabled: !editMode, refreshOnMount: false })

  function enterEditMode() {
    setEditMode(true)
    const posMap = new Map<string, FloorTable>()
    tables.forEach(t => posMap.set(t.id, { ...t }))
    setOriginalPositions(posMap)
  }

  function cancelEdit() {
    // Restore original positions
    setTables(prev => prev.map(t => {
      const orig = originalPositions.get(t.id)
      return orig || t
    }))
    setEditMode(false)
    setSelectedId(null)
  }

  async function saveLayout() {
    setSaving(true)
    try {
      const layoutData = tables
        .filter(t => t.positionX !== null)
        .map(t => ({
          id: t.id,
          positionX: t.positionX || 0,
          positionY: t.positionY || 0,
          width: t.width || DEFAULT_TABLE_WIDTH,
          height: t.height || DEFAULT_TABLE_HEIGHT,
          shape: t.shape || 'rectangle',
          rotation: t.rotation || 0,
        }))

      const res = await fetch('/api/restaurant-tables/layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tables: layoutData }),
      })

      if (!res.ok) throw new Error('Failed to save layout')

      toast.success(t('floorPlan.saved'))
      setEditMode(false)
      setSelectedId(null)
    } catch {
      toast.error(t('floorPlan.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  function snapToGrid(val: number): number {
    return Math.round(val / GRID_SIZE) * GRID_SIZE
  }

  function handleMouseDown(e: React.MouseEvent, tableId: string) {
    if (!editMode) return
    e.preventDefault()
    const svg = svgRef.current
    if (!svg) return

    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const svgP = pt.matrixTransform(svg.getScreenCTM()!.inverse())

    const table = tables.find(t => t.id === tableId)
    if (!table) return

    setDraggingId(tableId)
    setSelectedId(tableId)
    setDragOffset({
      x: svgP.x - (table.positionX || 0),
      y: svgP.y - (table.positionY || 0),
    })
  }

  function handleMouseMove(e: React.MouseEvent) {
    if (!draggingId || !editMode) return
    const svg = svgRef.current
    if (!svg) return

    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const svgP = pt.matrixTransform(svg.getScreenCTM()!.inverse())

    const newX = snapToGrid(svgP.x - dragOffset.x)
    const newY = snapToGrid(svgP.y - dragOffset.y)

    setTables(prev => prev.map(t =>
      t.id === draggingId ? { ...t, positionX: Math.max(0, newX), positionY: Math.max(0, newY) } : t
    ))
  }

  function handleMouseUp() {
    setDraggingId(null)
  }

  function placeUnpositionedTable(tableId: string) {
    setTables(prev => prev.map(t =>
      t.id === tableId ? {
        ...t,
        positionX: snapToGrid(50 + Math.random() * 400),
        positionY: snapToGrid(50 + Math.random() * 300),
        width: t.width || DEFAULT_TABLE_WIDTH,
        height: t.height || DEFAULT_TABLE_HEIGHT,
        shape: t.shape || 'rectangle',
        rotation: t.rotation || 0,
      } : t
    ))
  }

  function rotateTable(tableId: string) {
    setTables(prev => prev.map(t =>
      t.id === tableId ? { ...t, rotation: ((t.rotation || 0) + 45) % 360 } : t
    ))
  }

  function changeShape(tableId: string, shape: string) {
    setTables(prev => prev.map(t =>
      t.id === tableId ? { ...t, shape } : t
    ))
  }

  if (loading) {
    return <PageLoading text={t('floorPlan.loading')} />
  }

  const positionedTables = tables.filter(t => t.positionX !== null && t.positionY !== null)
  const unpositionedTables = tables.filter(t => t.positionX === null || t.positionY === null)
  const selectedTable = selectedId ? tables.find(t => t.id === selectedId) : null

  return (
    <ListPageLayout
      module={tNav('labels.restaurant')}
      moduleHref="/restaurant"
      title={tNav('labels.floorPlan')}
      onRefresh={fetchTables}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 bg-pp-surface border border-pp-border rounded p-3">
        <div className="flex items-center gap-2">
          {!editMode ? (
            <StationButton
              onClick={enterEditMode}
              className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover"
            >
              <Edit3 size={14} /> {t('floorPlan.editLayout')}
            </StationButton>
          ) : (
            <>
              <StationButton
                onClick={saveLayout}
                disabled={saving}
                className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-success text-pp-primary-fg rounded hover:opacity-90 disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {saving ? t('floorPlan.saving') : t('floorPlan.save')}
              </StationButton>
              <StationButton
                onClick={cancelEdit}
                className="max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-surface-3 text-pp-fg-soft rounded hover:bg-pp-surface-2"
              >
                {t('floorPlan.cancel')}
              </StationButton>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editMode && selectedTable && (
            <div className="flex items-center gap-1 me-4">
              <span className="text-xs text-pp-fg-muted me-2">{selectedTable.name}</span>
              <StationButton
                onClick={() => rotateTable(selectedId!)}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-soft hover:bg-pp-surface-2 rounded"
                title={t('floorPlan.rotate')}
              >
                <RotateCcw size={16} />
              </StationButton>
              {['rectangle', 'round'].map(shape => (
                <StationButton
                  key={shape}
                  onClick={() => changeShape(selectedId!, shape)}
                  className={`max-lg:min-w-[44px] min-h-[44px] xl:min-h-0 px-2 py-1 text-xs rounded ${selectedTable.shape === shape ? 'bg-pp-accent-soft text-pp-accent-soft-fg' : 'text-pp-fg-muted hover:bg-pp-surface-2'}`}
                >
                  {shape === 'round' ? t('floorPlan.shape.round') : t('floorPlan.shape.rect')}
                </StationButton>
              ))}
            </div>
          )}
          <StationButton
            onClick={() => setZoom(z => Math.min(z + 0.1, 2))}
            aria-label={t('floorPlan.zoomIn')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-soft hover:bg-pp-surface-2 rounded"
          >
            <ZoomIn size={16} />
          </StationButton>
          <span className="text-xs text-pp-fg-muted w-10 text-center tabular-nums">{formatting.formatCount(Math.round(zoom * 100))}%</span>
          <StationButton
            onClick={() => setZoom(z => Math.max(z - 0.1, 0.5))}
            aria-label={t('floorPlan.zoomOut')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-soft hover:bg-pp-surface-2 rounded"
          >
            <ZoomOut size={16} />
          </StationButton>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {Object.entries(STATUS_COLORS).map(([status, colors]) => (
            <div key={status} className="flex items-center gap-1">
              <div className="w-3 h-3 rounded-sm border" style={{ backgroundColor: colors.fill, borderColor: colors.stroke }} />
              <span className="text-pp-fg-muted capitalize">{statusLabel(status)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        {/* SVG Canvas */}
        <div className="flex-1 min-w-0 bg-pp-surface border border-pp-border rounded overflow-hidden" style={{ minHeight: '500px' }}>
          <svg
            ref={svgRef}
            width="100%"
            height="500"
            viewBox={`0 0 ${800 / zoom} ${500 / zoom}`}
            className={`${editMode ? 'cursor-crosshair' : ''}`}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            {/* Grid */}
            <defs>
              <pattern id="grid" width={GRID_SIZE} height={GRID_SIZE} patternUnits="userSpaceOnUse">
                <path d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`} fill="none" stroke="var(--pp-border)" strokeWidth="0.5" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />

            {/* Tables */}
            {positionedTables.map(table => {
              const colors = STATUS_COLORS[table.status] || STATUS_COLORS.unavailable
              const w = table.width || DEFAULT_TABLE_WIDTH
              const h = table.height || DEFAULT_TABLE_HEIGHT
              const x = table.positionX || 0
              const y = table.positionY || 0
              const r = table.rotation || 0
              const isSelected = selectedId === table.id
              const isRound = table.shape === 'round'

              return (
                <g
                  key={table.id}
                  transform={`translate(${x + w / 2}, ${y + h / 2}) rotate(${r}) translate(${-w / 2}, ${-h / 2})`}
                  onMouseDown={(e) => handleMouseDown(e, table.id)}
                  onClick={() => !editMode && setSelectedId(selectedId === table.id ? null : table.id)}
                  className={editMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
                >
                  {isRound ? (
                    <ellipse
                      cx={w / 2}
                      cy={h / 2}
                      rx={w / 2 - 2}
                      ry={h / 2 - 2}
                      fill={colors.fill}
                      stroke={isSelected ? 'var(--pp-accent)' : colors.stroke}
                      strokeWidth={isSelected ? 3 : 2}
                    />
                  ) : (
                    <rect
                      x={2}
                      y={2}
                      width={w - 4}
                      height={h - 4}
                      rx={6}
                      fill={colors.fill}
                      stroke={isSelected ? 'var(--pp-accent)' : colors.stroke}
                      strokeWidth={isSelected ? 3 : 2}
                    />
                  )}
                  <text
                    x={w / 2}
                    y={h / 2 - 4}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill={colors.text}
                    fontSize="12"
                    fontWeight="600"
                  >
                    {table.name}
                  </text>
                  <text
                    x={w / 2}
                    y={h / 2 + 12}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill={colors.text}
                    fontSize="9"
                    opacity={0.7}
                  >
                    {t('tables.seats', { count: table.capacity, countText: formatting.formatCount(table.capacity) })}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>

        {/* Edit mode sidebar: unpositioned tables */}
        {editMode && unpositionedTables.length > 0 && (
          <div className="w-full lg:w-48 bg-pp-surface border border-pp-border rounded p-3">
            <h4 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-3">{t('floorPlan.unplaced')}</h4>
            <div className="space-y-2">
              {unpositionedTables.map(table => (
                <StationButton
                  key={table.id}
                  onClick={() => placeUnpositionedTable(table.id)}
                  className="max-lg:min-w-[44px] min-h-[44px] w-full flex items-center gap-2 p-2 text-sm text-start bg-pp-surface-2 rounded hover:bg-pp-accent-soft transition-colors"
                >
                  <Plus size={14} className="text-pp-accent" />
                  <div>
                    <div className="font-medium text-pp-fg">{table.name}</div>
                    <div className="text-xs text-pp-fg-muted">{t('tables.seats', { count: table.capacity, countText: formatting.formatCount(table.capacity) })}</div>
                  </div>
                </StationButton>
              ))}
            </div>
          </div>
        )}

        {/* Live mode: table info */}
        {!editMode && selectedTable && (
          <div className="w-full lg:w-56 bg-pp-surface border border-pp-border rounded p-4">
            <h3 className="font-semibold text-pp-fg mb-2">{selectedTable.name}</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('floorPlan.status')}</span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                  selectedTable.status === 'available' ? 'bg-pp-success-soft text-pp-success' :
                  selectedTable.status === 'occupied' ? 'bg-pp-danger-soft text-pp-danger' :
                  selectedTable.status === 'reserved' ? 'bg-pp-warning-soft text-pp-warning' :
                  'bg-pp-surface-2 text-pp-fg-soft'
                }`}>
                  {statusLabel(selectedTable.status)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('floorPlan.capacity')}</span>
                <span className="text-pp-fg">{t('tables.seats', { count: selectedTable.capacity, countText: formatting.formatCount(selectedTable.capacity) })}</span>
              </div>
              {selectedTable.shape && (
                <div className="flex justify-between">
                  <span className="text-pp-fg-muted">{t('floorPlan.shapeLabel')}</span>
                  <span className="text-pp-fg capitalize">{selectedTable.shape === 'round' ? t('floorPlan.shape.round') : t('floorPlan.shape.rect')}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ListPageLayout>
  )
}

export default function FloorPlanPage() {
  return (
    <CompanyScopeGuard>
      <FloorPlanPageInner />
    </CompanyScopeGuard>
  )
}