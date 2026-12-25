'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CustomerDisplayPhase } from '@/hooks/useCustomerDisplaySnapshot'

export const CHIME_SPACING_MS = 450
export const MAX_AUDIO_QUEUE = 12

const PLAYBACK_TIMEOUT_MS = 2000

function withPlaybackTimeout(playback: Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Audio playback timed out'))
    }, PLAYBACK_TIMEOUT_MS)
    playback.then(
      () => {
        clearTimeout(timeout)
        resolve()
      },
      (error) => {
        clearTimeout(timeout)
        reject(error)
      },
    )
  })
}

function disconnectSafely(node: AudioNode): void {
  try {
    node.disconnect()
  } catch {
    // Ignore teardown failures for already-disconnected nodes.
  }
}

export type AudioStatus = 'idle' | 'enabled' | 'blocked' | 'failed'
export type PlayChimeFn = () => Promise<void> | void
export type UseCustomerDisplayAudioOptions = {
  playChime?: PlayChimeFn
  chimeSpacingMs?: number
}

type AudioContextScope = {
  AudioContext?: typeof AudioContext
  webkitAudioContext?: typeof AudioContext
}

function isNotAllowedError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'NotAllowedError'
  )
}

function createNotAllowedError(message: string): Error {
  const error = new Error(message)
  error.name = 'NotAllowedError'
  return error
}

function classifyAudioFailure(error: unknown): 'blocked' | 'failed' {
  return isNotAllowedError(error) ? 'blocked' : 'failed'
}

