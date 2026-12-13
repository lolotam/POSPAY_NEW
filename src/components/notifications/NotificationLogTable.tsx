'use client'

import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'
import { LONG_RELATIVE_TIME_POLICY } from '@/i18n/formatting'
import { Pagination } from '@/components/ui/pagination'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { translateDynamic } from './translation-keys'
import { useFailureText } from './failure-text'

interface NotificationLog {
  id: string
  channel: 'sms' | 'email'
  status: 'pending' | 'sent' | 'delivered' | 'failed'
  recipientName?: string | null
  recipientContact: string
  subject?: string | null
  content: string
  entityType?: string | null
  entityReference?: string | null
  provider?: string | null
  errorMessage?: string | null
  segments?: number | null
  cost?: string | null
  sentAt?: string | null
  createdAt: string
  templateName?: string | null
  sentByName?: string | null
}

interface NotificationLogTableProps {
  channel?: 'sms' | 'email' | 'all'
}

/**
 * The table of the log of the notifications.
 *
 * The relative time of a row is read through the shared layer of station
 * 2.7: the ladder of the log is the long one (a minute, an hour, a day, a
 * month, and the absolute date after a year), and every row of the table is
 * measured from the clock of the screen.
 */
export function NotificationLogTable({ channel = 'all' }: NotificationLogTableProps) {
  const t = useTranslations('notificationSettings')
  const { describe } = useErrorDisplay()
  // The sentence of a stored failure: the record keeps what it kept, and
  // the screen shows the sentence of the public outcome.
  const failureText = useFailureText()
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [resending, setResending] = useState<string | null>(null)
  const [resendError, setResendError] = useState<string | null>(null)

  const {
    data: logs,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<NotificationLog>({
    endpoint: '/api/notification-logs',
    entityType: 'notification-log' as const,
    storageKey: 'notification-logs-page-size',
    additionalParams: {
      channel: channel !== 'all' ? channel : '',
      status: statusFilter !== 'all' ? statusFilter : '',
    },
  })
  const referenceTime = useListReferenceTime(logs)
  const formatting = useFormatting({ referenceTime })

  const getStatusBadge = (status: string) => {
    const styles = {
      pending: 'bg-pp-warning-soft text-pp-warning',
      sent: 'bg-pp-info-soft text-pp-info',
      delivered: 'bg-pp-success-soft text-pp-success',
      failed: 'bg-pp-danger-soft text-pp-danger',
    }
    return (
      <span className={`px-2 py-1 rounded-full text-[12px] xl:text-sm font-medium ${styles[status as keyof typeof styles] || 'bg-pp-surface-2'}`}>
        {translateDynamic(t, `logs.status.${status}`, status)}
      </span>
    )
  }

  const getChannelIcon = (ch: string) => {
    return ch === 'sms' ? (
      <svg className="w-4 h-4 text-pp-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
      </svg>
    ) : (
      <svg className="w-4 h-4 text-pp-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
    )
  }

  /**
   * The relative time of a moment, in the language of the screen.
   *
   * Every row uses the same reference, refreshed when the log data changes.
   */
  const formatDate = useCallback(
    (dateStr: string): string =>
      formatting.formatRelativeTime(
        dateStr,
        formatting.context.referenceTime,
        LONG_RELATIVE_TIME_POLICY,
      ),
    [formatting],
  )

  const handleResend = async (log: NotificationLog) => {
    setResending(log.id)
    setResendError(null)
    try {
      const res = await fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          channel: log.channel,
          recipients: [{ contact: log.recipientContact, name: log.recipientName }],
          smsContent: log.channel === 'sms' ? log.content : undefined,
          emailSubject: log.channel === 'email' ? log.subject : undefined,
          emailBody: log.channel === 'email' ? log.content : undefined,
          entityType: log.entityType,
          entityReference: log.entityReference,
        }),
      })

      const data = await res.json().catch(() => null)

      // The status of the answer is not the outcome of the operation: a
      // failed send answers 200 with a failed result.
      if (!res.ok) {
        setResendError(t('logs.resendFailed'))
        return
      }

      const failed = (data?.totalFailed ?? 0) > 0 || data?.success === false
      if (failed) {
        const firstIssue = data?.results?.find((r: { success: boolean }) => !r.success)?.issue
        const descriptor = firstIssue
          ? resolveErrorDescriptor({ issue: firstIssue })
          : resolveErrorDescriptor({ error: data?.results?.find((r: { success: boolean }) => !r.success)?.errorMessage })
        setResendError(descriptor ? describe(descriptor) : t('logs.resendFailed'))
        return
      }

      refresh()
    } catch {
      setResendError(t('logs.resendFailed'))
    } finally {
      setResending(null)
    }
  }

  const handleExport = () => {
    // Export current logs as CSV
    const headers = [
      t('logs.sent'),
      t('logs.channel'),
      t('logs.recipient'),
      t('logs.content'),
      t('common.status'),
      t('smsLog.error'),
    ]
    const rows = logs.map(log => [
      log.sentAt || log.createdAt,
      log.channel === 'sms' ? t('logs.channelSms') : t('logs.channelEmail'),
      log.recipientContact,
      log.subject || log.content.substring(0, 50),
      translateDynamic(t, `logs.status.${log.status}`, log.status),
      // The export of this screen is a display of this screen: it shows the
      // sentence of the public outcome, never the answer of a provider.
      failureText(log.errorMessage),
    ])

    const csv = [headers.join(','), ...rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `notification-logs-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap gap-3 md:gap-4 items-center">
        <div className="flex-1 min-w-[200px]">
          <Input
            placeholder={t('logs.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          aria-label={t('logs.filterStatus')}
          className="block min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">{t('logs.allStatus')}</option>
          <option value="pending">{t('logs.status.pending')}</option>
          <option value="sent">{t('logs.status.sent')}</option>
          <option value="delivered">{t('logs.status.delivered')}</option>
          <option value="failed">{t('logs.status.failed')}</option>
        </select>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleExport}
          className="h-auto min-h-[44px] xl:min-h-0"
        >
          {t('logs.exportCsv')}
        </Button>
      </div>

      {resendError && (
        <div className="p-3 rounded-md bg-pp-danger-soft text-pp-danger text-sm">
          {resendError}
        </div>
      )}

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border overflow-hidden">
        <div className="overflow-x-auto list-container-xl">
          <table className="min-w-full divide-y divide-pp-border text-[12px] xl:text-sm">
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('logs.channel')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('logs.recipient')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('logs.content')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('common.status')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('logs.related')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('logs.sent')}</th>
                <th className="px-4 py-3 text-start text-[11px] xl:text-sm font-medium text-pp-fg-muted uppercase">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="bg-pp-surface divide-y divide-pp-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                    {t('logs.loading')}
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                    {t('logs.empty')}
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {getChannelIcon(log.channel)}
                        <span className="text-[12px] xl:text-sm">
                          {log.channel === 'sms' ? t('logs.channelSms') : t('logs.channelEmail')}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div>
                        {log.recipientName && (
                          <div className="text-[12px] xl:text-sm font-medium text-pp-fg">
                            {log.recipientName}
                          </div>
                        )}
                        <div className="text-[12px] xl:text-sm text-pp-fg-muted"><bdi dir="ltr">{log.recipientContact}</bdi></div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="max-w-xs">
                        {log.subject && (
                          <div className="text-[12px] xl:text-sm font-medium text-pp-fg truncate">
                            {log.subject}
                          </div>
                        )}
                        <div className="text-[12px] xl:text-sm text-pp-fg-muted truncate">
                          {log.content.replace(/<[^>]+>/g, '').substring(0, 50)}...
                        </div>
                        {log.templateName && (
                          <div className="text-[12px] xl:text-sm text-pp-primary">
                            {t('logs.template', { name: log.templateName })}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div>
                        {getStatusBadge(log.status)}
                        {log.status === 'failed' && log.errorMessage && (
                          <div className="text-[12px] xl:text-sm text-pp-danger mt-1 max-w-[150px] truncate" title={failureText(log.errorMessage)}>
                            {failureText(log.errorMessage)}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {log.entityType && (
                        <div className="text-[12px] xl:text-sm">
                          <span className="text-pp-fg-muted">{log.entityType}</span>
                          {log.entityReference && (
                            <span className="text-pp-fg ms-1"><bdi dir="ltr">{log.entityReference}</bdi></span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-[12px] xl:text-sm text-pp-fg-muted">
                        {formatDate(log.sentAt || log.createdAt)}
                      </div>
                      {log.sentByName && (
                        <div className="text-[12px] xl:text-sm text-pp-fg-muted">{t('logs.by', { name: log.sentByName })}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {log.status === 'failed' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleResend(log)}
                          disabled={resending === log.id}
                          className="h-auto min-h-[44px] xl:min-h-0 text-[12px] xl:text-sm"
                        >
                          {resending === log.id ? t('logs.resending') : t('logs.resend')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t px-4"
        />
      </div>
    </div>
  )
}
