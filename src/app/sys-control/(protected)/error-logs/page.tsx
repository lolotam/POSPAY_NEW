'use client'

import { useState, useCallback, useEffect } from 'react'
import { Pagination } from '@/components/ui/pagination'
import { toast } from '@/components/ui/toast'
import { Button } from '@ui-sdk/react/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { StatCard } from '@/components/pospay/StatCard'
import { cn } from '@/lib/utils'
import {
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle,
  Clock,
  ChevronDown,
  ChevronUp,
  Filter,
  Monitor,
  User,
  Globe,
  Bug,
  Hash,
  MessageSquare,
  ExternalLink,
  Sparkles,
  Building2,
} from 'lucide-react'

interface ErrorLog {
  id: string
  tenantId: string | null
  tenantName: string | null
  tenantSlug: string | null
  level: 'error' | 'warning' | 'info'
  source: string
  message: string
  stack: string | null
  context: Record<string, unknown> | null
  aiAnalysis: string | null
  aiSuggestion: string | null
  groupHash: string | null
  resolvedAt: string | null
  createdAt: string
  errorSource: string | null
  resolutionStatus: string | null
  resolutionNotes: string | null
  occurrenceCount: number | null
  lastOccurredAt: string | null
  reportedUrl: string | null
  userDescription: string | null
  reportedByUserId: string | null
  reportedByName: string | null
}

interface Stats {
  total24h: number
  unresolvedCount: number
  userReportsCount: number
  systemCount: number
  systemNullTenantCount?: number
}

const levelConfig = {
  error: { icon: AlertCircle, color: 'text-pp-danger', bg: 'bg-pp-danger-soft', label: 'Error' },
  warning: { icon: AlertTriangle, color: 'text-pp-warning', bg: 'bg-pp-warning-soft', label: 'Warning' },
  info: { icon: Info, color: 'text-pp-info', bg: 'bg-pp-info-soft', label: 'Info' },
}

const sourceConfig: Record<string, { icon: typeof Monitor; tone: BadgeTone; label: string }> = {
  system: { icon: Monitor, tone: 'danger', label: 'System' },
  user_report: { icon: Bug, tone: 'info', label: 'User Report' },
  frontend: { icon: Globe, tone: 'warning', label: 'Frontend' },
}

const resolutionOptions: { value: string; label: string; tone: BadgeTone }[] = [
  { value: 'open', label: 'Open', tone: 'danger' },
  { value: 'investigating', label: 'Investigating', tone: 'warning' },
  { value: 'resolved', label: 'Resolved', tone: 'success' },
  { value: 'wont_fix', label: "Won't Fix", tone: 'neutral' },
]