export function useCustomerDisplayAudio(
  phase: CustomerDisplayPhase,
  options?: UseCustomerDisplayAudioOptions,
) {
  const [status, setStatus] = useState<AudioStatus>('idle')
  const [pendingCount, setPendingCount] = useState(0)

  const statusRef = useRef<AudioStatus>('idle')
  const mountedRef = useRef(true)
  const phaseRef = useRef(phase)
  const optionsRef = useRef<UseCustomerDisplayAudioOptions | undefined>(options)

  const audioContextRef = useRef<AudioContext | null>(null)
  const queueRef = useRef<string[]>([])
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const drainTokenRef = useRef(0)
  const playingRef = useRef(false)
  const lastHandledVersionRef = useRef<number | null>(null)
  const lastAuthGenRef = useRef<number | null>(null)
  const needsBaselineRef = useRef(true)

  const applyStatus = useCallback((next: AudioStatus) => {
    statusRef.current = next
    if (mountedRef.current) setStatus(next)
  }, [])

  const applyPendingCount = useCallback((next: number) => {
    if (mountedRef.current) setPendingCount(next)
  }, [])

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const resetPlayback = useCallback(() => {
    drainTokenRef.current += 1
    cancelTimer()
    queueRef.current = []
    playingRef.current = false
    applyPendingCount(0)
  }, [applyPendingCount, cancelTimer])

  const playDefaultChime = useCallback(async (): Promise<void> => {
    const scope = (typeof window !== 'undefined'
      ? window
      : globalThis) as unknown as AudioContextScope
    const fallback = globalThis as unknown as AudioContextScope
    const AudioCtor =
      scope.AudioContext ??
      scope.webkitAudioContext ??
      fallback.AudioContext ??
      fallback.webkitAudioContext
    if (typeof AudioCtor !== 'function') {
      throw createNotAllowedError('AudioContext is unavailable')
    }
    let context = audioContextRef.current
    if (!context) {
      context = new AudioCtor()
      audioContextRef.current = context
    }
    if (typeof context.resume === 'function') {
      await context.resume()
    }
    if (context.state !== 'running') {
      throw createNotAllowedError('AudioContext is not running')
    }
    const now =
      typeof context.currentTime === 'number' && Number.isFinite(context.currentTime)
        ? context.currentTime
        : 0
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26)
    gain.connect(context.destination)

    const firstTone = context.createOscillator()
    firstTone.type = 'sine'
    firstTone.frequency.setValueAtTime(880, now)
    firstTone.connect(gain)
    firstTone.start(now)
    firstTone.stop(now + 0.12)

    const secondTone = context.createOscillator()
    secondTone.type = 'sine'
    secondTone.frequency.setValueAtTime(1174.66, now + 0.13)
    secondTone.connect(gain)
    secondTone.start(now + 0.13)
    secondTone.stop(now + 0.26)
    secondTone.onended = () => {
      disconnectSafely(firstTone)
      disconnectSafely(secondTone)
      disconnectSafely(gain)
    }
  }, [])

  const runChime = useCallback((): Promise<void> | void => {
    const playChime = optionsRef.current?.playChime
    if (playChime) return playChime()
    return playDefaultChime()
  }, [playDefaultChime])

  const handlePlaybackFailure = useCallback(
    (error: unknown, token: number) => {
      if (token !== drainTokenRef.current) return
      resetPlayback()
      applyStatus(classifyAudioFailure(error))
    },
    [applyStatus, resetPlayback],
  )

  const runNextPlaybackRef = useRef<(token: number) => void>(() => {})

  const handlePlaybackSuccess = useCallback(
    (token: number) => {
      if (token !== drainTokenRef.current) return
      playingRef.current = false
      if (statusRef.current !== 'enabled') return
      if (queueRef.current.length === 0) {
        applyPendingCount(0)
        return
      }
      const rawSpacing = optionsRef.current?.chimeSpacingMs
      const spacing =
        typeof rawSpacing === 'number' && Number.isFinite(rawSpacing) && rawSpacing >= 0
          ? rawSpacing
          : CHIME_SPACING_MS
      cancelTimer()
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        runNextPlaybackRef.current(token)
      }, spacing)
    },
    [applyPendingCount, cancelTimer],
  )

  const runNextPlayback = useCallback(
    (token: number) => {
      if (token !== drainTokenRef.current) return
      if (!mountedRef.current) return
      const live = phaseRef.current
      if (statusRef.current !== 'enabled' || live.kind !== 'board') {
        resetPlayback()
        return
      }
      let orderNo: string | undefined
      while (queueRef.current.length > 0) {
        const candidate = queueRef.current.shift()
        if (candidate !== undefined && live.ready.includes(candidate)) {
          orderNo = candidate
          break
        }
      }
      applyPendingCount(queueRef.current.length)
      if (orderNo === undefined) {
        playingRef.current = false
        return
      }
      playingRef.current = true
      let result: Promise<void> | void
      try {
        result = runChime()
      } catch (error) {
        handlePlaybackFailure(error, token)
        return
      }
      if (result !== undefined && typeof result.then === 'function') {
        withPlaybackTimeout(Promise.resolve(result)).then(
          () => handlePlaybackSuccess(token),
          (error) => handlePlaybackFailure(error, token),
        )
      } else {
        handlePlaybackSuccess(token)
      }
    },
    [
      applyPendingCount,
      handlePlaybackFailure,
      handlePlaybackSuccess,
      resetPlayback,
      runChime,
    ],
  )

  useEffect(() => {
    optionsRef.current = options
  }, [options])

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    runNextPlaybackRef.current = runNextPlayback
  }, [runNextPlayback])

  const startDrain = useCallback(() => {
    if (!mountedRef.current) return
    if (statusRef.current !== 'enabled') return
    if (queueRef.current.length === 0) return
    if (timerRef.current !== null || playingRef.current) return
    drainTokenRef.current += 1
    runNextPlaybackRef.current(drainTokenRef.current)
  }, [])

  const attemptAudio = useCallback(async (): Promise<boolean> => {
    cancelTimer()
    drainTokenRef.current += 1
    playingRef.current = true
    try {
      const result = runChime()
      if (result !== undefined && typeof result.then === 'function') {
        await withPlaybackTimeout(Promise.resolve(result))
      }
      applyStatus('enabled')
      playingRef.current = false
      if (
        mountedRef.current &&
        statusRef.current === 'enabled' &&
        queueRef.current.length > 0 &&
        !playingRef.current
      ) {
        const rawSpacing = optionsRef.current?.chimeSpacingMs
        const spacing =
          typeof rawSpacing === 'number' && Number.isFinite(rawSpacing) && rawSpacing >= 0
            ? rawSpacing
            : CHIME_SPACING_MS
        cancelTimer()
        const token = drainTokenRef.current
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          runNextPlaybackRef.current(token)
        }, spacing)
      }
      return true
    } catch (error) {
      resetPlayback()
      applyStatus(classifyAudioFailure(error))
      return false
    }
  }, [applyStatus, cancelTimer, resetPlayback, runChime])

  const enableAudio = useCallback((): Promise<boolean> => attemptAudio(), [attemptAudio])
  const testAudio = useCallback((): Promise<boolean> => attemptAudio(), [attemptAudio])

  // Synchronize the external audio-playback queue and pendingCount snapshot
  // with display phase/generation transitions and incoming announcements.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const authGenChanged = lastAuthGenRef.current !== phase.authorizationGeneration
    if (phase.kind !== 'board' || authGenChanged) {
      resetPlayback()
      lastAuthGenRef.current = phase.authorizationGeneration
      needsBaselineRef.current = true
      if (phase.kind === 'board') {
        lastHandledVersionRef.current = phase.snapshotVersion
        needsBaselineRef.current = false
      }
      return
    }
    if (needsBaselineRef.current) {
      lastHandledVersionRef.current = phase.snapshotVersion
      needsBaselineRef.current = false
      return
    }
    if (phase.snapshotVersion === lastHandledVersionRef.current) return
    lastHandledVersionRef.current = phase.snapshotVersion
    if (statusRef.current !== 'enabled' || phase.announcements.length === 0) return

    const queued = new Set(queueRef.current)
    let appended = false
    for (const orderNo of phase.announcements) {
      if (queueRef.current.length >= MAX_AUDIO_QUEUE) break
      if (queued.has(orderNo)) continue
      queued.add(orderNo)
      queueRef.current.push(orderNo)
      appended = true
    }
    if (!appended) return
    applyPendingCount(queueRef.current.length)
    startDrain()
  }, [applyPendingCount, phase, resetPlayback, startDrain])
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      drainTokenRef.current += 1
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      queueRef.current = []
      playingRef.current = false
      const context = audioContextRef.current
      audioContextRef.current = null
      if (context) {
        const close = (context as { close?: () => Promise<void> | void }).close
        if (typeof close === 'function') {
          try {
            const result = close.call(context)
            if (
              result !== undefined &&
              typeof (result as Promise<void>).catch === 'function'
            ) {
              void (result as Promise<void>).catch(() => {})
            }
          } catch {
            // Unmount cleanup must not throw if the audio context is unavailable.
          }
        }
      }
    }
  }, [])

  return { status, enableAudio, testAudio, pendingCount }
}
