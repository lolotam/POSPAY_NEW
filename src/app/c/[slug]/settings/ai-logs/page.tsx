'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { toast } from '@/components/ui/toast'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import {
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle,
  Clock,
  ChevronDown,
  ChevronUp,
  Bot,
  Sparkles,
  Filter,
  Monitor,
  User,
  Globe,
  Bug,
  Hash,
  MessageSquare,
  ExternalLink,
} from 'lucide-react'

interface ErrorLog {
  id: string
  tenantId: string | null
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
  frontendCount: number
  systemCount: number
}

/**
 * The look of a level. The word the user reads is the display string of the
 * section; the style belongs to the screen.
 */
const LEVEL_STYLES = {
  error: { icon: AlertCircle, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  warning: { icon: AlertTriangle, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  info: { icon: Info, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
} as const

const SOURCE_STYLES: Record<string, { icon: typeof Monitor; color: string; bg: string }> = {
  system: { icon: Monitor, color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  user_report: { icon: Bug, color: 'text-pp-info', bg: 'bg-pp-info-soft' },
  frontend: { icon: Globe, color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
}

function AILogsPageInner() {
  const t = useTranslations('settings')
  const formatting = useFormatting()
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [levelFilter, setLevelFilter] = useState<string>('')
  const [sourceTab, setSourceTab] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [stats, setStats] = useState<Stats | null>(null)
  const [editingNotes, setEditingNotes] = useState<string | null>(null)
  const [notesText, setNotesText] = useState('')
  const notesTextRef = useRef(notesText)

  const {
    data: logs,
    pagination,
    loading,
    error: listError,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<ErrorLog>({
    endpoint: '/api/ai/error-logs',
    entityType: 'ai-error',
    storageKey: 'ai-logs-page-size',
    additionalParams: {
      ...(levelFilter ? { level: levelFilter } : {}),
      ...(sourceTab ? { source: sourceTab } : {}),
      ...(statusFilter ? { resolutionStatus: statusFilter } : {}),
      includeStats: 'true',
    },
  })

  /**
   * The display string of every value the server sends. The value keeps its
   * own name; the word the user reads belongs to the section.
   */
  const LEVEL_LABELS: Record<string, string> = useMemo(
    () => ({
      error: t('aiLogs.levels.error'),
      warning: t('aiLogs.levels.warning'),
      info: t('aiLogs.levels.info'),
    }),
    [t],
  )

  const SOURCE_LABELS: Record<string, string> = useMemo(
    () => ({
      system: t('aiLogs.sources.system'),
      user_report: t('aiLogs.sources.userReport'),
      frontend: t('aiLogs.sources.frontend'),
    }),
    [t],
  )

  const STATUS_LABELS: Record<string, string> = useMemo(
    () => ({
      open: t('aiLogs.statuses.open'),
      investigating: t('aiLogs.statuses.investigating'),
      resolved: t('aiLogs.statuses.resolved'),
      wont_fix: t('aiLogs.statuses.wontFix'),
    }),
    [t],
  )

  const tabs = useMemo(
    () => [
      { key: '', label: t('aiLogs.tabs.all'), icon: AlertCircle },
      { key: 'system', label: t('aiLogs.tabs.system'), icon: Monitor },
      { key: 'user_report', label: t('aiLogs.tabs.userReports'), icon: Bug },
      { key: 'frontend', label: t('aiLogs.tabs.frontend'), icon: Globe },
    ],
    [t],
  )

  const resolutionOptions = useMemo(
    () => [
      { value: 'open', label: STATUS_LABELS.open, color: 'text-pp-danger bg-pp-danger-soft' },
      { value: 'investigating', label: STATUS_LABELS.investigating, color: 'text-pp-warning bg-pp-warning-soft' },
      { value: 'resolved', label: STATUS_LABELS.resolved, color: 'text-pp-success bg-pp-success-soft' },
      { value: 'wont_fix', label: STATUS_LABELS.wont_fix, color: 'text-pp-fg-soft bg-pp-surface-2' },
    ],
    [STATUS_LABELS],
  )

  /**
   * The failure of the list is read through the error contract, so the user
   * never reads the English sentence of the server.
   */
  const listDescriptor = listError ? resolveErrorDescriptor({ error: listError }) : null

  // Fetch stats independently
  const refreshStats = useCallback(() => {
    fetch('/api/ai/error-logs?page=1&pageSize=1&includeStats=true')
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (data?.stats) setStats(data.stats) })
      .catch(() => {})
  }, [])

  // Load stats on mount and when filters change
  useEffect(() => {
    refreshStats()
  }, [refreshStats, sourceTab, levelFilter, statusFilter])

  const handleStatusChange = useCallback(async (id: string, newStatus: string) => {
    try {
      const res = await fetch('/api/ai/error-logs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, resolutionStatus: newStatus }),
      })
      if (res.ok) {
        toast.success(t('aiLogs.toasts.statusChanged', { status: STATUS_LABELS[newStatus] ?? newStatus }))
        refresh()
        refreshStats()
        return
      }
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
    } catch {
      toast.error(describeNetwork())
    }
  }, [refresh, refreshStats, t, describe, describeStatus, describeNetwork, STATUS_LABELS])

  // Keep ref in sync with state
  useEffect(() => { notesTextRef.current = notesText }, [notesText])

  const handleSaveNotes = useCallback(async (id: string) => {
    try {
      const res = await fetch('/api/ai/error-logs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, resolutionNotes: notesTextRef.current }),
      })
      if (res.ok) {
        toast.success(t('aiLogs.toasts.notesSaved'))
        setEditingNotes(null)
        refresh()
        refreshStats()
        return
      }
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
    } catch {
      toast.error(describeNetwork())
    }
  }, [refresh, refreshStats, t, describe, describeStatus, describeNetwork])

  function formatRelative(dateStr: string): string {
    const d = new Date(dateStr)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return t('aiLogs.time.justNow')
    if (mins < 60) return t('aiLogs.time.minutesAgo', { minutes: mins })
    const hours = Math.floor(mins / 60)
    if (hours < 24) return t('aiLogs.time.hoursAgo', { hours })
    const days = Math.floor(hours / 24)
    return t('aiLogs.time.daysAgo', { days })
  }

  function formatDate(dateStr: string): string {
    return formatting.formatInstant(dateStr)
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Bot size={22} className="text-pp-info" aria-hidden="true" />
        <h1 className="text-xl font-semibold text-pp-fg">{t('aiLogs.title')}</h1>
      </div>

      {/* Stats Bar */}
      {stats && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <p className="text-xs text-pp-fg-muted">{t('aiLogs.stats.errors24h')}</p>
            <p className="text-2xl font-bold text-pp-fg tabular-nums">{stats.total24h}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <p className="text-xs text-pp-fg-muted">{t('aiLogs.stats.unresolved')}</p>
            <p className="text-2xl font-bold text-pp-danger tabular-nums">{stats.unresolvedCount}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <p className="text-xs text-pp-fg-muted">{t('aiLogs.stats.userReports')}</p>
            <p className="text-2xl font-bold text-pp-info tabular-nums">{stats.userReportsCount}</p>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <p className="text-xs text-pp-fg-muted">{t('aiLogs.stats.frontend24h')}</p>
            <p className="text-2xl font-bold text-pp-warning tabular-nums">{stats.frontendCount}</p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-pp-border overflow-x-auto">
        {tabs.map(tab => {
          const TabIcon = tab.icon
          const isActive = sourceTab === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => { setSourceTab(tab.key); setPage(1); setExpandedId(null) }}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                isActive
                  ? 'border-pp-accent text-pp-accent'
                  : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
              }`}
            >
              <TabIcon size={14} aria-hidden="true" />
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Filter size={14} className="text-pp-fg-muted" aria-hidden="true" />
          <span className="text-sm text-pp-fg-muted">{t('aiLogs.filters.level')}</span>
          <select
            value={levelFilter}
            aria-label={t('aiLogs.filters.level')}
            onChange={e => { setLevelFilter(e.target.value); setPage(1); setExpandedId(null) }}
            className="min-h-[44px] xl:min-h-0 text-sm border border-pp-border-strong rounded-md px-2 py-1 bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          >
            <option value="">{t('aiLogs.filters.all')}</option>
            <option value="error">{t('aiLogs.filters.levelError')}</option>
            <option value="warning">{t('aiLogs.filters.levelWarning')}</option>
            <option value="info">{t('aiLogs.filters.levelInfo')}</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-sm text-pp-fg-muted">{t('aiLogs.filters.status')}</span>
          <select
            value={statusFilter}
            aria-label={t('aiLogs.filters.status')}
            onChange={e => { setStatusFilter(e.target.value); setPage(1); setExpandedId(null) }}
            className="min-h-[44px] xl:min-h-0 text-sm border border-pp-border-strong rounded-md px-2 py-1 bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          >
            <option value="">{t('aiLogs.filters.all')}</option>
            <option value="open">{t('aiLogs.filters.statusOpen')}</option>
            <option value="investigating">{t('aiLogs.filters.statusInvestigating')}</option>
            <option value="resolved">{t('aiLogs.filters.statusResolved')}</option>
            <option value="wont_fix">{t('aiLogs.filters.statusWontFix')}</option>
          </select>
        </div>
      </div>

      {/* Error List */}
      <div className="bg-pp-surface rounded border border-pp-border">
        {listError ? (
          <div className="p-8 text-center">
            <AlertCircle size={40} className="mx-auto text-pp-danger mb-2" aria-hidden="true" />
            <p className="text-pp-fg-muted">{listDescriptor ? describe(listDescriptor) : t('aiLogs.loadError')}</p>
          </div>
        ) : loading ? (
          <div className="p-8 text-center text-pp-fg-muted">{t('aiLogs.loading')}</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center">
            <CheckCircle size={40} className="mx-auto text-pp-success mb-2" aria-hidden="true" />
            <p className="text-pp-fg-muted">{t('aiLogs.empty')}</p>
          </div>
        ) : (
          <div className="divide-y divide-pp-border">
            {logs.map(log => {
              const levelStyle = LEVEL_STYLES[log.level] ?? LEVEL_STYLES.error
              const LevelIcon = levelStyle.icon
              const isExpanded = expandedId === log.id
              const sourceKey = log.errorSource || 'system'
              const source = SOURCE_STYLES[sourceKey] ?? SOURCE_STYLES.system
              const SrcIcon = source.icon
              const status = log.resolutionStatus || 'open'
              const count = log.occurrenceCount || 1

              return (
                <div key={log.id} className={status === 'resolved' || status === 'wont_fix' ? 'opacity-60' : ''}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    className="w-full min-h-[44px] flex items-start gap-3 p-4 text-start hover:bg-pp-surface-2 transition-colors"
                  >
                    <LevelIcon size={18} className={`mt-0.5 flex-shrink-0 ${levelStyle.color}`} aria-hidden="true" />
                    <span className="sr-only">{LEVEL_LABELS[log.level]}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-pp-fg truncate max-w-full">
                          <bdi dir="ltr">{log.message.slice(0, 120)}{log.message.length > 120 ? '...' : ''}</bdi>
                        </span>
                        {/* Source badge */}
                        <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${source.bg} ${source.color}`}>
                          <SrcIcon size={10} aria-hidden="true" />
                          {SOURCE_LABELS[sourceKey] ?? sourceKey}
                        </span>
                        {/* Occurrence count */}
                        {count > 1 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-pp-surface-2 text-pp-fg-soft">
                            <Hash size={9} aria-hidden="true" />
                            x{count}
                          </span>
                        )}
                        {/* Resolution status badge */}
                        {status !== 'open' && (
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            resolutionOptions.find(o => o.value === status)?.color || ''
                          }`}>
                            {STATUS_LABELS[status] ?? status}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-pp-fg-muted">
                        <span className="font-mono"><bdi dir="ltr">{log.source}</bdi></span>
                        <span className="flex items-center gap-1">
                          <Clock size={11} aria-hidden="true" />
                          {formatRelative(log.createdAt)}
                        </span>
                        {log.reportedByName && (
                          <span className="flex items-center gap-1">
                            <User size={11} aria-hidden="true" />
                            {log.reportedByName}
                          </span>
                        )}
                        {log.aiAnalysis && (
                          <span className="flex items-center gap-1 text-pp-info">
                            <Sparkles size={11} aria-hidden="true" />
                            {t('aiLogs.labels.aiAnalyzed')}
                          </span>
                        )}
                      </div>
                    </div>
                    {isExpanded ? (
                      <ChevronUp size={16} className="text-pp-fg-muted flex-shrink-0 mt-1" aria-hidden="true" />
                    ) : (
                      <ChevronDown size={16} className="text-pp-fg-muted flex-shrink-0 mt-1" aria-hidden="true" />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-4 space-y-3 border-t border-pp-border pt-3 ms-4 sm:ms-8">
                      {/* User report description */}
                      {log.userDescription && (
                        <div className="bg-pp-info-soft rounded p-3 border border-pp-info/30">
                          <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                            <MessageSquare size={14} className="text-pp-info" aria-hidden="true" />
                            <h4 className="text-xs font-semibold text-pp-info uppercase">{t('aiLogs.sections.userDescription')}</h4>
                            {log.reportedByName && (
                              <span className="text-xs text-pp-info ms-2">{t('aiLogs.labels.by', { name: log.reportedByName })}</span>
                            )}
                          </div>
                          <p className="text-sm text-pp-fg whitespace-pre-wrap">{log.userDescription}</p>
                        </div>
                      )}

                      {/* Reported URL */}
                      {log.reportedUrl && (
                        <div className="flex items-center gap-1.5 text-xs text-pp-fg-muted min-w-0">
                          <ExternalLink size={12} className="shrink-0" aria-hidden="true" />
                          <span className="break-all">{t('aiLogs.labels.page')} <bdi dir="ltr">{log.reportedUrl}</bdi></span>
                        </div>
                      )}

                      {/* Full error message */}
                      <div>
                        <h4 className="text-xs font-semibold text-pp-fg-muted uppercase mb-1">{t('aiLogs.sections.errorMessage')}</h4>
                        <p className="text-sm text-pp-fg-soft font-mono bg-pp-surface-2 rounded p-2 break-all">
                          <bdi dir="ltr">{log.message}</bdi>
                        </p>
                      </div>

                      {/* Context */}
                      {log.context && (
                        <div>
                          <h4 className="text-xs font-semibold text-pp-fg-muted uppercase mb-1">{t('aiLogs.sections.context')}</h4>
                          <pre className="text-xs text-pp-fg-soft font-mono bg-pp-surface-2 rounded p-2 overflow-x-auto">
                            <bdi dir="ltr">{JSON.stringify(log.context, null, 2)}</bdi>
                          </pre>
                        </div>
                      )}

                      {/* Stack trace */}
                      {log.stack && (
                        <div>
                          <h4 className="text-xs font-semibold text-pp-fg-muted uppercase mb-1">{t('aiLogs.sections.stackTrace')}</h4>
                          <pre className="text-xs text-pp-fg-soft font-mono bg-pp-surface-2 rounded p-2 overflow-x-auto max-h-48 overflow-y-auto">
                            <bdi dir="ltr">{log.stack}</bdi>
                          </pre>
                        </div>
                      )}

                      {/* AI Analysis */}
                      {log.aiAnalysis && (
                        <div className="bg-pp-info-soft rounded p-3 border border-pp-info/30">
                          <div className="flex items-center gap-1.5 mb-1">
                            <Sparkles size={14} className="text-pp-info" aria-hidden="true" />
                            <h4 className="text-xs font-semibold text-pp-info uppercase">{t('aiLogs.sections.aiAnalysis')}</h4>
                          </div>
                          <p className="text-sm text-pp-fg">{log.aiAnalysis}</p>
                          {log.aiSuggestion && (
                            <div className="mt-2 pt-2 border-t border-pp-info/20">
                              <h5 className="text-xs font-semibold text-pp-info mb-1">{t('aiLogs.sections.suggestedFix')}</h5>
                              <p className="text-sm text-pp-fg-soft">{log.aiSuggestion}</p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Resolution workflow — disabled for user-reported logs (only sys-control can change) */}
                      <div className="bg-pp-surface-2 rounded p-3 space-y-2">
                        {log.errorSource === 'user_report' ? (
                          <p className="text-xs text-pp-warning">
                            {t('aiLogs.userReportLocked')}
                          </p>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-xs font-semibold text-pp-fg-muted uppercase">{t('aiLogs.sections.status')}</span>
                              <div className="flex flex-wrap gap-1">
                                {resolutionOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleStatusChange(log.id, opt.value)
                                    }}
                                    className={`min-h-[44px] xl:min-h-0 px-2 py-0.5 text-xs rounded font-medium transition-colors ${
                                      status === opt.value
                                        ? opt.color + ' ring-1 ring-current'
                                        : 'text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-3'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-pp-fg-muted uppercase">{t('aiLogs.sections.notes')}</span>
                                {editingNotes !== log.id && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setEditingNotes(log.id)
                                      setNotesText(log.resolutionNotes || '')
                                    }}
                                    className="min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-accent hover:text-pp-accent-hover"
                                  >
                                    {log.resolutionNotes ? t('aiLogs.notes.edit') : t('aiLogs.notes.add')}
                                  </button>
                                )}
                              </div>
                              {editingNotes === log.id ? (
                                <div className="mt-1 space-y-1" onClick={e => e.stopPropagation()}>
                                  <textarea
                                    value={notesText}
                                    onChange={e => setNotesText(e.target.value)}
                                    className="w-full px-2 py-1 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                                    rows={2}
                                    placeholder={t('aiLogs.notes.placeholder')}
                                  />
                                  <div className="flex gap-1">
                                    <Button
                                      type="button"
                                      data-variant="primary"
                                      pendingAnnouncement=""
                                      onClick={() => handleSaveNotes(log.id)}
                                      className={hierarchyStyles.primaryButton + ' h-auto min-h-[44px] xl:min-h-0'}
                                    >
                                      {t('common.save')}
                                    </Button>
                                    <Button
                                      type="button"
                                      data-variant="secondary"
                                      pendingAnnouncement=""
                                      onClick={() => setEditingNotes(null)}
                                      className={hierarchyStyles.secondaryButton + ' h-auto min-h-[44px] xl:min-h-0'}
                                    >
                                      {t('common.cancel')}
                                    </Button>
                                  </div>
                                </div>
                              ) : log.resolutionNotes ? (
                                <p className="text-sm text-pp-fg-soft mt-1">{log.resolutionNotes}</p>
                              ) : (
                                <p className="text-xs text-pp-fg-muted mt-1 italic">{t('aiLogs.notes.none')}</p>
                              )}
                            </div>
                          </>
                        )}
                      </div>

                      {/* Timestamps */}
                      <div className="flex flex-wrap items-center gap-4 text-xs text-pp-fg-muted">
                        <span>{t('aiLogs.labels.created', { date: formatDate(log.createdAt) })}</span>
                        {log.lastOccurredAt && count > 1 && (
                          <span>{t('aiLogs.labels.lastSeen', { date: formatDate(log.lastOccurredAt) })}</span>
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
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4"
        />
      </div>
    </div>
  )
}

export default function AILogsPage() {
  return (
    <CompanyScopeGuard>
      <AILogsPageInner />
    </CompanyScopeGuard>
  )
}