export default function SysControlErrorLogsPage() {
  const [logs, setLogs] = useState<ErrorLog[]>([])
  const [pagination, setPagination] = useState({ page: 1, pageSize: 50, total: 0, totalPages: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [levelFilter, setLevelFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [stats, setStats] = useState<Stats | null>(null)
  const [editingNotes, setEditingNotes] = useState<string | null>(null)
  const [notesText, setNotesText] = useState('')

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    params.set('page', String(pagination.page))
    params.set('pageSize', String(pagination.pageSize))
    params.set('includeStats', 'true')
    if (levelFilter) params.set('level', levelFilter)
    if (sourceFilter) params.set('source', sourceFilter)
    if (statusFilter) params.set('resolutionStatus', statusFilter)
    if (tenantFilter) params.set('tenantId', tenantFilter)
    try {
      const res = await fetch(`/api/sys-control/error-logs?${params}`)
      if (!res.ok) throw new Error('Failed to fetch')
      const data = await res.json()
      setLogs(data.data || [])
      setPagination(data.pagination || pagination)
      if (data.stats) setStats(data.stats)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load error logs')
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.page, pagination.pageSize, levelFilter, sourceFilter, statusFilter, tenantFilter])

  useEffect(() => {
    fetchLogs()
  }, [fetchLogs])

  const handleStatusChange = useCallback(async (id: string, newStatus: string) => {
    try {
      const res = await fetch('/api/sys-control/error-logs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, resolutionStatus: newStatus }),
      })
      if (res.ok) {
        toast.success(`Status changed to ${newStatus}`)
        fetchLogs()
      } else {
        const d = await res.json()
        toast.error(d.error || 'Failed to update status')
      }
    } catch {
      toast.error('Failed to update status')
    }
  }, [fetchLogs])

  const handleSaveNotes = useCallback(async (id: string) => {
    try {
      const res = await fetch('/api/sys-control/error-logs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, resolutionNotes: notesText }),
      })
      if (res.ok) {
        toast.success('Notes saved')
        setEditingNotes(null)
        fetchLogs()
      } else {
        const d = await res.json()
        toast.error(d.error || 'Failed to save notes')
      }
    } catch {
      toast.error('Failed to save notes')
    }
  }, [notesText, fetchLogs])

  function formatRelative(dateStr: string): string {
    const d = new Date(dateStr)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return 'Just now'
    if (mins < 60) return `${mins}m ago`
    const hours = Math.floor(mins / 60)
    if (hours < 24) return `${hours}h ago`
    const days = Math.floor(hours / 24)
    return `${days}d ago`
  }

  function formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleString()
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="flex items-center gap-[8px]">
        <AlertCircle aria-hidden="true" className="size-[22px] text-pp-danger" />
        <h1 className="text-pp-xl font-semibold text-pp-fg">Error Logs (All Tenants &amp; System)</h1>
      </div>

      {stats && (
        <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Errors (24h)" value={String(stats.total24h)} />
          <StatCard label="Unresolved" value={String(stats.unresolvedCount)} />
          <StatCard label="User Reports (open)" value={String(stats.userReportsCount)} />
          <StatCard label="System errors" value={String(stats.systemCount)} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-[12px]">
        <div className="flex items-center gap-[6px]">
          <Filter aria-hidden="true" className="size-[14px] text-pp-fg-muted" />
          <span className="text-pp-sm text-pp-fg-muted">Level:</span>
          <select
            aria-label="Level"
            value={levelFilter}
            onChange={(e) => {
              setLevelFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg xl:min-h-0"
          >
            <option value="">All</option>
            <option value="error">Errors</option>
            <option value="warning">Warnings</option>
            <option value="info">Info</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">Source:</span>
          <select
            aria-label="Source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg xl:min-h-0"
          >
            <option value="">All</option>
            <option value="system">System</option>
            <option value="user_report">User Report</option>
            <option value="frontend">Frontend</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">Status:</span>
          <select
            aria-label="Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg xl:min-h-0"
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="resolved">Resolved</option>
            <option value="wont_fix">Won&apos;t Fix</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">Tenant:</span>
          <select
            aria-label="Tenant"
            value={tenantFilter}
            onChange={(e) => {
              setTenantFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg xl:min-h-0"
          >
            <option value="">All</option>
            <option value="system">System (no tenant)</option>
          </select>
        </div>
      </div>

      <Card className="p-0">
        {error ? (
          <div className="p-[32px] text-center">
            <AlertCircle aria-hidden="true" className="mx-auto mb-[8px] size-[40px] text-pp-danger" />
            <p className="text-pp-sm text-pp-fg-muted">{error}</p>
          </div>
        ) : loading ? (
          <p className="p-[32px] text-center text-pp-sm text-pp-fg-muted">Loading error logs...</p>
        ) : logs.length === 0 ? (
          <div className="p-[32px] text-center">
            <CheckCircle aria-hidden="true" className="mx-auto mb-[8px] size-[40px] text-pp-success" />
            <p className="text-pp-sm text-pp-fg-muted">No errors found</p>
          </div>
        ) : (
          <div className="divide-y divide-pp-border">
            {logs.map((log) => {
              const config = levelConfig[log.level]
              const LevelIcon = config.icon
              const isExpanded = expandedId === log.id
              const src = sourceConfig[log.errorSource || 'system'] || sourceConfig.system
              const SrcIcon = src.icon
              const status = log.resolutionStatus || 'open'
              const count = log.occurrenceCount || 1
              const tenantLabel = log.tenantId
                ? (log.tenantName || log.tenantSlug || log.tenantId)
                : 'System'
              const statusOption = resolutionOptions.find((o) => o.value === status)

              return (
                <div key={log.id} className={status === 'resolved' || status === 'wont_fix' ? 'opacity-60' : ''}>
                  <Button
                    data-variant="ghost"
                    onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    className="h-auto w-full items-start justify-start gap-[12px] whitespace-normal p-[16px] text-start"
                  >
                    <LevelIcon aria-hidden="true" className={cn('mt-[2px] shrink-0', config.color)} />
                    <span className="sr-only">{log.level}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-[8px]">
                        <span className="truncate text-pp-sm font-medium text-pp-fg">
                          {log.message.slice(0, 120)}{log.message.length > 120 ? '...' : ''}
                        </span>
                        <Badge tone={src.tone}>
                          <SrcIcon aria-hidden="true" className="size-[10px]" />
                          {src.label}
                        </Badge>
                        <span
                          className="inline-flex items-center gap-[4px] rounded-pp-sm bg-pp-surface-2 px-[6px] py-[2px] text-pp-2xs font-semibold text-pp-fg-soft"
                          title="Tenant"
                        >
                          <Building2 aria-hidden="true" className="size-[10px]" />
                          {tenantLabel}
                        </span>
                        {count > 1 && (
                          <span className="inline-flex items-center gap-[2px] rounded-pp-sm bg-pp-surface-2 px-[6px] py-[2px] text-pp-2xs font-semibold text-pp-fg-soft">
                            <Hash aria-hidden="true" className="size-[9px]" />
                            x{count}
                          </span>
                        )}
                        {status !== 'open' && (
                          <Badge tone={statusOption?.tone || 'neutral'}>
                            {statusOption?.label || status}
                          </Badge>
                        )}
                      </span>
                      <span className="mt-[4px] flex items-center gap-[12px] text-pp-xs text-pp-fg-muted">
                        <span className="font-mono">{log.source}</span>
                        <span className="flex items-center gap-[4px]">
                          <Clock aria-hidden="true" className="size-[11px]" />
                          {formatRelative(log.createdAt)}
                        </span>
                        {log.reportedByName && (
                          <span className="flex items-center gap-[4px]">
                            <User aria-hidden="true" className="size-[11px]" />
                            {log.reportedByName}
                          </span>
                        )}
                        {log.aiAnalysis && (
                          <span className="flex items-center gap-[4px] text-pp-accent">
                            <Sparkles aria-hidden="true" className="size-[11px]" />
                            AI analyzed
                          </span>
                        )}
                      </span>
                    </span>
                    {isExpanded ? (
                      <ChevronUp aria-hidden="true" className="mt-[4px] shrink-0 text-pp-fg-muted" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="mt-[4px] shrink-0 text-pp-fg-muted" />
                    )}
                  </Button>

                  {isExpanded && (
                    <div className="ms-[32px] space-y-[12px] border-t border-pp-border px-[16px] pb-[16px] pt-[12px]">
                      {log.userDescription && (
                        <div className="rounded-pp-md border border-pp-border bg-pp-info-soft p-[12px]">
                          <div className="mb-[4px] flex items-center gap-[6px]">
                            <MessageSquare aria-hidden="true" className="size-[14px] text-pp-info" />
                            <h4 className="text-pp-xs font-semibold uppercase text-pp-info">
                              User Description
                            </h4>
                            {log.reportedByName && (
                              <span className="ms-[8px] text-pp-xs text-pp-info">
                                by {log.reportedByName}
                              </span>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap text-pp-sm text-pp-fg">
                            {log.userDescription}
                          </p>
                        </div>
                      )}
                      {log.reportedUrl && (
                        <div className="flex items-center gap-[6px] text-pp-xs text-pp-fg-muted">
                          <ExternalLink aria-hidden="true" className="size-[12px]" />
                          <span>
                            Page: <bdi dir="ltr">{log.reportedUrl}</bdi>
                          </span>
                        </div>
                      )}
                      <div>
                        <h4 className="mb-[4px] text-pp-xs font-semibold uppercase text-pp-fg-muted">
                          Error Message
                        </h4>
                        <p
                          dir="ltr"
                          className="break-all rounded-pp-md bg-pp-surface-2 p-[8px] font-mono text-pp-xs text-pp-fg-soft"
                        >
                          {log.message}
                        </p>
                      </div>
                      {log.context && (
                        <div>
                          <h4 className="mb-[4px] text-pp-xs font-semibold uppercase text-pp-fg-muted">
                            Context
                          </h4>
                          <pre
                            dir="ltr"
                            className="overflow-x-auto rounded-pp-md bg-pp-surface-2 p-[8px] font-mono text-pp-xs text-pp-fg-soft"
                          >
                            {JSON.stringify(log.context, null, 2)}
                          </pre>
                        </div>
                      )}
                      {log.stack && (
                        <div>
                          <h4 className="mb-[4px] text-pp-xs font-semibold uppercase text-pp-fg-muted">
                            Stack Trace
                          </h4>
                          <pre
                            dir="ltr"
                            className="max-h-[192px] overflow-x-auto overflow-y-auto rounded-pp-md bg-pp-surface-2 p-[8px] font-mono text-pp-xs text-pp-fg-soft"
                          >
                            {log.stack}
                          </pre>
                        </div>
                      )}
                      {log.aiAnalysis && (
                        <div className="rounded-pp-md border border-pp-border bg-pp-accent-soft p-[12px]">
                          <div className="mb-[4px] flex items-center gap-[6px]">
                            <Sparkles aria-hidden="true" className="size-[14px] text-pp-accent-soft-fg" />
                            <h4 className="text-pp-xs font-semibold uppercase text-pp-accent-soft-fg">
                              AI Analysis
                            </h4>
                          </div>
                          <p className="text-pp-sm text-pp-accent-soft-fg">{log.aiAnalysis}</p>
                          {log.aiSuggestion && (
                            <div className="mt-[8px] border-t border-pp-border pt-[8px]">
                              <h5 className="mb-[4px] text-pp-xs font-semibold text-pp-accent-soft-fg">
                                Suggested Fix
                              </h5>
                              <p className="text-pp-sm text-pp-accent-soft-fg">{log.aiSuggestion}</p>
                            </div>
                          )}
                        </div>
                      )}
                      <div className="space-y-[8px] rounded-pp-md bg-pp-surface-2 p-[12px]">
                        <div className="flex items-center gap-[12px]">
                          <span className="text-pp-xs font-semibold uppercase text-pp-fg-muted">
                            Status:
                          </span>
                          <div className="flex flex-wrap gap-[4px]">
                            {resolutionOptions.map((opt) => (
                              <Button
                                key={opt.value}
                                data-size="sm"
                                data-variant={status === opt.value ? 'primary' : 'ghost'}
                                className="min-h-[44px] xl:min-h-0"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleStatusChange(log.id, opt.value)
                                }}
                              >
                                {opt.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-pp-xs font-semibold uppercase text-pp-fg-muted">
                              Notes:
                            </span>
                            {editingNotes !== log.id && (
                              <Button
                                data-variant="ghost"
                                data-size="sm"
                                className="min-h-[44px] xl:min-h-0"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setEditingNotes(log.id)
                                  setNotesText(log.resolutionNotes || '')
                                }}
                              >
                                {log.resolutionNotes ? 'Edit' : 'Add notes'}
                              </Button>
                            )}
                          </div>
                          {editingNotes === log.id ? (
                            <div className="mt-[4px] space-y-[4px]" onClick={(e) => e.stopPropagation()}>
                              <Textarea
                                aria-label="Resolution notes"
                                value={notesText}
                                onChange={(e) => setNotesText(e.target.value)}
                                rows={2}
                                placeholder="Add resolution notes..."
                                className="w-full"
                              />
                              <div className="flex gap-[4px]">
                                <Button
                                  data-variant="secondary"
                                  data-size="sm"
                                  className="min-h-[44px] xl:min-h-0"
                                  onClick={() => { void handleSaveNotes(log.id) }}
                                >
                                  Save
                                </Button>
                                <Button
                                  data-variant="ghost"
                                  data-size="sm"
                                  className="min-h-[44px] xl:min-h-0"
                                  onClick={() => setEditingNotes(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : log.resolutionNotes ? (
                            <p className="mt-[4px] text-pp-sm text-pp-fg-soft">
                              {log.resolutionNotes}
                            </p>
                          ) : (
                            <p className="mt-[4px] text-pp-xs italic text-pp-fg-muted">No notes</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-[16px] text-pp-xs text-pp-fg-muted">
                        <span>Created: {formatDate(log.createdAt)}</span>
                        {log.lastOccurredAt && count > 1 && (
                          <span>Last seen: {formatDate(log.lastOccurredAt)}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={(page) => setPagination((p) => ({ ...p, page }))}
          onPageSizeChange={(pageSize) => setPagination((p) => ({ ...p, pageSize, page: 1 }))}
          className="border-t border-pp-border px-[16px]"
        />
      </Card>
    </div>
  )
}
