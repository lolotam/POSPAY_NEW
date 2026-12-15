'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import { branchLabel, button, type Branch } from './presentation'

type Challenge = { branch: Branch; token: string; serverNow: string; window: { end: string; seconds: number } }

export function AttendanceDisplay({ branchId, onExit }: { branchId: string; onExit: () => void }) {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const container = useRef<HTMLDivElement>(null)
  const [display, setDisplay] = useState<{ branch: Branch; seconds: number }>()
  const [notice, setNotice] = useState<'reconnecting' | 'invalidated' | { retrySeconds: number }>()

  useEffect(() => {
    const host = container.current!
    let controller: AbortController | undefined
    let timer: number | undefined
    let stopped = false
    let backoff = 1000
    let limitedUntil = 0
    function clear() {
      controller?.abort()
      window.clearTimeout(timer)
      host.replaceChildren()
    }
    function hide() {
      clear()
      setDisplay(undefined)
    }
    function retryLater() {
      hide()
      setNotice('reconnecting')
      timer = window.setTimeout(issue, backoff)
      backoff = Math.min(backoff * 2, 30000)
    }
    function waitForLimit() {
      // Reconnecting or restoring the tab must not bypass Retry-After.
      const wait = limitedUntil - performance.now()
      if (wait <= 0) return false
      setNotice({ retrySeconds: Math.ceil(wait / 1000) })
      timer = window.setTimeout(issue, Math.min(Math.ceil(wait), 2147483647))
      return true
    }
    async function issue() {
      if (stopped) return
      hide()
      if (document.hidden || waitForLimit()) return
      setNotice(current => current && 'reconnecting')
      controller = new AbortController()
      const { signal } = controller
      const sent = performance.now()
      try {
        const response = await fetch('/api/attendance/display-token', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branchId }), cache: 'no-store', signal,
        })
        if (signal.aborted) return
        if (!response.ok) {
          if (response.status === 429) {
            const header = response.headers.get('Retry-After') ?? ''
            const seconds = /^\d+$/.test(header) ? Number(header) : 0
            limitedUntil = performance.now() + (Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60) * 1000
            waitForLimit()
            return
          }
          if (response.status >= 500 && response.status < 600) return retryLater()
          stopped = true
          setNotice('invalidated')
          return
        }
        const data: Challenge = await response.json()
        if (signal.aborted) return
        const remaining = Date.parse(data.window.end) - Date.parse(data.serverNow)
        if (data.branch.id !== branchId || !Number.isFinite(remaining) || remaining <= 0 ||
          remaining > data.window.seconds * 1000 || ![30, 45, 60].includes(data.window.seconds)) throw new Error()
        const { toCanvas } = await import('bwip-js/browser')
        if (signal.aborted) return
        const canvas = document.createElement('canvas')
        canvas.className = 'mx-auto h-auto w-full max-w-[min(80vw,60vh)]'
        toCanvas(canvas, { bcid: 'qrcode', text: data.token, scale: 6, paddingwidth: 8, paddingheight: 8, backgroundcolor: 'FFFFFF' })
        // Charge the entire round trip and local rendering against server validity.
        const deadline = sent + remaining
        if (performance.now() >= deadline) {
          setNotice('reconnecting')
          timer = window.setTimeout(issue, 500)
          return
        }
        backoff = 1000
        setNotice(undefined)
        host.replaceChildren(canvas)
        function tick() {
          if (signal.aborted) return
          const left = deadline - performance.now()
          if (left <= 0) { void issue(); return }
          const seconds = Math.ceil(left / 1000)
          setDisplay({ branch: data.branch, seconds })
          timer = window.setTimeout(tick, left - (seconds - 1) * 1000)
        }
        tick()
      } catch {
        if (!signal.aborted) retryLater()
      }
    }
    const visibility = () => { if (document.hidden) hide(); else void issue() }
    const offline = () => { if (!stopped) { hide(); setNotice('reconnecting') } }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', visibility)
    window.addEventListener('offline', offline)
    window.addEventListener('online', issue)
    void issue()
    return () => {
      clear()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', visibility)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', issue)
    }
  }, [branchId])

  return <main className="flex min-h-dvh flex-col items-center justify-center gap-5 break-words bg-white p-5 text-center text-slate-950">
    <h1 className="max-w-full text-2xl font-bold">{display ? branchLabel(display.branch, locale) : t('display')}</h1>
    <div ref={container} data-agent-hidden="" role="img" aria-label={t('display')} />
    {notice ? <p role="alert">{typeof notice === 'string' ? t(notice) : t('limited', { seconds: String(notice.retrySeconds) })}</p>
      : <p className="text-xl tabular-nums">{display ? t('countdown', { seconds: String(display.seconds) }) : t('loadingQr')}</p>}
    <Button className={button} onClick={onExit}>{t('exit')}</Button>
  </main>
}
