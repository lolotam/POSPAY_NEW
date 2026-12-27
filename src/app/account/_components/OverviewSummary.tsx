'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { Activity, ArrowUpRight, Loader2, RefreshCw, Users } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Card } from '@/components/pospay/Card'
import { useRelativeTime } from '@/components/account/relative-time'

/**
 * The summary tiles of the overview that read their own endpoints.
 *
 * The tiles are isolated on purpose: their fetches run beside the page's own
 * data, a refusal or a failure of the summary never touches the page, and a
 * missing answer leaves a safe link to the section instead of an invented
 * number.
 */

interface TeamMember {
  id: string
}

interface ActivityItem {
  id: string
  action: string
  description: string
  companyName: string | null
  createdAt: string
}

/** The team tile: a count and its section link. */
export function TeamTile() {
  const t = useTranslations('account')
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [count, setCount] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch('/api/account/team')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { members?: TeamMember[] } | null) => {
        if (cancelled) return
        // Only an answer that says the members are there counts. A refusal,
        // a failure and an unreadable answer leave the fallback link.
        if (data && Array.isArray(data.members)) {
          setCount(data.members.length)
          setState('ready')
        } else {
          setState('failed')
        }
      })
      .catch(() => {
        if (!cancelled) setState('failed')
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Link
      href="/account/team"
      aria-label={t('team.title')}
      className="account-card-link block min-w-0 rounded-pp-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
    >
      <Card className="h-full min-w-0 p-3 sm:p-4">
        <span className="flex items-center gap-2 text-pp-xs font-medium text-pp-fg-soft">
          <Users className="size-4 shrink-0 text-pp-accent-soft-fg" aria-hidden="true" />
          {t('team.title')}
        </span>
        {state === 'loading' ? (
          <p className="mt-2 flex items-center gap-2 text-pp-fg-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span className="sr-only">{t('team.title')}</span>
          </p>
        ) : state === 'ready' ? (
          <>
            <p className="mt-2 text-xl sm:text-pp-2xl font-semibold tracking-tight account-ledger-num">
              {count}
            </p>
            <p className="mt-1 text-pp-xs text-pp-fg-muted">
              {t('team.memberCount', { count, countText: String(count) })}
            </p>
          </>
        ) : (
          <p className="mt-2 flex items-center gap-1 text-pp-sm font-medium text-pp-fg">
            {t('sidebar.nav.team')}
            <ArrowUpRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
          </p>
        )}
      </Card>
    </Link>
  )
}

/** The recent activity panel: the newest events and the section link. */
export function ActivityPanel() {
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const formatRelative = useRelativeTime()
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [activities, setActivities] = useState<ActivityItem[]>([])
  /** The id of the request whose answer may still land; a stale answer never
      applies, so a retry cannot be overtaken by an older failure. */
  const requestIdRef = useRef(0)

  const load = useCallback(() => {
    const requestId = ++requestIdRef.current
    fetch('/api/account/activity?limit=5')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { activities?: ActivityItem[] } | null) => {
        if (requestIdRef.current !== requestId) return
        if (data && Array.isArray(data.activities)) {
          setActivities(data.activities)
          setStatus('ready')
        } else {
          setStatus('failed')
        }
      })
      .catch(() => {
        if (requestIdRef.current !== requestId) return
        setStatus('failed')
      })
  }, [])

  useEffect(() => {
    load()
    return () => { requestIdRef.current += 1 }
  }, [load])

  return (
    <Card className="p-0">
      <div className="account-card-header flex-wrap">
        <h2 className="text-pp-lg font-semibold">{t('activity.recentTitle')}</h2>
        {/* The section link is the safe path: the panel fails quietly and the
            link still carries the reader to the full log. */}
        <Link
          href="/account/activity"
          className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-1 text-pp-sm font-medium text-pp-accent-soft-fg hover:text-pp-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring xl:min-h-[36px]"
        >
          {t('activity.title')}
          <ArrowUpRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
        </Link>
      </div>

      {status === 'loading' ? (
        <div className="flex min-h-[96px] items-center justify-center p-6 text-pp-fg-muted">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        </div>
      ) : status === 'failed' ? (
        /* A refusal or a network failure ends the spinner with the localized
           error words and a retry; the header link above stays the safe path. */
        <div className="flex flex-col items-center gap-2 p-8 text-center text-pp-fg-muted">
          <Activity className="size-8" aria-hidden="true" />
          <p className="text-pp-sm" role="status">{tUi('errorBoundary.title')}</p>
          <Button
            type="button"
            data-variant="secondary"
            onClick={() => {
              setStatus('loading')
              load()
            }}
            className="h-auto min-h-[44px] xl:min-h-[36px] px-4"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            {tUi('errorBoundary.tryAgain')}
          </Button>
        </div>
      ) : activities.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-8 text-center text-pp-fg-muted">
          <Activity className="size-8" aria-hidden="true" />
          <p className="text-pp-sm">{t('activity.emptyTitle')}</p>
          <p className="text-pp-xs">{t('activity.emptyHint')}</p>
        </div>
      ) : (
        <ul role="list" className="account-ledger-list">
          {activities.map((item) => (
            <li key={item.id} className="account-ledger-row flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="account-icon-box size-[30px] min-h-0 min-w-0" aria-hidden="true">
                  <Activity className="size-[14px]" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-pp-sm font-semibold text-pp-fg">{item.action}</p>
                  <p className="truncate text-pp-xs text-pp-fg-muted">
                    {item.description}
                    {item.companyName ? (
                      <>
                        {' · '}
                        <bdi>{item.companyName}</bdi>
                      </>
                    ) : null}
                  </p>
                </div>
              </div>
              <bdi
                dir="ltr"
                className="account-ledger-num shrink-0 text-pp-xs text-pp-fg-muted"
              >
                {formatRelative(item.createdAt)}
              </bdi>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
