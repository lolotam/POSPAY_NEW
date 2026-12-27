'use client'

import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { Badge } from '@/components/pospay/Badge'

import { useState, useCallback, useMemo, use } from 'react'
import { useRealtimeDataMultiple, type RealtimeRefreshContext } from '@/hooks'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import {
  ArrowLeft,
  Database,
  HardDrive,
  RefreshCw,
  TrendingUp,
  AlertTriangle,
  Info,
  Loader2,
  Sparkles,
  ArrowRight,
  X,
  ChevronDown,
  ChevronRight,
  Search,
  FileText,
  Image as ImageIcon,
  File,
  Layers,
} from 'lucide-react'

// ─── Types ──────────────────────────────────────────────────────────

interface UsageData {
  tenant: {
    id: string
    name: string
    slug: string
    businessType: string
  }
  usage: {
    databaseBytes: number
    fileStorageBytes: number
    updatedAt: string | null
  } | null
  subscription: {
    status: string
    trialEndsAt: string | null
  } | null
  limits: {
    maxFileStorageBytes: number | null
  }
  canManage: boolean
}

interface TableBreakdown {
  name: string
  label: string
  rows: number
  bytes: number
}

interface ModuleBreakdown {
  key: string
  label: string
  color: string
  totalBytes: number
  totalRows: number
  tables: TableBreakdown[]
}

interface FileCategory {
  category: string
  bytes: number
  count: number
  color: string
}

interface TopFile {
  id: string
  fileName: string
  fileType: string
  fileSize: number
  createdAt: string
  thumbnailUrl: string | null
}

interface BreakdownData {
  database: {
    totalBytes: number
    modules: ModuleBreakdown[]
  }
  files: {
    totalBytes: number
    byCategory: FileCategory[]
    topFiles: TopFile[]
  }
}

// ─── Helpers ────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function shortDate(date: string): string {
  if (!date) return '-'
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function fileIcon(mimeType: string) {
  if (mimeType.startsWith('image/')) return ImageIcon
  if (mimeType === 'application/pdf') return FileText
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return FileText
  if (mimeType.includes('document') || mimeType.includes('word')) return FileText
  return File
}

// ─── SVG Doughnut (inline, formatBytes center) ─────────────────────

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const angleRad = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(angleRad), y: cy + r * Math.sin(angleRad) }
}

function describeArc(
  cx: number, cy: number, outerR: number, innerR: number,
  startAngle: number, endAngle: number,
): string {
  const os = polarToCartesian(cx, cy, outerR, endAngle)
  const oe = polarToCartesian(cx, cy, outerR, startAngle)
  const is_ = polarToCartesian(cx, cy, innerR, startAngle)
  const ie = polarToCartesian(cx, cy, innerR, endAngle)
  const large = endAngle - startAngle > 180 ? 1 : 0
  return [
    `M ${os.x} ${os.y}`,
    `A ${outerR} ${outerR} 0 ${large} 0 ${oe.x} ${oe.y}`,
    `L ${is_.x} ${is_.y}`,
    `A ${innerR} ${innerR} 0 ${large} 1 ${ie.x} ${ie.y}`,
    'Z',
  ].join(' ')
}

interface DoughnutSegment {
  label: string
  value: number
  color: string
}

