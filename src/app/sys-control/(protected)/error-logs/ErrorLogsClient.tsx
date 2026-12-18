'use client'
import { adminError, adminLabel } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { Fragment, useState, useCallback, useEffect } from 'react'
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

const COLUMN_COUNT = 9
const TH_CLASS = 'px-[8px] py-[8px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:px-[12px] md:text-pp-xs xl:px-[10px]'

export default function SysControlErrorLogsPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  const levelConfig = {
    error: { icon: AlertCircle, color: 'text-pp-danger', bg: 'bg-pp-danger-soft', label: t('error') },
    warning: { icon: AlertTriangle, color: 'text-pp-warning', bg: 'bg-pp-warning-soft', label: t('warning') },
    info: { icon: Info, color: 'text-pp-info', bg: 'bg-pp-info-soft', label: t('info') },
  }

  const sourceConfig: Record<string, { icon: typeof Monitor; tone: BadgeTone; label: string }> = {
    system: { icon: Monitor, tone: 'danger', label: t('system') },
    user_report: { icon: Bug, tone: 'info', label: t('userReport') },
    frontend: { icon: Globe, tone: 'warning', label: t('frontend') },
  }

  const resolutionOptions: { value: string; label: string; tone: BadgeTone }[] = [
    { value: 'open', label: t('open'), tone: 'danger' },
    { value: 'investigating', label: t('investigating'), tone: 'warning' },
    { value: 'resolved', label: t('resolved'), tone: 'success' },
    { value: 'wont_fix', label: t('wonTFix'), tone: 'neutral' },
  ]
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
      if (!res.ok) {
        setError(adminError(t, await res.json().catch(() => null), 'failedToFetch'))
        return
      }
      const data = await res.json()
      setLogs(data.data || [])
      setPagination(data.pagination || pagination)
      if (data.stats) setStats(data.stats)
    } catch {
      setError(t('failedToLoadErrorLogs'))
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.page, pagination.pageSize, levelFilter, sourceFilter, statusFilter, tenantFilter, t])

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
        toast.success(t('statusChanged', { status: adminLabel(t, newStatus) }))
        fetchLogs()
      } else {
        const d = await res.json()
        toast.error(adminError(t, d, 'failedToUpdateStatus'))
      }
    } catch {
      toast.error(t('failedToUpdateStatus'))
    }
  }, [fetchLogs, t])

  const handleSaveNotes = useCallback(async (id: string) => {
    try {
      const res = await fetch('/api/sys-control/error-logs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, resolutionNotes: notesText }),
      })
      if (res.ok) {
        toast.success(t('notesSaved'))
        setEditingNotes(null)
        fetchLogs()
      } else {
        const d = await res.json()
        toast.error(adminError(t, d, 'failedToSaveNotes'))
      }
    } catch {
      toast.error(t('failedToSaveNotes'))
    }
  }, [notesText, fetchLogs, t])

  function formatRelative(dateStr: string): string {
    const elapsed = formatting.context.referenceTime.getTime() - new Date(dateStr).getTime()
    return elapsed < 60_000 ? t('justNow') : formatting.formatRelativeTime(dateStr)
  }

  function formatDate(dateStr: string): string {
    return formatting.formatDateTime(dateStr)
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="flex items-center gap-[8px]">
        <AlertCircle aria-hidden="true" className="size-[22px] text-pp-danger" />
        <h1 className="text-pp-xl font-semibold text-pp-fg">{t('errorLogsAllTenantsSystem')}</h1>
      </div>

      {stats && (
        <div className="grid grid-cols-1 gap-[12px] md:grid-cols-2 xl:grid-cols-4">
          <StatCard label={t('errors24h')} value={formatting.formatCount(stats.total24h)} />
          <StatCard label={t('unresolved')} value={formatting.formatCount(stats.unresolvedCount)} />
          <StatCard label={t('userReportsOpen')} value={formatting.formatCount(stats.userReportsCount)} />
          <StatCard label={t('systemErrors')} value={formatting.formatCount(stats.systemCount)} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-[12px]">
        <div className="flex items-center gap-[6px]">
          <Filter aria-hidden="true" className="size-[14px] text-pp-fg-muted" />
          <span className="text-pp-sm text-pp-fg-muted">{t('level')}</span>
          <select
            aria-label={t('levelLabel')}
            value={levelFilter}
            onChange={(e) => {
              setLevelFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg"
          >
            <option value="">{t('all')}</option>
            <option value="error">{t('errors')}</option>
            <option value="warning">{t('warnings')}</option>
            <option value="info">{t('info')}</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">{t('source')}</span>
          <select
            aria-label={t('sourceLabel')}
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg"
          >
            <option value="">{t('all')}</option>
            <option value="system">{t('system')}</option>
            <option value="user_report">{t('userReport')}</option>
            <option value="frontend">{t('frontend')}</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">{t('status')}</span>
          <select
            aria-label={t('statusLabel')}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg"
          >
            <option value="">{t('all')}</option>
            <option value="open">{t('open')}</option>
            <option value="investigating">{t('investigating')}</option>
            <option value="resolved">{t('resolved')}</option>
            <option value="wont_fix">{t('wonTFixLabel')}</option>
          </select>
        </div>
        <div className="flex items-center gap-[6px]">
          <span className="text-pp-sm text-pp-fg-muted">{t('tenant')}</span>
          <select
            aria-label={t('tenantLabel')}
            value={tenantFilter}
            onChange={(e) => {
              setTenantFilter(e.target.value)
              setPagination((p) => ({ ...p, page: 1 }))
              setExpandedId(null)
            }}
            className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[8px] py-[4px] text-pp-fg"
          >
            <option value="">{t('all')}</option>
            <option value="system">{t('systemNoTenant')}</option>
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
          <p className="p-[32px] text-center text-pp-sm text-pp-fg-muted">{t('loadingErrorLogs')}</p>
        ) : logs.length === 0 ? (
          <div className="p-[32px] text-center">
            <CheckCircle aria-hidden="true" className="mx-auto mb-[8px] size-[40px] text-pp-success" />
            <p className="text-pp-sm text-pp-fg-muted">{t('noErrorsFound')}</p>
          </div>
        ) : (
          <div
            role="region"
            aria-label={t('errorLogsTable')}
            tabIndex={0}
            className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent"
          >
            <table className="w-full">
              <thead>
                <tr className="bg-pp-surface-2">
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>
                    <span className="sr-only">{t('details')}</span>
                  </th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('levelLabel')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('message')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('sourceLabel')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('tenantLabel')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('occurrencesColumn')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('statusLabel')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('reporter')}</th>
                  <th scope="col" className={cn(TH_CLASS, 'text-start')}>{t('time')}</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const config = levelConfig[log.level]
                  const LevelIcon = config.icon
                  const isExpanded = expandedId === log.id
                  const relativeTime = formatRelative(log.createdAt)
                  const absoluteTime = formatting.formatDateTime(log.createdAt, { seconds: true })
                  const messageLabel = `\u2068${log.message.slice(0, 60)}\u2069`
                  const timeLabel = `\u2068${absoluteTime}\u2069`
                  const idLabel = `\u2068${log.id.slice(0, 8)}\u2069`
                  const src = sourceConfig[log.errorSource || 'system'] || sourceConfig.system
                  const SrcIcon = src.icon
                  const status = log.resolutionStatus || 'open'
                  const count = log.occurrenceCount || 1
                  const tenantLabel = log.tenantId
                    ? (log.tenantName || log.tenantSlug || log.tenantId)
                    : t('system')
                  const statusOption = resolutionOptions.find((o) => o.value === status)
                  const isDimmed = status === 'resolved' || status === 'wont_fix'

                  return (
                    <Fragment key={log.id}>
                      <tr className={cn('border-b border-pp-border transition-colors', isDimmed && 'opacity-60')}>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <Button
                            data-variant="ghost"
                            data-size="sm"
                            onClick={() => setExpandedId(isExpanded ? null : log.id)}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? t('collapseRowFor', { message: messageLabel, time: timeLabel, id: idLabel }) : t('expandRowFor', { message: messageLabel, time: timeLabel, id: idLabel })}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
                          >
                            {isExpanded ? (
                              <ChevronUp aria-hidden="true" className="size-[16px] shrink-0 text-pp-fg-muted" />
                            ) : (
                              <ChevronDown aria-hidden="true" className="size-[16px] shrink-0 text-pp-fg-muted" />
                            )}
                          </Button>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <span className="inline-flex items-center gap-[6px] whitespace-nowrap">
                            <LevelIcon aria-hidden="true" className={cn('size-[16px] shrink-0', config.color)} />
                            <span className={cn('text-pp-xs font-medium md:text-pp-sm', config.color)}>
                              {adminLabel(t, log.level)}
                            </span>
                          </span>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <div className="flex min-w-0 flex-col items-start gap-[2px]">
                            <span
                              dir="ltr"
                              title={log.message}
                              className="block w-fit max-w-[130px] self-start truncate text-start text-pp-xs font-medium text-pp-fg md:max-w-[145px] md:text-pp-sm"
                            >
                              {log.message.slice(0, 120)}{log.message.length > 120 ? '...' : ''}
                            </span>
                            {log.aiAnalysis && (
                              <span className="inline-flex items-center gap-[4px] text-pp-2xs text-pp-accent">
                                <Sparkles aria-hidden="true" className="size-[11px]" />
                                {t('aiAnalyzed')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <span className="flex min-w-0 flex-col items-start gap-[4px] whitespace-nowrap">
                            <Badge tone={src.tone}>
                              <SrcIcon aria-hidden="true" className="size-[10px]" />
                              {src.label}
                            </Badge>
                            <bdi
                              dir="ltr"
                              title={log.source}
                              className="block max-w-[90px] truncate font-mono text-pp-2xs text-pp-fg-muted md:max-w-[100px]"
                            >
                              {log.source}
                            </bdi>
                          </span>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <span
                            className="inline-flex max-w-[100px] min-w-0 items-center gap-[4px] whitespace-nowrap rounded-pp-sm bg-pp-surface-2 px-[6px] py-[2px] text-pp-2xs font-semibold text-pp-fg-soft xl:max-w-[110px]"
                            title={tenantLabel}
                          >
                            <Building2 aria-hidden="true" className="size-[10px] shrink-0" />
                            <bdi className="min-w-0 truncate">{tenantLabel}</bdi>
                          </span>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <span className="inline-flex items-center gap-[2px] whitespace-nowrap text-pp-xs text-pp-fg-soft md:text-pp-sm">
                            <Hash aria-hidden="true" className="size-[11px] text-pp-fg-muted" />
                            {t('occurrences', { count, number: formatting.formatCount(count) })}
                          </span>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <Badge tone={statusOption?.tone || 'neutral'}>
                            {statusOption?.label || t('unknown')}
                          </Badge>
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          {log.reportedByName ? (
                            <span
                              className="inline-flex max-w-[90px] min-w-0 items-center gap-[4px] whitespace-nowrap text-pp-xs text-pp-fg-soft md:max-w-[100px] md:text-pp-sm"
                              title={log.reportedByName}
                            >
                              <User aria-hidden="true" className="size-[12px] shrink-0 text-pp-fg-muted" />
                              <bdi className="min-w-0 truncate">{log.reportedByName}</bdi>
                            </span>
                          ) : (
                            <>
                              <span aria-hidden="true" className="text-pp-fg-muted">—</span>
                              <span className="sr-only">{t('notReported')}</span>
                            </>
                          )}
                        </td>
                        <td className="px-[8px] align-middle md:px-[12px] xl:px-[10px]">
                          <span className="inline-flex items-center gap-[4px] whitespace-nowrap text-pp-xs text-pp-fg-muted md:text-pp-sm">
                            <Clock aria-hidden="true" className="size-[11px]" />
                            {relativeTime}
                          </span>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className={cn('border-b border-pp-border hover:bg-transparent', isDimmed && 'opacity-60')}>
                          <td colSpan={COLUMN_COUNT} className="whitespace-normal px-[8px] pb-[16px] pt-[12px] md:px-[12px] xl:px-[10px]">
                            <div className="min-w-0 max-w-[calc(100vw-64px)] space-y-[12px] md:max-w-[600px] xl:max-w-[720px]">
                              {log.userDescription && (
                                <div className="rounded-pp-md border border-pp-border bg-pp-info-soft p-[12px]">
                                  <div className="mb-[4px] flex items-center gap-[6px]">
                                    <MessageSquare aria-hidden="true" className="size-[14px] text-pp-info" />
                                    <h4 className="text-pp-xs font-semibold uppercase text-pp-info">
                                      {t('userDescription')}
                                    </h4>
                                    {log.reportedByName && (
                                      <span className="ms-[8px] min-w-0 break-words text-pp-xs text-pp-info">
                                        {t('by')} <bdi>{log.reportedByName}</bdi>
                                      </span>
                                    )}
                                  </div>
                                  <p className="whitespace-pre-wrap break-words text-pp-sm text-pp-fg [overflow-wrap:anywhere]">
                                    {log.userDescription}
                                  </p>
                                </div>
                              )}
                              {log.reportedUrl && (
                                <div className="flex min-w-0 items-start gap-[6px] text-pp-xs text-pp-fg-muted">
                                  <ExternalLink aria-hidden="true" className="mt-[2px] size-[12px] shrink-0" />
                                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                                    {t('page')} <bdi dir="ltr">{log.reportedUrl}</bdi>
                                  </span>
                                </div>
                              )}
                              <div>
                                <h4 className="mb-[4px] text-pp-xs font-semibold uppercase text-pp-fg-muted">
                                  {t('errorMessage')}
                                </h4>
                                <p
                                  dir="ltr"
                                  className="break-words rounded-pp-md bg-pp-surface-2 p-[8px] font-mono text-pp-xs text-pp-fg-soft [overflow-wrap:anywhere]"
                                >
                                  {log.message}
                                </p>
                              </div>
                              {log.context && (
                                <div>
                                  <h4 className="mb-[4px] text-pp-xs font-semibold uppercase text-pp-fg-muted">
                                    {t('context')}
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
                                    {t('stackTrace')}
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
                                      {t('aiAnalysis')}
                                    </h4>
                                  </div>
                                  <p className="break-words text-pp-sm text-pp-accent-soft-fg [overflow-wrap:anywhere]">{log.aiAnalysis}</p>
                                  {log.aiSuggestion && (
                                    <div className="mt-[8px] border-t border-pp-border pt-[8px]">
                                      <h5 className="mb-[4px] text-pp-xs font-semibold text-pp-accent-soft-fg">
                                        {t('suggestedFix')}
                                      </h5>
                                      <p className="break-words text-pp-sm text-pp-accent-soft-fg [overflow-wrap:anywhere]">{log.aiSuggestion}</p>
                                    </div>
                                  )}
                                </div>
                              )}
                              <div className="space-y-[8px] rounded-pp-md bg-pp-surface-2 p-[12px]">
                                <div className="flex items-center gap-[12px]">
                                  <span className="text-pp-xs font-semibold uppercase text-pp-fg-muted">
                                    {t('status')}
                                  </span>
                                  <div className="flex flex-wrap gap-[4px]">
                                    {resolutionOptions.map((opt) => (
                                      <Button
                                        key={opt.value}
                                        data-size="sm"
                                        data-variant={status === opt.value ? 'primary' : 'ghost'}
                                        className="min-h-[44px]"
                                        onClick={() => {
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
                                      {t('notes')}
                                    </span>
                                    {editingNotes !== log.id && (
                                      <Button
                                        data-variant="ghost"
                                        data-size="sm"
                                        className="min-h-[44px]"
                                        onClick={() => {
                                          setEditingNotes(log.id)
                                          setNotesText(log.resolutionNotes || '')
                                        }}
                                      >
                                        {log.resolutionNotes ? t('edit') : t('addNotes')}
                                      </Button>
                                    )}
                                  </div>
                                  {editingNotes === log.id ? (
                                    <div className="mt-[4px] space-y-[4px]">
                                      <Textarea
                                        aria-label={t('resolutionNotes')}
                                        value={notesText}
                                        onChange={(e) => setNotesText(e.target.value)}
                                        rows={2}
                                        placeholder={t('addResolutionNotes')}
                                        className="w-full"
                                      />
                                      <div className="flex gap-[4px]">
                                        <Button
                                          data-variant="secondary"
                                          data-size="sm"
                                          className="min-h-[44px]"
                                          onClick={() => { void handleSaveNotes(log.id) }}
                                        >
                                          {t('save')}
                                        </Button>
                                        <Button
                                          data-variant="ghost"
                                          data-size="sm"
                                          className="min-h-[44px]"
                                          onClick={() => setEditingNotes(null)}
                                        >
                                          {t('cancel')}
                                        </Button>
                                      </div>
                                    </div>
                                  ) : log.resolutionNotes ? (
                                    <p className="mt-[4px] break-words text-pp-sm text-pp-fg-soft [overflow-wrap:anywhere]">
                                      {log.resolutionNotes}
                                    </p>
                                  ) : (
                                    <p className="mt-[4px] text-pp-xs italic text-pp-fg-muted">{t('noNotes')}</p>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-[16px] gap-y-[6px] text-pp-xs text-pp-fg-muted">
                                <span className="inline-flex min-w-0 items-center gap-[4px]">
                                  <span className="font-semibold uppercase">{t('sourceLabel')}:</span>
                                  <bdi dir="ltr" className="break-words font-mono text-pp-fg-soft [overflow-wrap:anywhere]">
                                    {log.source}
                                  </bdi>
                                </span>
                                <span className="inline-flex min-w-0 items-center gap-[4px]">
                                  <span className="font-semibold uppercase">{t('tenantLabel')}:</span>
                                  <bdi className="break-words text-pp-fg-soft [overflow-wrap:anywhere]">{tenantLabel}</bdi>
                                </span>
                                <span className="inline-flex min-w-0 items-center gap-[4px]">
                                  <span className="font-semibold uppercase">{t('reporter')}:</span>
                                  {log.reportedByName ? (
                                    <bdi className="break-words text-pp-fg-soft [overflow-wrap:anywhere]">{log.reportedByName}</bdi>
                                  ) : (
                                    <span className="italic">{t('notReported')}</span>
                                  )}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-[16px] text-pp-xs text-pp-fg-muted">
                                <span>{t('created')} {formatDate(log.createdAt)}</span>
                                {log.lastOccurredAt && count > 1 && (
                                  <span>{t('lastSeen')} {formatDate(log.lastOccurredAt)}</span>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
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
