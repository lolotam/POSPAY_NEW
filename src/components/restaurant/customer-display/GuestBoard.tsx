'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import {
  useCustomerDisplayAudio,
  type PlayChimeFn,
} from '@/hooks/useCustomerDisplayAudio'
import { useCustomerDisplaySnapshot } from '@/hooks/useCustomerDisplaySnapshot'
import {
  advanceRotationColumn,
  computeBoardCapacity,
  computePageDurationMs,
  createRotationColumnState,
  reconcileRotationColumn,
  sliceRotationPage,
  type RotationColumnState,
} from '@/lib/restaurant/customer-display/rotation'
import { AudioSetup } from './AudioSetup'
import { ConnectionState } from './ConnectionState'
import { GuestOrderNumber } from './GuestOrderNumber'

const ACTIVATE_URL = '/api/customer-display/activate'

const pairingButtonClass =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-3 disabled:pointer-events-none disabled:opacity-50'

const stateTextClass = 'text-2xl text-pp-fg-soft md:text-3xl'

/**
 * The standalone guest board of the customer display (station 021, T041, plan
 * §13.4). The browser holds no staff session: the only credentials it ever
 * handles are the display cookie the activation endpoint sets and the pairing
 * code the operator types, and neither is logged, persisted or placed in a
 * URL. Every order fact comes from `GET /api/customer-display/snapshot` and
 * is rendered only after the strict `guestBoard` validation accepts it.
 */