function StorageDoughnut({
  segments,
  centerLabel,
  centerValue,
  size = 200,
}: {
  segments: DoughnutSegment[]
  centerLabel: string
  centerValue: string
  size?: number
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const t = useTranslations('account')

  const total = segments.reduce((s, seg) => s + seg.value, 0)
  if (total === 0) {
    return (
      <div className="flex items-center justify-center text-pp-sm text-pp-fg-muted" style={{ width: size, height: size }}>
        {t('usage.noData')}
      </div>
    )
  }

  const cx = size / 2
  const cy = size / 2
  const outerR = size * 0.44
  const innerR = size * 0.28
  const isSingle = segments.length === 1

  const arcs = segments.map((seg, i) => {
    const before = segments.slice(0, i).reduce((s, x) => s + x.value, 0)
    const startAngle = (before / total) * 360
    const endAngle = ((before + seg.value) / total) * 360
    return { ...seg, startAngle, endAngle, index: i, pct: (seg.value / total) * 100 }
  })

  return (
    <div className="flex flex-col items-center gap-3">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        {isSingle ? (
          <g onMouseEnter={() => setHovered(0)} onMouseLeave={() => setHovered(null)} style={{ cursor: 'pointer' }}>
            <circle
              cx={cx} cy={cy}
              r={(outerR + innerR) / 2}
              fill="none"
              stroke={arcs[0].color}
              strokeWidth={outerR - innerR}
              style={{ transform: hovered === 0 ? 'scale(1.03)' : 'scale(1)', transformOrigin: `${cx}px ${cy}px`, transition: 'transform 0.2s ease' }}
            />
          </g>
        ) : (
          arcs.map((arc) => {
            const isH = hovered === arc.index
            const mid = (arc.startAngle + arc.endAngle) / 2
            const off = isH ? 4 : 0
            const rad = ((mid - 90) * Math.PI) / 180
            return (
              <path
                key={arc.index}
                d={describeArc(cx, cy, outerR, innerR, arc.startAngle, arc.endAngle)}
                fill={arc.color}
                stroke="white"
                strokeWidth={2}
                onMouseEnter={() => setHovered(arc.index)}
                onMouseLeave={() => setHovered(null)}
                style={{
                  cursor: 'pointer',
                  transform: `translate(${off * Math.cos(rad)}px, ${off * Math.sin(rad)}px)`,
                  transition: 'transform 0.2s ease',
                  filter: isH ? 'brightness(1.1)' : undefined,
                }}
              />
            )
          })
        )}
        <text x={cx} y={cy - 8} textAnchor="middle" className="fill-pp-fg-muted" fontSize={10} fontWeight={400}>
          {centerLabel}
        </text>
        <text x={cx} y={cy + 10} textAnchor="middle" className="fill-pp-fg account-ledger-num" fontSize={14} fontWeight={600}>
          {centerValue}
        </text>
        {hovered !== null && arcs[hovered] && (
          <text x={cx} y={cy + 26} textAnchor="middle" fontSize={9} fill={arcs[hovered].color} fontWeight={500}>
            {arcs[hovered].label}: {arcs[hovered].pct.toFixed(1)}%
          </text>
        )}
      </svg>
    </div>
  )
}

// ─── Skeleton shimmer ───────────────────────────────────────────────

function BreakdownSkeleton() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <div className="size-[140px] shrink-0 rounded-full bg-pp-surface-2 sm:size-[180px]" />
        <div className="w-full flex-1 space-y-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-4 rounded bg-pp-surface-2" style={{ width: `${90 - i * 15}%` }} />
          ))}
        </div>
      </div>
      <div className="space-y-2">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-10 rounded-pp-sm bg-pp-surface-2" />
        ))}
      </div>
    </div>
  )
}

// ─── Database Breakdown ─────────────────────────────────────────────

