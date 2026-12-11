'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { X } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/ui/pagination'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { translateDynamic } from '@/components/notifications/translation-keys'
import { useFailureText } from '@/components/notifications/failure-text'

interface SmsLog {
  id: string
  status: string
  recipientContact: string
  recipientName: string | null
  content: string
  segments: number | null
  providerMessageId: string | null
  errorMessage: string | null
  sentAt: string | null
  createdAt: string
  sentBy: string | null
  senderName: string | null
}

/** The date formats of the log, by the language of the screen. */
const DATE_TAGS: Record<string, string> = {
  ar: 'ar-KW-u-nu-latn',
  en: 'en-GB',
}

interface PaginationInfo {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

function SmsLogPageInner() {
  const t = useTranslations('notificationSettings')
  const tNav = useTranslations('nav')
  const locale = useLocale()
  const params = useParams()
  const basePath = params.slug ? `/c/${params.slug}` : ''
  const [logs, setLogs] = useState<SmsLog[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 0,
  })
  const [selectedLog, setSelectedLog] = useState<SmsLog | null>(null)
  // The sentence of a stored failure: the record keeps what it kept, and
  // the dialog shows the sentence of the public outcome.
  const failureText = useFailureText()

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        pageSize: pagination.pageSize.toString(),
      })
      if (search) params.set('search', search)
      if (statusFilter) params.set('status', statusFilter)

      const res = await fetch(`/api/sms-log?${params}`)
      if (res.ok) {
        const data = await res.json()
        setLogs(data.data || [])
        setPagination(data.pagination)
      }
    } catch (error) {
      console.error('Failed to fetch SMS logs:', error)
    } finally {
      setLoading(false)
    }
  }, [pagination.page, pagination.pageSize, search, statusFilter])

  useEffect(() => {
    fetchLogs()
  }, [fetchLogs])

  const handleSearch = (value: string) => {
    setSearch(value)
    setPagination(prev => ({ ...prev, page: 1 }))
  }

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '-'
    // The English date keeps the order of the day and the month that the log
    // always used.
    return new Date(dateStr).toLocaleString(DATE_TAGS[locale] ?? DATE_TAGS.en, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const getStatusBadge = (status: string) => {
    const styles: Record<string, string> = {
      sent: 'bg-pp-success-soft text-pp-success',
      delivered: 'bg-pp-info-soft text-pp-info',
      pending: 'bg-pp-warning-soft text-pp-warning',
      queued: 'bg-pp-warning-soft text-pp-warning',
      failed: 'bg-pp-danger-soft text-pp-danger',
    }
    return (
      <span className={`px-2 py-1 rounded-full text-sm font-medium ${styles[status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
        {translateDynamic(t, `smsLog.statusLabels.${status}`, status)}
      </span>
    )
  }

  return (
    <ListPageLayout
      module={tNav('settings')}
      moduleHref="/settings"
      title={t('smsLog.title')}
      actionContent={
        <div className="flex flex-wrap gap-2">
          <Link
            href={`${basePath}/settings/notifications/sms`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-3 py-1.5 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 transition-colors"
          >
            {t('smsLog.smsSettings')}
          </Link>
          <Link
            href={`${basePath}/settings/notifications/sms-center`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-3 py-1.5 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 transition-colors"
          >
            {t('smsLog.smsCenter')}
          </Link>
        </div>
      }
      search={search}
      setSearch={handleSearch}
      onRefresh={fetchLogs}
      searchPlaceholder={t('smsLog.searchPlaceholder')}
      filterContent={
        <>
          <select
            aria-label={t('smsLog.status')}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
          >
            <option value="">{t('smsLog.allStatuses')}</option>
            <option value="sent">{t('smsLog.statusLabels.sent')}</option>
            <option value="delivered">{t('smsLog.statusLabels.delivered')}</option>
            <option value="pending">{t('smsLog.statusLabels.pending')}</option>
            <option value="failed">{t('smsLog.statusLabels.failed')}</option>
          </select>
          {statusFilter && (
            <button
              type="button"
              onClick={() => setStatusFilter('')}
              aria-label={t('smsLog.clearStatus')}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-sm text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
            >
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('smsLog.caption')}</caption>
          <thead className="bg-pp-surface-2 border-b border-pp-border">
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.status')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.sentOn')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.sender')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.receiver')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.message')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.sms')}</th>
              <th scope="col" className="px-4 py-3 text-start font-medium text-pp-fg-muted">{t('smsLog.messageId')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {t('smsLog.loading')}
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || statusFilter ? t('smsLog.noMatch') : t('smsLog.empty')}
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr
                  key={log.id}
                  className="hover:bg-pp-surface-2 cursor-pointer"
                  onClick={() => setSelectedLog(log)}
                >
                  <td className="px-4 py-3">{getStatusBadge(log.status)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-pp-fg-soft">{formatDate(log.sentAt || log.createdAt)}</td>
                  <td className="px-4 py-3 text-pp-fg-soft">{log.senderName || '-'}</td>
                  <td className="px-4 py-3">
                    <div className="text-pp-fg"><bdi dir="ltr">{log.recipientContact}</bdi></div>
                    {log.recipientName && (
                      <div className="text-sm text-pp-fg-muted">{log.recipientName}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 max-w-[300px] text-pp-fg">
                    <div className="truncate" title={log.content}>
                      {log.content}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center text-pp-fg-soft">{log.segments || 1}</td>
                  <td className="px-4 py-3 text-sm text-pp-fg-muted">
                    {log.providerMessageId ? <bdi dir="ltr">{log.providerMessageId}</bdi> : '-'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={(page) => setPagination(prev => ({ ...prev, page }))}
          onPageSizeChange={(pageSize) => setPagination(prev => ({ ...prev, pageSize, page: 1 }))}
          className="border-t border-pp-border px-4"
        />
      </div>

      {/* Detail Modal */}
      <Modal
        isOpen={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title={t('smsLog.detailsTitle')}
        size="md"
        closeOnBackdrop
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedLog(null)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3"
            >
              {t('common.close')}
            </Button>
          </div>
        }
      >
        {selectedLog && (
          <div className="space-y-4">
            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.status')}</span>
              {getStatusBadge(selectedLog.status)}
            </div>

            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.sentOn')}</span>
              <span className="text-pp-fg">{formatDate(selectedLog.sentAt || selectedLog.createdAt)}</span>
            </div>

            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.sender')}</span>
              <span className="text-pp-fg">{selectedLog.senderName || '-'}</span>
            </div>

            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.receiver')}</span>
              <span className="text-pp-fg">
                <bdi dir="ltr">{selectedLog.recipientContact}</bdi>
                {selectedLog.recipientName && ` (${selectedLog.recipientName})`}
              </span>
            </div>

            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.segments')}</span>
              <span className="text-pp-fg">{selectedLog.segments || 1}</span>
            </div>

            <div className="flex justify-between items-center gap-2">
              <span className="text-pp-fg-muted">{t('smsLog.messageId')}</span>
              <span className="text-sm text-pp-fg-soft">
                {selectedLog.providerMessageId ? <bdi dir="ltr">{selectedLog.providerMessageId}</bdi> : '-'}
              </span>
            </div>

            <div>
              <span className="text-pp-fg-muted block mb-2">{t('smsLog.message')}</span>
              <div className="bg-pp-surface-2 p-3 rounded-md text-sm text-pp-fg whitespace-pre-wrap">
                {selectedLog.content}
              </div>
            </div>

            {selectedLog.errorMessage && (
              <div>
                <span className="text-pp-danger block mb-2">{t('smsLog.error')}</span>
                <div className="bg-pp-danger-soft p-3 rounded-md text-sm text-pp-danger">
                  {failureText(selectedLog.errorMessage)}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </ListPageLayout>
  )
}

export default function SmsLogPage() {
  return (
    <CompanyScopeGuard>
      <SmsLogPageInner />
    </CompanyScopeGuard>
  )
}