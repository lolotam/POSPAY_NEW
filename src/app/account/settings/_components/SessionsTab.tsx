'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Monitor, Smartphone, Laptop, Tablet, Loader2, X, LogOut, RefreshCw } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { useRelativeTime } from '@/components/account/relative-time'
import { Badge } from '@/components/pospay/Badge'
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
  const formatRelative = useRelativeTime()
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingAll, setRevokingAll] = useState(false)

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
      <div className="account-card-header gap-3">
        <div className="flex items-center gap-3">
          <span className="account-icon-box bg-pp-accent-soft text-pp-accent-soft-fg">
            <Monitor className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('settings.sessions.title')}</h2>
            <p className="text-pp-xs text-pp-fg-muted">{t('settings.sessions.subtitle')}</p>
          </div>
        </div>
        <Button
          type="button"
          data-variant="ghost"
          onClick={fetchSessions}
          disabled={loading}
          className="h-auto w-auto shrink-0 min-h-[44px] min-w-[44px] xl:min-h-[36px] xl:min-w-[36px] p-2 text-pp-fg-muted hover:text-pp-fg"
          aria-label={t('settings.sessions.refresh')}
        >
          <RefreshCw aria-hidden="true" className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="p-6 sm:p-8 space-y-4">
        {loading && sessions.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
          </div>
        ) : sessions.length === 0 ? (
          <div className="text-center py-12 text-pp-fg-muted">
            <Monitor className="w-12 h-12 mx-auto mb-3" />
            <p className="font-medium text-pp-fg">{t('settings.sessions.emptyTitle')}</p>
            <p className="text-pp-sm mt-1">{t('settings.sessions.emptyDescription')}</p>
          </div>
        ) : (
          <>
            {sessions
              .slice()
              .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
              .map((s) => {
                const DeviceIcon = getDeviceIcon(s.deviceName)
                return (
                  <div
                    key={s.id}
                    className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 p-4 rounded-pp-md border ${
                      s.isCurrent
                        ? 'border-pp-success/40 bg-pp-success-soft/40'
                        : 'border-pp-border bg-pp-surface-2/60'
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <span className={`account-icon-box ${s.isCurrent ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-surface-3 text-pp-fg-muted'}`}>
                        <DeviceIcon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-pp-fg break-words min-w-0">
                            <bdi dir="ltr">{s.deviceName || t('settings.sessions.unknownDevice')}</bdi>
                          </p>
                          {s.isCurrent && <Badge tone="success">{t('settings.sessions.current')}</Badge>}
                          {s.scope === 'company' && s.tenantSlug && (
                            <Badge tone="info">
                              <bdi dir="ltr">{s.tenantSlug}</bdi>
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center flex-wrap gap-3 mt-1 text-pp-xs text-pp-fg-muted">
                          {s.ipAddress && (
                            <span>
                              <bdi dir="ltr">{s.ipAddress}</bdi>
                            </span>
                          )}
                          <span>
                            {t('settings.sessions.active', {
                              time: formatRelative(s.lastActivityAt, new Date()),
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    {!s.isCurrent && (
                      <Button
                        type="button"
                        data-variant="ghost"
                        onClick={() => handleRevoke(s.id)}
                        disabled={revokingId === s.id}
                        className="h-auto shrink-0 min-h-[44px] xl:min-h-[36px] px-3 text-pp-danger hover:bg-pp-danger-soft"
                      >
                        {revokingId === s.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <X className="w-3.5 h-3.5" />
                        )}
                        {t('settings.sessions.revoke')}
                      </Button>
                    )}
                  </div>
                )
              })}

            {sessions.some((s) => !s.isCurrent) && (
              <div className="pt-4 border-t border-pp-border">
                <Button
                  type="button"
                  data-variant="secondary"
                  onClick={handleRevokeAllOthers}
                  disabled={revokingAll}
                  className="h-auto min-h-[44px] xl:min-h-[36px] px-4 border-pp-danger/40 text-pp-danger hover:bg-pp-danger-soft"
                >
                  {revokingAll ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LogOut className="w-4 h-4" />
                  )}
                  {t('settings.sessions.signOutAll')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