export function GuestBoard(props: { playChime?: PlayChimeFn } = {}) {
  const t = useTranslations('restaurant.customerDisplay')
  const { phase, beginAfterActivation } = useCustomerDisplaySnapshot()
  const audio = useCustomerDisplayAudio(
    phase,
    props.playChime ? { playChime: props.playChime } : undefined,
  )
  const [pairingCode, setPairingCode] = useState('')
  const [pairingRejected, setPairingRejected] = useState(false)
  const [viewport, setViewport] = useState(() =>
    typeof window === 'undefined'
      ? { width: 1920, height: 1080 }
      : { width: window.innerWidth, height: window.innerHeight },
  )
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [preparingRotation, setPreparingRotation] = useState<RotationColumnState>(() =>
    createRotationColumnState(),
  )
  const [readyRotation, setReadyRotation] = useState<RotationColumnState>(() =>
    createRotationColumnState(),
  )
  const preparingNextAdvanceAtRef = useRef<number | null>(null)
  const readyNextAdvanceAtRef = useRef<number | null>(null)
  const preparingAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const readyAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastBoardAuthGenRef = useRef<number | null>(null)

  const clearPreparingAdvanceTimer = useCallback(() => {
    if (preparingAdvanceTimerRef.current !== null) {
      clearTimeout(preparingAdvanceTimerRef.current)
      preparingAdvanceTimerRef.current = null
    }
  }, [])

  const clearReadyAdvanceTimer = useCallback(() => {
    if (readyAdvanceTimerRef.current !== null) {
      clearTimeout(readyAdvanceTimerRef.current)
      readyAdvanceTimerRef.current = null
    }
  }, [])

  const capacity = useMemo(() => computeBoardCapacity(viewport), [viewport])
  const preparingCapacity = capacity.preparing
  const readyCapacity = capacity.ready

  const phaseRef = useRef(phase)
  const activatingRef = useRef(false)
  const activationSeqRef = useRef(0)
  const activationAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    const updateViewport = () => {
      if (typeof window === 'undefined') return
      setViewport((previous) => {
        const next = { width: window.innerWidth, height: window.innerHeight }
        if (previous.width === next.width && previous.height === next.height) {
          return previous
        }
        return next
      })
    }
    updateViewport()
    window.addEventListener('resize', updateViewport)
    document.addEventListener('fullscreenchange', updateViewport)
    return () => {
      window.removeEventListener('resize', updateViewport)
      document.removeEventListener('fullscreenchange', updateViewport)
    }
  }, [])

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement != null)
    }
    updateFullscreen()
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => {
      document.removeEventListener('fullscreenchange', updateFullscreen)
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return
    try {
      if (document.fullscreenElement != null) {
        const result = document.exitFullscreen?.()
        if (result && typeof result.catch === 'function') {
          void result.catch(() => {})
        }
      } else {
        const result = document.documentElement.requestFullscreen?.()
        if (result && typeof result.catch === 'function') {
          void result.catch(() => {})
        }
      }
    } catch {
      // Fullscreen is best-effort and must never interrupt polling or rotation.
    }
  }, [])

  const pairingGeneration =
    phase.kind === 'pairing' ? phase.authorizationGeneration : null

  // Entering pairing (initial 401, revocation or a new refusal) always starts
  // from an empty, neutral pairing input so no prior code is echoed back.
  useEffect(() => {
    if (pairingGeneration !== null) {
      setPairingCode('')
      setPairingRejected(false)
    }
  }, [pairingGeneration])

  useEffect(() => {
    return () => {
      // The activation is bound to the component lifetime: a POST that
      // resolves after unmount is stale and owns none of the flags.
      activationSeqRef.current += 1
      activationAbortRef.current?.abort()
      activationAbortRef.current = null
      activatingRef.current = false
    }
  }, [])

  const submitPairing = useCallback(async () => {
    const code = pairingCode.trim()
    // One activation at a time, only from the pairing phase, and only on
    // this explicit submit — never from typing, the URL or storage — so the
    // button click and the form submit of one gesture share one POST, and a
    // late duplicate gesture after acceptance cannot leave the phase again.
    if (phaseRef.current.kind !== 'pairing' || code.length === 0 || activatingRef.current) return
    activatingRef.current = true
    const seq = ++activationSeqRef.current
    const controller = new AbortController()
    activationAbortRef.current?.abort()
    activationAbortRef.current = controller
    try {
      const response = await fetch(ACTIVATE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        body: JSON.stringify({ pairing: code }),
      })
      if (activationSeqRef.current !== seq) return
      if (response.status === 204) {
        // Accepted: the input clears and the display leaves the pairing
        // state synchronously, so the polls resume and the fresh snapshot
        // alone decides what the screen shows next.
        setPairingCode('')
        setPairingRejected(false)
        beginAfterActivation()
      } else {
        // Refused: the display stays unpaired with a neutral hint and the
        // input cleared, so the code is never echoed back into the page.
        setPairingCode('')
        setPairingRejected(true)
      }
    } catch {
      if (activationSeqRef.current !== seq) return
      setPairingCode('')
      setPairingRejected(true)
    } finally {
      // A stale activation — one this cleanup aborted or superseded — owns
      // none of the flags: the cleanup already released them.
      if (activationSeqRef.current === seq) {
        activationAbortRef.current = null
        activatingRef.current = false
      }
    }
  }, [pairingCode, beginAfterActivation])

  const boardActive = phase.kind === 'board'
  const boardPhase = phase.kind === 'board' ? phase : null
  const boardAuthGeneration = phase.kind === 'board' ? phase.authorizationGeneration : null

  useEffect(() => {
    const authChanged = lastBoardAuthGenRef.current !== boardAuthGeneration
    if (!boardActive || authChanged || !boardPhase) {
      lastBoardAuthGenRef.current = boardAuthGeneration
      preparingNextAdvanceAtRef.current = null
      readyNextAdvanceAtRef.current = null
      clearPreparingAdvanceTimer()
      clearReadyAdvanceTimer()
      setPreparingRotation(createRotationColumnState())
      setReadyRotation(createRotationColumnState())
    }
    if (!boardPhase) return
    setPreparingRotation((previous) =>
      reconcileRotationColumn(previous, boardPhase.preparing, preparingCapacity),
    )
    setReadyRotation((previous) =>
      reconcileRotationColumn(previous, boardPhase.ready, readyCapacity, boardPhase.announcements),
    )
  }, [
    boardActive,
    boardAuthGeneration,
    boardPhase,
    clearPreparingAdvanceTimer,
    clearReadyAdvanceTimer,
    preparingCapacity,
    readyCapacity,
  ])

  const preparingPageIndex = boardPhase
    ? Math.min(
        preparingRotation.pageIndex,
        Math.max(0, Math.ceil(boardPhase.preparing.length / preparingCapacity) - 1),
      )
    : 0
  const readyPageIndex = boardPhase
    ? Math.min(
        readyRotation.pageIndex,
        Math.max(0, Math.ceil(boardPhase.ready.length / readyCapacity) - 1),
      )
    : 0
  const preparingSlice = boardPhase
    ? sliceRotationPage(boardPhase.preparing, preparingCapacity, preparingPageIndex)
    : null
  const readySlice = boardPhase
    ? sliceRotationPage(boardPhase.ready, readyCapacity, readyPageIndex)
    : null
  const preparingPageCount = preparingSlice?.pageCount ?? 0
  const readyPageCount = readySlice?.pageCount ?? 0

  useEffect(() => {
    if (!boardActive || preparingPageCount <= 1) {
      clearPreparingAdvanceTimer()
      preparingNextAdvanceAtRef.current = null
      return
    }
    const durationMs = computePageDurationMs(preparingPageCount)
    if (durationMs <= 0) {
      clearPreparingAdvanceTimer()
      preparingNextAdvanceAtRef.current = null
      return
    }
    const now = Date.now()
    const currentDeadline = preparingNextAdvanceAtRef.current
    const deadline =
      currentDeadline === null
        ? now + durationMs
        : Math.min(currentDeadline, now + durationMs)
    preparingNextAdvanceAtRef.current = deadline

    const schedulePreparingAdvance = (delayMs: number) => {
      clearPreparingAdvanceTimer()
      preparingAdvanceTimerRef.current = setTimeout(() => {
        preparingAdvanceTimerRef.current = null
        const live = phaseRef.current
        if (
          live.kind !== 'board' ||
          live.authorizationGeneration !== boardAuthGeneration
        ) {
          preparingNextAdvanceAtRef.current = null
          return
        }
        setPreparingRotation((previous) =>
          advanceRotationColumn(previous, live.preparing, preparingCapacity),
        )
        const nextPageCount = sliceRotationPage(live.preparing, preparingCapacity, 0).pageCount
        const nextDuration = computePageDurationMs(nextPageCount)
        preparingNextAdvanceAtRef.current =
          nextDuration > 0 ? Date.now() + nextDuration : null
        if (nextDuration > 0) {
          schedulePreparingAdvance(nextDuration)
        }
      }, Math.max(0, delayMs))
    }

    schedulePreparingAdvance(deadline - Date.now())

    return clearPreparingAdvanceTimer
  }, [
    boardActive,
    boardAuthGeneration,
    clearPreparingAdvanceTimer,
    preparingCapacity,
    preparingPageCount,
  ])

  useEffect(() => {
    if (!boardActive || readyPageCount <= 1) {
      clearReadyAdvanceTimer()
      readyNextAdvanceAtRef.current = null
      return
    }
    const durationMs = computePageDurationMs(readyPageCount)
    if (durationMs <= 0) {
      clearReadyAdvanceTimer()
      readyNextAdvanceAtRef.current = null
      return
    }
    const now = Date.now()
    const currentDeadline = readyNextAdvanceAtRef.current
    const deadline =
      currentDeadline === null
        ? now + durationMs
        : Math.min(currentDeadline, now + durationMs)
    readyNextAdvanceAtRef.current = deadline

    const scheduleReadyAdvance = (delayMs: number) => {
      clearReadyAdvanceTimer()
      readyAdvanceTimerRef.current = setTimeout(() => {
        readyAdvanceTimerRef.current = null
        const live = phaseRef.current
        if (
          live.kind !== 'board' ||
          live.authorizationGeneration !== boardAuthGeneration
        ) {
          readyNextAdvanceAtRef.current = null
          return
        }
        setReadyRotation((previous) =>
          advanceRotationColumn(previous, live.ready, readyCapacity),
        )
        const nextPageCount = sliceRotationPage(live.ready, readyCapacity, 0).pageCount
        const nextDuration = computePageDurationMs(nextPageCount)
        readyNextAdvanceAtRef.current =
          nextDuration > 0 ? Date.now() + nextDuration : null
        if (nextDuration > 0) {
          scheduleReadyAdvance(nextDuration)
        }
      }, Math.max(0, delayMs))
    }

    scheduleReadyAdvance(deadline - Date.now())

    return clearReadyAdvanceTimer
  }, [
    boardActive,
    boardAuthGeneration,
    clearReadyAdvanceTimer,
    readyCapacity,
    readyPageCount,
  ])

  return (
    <main className="flex min-h-dvh flex-col items-center bg-pp-bg px-4 py-8 text-pp-fg md:py-12">
      {phase.kind === 'loading' ? (
        <ConnectionState state="loading" className={stateTextClass} />
      ) : null}
      {phase.kind === 'unavailable' ? (
        <ConnectionState state="unavailable" className={stateTextClass} />
      ) : null}
      {phase.kind === 'reconnecting' ? (
        <ConnectionState state="reconnecting" className={stateTextClass} />
      ) : null}
      {phase.kind === 'pairing' ? (
        <>
          {phase.revoked ? (
            <ConnectionState
              state="revoked"
              className="mb-4 text-center text-base text-pp-fg-soft"
            />
          ) : null}
          <form
            className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-pp-border bg-pp-surface-2 p-6"
            onSubmit={(event) => {
              event.preventDefault()
              void submitPairing()
            }}
          >
            <h2 className="text-lg font-semibold text-pp-fg">{t('guest.pairingTitle')}</h2>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="guest-display-pairing-code"
                className="text-sm font-medium text-pp-fg"
              >
                {t('pairingCode')}
              </label>
              <Input
                id="guest-display-pairing-code"
                aria-label={t('pairingCode')}
                value={pairingCode}
                onChange={(event) => {
                  setPairingCode(event.target.value)
                  setPairingRejected(false)
                }}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-h-[44px] rounded-lg border border-pp-border bg-transparent px-3 text-sm"
              />
              {pairingRejected ? (
                <p role="alert" className="text-sm text-pp-danger">
                  {t('guest.pairingRejected')}
                </p>
              ) : null}
            </div>
            <Button
              type="submit"
              className={pairingButtonClass}
              disabled={pairingCode.trim().length === 0}
              onClick={submitPairing}
            >
              {t('pairDisplay')}
            </Button>
          </form>
        </>
      ) : null}
      {phase.kind === 'board' ? (
        <div className="flex w-full max-w-full flex-1 flex-col items-center overflow-x-hidden">
          {phase.warning ? (
            <ConnectionState
              state="warning"
              className="mb-4 rounded-lg border border-pp-border bg-pp-surface-2 px-4 py-2 text-base text-pp-fg md:text-lg"
            />
          ) : null}
          <div className="grid w-full max-w-[1840px] flex-1 items-start gap-6 md:grid-cols-2 lg:gap-8 2xl:gap-12">
            <section className="flex min-w-0 flex-col gap-6">
              <h2 className="text-center text-2xl font-bold tracking-wide md:text-4xl">
                {t('guest.preparingHeading')}
              </h2>
              <ul className="grid w-full grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
                {(preparingSlice?.visible ?? []).map((orderNo) => (
                  <li key={orderNo}>
                    <GuestOrderNumber orderNo={orderNo} variant="preparing" />
                  </li>
                ))}
              </ul>
              {preparingSlice?.hasOverflow ? (
                <p className="text-center text-sm tabular-nums text-pp-fg-soft">
                  <bdi dir="ltr">
                    {t('guest.pageIndicator', {
                      current: preparingSlice.pageIndex + 1,
                      total: preparingSlice.pageCount,
                    })}
                  </bdi>
                </p>
              ) : null}
            </section>
            <section className="flex min-w-0 flex-col gap-6">
              <h2 className="text-center text-2xl font-bold tracking-wide md:text-4xl">
                {t('guest.readyHeading')}
              </h2>
              <ul className="grid w-full grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
                {(readySlice?.visible ?? []).map((orderNo) => (
                  <li key={orderNo}>
                    <GuestOrderNumber orderNo={orderNo} variant="ready" />
                  </li>
                ))}
              </ul>
              {readySlice?.hasOverflow ? (
                <p className="text-center text-sm tabular-nums text-pp-fg-soft">
                  <bdi dir="ltr">
                    {t('guest.pageIndicator', {
                      current: readySlice.pageIndex + 1,
                      total: readySlice.pageCount,
                    })}
                  </bdi>
                </p>
              ) : null}
            </section>
          </div>
          {phase.preparing.length === 0 && phase.ready.length === 0 ? (
            <ConnectionState state="empty" className={`mt-8 ${stateTextClass}`} />
          ) : null}
          <div className="mt-auto flex flex-wrap items-center justify-center gap-3 pt-6">
            <AudioSetup
              status={audio.status}
              onEnable={audio.enableAudio}
              onTest={audio.testAudio}
            />
            <Button
              type="button"
              className={pairingButtonClass}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? t('guest.exitFullscreen') : t('guest.enterFullscreen')}
            </Button>
          </div>
        </div>
      ) : null}
    </main>
  )
}