function DatabaseBreakdown({ data }: { data: BreakdownData }) {
  const [expandedModule, setExpandedModule] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const t = useTranslations('account')

  const { modules, totalBytes } = data.database

  const filteredModules = useMemo(() => {
    if (!search.trim()) return modules
    const q = search.toLowerCase()
    return modules
      .map(mod => ({
        ...mod,
        tables: mod.tables.filter(t =>
          t.label.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)
        ),
      }))
      .filter(mod =>
        mod.label.toLowerCase().includes(q) || mod.tables.length > 0
      )
  }, [modules, search])

  const doughnutSegments = modules.map(m => ({
    label: m.label,
    value: m.totalBytes,
    color: m.color,
  }))

  if (modules.length === 0) {
    return (
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
        <h3 className="mb-4 flex items-center gap-2 text-pp-lg font-semibold">
          <Database className="size-5 shrink-0 text-pp-info" />
          {t('usage.databaseBreakdown')}
        </h3>
        <p className="py-8 text-center text-pp-sm text-pp-fg-muted">
          {t('usage.noDatabaseRecords')}
        </p>
      </div>
    )
  }

  return (
    <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
      <div className="border-b border-pp-border p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-pp-lg font-semibold">
          <Database className="size-5 shrink-0 text-pp-info" />
          {t('usage.databaseStorageBreakdown')}
        </h3>
        <p className="mt-1 text-pp-sm text-pp-fg-muted">
          {t('usage.estimatedStorage')}
        </p>
      </div>

      {/* Chart + Legend */}
      <div className="flex flex-col items-center gap-4 p-4 sm:flex-row sm:p-5">
        <StorageDoughnut
          segments={doughnutSegments}
          centerLabel={t('usage.total')}
          centerValue={formatBytes(totalBytes)}
          size={180}
        />

        <div className="grid w-full min-w-0 flex-1 gap-1.5">
          {modules.map(mod => {
            const pct = totalBytes > 0 ? (mod.totalBytes / totalBytes) * 100 : 0
            return (
              <div key={mod.key} className="flex items-center gap-2 text-sm">
                <div className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ backgroundColor: mod.color }} />
                <span className="min-w-0 text-pp-fg-soft wrap-anywhere">{mod.label}</span>
                <span className="ms-auto whitespace-nowrap text-pp-xs text-pp-fg-muted account-ledger-num">
                  {formatBytes(mod.totalBytes)}
                </span>
                <span className="min-w-10 text-end text-pp-xs text-pp-fg-muted account-ledger-num">
                  {pct.toFixed(1)}%
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Table details */}
      <div className="border-t border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
          <h4 className="text-pp-sm font-medium text-pp-fg-soft">{t('usage.tableDetails')}</h4>
          <div className="relative w-full sm:w-44">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-pp-fg-muted" />
            <Input
              type="text"
              placeholder={t('usage.searchTables')}
              aria-label={t('usage.searchTables')}
              value={search}
              onValueChange={setSearch}
              className="account-input ps-8"
            />
          </div>
        </div>

        <div className="account-ledger-list max-h-[400px] overflow-y-auto rounded-b-pp-lg">
          {filteredModules.map(mod => {
            const isExpanded = expandedModule === mod.key || search.trim().length > 0
            const pct = totalBytes > 0 ? (mod.totalBytes / totalBytes) * 100 : 0
            return (
              <div key={mod.key}>
                <Button
                  onClick={() => setExpandedModule(expandedModule === mod.key ? null : mod.key)}
                  data-variant="ghost"
                  aria-expanded={isExpanded}
                  className="account-ledger-row flex h-auto w-full min-h-[44px] flex-wrap items-center justify-start gap-x-2 gap-y-1 whitespace-normal text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pp-ring xl:min-h-[36px]"
                >
                  {isExpanded
                    ? <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" />
                    : <ChevronRight className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" />
                  }
                  <div className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ backgroundColor: mod.color }} />
                  <span className="min-w-0 text-pp-sm font-medium wrap-anywhere">{mod.label}</span>
                  <span className="text-pp-xs text-pp-fg-muted">
                    {t('usage.tableCount', { count: mod.tables.length, countText: mod.tables.length })}
                  </span>
                  <div className="flex-1" />
                  <span className="text-pp-xs text-pp-fg-muted account-ledger-num">
                    {t('usage.rows', { count: mod.totalRows, countText: mod.totalRows.toLocaleString() })}
                  </span>
                  <span className="text-end text-pp-xs font-medium text-pp-fg-soft account-ledger-num sm:w-20">
                    {formatBytes(mod.totalBytes)}
                  </span>
                  <div className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-pp-surface-3 sm:w-16">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(pct, 1)}%`, backgroundColor: mod.color }} />
                  </div>
                </Button>

                {isExpanded && (
                  <div className="account-ledger-list bg-pp-surface-2">
                    {(search.trim() ? mod.tables : modules.find(m => m.key === mod.key)?.tables || mod.tables).map(table => {
                      const tPct = totalBytes > 0 ? (table.bytes / totalBytes) * 100 : 0
                      return (
                        <div
                          key={table.name}
                          className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 ps-7 text-pp-xs sm:ps-12"
                        >
                          <Layers className="size-3 shrink-0 text-pp-fg-muted" />
                          <span className="min-w-0 text-pp-fg-soft wrap-anywhere" title={table.name}>
                            {table.label}
                          </span>
                          <div className="flex-1" />
                          <span className="text-pp-fg-muted account-ledger-num">
                            {t('usage.rows', { count: table.rows, countText: table.rows.toLocaleString() })}
                          </span>
                          <span className="text-end font-medium text-pp-fg-soft account-ledger-num sm:w-20">
                            {formatBytes(table.bytes)}
                          </span>
                          <span className="min-w-10 text-end text-pp-fg-muted account-ledger-num">
                            {tPct.toFixed(1)}%
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          {filteredModules.length === 0 && (
            <div className="px-4 py-8 text-center text-pp-sm text-pp-fg-muted wrap-anywhere">
              {t('usage.noTablesMatch', { search })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── File Breakdown ─────────────────────────────────────────────────

function FileBreakdown({ data }: { data: BreakdownData }) {
  const t = useTranslations('account')
  const { byCategory, topFiles, totalBytes } = data.files

  const doughnutSegments = byCategory.map(c => ({
    label: c.category,
    value: c.bytes,
    color: c.color,
  }))

  if (byCategory.length === 0 && topFiles.length === 0) {
    return (
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
        <h3 className="mb-4 flex items-center gap-2 text-pp-lg font-semibold">
          <HardDrive className="size-5 shrink-0 text-pp-info" />
          {t('usage.fileStorageBreakdown')}
        </h3>
        <p className="py-8 text-center text-pp-sm text-pp-fg-muted">
          {t('usage.noFiles')}
        </p>
      </div>
    )
  }

  return (
    <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
      <div className="border-b border-pp-border p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-pp-lg font-semibold">
          <HardDrive className="size-5 shrink-0 text-pp-info" />
          {t('usage.fileStorageBreakdown')}
        </h3>
        <p className="mt-1 text-pp-sm text-pp-fg-muted">
          {t('usage.cloudflareR2')}
        </p>
      </div>

      {/* Chart + Legend */}
      {byCategory.length > 0 && (
        <div className="flex flex-col items-center gap-4 p-4 sm:flex-row sm:p-5">
          <StorageDoughnut
            segments={doughnutSegments}
            centerLabel={t('usage.total')}
            centerValue={formatBytes(totalBytes)}
            size={180}
          />

          <div className="w-full min-w-0 flex-1 space-y-2">
            {byCategory.map(cat => {
              const pct = totalBytes > 0 ? (cat.bytes / totalBytes) * 100 : 0
              return (
                <div key={cat.category} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ backgroundColor: cat.color }} />
                  <span className="min-w-0 text-pp-sm text-pp-fg-soft wrap-anywhere">{cat.category}</span>
                  <span className="text-pp-xs text-pp-fg-muted">
                    {t('usage.fileCount', { count: cat.count, countText: cat.count })}
                  </span>
                  <div className="flex-1" />
                  <span className="text-pp-xs text-pp-fg-muted account-ledger-num">
                    {formatBytes(cat.bytes)}
                  </span>
                  <span className="min-w-10 text-end text-pp-xs text-pp-fg-muted account-ledger-num">
                    {pct.toFixed(1)}%
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Top Files */}
      {topFiles.length > 0 && (
        <div className="border-t border-pp-border">
          <div className="px-4 py-3 sm:px-5">
            <h4 id="usage-largest-files-heading" className="text-pp-sm font-medium text-pp-fg-soft">{t('usage.largestFiles')}</h4>
          </div>
          <div
            role="region"
            aria-labelledby="usage-largest-files-heading"
            tabIndex={0}
            className="max-h-[320px] min-w-0 max-w-full overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pp-ring"
          >
            <table className="w-full min-w-[400px] table-fixed text-pp-xs sm:text-pp-sm [&_td]:whitespace-normal [&_th]:whitespace-normal">
              <thead className="sticky top-0 z-10 bg-pp-surface">
                <tr className="border-b border-pp-border text-pp-fg-muted">
                  <th scope="col" className="w-[34%] px-2 py-2 text-start font-medium wrap-anywhere sm:px-4">{t('usage.table.file')}</th>
                  <th scope="col" className="w-[20%] px-2 py-2 text-start font-medium wrap-anywhere">{t('usage.table.type')}</th>
                  <th scope="col" className="w-[20%] px-2 py-2 text-end font-medium wrap-anywhere">{t('usage.table.size')}</th>
                  <th scope="col" className="px-2 py-2 text-end font-medium wrap-anywhere sm:px-4">{t('usage.table.uploaded')}</th>
                </tr>
              </thead>
              <tbody>
                {topFiles.map(f => {
                  const FIcon = fileIcon(f.fileType)
                  return (
                    <tr key={f.id} className="border-b border-pp-border hover:bg-pp-surface-2">
                      <td className="px-2 py-2 wrap-anywhere sm:px-4">
                        <div className="flex min-w-0 items-center gap-2">
                          <FIcon className="hidden size-3.5 shrink-0 text-pp-fg-muted sm:block" />
                          <span className="min-w-0 text-pp-fg-soft wrap-anywhere" title={f.fileName}>
                            {f.fileName}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-pp-fg-muted wrap-anywhere">
                        {f.fileType.split('/').pop()?.toUpperCase() || '-'}
                      </td>
                      <td className="px-2 py-2 text-end font-medium text-pp-fg-soft account-ledger-num wrap-anywhere">
                        {formatBytes(f.fileSize)}
                      </td>
                      <td className="px-2 py-2 text-end text-pp-fg-muted account-ledger-num wrap-anywhere sm:px-4">
                        {shortDate(f.createdAt)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Info note */}
      <div className="rounded-b-pp-lg border-t border-pp-border bg-pp-surface-2 px-4 py-3 sm:px-5">
        <p className="flex items-center gap-1.5 text-pp-xs text-pp-fg-muted">
          <Info className="w-3 h-3 flex-shrink-0" />
          {t('usage.includesNote')}
        </p>
      </div>
    </div>
  )
}

// ─── StorageCard (existing) ─────────────────────────────────────────

function StorageCard({
  icon: Icon,
  title,
  description,
  used,
  limit,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  description: string
  used: number
  limit: number | null
}) {
  const t = useTranslations('account')
  const percentage = limit ? Math.min((used / limit) * 100, 100) : 0
  const isWarning = percentage >= 80
  const isCritical = percentage >= 95

  return (
    <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
      <div className="account-card-header flex-wrap">
        <div className="flex min-w-0 items-center gap-3">
          <div className="account-icon-box account-icon-box-accent">
            <Icon className="size-5" />
          </div>
          <div>
            <h3 className="text-pp-lg font-semibold">{title}</h3>
            <p className="text-pp-sm text-pp-fg-muted">{description}</p>
          </div>
        </div>
        {isWarning && (
          <Badge tone={isCritical ? 'danger' : 'warning'}>
            {isCritical ? t('usage.critical') : t('usage.warning')}
          </Badge>
        )}
      </div>

      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 account-ledger-num">
          <bdi className="text-pp-3xl font-semibold">{formatBytes(used)}</bdi>
          {limit && (
            <span className="text-pp-sm text-pp-fg-muted">{t('usage.of', { size: formatBytes(limit) })}</span>
          )}
        </div>

        {limit ? (
          <Meter value={percentage} aria-label={title} getValueLabel={() => t('usage.percentUsed', { percent: percentage.toFixed(1) })} className="min-w-0">
            <MeterTrack className="relative h-2.5 overflow-hidden rounded-full bg-pp-surface-3">
              <MeterIndicator className={`h-full rounded-full ${isCritical ? 'bg-pp-danger' : isWarning ? 'bg-pp-warning' : 'bg-pp-info'}`} />
              {/* 80% threshold marker */}
              <div
                className="absolute top-0 h-full w-0.5 bg-pp-warning"
                style={{ insetInlineStart: '80%' }}
                title={t('usage.thresholdWarningTitle')}
              />
              {/* 90% threshold marker */}
              <div
                className="absolute top-0 h-full w-0.5 bg-pp-danger"
                style={{ insetInlineStart: '90%' }}
                title={t('usage.thresholdCriticalTitle')}
              />
            </MeterTrack>
          </Meter>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-pp-sm text-pp-fg-muted account-ledger-num">
          <span className="font-medium">
            {limit ? t('usage.percentUsed', { percent: percentage.toFixed(1) }) : t('usage.noLimit')}
          </span>
          {limit && (
            <span>
              {t('usage.remaining', { size: formatBytes(Math.max(0, limit - used)) })}
            </span>
          )}
        </div>

        {isWarning && (
          <div className={`mt-4 flex items-start gap-3 rounded-pp-md p-3 ${isCritical ? 'bg-pp-danger-soft text-pp-danger' : 'bg-pp-warning-soft text-pp-warning'}`}>
            <AlertTriangle className="size-5 shrink-0" />
            {/*
              Your file storage limit is almost reached. Contact support to increase your file storage.
              Approaching your file storage limit. Contact support to increase your file storage.
              Both sentences now live in account.usage.limitCritical and account.usage.limitWarning.
            */}
            <p className="text-pp-sm">
              {isCritical
                ? t('usage.limitCritical')
                : t('usage.limitWarning')}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Main Page ──────────────────────────────────────────────────────

export default function UsagePage({
  params,
}: {
  params: Promise<{ tenantId: string }>
}) {
  const { tenantId } = use(params)
  const t = useTranslations('account')

  // Display captions for the subscription status codes. An unknown code keeps its raw value.
  const subscriptionStatusLabels: Record<string, string> = {
    past_due: t('usage.status.past_due'),
    cancelled: t('usage.status.cancelled'),
    suspended: t('usage.status.suspended'),
    locked: t('usage.status.locked'),
  }

  const [data, setData] = useState<UsageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')

  // Breakdown state
  const [breakdown, setBreakdown] = useState<BreakdownData | null>(null)
  const [breakdownLoading, setBreakdownLoading] = useState(true)

  const fetchUsage = useCallback(async (context?: RealtimeRefreshContext) => {
    if (context?.source === 'manual') setRefreshing(true)
    try {
      const res = await fetch(`/api/account/usage/${tenantId}`)
      if (res.ok) {
        const usageData = await res.json()
        setData({
          tenant: usageData.tenant,
          usage: usageData.usage ? {
            databaseBytes: usageData.totals?.storageBytes || 0,
            fileStorageBytes: usageData.totals?.fileStorageBytes || 0,
            updatedAt: usageData.usage.updatedAt,
          } : null,
          subscription: usageData.subscription,
          limits: {
            maxFileStorageBytes: usageData.limits?.maxFileStorageBytes || null,
          },
          canManage: usageData.canManage,
        })
        setError('')
      } else {
        const errData = await res.json()
        setError(errData.error || t('usage.loadFailed'))
      }
    } catch {
      setError(t('usage.loadFailedRetry'))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [tenantId, t])

  const fetchBreakdown = useCallback(async () => {
    setBreakdownLoading(true)
    try {
      const res = await fetch(`/api/account/usage/${tenantId}/breakdown`)
      if (res.ok) {
        const bd = await res.json()
        setBreakdown(bd)
      }
    } catch {
      // Non-critical — silently ignore
    } finally {
      setBreakdownLoading(false)
    }
  }, [tenantId])

  // Real-time updates via WebSocket
  useRealtimeDataMultiple([fetchUsage, fetchBreakdown], { entityType: 'account-usage' })

  const handleRefresh = useCallback(() => {
    fetchUsage({ source: 'manual', fresh: true, since: Date.now() })
    fetchBreakdown()
  }, [fetchUsage, fetchBreakdown])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="space-y-8">
        <div className="flex items-center gap-4">
          <Link
            href="/account"
            className="inline-flex min-h-[44px] items-center gap-1 text-pp-sm text-pp-fg-soft hover:text-pp-fg xl:min-h-[36px]"
          >
            <ArrowLeft className="w-4 h-4 rtl:-scale-x-100" />
            {t('common.back')}
          </Link>
        </div>
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <div className="account-icon-box mb-3 bg-pp-danger-soft text-pp-danger">
            <X className="size-5" />
          </div>
          <p className="text-pp-fg-muted wrap-anywhere">{error || t('usage.notFound')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <Link
            href="/account"
            className="inline-flex min-h-[44px] items-center gap-1 text-pp-sm text-pp-fg-soft hover:text-pp-fg xl:min-h-[36px]"
          >
            <ArrowLeft className="w-4 h-4 rtl:-scale-x-100" />
            {t('common.back')}
          </Link>
        </div>
        <Button
          onClick={handleRefresh}
          disabled={refreshing}
          data-variant="secondary"
          className="h-auto min-h-[44px] xl:min-h-[36px]"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          {t('common.refresh')}
        </Button>
      </div>

      {/* Hero Section */}
      <div className="flex items-start gap-3">
        <span className="account-icon-box account-icon-box-accent"><Database className="size-5" /></span>
        <div className="min-w-0">
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg wrap-anywhere">{data.tenant.name}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('usage.subtitle')}</p>
        </div>
      </div>

      {/* Plan Info Card */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="account-icon-box">
              <TrendingUp className="size-5" />
            </div>
            <div>
              <p className="text-pp-lg font-semibold">
                {t('common.standardPlan')}
              </p>
              <p className="text-pp-sm text-pp-fg-muted">
                {data.subscription?.status === 'trial'
                  ? t('usage.planFree')
                  : data.subscription?.status === 'active'
                  ? t('usage.planActive')
                  : data.subscription?.status
                  ? subscriptionStatusLabels[data.subscription.status] ?? data.subscription.status
                  : t('usage.noSubscription')}
              </p>
            </div>
          </div>
          <Button
            render={<Link href={`/account/subscription/${tenantId}`} />}
            data-variant="secondary"
            className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
          >
            {t('overview.managePlan')}
            <ArrowRight className="w-4 h-4 rtl:-scale-x-100" />
          </Button>
        </div>
      </div>

      {/* Storage Cards — prefer breakdown totals (real-time) over stored values (trigger-maintained) */}
      <div className="grid gap-4 md:grid-cols-2">
        <StorageCard
          icon={Database}
          title={t('usage.databaseStorage')}
          description={t('usage.databaseStorageDescription')}
          used={breakdown?.database.totalBytes ?? data.usage?.databaseBytes ?? 0}
          limit={null}
        />

        <StorageCard
          icon={HardDrive}
          title={t('usage.fileStorage')}
          description={t('usage.fileStorageDescription')}
          used={breakdown?.files.totalBytes ?? data.usage?.fileStorageBytes ?? 0}
          limit={data.limits.maxFileStorageBytes}
        />
      </div>

      {/* Breakdown Sections */}
      {breakdownLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
            <h3 className="mb-4 flex items-center gap-2 text-pp-lg font-semibold">
              <Database className="size-5 shrink-0 text-pp-info" />
              {t('usage.databaseBreakdown')}
            </h3>
            <BreakdownSkeleton />
          </div>
          <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
            <h3 className="mb-4 flex items-center gap-2 text-pp-lg font-semibold">
              <HardDrive className="size-5 shrink-0 text-pp-info" />
              {t('usage.fileStorageBreakdown')}
            </h3>
            <BreakdownSkeleton />
          </div>
        </div>
      ) : breakdown ? (
        <div className="grid gap-4">
          <DatabaseBreakdown data={breakdown} />
          <FileBreakdown data={breakdown} />
        </div>
      ) : null}

      {/* Threshold Legend */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs sm:p-5">
        <h3 className="mb-4 text-pp-lg font-semibold">{t('usage.storageThresholds')}</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-3 rounded-pp-md bg-pp-warning-soft p-3">
            <div className="h-8 w-1 shrink-0 rounded-full bg-pp-warning" />
            <div>
              <p className="text-pp-sm font-medium text-pp-warning">{t('usage.thresholdWarning')}</p>
              <p className="text-pp-xs text-pp-fg-soft">{t('usage.thresholdWarningHint')}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-pp-md bg-pp-danger-soft p-3">
            <div className="h-8 w-1 shrink-0 rounded-full bg-pp-danger" />
            <div>
              <p className="text-pp-sm font-medium text-pp-danger">{t('usage.thresholdCritical')}</p>
              <p className="text-pp-xs text-pp-fg-soft">{t('usage.thresholdCriticalHint')}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-pp-md bg-pp-danger-soft p-3">
            <div className="h-8 w-1 shrink-0 rounded-full bg-pp-danger" />
            <div>
              <p className="text-pp-sm font-medium text-pp-danger">{t('usage.thresholdBlocked')}</p>
              <p className="text-pp-xs text-pp-fg-soft">{t('usage.thresholdBlockedHint')}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Info Box */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-info-soft p-4">
        <div className="flex items-start gap-4">
          <div className="account-icon-box">
            <Info className="size-5 text-pp-info" />
          </div>
          <div>
            <h3 className="font-semibold text-pp-fg">{t('usage.howCalculated')}</h3>
            <p className="mt-1 text-pp-sm text-pp-fg-soft">
              {t.rich('usage.howCalculatedBody', {
                strong: (chunks) => <strong>{chunks}</strong>,
              })}
            </p>
            <ul className="mt-2 list-inside list-disc space-y-1 text-pp-sm text-pp-fg-soft">
              <li>{t.rich('usage.calcItem80', { strong: (chunks) => <strong>{chunks}</strong> })}</li>
              <li>{t.rich('usage.calcItem90', { strong: (chunks) => <strong>{chunks}</strong> })}</li>
              <li>{t.rich('usage.calcItem100', { strong: (chunks) => <strong>{chunks}</strong> })}</li>
              <li>{t('usage.calcItemDatabase')}</li>
            </ul>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-pp-sm text-pp-fg-muted">
              <RefreshCw className="w-4 h-4" />
              {t('usage.calculatedDaily')}{' '}
              <strong>{data.usage?.updatedAt ? formatDate(data.usage.updatedAt) : t('usage.never')}</strong>
            </p>
          </div>
        </div>
      </div>

      {/* File storage CTA */}
      {data.canManage && data.limits.maxFileStorageBytes && (
        <div className="rounded-pp-lg border border-pp-border bg-pp-accent-soft p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="account-icon-box account-icon-box-accent">
                <Sparkles className="size-5" />
              </div>
              <div>
                <h3 className="text-pp-lg font-semibold">{t('usage.needMoreStorage')}</h3>
                <p className="mt-1 text-pp-sm text-pp-fg-soft">
                  {t('usage.contactSupportRaise')}
                </p>
              </div>
            </div>
            <Button
              render={<Link href={`/account/subscription/${tenantId}`} />}
              data-variant="primary"
              className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
            >
              {t('sites.manageSubscription')}
              <ArrowRight className="w-4 h-4 rtl:-scale-x-100" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
