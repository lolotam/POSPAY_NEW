'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Monitor, Smartphone, Laptop, Tablet, Loader2, X, LogOut, RefreshCw } from 'lucide-react'
import { toast } from '@/components/ui/toast'

interface SessionInfo {
  id: string
  scope: string
  tenantSlug: string | null
  ipAddress: string | null
  deviceName: string | null
  lastActivityAt: string
  createdAt: string
  expiresAt: string
  isCurrent: boolean
}

function getDeviceIcon(deviceName: string | null) {
  if (!deviceName) return Laptop
  const lower = deviceName.toLowerCase()
  if (lower.includes('iphone') || lower.includes('android')) return Smartphone
  if (lower.includes('ipad') || lower.includes('tablet')) return Tablet
  return Laptop
}

export function SessionsTab() {
  const t = useTranslations('account')
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingAll, setRevokingAll] = useState(false)

  /** The moment of a session; the wording around it is translated. */
  const formatRelative = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime()
    const minutes = Math.floor(diff / 60000)
    if (minutes < 1) return t('common.time.justNow')
    if (minutes < 60) return t('common.time.minutesAgo', { count: minutes, countText: String(minutes) })
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return t('common.time.hoursAgo', { count: hours, countText: String(hours) })
    const days = Math.floor(hours / 24)
    return t('common.time.daysAgo', { count: days, countText: String(days) })
  }

  const fetchSessions = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/account/sessions')
      if (res.ok) {
        const data = await res.json()
        setSessions(data.sessions || [])
      }
    } catch {
      console.error('Failed to fetch sessions')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSessions()
  }, [fetchSessions])

  const handleRevoke = async (sessionId: string) => {
    setRevokingId(sessionId)
    try {
      const res = await fetch(`/api/account/sessions/${sessionId}`, { method: 'DELETE' })
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId))
        toast.success(t('settings.sessions.revoked'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('settings.sessions.revokeFailed'))
      }
    } catch {
      toast.error(t('settings.sessions.revokeFailed'))
    } finally {
      setRevokingId(null)
    }
  }

  const handleRevokeAllOthers = async () => {
    if (!confirm(t('settings.sessions.confirmSignOutAll'))) return
    setRevokingAll(true)
    try {
      const res = await fetch('/api/account/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exceptCurrent: true }),
      })
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.isCurrent))
        toast.success(t('settings.sessions.allRevoked'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('settings.sessions.revokeAllFailed'))
      }
    } catch {
      toast.error(t('settings.sessions.revokeAllFailed'))
    } finally {
      setRevokingAll(false)
    }
  }

  return (
    <div>
      <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
            <Monitor className="w-5 h-5 text-purple-600 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('settings.sessions.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('settings.sessions.subtitle')}</p>
          </div>
        </div>
        <button
          onClick={fetchSessions}
          disabled={loading}
          className="p-2 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 rounded hover:bg-gray-100 dark:hover:bg-gray-700"
          aria-label={t('settings.sessions.refresh')}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="p-6 space-y-4">
        {loading && sessions.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : sessions.length === 0 ? (
          <div className="text-center py-12 text-gray-500 dark:text-gray-400">
            <Monitor className="w-12 h-12 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
            <p className="font-medium">{t('settings.sessions.emptyTitle')}</p>
            <p className="text-sm mt-1">{t('settings.sessions.emptyDescription')}</p>
          </div>
        ) : (
          <>
            {sessions
              .sort((a, b) => (a.isCurrent ? -1 : b.isCurrent ? 1 : 0))
              .map((s) => {
                const DeviceIcon = getDeviceIcon(s.deviceName)
                return (
                  <div
                    key={s.id}
                    className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 p-4 rounded-md border ${
                      s.isCurrent
                        ? 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20'
                        : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800'
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div className={`w-10 h-10 rounded-md flex items-center justify-center ${
                        s.isCurrent
                          ? 'bg-green-100 dark:bg-green-900/40'
                          : 'bg-gray-200 dark:bg-gray-700'
                      }`}>
                        <DeviceIcon className={`w-5 h-5 ${
                          s.isCurrent
                            ? 'text-green-600 dark:text-green-400'
                            : 'text-gray-500 dark:text-gray-400'
                        }`} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-gray-900 dark:text-white">
                            {s.deviceName || t('settings.sessions.unknownDevice')}
                          </p>
                          {s.isCurrent && (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-400">
                              {t('settings.sessions.current')}
                            </span>
                          )}
                          {s.scope === 'company' && s.tenantSlug && (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-400">
                              <bdi dir="ltr">{s.tenantSlug}</bdi>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 dark:text-gray-400">
                          {s.ipAddress && (
                            <span>
                              <bdi dir="ltr">{s.ipAddress}</bdi>
                            </span>
                          )}
                          <span>
                            {t('settings.sessions.active', { time: formatRelative(s.lastActivityAt) })}
                          </span>
                        </div>
                      </div>
                    </div>

                    {!s.isCurrent && (
                      <button
                        onClick={() => handleRevoke(s.id)}
                        disabled={revokingId === s.id}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] xl:min-h-0 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 rounded transition-colors disabled:opacity-50"
                      >
                        {revokingId === s.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <X className="w-3.5 h-3.5" />
                        )}
                        {t('settings.sessions.revoke')}
                      </button>
                    )}
                  </div>
                )
              })}

            {sessions.filter((s) => !s.isCurrent).length > 0 && (
              <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                <button
                  onClick={handleRevokeAllOthers}
                  disabled={revokingAll}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] xl:min-h-0 text-sm font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-50"
                >
                  {revokingAll ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LogOut className="w-4 h-4" />
                  )}
                  {t('settings.sessions.signOutAll')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
